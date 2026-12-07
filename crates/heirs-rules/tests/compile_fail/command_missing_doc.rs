// A command with no doc comment has no rulebook text.
use heirs_rules::commands;

commands! {
    EndTurn {
        section: "operations-actions",
        condition: |_, _| true,
        effect: |_, _| {},
    }
}

fn main() {}
