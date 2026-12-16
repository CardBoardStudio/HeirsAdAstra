// A rule that types its price instead of quoting {cost}.
use heirs_rules::{Card, Cost, orders};

orders! {
    /// Found a Colony and pay 3 Life.
    Colonize {
        section: "colonies",
        card: Card::Colonize,
        cost: Cost::FREE.life(3),
        condition: |_, _, _| true,
        effect: |_, _, _| {},
    }
}

fn main() {}
