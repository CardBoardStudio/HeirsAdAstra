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
