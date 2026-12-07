//! Prints the rulebook from the rules' doc comments, filling each placeholder with
//! the value the engine plays with.
use crate::{Order, PORTED_FROM, Ruleset};

/// The rulebook as Markdown. Fails, naming the rule, on a placeholder that names no
/// number (`{setler_limit}`) or on an unclosed `{`.
pub fn render(rules: &Ruleset) -> Result<String, String> {
    let mut out = String::new();
    out.push_str("# Heirs Ad Astra: orders\n\n");
    out.push_str(&format!(
        "Printed by `cargo run -p heirs-rules` from `crates/heirs-rules/src/rules.rs`; \
         edit that file, not this one. Values from `{PORTED_FROM}`. The canonical \
         rulebook is `prototypes/galactic-reach/rulebook.html`; each order cites the \
         section it ports.\n"
    ));
    for order in &rules.orders {
        out.push_str(&format!("\n## {}\n\n", order.title()));
        out.push_str(&paragraphs(&fill(order, rules)?));
        out.push_str(&format!(
            "\n- Card: {}\n- Cost: {}\n- Rulebook: [{}](../../prototypes/galactic-reach/rulebook.html#{})\n",
            order.card.name(),
            order.cost,
            order.section,
            order.section
        ));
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

/// One order's text with its placeholders filled.
pub fn fill<K>(order: &Order<K>, rules: &Ruleset) -> Result<String, String> {
    let mut out = String::new();
    let mut rest = order.text;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        let close = after
            .find('}')
            .ok_or_else(|| format!("rule `{}`: a `{{` is never closed", order.name))?;
        let name = &after[..close];
        let value = match name {
            "cost" => order.cost.to_string(),
            "card" => order.card.name().to_string(),
            _ => rules
                .numbers
                .get(name)
                .map(|n| n.to_string())
                .ok_or_else(|| {
                    format!(
                        "rule `{}`: unknown placeholder `{{{name}}}`; use {{cost}}, {{card}} or a number from rules.rs",
                        order.name
                    )
                })?,
        };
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
