//! Heirs Ad Astra's rules written once, as Rust.
//!
//! Each rule is a declaration in [`rules`] whose doc comment is its rulebook text.
//! Numbers never appear in that text: it names them as placeholders (`{cost}`,
//! `{settler_limit}`), and the rulebook is printed with the values the engine plays
//! with, so changing a price in code changes the printed rule too.
//!
//! - `src/rules.rs` is the only file a rule change touches.
//! - `cargo run -p heirs-rules` writes `RULEBOOK.md` from the doc comments.
//! - `cargo run -p heirs-rules -- --interface` writes the prices and limits the
//!   game's interface shows (`prototypes/galactic-reach/rules-data.js`).
//! - `cargo test -p heirs-rules` checks the printed statements against this engine,
//!   the canonical `rulebook.html` against `rules.rs`, and replays games recorded from
//!   the JavaScript engine through both engines.
//! - Where `rulebook.html` and the JavaScript engine differ, the engine is the rule
//!   and the rulebook changes to state it; `ENGINE_DEFERRALS.md` lists each case.
//!
//! Safeguards:
//! - a digit in rule text fails to compile;
//! - a rule with no doc comment fails to compile;
//! - a misspelt placeholder fails the rulebook build and names the rule.
//!
//! So far this covers eight orders: Colonize, Capture, Build Harvester, Build
//! Shipyard, Commission Settler, Explorer or Fleet, and Move, with the corner portal
//! and the Operations turn's rule that a Move is its only action. It also covers
//! rounds and turns: the round's phases, turn order, End turn, Pass & buy, Finish
//! Buy, the cleanup draw, and Hourglass of Two Suns' bonus turns. It covers
//! production: what each hex and Harvester yields, the yield of ships on a world,
//! and each resource's limit. And it covers combat: the battle a move or a
//! commissioned unit starts, Explorer escapes, the tactics (the military deck's
//! included), volleys and where hits land, the Shipyard's defence and its
//! destruction, retreats, and decisive victories. It covers the market and trade:
//! the market's rows and refills, the Buy turn's purchases, upgrades and trashing,
//! the Capacity Module, conversions, the bank, exchange cards, and trade offers. And
//! it covers cards and relics: playing every market card, Construct II's second
//! build, the level III starters' draws, Probe and Excavate with the relic row, and
//! every relic played as an Operations action, and the battle relics in their
//! windows. It covers how to win: Prestige, the victory checked at a round's end,
//! and the game's end. And it covers the whole match from its deal: setup (the
//! board, each faction's starting kit, the market's and the relic decks, the table's
//! target), every shuffle drawn from the table's random stream as the JavaScript
//! engine draws it, and the turns the table finishes by itself. [`Game::deal`]
//! deals a table, and game-core's `GameAdapter` plays it to its end.

#[cfg(feature = "adapter")]
mod adapter;
mod engine;
mod interface;
mod rulebook;
pub mod rules;
mod setup;

pub use engine::{
    Action, Answer, Battle, Building, BuyStart, Choice, Cluster, Commitment, Draft, Game, Group,
    Market, Outcome, Phase, Piece, PieceKind, Play, Player, Relics, Report, Role, Round, Row, Side,
    Site, Stage, Status, Stored, Terms, Then, TradeOffer, Unit, Units,
};
pub use interface::{INTERFACE_DATA, interface_data};
pub use rulebook::{fill, render};
pub use rules::{CommandKind, DecisionKind, DesignKind, Numbers, OrderKind, StepKind, TacticKind};
pub use setup::{Stream, Withheld, Xorshift};

/// The JavaScript rules these values were ported from: `galactic-reach/39.44` plus
/// the unreleased changes on `main` at aad8281 (the dev revision `+dev.11`), which
/// include unlimited non-movement actions (#223). The Move order follows that turn
/// rule: a Move is the turn's first and only action. Since then this crate and
/// `app.js` have changed together once: building a Shipyard on a hex with enemy
/// ships starts a battle.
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
    /// Ordinary hex distance (`hexDistance`): steps between two hexes, ignoring the
    /// corner portal and anything in between.
    pub fn distance(self, other: Hex) -> u32 {
        let (dq, dr) = (self.q - other.q, self.r - other.r);
        (dq.unsigned_abs() + dr.unsigned_abs() + (dq + dr).unsigned_abs()) / 2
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
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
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
    /// The same amount of every resource.
    pub const fn each(amount: u32) -> Self {
        Self {
            matter: amount,
            energy: amount,
            life: amount,
            data: amount,
        }
    }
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
    /// Every resource together: a price's total.
    pub fn total(&self) -> u32 {
        Resource::ALL.iter().map(|&r| self.get(r)).sum()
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

/// The cards a ported rule can be played with, bought, upgraded or traded with.
/// Every other card is [`Card::Other`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Card {
    /// An alien relic, excavated from a relic site.
    Relic(Relic),
    /// The basic Colonize card. A commissioned Settler brings one.
    Colonize,
    /// A level I Construct starter.
    Construct,
    /// A Construct starter upgraded to level II: a build, then an optional second
    /// build.
    ConstructTwo,
    /// A Construct starter upgraded to level III: Construct II's builds with a draw
    /// after the first, or only the draw.
    ConstructThree,
    /// The combined Probe / Excavate card a commissioned Explorer brings.
    ProbeExcavate,
    /// A level I Move starter.
    Move,
    /// A Move starter upgraded to level II: a Move with more movement.
    MoveTwo,
    /// A Move starter upgraded to level III: Move II's movement, and a draw.
    MoveThree,
    /// A Capacity Module, from the shared supply.
    CapacityModule,
    /// A market card. A military one never reaches a hand: bought, it joins its
    /// buyer's military deck.
    Design(DesignKind),
    /// Any card no ported order uses.
    Other,
    /// A card in another player's hand, in an observation.
    Hidden,
}

impl Card {
    pub const fn name(self) -> &'static str {
        match self {
            Card::Relic(relic) => relic.name(),
            Card::Colonize => "Colonize",
            Card::Construct => "Construct",
            Card::ConstructTwo => "Construct II",
            Card::ConstructThree => "Construct III",
            Card::ProbeExcavate => "Probe / Excavate",
            Card::Move => "Move",
            Card::MoveTwo => "Move II",
            Card::MoveThree => "Move III",
            Card::CapacityModule => "Capacity Module",
            Card::Design(design) => design.name(),
            Card::Other => "another card",
            Card::Hidden => "a hidden card",
        }
    }
    /// Whether this card gives orders written for `card`: itself, and an upgraded
    /// starter its level I starter's. A market card that gives an order says so in
    /// its design ([`Gives`]).
    pub fn plays(self, card: Card) -> bool {
        self == card
            || matches!(
                (self, card),
                (Card::MoveTwo | Card::MoveThree, Card::Move)
                    | (Card::ConstructTwo | Card::ConstructThree, Card::Construct)
            )
    }
    /// A starter's level (`starterLevel`): a Move or Construct card, at level I, II
    /// or III. No other card has one.
    pub const fn level(self) -> Option<u32> {
        match self {
            Card::Move | Card::Construct => Some(1),
            Card::MoveTwo | Card::ConstructTwo => Some(2),
            Card::MoveThree | Card::ConstructThree => Some(3),
            _ => None,
        }
    }
    /// The same starter one level higher, below level III (`upgradeStarter`).
    pub const fn upgraded(self) -> Option<Card> {
        match self {
            Card::Move => Some(Card::MoveTwo),
            Card::MoveTwo => Some(Card::MoveThree),
            Card::Construct => Some(Card::ConstructTwo),
            Card::ConstructTwo => Some(Card::ConstructThree),
            _ => None,
        }
    }
    /// The resource a card converts to (`cardResources`): only level I starters
    /// convert.
    pub const fn converts_to(self) -> Option<Resource> {
        match self {
            Card::Move => Some(Resource::Energy),
            Card::Construct => Some(Resource::Matter),
            _ => None,
        }
    }
    /// The key the JavaScript engine names the card by (`ALL_CARDS`), which begins
    /// every id it gives a new card (`makeCard`): `move` for any Move starter,
    /// `ionThrusters` for Ion Thrusters.
    pub fn key(self) -> String {
        match self {
            Card::Relic(relic) => relic.key().into(),
            Card::Colonize => "colonize".into(),
            Card::Construct | Card::ConstructTwo | Card::ConstructThree => "construct".into(),
            Card::ProbeExcavate => "probe".into(),
            Card::Move | Card::MoveTwo | Card::MoveThree => "move".into(),
            Card::CapacityModule => "capacityModule".into(),
            Card::Design(design) => design.key(),
            Card::Other | Card::Hidden => String::new(),
        }
    }
}

/// The sixteen alien relics (`RELIC_CARDS`), one card of each. Each is a rule of its
/// own: played as an Operations action, or in a battle (War-Song of the Hollow Stars,
/// Crown of the Usurper, Phoenix Crucible, The Silent Hour, Eclipse Regalia, and
/// Horizon Sail played in defense).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Relic {
    EchoesOfTheFirstDawn,
    OmniscientChorus,
    WarSongOfTheHollowStars,
    StarfarersCompass,
    HorizonSail,
    FoldedWarehouse,
    KeepersArchive,
    PrismaticReservoir,
    HourglassOfTwoSuns,
    CrownOfTheUsurper,
    PhoenixCrucible,
    Worldseed,
    TheSilentHour,
    GravityScepter,
    EclipseRegalia,
    OracleOfTheUnmade,
}

impl Relic {
    pub const ALL: [Relic; 16] = [
        Relic::EchoesOfTheFirstDawn,
        Relic::OmniscientChorus,
        Relic::WarSongOfTheHollowStars,
        Relic::StarfarersCompass,
        Relic::HorizonSail,
        Relic::FoldedWarehouse,
        Relic::KeepersArchive,
        Relic::PrismaticReservoir,
        Relic::HourglassOfTwoSuns,
        Relic::CrownOfTheUsurper,
        Relic::PhoenixCrucible,
        Relic::Worldseed,
        Relic::TheSilentHour,
        Relic::GravityScepter,
        Relic::EclipseRegalia,
        Relic::OracleOfTheUnmade,
    ];
    /// Its printed name.
    pub const fn name(self) -> &'static str {
        match self {
            Relic::EchoesOfTheFirstDawn => "Echoes of the First Dawn",
            Relic::OmniscientChorus => "Omniscient Chorus",
            Relic::WarSongOfTheHollowStars => "War-Song of the Hollow Stars",
            Relic::StarfarersCompass => "Starfarer’s Compass",
            Relic::HorizonSail => "Horizon Sail",
            Relic::FoldedWarehouse => "Folded Warehouse",
            Relic::KeepersArchive => "Keepers’ Archive",
            Relic::PrismaticReservoir => "Prismatic Reservoir",
            Relic::HourglassOfTwoSuns => "Hourglass of Two Suns",
            Relic::CrownOfTheUsurper => "Crown of the Usurper",
            Relic::PhoenixCrucible => "Phoenix Crucible",
            Relic::Worldseed => "Worldseed",
            Relic::TheSilentHour => "The Silent Hour",
            Relic::GravityScepter => "Gravity Scepter",
            Relic::EclipseRegalia => "Eclipse Regalia",
            Relic::OracleOfTheUnmade => "Oracle of the Unmade",
        }
    }
    /// The key the JavaScript engine names it by (`RELIC_CARDS`).
    pub const fn key(self) -> &'static str {
        match self {
            Relic::EchoesOfTheFirstDawn => "firstDawnEchoes",
            Relic::OmniscientChorus => "omniscientChorus",
            Relic::WarSongOfTheHollowStars => "warSongOfHollowStars",
            Relic::StarfarersCompass => "starfarersCompass",
            Relic::HorizonSail => "horizonSail",
            Relic::FoldedWarehouse => "foldedWarehouse",
            Relic::KeepersArchive => "keepersArchive",
            Relic::PrismaticReservoir => "prismaticReservoir",
            Relic::HourglassOfTwoSuns => "hourglassOfTwoSuns",
            Relic::CrownOfTheUsurper => "crownOfTheUsurper",
            Relic::PhoenixCrucible => "phoenixCrucible",
            Relic::Worldseed => "worldseed",
            Relic::TheSilentHour => "theSilentHour",
            Relic::GravityScepter => "gravityScepter",
            Relic::EclipseRegalia => "eclipseRegalia",
            Relic::OracleOfTheUnmade => "oracleOfTheUnmade",
        }
    }
    /// Whether it is played in a battle, not as an Operations action
    /// (`battleRelic`): War-Song of the Hollow Stars, Crown of the Usurper, Phoenix
    /// Crucible, The Silent Hour and Eclipse Regalia. Horizon Sail is played in both.
    pub const fn in_battle(self) -> bool {
        matches!(
            self,
            Relic::WarSongOfTheHollowStars
                | Relic::CrownOfTheUsurper
                | Relic::PhoenixCrucible
                | Relic::TheSilentHour
                | Relic::EclipseRegalia
        )
    }
    /// Whether its Operations action moves units (`movementOperation`): Starfarer's
    /// Compass, Horizon Sail and Gravity Scepter.
    pub const fn moves(self) -> bool {
        matches!(
            self,
            Relic::StarfarersCompass | Relic::HorizonSail | Relic::GravityScepter
        )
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
    /// The order's card played on one hex where the player has units, in space or
    /// not.
    Units,
    /// The order's card played on one hex of a world or moon, taking one card of the
    /// relic row ([`Play::pick`]).
    Relics,
    /// The order's card played on one space the player may terraform
    /// ([`Game::terraform_spaces`]), as one resource ([`Play::pick`] is its name).
    Spaces,
    /// The order's card played on one hex of a world or moon; on a Colony the player
    /// owns, with the resource it trades ([`Play::pick`] is its name).
    Buildings,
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
        Rule::title(self)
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

/// What every declared rule has: a name, its rulebook text and the canonical
/// section it ports. The rulebook is printed through it.
pub trait Rule {
    /// The declaration's name, such as `BuildHarvester`.
    fn name(&self) -> &'static str;
    /// The doc comment, placeholders and all.
    fn text(&self) -> &'static str;
    /// The canonical rulebook section (`rulebook.html#<section>`) this rule ports.
    fn section(&self) -> &'static str;
    /// The value of a placeholder that is the rule's own rather than a number, such
    /// as `{cost}` or `{card}`.
    fn own(&self, placeholder: &str) -> Option<String>;
    /// The title the rulebook prints: `BuildHarvester` becomes "Build Harvester".
    fn title(&self) -> String {
        let mut title = String::new();
        for c in self.name().chars() {
            if c.is_uppercase() && !title.is_empty() {
                title.push(' ');
            }
            title.push(c);
        }
        title
    }
}

impl<K> Rule for Order<K> {
    fn name(&self) -> &'static str {
        self.name
    }
    fn text(&self) -> &'static str {
        self.text
    }
    fn section(&self) -> &'static str {
        self.section
    }
    fn own(&self, placeholder: &str) -> Option<String> {
        match placeholder {
            "cost" => Some(self.cost.to_string()),
            "card" => Some(self.card.name().to_string()),
            _ => None,
        }
    }
}

/// Whether the seat may give the command now.
pub type CommandCondition = fn(&Game, Seat) -> bool;
/// What the command does.
pub type CommandEffect = fn(&mut Game, Seat);

/// One rule: a decision on a turn that names no hex, such as End turn. Declared with
/// [`commands!`]; `K` is the command enum that macro declares beside it.
pub struct Command<K = CommandKind> {
    pub kind: K,
    /// The declaration's name, such as `EndTurn`.
    pub name: &'static str,
    /// The doc comment, placeholders and all: the rule's rulebook text.
    pub text: &'static str,
    /// The canonical rulebook section (`rulebook.html#<section>`) this rule ports.
    pub section: &'static str,
    /// Where the rulebook prints it: with the round unless the declaration says
    /// otherwise.
    pub chapter: Chapter,
    /// The card it is played with, if any. A command played with a card is one of
    /// the turn's actions; the others are not.
    pub card: Option<Card>,
    pub condition: CommandCondition,
    pub effect: CommandEffect,
}

impl<K: Clone> Clone for Command<K> {
    fn clone(&self) -> Self {
        Self {
            kind: self.kind.clone(),
            name: self.name,
            text: self.text,
            section: self.section,
            chapter: self.chapter,
            card: self.card,
            condition: self.condition,
            effect: self.effect,
        }
    }
}

impl<K: std::fmt::Debug> std::fmt::Debug for Command<K> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Command")
            .field("kind", &self.kind)
            .field("card", &self.card)
            .finish_non_exhaustive()
    }
}

impl<K> Rule for Command<K> {
    fn name(&self) -> &'static str {
        self.name
    }
    fn text(&self) -> &'static str {
        self.text
    }
    fn section(&self) -> &'static str {
        self.section
    }
    fn own(&self, placeholder: &str) -> Option<String> {
        match placeholder {
            "card" => self.card.map(|card| card.name().to_string()),
            _ => None,
        }
    }
}

/// What a step of the round does.
pub type StepEffect = fn(&mut Game);

/// The part of the printed rulebook a step belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Chapter {
    /// How to win: Prestige, and the victory checked at a round's end.
    Victory,
    /// Setup: the board, each faction's starting kit, and the decks.
    Setup,
    /// The round and its turns.
    Rounds,
    /// A battle, from the moment it starts until it is over.
    Battles,
    /// The market, the Buy turn, and trading resources and cards.
    Market,
    /// Cards played on their own terms: the market cards' effects, Construct II's
    /// second build, the level III starters' draws, and the relics.
    Cards,
}

/// One rule: a step the table takes by itself, such as Cleanup & draw. Declared with
/// [`steps!`]; `K` is the step enum that macro declares beside it.
pub struct Step<K = StepKind> {
    pub kind: K,
    /// The declaration's name, such as `CleanupDraw`.
    pub name: &'static str,
    /// The doc comment, placeholders and all: the rule's rulebook text.
    pub text: &'static str,
    /// The canonical rulebook section (`rulebook.html#<section>`) this rule ports.
    pub section: &'static str,
    /// Where the rulebook prints it: with the round unless the declaration says
    /// otherwise.
    pub chapter: Chapter,
    pub effect: StepEffect,
}

impl<K: Clone> Clone for Step<K> {
    fn clone(&self) -> Self {
        Self {
            kind: self.kind.clone(),
            name: self.name,
            text: self.text,
            section: self.section,
            chapter: self.chapter,
            effect: self.effect,
        }
    }
}

impl<K: std::fmt::Debug> std::fmt::Debug for Step<K> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Step")
            .field("kind", &self.kind)
            .finish_non_exhaustive()
    }
}

impl<K> Rule for Step<K> {
    fn name(&self) -> &'static str {
        self.name
    }
    fn text(&self) -> &'static str {
        self.text
    }
    fn section(&self) -> &'static str {
        self.section
    }
    fn own(&self, _: &str) -> Option<String> {
        None
    }
}

/// What the seat may choose now with a decision, one entry per option.
pub type Options = fn(&Game, Seat) -> Vec<Choice>;
/// What the decision does with the option chosen.
pub type DecisionEffect = fn(&mut Game, Seat, &Choice);

/// One rule: a decision that names its terms. A side's choice in a battle, such as
/// committing a tactic; or a deal on resources and cards, such as buying a market
/// card. Declared with [`decisions!`]; `K` is the decision enum that macro declares
/// beside it.
pub struct Decision<K = DecisionKind> {
    pub kind: K,
    /// The declaration's name, such as `Escape`.
    pub name: &'static str,
    /// The doc comment, placeholders and all: the rule's rulebook text.
    pub text: &'static str,
    /// The canonical rulebook section (`rulebook.html#<section>`) this rule ports.
    pub section: &'static str,
    /// Where the rulebook prints it: with the battles unless the declaration says
    /// otherwise.
    pub chapter: Chapter,
    pub options: Options,
    pub effect: DecisionEffect,
}

impl<K: Clone> Clone for Decision<K> {
    fn clone(&self) -> Self {
        Self {
            kind: self.kind.clone(),
            name: self.name,
            text: self.text,
            section: self.section,
            chapter: self.chapter,
            options: self.options,
            effect: self.effect,
        }
    }
}

impl<K: std::fmt::Debug> std::fmt::Debug for Decision<K> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Decision")
            .field("kind", &self.kind)
            .finish_non_exhaustive()
    }
}

impl<K> Rule for Decision<K> {
    fn name(&self) -> &'static str {
        self.name
    }
    fn text(&self) -> &'static str {
        self.text
    }
    fn section(&self) -> &'static str {
        self.section
    }
    fn own(&self, _: &str) -> Option<String> {
        None
    }
}

/// One rule: a tactic a side may commit for a volley (`MILITARY_CARDS`). Declared
/// with [`tactics!`]; `K` is the tactic enum that macro declares beside it.
#[derive(Clone, Debug)]
pub struct Tactic<K = TacticKind> {
    pub kind: K,
    /// The declaration's name, such as `ConcentratedFire`.
    pub name: &'static str,
    /// The doc comment, placeholders and all: the rule's rulebook text.
    pub text: &'static str,
    /// The canonical rulebook section (`rulebook.html#<section>`) this rule ports.
    pub section: &'static str,
    /// Copies every faction's battle deck begins with. A military card's tactic has
    /// none: the deck holds one for each card of it the faction owns.
    pub copies: u32,
    /// Hits it deals for each Fleet, a defending Shipyard counting as one.
    pub attack: u32,
    /// Hits it blocks for each Fleet, a defending Shipyard counting as one.
    pub shield: u32,
    /// The only tactic its hits land against, which does not block them; none if
    /// they land against any.
    pub only: Option<K>,
    /// Whether no tactic blocks its hits.
    pub pierce: bool,
    /// Whether its hits land before the opponent's.
    pub first: bool,
    /// Prestige it scores when played in a decisive victory against a Fleet.
    pub prestige: u32,
}

impl<K> Rule for Tactic<K> {
    fn name(&self) -> &'static str {
        self.name
    }
    fn text(&self) -> &'static str {
        self.text
    }
    fn section(&self) -> &'static str {
        self.section
    }
    fn own(&self, placeholder: &str) -> Option<String> {
        let value = match placeholder {
            "copies" => self.copies,
            "attack" => self.attack,
            "shield" => self.shield,
            "prestige" => self.prestige,
            _ => return None,
        };
        Some(value.to_string())
    }
}

/// What a market card gives once it is in your hand, as its printed text says
/// (`order`, `effect`, `range`, `buildDiscount`, `colonyCost` and the like in
/// `ADVANCED_CARDS`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gives {
    /// Nothing to play: a Wonder, or a military card, which never reaches a hand.
    Nothing,
    /// An exchange card: played, it improves one resource's bank rate.
    Exchange,
    /// A Move order with `range` more movement (`{range}`). With `avoids_hostile`,
    /// the group may not enter a hostile hex, even with a Fleet.
    Move { range: u32, avoids_hostile: bool },
    /// A Construct order at no cost, then `draw` cards (`{draw}`).
    FreeBuild { draw: u32 },
    /// A Colonize order, to found or to capture, for at most `life` Life (`{life}`),
    /// keeping the Settler if `keeps_settler`, and `prestige` permanent Prestige
    /// (`{gain}`). The card stays in play.
    Colonize {
        life: u32,
        keeps_settler: bool,
        prestige: u32,
    },
    /// An Operations action of its own: raise each limit by `limits` (`{limits}`),
    /// gain `prestige` permanent Prestige (`{gain}`), draw `draw` cards (`{draw}`),
    /// then, if `trash`, trash the card.
    Effect {
        limits: u32,
        prestige: u32,
        draw: u32,
        trash: bool,
    },
    /// An order that upgrades one of the player's buildings.
    Upgrade,
    /// An order that adds a hex around one of the player's worlds, `hexes` times
    /// (`{hexes}`).
    Terraform { hexes: u32 },
}

/// One rule: a market card's design (`MARKET_CARDS`), its price, what buying it
/// gives, and what playing it gives. Declared with [`designs!`]; `K` is the design
/// enum that macro declares beside it. Its row in the market is its own, whatever its
/// price.
#[derive(Clone, Debug)]
pub struct Design<K = DesignKind> {
    pub kind: K,
    /// The declaration's name, such as `IonThrusters`.
    pub name: &'static str,
    /// The card's printed name, such as "Fold-Space Gate".
    pub title: &'static str,
    /// The doc comment, placeholders and all: the rule's rulebook text.
    pub text: &'static str,
    /// The canonical rulebook section (`rulebook.html#<section>`) this rule ports.
    pub section: &'static str,
    /// The market row it is dealt to (`marketTier`).
    pub row: Row,
    /// Its printed price.
    pub cost: Cost,
    /// Permanent Prestige it gives the moment it is bought (a Wonder's).
    pub prestige: u32,
    /// For a military card, the tactic it adds to its buyer's military deck.
    pub tactic: Option<TacticKind>,
    /// What playing it from your hand gives.
    pub gives: Gives,
}

impl<K> Design<K> {
    /// Whether it is an exchange card: played, it improves one resource's bank rate.
    pub fn exchange(&self) -> bool {
        self.gives == Gives::Exchange
    }
}

impl<K> Rule for Design<K> {
    fn name(&self) -> &'static str {
        self.name
    }
    fn text(&self) -> &'static str {
        self.text
    }
    fn section(&self) -> &'static str {
        self.section
    }
    fn own(&self, placeholder: &str) -> Option<String> {
        let value = match (placeholder, self.gives) {
            ("cost", _) => return Some(self.cost.to_string()),
            ("prestige", _) => self.prestige,
            ("range", Gives::Move { range, .. }) => range,
            ("draw", Gives::FreeBuild { draw } | Gives::Effect { draw, .. }) => draw,
            ("limits", Gives::Effect { limits, .. }) => limits,
            ("hexes", Gives::Terraform { hexes }) => hexes,
            ("life", Gives::Colonize { life, .. }) => life,
            ("gain", Gives::Colonize { prestige, .. } | Gives::Effect { prestige, .. }) => prestige,
            _ => return None,
        };
        Some(value.to_string())
    }
    fn title(&self) -> String {
        self.title.to_string()
    }
}

/// The numbers and rules a [`Game`] plays by. [`Ruleset::standard`] is `rules.rs`;
/// a test may change a value to see it reach both the engine and the rulebook.
#[derive(Clone, Debug)]
pub struct Ruleset {
    pub numbers: Numbers,
    pub steps: Vec<Step>,
    pub commands: Vec<Command>,
    pub orders: Vec<Order>,
    pub decisions: Vec<Decision>,
    pub tactics: Vec<Tactic>,
    pub designs: Vec<Design>,
    /// Whether the table plays with the corner portal (`options.cornerPortal`),
    /// chosen when it is created.
    pub corner_portal: bool,
}

impl Ruleset {
    pub fn standard() -> Self {
        Self {
            numbers: Numbers::STANDARD,
            steps: rules::standard_steps(),
            commands: rules::standard_commands(),
            orders: rules::standard_orders(),
            decisions: rules::standard_decisions(),
            tactics: rules::standard_tactics(),
            designs: rules::standard_designs(),
            corner_portal: false,
        }
    }
    pub fn design(&self, kind: DesignKind) -> &Design {
        self.designs
            .iter()
            .find(|d| d.kind == kind)
            .expect("every design kind is declared")
    }
    /// How many copies of a design its row's deck holds.
    pub fn copies_of(&self, kind: DesignKind) -> u32 {
        let design = self.design(kind);
        match (design.gives, design.row) {
            _ if kind == DesignKind::StrategyCore => self.numbers.strategy_core_copies,
            (Gives::Terraform { hexes: 1 }, _) => self.numbers.terraform_copies,
            (Gives::Exchange, Row::Cheap) => self.numbers.exchange_copies,
            (Gives::Effect { .. }, Row::Cheap) => self.numbers.draw_copies,
            (_, Row::Cheap) => self.numbers.utility_copies,
            _ => self.numbers.market_copies,
        }
    }
    pub fn design_mut(&mut self, kind: DesignKind) -> &mut Design {
        self.designs
            .iter_mut()
            .find(|d| d.kind == kind)
            .expect("every design kind is declared")
    }
    pub fn decision(&self, kind: DecisionKind) -> &Decision {
        self.decisions
            .iter()
            .find(|d| d.kind == kind)
            .expect("every decision kind is declared")
    }
    pub fn tactic(&self, kind: TacticKind) -> &Tactic {
        self.tactics
            .iter()
            .find(|t| t.kind == kind)
            .expect("every tactic kind is declared")
    }
    pub fn tactic_mut(&mut self, kind: TacticKind) -> &mut Tactic {
        self.tactics
            .iter_mut()
            .find(|t| t.kind == kind)
            .expect("every tactic kind is declared")
    }
    pub fn step(&self, kind: StepKind) -> &Step {
        self.steps
            .iter()
            .find(|s| s.kind == kind)
            .expect("every step kind is declared")
    }
    pub fn command(&self, kind: CommandKind) -> &Command {
        self.commands
            .iter()
            .find(|c| c.kind == kind)
            .expect("every command kind is declared")
    }
    pub fn command_mut(&mut self, kind: CommandKind) -> &mut Command {
        self.commands
            .iter_mut()
            .find(|c| c.kind == kind)
            .expect("every command kind is declared")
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

/// A command's card: none unless its declaration names one.
#[doc(hidden)]
#[macro_export]
macro_rules! __card {
    () => {
        ::core::option::Option::None
    };
    ($card:expr) => {
        ::core::option::Option::Some($card)
    };
}

/// Declares the turn commands: decisions that name no hex. Each is its doc comment
/// (the rulebook text), its name, `section`, optionally its `chapter` (the round's
/// unless it says otherwise) and the `card` it is played with, `condition` and
/// `effect`. It declares `CommandKind` and `standard_commands()`.
#[macro_export]
macro_rules! commands {
    ($( $(#[doc = $doc:literal])* $name:ident {
        section: $section:literal,
        $(chapter: $chapter:expr,)?
        $(card: $card:expr,)?
        condition: $condition:expr,
        effect: $effect:expr $(,)?
    } )*) => {
        /// The turn commands, one per rule.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub enum CommandKind {
            $( $(#[doc = $doc])* $name, )*
        }
        impl CommandKind {
            pub const ALL: &'static [CommandKind] = &[$(CommandKind::$name),*];
        }
        /// The commands as the game plays them.
        pub fn standard_commands() -> ::std::vec::Vec<$crate::Command<CommandKind>> {
            ::std::vec![$(
                $crate::Command {
                    kind: CommandKind::$name,
                    name: stringify!($name),
                    text: concat!($($doc, "\n"),*),
                    section: $section,
                    chapter: $crate::__chapter!($($chapter)?),
                    card: $crate::__card!($($card)?),
                    condition: $condition,
                    effect: $effect,
                }
            ),*]
        }
        $( $crate::__check_text!("rule", $name, [$($doc),*]); )*
    };
}

/// A step's chapter: the round's unless its declaration names another.
#[doc(hidden)]
#[macro_export]
macro_rules! __chapter {
    () => {
        $crate::Chapter::Rounds
    };
    ($chapter:expr) => {
        $chapter
    };
}

/// Declares the steps the table takes by itself. Each is its doc comment (the
/// rulebook text), its name, `section`, optionally its `chapter` (the round's unless
/// it says otherwise) and `effect`. It declares `StepKind` and `standard_steps()`.
#[macro_export]
macro_rules! steps {
    ($( $(#[doc = $doc:literal])* $name:ident {
        section: $section:literal,
        $(chapter: $chapter:expr,)?
        effect: $effect:expr $(,)?
    } )*) => {
        /// The round's steps, one per rule.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub enum StepKind {
            $( $(#[doc = $doc])* $name, )*
        }
        impl StepKind {
            pub const ALL: &'static [StepKind] = &[$(StepKind::$name),*];
        }
        /// The steps as the game plays them.
        pub fn standard_steps() -> ::std::vec::Vec<$crate::Step<StepKind>> {
            ::std::vec![$(
                $crate::Step {
                    kind: StepKind::$name,
                    name: stringify!($name),
                    text: concat!($($doc, "\n"),*),
                    section: $section,
                    chapter: $crate::__chapter!($($chapter)?),
                    effect: $effect,
                }
            ),*]
        }
        $( $crate::__check_text!("rule", $name, [$($doc),*]); )*
    };
}

/// Declares the decisions: a side's choices in a battle, and deals on resources and
/// cards. Each is its doc comment (the rulebook text), its name, `section`,
/// optionally its `chapter` (the battles' unless it says otherwise), `options`
/// (what the seat may choose now) and `effect`. It declares `DecisionKind` and
/// `standard_decisions()`.
#[macro_export]
macro_rules! decisions {
    ($( $(#[doc = $doc:literal])* $name:ident {
        section: $section:literal,
        $(chapter: $chapter:expr,)?
        options: $options:expr,
        effect: $effect:expr $(,)?
    } )*) => {
        /// The decisions, one per rule.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub enum DecisionKind {
            $( $(#[doc = $doc])* $name, )*
        }
        impl DecisionKind {
            pub const ALL: &'static [DecisionKind] = &[$(DecisionKind::$name),*];
        }
        /// The decisions as the game plays them.
        pub fn standard_decisions() -> ::std::vec::Vec<$crate::Decision<DecisionKind>> {
            ::std::vec![$(
                $crate::Decision {
                    kind: DecisionKind::$name,
                    name: stringify!($name),
                    text: concat!($($doc, "\n"),*),
                    section: $section,
                    chapter: $crate::__or!($crate::Chapter::Battles; $($chapter)?),
                    options: $options,
                    effect: $effect,
                }
            ),*]
        }
        $( $crate::__check_text!("rule", $name, [$($doc),*]); )*
    };
}

/// An optional value of a declaration, or its default.
#[doc(hidden)]
#[macro_export]
macro_rules! __or {
    ($default:expr;) => {
        $default
    };
    ($default:expr; $value:expr) => {
        $value
    };
}

/// Declares the tactics. Each is its doc comment (the rulebook text), its name,
/// `section`, optionally `copies` (in every battle deck; none for a military card),
/// `attack`, `shield`, and optionally `only`, `pierce`, `first` and `prestige`, in
/// that order. It declares
/// `TacticKind` and `standard_tactics()`; the doc comment may quote `{copies}`,
/// `{attack}`, `{shield}` and `{prestige}`.
#[macro_export]
macro_rules! tactics {
    ($( $(#[doc = $doc:literal])* $name:ident {
        section: $section:literal,
        $(copies: $copies:expr,)?
        attack: $attack:expr,
        shield: $shield:expr
        $(, only: $only:ident)?
        $(, pierce: $pierce:expr)?
        $(, first: $first:expr)?
        $(, prestige: $prestige:expr)? $(,)?
    } )*) => {
        /// The tactics, one per rule, in the order a battle lists them.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub enum TacticKind {
            $( $(#[doc = $doc])* $name, )*
        }
        impl TacticKind {
            pub const ALL: &'static [TacticKind] = &[$(TacticKind::$name),*];
        }
        /// The tactics as the game plays them.
        pub fn standard_tactics() -> ::std::vec::Vec<$crate::Tactic<TacticKind>> {
            ::std::vec![$(
                $crate::Tactic {
                    kind: TacticKind::$name,
                    name: stringify!($name),
                    text: concat!($($doc, "\n"),*),
                    section: $section,
                    copies: $crate::__or!(0; $($copies)?),
                    attack: $attack,
                    shield: $shield,
                    only: $crate::__or!(None; $(Some(TacticKind::$only))?),
                    pierce: $crate::__or!(false; $($pierce)?),
                    first: $crate::__or!(false; $($first)?),
                    prestige: $crate::__or!(0; $($prestige)?),
                }
            ),*]
        }
        $( $crate::__check_text!("rule", $name, [$($doc),*]); )*
    };
}

/// Declares the market's card designs. Each is its doc comment (the rulebook text),
/// its name, its printed `name`, `section`, `cost`, and optionally `prestige` (given
/// when bought), `tactic` (a military card's) and `gives` (what playing it gives,
/// [`Gives::Nothing`] unless it says otherwise). It declares `DesignKind` and
/// `standard_designs()`; the doc comment may quote `{cost}`, `{prestige}`, and what
/// it gives: `{range}`, `{draw}`, `{limits}`, `{life}`, `{gain}` and `{hexes}`.
#[macro_export]
macro_rules! designs {
    ($( $(#[doc = $doc:literal])* $name:ident {
        name: $title:literal,
        section: $section:literal,
        row: $row:expr,
        cost: $cost:expr
        $(, prestige: $prestige:expr)?
        $(, tactic: $tactic:expr)?
        $(, gives: $gives:expr)? $(,)?
    } )*) => {
        /// The market's card designs, one per rule.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub enum DesignKind {
            $( $(#[doc = $doc])* $name, )*
        }
        impl DesignKind {
            /// Every design, in declaration order: the order the market's decks are
            /// made in (`MARKET_CARDS`).
            pub const ALL: &'static [DesignKind] = &[$(DesignKind::$name),*];
            /// The card's printed name.
            pub const fn name(self) -> &'static str {
                match self {
                    $( DesignKind::$name => $title, )*
                }
            }
            /// The key the JavaScript engine names it by: the declaration's name
            /// with a lower-case first letter, `ionThrusters` for `IonThrusters`.
            pub fn key(self) -> ::std::string::String {
                let name = match self {
                    $( DesignKind::$name => stringify!($name), )*
                };
                name[..1].to_lowercase() + &name[1..]
            }
        }
        /// The designs as the game plays them.
        pub fn standard_designs() -> ::std::vec::Vec<$crate::Design<DesignKind>> {
            ::std::vec![$(
                $crate::Design {
                    kind: DesignKind::$name,
                    name: stringify!($name),
                    title: $title,
                    text: concat!($($doc, "\n"),*),
                    section: $section,
                    row: $row,
                    cost: $cost,
                    prestige: $crate::__or!(0; $($prestige)?),
                    tactic: $crate::__or!(::core::option::Option::None; $(::core::option::Option::Some($tactic))?),
                    gives: $crate::__or!($crate::Gives::Nothing; $($gives)?),
                }
            ),*]
        }
        $( $crate::__check_text!("rule", $name, [$($doc),*]); )*
    };
}
