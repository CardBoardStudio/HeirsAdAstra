# Max's tutorial and on-table guidance

Max’s tutorial runs against the rules version declared in `prototypes/galactic-reach/tutorial.js`. Players can find it in the rulebook under [Max’s tutorial](../../prototypes/galactic-reach/rulebook.html#learn-to-play) and [Guidance](../../prototypes/galactic-reach/rulebook.html#guidance) sections.

## Two layers

**Guidance** runs in every solo and shared game unless the player switches it off (Guidance in the game menu; stored in `localStorage` `galactic-reach-guide-v1`). On each of your turns it shows one note about one element: the card to use, the lit hex, the affordable supply card, or Pass & buy / Finish Buy. That element gets a cyan ring, a gentle bounce (a still glow for reduced motion) and an arrow; a destination the note names (the Data hex, the nearest free world) gets a dashed ring. Notes call cards cards ("Construct card") and say what to do this turn: cards left in hand are discarded at Cleanup, only resources carry over. The opening it suggests is a Data Harvester, then a Shipyard. The first time a mechanic matters (first Operations turn, Buy turn, Shipyard, Colonize or Probe card, located relic, full resource, Capacity Module, battle, half the Prestige goal), it explains that rule once, with a rulebook link, and remembers that it did. It reads the table through `guidePort()` in `app.js`: the same questions the hand, Sector Scan and market ask (`availableContextOrders`, `canAfford`, `purchaseCost`, …). It never changes the game.

**Max's tutorial** (`index.html?tutorial=1`) opens from the game menu beside **New game**. It uses a fixed deal with three scripted rivals that build on their home worlds during Operations. The tutorial speaks directly to the player in a panel at the top center of the desktop table. The briefing starts at the 30 Prestige goal and highlights all seven hexes around each of the four starting Colonies before covering Operations turns, the building and unit legend, and the resource tracker. The fixed hand contains three Constructs and two Moves, with another Move in discard. The player converts both Moves to Energy and one Construct to Matter, then uses the other Constructs for Harvesters on Data and Life. Progress resumes by step ID. Each step names its anchor element, its rulebook section and either a predicate on the game state or `info: true`. A step that teaches an action advances only when the player's own action has made its predicate true (alternative solutions count, for example dragging the card instead of pressing its order). Its note has no Next and no button that finds, selects or does the action: the lit card or control, on the table or in its window, is the way on. A reading step (the score track, your home world, the new round, how to win) asks for no click on the table and goes on with **Next**.

**Show, don't tell.** A tutorial hand-card step starts with only that card glowing and gently growing; the other cards do not run the turn glow. The lit card is always the one the player acts on next. As a step starts, the walkthrough brings what it lights into view. The speech bubble, pointer, and board cues appear before the learner inspects the card. Hover or keyboard focus brings the card controls into use. Reduced motion keeps a steady cue. Each step's text is one or two short sentences. The rest is shown on the real table by the stage layer in `guide.js`: a spotlight dims everything but the parts the step is about, callout labels name all those parts at once (on the resource card, a dial's last filled hex, last outlined hex and gold limit hex, or the dial itself when it shows none; on Max's mat, its Now row, Rate row and limit pip; the Colony hex that produces), and a ghost card glides along a dashed path from the marked card to where it should be dropped. Hexes are ringed with their own hexagonal ring. With reduced motion the ghost, pulses and bounce stop; the dashed path, rings and labels stay. Own-game guidance uses the same callouts, labelled one at a time, and ghost drag, without the spotlight.

## Lessons

| Lesson | The player does | Rulebook | Advances when |
| --- | --- | --- | --- |
| First expedition | Reads the 30 Prestige goal, score breakdown, Operations and Buy overview, building legend and resource tracker | `#victory`, `#round`, `#building`, `#player-mat` | Next |
| Resources | Drags a Move to the tracker, uses the second Move's Convert button, and converts a Construct | `#player-mat`, `#resources` | Each conversion resolves |
| Orders | Uses Construct on Data, then on Life. Each Harvester produces 2 of its hex's resource each round | `#orders`, `#building` | A Harvester exists on each resource type |
| The round | Converts the rest of the hand, one lit card corner at a time; the empty hand passes by itself (the note says so and lights the table's notice of it), so the player buys Living Archives and finishes Buy, then reads the new round (new hand, deck, discard and production labelled): unused cards were discarded, resources carried over | `#round`, `#buy`, `#cleanup-draw`, `#deck-inspection` | Nothing left worth converting; the round advanced; Next |
| Ships | Builds a Shipyard and commissions a Settler at that Shipyard | `#building` | The Settler exists |
| Colonies | Draws Colonize at cleanup, flies the Settler to a neutral world’s center, and founds a Colony | `#orders` | The Settler is on the center; one more Colony |
| Archaeologists | Commissions an Archaeologist and moves it on its own | `#building`, `#movement` | The Archaeologist moves |
| Relics | Plays Living Archives to draw Probe / Excavate, probes, flies to the ◈ and excavates | `#movement`, `#excavation`, `#alien-relics` | A relic is located, reached, then excavated |
| The bank | Trades 4 Energy for 1 of another resource on the mat | `#trade` | That resource rose |
| Your Buy turn | Passes; buys a market card; upgrades a starter; buys a Capacity Module; trashes a card; finishes Buy | `#buy`, `#market-tiers`, `#capacity-module` | Each purchase, upgrade or trash is seen; the round advanced |
| Capacity | Plays the Capacity Module and splits its 4 points | `#storage-allocation` | The Storage pile holds a module |
| Combat | Commissions a Fleet, moves it onto a rival Archaeologist and picks tactics | `#combat`, `#combat-tactics` | The battle report is closed; the lesson explains that civilian-only victories give no Prestige |
| Winning | Reads their score and the goal on the score track | `#victory`, `#victory-target` | Next |

## Staged positions

Real play would take many rounds to reach some lessons, so the walkthrough stages them through `guidePort().stage`, which exists only in tutorial mode. Each staging step is said in the coach mark and the game log ("Tutorial supply: …", "Tutorial fast-forward: …"):

The practice deck prioritizes Colonize in the next round after commissioning the Settler and keeps Probe / Excavate for the Living Archives exercise. Cards are awarded to discard by normal construction and enter the hand only via the engine's draws and reshuffles in these lessons.

- At a lesson's start: a named hand, resources for practice, or a Shipyard if the player skipped its construction lesson. Combat positions a rival Archaeologist within reach. The player commissions and moves their own ships.
- During a step, once per turn and only when the step cannot otherwise be completed: one missing card or the resources the step needs.

Staging edits the tutorial's own saved state only. The tutorial saves under `galactic-reach-tutorial-*` keys (the `TUTORIAL` save namespace in `app.js`) and its progress under `galactic-reach-tutorial-progress-v1`, so starting, replaying, skipping or leaving it never reads or writes a guest save. Progress names the current step. The practice save keeps the deterministic random generator and engine serials together with the board, so the same actions continue the same way through reload or Undo. The presentation omits elapsed turn-time measurements to keep the practice state repeatable. A save from another rules version starts at the briefing. Choosing **Max's tutorial** resumes a lesson left in progress or deals a new expedition after completion. **Restart tutorial** clears the practice keys and deals the same opening. If another tab clears the progress, the open practice game reloads.

## Controls

Every note has Back and a quieter Exit tutorial, with Skip lesson as a small link. A reading step, or a step being reviewed, also has Next (primary); a step that waits for an action has no primary button. Back reviews earlier steps (Next returns), Skip lesson stages the next lesson's position, Exit returns to the normal game, and the menu's Restart tutorial deals the practice game again. Inside a battle or a choice window, the note sits at the top of that window. If another window is open, the note says to close it first.

## Keeping it true

When a PR changes a rule a lesson teaches, update that lesson’s dialogue, staging and predicate in `tutorial.js`, and the matching guidance note in `guide.js`, in the same PR. The release script updates the tutorial’s rules version during a rules-changing cut. Run the walkthrough end to end: `chrome-devtools-axi open 'http://127.0.0.1:PORT/galactic-reach/?tutorial=1'`, then `chrome-devtools-axi run < scripts/tutorial-walkthrough.axi.js`. It completes every step with real pointer input and fails on a step that does not advance.
