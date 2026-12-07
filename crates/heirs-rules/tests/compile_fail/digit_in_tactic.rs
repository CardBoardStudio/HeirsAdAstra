// A tactic that types its hits instead of quoting {attack}.
use heirs_rules::tactics;

tactics! {
    /// Rail Battery. +2 hits this volley.
    RailBattery {
        section: "cards",
        attack: 2,
        shield: 0,
    }
}

fn main() {}
