//! Writes RULEBOOK.md from the rules' doc comments.
//!
//! `cargo run -p heirs-rules [-- <path>]`. The default path is
//! `target/heirs-rules/RULEBOOK.md`: the printed rulebook is generated, and the
//! canonical rulebook stays `prototypes/galactic-reach/rulebook.html`.
use std::path::PathBuf;

fn main() {
    let path = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/heirs-rules/RULEBOOK.md")
        });
    let rulebook = match heirs_rules::render(&heirs_rules::Ruleset::standard()) {
        Ok(text) => text,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    };
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).expect("create the rulebook's directory");
    }
    std::fs::write(&path, rulebook).expect("write the rulebook");
    println!("{}", path.display());
}
