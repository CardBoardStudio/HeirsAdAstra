// A battle decision with no doc comment, and so no rulebook text.
use heirs_rules::decisions;

decisions! {
    Stay {
        section: "explorer-escape",
        options: |_, _| vec![],
        effect: |_, _, _| {},
    }
}

fn main() {}
