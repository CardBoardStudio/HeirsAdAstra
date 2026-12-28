# MaxBot: habits from winning human games

## Source

Fifteen game reports by one strong player, from several earlier rulesets: 14 solo reports (12 wins, one loss, one unfinished) and one shared table. The 11 solo reports from the more recent rulesets were read action by action and compared with the rivals at the same tables. The reports themselves are private and are not in the repository.

| Mean per game | Human | Economy rival |
| --- | ---: | ---: |
| Prestige | 32.5 | 19.3 |
| Prestige from cards | 11.4 | 3.8 |
| Starter upgrades by round 6 | 1.3 | 5.6 |
| Market cards bought by round 5 | 1.5 | 0.6 |
| Settlers commissioned | 2.8 | 4.0 |
| Destroyers commissioned | 10.3 | 4.3 |
| Leftover starters converted | 26.5 | 11.9 |
| Bank exchanges | 25.7 | 10.1 |

## Policy

Only the MaxBot profile changes ([MaxBot](../../prototypes/galactic-reach/rulebook.html#maxbot)); costs, legal actions, scoring and the other profiles do not. The habits are the `MAXBOT_POLICY` values in `prototypes/galactic-reach/app.js`; `maxbotPolicy` in the engine options overrides them for a study.

1. Buy a draw-two card once worlds produce 2 Data, a second from round 6 and a third from round 11 (`drawSchedule`).
2. Value a card that scores on every use for the uses left, and wait longer for it (`repeatPrestige`, `repeatDelay`).
3. Leave starter upgrades until round 6, then Move first (`upgradeRound`, `moveFirst`).
4. Convert level I starters without an order, and exchange what production would overflow (`convertAll`, `bankOverflow`).
5. Commission one Settler at a time (`settlers`).
6. From round 10, or at 65% of the target, gather Destroyers and hunt enemy ones, and value Victory Doctrine (`raids`, `doctrine`).
7. Keep the whole price of a card with permanent Prestige through builds for up to three rounds, ahead of a relic or ship reserve (`saveRounds`).
8. Buy a Capacity Module when the next production would waste at least 2 resources even with only 1 of each kept, one unplayed module at a time (`room`).
9. Value Upgrade by what its next plays give (Colony Prestige and 2:1 trade, then Harvesters, then Shipyards), and buy it once there is a Shipyard, before the starter upgrades (`maxBotUpgradeValue`).
10. Play every Terraform drawn: finish a ring or reach a free world that is one or two hexes away, otherwise fill the ring around the home world. Buy it for what its plays add to that plan (`maxBotTerraformGoals`).

## Evidence

`scripts/browser-bot-study.cjs`, rules 42.47, target 30, MaxBot against Military Focused, Economy and Expansion, every map in all four seat rotations, full per-game archives. An even share is 25%. Differences are paired by map; ± is a 95% interval over maps.

Confirmation on 96 maps not used for any choice, 384 games per cell, no failed or unfinished games:

| Turn style | Earlier MaxBot | This change | Difference |
| --- | ---: | ---: | ---: |
| Classic turns | 31.5% | 43.8% | +12.2 ± 6.6 |
| Parallel turns | 27.3% | 45.1% | +17.7 ± 6.8 |

With the changed Economy rival of [Economy: a card that scores every turn](https://github.com/CardBoardStudio/HeirsAdAstra/blob/codex/experiment-economy-prestige-engine/docs/rules/economy-prestige-engine.md) at the table (classic turns, 128 other maps, 512 games each), the earlier MaxBot won 28.7% and this one 44.9%, a difference of +16.2 ± 5.6.

Selection, 256 maps (1,024 games) for each version, no failed or unfinished games:

| Version | MaxBot wins | Against the earlier MaxBot |
| --- | ---: | ---: |
| Earlier MaxBot | 31.1% | |
| Habits 1 to 4 and 6, up to two Settlers | 42.5% | +11.4 ± 4.3 |
| **The same with one Settler at a time (this change)** | 49.1% | +18.1 ± 4.3 |
| Two Settlers, draw cards at rounds 2, 4, 6, 8, 10, 12 | 42.0% | +10.9 ± 4.3 |
| Two Settlers, smaller deck (`lean` 6) | 41.5% | +10.4 ± 4.4 |
| Two Settlers, first bank-exchange card valued more (`bank` 30) | 36.5% | +5.5 ± 4.1 |

The selected version is the best of 15 tried on those maps, so its 49.1% is probably a little flattering; the confirmation above is the figure to use. On another 128 maps, with two Settlers, removing habit 2 took the gain from +5.5 to +0.2 points, so scoring cards matter most among the buying habits. The other habits there were within noise of each other when removed one at a time. More eager raiding (`raids` -10) with one Settler made no difference (0.0 ± 4.3 over 512 games).

Two habits seen in the reports did not help and are left out: seeking a bank-exchange card early, and keeping the deck very small.

Later variations of this version, 512 games each, also gained nothing: up to 12 late Destroyers (-2.7 ± 1.7), raids from round 8 (-2.9 ± 4.1), upgrades from round 4 (-4.9 ± 5.5), no Move-first order (-2.1 ± 5.1), a Capacity Module by round 5 (-1.2 ± 1.6) and somewhat more Harvesters (-1.8 ± 5.7). Putting Harvesters ahead of nearly everything was far worse (-36.7 ± 6.2).

## Saving for permanent Prestige

A later parallel-turn report, one human against three of these MaxBots, was replayed action by action (the result matched exactly). The human won 32 to 21, 16 and 11 in round 16, with 13 Prestige from cards against none for any MaxBot. Dyson Lattice (5 Prestige) was offered from round 9 to round 16. One MaxBot began rounds 12 to 16 holding its full price and spent it on builds, upgrades and a relic instead: its reserve for a relic no longer fitted beside the price under its limits, so it dropped the plan. Habit 7 corrects this.

Against the usual lineup the correction is small: over 1,152 paired games MaxBot's wins rose by 1.4 ± 2.4 points, which is not measurable, and its Prestige from cards by about 0.6 per game. No game failed or was left unfinished. It is kept because it corrects a plain mistake at no cost.

| Rules 43.48, 384 games per cell | Without habit 7 | With it | Difference |
| --- | ---: | ---: | ---: |
| Parallel turns, first 96 maps | 41.1% | 41.9% | +0.8 ± 4.1 |
| Parallel turns, 96 other maps | 44.3% | 47.1% | +2.9 ± 4.3 |
| Classic turns, the same other maps | 46.6% | 47.1% | +0.5 ± 3.9 |

Several other ideas from that game were tried with it (rules 43.48, parallel turns, 96 maps, 384 games each) and are left out, because none changed MaxBot's wins measurably. The first row is compared with habit 7 alone, the others with habit 7 and the first idea:

| Idea | Difference |
| --- | ---: |
| Keep Move cards while a ship is waiting | -1.3 ± 7.4 |
| Buy Victory Doctrine from round 8 | +0.5 ± 3.2 |
| The same, and hunt more once it is owned | +0.5 ± 3.5 |
| The same from round 6 | +2.1 ± 4.0 |
| Keep Destroyers further from a rival with Victory Doctrine | -0.3 ± 2.0 |

## Storage before waste

Two later parallel-turn reports from the same player were replayed. The first (43.48+dev.2, won 30 to 19 in round 14 against Military Focused, Economy and Expansion) matched exactly; the second (43.48+dev.4, won in round 15 against three MaxBots) matched until one rival move in the last round.

In the second game the human produced 180 resources and lost 10 to limits. The MaxBots produced 290, 199 and 188 and lost 93, 68 and 47. Two of them kept every limit at 4 all game: MaxBot bought modules only toward a card that did not fit. Habit 8 corrects this.

| MaxBot's wins, usual lineup, code of 23 December | Games per version | Without habit 8 | With it | Difference |
| --- | ---: | ---: | ---: | ---: |
| Parallel turns, 48 maps used to choose it | 192 | 42.2% | 52.6% | +10.4 ± 8.2 |
| Parallel turns, 96 new maps | 384 | 46.1% | 52.9% | +6.8 ± 6.2 |
| Classic turns, 48 of the new maps | 192 | 41.1% | 46.9% | +5.7 ± 9.4 |

No game failed or was left unfinished. Holding two unplayed modules, valuing Cargo Expansion more, buying cards before starter upgrades and a denser draw schedule each did no better than habit 8 alone, so they are left out. The same habit gave Economy +3.1 ± 5.8, Expansion +3.1 ± 5.8 and Military Focused +2.1 ± 5.6 (192 games each), too small to be sure of; those profiles are unchanged.

## Module splits

A later report (44.49+dev.2, exact replay) had three MaxBots with habit 8. The human lost 27 to 30 in round 17. The MaxBots still lost 22% to 33% of their production to limits: up to 35 splits of a Capacity Module tied on score, and the first one listed put all 4 points on Data. One MaxBot had limits of 4, 4, 4 and 16. Ties now go to the split that leaves the largest shortfalls smallest, for every rival.

This corrects a mistake; it is not a measured gain. Over 96 maps in parallel turns (384 games per version), MaxBot won 52.9% before, 52.6% with the fix for MaxBot alone (-0.3 ± 4.6) and 55.5% with it for all four profiles (+2.6 ± 5.1). MaxBot's highest and lowest limits ended 3.1 apart instead of 4.9.

## Upgrade and Terraform

A parallel-turn report under rules 48.53+dev.1 (exact replay) had three MaxBots with habits 1 to 8. The human won 31 to 27, 21 and 16 in round 17 and played two Upgrade cards 12 times. Upgrade was on display every round and no MaxBot bought one: in round 7 all three rated it best and could pay, but spent on starter upgrades first. Their score also left out its Prestige and its lasting 2:1 trade.

Habits 9 and 10 are judgement, **not a measured gain**: no games were played to compare them. They were checked one decision at a time on the 797 recorded MaxBot decisions, without an error; MaxBot now buys Upgrade from round 4. With a Terraform added to its hand in each of 51 rounds, it played the card beside its home world every time. An earlier study found that a MaxBot built around long Terraform bridges won less than its share, so bridges longer than two hexes come last.

## Limits

- The gain is measured against computer rivals in one lineup. It says nothing direct about play against people.
- The human wins on repeated tactical judgement (timing captures, reading the final round) that these habits do not copy.
