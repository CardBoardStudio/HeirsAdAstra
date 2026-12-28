// Control: correct declarations compile, so the other fixtures fail for their own reason.
use heirs_rules::{Card, Cost, Row, commands, decisions, designs, numbers, orders, steps, tactics};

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

decisions! {
    /// Stay, and keep your Explorers in the battle.
    Stay {
        section: "explorer-escape",
        options: |_, _| vec![],
        effect: |_, _, _| {},
    }
}

tactics! {
    /// Torpedo Spread. +{attack} hits this volley.
    TorpedoSpread {
        section: "cards",
        attack: 2,
        shield: 0,
    }
}

designs! {
    /// Monument of Accord, a Wonder. When bought, gain {prestige} permanent Prestige.
    MonumentOfAccord {
        name: "Monument of Accord",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.matter(6).life(2).data(2),
        prestige: 3,
    }
}

fn main() {
    assert_eq!(standard_orders().len(), 1);
    assert_eq!(standard_steps().len(), 1);
    assert_eq!(standard_commands().len(), 1);
    assert_eq!(standard_decisions().len(), 1);
    assert_eq!(standard_tactics()[0].attack, 2);
    assert_eq!(standard_designs()[0].prestige, 3);
    assert_eq!(Numbers::STANDARD.settler_limit, 8);
}
