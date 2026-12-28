// A tactic that types its hits instead of quoting {attack}.
use heirs_rules::tactics;

tactics! {
    /// Torpedo Spread. +2 hits this volley.
    TorpedoSpread {
        section: "cards",
        attack: 2,
        shield: 0,
    }
}

fn main() {}
