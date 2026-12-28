//! Prints the rulebook from the rules' doc comments, filling each placeholder with
//! the value the engine plays with.
use crate::{Chapter, PORTED_FROM, Rule, Ruleset};

/// The rulebook as Markdown: how to win, setup, the round and its turns, the orders, battles and their
/// tactics, the market and trade with the market's cards, cards played on their own
/// terms and the relics, then the numbers. Fails, naming the rule, on a placeholder
/// that names no number (`{setler_limit}`) or on an unclosed `{`.
pub fn render(rules: &Ruleset) -> Result<String, String> {
    let mut out = String::new();
    out.push_str("# Heirs Ad Astra: the ported rules\n\n");
    out.push_str(&format!(
        "Printed by `cargo run -p heirs-rules` from `crates/heirs-rules/src/rules.rs`; \
         edit that file, not this one. Values from `{PORTED_FROM}`. The canonical \
         rulebook is `prototypes/galactic-reach/rulebook.html`; each rule cites the \
         section it ports.\n"
    ));
    let steps = |chapter| rules.steps.iter().filter(move |s| s.chapter == chapter);
    let commands = |chapter| -> Result<String, String> {
        let mut out = String::new();
        for command in rules.commands.iter().filter(|c| c.chapter == chapter) {
            let card = command
                .card
                .map(|card| format!("- Card: {}\n", card.name()));
            out.push_str(&rule(command, rules, card.as_slice())?);
        }
        Ok(out)
    };
    out.push_str("\n## How to win\n");
    for step in steps(Chapter::Victory) {
        out.push_str(&rule(step, rules, &[])?);
    }
    out.push_str("\n## Setup\n");
    for step in steps(Chapter::Setup) {
        out.push_str(&rule(step, rules, &[])?);
    }
    out.push_str("\n## Rounds and turns\n");
    for step in steps(Chapter::Rounds) {
        out.push_str(&rule(step, rules, &[])?);
    }
    out.push_str(&commands(Chapter::Rounds)?);
    out.push_str("\n## Orders\n");
    for order in &rules.orders {
        let terms = [
            format!("- Card: {}\n", order.card.name()),
            format!("- Cost: {}\n", order.cost),
        ];
        out.push_str(&rule(order, rules, &terms)?);
    }
    out.push_str("\n## Battles\n");
    for step in steps(Chapter::Battles) {
        out.push_str(&rule(step, rules, &[])?);
    }
    let decisions = |chapter| rules.decisions.iter().filter(move |d| d.chapter == chapter);
    for decision in decisions(Chapter::Battles) {
        out.push_str(&rule(decision, rules, &[])?);
    }
    out.push_str("\n## Tactics\n");
    for tactic in &rules.tactics {
        let terms: Vec<String> = [
            ("Hits per Fleet", tactic.attack),
            ("Blocks per Fleet", tactic.shield),
            ("In every battle deck", tactic.copies),
        ]
        .iter()
        .filter(|(_, value)| *value > 0)
        .map(|(term, value)| format!("- {term}: {value}\n"))
        .collect();
        out.push_str(&rule(tactic, rules, &terms)?);
    }
    out.push_str("\n## Market and trade\n");
    for step in steps(Chapter::Market) {
        out.push_str(&rule(step, rules, &[])?);
    }
    for decision in decisions(Chapter::Market) {
        out.push_str(&rule(decision, rules, &[])?);
    }
    out.push_str("\n## Market cards\n");
    for design in &rules.designs {
        let terms = [
            format!("- Cost: {}\n", design.cost),
            format!("- Row: {:?}\n", design.row),
        ];
        out.push_str(&rule(design, rules, &terms)?);
    }
    out.push_str("\n## Cards and relics\n");
    out.push_str(&commands(Chapter::Cards)?);
    for decision in decisions(Chapter::Cards) {
        out.push_str(&rule(decision, rules, &[])?);
    }
    out.push_str("\n## Numbers\n\n| Name | Value | Meaning |\n| --- | --- | --- |\n");
    for (name, text) in crate::Numbers::DESCRIBED {
        let value = rules
            .numbers
            .get(name)
            .expect("every described number exists");
        let meaning = paragraphs(text).trim().replace('\n', " ");
        out.push_str(&format!("| `{name}` | {value} | {meaning} |\n"));
    }
    Ok(out)
}

/// One rule as a heading, its filled text, its terms (`- Card: …`) and a link to the
/// section it ports.
fn rule(rule: &impl Rule, rules: &Ruleset, terms: &[String]) -> Result<String, String> {
    let mut out = format!("\n### {}\n\n", rule.title());
    out.push_str(&paragraphs(&fill(rule, rules)?));
    out.push('\n');
    for term in terms {
        out.push_str(term);
    }
    let section = rule.section();
    out.push_str(&format!(
        "- Rulebook: [{section}](../../prototypes/galactic-reach/rulebook.html#{section})\n"
    ));
    Ok(out)
}

/// One rule's text with its placeholders filled: its own (`{cost}`, `{card}`), then
/// the numbers.
pub fn fill(rule: &impl Rule, rules: &Ruleset) -> Result<String, String> {
    let mut out = String::new();
    let mut rest = rule.text();
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        let close = after
            .find('}')
            .ok_or_else(|| format!("rule `{}`: a `{{` is never closed", rule.name()))?;
        let name = &after[..close];
        let value = rule
            .own(name)
            .or_else(|| rules.numbers.get(name).map(|n| n.to_string()))
            .ok_or_else(|| {
                format!(
                    "rule `{}`: unknown placeholder `{{{name}}}`; use {{cost}}, {{card}} or a number from rules.rs",
                    rule.name()
                )
            })?;
        out.push_str(&value);
        rest = &after[close + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

/// Doc comment lines as Markdown paragraphs: lines joined with spaces, an empty
/// line between paragraphs.
fn paragraphs(text: &str) -> String {
    let mut paragraphs = vec![];
    let mut current: Vec<&str> = vec![];
    for line in text.lines().map(str::trim) {
        if line.is_empty() {
            if !current.is_empty() {
                paragraphs.push(current.join(" "));
                current.clear();
            }
        } else {
            current.push(line);
        }
    }
    if !current.is_empty() {
        paragraphs.push(current.join(" "));
    }
    paragraphs.join("\n\n") + "\n"
}
