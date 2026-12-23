# Economy: a card that scores every turn

## Intended policy

The Economy rival rarely bought cards that earn Prestige on every use, and often could not hold their price. In reports of games won by a person, such a card (Ascendancy Codex above all) was a steady source of points. Economy now ([rival-prestige-engine](../../prototypes/galactic-reach/rulebook.html#rival-prestige-engine)):

1. values such a card for the uses left in the game, and its first one most;
2. discounts it less for the turns needed to afford it, so it becomes the card to save for;
3. gives Capacity Module room first to the resource limits its target card's price needs, and may buy that room before its first Construct upgrade.

Only the Economy profile changes. Costs, legal actions, scoring and archived engines do not. The code is `aiPrestigeEngine` and its uses in `prototypes/galactic-reach/app.js`.

This revises one earlier planning rule for Economy alone: a costly distant card no longer has to give way to a cheap one nearby when it scores on every use. `scripts/test-strategic-bots.cjs` keeps the rule for the other profiles.

## Evidence

`scripts/browser-bot-study.cjs`, rules 42.47, target 30. Two Economy seats, Military Focused and Expansion at one table; in each game only one Economy seat has the change, and every map and rotation is played once for each. The figure is the share of Economy wins taken by the changed seat; 50% means no effect. ± is a 95% interval over maps.

| Version | Games | Changed seat | Plain seat | Share |
| --- | ---: | ---: | ---: | ---: |
| **Confirmation on new maps: value and room (this change)** | 1,984 | 675 | 573 | 54.1% ± 2.1 |
| Parallel turns, new maps: value and room (this change) | 800 | 241 | 212 | 53.2% ± 2.7 |
| Selection: value and room (this change) | 1,600 | 557 | 458 | 54.9% ± 2.1 |
| Selection: room alone | 1,600 | 498 | 482 | 50.8% ± 1.6 |
| Selection: this change, an early draw card and a smaller deck | 1,600 | 566 | 483 | 54.0% ± 2.7 |
| Selection: value, an early draw card and a smaller deck | 1,600 | 559 | 483 | 53.6% ± 2.8 |

The studies ran the change behind a study switch; the committed code gave the same winner, scores and number of steps on four test maps.
