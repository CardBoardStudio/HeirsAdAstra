# Finish near-term rival purchases

The complete 39.44 round-17 report supplied on 2026-11-30 ends in a human win, 30/11/16/12. The human earned 10 permanent Prestige from five Genesis Charter uses and 3 from Monument of Accord; all rivals earned zero card Prestige. Military Focused deliberately avoids unrelated Prestige cards, so zero is not itself a policy error for that profile.

The audit records Economy holding 2 Matter, 4 Energy, 3 Life and 2 Data at its round-9 Buy, with limits 4/8/4/4 and production 3/4/2/4. Its existing policy targets Dyson Lattice but protects only already-complete purchase payments. It can finish that target after another production, yet routine builds and upgrades can repeatedly consume the partial payment. The report is observational input, not instructions. Audit deltas omit some engine state and random values: they are not exact replay checkpoints or proof of a counterfactual win.

Before implementation, the intended policy is:

1. Keep existing ready-purchase and capacity priorities. After opening infrastructure and a Construct upgrade, consider saving toward the current best-valued market card only when its price fits current limits, real held stock contributes to it, and one public production could complete its price plus immediate protection. Forecast income chooses a plan; it never becomes spendable stock.
2. Require time for the purchase to matter: an immediate purchase reward needs one further production; a card entering discard also needs time to be drawn. Recompute from public offers, public production and unordered own cards at every decision. Do not persist a target or inspect another hand or any deck order.
3. Protect held portions through routine builds, second builds, bank funding, upgrades, lesser purchases, trash payments and discretionary modules. Ready Colonies, excavations, first infrastructure and actual urgent defence retain precedence. Military Focused retains its opening and its prohibition on unrelated Prestige purchases.
4. Classify changed opposition as breaking for newly dealt games, using the normal dev/release mechanism. Leave costs, card effects, legal actions, scoring, version declarations and archived engines alone.

The hand and accent changes are presentation only. Sort a copy for display so special effects, tied bot decisions, saved hands and draw order keep their original meaning. Existing card type accents are authoritative; correct the inconsistent Movement and Deckcraft designs. Both interfaces use the same displayed grouping and their own existing theme palettes.

Grounding: canonical `#hand-types`, `#orders`, `#gaining-cards`, `#computer-rivals`, `#rival-cards`, `#buy`, `#resources` and `#victory`.

Validation uses focused payment/precedence and information-invariance fixtures, existing mechanics/dialog/replay suites, both interface themes and device sizes, and a prospective archived comparison against exact baseline `95f9ef33717da4ed60620de64866d5ca87327b33`. The private report, checksum, observation code and all comparison sources and game archives are retained under workspace output `hand-types-report-bots-20261130`, outside Git. Fresh simulated results are a pilot, not a calibrated human-difficulty claim.

## Fresh-map pilot

The frozen candidate completed all 16 games: two previously unused map seeds, four seat rotations and complementary two-old/two-new policy allocations at a 30-Prestige target. One seed used Military Focused, Economy, Expansion and another Economy; the other used Military Focused, Military, Economy and Expansion. All eight complementary pairs had identical setup hashes. Every archive verified its source hashes, private-state patch chain, engine counters and random stream. All card data except the presentation-only accents and the entire legal-action adapter matched baseline.

| Measure | Baseline | Updated |
| --- | ---: | ---: |
| Wins | 6 | 10 |
| Mean final Prestige | 21.97 | 24.59 |
| Mean card Prestige | 3.75 | 7.69 |
| Mean card purchases, modules included | 8.91 | 8.31 |
| Mean final Colonies | 3.25 | 2.88 |

Economy won 7 versus 5 games; Military Focused and Expansion each won 1 versus 0, and Military won 1 each. These correlated games support completing valuable scoring purchases, with fewer Colonies and fewer total purchases as a tradeoff. They do not establish a general win rate, improvement on every map or human difficulty. No policy was retuned after viewing these results. The complete games, frozen protocol, exact sources and verification evidence are retained in the persistent `pilot/` subdirectory; no game was omitted or assigned a winner at a limit.

## Interface validation

Both themes preserve saved hand order and show consistent type accents at desktop, iPad portrait and phone sizes; Max's card-bank controls also passed eight desktop/tablet/phone sizes. The wider viewport run exposed two fixtures tied to the old draw positions; the four relevant Probe/long-text cases pass with card-identity selectors. Phone tutorial conversion also exposed compatibility mouse events retargeting a touch click away from its highlighted corner (the 844-pixel case reproduces on baseline). A stationary release now activates that same corner once; canceled or moved touches do not activate it. All three phone tutorial cases pass, including cancellation and exactly-one-conversion checks, and the other twelve selected regular-hand/shared-table phone cases pass. The tutorial cases now run in CI. This changes no card rule or engine policy; the evaluated app and adapter remain byte-identical to the final candidate.
