//! The numbers and prices the game's interface shows, written as a script for the page.
//!
//! `cargo run -p heirs-rules -- --interface` rewrites [`INTERFACE_DATA`]. The page loads
//! it before `app.js`, and the map legend shows these prices and limits instead of
//! restating them. `tests/interface.rs` fails when the committed file is not what
//! `rules.rs` generates.
use crate::{Numbers, PORTED_FROM, Resource, Ruleset};

/// The page's copy, from the workspace root.
pub const INTERFACE_DATA: &str = "prototypes/galactic-reach/rules-data.js";

/// The JavaScript engine's key for each resource; it calls Life `biomass`.
const fn key(resource: Resource) -> &'static str {
    match resource {
        Resource::Matter => "matter",
        Resource::Energy => "energy",
        Resource::Life => "biomass",
        Resource::Data => "data",
    }
}

/// `text` as a JavaScript string literal.
fn string(text: &str) -> String {
    let mut out = String::from('"');
    for c in text.chars() {
        match c {
            '"' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            c if c.is_control() => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The rules' numbers and each order's price, as the script the page loads. A price
/// lists only the resources it uses, in the game's order, under the engine's keys.
pub fn interface_data(rules: &Ruleset) -> String {
    let mut out = format!(
        "// Generated from crates/heirs-rules/src/rules.rs by `cargo run -p heirs-rules -- --interface`.\n\
         // Do not edit: change rules.rs and run that command. The map legend reads these\n\
         // prices and limits; tests/interface.rs checks this file is fresh, and\n\
         // scripts/test-galactic-reach-dialogs.cjs that the engine in app.js agrees.\n\
         globalThis.heirsRules = {{\n  portedFrom: {},\n  numbers: {{\n",
        string(PORTED_FROM)
    );
    for (name, text) in Numbers::DESCRIBED {
        let value = rules
            .numbers
            .get(name)
            .expect("every described number exists");
        let meaning = text.split_whitespace().collect::<Vec<_>>().join(" ");
        out.push_str(&format!("    // {meaning}\n    {name}: {value},\n"));
    }
    out.push_str("  },\n  orders: {\n");
    for order in &rules.orders {
        let cost = Resource::ALL
            .iter()
            .filter(|&&r| order.cost.get(r) > 0)
            .map(|&r| format!("{}: {}", key(r), order.cost.get(r)))
            .collect::<Vec<_>>()
            .join(", ");
        // An order that costs nothing (Move) has an empty price.
        let cost = if cost.is_empty() {
            String::from("{}")
        } else {
            format!("{{ {cost} }}")
        };
        out.push_str(&format!(
            "    {}: {{ title: {}, section: {}, cost: {cost} }},\n",
            order.name,
            string(&order.title()),
            string(order.section)
        ));
    }
    out.push_str("  },\n};\n");
    out
}
