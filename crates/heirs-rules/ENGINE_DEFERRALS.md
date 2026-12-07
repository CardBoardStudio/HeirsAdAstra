# Where the rulebook deferred to the engine

Porting a rule into this crate compares the canonical rulebook (`prototypes/galactic-reach/rulebook.html`) with the JavaScript engine (`prototypes/galactic-reach/app.js`). Where the two differ, or where the rulebook is silent and the engine decides, the engine's behaviour is the rule: `app.js` stays as it is, this crate follows it, and the rulebook text and the rule's doc comment in `src/rules.rs` change to state it.

Each case is one commit, so it can be reverted alone. This is the list of those commits, one entry per case, newest last.

**To revert a case**, undo its commit. Its pull request was squash-merged, so the commit is not on `main`; GitHub keeps it with the pull request. From a clone with that commit fetched, run `git show <commit> | git apply -R`; the commit's statement tests go with it. Then remove the case's sentence from the pull request's `changes/` entry if that entry has not been released yet. Reverting restores the old rulebook text only: the engine, and this crate with it, keep the behaviour, and the replay still passes. To change how the game plays, change `app.js` and this crate's rule together.

## 1. Build on an empty hex you already own

- **Rule:** [Building](../../prototypes/galactic-reach/rulebook.html#building), and the Build Harvester and Build Shipyard orders.
- **The rulebook said:** nothing. It let you build on an empty, unowned hex next to one you own, on a world whose Colony you hold, and replace an enemy Harvester after capturing a Colony.
- **The engine does:** lets a faction build on an empty hex it already owns, on any world, even one whose Colony it does not hold (`canBuildStructureAt`).
- **The rule now:** "On an empty hex you already own, you may build too, on any world, even one whose Colony you do not hold."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/219
- **Commit:** 0795f06 (squash-merged as 8872827)

## 2. Leave a hostile hex you start on

- **Rule:** [Moving](../../prototypes/galactic-reach/rulebook.html#movement), and the Move order.
- **The rulebook said:** nothing. It said a group may end its move on a hostile hex but never move through one.
- **The engine does:** lets a group leave a hostile hex it starts its move on (`movementRoutes` expands the starting hex even when it is hostile).
- **The rule now:** "A group that starts its move on a hostile hex may leave it."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/222
- **Commit:** 36b2424 (squash-merged as a69abc5)

## 3. A turn takes any number of actions, not one

- **Rule:** [Your first minute](../../prototypes/galactic-reach/rulebook.html#start); the turn rule itself is [As many actions as you like, or one move](../../prototypes/galactic-reach/rulebook.html#operations-actions).
- **The rulebook said:** "Take one action. Convert any cards you need, then use one order or offer a trade. Then the next faction acts."
- **The engine does:** keeps an Operations turn open after each non-movement action, with no limit (`completeAction`), until End turn (`endOperationsTurn`), Pass & buy (`passOperations`) or a Move, which must be the turn's only action.
- **The rule now:** "Take your turn. Convert any cards you need, then use any number of non-movement orders and trade offers. A move must be your turn’s first and only action." This is the turn rule of #223. The step no longer says the next faction acts, because once every other faction has passed, the last faction keeps taking Operations turns until it passes too (entry 4). The crate's Move order and End turn command already said so.
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/227
- **Commit:** e08b591, then "Rulebook: the first-minute turn states the turn rule of #223", which set the wording above. To revert this case, undo that later commit first.

## 4. The last faction in Operations takes its turns in a row

- **Rule:** [As many actions as you like, or one move](../../prototypes/galactic-reach/rulebook.html#operations-actions), and the crate's turn order step.
- **The rulebook said:** nothing. It said factions alternate Operations turns until each passes.
- **The engine does:** when a turn ends, the next turn goes to the next faction that has not passed, so once every other faction has passed, play comes back to the same faction (`startOperationsTurn`). Each of those turns may hold a Move.
- **The rule now:** "Once every other faction has passed, your turns follow one another until you pass too."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/227
- **Commit:** 7dff770

## 5. After a Construct's battle, your turn goes on

- **Rule:** [Combat](../../prototypes/galactic-reach/rulebook.html#combat), and the crate's Battle step.
- **The rulebook said:** "Finish the battle before completing that action: Move ends the turn; Construct may leave one non-movement action." That is the two-action turn's wording.
- **The engine does:** once the battle is over, completes the Construct with `completeAction`, which counts it as one action and leaves the turn open, as after any other order (`performConstructOrder`'s pending build order, `finalizeCombat`).
- **The rule now:** "Finish the battle before completing that action: Move ends the turn; Construct counts as one action, and your turn goes on as after any other order."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** c353559

## 6. All your units on the battle hex attack

- **Rule:** [Combat](../../prototypes/galactic-reach/rulebook.html#combat), and the crate's Battle step.
- **The rulebook said:** nothing on who attacks when a Move starts a battle. It said only that a commissioned unit attacks "with your other ships there" ([Building](../../prototypes/galactic-reach/rulebook.html#building)).
- **The engine does:** builds the attacking side from every unit the faction has on the hex (`combatPieces`, called by `resolveCombat`), not only the units the Move took: a group that stays with a Move that has no movement fights beside the units it left, and a group that joins units already there fights with them.
- **The rule now:** "All your units on the hex attack, not only those the Move took."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** 5ac6134

## 7. Only one faction defends a battle

- **Rule:** [Combat](../../prototypes/galactic-reach/rulebook.html#combat), and the crate's Battle step.
- **The rulebook said:** nothing on who defends when more than one other faction is on the hex, as when two factions' ships share it, or one faction's ships stand on another's Shipyard.
- **The engine does:** the earliest seat with units on the hex defends alone, or with none the Shipyard's owner (`findDefender`); a Shipyard fights only for its owner as the defender (`combatPieces`), so any other faction's Shipyard sits the battle out.
- **The rule now:** "If more than one other faction is on the hex, only one defends: the one in the earliest seat with units there or, with none, the Shipyard's owner. Any other faction's Shipyard sits the battle out."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** 1f2fb40

## 8. A retreat that cannot go back goes anticlockwise

- **Rule:** [Combat](../../prototypes/galactic-reach/rulebook.html#combat), Ending a battle, and the crate's battle end step.
- **The rulebook said:** attackers retreat to an adjacent hex free of enemies, "their starting hex if possible", and nothing on which hex when it is not: when they came from further away, stayed with a Move, were commissioned on the battle hex, or their starting hex is taken or full.
- **The engine does:** takes the first open neighbour in `adjacentKeys` order, which starts at the hex to the right of the battle hex and goes anticlockwise (`findRetreat`).
- **The rule now:** "If it is not, they take the first such hex going anticlockwise round the battle hex, starting from the hex to its right."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** b59f001

## 9. A retreat or an escape surveys what it reaches

- **Rule:** [Moving](../../prototypes/galactic-reach/rulebook.html#movement), and the crate's Escape decision and battle end step.
- **The rulebook said:** that a forced retreat and a paid Explorer escape are not Move orders, and nothing on whether they survey.
- **The engine does:** surveys the world or moon a retreat or an escape reaches, for everyone (`revealClusterAt`, called by `retreatFleet` and by an escape in `applyCombatAction`).
- **The rule now:** "Each still surveys a world or moon it reaches."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** 269785b

## 10. Every other card is in the Cheap row

- **Rule:** [Three market rows](../../prototypes/galactic-reach/rulebook.html#market-tiers), and the crate's market step.
- **The rulebook said:** that the Cheap row's total price is 3, the price of each design in it today, and nothing of a card below 6 at any other price.
- **The engine does:** puts every card below 6 in all, with less than 5 of each resource, in the Cheap row (`marketTier`).
- **The rule now:** the market rows table's Cheap cell reads "Below 6, with less than 5 of each resource (each of its designs costs 3)".
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/230
- **Commit:** 0a32d73

## 11. You may discard resources on your own turn

- **Rule:** [Resources](../../prototypes/galactic-reach/rulebook.html#resources), and the crate's Discard resources decision.
- **The rulebook said:** nothing. It named only the interface's "Bank exchange & discards" ([Trade](../../prototypes/galactic-reach/rulebook.html#trade)), and `docs/rules/implementation-notes.md` listed voluntary discards as an open proposal.
- **The engine does:** lets the faction whose turn it is, in Operations or Buy and outside a battle, discard any amount of one resource at a time, as no action (`discardResources`, listed as `discard_resources` in `adapter.js`).
- **The rule now:** "Discarding. On your own turn in Operations or Buy, you may discard as many of your resources as you like, one resource at a time, except during a battle. It costs no action." The implementation notes no longer call discards a proposal.
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/230
- **Commit:** 7f67448

## 12. An offer every rival rejects closes

- **Rule:** [Trade](../../prototypes/galactic-reach/rulebook.html#trade), and the crate's Reject decision.
- **The rulebook said:** nothing on an offer every rival rejects. It said each rival may accept or reject an offer, and that its author may withdraw it.
- **The engine does:** closes an offer as rejected once no answer is pending (`respondTrade`). Rivals that had passed when it was made never answer it, and one that passes later without answering keeps it open until it expires. A closed offer cannot be withdrawn.
- **The rule now:** "Once every rival still in Operations when you made it has rejected it, the offer closes."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/230
- **Commit:** 8369544
