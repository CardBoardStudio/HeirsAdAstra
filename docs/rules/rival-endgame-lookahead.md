# Rivals close out a win

## Intended policy

The game ends at the end of a round in which a faction has the Prestige target ([victory](../../prototypes/galactic-reach/rulebook.html#victory), [round](../../prototypes/galactic-reach/rulebook.html#round)). The rival profiles pick each step from habits ([computer rivals](../../prototypes/galactic-reach/rulebook.html#computer-rivals)) and never ask whether the round will end with them on the target. Near the end they spend a card, move or build as usual where ending the turn, or another action, would have won.

Change only the canonical browser policy, shared by solo play, shared tables and the arena ([rival-endgame](../../prototypes/galactic-reach/rulebook.html#rival-endgame)):

1. At each of its steps, a rival within 5 Prestige of the target plays its usual step forward to the end of the round on a private copy of the table, every faction on its own profile.
2. If that does not end with the rival winning, it plays up to ten other legal actions forward the same way: ending its turn and passing first, then a few of each kind. Trade offers, discards and battle choices are left to the usual policy.
3. It takes the first action that wins it the game; failing that, one after which no other faction wins that round where the usual step would let one. Otherwise it plays its usual step.
4. The copy deals the other factions' hands and every deck's order again, and rolls its own dice, seeded from the table. The table's own random stream is not drawn from, and the same table always gives the same decision.
5. Costs, legal actions, scoring, combat and archived engines are unchanged. This changes opposition, so it is a breaking experiment; new tables receive it through the usual dev and release revisions. `rivalLookahead:false` in the engine options plays the earlier policy, and an array of seats limits it to those seats, for studies.

The code is `decisiveAction` in `prototypes/galactic-reach/adapter.js`, called at the start of `browserStep`; the private copy is `lookahead` on the engine's headless port in `app.js`.

## Evidence

All runs: `scripts/browser-bot-study.cjs --lookahead split`, rules 42.47, target 30, profiles Economy, Military, Expansion and Market in every rotation, full per-game archives. Every map and rotation is played twice, seats 0 and 2 looking ahead in one game and seats 1 and 3 in the other, so a look-ahead seat wins half the games if looking ahead does nothing.

| Variant | Games | Won by a look-ahead seat | Games per 16-core, 15-minute job |
| --- | ---: | ---: | ---: |
| 10 actions, one fruitless search a round, a second deal must agree, any faction within 4 | 915 | 50.3% | 305 |
| The same without the second deal | 1,392 | 51.0% | 348 |
| 20 actions, one fruitless search a round, any faction within 5 | 711 | 52.2% | 178 |
| **Every step, 10 actions, only a rival itself within 5 (this change)** | 898 | 53.5% | 150 |
| The committed code, new maps | 1,612 | 53.5% | 179 |
| Every step, 6 actions, any faction within 5 | 493 | 55.0% | 82 |
| Every step, 10 actions, any faction within 5 | 573 | 55.3% | 57 |
| Every step, 20 actions, any faction within 5 | 225 | 58.7% | 25 |

Checking at every step is what matters: limiting a rival to one search a round removes the gain. The three every-step variants that also search when another faction is about to win took 720 of 1,291 games (55.8%). The variant chosen here gives up about a third of that gain for well under half the thinking time. The committed code skips a play-out that the measured variant made and did not use; on new maps it gave the same result, and the two runs together are 1,342 of 2,510 games (53.5%). In the first run every profile gains: Economy 29.7% with look-ahead against 25.7% without, Military 18.1% against 15.4%, Expansion 26.8% against 23.9%, Market 32.3% against 28.1%.

The idea came from a research harness on rules 40.45 (`docs/research/selfplay-learning.md` on `codex/selfplay-training`, sixth and seventh passes), where an Economy seat with a more generous look-ahead won 369 of 973 games to 289 for the same seat without it.

Study archives were packed on 2026-12-22 into `scratch__heirs_claude__la.tar.zst` in the project's ORCD pool archive (folder `la/`: `split1`, `vD`, `vC`, `vE`, `vF`, `vB`, `full`). The `full` archives are inflated: its private copies wrote their events into the game archives, fixed before the later runs.

## Cost

A plain four-rival game takes about 20 seconds on a cluster core. With two seats looking ahead a game took about 93 seconds, so roughly 35 seconds of extra thinking per rival per game, nearly all of it in the last rounds. The shared-table service runs rivals more slowly and will take longer.

## Open points

- The private copy keeps the real map. A rival does not act on it, but a simulated move can reveal a moon the rival has not found, which the rulebook says rivals never see. Hands, deck orders and dice are dealt again.
- Measured in the classic turn order only. In parallel turns the look-ahead runs without error; its effect there is not measured.
- Searching also when another faction is about to win is worth about two more points and more than doubles the thinking time: `prestige[seat]` back to `Math.max(...prestige)` in `decisiveAction`.
