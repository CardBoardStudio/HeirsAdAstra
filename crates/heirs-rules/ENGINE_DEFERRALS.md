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
