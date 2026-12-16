# Operations turn implementation contract

Intended play is established first in the canonical rulebook at `#operations-actions`, `#automatic-turns`, `#relic-chains` and `#tabletop-commitment`.

Count played Operations orders and posted player offers. Conversions, bank exchanges, offer responses, combat choices and card continuations do not independently consume an action. A normal turn permits unlimited non-movement actions, constrained by the available cards and resources. Store its allowance as JSON `null`; Hourglass bonus turns retain the finite allowance `1`. A Move or movement relic (Compass, Horizon or Scepter) must start with zero spent actions and ends that turn after its entire resolution. An End turn command after any action preserves participation in Operations. Pass still starts that faction's Buy turn and withdraws it for the round.

Persist the current seat, used actions, allowance and turn serial. Keep one Undo window across all actions; report and private/public views expose only the public count, and replay retains the full sequence of actions. Pending combat, movement, optional builds and relic choices must finish before the action is counted. Rejected commands change neither cards, counters nor randomness. Browser rivals use the same restrictions, with no new independent decision policy.

Preserve Hourglass's printed two other cards as two one-card bonus turns, immediately after ending its activation turn. Do not give those bonus turns the unlimited normal allowance. A bonus Move is that bonus turn's sole action; player offers remain unavailable in bonus turns. Earlier dealt engines remain immutable.

Compute automatic decisions from authoritative legal commands and share the result in private hints. Unusable hand cards must not prevent passing. A movement restriction after any non-movement action alone must not discard a Move that is legal next turn: end the current turn instead. Preserve mandatory choices, responses, conversions and resource-funding opportunities. Once a non-movement action has been played and no non-movement action cards remain, an available next-turn movement ends this turn even if the held Move is convertible. Free off-turn conversion remains available. In Buy, a bank exchange alone keeps the turn open only if it can fund a real buy, upgrade or trash payment. The browser sends normal validated commands once per server revision; replays and paused clients never automate. Paired-table flags no longer suppress these shortcuts in this new engine.

This is a breaking change for new games through the dev/release workflow, with no manual version bump, archive edit or save migration in the change PR. Tests must cover local/shared/bot parity, long turns without a fixed action ceiling, every movement source, continuation timing, save/reload, Undo and replay, automatic dead hands and Buy funding, and both interface themes and touch sizes.

Provenance since previously checked main `7a02a8bd8`: PRs #210–#213 are performance/interface/storage changes opened, committed and merged by `bitswell`; no changed game decisions were found in their diffs. Already-merged [#216](https://github.com/CardBoardStudio/HeirsAdAstra/pull/216) was opened by `maxhays8`, its source commit authored by `themaxbomb` (`maxhays`), and merged by `willemneal`. It restored paired-table Undo and removed confirmation, including on existing paired tables; its persistent `committed_only` flag still suppressed browser automation. The human owner of `themaxbomb` is unverified. Keep that provenance even though the squash commit is authored by `maxhays8`. This PR retains #216 and replaces its manual-pass behavior only in the new rule revision.

## Worldseed targeting

Worldseed uses the shared relic map controls, with legal destinations from the authoritative action list. Selecting a world spends nothing. Confirmation revalidates the destination before the existing Colony action; cancellation keeps the card and payment. See the canonical [relic reference](../../prototypes/galactic-reach/rulebook.html#relic-targeting).

## Cumulative decision clocks

The canonical `#turn-timers` paragraph defines an informational elapsed-time display, with no deadline or gameplay penalty. Local browsers settle `state.turnClock` at saves and project it for one-second text updates without writing every second. The same seat keeps running through all actions; the active combat decision maker gets combat time. Reload includes time spent away. Undo preserves the current clock rather than restoring the snapshot’s earlier total. Headless simulations do not use wall time unless a test explicitly supplies `clockNow`.

Shared clocks belong to the table service, outside the deterministic rules engine. Commit metadata and resumable snapshots retain them. Private and public DTOs receive the same projected clock, and clients animate from receipt time to avoid device clock offsets. Undo changes the next actor but preserves cumulative totals. Existing histories without timing start at zero when loaded; no old timestamps are invented.

## Unlimited normal turns

Max’s follow-up replaces the two-action cap introduced by #217. Movement remains the first and sole action; Hourglass remains exactly two one-card bonus turns. End turn and Pass & buy keep their distinct meanings. The existing counters, serial, Undo window and decision clock span the entire normal turn. Earlier dealt engines remain unchanged.
