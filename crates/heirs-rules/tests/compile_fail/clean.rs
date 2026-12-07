// Control: correct declarations compile, so the other fixtures fail for their own reason.
use heirs_rules::{Card, Cost, commands, numbers, orders, steps};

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

steps! {
    /// Cleanup & draw. Everyone draws their next hand.
    CleanupDraw {
        section: "cleanup-draw",
        effect: |_| {},
    }
}

commands! {
    /// End turn, after at least one action.
    EndTurn {
        section: "operations-actions",
        condition: |_, _| true,
        effect: |_, _| {},
    }
}

fn main() {
    assert_eq!(standard_orders().len(), 1);
    assert_eq!(standard_steps().len(), 1);
    assert_eq!(standard_commands().len(), 1);
    assert_eq!(Numbers::STANDARD.settler_limit, 8);
}
