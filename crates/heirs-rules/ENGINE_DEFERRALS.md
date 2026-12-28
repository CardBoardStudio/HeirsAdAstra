# Where the rulebook deferred to the engine

Porting a rule into this crate compares the canonical rulebook (`prototypes/galactic-reach/rulebook.html`) with the JavaScript engine (`prototypes/galactic-reach/app.js`). Where the two differ, or where the rulebook is silent and the engine decides, the engine's behaviour is the rule: `app.js` stays as it is, this crate follows it, and the rulebook text and the rule's doc comment in `src/rules.rs` change to state it.

Each case is one commit, so it can be reverted alone. This is the list of those commits, one entry per case, newest last.

**To revert a case**, undo its commit; the commit's statement tests go with it. How depends on how its pull request merged:

- **Merged with a merge commit** (#229 to #233): the case's own commit is on `main`, and its entry says so. Run `git revert <commit>`.
- **Squash-merged** (#219, #222 and #227): the case's own commit is not on `main`. Its entry names it and the squash commit on `main` that holds it with the rest of its pull request, so reverting the squash commit would undo the whole pull request. GitHub keeps the case's own commit with the pull request: from a clone with that commit fetched, run `git show <commit> | git apply -R`.

After either, remove the case's sentence from the pull request's `changes/` entry if that entry has not been released yet. Reverting restores the old rulebook text only: the engine, and this crate with it, keep the behaviour, and the replay still passes. To change how the game plays, change `app.js` and this crate's rule together.

## 1. Build on an empty hex you already own

- **Rule:** [Building](../../prototypes/galactic-reach/rulebook.html#building), and the Build Harvester and Build Shipyard orders.
- **The rulebook said:** nothing. It let you build on an empty, unowned hex next to one you own, on a world whose Colony you hold, and replace an enemy Harvester after capturing a Colony.
- **The engine does:** lets a faction build on an empty hex it already owns, on any world, even one whose Colony it does not hold (`canBuildStructureAt`).
- **The rule now:** "On an empty hex you already own, you may build too, on any world, even one whose Colony you do not hold."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/219
- **Commit:** 0795f06, squash-merged into 8872827 on `main`

## 2. Leave a hostile hex you start on

- **Rule:** [Moving](../../prototypes/galactic-reach/rulebook.html#movement), and the Move order.
- **The rulebook said:** nothing. It said a group may end its move on a hostile hex but never move through one.
- **The engine does:** lets a group leave a hostile hex it starts its move on (`movementRoutes` expands the starting hex even when it is hostile).
- **The rule now:** "A group that starts its move on a hostile hex may leave it."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/222
- **Commit:** 36b2424, squash-merged into a69abc5 on `main`

## 3. A turn takes any number of actions, not one

- **Rule:** [Your first minute](../../prototypes/galactic-reach/rulebook.html#start); the turn rule itself is [As many actions as you like, or one move](../../prototypes/galactic-reach/rulebook.html#operations-actions).
- **The rulebook said:** "Take one action. Convert any cards you need, then use one order or offer a trade. Then the next faction acts."
- **The engine does:** keeps an Operations turn open after each non-movement action, with no limit (`completeAction`), until End turn (`endOperationsTurn`), Pass & buy (`passOperations`) or a Move, which must be the turn's only action.
- **The rule now:** "Take your turn. Convert any cards you need, then use any number of non-movement orders and trade offers. A move must be your turn’s first and only action." This is the turn rule of #223. The step no longer says the next faction acts, because once every other faction has passed, the last faction keeps taking Operations turns until it passes too (entry 4). The crate's Move order and End turn command already said so.
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/227
- **Commit:** e08b591, then e442fe0 ("Rulebook: the first-minute turn states the turn rule of #223"), which set the wording above; both squash-merged into 9425006 on `main`. To revert this case, undo e442fe0 first.

## 4. The last faction in Operations takes its turns in a row

- **Rule:** [As many actions as you like, or one move](../../prototypes/galactic-reach/rulebook.html#operations-actions), and the crate's turn order step.
- **The rulebook said:** nothing. It said factions alternate Operations turns until each passes.
- **The engine does:** when a turn ends, the next turn goes to the next faction that has not passed, so once every other faction has passed, play comes back to the same faction (`startOperationsTurn`). Each of those turns may hold a Move.
- **The rule now:** "Once every other faction has passed, your turns follow one another until you pass too."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/227
- **Commit:** 7dff770, squash-merged into 9425006 on `main`

## 5. After a Construct's battle, your turn goes on

- **Rule:** [Combat](../../prototypes/galactic-reach/rulebook.html#combat), and the crate's Battle step.
- **The rulebook said:** "Finish the battle before completing that action: Move ends the turn; Construct may leave one non-movement action." That is the two-action turn's wording.
- **The engine does:** once the battle is over, completes the Construct with `completeAction`, which counts it as one action and leaves the turn open, as after any other order (`performConstructOrder`'s pending build order, `finalizeCombat`).
- **The rule now:** "Finish the battle before completing that action: Move ends the turn; Construct counts as one action, and your turn goes on as after any other order."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** fdbb9ce, on `main`

## 6. All your units on the battle hex attack

- **Rule:** [Combat](../../prototypes/galactic-reach/rulebook.html#combat), and the crate's Battle step.
- **The rulebook said:** nothing on who attacks when a Move starts a battle. It said only that a commissioned unit attacks "with your other ships there" ([Building](../../prototypes/galactic-reach/rulebook.html#building)).
- **The engine does:** builds the attacking side from every unit the faction has on the hex (`combatPieces`, called by `resolveCombat`), not only the units the Move took: a group that stays with a Move that has no movement fights beside the units it left, and a group that joins units already there fights with them.
- **The rule now:** "All your units on the hex attack, not only those the Move took."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** 6807297, on `main`

## 7. Only one faction defends a battle

- **Rule:** [Combat](../../prototypes/galactic-reach/rulebook.html#combat), and the crate's Battle step.
- **The rulebook said:** nothing on who defends when more than one other faction is on the hex, as when two factions' ships share it, or one faction's ships stand on another's Shipyard.
- **The engine does:** the earliest seat with units on the hex defends alone, or with none the Shipyard's owner (`findDefender`); a Shipyard fights only for its owner as the defender (`combatPieces`), so any other faction's Shipyard sits the battle out.
- **The rule now:** "If more than one other faction is on the hex, only one defends: the one in the earliest seat with units there or, with none, the Shipyard's owner. Any other faction's Shipyard sits the battle out."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** 56c99d3, on `main`

## 8. A retreat that cannot go back goes anticlockwise

- **Rule:** [Combat](../../prototypes/galactic-reach/rulebook.html#combat), Ending a battle, and the crate's battle end step.
- **The rulebook said:** attackers retreat to an adjacent hex free of enemies, "their starting hex if possible", and nothing on which hex when it is not: when they came from further away, stayed with a Move, were commissioned on the battle hex, or their starting hex is taken or full.
- **The engine does:** takes the first open neighbour in `adjacentKeys` order, which starts at the hex to the right of the battle hex and goes anticlockwise (`findRetreat`).
- **The rule now:** "If it is not, they take the first such hex going anticlockwise round the battle hex, starting from the hex to its right."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** fb4e49b, on `main`

## 9. A retreat or an escape surveys what it reaches

- **Rule:** [Moving](../../prototypes/galactic-reach/rulebook.html#movement), and the crate's Escape decision and battle end step.
- **The rulebook said:** that a forced retreat and a paid Explorer escape are not Move orders, and nothing on whether they survey.
- **The engine does:** surveys the world or moon a retreat or an escape reaches, for everyone (`revealClusterAt`, called by `retreatFleet` and by an escape in `applyCombatAction`).
- **The rule now:** "Each still surveys a world or moon it reaches."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/229
- **Commit:** ac71f20, on `main`

## 10. Every other card is in the Cheap row

- **Rule:** [Three market rows](../../prototypes/galactic-reach/rulebook.html#market-tiers), and the crate's market step.
- **The rulebook said:** that the Cheap row's total price is 3, the price of each design in it today, and nothing of a card below 6 at any other price.
- **The engine does:** puts every card below 6 in all, with less than 5 of each resource, in the Cheap row (`marketTier`).
- **The rule now:** the market rows table's Cheap cell reads "Below 6, with less than 5 of each resource (each of its designs costs 3)".
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/230
- **Commit:** 3971dfb, on `main`
- **Since then:** the Enhancements cards cost one less, and the total alone set a card's row: 4 to 7 was Moderate, and below 4 was Cheap. Later still, several cards cost less without changing row, so each design now names its own row (`row`).

## 11. You may discard resources on your own turn

- **Rule:** [Resources](../../prototypes/galactic-reach/rulebook.html#resources), and the crate's Discard resources decision.
- **The rulebook said:** nothing. It named only the interface's "Bank exchange & discards" ([Trade](../../prototypes/galactic-reach/rulebook.html#trade)), and `docs/rules/implementation-notes.md` listed voluntary discards as an open proposal.
- **The engine does:** lets the faction whose turn it is, in Operations or Buy and outside a battle, discard any amount of one resource at a time, as no action (`discardResources`, listed as `discard_resources` in `adapter.js`).
- **The rule now:** "Discarding. On your own turn in Operations or Buy, you may discard as many of your resources as you like, one resource at a time, except during a battle. It costs no action." The implementation notes no longer call discards a proposal.
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/230
- **Commit:** bb6eff5, on `main`

## 12. An offer every rival rejects closes

- **Rule:** [Trade](../../prototypes/galactic-reach/rulebook.html#trade), and the crate's Reject decision.
- **The rulebook said:** nothing on an offer every rival rejects. It said each rival may accept or reject an offer, and that its author may withdraw it.
- **The engine does:** closes an offer as rejected once no answer is pending (`respondTrade`). Rivals that had passed when it was made never answer it, and one that passes later without answering keeps it open until it expires. A closed offer cannot be withdrawn.
- **The rule now:** "Once every rival still in Operations when you made it has rejected it, the offer closes."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/230
- **Commit:** 5d9dd72, on `main`

## 13. Echoes of the First Dawn reaches cards in play

- **Rule:** [Where your cards go](../../prototypes/galactic-reach/rulebook.html#gaining-cards), and the crate's Echoes of the First Dawn decision.
- **The rulebook said:** "Used cards stay in play until cleanup … No draw or recovery effect can reach them", while [Relic chains](../../prototypes/galactic-reach/rulebook.html#relic-chains) lets Echoes return two cards from In play.
- **The engine does:** moves the chosen cards from In play to the hand (`applyRelicAction`), a converted level I starter included, which may then be converted again (`canConvertCard`).
- **The rule now:** "No draw can reach them, and only Echoes of the First Dawn returns them to your hand".
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/231
- **Commit:** f1e0fac, on `main`

## 14. Worldseed surveys the world it founds a Colony on

- **Rule:** Worldseed in [Alien relics](../../prototypes/galactic-reach/rulebook.html#alien-relics), and the crate's Worldseed order.
- **The rulebook said:** nothing on whether founding a Colony with Worldseed surveys the world.
- **The engine does:** surveys the world for everyone (`revealClusterAt`, called by `applyRelicAction`).
- **The rule now:** "Founding it surveys that world for everyone."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/231
- **Commit:** 30d6dab, on `main`

## 15. Horizon Sail and Gravity Scepter survey what they reach

- **Rule:** Surveys in [Exploring & relics](../../prototypes/galactic-reach/rulebook.html#exploring), and the crate's Horizon Sail and Gravity Scepter decisions.
- **The rulebook said:** that a Settler, Fleet or Explorer ending a move on a world or moon surveys it, and ([Targets and destinations](../../prototypes/galactic-reach/rulebook.html#relic-targeting)) that units Starfarer's Compass moves survey as usual on arrival; nothing on units Horizon Sail or Gravity Scepter moves.
- **The engine does:** moves them with `executeMove`, which surveys the world or moon they reach for everyone (`revealClusterAt`), for the moved faction.
- **The rule now:** "Units that Horizon Sail or Gravity Scepter moves survey a world or moon they reach in the same way."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/231
- **Commit:** ce8afb7, on `main`

## 16. Horizon Sail summons only to a world or moon hex

- **Rule:** [Targets and destinations](../../prototypes/galactic-reach/rulebook.html#relic-targeting), and the crate's Horizon Sail decision.
- **The rulebook said:** that Horizon Sail brings a group "to your ships, Colony or Shipyard on an enemy-free hex"; the card says "to your ships, Colony or Shipyard".
- **The engine does:** takes destinations only from world and moon hexes (`relicOperations` lists them from `state.planets`), so your ships in open space never receive the summons.
- **The rule now:** "to your ships, Colony or Shipyard on an enemy-free world or moon hex during Operations, never to ships in open space".
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/231
- **Commit:** 5e1ea21, on `main`

## 17. A Prismatic Reservoir needs a limit above its floor

- **Rule:** Prismatic Reservoir in [Alien relics](../../prototypes/galactic-reach/rulebook.html#alien-relics) and [Prismatic Reservoir](../../prototypes/galactic-reach/rulebook.html#relic-capacity), and the crate's Prismatic Reservoir decision.
- **The rulebook said:** nothing on when the Reservoir may be played; it said you move any number of capacity points between limits, none below 4 or what you hold.
- **The engine does:** lists the Reservoir only when at least one limit is above both the starting limit and what the faction holds of it (`relicOperations`).
- **The rule now:** "You can play it only when at least one limit is above both 4 and what you hold of it."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/231
- **Commit:** 7499440, on `main`

## 18. While a Reservoir is drafted, nobody converts, banks or discards

- **Rule:** [Free actions](../../prototypes/galactic-reach/rulebook.html#free-economy) and [Prismatic Reservoir](../../prototypes/galactic-reach/rulebook.html#relic-capacity), and the crate's Prismatic Reservoir decision.
- **The rulebook said:** nothing on what may happen while a draft is open; free actions paused only "during battles and mandatory choices".
- **The engine does:** refuses every faction's conversions, bank exchanges and discards while a draft is pending (`canManageResources`), and lists the drafting faction only the draft's own choices (`relicDraftActions`).
- **The rule now:** "While a Prismatic Reservoir is drafted, nobody converts, trades with the bank or discards until it is confirmed or cancelled."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/231
- **Commit:** ae9501a, on `main`

## 19. Genesis Charter scores for a Colony it captures too

- **Rule:** Printed on cards in [How to win](../../prototypes/galactic-reach/rulebook.html#victory), and the crate's Victory step.
- **The rulebook said:** "Genesis Charter 2 per Colony it founds", while [Colonies](../../prototypes/galactic-reach/rulebook.html#colonies) lets the card capture a Colony with the Fleet.
- **The engine does:** awards the card's Prestige whether its order founds or captures the Colony (`colonizePlanet`, with `colonyTerms`).
- **The rule now:** "Genesis Charter 2 per Colony it founds or captures".
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/232
- **Commit:** 312d360, on `main`

## 20. After a Crown, a decisive victory needs a Fleet that remains

- **Rule:** Crown of the Usurper in [Timing](../../prototypes/galactic-reach/rulebook.html#relic-timing), and the crate's Crown of the Usurper decision.
- **The rulebook said:** that once Crown of the Usurper takes a Fleet, "destroying every remaining opposing unit still earns a decisive victory", even when the Fleet taken was the enemy's only one.
- **The engine does:** judges a decisive victory on the losing side's pieces at the battle's end, which no longer hold the Fleet taken, and scores it only if one of them is a Fleet (`finishCombat`).
- **The rule now:** "A Fleet you take no longer counts as the enemy's: destroying every enemy unit that remains earns a decisive victory only if one of them is a Fleet."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/232
- **Commit:** f0790b1, on `main`

## 21. Phoenix Crucible rebuilds the ships destroyed on your side

- **Rule:** Phoenix Crucible in [Timing](../../prototypes/galactic-reach/rulebook.html#relic-timing) and [Alien relics](../../prototypes/galactic-reach/rulebook.html#alien-relics), and the crate's Phoenix Crucible decision.
- **The rulebook said:** that Phoenix Crucible rebuilds ships "you lost in that battle", and nothing on a Fleet that changed sides with Crown of the Usurper.
- **The engine does:** counts the pieces destroyed on the side's own list at the battle's end, which holds a Fleet it took and not one taken from it (`battleRelicActions`).
- **The rule now:** "The ships you lost are those destroyed fighting on your side: a Fleet you took with Crown of the Usurper counts, and one taken from you does not."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/232
- **Commit:** 830bf15, on `main`

## 22. After an action, movement next turn ends the turn rather than passing

- **Rule:** [Turns with nothing to decide finish for you](../../prototypes/galactic-reach/rulebook.html#automatic-turns), and the crate's Automatic turns step.
- **The rulebook said:** "If no Operations card or conversion can be played, the table passes you to Buy, even if unusable cards remain in hand"; it ended the turn instead only "if only movement action cards remain".
- **The engine does:** with nothing to play now, ends the turn rather than passing whenever the faction has taken an action and movement is available next turn, unusable cards in hand or not (`automaticTurnAction` in `adapter.js`).
- **The rule now:** "But after an action, if movement is available next turn, your turn ends instead, without passing for the round."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/233
- **Commit:** db03bc5, on `main`

## 23. Only a bank exchange that pays for an order holds an Operations turn open

- **Rule:** [Turns with nothing to decide finish for you](../../prototypes/galactic-reach/rulebook.html#automatic-turns), and the crate's Automatic turns step.
- **The rulebook said:** "Relevant resource choices stay available" and "Posting a new trade offer alone does not hold the turn open", but not which resource choices hold an Operations turn open.
- **The engine does:** waits only when a bank exchange could pay for an order or relic the faction could then play; withdrawing an offer, discarding and any other bank exchange do not hold the turn (`automaticTurnAction` and `bankFundsOperation` in `adapter.js`, `bankPlanForCost` in `app.js`).
- **The rule now:** "On an Operations turn the table also waits when a bank exchange could pay for an order or relic you could then play. Posting or withdrawing a trade offer, discarding, and a bank exchange that pays for none of them never hold the turn open."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/233
- **Commit:** a51fcb8, on `main`

## 24. An exchange card you could play holds a Buy turn open

- **Rule:** [Exchange cards](../../prototypes/galactic-reach/rulebook.html#exchange-orders) and [Turns with nothing to decide finish for you](../../prototypes/galactic-reach/rulebook.html#automatic-turns), and the crate's Automatic turns step.
- **The rulebook said:** "A Buy turn ends when you cannot buy, upgrade or trash anything, and have no conversion or Buy effect to use"; an exchange card is played free on your Buy turn, but it is not a Buy effect.
- **The engine does:** holds the Buy turn open while an exchange card in hand can be played (`humanBuyHasChoice`, with `canPlayExchange`).
- **The rule now:** "An exchange card you could play holds your Buy turn open: the table does not finish it for you."
- **Pull request:** https://github.com/CardBoardStudio/HeirsAdAstra/pull/233
- **Commit:** 30bf608, on `main`
