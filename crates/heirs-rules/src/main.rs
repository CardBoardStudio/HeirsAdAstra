//! Writes RULEBOOK.md from the rules' doc comments, or the interface's rules data.
//!
//! `cargo run -p heirs-rules [-- <path>]`. The default path is
//! `target/heirs-rules/RULEBOOK.md`: the printed rulebook is generated, and the
//! canonical rulebook stays `prototypes/galactic-reach/rulebook.html`.
//!
//! `cargo run -p heirs-rules -- --interface` rewrites
//! `prototypes/galactic-reach/rules-data.js`, the prices and limits the game's map
//! legend shows. That file is committed, and `tests/interface.rs` checks it is fresh.
use std::path::PathBuf;

fn main() {
    let workspace = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let argument = std::env::args_os().nth(1);
    if argument.as_deref() == Some("--interface".as_ref()) {
        let path = workspace.join(heirs_rules::INTERFACE_DATA);
        let data = heirs_rules::interface_data(&heirs_rules::Ruleset::standard());
        std::fs::write(&path, data).expect("write the interface's rules data");
        println!("{}", path.display());
        return;
    }
    let path = argument
        .map(PathBuf::from)
        .unwrap_or_else(|| workspace.join("target/heirs-rules/RULEBOOK.md"));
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
