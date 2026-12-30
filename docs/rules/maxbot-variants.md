# MaxBot variants

## Decision

Every computer rival is [MaxBot](../../prototypes/galactic-reach/rulebook.html#maxbot) or a variant of it. The variants open the same way and differ only in the values of `MAXBOT_VARIANTS` in `prototypes/galactic-reach/app.js`. They replace Military, Military Focused, Economy and Expansion, which remain in the engine only so that older games and reports still work.

| Rival | What it does differently |
| --- | --- |
| Warlord | Raids, captures and battle cards first, values Victory Doctrine, leaves Terraform to others |
| Expansionist | Settlers first in the Move order after relics, captures from round 8, Genesis Charter |
| Archaeologist | Two Archaeologists, relics ahead of everything else, trims its deck |
| Terraformer | No Settlers, hardly any Destroyers, saves up for Terraform and Prestige cards such as Ascendancy Codex |

There used to be a sixth rival. On December 30 the Terraformer, which put Terraform ahead of everything, was removed because it played so much like the Industrialist, and the Industrialist took its name. The tables below that list both use the old names. A game saved with either one goes on with the new Terraformer.

All four skip bank-exchange cards, which lowered every variant's win rate in the study.

## Terraform by rings

[Terraform](../../prototypes/galactic-reach/rulebook.html#terraform-cards) fills rings in order, and [worlds never merge](../../prototypes/galactic-reach/rulebook.html#separate-worlds), so no rival plans hexes to a free world. `aiTerraformGoals` lists the next two rings of each world, fewest hexes first. A world whose third ring is full, or whose next ring [holds another world's hex](../../prototypes/galactic-reach/rulebook.html#blocked-rings), gives no more goals.

Four games lost to a player also gave the variants new habits, chosen from about 17,000 tuning games played under the earlier rule:

- `saveFor`: groups of cards it saves up for, as it does for a card with permanent Prestige
- `militaryFleet`: Destroyers it has before it buys battle cards
- `idle`: extra worth of a card that uses resources its limits would lose
- `trashSpent`: trashes cards that did all their work when bought
- `shipUpgrades`: upgrades Move only with a ship to move

Tuning for 30 Prestige and separate worlds added five more:

- `lanes`: takes an Action turn for an excavation or relic it can use now (1), or for any card left in hand (2), before it goes to Buy
- `defense`: worth of a Destroyer for a Colony in danger
- `buyFloor`: the least worth of a card it buys with what is left
- `movesKept`, `constructsKept`: how many plain Moves and Constructs it keeps when it trashes

Two games against a player on December 30 added four:

- `landingReach`: how far away a Settler with Destroyers counts as a threat to a Colony (6 hexes, 3 before)
- `post`: worth of leaving one Destroyer on an open Colony within 8 hexes of an enemy Shipyard, from round 9
- `finish`: near the end, buys nothing that cannot score any more
- `joinFleet`: worth of bringing a lone Settler and the Destroyers together for a capture (Warlord only)

The most useful single change was the same for almost every variant: valuing cards that give Data.

## Guarding Colonies

A player won with three late captures, each by a Settler and one to three Destroyers, two of them built and landed in the same round. The bot that lost the Colonies had at least 8 Destroyers and no guard on any of the three, because it only looked 3 hexes around a Colony. Paired games on the same maps, one seat changed at a time, ± is a 95% interval:

| Change | Games | Wins | Effect |
| --- | ---: | ---: | --- |
| Guarding (`landingReach` 6, `post` 60), Moves after Actions | 159 | +3.1 ± 4.8 points | Worlds lost 0.52 to 0.34 a game (-0.18 ± 0.11) |
| The same before Moves waited for Actions | 218 | -1.8 ± 3.8 | Worlds lost 0.48 to 0.44 (-0.04 ± 0.07) |
| `finish`, all four variants | 1,499 | -0.5 ± 0.9 | About half as many battle cards |
| `joinFleet` 115, Warlord | 427 | +1.2 ± 4.4 | 0.17 ± 0.09 more captures a game |

- The last two rows are mostly or only from games before Moves waited for Actions.
- Rivals seldom land late themselves, so these games understate what guarding does against a player.
- Not used: keeping Settlers out of reach of stronger fleets from 5 or 7 hexes away. It cost 3 to 10 points in every seat it was tried in, in two versions.
- A bot also takes an Action turn only with something to play. About a quarter of them used to end without an action; `scripts/test-rival-habits.cjs` finds 1 in 150.

## Looking ahead

[Looking ahead](../../prototypes/galactic-reach/rulebook.html#rivals-look-ahead) (`look`, `lookSearch` in `adapter.js`) helps every variant. From round 9, before each step, a variant plays the round out on private copies of the table: once with its usual step and once with each of up to 8 other legal actions. Rivals only finish the round there. It takes another action when that leaves its Prestige, minus half of its best rival's, at least 0.9 higher.

- **Fair.** The copies hold nothing the seat may not know. Other hands, every deck, choices not yet shown, unfound relics and hidden moons are dealt again at random, from a sorted list, so their real order cannot matter. `scripts/test-rival-look-ahead.cjs` changes all of these and requires the same copy, the same scores and the same choice.
- **Repeatable.** It never uses the dice of the table, so the same position gives the same step.
- **In the browser or the server's helper** (`rivalsLookAhead`). A game takes about 10 seconds of thinking per variant. The page does it in slices of about 25 ms within the 250 ms pause before each rival's step, so nothing waits. The engine shared tables run on is far slower, so there a [helper process](../shared-tables.md#looking-ahead) looks ahead instead.
- Trying 16 or 28 actions helped only the Archaeologist, looking from round 5 or 7 helped nobody clearly, and looking two rounds ahead was worse.

## Levels

A rival's [level](../../prototypes/galactic-reach/rulebook.html#bot-levels) is part of its saved strategy name: `warlord-easy`, `warlord-moderate`, and plain `warlord` for Hard, so older saves keep playing as they did. `BOT_LEVEL_HABITS` in `app.js` holds what an easier level changes, whatever the strategy: Moderate has no `look` and buys draw cards from rounds 6 and 12, and Easy also wants at most 3 of each resource from Harvesters, plays no early Upgrade and does not guard Colonies. MaxBot itself is no longer offered; saved games, tests and studies still play it.

One seat against three Moderate rivals, 600 games a level on the same maps, 30 Prestige: Easy won 14.3% ± 2.8, Moderate 28.2% ± 3.6 and Hard 44.0% ± 4.0. Moderate as it played in PR 385, with draw cards from rounds 2, 4 and 8, won 32.8% ± 3.8.

## Evidence

Parallel turns, target 30, four seats, full per-game archives, seeds not used for any choice, the code as shipped. An even share is 25%; ± is a 95% interval. About 136,000 tuning games at 30 Prestige came first.

Every set of four from the six rivals played 200 games: 3,000 games, 2,000 per rival, none unfinished.

| Rival | Wins | Prestige | Worlds, with home | Rings | Relics | Decisive victories | Card Prestige |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Expansionist | 38.4% ± 2.1 | 26.5 | 4.1 | 0.1 | 3.3 | 0.3 | 4.2 |
| Archaeologist | 29.3% ± 2.0 | 25.2 | 3.1 | 0.1 | 4.3 | 0.5 | 3.6 |
| Industrialist | 28.5% ± 2.0 | 25.1 | 2.2 | 1.2 | 2.8 | 0.2 | 5.0 |
| Warlord | 27.6% ± 2.0 | 25.1 | 3.7 | 0.1 | 3.6 | 0.4 | 3.0 |
| Terraformer | 23.4% ± 1.9 | 24.6 | 2.1 | 1.8 | 2.5 | 0.5 | 2.6 |
| MaxBot | 2.8% ± 0.7 | 17.8 | 2.6 | 0.1 | 2.2 | 0.4 | 2.2 |

Each version in the same seat against the new rivals, on the same 240 maps:

| Seat | New | New without looking ahead | Before this change |
| --- | ---: | ---: | ---: |
| Archaeologist | 27.5% | 22.1% | 22.5% |
| Expansionist | 36.2% | 26.7% | 14.6% |
| Industrialist | 27.5% | 13.8% | 15.4% |
| Terraformer | 25.4% | 15.8% | 15.4% |
| Warlord | 27.5% | 16.7% | 10.0% |

Each of these is ± 4 to 6 points.

After those two tests the Archaeologist got two changed values: a first draw each turn is worth more to it, and capturing ships is worth moving for. In its own seat, on the same fresh maps, that won 34.8% against 30.9% before (771 paired games, +4.0 ± 3.6), so the tables above slightly understate it. The best guesses for the other four seats showed no clear gain in 400 to 800 games each and were left out.

## Evidence before the ring rule

`scripts/browser-bot-study.cjs --plan`, parallel turns, target 100, four seats, full per-game archives. Every set of four from the six rivals played 200 games on seeds not used for any choice: 3,000 games, 2,000 per rival, no failed or unfinished games. An even share is 25%; ± is a 95% interval.

| Rival | Wins | Prestige | Colonies, with home | Rings | Relics | Decisive victories | Card Prestige | Destroyers | Settlers |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Terraformer | 30.0% ± 2.0 | 85 | 3.3 | 1.7 | 1.7 | 0.7 | 12 | 8.4 | 2.4 |
| Industrialist | 29.3% ± 2.0 | 83 | 2.0 | 0.6 | 3.3 | 0.3 | 27 | 2.4 | 0 |
| Expansionist | 26.7% ± 1.9 | 85 | 4.4 | 0.1 | 2.5 | 0.5 | 11 | 10.8 | 5.1 |
| Archaeologist | 25.6% ± 1.9 | 83 | 2.8 | 0.2 | 4.5 | 0.7 | 12 | 7.4 | 2.3 |
| Warlord | 22.1% ± 1.8 | 79 | 2.9 | 0.2 | 2.9 | 2.6 | 9 | 12.7 | 2.3 |
| MaxBot | 16.2% ± 1.6 | 76 | 3.0 | 0.3 | 2.7 | 0.9 | 14 | 9.4 | 2.5 |

MaxBot is unchanged and was tuned before the target of 100. The variants were tuned on other games, in eight versions.

Earlier bots in the seat of the variant that replaces them, against the same final rivals on the same 220 maps:

| Seat | Final | First version | Old bots |
| --- | ---: | ---: | --- |
| Warlord | 21.4% | 15.0% | Military 5.0%, Military Focused 0.9% |
| Expansionist | 25.5% | 13.2% | Expansion 7.7% |
| Terraformer | 26.4% | 19.5% | |
| Archaeologist | 29.5% | 17.7% | |
| Industrialist | 30.9% | 15.5% | Economy 20.9% |

## What the games show

- Skipping bank-exchange cards helped every variant, and fetching relics before raiding helped most of them.
- Fighting costs wins. An earlier Warlord that fought less than half as often (1.0 decisive victories a game) won 29.1% in the same seat. No single change among 23 made the final one win clearly more.
- The Industrialist without Settlers wins at least as often as with one, but it needs other worlds. In 56% of its games it held only its home world, and it won 9% of those. With a world joined by Terraform and none from Worldseed it won 48%, and with a Colony founded by Worldseed 61%.

## Option: a stronger MaxBot

MaxBot is unchanged and now falls behind: 4.2% ± 2.5 in the test above. Looking ahead alone gives it 6.7% ± 3.2, and looking ahead with the general habits the variants share (Data cards, Upgrades from round 5, 8 Harvesters, no exchange cards) 16.7% ± 4.7. It is not part of this change.
