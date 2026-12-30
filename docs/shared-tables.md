# Shared Heirs Ad Astra tables

Two to four people play one Heirs Ad Astra game in separate browsers; AI rivals fill the empty seats. Player rules: [rulebook #shared-tables](../prototypes/galactic-reach/rulebook.html#shared-tables).

## How a move travels

1. A browser opens `/galactic-reach/?shared=<id>` (`prototypes/galactic-reach/shared.js`). It loads its seat's private view from `GET /api/shared/<id>` and follows `GET /api/shared/<id>/stream` (server-sent events). A reload or reconnect receives the current view again. A quiet stream sends `ping {seq}` every 10 seconds. A proxy such as tailscale serve can keep a stream open, but silent, after the server behind it restarts, so the page reconnects when it hears nothing for 25 seconds and resyncs whenever a ping shows a newer sequence, the tab becomes visible, or the network returns.
2. The normal game interface runs in networked mode (`options.network` in `app.js`). It renders that view, uses the usual dry-run checks for its controls, and turns each choice into a seat command such as `{type:'build', card, coord, kind, discountResource}`. No rule runs in the browser.
3. `POST /api/shared/<id>/act {seq, actions}` goes to the table service (`crates/server/src/shared/`). The service checks that the account owns its seat and that `seq` is the table's head, then matches each command (including off-turn free economy in 36.41) to exactly one legal action of the rules engine (the QuickJS adapter in `crates/galactic-reach`) and applies it.
4. The service appends the action, plus any shuffles it caused, to the table log in one transaction and notifies every connected seat. AI seats then move one decision at a time through the same path.

A table is an append-only log, and the live position is `fold(log)`.

## Looking ahead

Hard bots [look ahead](../prototypes/galactic-reach/rulebook.html#rivals-look-ahead) from round 9. The tables' QuickJS engine takes over a second for one such decision, and every table on the server waits for it. So the server keeps one helper process: Node running `crates/server/src/shared/look_ahead.js`, started by `look_ahead.rs` at the first Hard decision. It runs `lookSearch` from the table's own `adapter.js` and `app.js`, as a solo game does.

- **Private.** The position goes from the server to its helper and nowhere else. The search deals everything the bot may not know again at random before it plays anything out.
- **Never in the way.** The table thread only writes the position out and later plays the answer. Decisions of several tables take turns in the helper, one play-out each, at a lower priority than the server.
- **Always a move.** A decision may take 5 seconds. Without an answer, or after another choice changed the table for 10 seconds on end, the bot takes its usual step, which is how Moderate plays. A helper that fails rests for a minute.
- **In the log.** The step is logged as usual; the better action is in the event's private part (`looked`), so a table refolds without the helper.

The Docker image has Node. A server run without Docker needs `node` on its `PATH`, or its Hard bots play as Moderate. `node scripts/check-look-ahead-helper.cjs` compares the helper's choices with a solo game's and times it; `LOOK_AHEAD_COMMAND='docker exec -i <container> node'` runs it in a container.

## Rules revisions and snapshots

A shared table keeps the rules revision it was dealt with, as solo tables do. `galactic_reach::SHARED_RULES` lists the revisions shared play can run: the current rules and every archived engine (`crates/galactic-reach/rules/vNN-*`) that carries the shared-table hooks. A table on an archived revision folds on that archive, and its browser is the archived copy (`/galactic-reach/rules/<revision>/`; the view's `client_path` tells `shared.js` where to go). At a release that changes rules, `scripts/release.cjs cut` archives the outgoing engine and adds its revision to `SHARED_RULES` ([release process](release.md)). Unfinished tables then keep playing. On the dev channel, a table dealt with a `+dev.<n>` revision runs on that revision's engine sources, which the server keeps in `gr_rule_builds` (`crates/server/src/shared/channel.rs`); see [the dev channel](release.md#dev-channel).

Replaying a log needs the exact engine that wrote it, so save-compatible edits *within* a revision (for example 30.35's in-place change to Probe) need more: like a solo save, the table service stores a snapshot after every change (`TableLog::save_snapshot`; the newest 64 are kept, plus the start of each set Undo can reach). A snapshot is the engine's own JSON text: the full state, secrets included, plus the card and turn counters kept outside it. It is kept as text because the rules iterate some objects in key order, and a parsed `serde_json::Value` would sort those keys. To rebuild a table, the service resumes from the newest snapshot that no later `undo` reaches behind, then replays only the events after it; without a usable snapshot it replays the whole log. If neither works, players see "This shared table was dealt with an earlier build of these rules…" instead of a server error. Undo builds its rolled-back position before recording anything and is refused plainly if it cannot. A snapshot is a server convenience, not part of the ZK seam: the log still defines the game, and in a ZK table each seat would keep its own private state.

To move unfinished tables to a newer save-compatible build of their revision, run `server snapshot-shared` with the build they were dealt on. It snapshots every unfinished table at its head and reports any it cannot load. Then start the new build.

## Viewing another seat

For the playtest, a seated player can watch another person's seat, read-only ([rulebook #view-as](../prototypes/galactic-reach/rulebook.html#view-as)). `shared.js` opens the same page with `&as=<seat>` and asks for `GET /api/shared/<id>?as=<seat>` and its stream (`/api/tabletop/<id>/seat?as=<seat>` and `player-stream` for a table on phones). The table service returns that seat's private view only if the caller holds a seat at the table and the watched seat is a person's, never a rival's, with `watching: {seat, name, viewer}`, `seats[].you` still marking the caller, and Undo unavailable. Commands and Undo always act for the caller's own seat (`seat_of` the signed-in account or paired device), whatever the page watches or sends, and the page sends nothing while watching.

Who may watch is one switch, `shared::WATCH`, checked by `shared::may_watch` before the service looks at the table: `Watchers::SeatedPlayers` today, `Watchers::Administrators` to keep it to administrators. An opt-in by the watched player would be another variant checked in the same place. Tests: `shared::tests` (`a_seated_player_sees_another_persons_screen`, `watching_never_acts_or_undoes_for_the_watched_seat`, `the_watch_policy_is_one_permission_check`) and `tabletop::pairing_tests::an_approved_phone_watches_another_seat_read_only`.

## Undo

In 36.41 a human may undo their latest turn until another human acts, including rewinding intervening bot actions and reveals. Off-turn human actions close the earlier human's window. Archived rules retain their reveal checkpoints. Undo appends a boundary and the fold skips canceled actions and their shuffles. Canceled shuffle events remain in the append-only audit and are reusable by matching shuffle index, purpose and length, so repeating the same sequence reuses the same permutation and commitment. Snapshots preserve the engine's raw JSON and shuffle count; the service rebuilds before appending Undo and refuses when no compatible position can be reconstructed. On parallel tables only the host may undo. Each Undo there goes back one more set, across rounds, and until the host has chosen in the open set it reaches past it (`undoMark().unchosen`). The service keeps the snapshot at the start of every set still in effect, so a long rewind resumes from it instead of replaying the game. Tables whose engine omits `unchosen` keep their shorter window. Bots cannot request Undo. After the game ends the authority opens the full record.

## The two seams

| Interface | Methods | Today |
| --- | --- | --- |
| `log::TableLog`: table storage | `create`, `table`, `tables_for`, `append(id, head, events)`, `read`, `finish` | `SqliteTableLog`: three tables in the server's existing SQLite database, with a domain-separated hash chain per event |
| `authority::HiddenInfoAuthority`: hidden information | `shuffle(table, index, n, purpose)`, `replay_shuffle(event, n, purpose)`, `private_view(engine, seat)`, `reveal(table, events)` | `TrustedAuthority`: the server picks each permutation with OS randomness and logs the order privately, with only a salted SHA-256 commitment public. It projects views with `privateState(seat)` in `adapter.js` and opens every commitment at the end. |

The engine draws no randomness of its own at a shared table: every `shuffled()` call (map, starting decks, market and relic piles, reshuffles) asks the authority for a permutation, labelled with its purpose, for example `deck:2` or `market-deck`. Draws, market reveals and relic-row refills then follow from those orders. Seats learn their own draws only through `private_view`.

## What a zero-knowledge table replaces

The `zk/` prototype already proves one seat's fair private draw (`zk/circuits/gr_draw`, Noir/UltraHonk, about 0.6 s in the browser) and keeps per-seat commitments in the `gr-table` Soroban contract (`new_table`, `sit`, `draw`, `play`, `cleanup`). Implementing the same two interfaces with them would work like this:

| Seam method | Trusted server today | ZK implementation |
| --- | --- | --- |
| `shuffle` | Server permutation; private order, public commitment | No global order. Each seat commits a secret seed when it sits (`sit`); the contract fixes a beacon afterwards, so nobody can steer the result. Public piles (map, market, relics) use a commit-reveal beacon. |
| Drawing private cards | Engine pops the deck the server shuffled | The seat proves `gr_draw`: `n` cards were picked fairly from its committed deck counts, producing new deck and slot commitments. The contract verifies the proof in `draw`. |
| Revealing a card publicly | Engine state that every view includes | `play` opens a slot commitment (card and salt); `cleanup` returns cards to the committed discard. |
| `private_view` | Server projects each seat's view | Each browser assembles its own view from the public log plus its private seed and salts. The server, now a relay and indexer, never holds hands. |
| `TableLog::append` | SQLite transaction with a `head` check | Contract calls: ledger order replaces `head`, and the contract stores the commitments. |
| `reveal` | Server opens every commitment at the end | Not needed: every draw was proven when it happened. |
| Undo | Archived reveal checkpoints; 36.41 human boundaries and reused canceled shuffles | Future proofs must bind rollback boundaries and reuse the original commitment when a reversed shuffle repeats. |

What still blocks that swap: the circuit covers draws from one seat's deck, while the engine also shuffles shared piles and the map; every other rule (costs, combat, scoring) would need proofs or a trusted referee; and timeouts and abandoned seats need rules (see [architecture](architecture.md#soroban-and-zkp-path)). The interfaces are small on purpose: a ZK implementation changes `authority.rs`, `log.rs` and the browser's view assembly, not the table service or the game interface.

## Limits of this version

- No seat timeouts: a table waits for an absent person.
- The game report opens only after the game ends.
- Seats are dealt at random at Start (rulebook #shared-tables) and then fixed; nobody can join or leave a started table.
- On shutdown the server ends every live stream and exits within 5 seconds. Graceful shutdown would otherwise wait forever on open streams, and the old process would keep serving a frozen copy of each table to its browsers.
- One server process per database: the table service keeps live engines in memory and serializes each table's writes.
