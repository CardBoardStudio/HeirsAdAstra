//! Counts the rules-changing entries for this rules version, including entries
//! already folded into the release notes. A dev build of `main` names its rules
//! `<RULES>+dev.<count>`; see docs/release.md#dev-channel.
use std::{fs, io::ErrorKind, path::Path};

fn main() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../changes");
    println!("cargo:rerun-if-changed={}", dir.display());
    let breaking = fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|p| p.extension().is_some_and(|e| e == "md"))
        .filter(|p| p.file_name().is_some_and(|n| n != "README.md"))
        .filter_map(|p| fs::read_to_string(p).ok())
        .filter(|text| {
            text.strip_prefix("---")
                .and_then(|rest| rest.split_once("\n---"))
                .is_some_and(|(front, _)| {
                    front
                        .lines()
                        .any(|line| line.trim().replace(' ', "") == "compat:breaking")
                })
        })
        .count();
    let cut_entries: usize = match fs::read_to_string(dir.join("dev-revision.txt")) {
        Ok(text) => text
            .trim()
            .parse()
            .expect("changes/dev-revision.txt must contain a nonnegative integer"),
        Err(error) if error.kind() == ErrorKind::NotFound => 0,
        Err(error) => panic!("could not read changes/dev-revision.txt: {error}"),
    };
    let revision = cut_entries + breaking;
    println!("cargo:rustc-env=GALACTIC_REACH_DEV_SERIES={revision}");
}
