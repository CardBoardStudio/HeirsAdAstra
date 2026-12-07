// A rule with no doc comment has no rulebook text.
use heirs_rules::{Card, Cost, orders};

orders! {
    Colonize {
        section: "colonies",
        card: Card::Colonize,
        cost: Cost::FREE.life(3),
        condition: |_, _, _| true,
        effect: |_, _, _| {},
    }
}

fn main() {}
