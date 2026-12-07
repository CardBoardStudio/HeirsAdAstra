//! Heirs Ad Astra's rules written once, as Rust.
//!
//! Each rule is a declaration in [`rules`] whose doc comment is its rulebook text.
//! Numbers never appear in that text: it names them as placeholders (`{cost}`,
//! `{settler_limit}`), and the rulebook is printed with the values the engine plays
//! with, so changing a price in code changes the printed rule too.
//!
//! - `src/rules.rs` is the only file a rule change touches.
//! - `cargo run -p heirs-rules` writes `RULEBOOK.md` from the doc comments.
//! - `cargo test -p heirs-rules` checks the printed statements against this engine,
//!   the canonical `rulebook.html` against `rules.rs`, and replays games recorded from
//!   the JavaScript engine through both engines.
//!
//! Safeguards:
//! - a digit in rule text fails to compile;
//! - a rule with no doc comment fails to compile;
//! - a misspelt placeholder fails the rulebook build and names the rule.
//!
//! So far this covers eight orders: Colonize, Capture, Build Harvester, Build
//! Shipyard, Commission Settler, Explorer or Fleet, and Move, with the corner portal
//! and the Operations turn's rule that a Move is its only action. Combat,
//! production, the market, rounds and turn order are not ported.

#[cfg(feature = "adapter")]
mod adapter;
mod engine;
mod rulebook;
pub mod rules;

pub use engine::{Building, Cluster, Game, Group, Play, Player, Site, Unit, Units};
pub use rulebook::{fill, render};
pub use rules::{Numbers, OrderKind};

/// The JavaScript rules these values were ported from: `galactic-reach/39.44` plus
/// the unreleased changes on `main` at aad8281 (the dev revision `+dev.11`), which
/// include unlimited non-movement actions (#223). The Move order follows that turn
/// rule: a Move is the turn's first and only action.
pub const PORTED_FROM: &str = "galactic-reach/39.44+dev.11";
/// The name [`Game`] reports as its rules version.
pub const RULES_VERSION: &str = "heirs-rules/galactic-reach-39.44+dev.11";

/// A seat at the table, from 0.
pub type Seat = usize;

/// A board hex in axial coordinates, written `q,r` as the JavaScript engine keys it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Hex {
    pub q: i32,
    pub r: i32,
}

impl Hex {
    pub const fn new(q: i32, r: i32) -> Self {
        Self { q, r }
    }
    /// The six hexes that share an edge with this one.
    pub fn neighbours(self) -> [Hex; 6] {
        [(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)]
            .map(|(dq, dr)| Hex::new(self.q + dq, self.r + dr))
    }
    /// Whether the hex lies on a hexagonal board of this radius around (0,0)
    /// (`boardHas`).
    pub fn on_board(self, radius: u32) -> bool {
        let radius = radius as i32;
        [self.q, self.r, self.q + self.r]
            .iter()
            .all(|c| (-radius..=radius).contains(c))
    }
}

impl std::fmt::Display for Hex {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{},{}", self.q, self.r)
    }
}

impl std::str::FromStr for Hex {
    type Err = String;
    fn from_str(text: &str) -> Result<Self, String> {
        let (q, r) = text.split_once(',').ok_or(format!("not a hex: {text}"))?;
        let parse = |n: &str| n.trim().parse().map_err(|_| format!("not a hex: {text}"));
        Ok(Hex::new(parse(q)?, parse(r)?))
    }
}

/// The four resources, in the game's order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Resource {
    Matter,
    Energy,
    Life,
    Data,
}

impl Resource {
    pub const ALL: [Resource; 4] = [
        Resource::Matter,
        Resource::Energy,
        Resource::Life,
        Resource::Data,
    ];
    pub const fn name(self) -> &'static str {
        match self {
            Resource::Matter => "Matter",
            Resource::Energy => "Energy",
            Resource::Life => "Life",
            Resource::Data => "Data",
        }
    }
}

/// An amount of each resource: a player's stock, or a price.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Resources {
    pub matter: u32,
    pub energy: u32,
    pub life: u32,
    pub data: u32,
}

/// A price, written in `rules.rs` as `Cost::FREE.matter(1).life(2)`.
pub type Cost = Resources;

impl Resources {
    pub const FREE: Resources = Resources {
        matter: 0,
        energy: 0,
        life: 0,
        data: 0,
    };
    pub const fn matter(self, matter: u32) -> Self {
        Self { matter, ..self }
    }
    pub const fn energy(self, energy: u32) -> Self {
        Self { energy, ..self }
    }
    pub const fn life(self, life: u32) -> Self {
        Self { life, ..self }
    }
    pub const fn data(self, data: u32) -> Self {
        Self { data, ..self }
    }
    pub const fn get(&self, resource: Resource) -> u32 {
        match resource {
            Resource::Matter => self.matter,
            Resource::Energy => self.energy,
            Resource::Life => self.life,
            Resource::Data => self.data,
        }
    }
    pub fn get_mut(&mut self, resource: Resource) -> &mut u32 {
        match resource {
            Resource::Matter => &mut self.matter,
            Resource::Energy => &mut self.energy,
            Resource::Life => &mut self.life,
            Resource::Data => &mut self.data,
        }
    }
    /// Whether this stock can pay `price`.
    pub fn covers(&self, price: &Resources) -> bool {
        Resource::ALL.iter().all(|&r| self.get(r) >= price.get(r))
    }
}

/// A price as the rulebook prints it: "1 Matter and 2 Life", or "nothing".
impl std::fmt::Display for Resources {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let parts: Vec<String> = Resource::ALL
            .iter()
            .filter(|&&r| self.get(r) > 0)
            .map(|&r| format!("{} {}", self.get(r), r.name()))
            .collect();
        match parts.as_slice() {
            [] => write!(f, "nothing"),
            [one] => write!(f, "{one}"),
            [rest @ .., last] => write!(f, "{} and {last}", rest.join(", ")),
        }
    }
}

/// The cards an order can be played with. Every other card is [`Card::Other`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Card {
    /// The basic Colonize card. A commissioned Settler brings one.
    Colonize,
    /// A level I Construct starter. Construct II and III, which offer a second
    /// build or a draw, are not ported and count as [`Card::Other`].
    Construct,
    /// The combined Probe / Excavate card a commissioned Explorer brings.
    ProbeExcavate,
    /// A level I Move starter.
    Move,
    /// A Move starter upgraded to level II: a Move with more movement. Move III,
    /// which also draws a card, is not ported and counts as [`Card::Other`].
    MoveTwo,
    /// Any card no ported order uses.
    Other,
    /// A card in another player's hand, in an observation.
    Hidden,
}

impl Card {
    pub const fn name(self) -> &'static str {
        match self {
            Card::Colonize => "Colonize",
            Card::Construct => "Construct",
            Card::ProbeExcavate => "Probe / Excavate",
            Card::Move => "Move",
            Card::MoveTwo => "Move II",
            Card::Other => "another card",
            Card::Hidden => "a hidden card",
        }
    }
    /// Whether this card gives orders written for `card`: itself, and Move II gives
    /// every Move order.
    pub fn plays(self, card: Card) -> bool {
        self == card || (self == Card::MoveTwo && card == Card::Move)
    }
}

/// A card a player holds: its table-wide id (as the JavaScript engine names it,
/// such as `construct-12`) and what it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HeldCard {
    pub id: String,
    pub card: Card,
}

/// Whether the order's player meets its condition for this play: on its hex, and
/// for a Move, with its group.
pub type Condition = fn(&Game, Seat, &Play) -> bool;
/// What the order does once its card is played and its cost paid.
pub type Effect = fn(&mut Game, Seat, &Play);
/// How far a group may move with this card.
pub type Range = fn(&Game, Card, Units) -> u32;

/// The plays [`Game::legal_orders`] asks an order's condition about.
#[derive(Clone, Copy, Debug)]
pub enum Targets {
    /// The order's card played on one hex of a world or moon.
    Sites,
    /// Each group of the player's units on one hex, to each hex that group can
    /// reach within the movement [`Range`] gives it ([`Game::reach`]).
    Groups(Range),
}

/// One rule: an order a player gives by playing a card. Declared with [`orders!`];
/// `K` is the order enum that macro declares beside it.
pub struct Order<K = OrderKind> {
    pub kind: K,
    /// The declaration's name, such as `BuildHarvester`.
    pub name: &'static str,
    /// The doc comment, placeholders and all: the rule's rulebook text.
    pub text: &'static str,
    /// The canonical rulebook section (`rulebook.html#<section>`) this rule ports.
    pub section: &'static str,
    pub card: Card,
    pub cost: Cost,
    /// What the order is given on: a hex unless the declaration says otherwise.
    pub targets: Targets,
    pub condition: Condition,
    pub effect: Effect,
}

impl<K: Clone> Clone for Order<K> {
    fn clone(&self) -> Self {
        Self {
            kind: self.kind.clone(),
            name: self.name,
            text: self.text,
            section: self.section,
            card: self.card,
            cost: self.cost,
            targets: self.targets,
            condition: self.condition,
            effect: self.effect,
        }
    }
}

impl<K> Order<K> {
    /// The title the rulebook prints: `BuildHarvester` becomes "Build Harvester".
    pub fn title(&self) -> String {
        let mut title = String::new();
        for c in self.name.chars() {
            if c.is_uppercase() && !title.is_empty() {
                title.push(' ');
            }
            title.push(c);
        }
        title
    }
}

impl<K: std::fmt::Debug> std::fmt::Debug for Order<K> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Order")
            .field("kind", &self.kind)
            .field("card", &self.card)
            .field("cost", &self.cost)
            .finish_non_exhaustive()
    }
}

/// The numbers and orders a [`Game`] plays by. [`Ruleset::standard`] is `rules.rs`;
/// a test may change a value to see it reach both the engine and the rulebook.
#[derive(Clone, Debug)]
pub struct Ruleset {
    pub numbers: Numbers,
    pub orders: Vec<Order>,
}

impl Ruleset {
    pub fn standard() -> Self {
        Self {
            numbers: Numbers::STANDARD,
            orders: rules::standard_orders(),
        }
    }
    pub fn order(&self, kind: OrderKind) -> &Order {
        self.orders
            .iter()
            .find(|o| o.kind == kind)
            .expect("every order kind is declared")
    }
    pub fn order_mut(&mut self, kind: OrderKind) -> &mut Order {
        self.orders
            .iter_mut()
            .find(|o| o.kind == kind)
            .expect("every order kind is declared")
    }
}

/// Whether `text` contains an ASCII digit. Rule text quotes numbers by name.
#[doc(hidden)]
pub const fn has_digit(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            return true;
        }
        i += 1;
    }
    false
}

/// Refuses, at compile time, a declaration with no doc comment or with a digit in it.
#[doc(hidden)]
#[macro_export]
macro_rules! __check_text {
    ($what:literal, $name:ident, [$($doc:literal),*]) => {
        const _: () = {
            let docs: &[&str] = &[$($doc),*];
            assert!(
                !docs.is_empty(),
                concat!($what, " `", stringify!($name), "` has no doc comment; its doc comment is its rulebook text")
            );
            let mut i = 0;
            while i < docs.len() {
                assert!(
                    !$crate::has_digit(docs[i]),
                    concat!($what, " `", stringify!($name), "` has a digit in its text; quote the number by name, such as {{cost}} or {{settler_limit}}")
                );
                i += 1;
            }
        };
    };
}

/// Declares the numbers rule text may quote. Each is `/// description` then
/// `name = value;`, and becomes a field of `Numbers` and the placeholder `{name}`.
#[macro_export]
macro_rules! numbers {
    ($( $(#[doc = $doc:literal])* $name:ident = $value:literal; )*) => {
        /// The numbers rule text quotes by name, as `{name}` placeholders.
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub struct Numbers {
            $( $(#[doc = $doc])* pub $name: u32, )*
        }
        impl Numbers {
            /// The values the game plays with.
            pub const STANDARD: Numbers = Numbers { $( $name: $value, )* };
            /// Each number's name and description, in declaration order.
            pub const DESCRIBED: &'static [(&'static str, &'static str)] =
                &[$( (stringify!($name), concat!($($doc, "\n"),*)) ),*];
            /// The number a placeholder names.
            pub fn get(&self, name: &str) -> Option<u32> {
                match name {
                    $( stringify!($name) => Some(self.$name), )*
                    _ => None,
                }
            }
        }
        $( $crate::__check_text!("number", $name, [$($doc),*]); )*
    };
}

/// An order's targets: [`Targets::Sites`] unless its declaration names others.
#[doc(hidden)]
#[macro_export]
macro_rules! __targets {
    () => {
        $crate::Targets::Sites
    };
    ($targets:expr) => {
        $targets
    };
}

/// Declares the orders. Each is its doc comment (the rulebook text), its name, and
/// `section`, `card`, `cost`, optionally `targets` (a hex unless it says otherwise),
/// `condition` and `effect`. It declares `OrderKind` and `standard_orders()`.
#[macro_export]
macro_rules! orders {
    ($( $(#[doc = $doc:literal])* $name:ident {
        section: $section:literal,
        card: $card:expr,
        cost: $cost:expr,
        $(targets: $targets:expr,)?
        condition: $condition:expr,
        effect: $effect:expr $(,)?
    } )*) => {
        /// The orders, one per rule.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub enum OrderKind {
            $( $(#[doc = $doc])* $name, )*
        }
        impl OrderKind {
            pub const ALL: &'static [OrderKind] = &[$(OrderKind::$name),*];
        }
        /// The orders as the game plays them.
        pub fn standard_orders() -> ::std::vec::Vec<$crate::Order<OrderKind>> {
            ::std::vec![$(
                $crate::Order {
                    kind: OrderKind::$name,
                    name: stringify!($name),
                    text: concat!($($doc, "\n"),*),
                    section: $section,
                    card: $card,
                    cost: $cost,
                    targets: $crate::__targets!($($targets)?),
                    condition: $condition,
                    effect: $effect,
                }
            ),*]
        }
        $( $crate::__check_text!("rule", $name, [$($doc),*]); )*
    };
}
