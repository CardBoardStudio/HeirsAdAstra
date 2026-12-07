// Control: a correct declaration compiles, so the other fixtures fail for their own reason.
use heirs_rules::{Card, Cost, numbers, orders};

numbers! {
    /// Most Settlers one faction may have on the map.
    settler_limit = 8;
}

orders! {
    /// Found a Colony and pay {cost}. At most {settler_limit} Settlers.
    Colonize {
        section: "colonies",
        card: Card::Colonize,
        cost: Cost::FREE.life(3),
        condition: |_, _, _| true,
        effect: |_, _, _| {},
    }
}

fn main() {
    assert_eq!(standard_orders().len(), 1);
    assert_eq!(Numbers::STANDARD.settler_limit, 8);
}
