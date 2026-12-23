//! The interface's rules data (`prototypes/galactic-reach/rules-data.js`) is what
//! `rules.rs` generates, so the map legend shows the rules' prices and limits.
//! Whether the JavaScript engine agrees with that file is checked on the JavaScript
//! side (`scripts/test-galactic-reach-dialogs.cjs`).
use heirs_rules::{Cost, INTERFACE_DATA, OrderKind, Ruleset, interface_data};
use std::path::Path;

fn committed() -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(INTERFACE_DATA);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
}

#[test]
fn the_interface_data_is_what_rules_rs_generates() {
    assert!(
        committed() == interface_data(&Ruleset::standard()),
        "{INTERFACE_DATA} is stale: run `cargo run -p heirs-rules -- --interface`"
    );
}

#[test]
fn a_changed_price_or_limit_reaches_the_interface_data() {
    let mut rules = Ruleset::standard();
    rules.order_mut(OrderKind::CommissionFleet).cost = Cost::FREE.matter(3).energy(2);
    rules.numbers.settler_limit = 12;
    let data = interface_data(&rules);
    assert!(
        data.contains(
            "CommissionFleet: { title: \"Commission Fleet\", section: \"building\", cost: { matter: 3, energy: 2 } },"
        ),
        "{data}"
    );
    assert!(data.contains("    settler_limit: 12,\n"), "{data}");
    // Life is the engine's `biomass`.
    assert!(
        data.contains(
            "Colonize: { title: \"Colonize\", section: \"colonies\", cost: { biomass: 3 } },"
        ),
        "{data}"
    );
}
