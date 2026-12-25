// A market card's design that types its range instead of quoting it.
use heirs_rules::{Cost, Row, designs};

designs! {
    /// Ion Thrusters. Move one group with +2 range.
    IonThrusters {
        name: "Ion Thrusters",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.energy(5),
    }
}

fn main() {}
