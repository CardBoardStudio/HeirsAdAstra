// A step that types its number instead of quoting {hand_size}.
use heirs_rules::steps;

steps! {
    /// Cleanup & draw. Everyone draws 5.
    CleanupDraw {
        section: "cleanup-draw",
        effect: |_| {},
    }
}

fn main() {}
