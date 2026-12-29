# MaxBot variants

## Decision

Every computer rival is [MaxBot](../../prototypes/galactic-reach/rulebook.html#maxbot) or a variant of it. The variants open the same way and differ only in the values of `MAXBOT_VARIANTS` in `prototypes/galactic-reach/app.js`. They replace Military, Military Focused, Economy and Expansion, which remain in the engine only so that older games and reports still work.

| Rival | What it does differently |
| --- | --- |
| Warlord | Destroyers before other builds, raids from round 7, values battle cards and Victory Doctrine, captures |
| Expansionist | Two Settlers at a time, Settlers first in the Move order after relics, captures from round 8, Genesis Charter |
| Terraformer | No Settlers, Terraform and Matter Creation first, saving up for them when needed |
| Archaeologist | Up to three Archaeologists, relics ahead of everything else |
| Industrialist | No Settlers, hardly any Destroyers, saves up for Terraform and Prestige cards such as Ascendancy Codex |

All five skip bank-exchange cards, which lowered every variant's win rate in the study.

## Terraform by rings

[Terraform](../../prototypes/galactic-reach/rulebook.html#terraform-cards) fills rings in order, and [worlds never merge](../../prototypes/galactic-reach/rulebook.html#separate-worlds), so no rival plans hexes to a free world. `aiTerraformGoals` lists the next two rings of each world, fewest hexes first. A world whose third ring is full, or whose next ring [holds another world's hex](../../prototypes/galactic-reach/rulebook.html#blocked-rings), gives no more goals.

Four games lost to a player also gave the variants new habits, chosen from about 17,000 tuning games played under the earlier rule:

- `saveFor`: groups of cards it saves up for, as it does for a card with permanent Prestige
- `militaryFleet`: Destroyers it has before it buys battle cards
- `idle`: extra worth of a card that uses resources its limits would lose
- `trashSpent`: trashes cards that did all their work when bought
- `shipUpgrades`: upgrades Move only with a ship to move

With the ring rule, when Terraform still joined free worlds to a Colony, every set of four from the six rivals played 60 games on fresh seeds: 900 games, 600 per rival, none unfinished. Under the earlier rule Terraformer won 45% with these habits and longer bridges. The values have not been tuned further for the ring rule. These games had Matter Creation at 3 Matter; it now costs 5.

| Rival | Wins | Prestige | Worlds, with home | Rings | Relics | Decisive victories | Card Prestige |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Industrialist | 33.0% ± 3.8 | 84 | 2.1 | 1.7 | 2.4 | 0.1 | 22 |
| Terraformer | 32.2% ± 3.7 | 84 | 2.2 | 2.1 | 2.0 | 1.3 | 14 |
| Archaeologist | 31.2% ± 3.7 | 86 | 3.0 | 0.1 | 4.7 | 0.7 | 12 |
| Expansionist | 24.7% ± 3.4 | 84 | 4.5 | 0.0 | 2.4 | 0.5 | 10 |
| Warlord | 16.2% ± 2.9 | 75 | 2.9 | 0.1 | 2.8 | 2.3 | 8 |
| MaxBot | 12.8% ± 2.7 | 74 | 3.1 | 0.1 | 2.7 | 0.9 | 12 |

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

MaxBot with only the general habits the variants share (`harvesters` 6, `relicMove` 90, `drawSchedule` [2,4,8], `favor` {biomass:6}, exchange cards -10) won 28.8% ± 2.6 in another 1,800 games with all six rivals. The variants then won 21.8% to 27.1%. It is not part of this change.
