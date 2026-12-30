//! The state the ported rules read and change, and the vocabulary `rules.rs` is
//! written in. Each helper mirrors a named function of the JavaScript engine
//! (`prototypes/galactic-reach/app.js`, or `adapter.js` where it says so); the
//! comment names it.
use crate::{
    Card, CommandKind, Cost, Gives, HeldCard, Hex, Numbers, Order, OrderKind, Relic, Resource,
    Resources, Ruleset, Seat, StepKind, Stream, Tactic, TacticKind, Targets, Xorshift,
};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, BinaryHeap};
use std::ops::Range;

/// A building on a hex. A Colony is not one of these: it is [`Site::colony`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Building {
    Harvester,
    Shipyard,
}

/// A hex of a world or a moon.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Site {
    /// Index into [`Game::clusters`].
    pub cluster: usize,
    /// `None` on a moon, which never produces until it is terraformed.
    pub resource: Option<Resource>,
    pub owner: Option<Seat>,
    pub colony: bool,
    pub building: Option<Building>,
    /// `Some(true)` once a Colony here was captured; `None` before anyone owned it.
    pub conquest: Option<bool>,
    /// Who founded the Colony here, if anyone still counts as having founded it.
    pub original_founder: Option<Seat>,
    /// Whether a relic lies here, not yet excavated (`special` is `relic`, and not
    /// `relicClaimed`). A world or moon has at most one.
    pub relic: bool,
    /// Whether an Upgrade card improved the building here.
    pub improved: bool,
    /// The resource an upgraded Colony's owner trades with the bank at the better rate
    /// (`tradeResource`).
    pub trade: Option<Resource>,
}

impl Site {
    pub fn is_moon(&self) -> bool {
        self.resource.is_none()
    }
    /// `hasBuilding`: a Colony or any other building.
    pub fn has_building(&self) -> bool {
        self.colony || self.building.is_some()
    }
    /// `ownerProductionAmount`: what a world hex makes for its owner.
    pub fn owner_yield(&self, n: &Numbers) -> u32 {
        let harvester = self.building == Some(Building::Harvester);
        let made = if harvester {
            n.harvester_yield
        } else {
            n.hex_yield
        };
        if self.improved && harvester {
            made + n.upgrade_production
        } else {
            made
        }
    }
}

/// A seven-hex world, with any hexes Terraform added to its colony, or a one-hex moon.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cluster {
    pub center: Hex,
    pub moon: bool,
    /// Whether a faction began here (`HOME_CLUSTER_OWNERS`): its Colony is never
    /// captured.
    pub home: bool,
    /// The world this moon belongs to, once Terraform filled its space. A world never
    /// joins another.
    pub joined: Option<usize>,
    /// Seats that have surveyed it. A moon is unknown to the others.
    pub surveyed_by: Vec<Seat>,
    /// Seats that have located its relic site (`scannedBy`), in the order they
    /// located it. Each seat's signal is its own secret.
    pub located_by: Vec<Seat>,
}

/// One faction's units on one hex.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Units {
    pub settler: u32,
    pub explorer: u32,
    pub fleet: u32,
}

impl Units {
    pub fn total(&self) -> u32 {
        self.settler + self.explorer + self.fleet
    }
    /// Settlers and Fleets, without Explorers (`combatShipCount`).
    pub fn ships(&self) -> u32 {
        self.settler + self.fleet
    }
    /// Every group a Move may take from these units (`moveSubsets` in `adapter.js`):
    /// any number of Settlers and Fleets, or any number of Explorers, never both,
    /// and at least one unit.
    pub fn groups(&self) -> Vec<Units> {
        let mut groups = vec![];
        for settler in 0..=self.settler {
            for fleet in 0..=self.fleet {
                if settler + fleet > 0 {
                    groups.push(Units {
                        settler,
                        explorer: 0,
                        fleet,
                    });
                }
            }
        }
        for explorer in 1..=self.explorer {
            groups.push(Units {
                settler: 0,
                explorer,
                fleet: 0,
            });
        }
        groups
    }
    /// Every group Gravity Scepter may take from these units (`relicGroups`, mixed):
    /// any number of each kind together, and at least one unit.
    pub fn mixed_groups(&self) -> Vec<Units> {
        let mut groups = vec![];
        for settler in 0..=self.settler {
            for explorer in 0..=self.explorer {
                for fleet in 0..=self.fleet {
                    if settler + explorer + fleet > 0 {
                        groups.push(Units {
                            settler,
                            explorer,
                            fleet,
                        });
                    }
                }
            }
        }
        groups
    }
}

/// A kind of unit, as an order names it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unit {
    Settler,
    Explorer,
    Fleet,
}

impl Unit {
    pub const ALL: [Unit; 3] = [Unit::Settler, Unit::Explorer, Unit::Fleet];
    pub fn get(self, units: &Units) -> u32 {
        match self {
            Unit::Settler => units.settler,
            Unit::Explorer => units.explorer,
            Unit::Fleet => units.fleet,
        }
    }
    /// Most of it one faction may have on the map (`canPlaceShip`), or None where
    /// there is no such limit.
    pub fn limit(self, n: &Numbers) -> Option<u32> {
        match self {
            Unit::Settler => Some(n.settler_limit),
            Unit::Explorer => Some(n.explorer_limit),
            Unit::Fleet => None,
        }
    }
    /// How far it moves (`SHIP_STATS[type].move`).
    pub fn speed(self, n: &Numbers) -> u32 {
        match self {
            Unit::Settler => n.settler_speed,
            Unit::Explorer => n.explorer_speed,
            Unit::Fleet => n.fleet_speed,
        }
    }
    fn of(self, units: &mut Units) -> &mut u32 {
        match self {
            Unit::Settler => &mut units.settler,
            Unit::Explorer => &mut units.explorer,
            Unit::Fleet => &mut units.fleet,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Player {
    pub resources: Resources,
    /// The most of each resource the faction may hold (`resourceLimits`). A played
    /// Capacity Module raises them, and so do Cargo Expansion, Hyperspace Vaults and
    /// Folded Warehouse; Prismatic Reservoir moves them.
    pub limits: Resources,
    pub hand: Vec<HeldCard>,
    pub in_play: Vec<HeldCard>,
    pub discard: Vec<HeldCard>,
    pub trash: Vec<HeldCard>,
    /// The draw pile. The last card is the top, drawn first.
    pub deck: Vec<HeldCard>,
    /// Whether the faction has passed this round (`player.passed`).
    pub passed: bool,
    /// The round in which it last played Hourglass of Two Suns (`hourglassRound`).
    pub hourglass_round: Option<u32>,
    /// The military cards it owns, each one more tactic in its battle deck
    /// (`military`), bought from the market.
    pub military: Vec<TacticKind>,
    /// The cards of its battle deck it has played since that deck was last shuffled
    /// (`battleDiscard`).
    pub battle_discard: Vec<TacticKind>,
    /// The basic tactics it has trashed from its battle deck (`trashedBattleCards`).
    pub trashed_tactics: Vec<TacticKind>,
    /// The cards of its battle deck it has trashed this round (`leavingBattleCards`):
    /// they stay in that deck until the next round begins.
    pub leaving_tactics: Vec<TacticKind>,
    /// Decisive victories it has won (`combatVictories`).
    pub combat_victories: u32,
    /// Permanent Prestige printed on its cards (`cardPrestige`): Victory Doctrine's,
    /// the Wonders', Genesis Charter's and Ascendancy Codex's.
    pub card_prestige: u32,
    /// Relics it has excavated (`relicsExcavated`), each worth Prestige.
    pub relics_excavated: u32,
    /// Its Storage pile: every Capacity Module it has played, with the split of its
    /// points (`storage`).
    pub storage: Vec<Stored>,
    /// The resources an exchange card has improved until its Buy turn ends, in the
    /// order chosen (`bankExchangeResources`).
    pub exchange: Vec<Resource>,
    /// Whether it has offered a trade this round (`tradeUsed`).
    pub trade_used: bool,
    /// The cards in its hand, in play and in its discard when its Buy turn began
    /// (`buyStartHandIds`, `buyStartInPlayIds`, `buyStartDiscardIds`).
    pub buy_start: BuyStart,
}

/// A played Capacity Module in a Storage pile, and the points it added to each limit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stored {
    pub card: HeldCard,
    pub points: Resources,
}

/// The ids of the cards a faction held in each pile when its Buy turn began, and its
/// military cards then: the cards it may trash. Empty outside a Buy turn.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BuyStart {
    pub hand: Vec<String>,
    pub in_play: Vec<String>,
    pub discard: Vec<String>,
    /// Those still in its battle deck (`buyStartMilitaryIds`).
    pub military: Vec<TacticKind>,
}

/// A market row, in table order (`MARKET_TIERS`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Row {
    Expensive,
    Moderate,
    Cheap,
}

impl Row {
    pub const ALL: [Row; 3] = [Row::Expensive, Row::Moderate, Row::Cheap];
}

/// The market and the shared supply of Capacity Modules.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Market {
    /// Each row's face-up cards, left to right (`state.market`, by `marketTier`).
    pub rows: BTreeMap<Row, Vec<HeldCard>>,
    /// Each row's deck. The last card is the top, dealt first (`marketDecks`).
    pub decks: BTreeMap<Row, Vec<HeldCard>>,
    /// Capacity Modules left in the shared supply (`capacitySupply`).
    pub modules: u32,
}

impl Market {
    /// Every face-up card, row by row in table order: the market as the table lists
    /// it (`marketOffers`).
    pub fn face_up(&self) -> Vec<&HeldCard> {
        Row::ALL
            .iter()
            .flat_map(|row| self.rows.get(row).into_iter().flatten())
            .collect()
    }
}

/// The relic row and the relic deck, one card of each relic between them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Relics {
    /// The face-up relics, left to right (`relicRow`).
    pub row: Vec<HeldCard>,
    /// The relic deck. The last card is the top, dealt first (`relicDeck`).
    pub deck: Vec<HeldCard>,
}

/// A Prismatic Reservoir being drafted (`pendingRelic`): the relic, still in hand,
/// and the limits the draft would leave.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Draft {
    pub seat: Seat,
    pub card: String,
    pub limits: Resources,
}

/// What a trade offer gives and asks for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Terms {
    pub give: Resource,
    pub give_amount: u32,
    pub get: Resource,
    pub get_amount: u32,
}

/// Where a trade offer stands (`status`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Open,
    Accepted,
    Rejected,
    Withdrawn,
    Expired,
}

/// One faction's answer to a trade offer (`responses`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Answer {
    /// The faction that offered it.
    Author,
    /// A faction that had passed when it was offered, and so cannot answer.
    Passed,
    /// Not answered yet.
    Pending,
    Accepted,
    Rejected,
}

/// A trade offered to the other factions (`tradeOffers`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TradeOffer {
    pub id: u32,
    pub from: Seat,
    /// The round it was offered in.
    pub round: u32,
    pub status: Status,
    pub terms: Terms,
    /// Each seat's answer, in seat order.
    pub answers: Vec<Answer>,
    pub accepted_by: Option<Seat>,
}

/// The steps of a round, as the JavaScript engine names them (`state.phase`). Buy is
/// one faction's Buy turn: passing starts it, and Operations resumes after it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Production,
    Operations,
    Buy,
    Cleanup,
}

/// Where the round stands, and whose turn it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Round {
    /// The round's number, from one (`state.round`).
    pub number: u32,
    pub phase: Phase,
    /// The faction that takes the round's first Operations turn (`firstPlayer`).
    pub first_player: Seat,
    /// Whose turn it is: an Operations turn, or the Buy turn a pass began
    /// (`activePlayer`).
    pub active: Seat,
    /// Actions taken so far in the current Operations turn (`operationsTurn.used`).
    pub actions_taken: u32,
    /// The most actions the current Operations turn may take: a bonus turn's limit.
    /// Ordinary turns have none (`operationsTurn.limit`).
    pub limit: Option<u32>,
    /// Hourglass of Two Suns' bonus turns still to come, and whose they are
    /// (`chainedActions`, whose `remaining` also counts the turn being played).
    pub bonus_turns: Option<(Seat, u32)>,
}

/// The units a Move takes, and the hex they leave.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Group {
    pub from: Hex,
    pub units: Units,
}

/// An order played: which order, with which card, on which hex. A Move also names
/// its group, and its hex is where the group ends; an Excavate names the relic it
/// takes, and a Terraform the new hex's resource.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Play {
    pub order: OrderKind,
    pub card: String,
    pub hex: Hex,
    pub group: Option<Group>,
    /// The relic row's card an Excavate takes, or the name of a Terraform's resource or
    /// of the one an upgraded Colony trades.
    pub pick: Option<String>,
}

/// A decision on a turn: an order, or a turn command; or a side's decision in a
/// battle.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Order(Play),
    /// A turn command. One played with a card (Hourglass of Two Suns) names it.
    Command {
        command: CommandKind,
        card: Option<String>,
    },
    Choice(Choice),
}

/// What a seat chooses with one of its decisions: an option in a battle, or a deal
/// on resources and cards.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Choice {
    /// Keep its Explorers in the battle (`combat_stay`).
    Stay,
    /// Move this many of its Explorers out to a neighbouring hex (`combat_escape`).
    Escape { to: Hex, explorers: u32 },
    /// Commit this tactic for the volley (`combat_tactic`).
    Commit(TacticKind),
    /// In the opening or after-battle window, carry on without playing a relic
    /// (`combat_continue`).
    CarryOn,
    /// Crown of the Usurper: take an enemy Fleet (`combat_relic`, `crown`).
    Crown { card: String },
    /// Eclipse Regalia: look at the enemy's tactics (`combat_relic`, `eclipse`).
    Eclipse { card: String },
    /// Eclipse Regalia's second step: take one copy of this enemy tactic
    /// (`combat_take`).
    Take(TacticKind),
    /// Horizon Sail in defence: summon this group to the battle hex
    /// (`combat_relic`, `horizon`).
    Reinforce {
        card: String,
        from: Hex,
        units: Units,
    },
    /// War-Song of the Hollow Stars: recover this used tactic (`combat_relic`,
    /// `warsong`).
    WarSong { card: String, tactic: TacticKind },
    /// The Silent Hour: no damage to this side in the next volley (`combat_relic`,
    /// `silent`).
    Silence { card: String },
    /// Phoenix Crucible: rebuild these lost ships at this Shipyard
    /// (`combat_relic`, `phoenix`).
    Phoenix { card: String, to: Hex, units: Units },
    /// Convert a level I starter from its hand (`resource`).
    Convert { card: String },
    /// Give the bank resources of one kind for one of another (`bank_trade`).
    Bank { give: Resource, get: Resource },
    /// Discard some of one resource (`discard_resources`).
    Discard { resource: Resource, amount: u32 },
    /// Buy a face-up market card (`buy` from the market).
    Buy { card: String },
    /// Buy a Capacity Module from the supply (`buy` from capacity).
    BuyModule,
    /// Buy another level I starter, a Move or a Construct (`buy` from starter).
    BuyStarter(Card),
    /// Upgrade a starter, paying in one resource (`upgrade`).
    Upgrade { card: String, pay: Resource },
    /// Trash a card, paying in one resource (`decommission`).
    Trash { card: String, pay: Resource },
    /// Trash a card of its battle deck, paying in one resource (`decommission`).
    TrashTactic { tactic: TacticKind, pay: Resource },
    /// Play an exchange card, choosing the resource it improves (`special`).
    Exchange { card: String, resource: Resource },
    /// Play a Capacity Module, with the points it adds to each limit (`special`).
    Expand { card: String, points: Resources },
    /// Offer a trade to the other factions (`trade_offer`).
    Offer(Terms),
    /// Accept another faction's open offer (`trade_accept`).
    Accept(u32),
    /// Reject another faction's open offer (`trade_reject`).
    Reject(u32),
    /// Withdraw its own open offer (`trade_cancel`).
    Withdraw(u32),
    /// Play a market card with an effect of its own (`special`).
    Play { card: String },
    /// Construct II's or III's second build: this Construct order on this hex
    /// (`second_build`).
    SecondBuild { order: OrderKind, hex: Hex },
    /// Matter Creation's second hex: this space, as this resource
    /// (`second_terraform`).
    SecondHex { hex: Hex, resource: Resource },
    /// Echoes of the First Dawn, returning these cards from in play, in this order
    /// (`relic`, `echoes`).
    Echoes { card: String, returned: Vec<String> },
    /// Starfarer's Compass, moving these Explorers (`relic`, `compass`).
    Compass {
        card: String,
        from: Hex,
        to: Hex,
        units: Units,
    },
    /// Horizon Sail, summoning this group (`relic`, `horizon`).
    Horizon {
        card: String,
        from: Hex,
        to: Hex,
        units: Units,
    },
    /// Gravity Scepter, moving these of another faction's units (`relic`,
    /// `gravity`).
    Gravity {
        card: String,
        owner: Seat,
        from: Hex,
        to: Hex,
        units: Units,
    },
    /// Keepers' Archive, buying this face-up card with this much off its price
    /// (`relic`, `keepers`).
    Keepers {
        card: String,
        purchase: String,
        discount: Resources,
    },
    /// Oracle of the Unmade, buying this card from a market deck (`relic`, `oracle`).
    Oracle { card: String, purchase: String },
    /// Prismatic Reservoir, opening a draft of its limits (`relic`, `reservoir`).
    Reservoir { card: String },
    /// In a Reservoir draft, move capacity from one limit to another
    /// (`relic_shift`).
    Shift {
        give: Resource,
        get: Resource,
        amount: u32,
    },
    /// In a Reservoir draft, keep the drafted limits (`relic_confirm`).
    Confirm,
    /// In a Reservoir draft, drop it and keep the relic (`relic_cancel`).
    Cancel,
}

/// A kind of piece in a battle (`combatPieces`), in the order hits land on them:
/// Fleets first, then Settlers, then Explorers, then a Shipyard.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum PieceKind {
    Fleet,
    Settler,
    Explorer,
    Shipyard,
}

impl PieceKind {
    /// The piece a unit fights as.
    pub fn of(unit: Unit) -> Self {
        match unit {
            Unit::Settler => PieceKind::Settler,
            Unit::Explorer => PieceKind::Explorer,
            Unit::Fleet => PieceKind::Fleet,
        }
    }
    /// The unit it is on the map, unless it is a Shipyard.
    pub fn unit(self) -> Option<Unit> {
        match self {
            PieceKind::Settler => Some(Unit::Settler),
            PieceKind::Explorer => Some(Unit::Explorer),
            PieceKind::Fleet => Some(Unit::Fleet),
            PieceKind::Shipyard => None,
        }
    }
    /// Whether tactics count it: a Fleet, or a defending Shipyard
    /// (`SHIP_STATS[type].power`).
    pub fn armed(self) -> bool {
        matches!(self, PieceKind::Fleet | PieceKind::Shipyard)
    }
    /// The hits it takes to destroy (`hull`).
    pub fn hull(self, n: &Numbers) -> u32 {
        match self {
            PieceKind::Settler => n.settler_hull,
            PieceKind::Fleet => n.fleet_hull,
            PieceKind::Explorer => n.explorer_hull,
            PieceKind::Shipyard => n.shipyard_hull,
        }
    }
}

/// One piece in a battle, and the damage it has taken so far.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Piece {
    pub kind: PieceKind,
    pub hull: u32,
    pub damage: u32,
}

impl Piece {
    /// Whether it is still in the battle (`aliveCombatPieces`).
    pub fn alive(&self) -> bool {
        self.damage < self.hull
    }
    /// The hull it has left.
    pub fn left(&self) -> u32 {
        self.hull.saturating_sub(self.damage)
    }
}

/// The two sides of a battle.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Attacker,
    Defender,
}

impl Role {
    /// Both sides in the order used for sequential battle decisions.
    pub const BOTH: [Role; 2] = [Role::Attacker, Role::Defender];
    pub fn other(self) -> Role {
        match self {
            Role::Attacker => Role::Defender,
            Role::Defender => Role::Attacker,
        }
    }
}

/// A side's committed tactic, as a seat sees it: the opponent's stays secret until
/// both reveal.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Commitment {
    Tactic(TacticKind),
    Hidden,
}

/// One side of a battle.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Side {
    pub seat: Seat,
    pub pieces: Vec<Piece>,
    /// The copies of each tactic it may still commit this battle (`hands`). The
    /// opponent does not see them ([`Side::unseen`]).
    pub tactics: BTreeMap<TacticKind, u32>,
    /// The tactics it drew when the battle began (`drawn`).
    pub drawn: BTreeMap<TacticKind, u32>,
    /// In another seat's view, how many tactics it may still commit (`hidden`).
    pub unseen: u32,
    /// The tactic it took from the opponent with Eclipse Regalia, once for each
    /// (`taken`).
    pub taken: Vec<TacticKind>,
    /// Whether Eclipse Regalia has shown it the opponent's tactics (`seen`).
    pub seen: bool,
    /// The tactics it has revealed, in order (`played`), a tactic War-Song of the
    /// Hollow Stars recovered and replayed included.
    pub played: Vec<TacticKind>,
    /// The tactics it has revealed and not recovered (`used`): what War-Song of the
    /// Hollow Stars may recover.
    pub used: Vec<TacticKind>,
    /// This volley's tactic, once committed (`commitments`).
    pub committed: Option<Commitment>,
    /// Whether its opening window is closed: it has carried on, or had no opening
    /// relic to play (`relicDone`).
    pub relics_done: bool,
    /// Whether it has stayed or escaped (`escapeDone`).
    pub escape_done: bool,
    /// Explorers it moved out of the battle (`escapedUnits`).
    pub escaped: u32,
    /// Whether The Silent Hour spares it all damage in the next volley (`silent`).
    pub silent: bool,
    /// Whether its after-battle window is closed: it has carried on, played Phoenix
    /// Crucible, or had nothing to play (`aftermathDone`).
    pub aftermath_done: bool,
}

impl Side {
    pub fn new(seat: Seat) -> Self {
        Self {
            seat,
            pieces: vec![],
            tactics: BTreeMap::new(),
            drawn: BTreeMap::new(),
            unseen: 0,
            taken: vec![],
            seen: false,
            played: vec![],
            used: vec![],
            committed: None,
            relics_done: false,
            escape_done: false,
            escaped: 0,
            silent: false,
            aftermath_done: false,
        }
    }
    /// Whether any of its pieces is still in the battle.
    pub fn alive(&self) -> bool {
        self.pieces.iter().any(Piece::alive)
    }
    /// `combatPower`: its surviving Fleets and Shipyard, which its tactic's hits and
    /// blocks are counted by.
    pub fn guns(&self) -> u32 {
        let armed = self.pieces.iter().filter(|p| p.alive() && p.kind.armed());
        armed.count() as u32
    }
}

/// Where a battle stands (`stage`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    /// The attacker, then the defender, may play opening relics (`opening`).
    Opening,
    /// The attacker, then the defender, may escape with Explorers (`escape`).
    Escapes,
    /// Each side commits a tactic for the next volley, and may first play a volley
    /// relic (`tactic`).
    Volleys,
    /// The battle is decided: the attacker, then the defender, may play an
    /// after-battle relic before play resumes (`aftermath`).
    Aftermath,
}

/// What completes the action that started a battle, once the battle is over.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Then {
    /// A Move: the turn ends (`finishMoveOrder`).
    EndTurn,
    /// Any other order: it counts as one of the turn's actions (`pendingBuildOrder`).
    CountAction,
}

/// A battle in progress (`pendingCombat`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Battle {
    pub hex: Hex,
    /// The hex the attackers came from (`origin`): the battle hex itself for a
    /// commissioned unit, a group that stayed, or ships attacking a Shipyard built
    /// on their hex.
    pub origin: Hex,
    pub stage: Stage,
    /// The side Eclipse Regalia has shown the opponent's tactics, until it takes one
    /// (`taking`). The battle waits for it.
    pub taking: Option<Role>,
    /// Volleys fought so far.
    pub volleys: u32,
    pub attacker: Side,
    pub defender: Side,
    /// The seat that scored a decisive victory, once the battle has ended
    /// (`prestigeWinner`).
    pub decisive: Option<Seat>,
    /// What completes the action that started the battle. `None` while the action
    /// has not said, and for a battle this crate did not start.
    pub then: Option<Then>,
    /// How the battle ended, once it has, while the after-battle window is open
    /// (`outcome`).
    pub outcome: Option<Outcome>,
}

impl Battle {
    pub fn side(&self, role: Role) -> &Side {
        match role {
            Role::Attacker => &self.attacker,
            Role::Defender => &self.defender,
        }
    }
    pub fn side_mut(&mut self, role: Role) -> &mut Side {
        match role {
            Role::Attacker => &mut self.attacker,
            Role::Defender => &mut self.defender,
        }
    }
    /// The side the seat fights on, if it fights.
    pub fn role_of(&self, seat: Seat) -> Option<Role> {
        Role::BOTH
            .into_iter()
            .find(|&role| self.side(role).seat == seat)
    }
}

/// How a battle ended, as its report says (`outcome`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// No attacking unit was left on the hex.
    AttackersGone,
    /// No defending piece was left: the attacker won.
    AttackerWon,
    /// Both survived the last volley, and the attackers retreated to this hex.
    Retreated(Hex),
    /// Both survived the last volley, and the attackers, with nowhere to retreat,
    /// were destroyed.
    Destroyed,
}

/// The last battle's report (`lastCombat`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Report {
    pub hex: Hex,
    pub attacker: Seat,
    pub defender: Seat,
    pub outcome: Outcome,
    /// The seat that scored a decisive victory, if one did.
    pub decisive: Option<Seat>,
}

/// The table, as far as the ported rules see it.
#[derive(Clone, Debug)]
pub struct Game {
    pub rules: Ruleset,
    /// Whether passing into Buy converts remaining starters. Earlier saves keep their rule.
    pub convert_on_buy_pass: bool,
    pub players: Vec<Player>,
    pub sites: BTreeMap<Hex, Site>,
    pub clusters: Vec<Cluster>,
    /// Units by hex and owner. A group with no units is removed.
    pub units: BTreeMap<(Hex, Seat), Units>,
    /// The corner portal (`state.portalLinks`): each entrance hex and its paired
    /// exit, listed both ways.
    pub portals: BTreeMap<Hex, Hex>,
    /// Where the round stands, and whose turn it is.
    pub round: Round,
    /// The battle being fought, if any. Play stops until it is over.
    pub battle: Option<Battle>,
    /// The report of the last battle fought.
    pub last_battle: Option<Report>,
    /// The market's rows and decks, and the Capacity Module supply.
    pub market: Market,
    /// Trade offers, oldest first (`tradeOffers`).
    pub offers: Vec<TradeOffer>,
    /// The relic row and the relic deck.
    pub relics: Relics,
    /// The second build Construct II or III leaves open after its first
    /// (`pendingConstruct`): whose it is, and the card that built.
    pub pending_build: Option<(Seat, String)>,
    /// The second hex Matter Creation leaves open after its first
    /// (`pendingTerraform`): whose it is, and the card that made it.
    pub pending_hex: Option<(Seat, String)>,
    /// A Prismatic Reservoir being drafted (`pendingRelic`). Play waits for it.
    pub draft: Option<Draft>,
    /// The table's Prestige target (`victoryTarget`), chosen when the game is
    /// created ([`Ruleset::target`]).
    pub target: u32,
    /// The faction that won, once the game has ended (`winner`).
    pub winner: Option<Seat>,
    /// The table's random stream, which every shuffle draws from. A table dealt
    /// from the JavaScript engine's stream ([`Game::deal`]) shuffles as it does.
    pub stream: Box<dyn Stream>,
    /// How many times a discard pile has been shuffled into a new deck.
    pub reshuffles: u32,
    /// The serial the next new card's id takes (`cardSerial`): a card bought from
    /// the Capacity Module supply, or brought by a commissioned unit.
    pub next_card: u64,
    /// Turns begun so far, Operations and Buy: how an order or command tells that it
    /// ended its turn.
    turns_begun: u64,
}

impl Game {
    /// An empty table of `players` seats, playing by `rules`, with this crate's own
    /// random stream. It is the first round's Operations, and seat 0 is the first
    /// player, on its turn. Each faction's limits are the starting limit
    /// (`createPlayer`). Whoever sets the table up sets the rest; [`Game::deal`]
    /// deals one as the JavaScript engine does.
    pub fn new(rules: Ruleset, players: usize) -> Self {
        let player = Player {
            limits: Resources::each(rules.numbers.starting_limit),
            ..Player::default()
        };
        let modules = rules.numbers.module_supply;
        let target = rules.numbers.victory_target;
        Self {
            rules,
            convert_on_buy_pass: true,
            players: vec![player; players],
            sites: BTreeMap::new(),
            clusters: vec![],
            units: BTreeMap::new(),
            portals: BTreeMap::new(),
            round: Round {
                number: 1,
                phase: Phase::Operations,
                first_player: 0,
                active: 0,
                actions_taken: 0,
                limit: None,
                bonus_turns: None,
            },
            battle: None,
            last_battle: None,
            market: Market {
                modules,
                ..Market::default()
            },
            offers: vec![],
            relics: Relics::default(),
            pending_build: None,
            pending_hex: None,
            draft: None,
            target,
            winner: None,
            stream: Box::new(Xorshift(0x9E37_79B9_7F4A_7C15)),
            reshuffles: 0,
            next_card: 1,
            turns_begun: 0,
        }
    }

    /// The numbers the rules quote.
    pub fn n(&self) -> &Numbers {
        &self.rules.numbers
    }

    pub fn site(&self, hex: Hex) -> Option<&Site> {
        self.sites.get(&hex)
    }

    /// `getFleet`: a faction's units on a hex (none if it has no group there).
    pub fn units(&self, hex: Hex, seat: Seat) -> Units {
        self.units.get(&(hex, seat)).copied().unwrap_or_default()
    }

    /// `countPlacedShips`: a faction's units of one kind on the whole map.
    pub fn count(&self, seat: Seat, unit: Unit) -> u32 {
        self.units
            .iter()
            .filter(|((_, owner), _)| *owner == seat)
            .map(|(_, units)| unit.get(units))
            .sum()
    }

    /// `isColonySite`: the center hex of a world, never a moon, terraformed or not.
    pub fn is_world_center(&self, hex: Hex) -> bool {
        self.site(hex).is_some_and(|s| {
            let cluster = &self.clusters[s.cluster];
            !s.is_moon() && cluster.center == hex && cluster.joined.is_none()
        })
    }

    /// `colonyId`: the world whose Colony a cluster belongs to, itself unless it is a
    /// moon Terraform added to one.
    pub fn colony_of(&self, cluster: usize) -> usize {
        self.clusters[cluster].joined.unwrap_or(cluster)
    }

    /// `colonyOwner`: who holds the Colony a cluster belongs to.
    pub fn colony_owner(&self, cluster: usize) -> Option<Seat> {
        let center = self.clusters[self.colony_of(cluster)].center;
        self.site(center).filter(|s| s.colony)?.owner
    }

    /// `hostileAt`: another faction's ships, or another faction's Shipyard, on the hex.
    pub fn hostile(&self, hex: Hex, seat: Seat) -> bool {
        let shipyard = self.site(hex).is_some_and(|s| {
            s.building == Some(Building::Shipyard) && s.owner.is_some_and(|o| o != seat)
        });
        shipyard
            || self
                .units
                .iter()
                .any(|((h, owner), units)| *h == hex && *owner != seat && units.total() > 0)
    }

    /// `clusterHasColony`: whether the seat holds the Colony this cluster belongs to.
    pub fn holds_colony_on(&self, cluster: usize, seat: Seat) -> bool {
        self.colony_owner(cluster) == Some(seat)
    }

    /// `canBuildStructureAt` for a world hex, without the Harvester replacement: an
    /// empty hex the seat owns, or an empty, unowned hex of a colony it holds
    /// (`canClaimStructureHex`).
    pub fn may_build_on_world(&self, hex: Hex, seat: Seat) -> bool {
        let Some(site) = self.site(hex) else {
            return false;
        };
        if site.is_moon() || site.has_building() {
            return false;
        }
        if site.owner == Some(seat) {
            return true;
        }
        site.owner.is_none() && self.holds_colony_on(site.cluster, seat)
    }

    /// `canBuildStructureAt`'s replacement branch: another faction's Harvester, with
    /// no Colony, in a colony the seat holds.
    pub fn enemy_harvester_on_held_world(&self, hex: Hex, seat: Seat) -> bool {
        self.site(hex).is_some_and(|s| {
            !s.is_moon()
                && s.owner.is_some_and(|o| o != seat)
                && s.building == Some(Building::Harvester)
                && !s.colony
                && self.holds_colony_on(s.cluster, seat)
        })
    }

    /// `canBuildStructureAt` for a moon: surveyed by the seat, with one of its ships
    /// there, unowned, empty and not hostile.
    pub fn may_build_on_moon(&self, hex: Hex, seat: Seat) -> bool {
        self.site(hex).is_some_and(|s| {
            s.is_moon()
                && self.clusters[s.cluster].surveyed_by.contains(&seat)
                && self.units(hex, seat).total() > 0
                && s.owner.is_none()
                && !s.has_building()
                && !self.hostile(hex, seat)
        })
    }

    /// `buildShip`'s place: a Shipyard the seat owns.
    pub fn owns_shipyard(&self, hex: Hex, seat: Seat) -> bool {
        self.site(hex)
            .is_some_and(|s| s.owner == Some(seat) && s.building == Some(Building::Shipyard))
    }

    /// `fleetMove`: the speed of the group's slowest unit.
    pub fn slowest_speed(&self, group: Units) -> u32 {
        Unit::ALL
            .iter()
            .filter(|u| u.get(&group) > 0)
            .map(|u| u.speed(self.n()))
            .min()
            .unwrap_or(0)
    }

    /// `movementRoutes` for a Move: every hex a group of the seat's units on `from`
    /// can end its move on within `range` movement, with the least movement it
    /// costs. Steps go to a neighbouring hex on the board or through the corner
    /// portal. A hostile hex may be entered but not left, except `from` itself, and
    /// `from` is listed at no cost: a group may stay.
    pub fn reach(&self, seat: Seat, from: Hex, range: u32) -> BTreeMap<Hex, u32> {
        let n = self.n();
        let mut costs = BTreeMap::from([(from, 0)]);
        let mut frontier = BinaryHeap::from([Reverse((0, from))]);
        while let Some(Reverse((cost, at))) = frontier.pop() {
            if costs.get(&at) != Some(&cost) || (at != from && self.hostile(at, seat)) {
                continue;
            }
            let steps = at
                .neighbours()
                .into_iter()
                .filter(|h| h.on_board(n.board_radius))
                .map(|h| (h, n.step_cost));
            let portal = self.portals.get(&at).map(|&exit| (exit, n.portal_cost));
            for (next, step) in steps.chain(portal) {
                let total = cost + step;
                if total <= range && costs.get(&next).is_none_or(|&known| total < known) {
                    costs.insert(next, total);
                    frontier.push(Reverse((total, next)));
                }
            }
        }
        costs
    }

    /// `canJoinFleet`: the Fleets the seat would have on `hex` once the group ends
    /// its move there. A group that stays adds none.
    pub fn fleets_after(&self, seat: Seat, group: Group, hex: Hex) -> u32 {
        let arriving = if group.from == hex {
            0
        } else {
            group.units.fleet
        };
        self.units(hex, seat).fleet + arriving
    }

    /// Whether no action has been taken yet this Operations turn
    /// (`operationAllowed` for movement).
    pub fn first_action(&self) -> bool {
        self.round.actions_taken == 0
    }

    /// `executeMove`: the group leaves its hex, and joins the seat's units on `hex`.
    pub fn relocate(&mut self, seat: Seat, group: Group, hex: Hex) {
        if let Some(left) = self.units.get_mut(&(group.from, seat)) {
            for unit in Unit::ALL {
                let count = unit.of(left);
                *count = count.saturating_sub(unit.get(&group.units));
            }
            if left.total() == 0 {
                self.units.remove(&(group.from, seat));
            }
        }
        let arrived = self.units.entry((hex, seat)).or_default();
        for unit in Unit::ALL {
            *unit.of(arrived) += unit.get(&group.units);
        }
    }

    /// `revealClusterAt`: a unit ending a move on a world or moon surveys it for
    /// everyone.
    pub fn survey(&mut self, hex: Hex, seat: Seat) {
        let everyone: Vec<Seat> = (0..self.players.len()).collect();
        if let Some(site) = self.sites.get(&hex) {
            let cluster = &mut self.clusters[site.cluster];
            if !cluster.surveyed_by.contains(&seat) {
                cluster.surveyed_by = everyone;
            }
        }
    }

    /// Arriving on a hostile hex starts a battle (`resolveCombat`): the seat attacks
    /// the hex's defender. `origin` is the hex its units came from.
    pub fn attack_if_hostile(&mut self, hex: Hex, seat: Seat, origin: Hex) {
        if self.battle.is_some() || !self.hostile(hex, seat) {
            return;
        }
        let Some(defender) = self.defender_at(hex, seat) else {
            return;
        };
        self.fight(hex, seat, defender, origin);
    }

    /// A Shipyard built on a hostile hex is attacked at once (`buildUpgrade`, then
    /// `resolveCombat`): the earliest seat with units there attacks from the hex, and
    /// the builder defends it.
    pub fn defend_if_hostile(&mut self, hex: Hex, seat: Seat) {
        if self.battle.is_some() || !self.hostile(hex, seat) {
            return;
        }
        let Some(attacker) = self.defender_at(hex, seat) else {
            return;
        };
        self.fight(hex, attacker, seat, hex);
    }

    /// `resolveCombat`: `attacker` attacks `defender` on `hex`, coming from `origin`.
    fn fight(&mut self, hex: Hex, attacker: Seat, defender: Seat, origin: Hex) {
        self.battle = Some(Battle {
            hex,
            origin,
            stage: Stage::Opening,
            taking: None,
            volleys: 0,
            attacker: Side::new(attacker),
            defender: Side::new(defender),
            decisive: None,
            then: None,
            outcome: None,
        });
        self.run(StepKind::Battle);
    }

    /// `findDefender`: the faction that defends a hex against `attacker`. The
    /// earliest seat with units there; with none, the owner of a Shipyard there.
    pub fn defender_at(&self, hex: Hex, attacker: Seat) -> Option<Seat> {
        self.seats()
            .find(|&seat| seat != attacker && self.units(hex, seat).total() > 0)
            .or_else(|| {
                self.site(hex)
                    .filter(|s| s.building == Some(Building::Shipyard))
                    .and_then(|s| s.owner)
                    .filter(|&owner| owner != attacker)
            })
    }

    /// The battle being fought. Only a battle's own rules call this.
    pub fn battle(&self) -> &Battle {
        self.battle.as_ref().expect("a battle is being fought")
    }

    pub fn battle_mut(&mut self) -> &mut Battle {
        self.battle.as_mut().expect("a battle is being fought")
    }

    /// `combatPieces` and `drawBattleCards`: a side's pieces and tactics. Every unit
    /// its faction has on the hex is a piece; a Shipyard there fights only for its
    /// owner, as the defender. The tactics are the ones it draws from its battle deck.
    pub fn muster(&mut self, role: Role) {
        let n = *self.n();
        let (hex, seat) = (self.battle().hex, self.battle().side(role).seat);
        let units = self.units(hex, seat);
        let mut pieces = vec![];
        for unit in [Unit::Settler, Unit::Explorer, Unit::Fleet] {
            let kind = PieceKind::of(unit);
            for _ in 0..unit.get(&units) {
                pieces.push(Piece {
                    kind,
                    hull: kind.hull(&n),
                    damage: 0,
                });
            }
        }
        if role == Role::Defender && self.owns_shipyard(hex, seat) {
            let kind = PieceKind::Shipyard;
            pieces.push(Piece {
                kind,
                hull: kind.hull(&n),
                damage: 0,
            });
        }
        let mut drawn = BTreeMap::new();
        for tactic in self.draw_tactics(seat) {
            *drawn.entry(tactic).or_default() += 1;
        }
        let side = self.battle_mut().side_mut(role);
        side.pieces = pieces;
        side.tactics = drawn.clone();
        side.drawn = drawn;
    }

    /// `battleDeck`: every card of a faction's battle deck: those it keeps, then those
    /// it trashed this round, which leave when the next round begins.
    pub fn battle_deck(&self, seat: Seat) -> Vec<TacticKind> {
        let mut deck = self.kept_tactics(seat);
        deck.extend(&self.players[seat].leaving_tactics);
        deck
    }

    /// The basic tactics' copies a faction has not trashed, and then its military cards.
    pub fn kept_tactics(&self, seat: Seat) -> Vec<TacticKind> {
        let player = &self.players[seat];
        let basic = self.rules.tactics.iter();
        basic
            .flat_map(|t| {
                let trashed = player.trashed_tactics.iter().filter(|&&k| k == t.kind);
                let left = (t.copies as usize).saturating_sub(trashed.count());
                std::iter::repeat_n(t.kind, left)
            })
            .chain(player.military.iter().copied())
            .collect()
    }

    /// `battlePile`: the cards left to draw, those of the battle deck not played since
    /// it was last shuffled.
    pub fn battle_pile(&self, seat: Seat) -> Vec<TacticKind> {
        let mut played = self.players[seat].battle_discard.clone();
        let mut pile = self.battle_deck(seat);
        pile.retain(|card| match played.iter().position(|p| p == card) {
            Some(at) => {
                played.swap_remove(at);
                false
            }
            None => true,
        });
        pile
    }

    /// `drawBattleCards`: the tactics a faction draws as a battle begins. With too few
    /// left to draw, every played card is shuffled back in first.
    fn draw_tactics(&mut self, seat: Seat) -> Vec<TacticKind> {
        let draw = self.n().battle_draw as usize;
        if self.battle_pile(seat).len() < draw {
            self.players[seat].battle_discard.clear();
        }
        let pile = self.battle_pile(seat);
        let purpose = format!("battle-deck:{seat}");
        let order = self.stream.shuffle(pile.len(), &purpose);
        order.into_iter().take(draw).map(|i| pile[i]).collect()
    }

    /// `discardBattleCards`: the tactics played go to their owners' battle discards,
    /// one Eclipse Regalia took to the faction it was taken from. A side with copies of
    /// its own played those first. A tactic War-Song of the Hollow Stars recovered and
    /// that was not played again stays in the deck.
    pub fn discard_tactics(&mut self) {
        let battle = self.battle();
        let count = |cards: &[TacticKind], card| cards.iter().filter(|&&c| c == card).count();
        let mut discards = vec![];
        for role in Role::BOTH {
            let (side, enemy) = (battle.side(role), battle.side(role.other()));
            for &card in TacticKind::ALL {
                let drew = side.drawn.get(&card).map_or(0, |&copies| copies as usize);
                // Net of what each took from the other (`taken`).
                let lost = count(&enemy.taken, card).saturating_sub(count(&side.taken, card));
                let played = count(&side.used, card);
                let own = played.min(drew.saturating_sub(lost));
                discards.push((side.seat, card, own));
                discards.push((enemy.seat, card, played - own));
            }
        }
        for (seat, card, copies) in discards {
            let discard = &mut self.players[seat].battle_discard;
            discard.extend(std::iter::repeat_n(card, copies));
        }
    }

    /// `combatActor`: the first seat with a pending decision, in attacker-first
    /// order. During a volley, both sides may have an outstanding decision.
    pub fn battle_actor(&self) -> Option<Seat> {
        let battle = self.battle.as_ref()?;
        if let Some(role) = battle.taking {
            return Some(battle.side(role).seat);
        }
        Role::BOTH
            .into_iter()
            .map(|role| battle.side(role))
            .find(|side| match battle.stage {
                Stage::Opening => !side.relics_done,
                Stage::Escapes => !side.escape_done,
                Stage::Volleys => side.committed.is_none(),
                Stage::Aftermath => !side.aftermath_done,
            })
            .map(|side| side.seat)
    }

    /// The side that may act at this stage. Either side may decide during a volley
    /// until it has committed. Other battle decisions follow the actor order.
    pub fn deciding(&self, seat: Seat, stage: Stage) -> Option<Role> {
        let battle = self.battle.as_ref()?;
        if battle.stage != stage || battle.taking.is_some() {
            return None;
        }
        let role = battle.role_of(seat)?;
        let pending = match stage {
            Stage::Volleys => battle.side(role).committed.is_none(),
            _ => self.battle_actor() == Some(seat),
        };
        pending.then_some(role)
    }

    /// Whether either side has no piece left.
    pub fn side_gone(&self) -> bool {
        let battle = self.battle();
        !battle.attacker.alive() || !battle.defender.alive()
    }

    /// Whether neither side has a Fleet or a Shipyard left, so that nothing can be
    /// hit.
    pub fn unarmed(&self) -> bool {
        let battle = self.battle();
        battle.attacker.guns() + battle.defender.guns() == 0
    }

    /// `combatEscapeActions`: each escape open to a side's Explorers. To each
    /// neighbouring hex on the board free of enemy ships and Shipyards, any number of
    /// its surviving Explorers, as many as its Energy pays for.
    pub fn escape_routes(&self, role: Role) -> Vec<Choice> {
        let battle = self.battle();
        let side = battle.side(role);
        let explorers = side
            .pieces
            .iter()
            .filter(|p| p.kind == PieceKind::Explorer && p.alive())
            .count() as u32;
        let energy = self.players[side.seat].resources.energy;
        let cost = self.n().escape_cost;
        let mut routes = vec![];
        for to in battle.hex.neighbours() {
            if !to.on_board(self.n().board_radius) || self.hostile(to, side.seat) {
                continue;
            }
            for explorers in (1..=explorers).take_while(|&count| count * cost <= energy) {
                routes.push(Choice::Escape { to, explorers });
            }
        }
        routes
    }

    /// An escape (`combat_escape`): the side pays for its Explorers, and they leave
    /// the battle for `to`, which they survey.
    pub fn escape(&mut self, seat: Seat, to: Hex, explorers: u32) {
        let hex = self.battle().hex;
        let role = self
            .battle()
            .role_of(seat)
            .expect("an escaping seat fights");
        self.players[seat].resources.energy -= explorers * self.n().escape_cost;
        let side = self.battle_mut().side_mut(role);
        let mut leaving = explorers;
        side.pieces.retain(|p| {
            let goes = p.kind == PieceKind::Explorer && leaving > 0;
            leaving -= u32::from(goes);
            !goes
        });
        side.escaped += explorers;
        let group = Group {
            from: hex,
            units: Units {
                explorer: explorers,
                ..Units::default()
            },
        };
        self.relocate(seat, group, to);
        self.survey(to, seat);
    }

    /// The side has stayed or escaped; the escapes go on (`advanceCombatEscapes`).
    pub fn done_escaping(&mut self, seat: Seat) {
        let battle = self.battle_mut();
        if let Some(role) = battle.role_of(seat) {
            battle.side_mut(role).escape_done = true;
        }
        self.run(StepKind::Escapes);
    }

    /// The tactics a side may still commit this battle.
    pub fn tactics_left(&self, role: Role) -> Vec<TacticKind> {
        let side = self.battle().side(role);
        side.tactics
            .iter()
            .filter(|&(_, &copies)| copies > 0)
            .map(|(&tactic, _)| tactic)
            .collect()
    }

    /// The seat commits a tactic for the volley.
    pub fn commit(&mut self, seat: Seat, tactic: TacticKind) {
        let battle = self.battle_mut();
        if let Some(role) = battle.role_of(seat) {
            battle.side_mut(role).committed = Some(Commitment::Tactic(tactic));
        }
    }

    /// Whether both sides have committed this volley's tactic.
    pub fn both_committed(&self) -> bool {
        let battle = self.battle();
        battle.attacker.committed.is_some() && battle.defender.committed.is_some()
    }

    /// Reveals a side's committed tactic: it is set aside for the rest of the
    /// battle.
    pub fn reveal(&mut self, role: Role) -> TacticKind {
        let side = self.battle_mut().side_mut(role);
        let Some(Commitment::Tactic(tactic)) = side.committed.take() else {
            panic!("a revealed tactic was committed");
        };
        if let Some(copies) = side.tactics.get_mut(&tactic) {
            *copies = copies.saturating_sub(1);
        }
        side.played.push(tactic);
        side.used.push(tactic);
        tactic
    }

    /// `volleyHits`: the hits `own` lands against `other`, with `firing` Fleets or
    /// Shipyards firing and `guarding` of them behind the opponent's tactic.
    pub fn volley_hits(own: &Tactic, other: &Tactic, firing: u32, guarding: u32) -> u32 {
        match own.only {
            Some(only) if only != other.kind => 0,
            Some(_) => firing * own.attack,
            None if own.pierce => firing * own.attack,
            None => (firing * own.attack).saturating_sub(guarding * other.shield),
        }
    }

    /// `applyCombatHits`: lands `hits` on a side's pieces, one at a time, each on the
    /// surviving piece first in hit order, the one with the least hull left among
    /// its kind.
    pub fn hit(&mut self, role: Role, hits: u32) {
        let pieces = &mut self.battle_mut().side_mut(role).pieces;
        for _ in 0..hits {
            let Some(piece) = pieces
                .iter_mut()
                .filter(|p| p.alive())
                .min_by_key(|p| (p.kind, p.left()))
            else {
                break;
            };
            piece.damage += 1;
        }
    }

    /// `syncCombatPieces`: a side's units on the battle hex become its surviving
    /// pieces. Returns whether its Shipyard there was destroyed.
    pub fn remove_destroyed(&mut self, role: Role) -> bool {
        let battle = self.battle();
        let (hex, side) = (battle.hex, battle.side(role));
        let mut units = Units::default();
        for piece in side.pieces.iter().filter(|p| p.alive()) {
            if let Some(unit) = piece.kind.unit() {
                *unit.of(&mut units) += 1;
            }
        }
        // A side has at most one Shipyard: the defender's, on the battle hex.
        let destroyed = side
            .pieces
            .iter()
            .any(|p| p.kind == PieceKind::Shipyard && !p.alive())
            && self.owns_shipyard(hex, side.seat);
        let seat = side.seat;
        if units.total() == 0 {
            self.units.remove(&(hex, seat));
        } else {
            self.units.insert((hex, seat), units);
        }
        destroyed
    }

    /// Every piece of a side is destroyed.
    pub fn destroy(&mut self, role: Role) {
        for piece in &mut self.battle_mut().side_mut(role).pieces {
            piece.damage = piece.hull;
        }
    }

    /// `retreatFleet`: every unit the seat has on `from` moves to `to`, and surveys
    /// it.
    pub fn retreat(&mut self, seat: Seat, from: Hex, to: Hex) {
        let units = self.units(from, seat);
        self.relocate(seat, Group { from, units }, to);
        self.survey(to, seat);
    }

    /// `finalizeCombat`: the battle is over. Its report is kept, and the action that
    /// started it completes.
    pub fn end_battle(&mut self, outcome: Outcome) {
        let battle = self.battle.take().expect("a battle is being fought");
        self.last_battle = Some(Report {
            hex: battle.hex,
            attacker: battle.attacker.seat,
            defender: battle.defender.seat,
            outcome,
            decisive: battle.decisive,
        });
        match battle.then {
            Some(Then::EndTurn) => self.end_turn(),
            Some(Then::CountAction) => self.count_action(),
            None => {}
        }
    }

    /// Completes the action an order started: now, or, if it started a battle, once
    /// the battle is over (`finishMoveOrder`, `pendingBuildOrder`). The first
    /// completion an action names is the one it gets.
    pub fn complete(&mut self, then: Then) {
        match &mut self.battle {
            Some(battle) => {
                battle.then.get_or_insert(then);
            }
            None => match then {
                Then::EndTurn => self.end_turn(),
                Then::CountAction => self.count_action(),
            },
        }
    }

    /// Prestige from decisive victories (part of `prestigeBreakdown`).
    pub fn combat_prestige(&self, seat: Seat) -> u32 {
        self.players[seat].combat_victories * self.n().victory_prestige
    }

    /// Ends the current Operations turn (`nextOperationsPlayer`): turn order says who
    /// takes the next one.
    pub fn end_turn(&mut self) {
        self.run(StepKind::TurnOrder);
    }

    /// Takes one of the round's steps.
    pub fn run(&mut self, step: StepKind) {
        let effect = self.rules.step(step).effect;
        effect(self);
    }

    /// Every seat at the table, in seat order.
    pub fn seats(&self) -> Range<Seat> {
        0..self.players.len()
    }

    /// The seat after `seat`, wrapping round the table.
    pub fn seat_after(&self, seat: Seat) -> Seat {
        (seat + 1) % self.players.len()
    }

    /// The first faction after `seat`, in seat order, that has not passed: `seat`
    /// itself when every other faction has passed, and none when every faction has
    /// (`startOperationsTurn`).
    pub fn next_in_operations(&self, seat: Seat) -> Option<Seat> {
        let n = self.players.len();
        (1..=n)
            .map(|step| (seat + step) % n)
            .find(|&next| !self.players[next].passed)
    }

    /// Begins the seat's Operations turn, with at most `limit` actions
    /// (`startOperationsTurn`).
    pub fn start_turn(&mut self, seat: Seat, limit: Option<u32>) {
        self.round.active = seat;
        self.round.actions_taken = 0;
        self.round.limit = limit;
        self.turns_begun += 1;
    }

    /// Begins the seat's Buy turn (`startBuyPhase`), noting the cards it may trash.
    /// The Operations turn it passed on keeps its count of actions.
    pub fn start_buy(&mut self, seat: Seat) {
        self.round.phase = Phase::Buy;
        self.round.active = seat;
        self.turns_begun += 1;
        let player = &mut self.players[seat];
        let ids = |cards: &[HeldCard]| cards.iter().map(|h| h.id.clone()).collect();
        player.buy_start = BuyStart {
            hand: ids(&player.hand),
            in_play: ids(&player.in_play),
            discard: ids(&player.discard),
            military: player.military.clone(),
        };
    }

    /// Whether it is the seat's Operations turn, it has not passed, and no battle or
    /// Prismatic Reservoir draft stops play.
    pub fn taking_turn(&self, seat: Seat) -> bool {
        self.round.phase == Phase::Operations
            && self.round.active == seat
            && self.battle.is_none()
            && self.draft.is_none()
            && self.players.get(seat).is_some_and(|p| !p.passed)
    }

    /// Whether the seat may take an action now: it is its Operations turn, below the
    /// turn's limit (`operationAllowed`), with no second build open.
    pub fn may_act(&self, seat: Seat) -> bool {
        self.taking_turn(seat)
            && !self.action_open()
            && self
                .round
                .limit
                .is_none_or(|limit| self.round.actions_taken < limit)
    }

    /// Whether an action waits for its second half: Construct II's or III's second
    /// build, or Matter Creation's second hex.
    pub fn action_open(&self) -> bool {
        self.pending_build.is_some() || self.pending_hex.is_some()
    }

    /// Whether the seat's Matter Creation has its second hex open, and nothing stops
    /// play (`canSecondTerraform`).
    pub fn between_hexes(&self, seat: Seat) -> bool {
        self.taking_turn(seat) && self.pending_hex.as_ref().is_some_and(|(s, _)| *s == seat)
    }

    /// Whether the seat's Construct II or III has its second build open, and nothing
    /// stops play (`canSecondConstruct`).
    pub fn between_builds(&self, seat: Seat) -> bool {
        self.taking_turn(seat) && self.pending_build.as_ref().is_some_and(|(s, _)| *s == seat)
    }

    /// Whether it is the seat's Buy turn, and no battle stops play.
    pub fn buying(&self, seat: Seat) -> bool {
        self.round.phase == Phase::Buy && self.round.active == seat && self.battle.is_none()
    }

    /// `completeAction`: one more action on the current Operations turn; a bonus
    /// turn ends at its limit.
    fn count_action(&mut self) {
        self.round.actions_taken += 1;
        if self
            .round
            .limit
            .is_some_and(|limit| self.round.actions_taken >= limit)
        {
            self.end_turn();
        }
    }

    /// Bonus turns the seat has still to come.
    pub fn bonus_turns_left(&self, seat: Seat) -> u32 {
        match self.round.bonus_turns {
            Some((owner, left)) if owner == seat => left,
            _ => 0,
        }
    }

    /// Gives the seat `count` bonus turns, to follow the turn it is on.
    pub fn grant_bonus_turns(&mut self, seat: Seat, count: u32) {
        self.round.bonus_turns = Some((seat, count));
    }

    /// Uses up one of the seat's bonus turns.
    pub fn use_bonus_turn(&mut self, seat: Seat) {
        if let Some((owner, left)) = &mut self.round.bonus_turns
            && *owner == seat
        {
            *left = left.saturating_sub(1);
        }
    }

    /// The seat gives up any bonus turns it has left.
    pub fn give_up_bonus_turns(&mut self, seat: Seat) {
        if self
            .round
            .bonus_turns
            .is_some_and(|(owner, _)| owner == seat)
        {
            self.round.bonus_turns = None;
        }
    }

    /// `addResources`: the seat gains `gain`. Each resource keeps at most its own
    /// limit, and whatever would go above it is lost at once. Returns what was lost.
    pub fn collect(&mut self, seat: Seat, gain: Resources) -> Resources {
        let player = &mut self.players[seat];
        let mut lost = Resources::FREE;
        for resource in Resource::ALL {
            let amount = gain.get(resource);
            if amount == 0 {
                continue;
            }
            let held = player.resources.get_mut(resource);
            let collected = *held + amount;
            let limit = player.limits.get(resource);
            *held = collected.min(limit);
            *lost.get_mut(resource) = collected.saturating_sub(limit);
        }
        lost
    }

    /// Whether the game has ended: a faction has won (`state.winner`).
    pub fn game_over(&self) -> bool {
        self.winner.is_some()
    }

    /// The seat's hand and cards in play go to its discard (`cleanupRound`).
    pub fn discard_hand_and_play(&mut self, seat: Seat) {
        let player = &mut self.players[seat];
        player.discard.append(&mut player.hand);
        player.discard.append(&mut player.in_play);
    }

    /// `drawCards`: the seat draws up to `count` cards from the top of its deck. An
    /// empty deck is first refilled by shuffling the discard pile into it, from the
    /// table's random stream; with both empty, the draw stops.
    pub fn draw(&mut self, seat: Seat, count: u32) {
        for _ in 0..count {
            if self.players[seat].deck.is_empty() && !self.players[seat].discard.is_empty() {
                let cards = std::mem::take(&mut self.players[seat].discard);
                self.players[seat].deck = self.shuffled(cards, &format!("deck:{seat}"));
                self.reshuffles += 1;
            }
            let player = &mut self.players[seat];
            let Some(card) = player.deck.pop() else {
                break;
            };
            player.hand.push(card);
        }
    }

    /// Prestige from held Colonies (part of `prestigeBreakdown`).
    pub fn colony_prestige(&self, seat: Seat) -> u32 {
        let held = self.sites.values();
        let improved = held.filter(|s| s.owner == Some(seat) && s.colony && s.improved);
        self.colonies(seat) * self.n().colony_prestige
            + improved.count() as u32 * self.n().upgrade_prestige
            + self.full_rings(seat) * self.n().ring_prestige
    }

    /// Removes one of the seat's units from the hex, and the group once it is empty.
    pub fn use_up(&mut self, hex: Hex, seat: Seat, unit: Unit) {
        if let Some(units) = self.units.get_mut(&(hex, seat)) {
            let count = unit.of(units);
            *count = count.saturating_sub(1);
            if units.total() == 0 {
                self.units.remove(&(hex, seat));
            }
        }
    }

    /// `colonizePlanet`, founding.
    pub fn found_colony(&mut self, hex: Hex, seat: Seat) {
        let site = self
            .sites
            .get_mut(&hex)
            .expect("a legal order names a site");
        site.owner = Some(seat);
        site.original_founder = Some(seat);
        site.colony = true;
        site.conquest = Some(false);
    }

    /// `colonizePlanet`, capturing: only the center changes owner, and with it the
    /// whole colony is the captor's. The Colony loses its upgrade.
    pub fn capture_colony(&mut self, hex: Hex, seat: Seat) {
        let site = self
            .sites
            .get_mut(&hex)
            .expect("a legal order names a site");
        site.owner = Some(seat);
        site.colony = true;
        site.building = None;
        site.conquest = Some(true);
        site.improved = false;
        site.trade = None;
    }

    /// `buildUpgrade`: the building replaces whatever stood there, and the hex is the
    /// builder's.
    pub fn build(&mut self, hex: Hex, seat: Seat, building: Building) {
        let site = self
            .sites
            .get_mut(&hex)
            .expect("a legal order names a site");
        if site.owner != Some(seat) {
            site.owner = Some(seat);
            site.original_founder = None;
            site.conquest = Some(false);
        }
        site.colony = false;
        site.building = Some(building);
        site.improved = false;
        site.trade = None;
    }

    /// `improveBuilding`: the building on the hex is upgraded, a Colony with the
    /// resource it trades from then on.
    pub fn improve(&mut self, hex: Hex, trade: Option<Resource>) {
        let site = self
            .sites
            .get_mut(&hex)
            .expect("a legal order names a site");
        site.improved = true;
        site.trade = trade;
    }

    /// `hasColonyRate`: whether an upgraded Colony of the seat's trades the resource.
    pub fn colony_trades(&self, seat: Seat, resource: Resource) -> bool {
        self.sites
            .values()
            .any(|s| s.owner == Some(seat) && s.colony && s.improved && s.trade == Some(resource))
    }

    /// `colonyTradeChoices`: the resources the seat's next upgraded Colony may trade,
    /// those none of its Colonies trades yet, or every one once they all do.
    pub fn colony_trade_choices(&self, seat: Seat) -> Vec<Resource> {
        let open = Resource::ALL.into_iter();
        let open: Vec<Resource> = open.filter(|&r| !self.colony_trades(seat, r)).collect();
        if open.is_empty() {
            Resource::ALL.to_vec()
        } else {
            open
        }
    }

    /// `canFill`: whether Terraform can fill the hex: empty space, or a moon without
    /// another faction's Shipyard. A moon nobody has surveyed never has a Shipyard, so
    /// this gives none away.
    pub fn may_fill(&self, hex: Hex, seat: Seat) -> bool {
        self.site(hex)
            .is_none_or(|s| s.is_moon() && s.owner.is_none_or(|o| o == seat))
    }

    /// `terraformCluster`: the world a new hex would belong to, if the seat may add one
    /// there: the space is in the ring one of its worlds fills now. In two, the world
    /// with fewer spaces left in its ring gets it, then the nearer one, then the
    /// earliest.
    pub fn terraform_world(&self, hex: Hex, seat: Seat) -> Option<usize> {
        if !self.may_fill(hex, seat) {
            return None;
        }
        let claims = self.worlds_of(seat).into_iter().filter_map(|world| {
            let mut left = self.growing_ring(world);
            left.retain(|&space| !self.ring_filled(world, space));
            let away = self.clusters[world].center.distance(hex);
            left.contains(&hex).then_some((left.len(), away, world))
        });
        claims.min().map(|(_, _, world)| world)
    }

    /// `terraformSites`: every space the seat may add a hex on.
    pub fn terraform_spaces(&self, seat: Seat) -> BTreeSet<Hex> {
        let rings = self.worlds_of(seat).into_iter();
        rings
            .flat_map(|world| self.growing_ring(world))
            .filter(|&hex| self.terraform_world(hex, seat).is_some())
            .collect()
    }

    /// `addTerraformHex`: a new hex of the world it is in a ring of, which nobody owns
    /// until they build there. A moon joins that world as such a hex.
    pub fn terraform(&mut self, hex: Hex, seat: Seat, resource: Resource) {
        let cluster = self
            .terraform_world(hex, seat)
            .expect("a new hex is in the ring a world fills now");
        if let Some(moon) = self.sites.get_mut(&hex) {
            // Its relic and the seat's Shipyard there stay; everyone sees it now.
            moon.resource = Some(resource);
            let moon = moon.cluster;
            self.clusters[moon].joined = Some(cluster);
            self.survey(hex, seat);
        } else {
            let site = Site {
                cluster,
                resource: Some(resource),
                owner: None,
                colony: false,
                building: None,
                conquest: None,
                original_founder: None,
                relic: false,
                improved: false,
                trade: None,
            };
            self.sites.insert(hex, site);
        }
    }

    /// After a Terraform order's hex (`terraform`): a card that adds two leaves its
    /// second open, if there is a space for it.
    pub fn terraformed(&mut self, seat: Seat, id: &str) {
        let card = self
            .card_of(seat, id)
            .expect("the card that added a hex is in play");
        let more = matches!(self.design_gives(card), Gives::Terraform { hexes } if hexes > 1);
        if more && !self.terraform_spaces(seat).is_empty() {
            self.pending_hex = Some((seat, id.to_string()));
        }
    }

    /// Every second hex open to the seat (`second_terraform`), by the rules the first
    /// one followed.
    pub fn second_hexes(&self, seat: Seat) -> Vec<Choice> {
        if !self.between_hexes(seat) {
            return vec![];
        }
        let spaces = self.terraform_spaces(seat).into_iter();
        spaces
            .flat_map(|hex| Resource::ALL.map(|resource| Choice::SecondHex { hex, resource }))
            .collect()
    }

    /// `buildShip`: the unit joins the seat's group on the hex. On a hostile hex it
    /// attacks at once, with the seat's other units there.
    pub fn commission(&mut self, hex: Hex, seat: Seat, unit: Unit) {
        *unit.of(self.units.entry((hex, seat)).or_default()) += 1;
        self.attack_if_hostile(hex, seat, hex);
    }

    /// `gainCard`: a new card into the seat's discard.
    pub fn gain(&mut self, seat: Seat, card: Card) {
        let card = self.make_card(card);
        self.players[seat].discard.push(card);
    }

    /// Moves the card this order was played with from in play to the trash.
    pub fn trash_played(&mut self, seat: Seat) {
        let player = &mut self.players[seat];
        if let Some(card) = player.in_play.pop() {
            player.trash.push(card);
        }
    }

    /// Every order the seat may give now: one entry per card and hex, and for a
    /// Move, per group.
    pub fn legal_orders(&self, seat: Seat) -> Vec<Play> {
        let Some(player) = self.players.get(seat) else {
            return vec![];
        };
        if !self.may_act(seat) {
            return vec![];
        }
        let mut plays = vec![];
        for order in &self.rules.orders {
            for held in player
                .hand
                .iter()
                .filter(|h| self.gives(h.card, order.card))
            {
                for play in self.targets(seat, order, held) {
                    let price = self.price(order, held.card, play.hex);
                    if player.resources.covers(&price) && (order.condition)(self, seat, &play) {
                        plays.push(play);
                    }
                }
            }
        }
        plays
    }

    /// The plays an order's condition is asked about, with one held card.
    fn targets(&self, seat: Seat, order: &Order, held: &HeldCard) -> Vec<Play> {
        let play = |hex, group| Play {
            order: order.kind,
            card: held.id.clone(),
            hex,
            group,
            pick: None,
        };
        match order.targets {
            Targets::Sites => self.sites.keys().map(|&hex| play(hex, None)).collect(),
            Targets::Units => self
                .units
                .keys()
                .filter(|&&(_, owner)| owner == seat)
                .map(|&(hex, _)| play(hex, None))
                .collect(),
            Targets::Relics => {
                let mut plays = vec![];
                for &hex in self.sites.keys() {
                    for relic in &self.relics.row {
                        plays.push(Play {
                            pick: Some(relic.id.clone()),
                            ..play(hex, None)
                        });
                    }
                }
                plays
            }
            Targets::Buildings => {
                let mut plays = vec![];
                let trades = self.colony_trade_choices(seat);
                for (&hex, site) in &self.sites {
                    if site.owner == Some(seat) && site.colony {
                        plays.extend(trades.iter().map(|resource| Play {
                            pick: Some(resource.name().into()),
                            ..play(hex, None)
                        }));
                    } else {
                        plays.push(play(hex, None));
                    }
                }
                plays
            }
            Targets::Spaces => {
                let mut plays = vec![];
                for hex in self.terraform_spaces(seat) {
                    for resource in Resource::ALL {
                        plays.push(Play {
                            pick: Some(resource.name().into()),
                            ..play(hex, None)
                        });
                    }
                }
                plays
            }
            Targets::Groups(range) => {
                let mut plays = vec![];
                for (&(from, owner), units) in &self.units {
                    if owner != seat {
                        continue;
                    }
                    for units in units.groups() {
                        let reach = self.reach(seat, from, range(self, held.card, units));
                        let group = Group { from, units };
                        plays.extend(reach.into_keys().map(|to| play(to, Some(group))));
                    }
                }
                plays
            }
        }
    }

    /// Every command the seat may give now: one entry per command, and for one played
    /// with a card, per card that plays it.
    pub fn legal_commands(&self, seat: Seat) -> Vec<Action> {
        let Some(player) = self.players.get(seat) else {
            return vec![];
        };
        let mut actions = vec![];
        for command in &self.rules.commands {
            if !(command.condition)(self, seat) {
                continue;
            }
            let action = |card| Action::Command {
                command: command.kind,
                card,
            };
            match command.card {
                None => actions.push(action(None)),
                Some(card) => actions.extend(
                    player
                        .hand
                        .iter()
                        .filter(|h| h.card.plays(card))
                        .map(|h| action(Some(h.id.clone()))),
                ),
            }
        }
        actions
    }

    /// Every option the seat may choose in a battle now: one entry per option of each
    /// of its decisions. None outside a battle, or when the battle waits for another
    /// seat.
    pub fn legal_choices(&self, seat: Seat) -> Vec<Choice> {
        self.rules
            .decisions
            .iter()
            .flat_map(|decision| (decision.options)(self, seat))
            .collect()
    }

    /// Every action the seat may take now: its orders, then its commands; in a
    /// battle, its choices.
    pub fn legal_actions(&self, seat: Seat) -> Vec<Action> {
        let mut actions: Vec<Action> = self
            .legal_orders(seat)
            .into_iter()
            .map(Action::Order)
            .collect();
        actions.extend(self.legal_commands(seat));
        actions.extend(self.legal_choices(seat).into_iter().map(Action::Choice));
        actions
    }

    /// Takes an order, gives a command, or makes a choice in a battle. Refuses
    /// anything [`Game::legal_actions`] does not list.
    pub fn act(&mut self, seat: Seat, action: &Action) -> Result<(), String> {
        match action {
            Action::Order(play) => self.play(seat, play),
            Action::Command { command, card } => self.command(seat, *command, card.as_deref()),
            Action::Choice(choice) => self.choose(seat, choice),
        }
    }

    /// Makes a choice in a battle with the decision that offers it. Refuses anything
    /// [`Game::legal_choices`] does not list.
    pub fn choose(&mut self, seat: Seat, choice: &Choice) -> Result<(), String> {
        let effect = self
            .rules
            .decisions
            .iter()
            .find(|decision| (decision.options)(self, seat).contains(choice))
            .map(|decision| decision.effect)
            .ok_or_else(|| format!("Illegal choice: {choice:?}"))?;
        effect(self, seat, choice);
        Ok(())
    }

    /// Gives an order: the card goes from hand to in play, its price is paid, then
    /// the order's effect happens. Unless the effect ended the turn, as a Move does,
    /// or left a second build or hex open, the order counts as one of the turn's actions
    /// (`completeAction`): a turn takes any number of them, and a bonus turn ends at
    /// its limit. An order that started a battle completes once the battle is over.
    /// Refuses anything [`Game::legal_orders`] does not list.
    pub fn play(&mut self, seat: Seat, play: &Play) -> Result<(), String> {
        if !self.legal_orders(seat).contains(play) {
            return Err(format!("Illegal order: {play:?}"));
        }
        let order = self.rules.order(play.order).clone();
        let player = &mut self.players[seat];
        let card = take_card(player, &play.card);
        let price = self.price(&order, card.card, play.hex);
        let player = &mut self.players[seat];
        player.in_play.push(card);
        pay(&mut player.resources, &price);
        let turn = self.turns_begun;
        (order.effect)(self, seat, play);
        if self.turns_begun == turn && !self.action_open() {
            self.complete(Then::CountAction);
        }
        Ok(())
    }

    /// Whether a held card gives orders written for `card` (`ALL_CARDS[key].order`):
    /// as [`Card::plays`] says, or as its design says it [`Gives`].
    pub fn gives(&self, held: Card, card: Card) -> bool {
        let Card::Design(design) = held else {
            return held.plays(card);
        };
        let gives = self.rules.design(design).gives;
        // An order written for an Upgrade or a Terraform takes any of its designs.
        if matches!(gives, Gives::Upgrade | Gives::Terraform { .. }) {
            let written = self.design_gives(card);
            return std::mem::discriminant(&written) == std::mem::discriminant(&gives);
        }
        matches!(
            (gives, card),
            (Gives::Move { .. }, Card::Move)
                | (Gives::FreeBuild { .. }, Card::Construct)
                | (Gives::Colonize { .. }, Card::Colonize)
        )
    }

    /// What an order costs on a hex played with a held card (`constructionCost`,
    /// `colonyTerms`): its cost there, nothing with a card that builds free, and at
    /// most a card's own Life with one that colonizes on its own terms.
    pub fn price(&self, order: &Order, held: Card, hex: Hex) -> Cost {
        match self.design_gives(held) {
            Gives::FreeBuild { .. } => Cost::FREE,
            Gives::Colonize { life, .. } => order.cost.life(order.cost.life.min(life)),
            _ => self.cost_at(order, hex),
        }
    }

    /// An order's own cost on a hex: less for a unit at an upgraded Shipyard
    /// (`UPGRADED_SHIP_SAVES`).
    pub fn cost_at(&self, order: &Order, hex: Hex) -> Cost {
        let mut cost = order.cost;
        let saves = match order.kind {
            OrderKind::CommissionSettler => Resource::Life,
            OrderKind::CommissionExplorer => Resource::Data,
            OrderKind::CommissionFleet => Resource::Energy,
            _ => return cost,
        };
        if self
            .site(hex)
            .is_some_and(|s| s.improved && s.building == Some(Building::Shipyard))
        {
            let part = cost.get_mut(saves);
            *part = part.saturating_sub(self.n().upgrade_ship_discount);
        }
        cost
    }

    /// What a card's design gives; nothing for a card that is not a market card.
    pub fn design_gives(&self, card: Card) -> Gives {
        match card {
            Card::Design(design) => self.rules.design(design).gives,
            _ => Gives::Nothing,
        }
    }

    /// The card with this id in the seat's hand or in play.
    pub fn card_of(&self, seat: Seat, id: &str) -> Option<Card> {
        let player = &self.players[seat];
        player
            .hand
            .iter()
            .chain(&player.in_play)
            .find(|h| h.id == id)
            .map(|h| h.card)
    }

    /// Gives a command. One played with a card puts it in play and, unless its effect
    /// ended the turn, counts as one of the turn's actions; the others are not
    /// actions. Refuses anything [`Game::legal_commands`] does not list.
    pub fn command(
        &mut self,
        seat: Seat,
        command: CommandKind,
        card: Option<&str>,
    ) -> Result<(), String> {
        let action = Action::Command {
            command,
            card: card.map(str::to_string),
        };
        if !self.legal_commands(seat).contains(&action) {
            return Err(format!("Illegal command: {action:?}"));
        }
        let effect = self.rules.command(command).effect;
        if let Some(id) = card {
            let player = &mut self.players[seat];
            let card = take_card(player, id);
            player.in_play.push(card);
        }
        let turn = self.turns_begun;
        effect(self, seat);
        if card.is_some() && self.turns_begun == turn {
            self.count_action();
        }
        Ok(())
    }
}

/// Market and trade: resources and cards changing hands.
impl Game {
    /// `canManageResources`: whether the seat may convert, trade with the bank or
    /// discard now. Any time in Operations or Buy, on anyone's turn, except while a
    /// battle is fought or a Prismatic Reservoir drafted.
    pub fn may_manage(&self, seat: Seat) -> bool {
        seat < self.players.len()
            && matches!(self.round.phase, Phase::Operations | Phase::Buy)
            && self.battle.is_none()
            && self.draft.is_none()
            && !self.game_over()
    }

    /// `bankTradeRate`: how many of a resource the seat gives the bank for one of
    /// another.
    pub fn bank_rate(&self, seat: Seat, resource: Resource) -> u32 {
        let exchange = self.players[seat].exchange.contains(&resource);
        if exchange || self.colony_trades(seat, resource) {
            self.n().exchange_rate
        } else {
            self.n().bank_rate
        }
    }

    /// Whether this seat is in a bonus turn from Hourglass of Two Suns
    /// (`chainedActions`).
    pub fn in_bonus_turn(&self, seat: Seat) -> bool {
        self.round.active == seat && self.round.limit.is_some()
    }

    /// How far each of the seat's limits may still rise.
    pub fn room(&self, seat: Seat) -> Resources {
        let max = self.n().max_limit;
        let limits = self.players[seat].limits;
        let mut room = Resources::FREE;
        for r in Resource::ALL {
            *room.get_mut(r) = max.saturating_sub(limits.get(r));
        }
        room
    }

    /// `capacityAllocations`: every split of `points` among the seat's limits, each
    /// within its room. If fewer points fit in all, every split of those that fit.
    pub fn allocations(&self, seat: Seat, points: u32) -> Vec<Resources> {
        let room = self.room(seat);
        let points = points.min(room.total());
        let mut splits = vec![];
        for matter in 0..=points.min(room.matter) {
            for energy in 0..=(points - matter).min(room.energy) {
                for life in 0..=(points - matter - energy).min(room.life) {
                    let data = points - matter - energy - life;
                    if data <= room.data {
                        splits.push(Resources {
                            matter,
                            energy,
                            life,
                            data,
                        });
                    }
                }
            }
        }
        splits
    }

    /// `addStorageCapacity`: raises the seat's limits, none above the most a limit
    /// may reach.
    pub fn raise_limits(&mut self, seat: Seat, points: Resources) {
        let room = self.room(seat);
        let limits = &mut self.players[seat].limits;
        for r in Resource::ALL {
            *limits.get_mut(r) += points.get(r).min(room.get(r));
        }
    }

    /// The design a market card is, if it is one.
    pub fn design_of(card: &HeldCard) -> Option<crate::DesignKind> {
        match card.card {
            Card::Design(design) => Some(design),
            _ => None,
        }
    }

    /// The row a market design belongs in (`marketTier`).
    pub fn row_of(&self, design: crate::DesignKind) -> Row {
        self.rules.design(design).row
    }

    /// `fillMarket`: each row deals from its own deck until it shows as many cards
    /// as a row holds, or its deck is empty.
    pub fn fill_market(&mut self) {
        let slots = self.n().market_slots as usize;
        for row in Row::ALL {
            let deck = self.market.decks.entry(row).or_default();
            let shown = self.market.rows.entry(row).or_default();
            while shown.len() < slots {
                let Some(card) = deck.pop() else {
                    break;
                };
                shown.push(card);
            }
        }
    }

    /// `buyCard`, from the market: the seat pays the card's price. Its slot refills
    /// in place from its row's deck, or with that deck empty, is gone. A military
    /// card joins the military deck; any other card enters the discard, and a
    /// Wonder gives its Prestige.
    pub fn buy_card(&mut self, seat: Seat, id: &str) {
        let (row, slot) = self
            .market
            .rows
            .iter()
            .find_map(|(&row, cards)| cards.iter().position(|h| h.id == id).map(|i| (row, i)))
            .expect("a bought card is face up");
        let shown = self.market.rows.get_mut(&row).expect("its row");
        let bought = match self.market.decks.get_mut(&row).and_then(Vec::pop) {
            Some(refill) => std::mem::replace(&mut shown[slot], refill),
            None => shown.remove(slot),
        };
        let design = Self::design_of(&bought).expect("the market holds designs");
        let design = self.rules.design(design).clone();
        let player = &mut self.players[seat];
        pay(&mut player.resources, &design.cost);
        player.card_prestige += design.prestige;
        match design.tactic {
            Some(tactic) => player.military.push(tactic),
            None => player.discard.push(bought),
        }
    }

    /// `trashEligibleCards`: the cards the seat may trash on its Buy turn. Each was
    /// in the same pile, its hand, in play or its discard, when the Buy turn began.
    pub fn trashable(&self, seat: Seat) -> Vec<&HeldCard> {
        let player = &self.players[seat];
        let start = &player.buy_start;
        let mut cards: Vec<&HeldCard> = vec![];
        for (pile, ids) in [
            (&player.discard, &start.discard),
            (&player.in_play, &start.in_play),
            (&player.hand, &start.hand),
        ] {
            cards.extend(pile.iter().filter(|h| ids.contains(&h.id)));
        }
        cards
    }

    /// `decommission`: the card leaves the game, from whichever pile holds it.
    pub fn trash_card(&mut self, seat: Seat, id: &str) {
        let player = &mut self.players[seat];
        for pile in [&mut player.discard, &mut player.in_play, &mut player.hand] {
            if let Some(i) = pile.iter().position(|h| h.id == id) {
                let card = pile.remove(i);
                player.trash.push(card);
                return;
            }
        }
    }

    /// `trashableBattleCards`: the kinds of battle card the seat may trash on its Buy
    /// turn, while it keeps more of them than a battle draws: its basic tactics and the
    /// military cards it had when the Buy turn began. One bought since counts, but has
    /// to wait; one trashed since does not count.
    pub fn trashable_tactics(&self, seat: Seat) -> Vec<TacticKind> {
        let player = &self.players[seat];
        let deck = self.kept_tactics(seat);
        if deck.len() <= self.n().battle_draw as usize {
            return vec![];
        }
        let basic = self.rules.tactics.iter().filter(|t| t.copies > 0);
        let mut kinds: Vec<TacticKind> = basic
            .map(|t| t.kind)
            .filter(|kind| deck.contains(kind))
            .collect();
        for &kind in &player.buy_start.military {
            if !kinds.contains(&kind) {
                kinds.push(kind);
            }
        }
        kinds
    }

    /// `trashBattleCard`: the card is trashed, and leaves the battle deck when the next
    /// round begins ([`Game::settle_battle_decks`]).
    pub fn trash_tactic(&mut self, seat: Seat, tactic: TacticKind) {
        let player = &mut self.players[seat];
        let noted = &mut player.buy_start.military;
        if let Some(i) = noted.iter().position(|&t| t == tactic) {
            noted.remove(i);
            let i = player.military.iter().position(|&t| t == tactic);
            player.military.remove(i.expect("a military card it had"));
        } else {
            player.trashed_tactics.push(tactic);
        }
        player.leaving_tactics.push(tactic);
    }

    /// `settleBattleDecks`: as a round begins, the cards trashed in the last one leave
    /// their battle decks. A copy still to be drawn goes first, so no more copies count
    /// as played than the deck holds.
    pub fn settle_battle_decks(&mut self) {
        for seat in self.seats() {
            self.players[seat].leaving_tactics.clear();
            let mut left = self.battle_deck(seat);
            self.players[seat].battle_discard.retain(|card| {
                let held = left.iter().position(|kept| kept == card);
                held.map(|at| left.swap_remove(at)).is_some()
            });
        }
    }

    /// The level I starters always for sale, each with its price
    /// (`STARTER_PRICES`).
    pub fn starter_prices(&self) -> [(Card, Cost); 2] {
        let n = self.n();
        [
            (Card::Move, Cost::FREE.energy(n.move_price)),
            (Card::Construct, Cost::FREE.matter(n.construct_price)),
        ]
    }

    /// A starter in the seat's hand, discard or in play, by id.
    pub fn starter_mut(&mut self, seat: Seat, id: &str) -> Option<&mut HeldCard> {
        let player = &mut self.players[seat];
        player
            .hand
            .iter_mut()
            .chain(player.discard.iter_mut())
            .chain(player.in_play.iter_mut())
            .find(|h| h.id == id)
    }

    /// Moves a card from the seat's hand into play.
    pub fn into_play(&mut self, seat: Seat, id: &str) {
        let player = &mut self.players[seat];
        let card = take_card(player, id);
        player.in_play.push(card);
    }

    /// `conversionFits`: whether a card converts and all it converts to fits under the
    /// seat's limit.
    pub fn conversion_fits(&self, seat: Seat, card: Card) -> bool {
        let player = &self.players[seat];
        card.converts_to().is_some_and(|resource| {
            player.resources.get(resource) + self.n().conversion_yield
                <= player.limits.get(resource)
        })
    }

    /// Moves a level I starter into play and collects its conversion yield.
    pub fn convert_card(&mut self, seat: Seat, id: &str, resource: Resource) {
        self.into_play(seat, id);
        let mut gain = Resources::FREE;
        *gain.get_mut(resource) = self.n().conversion_yield;
        self.collect(seat, gain);
    }

    /// The seat pays `price`.
    pub fn spend(&mut self, seat: Seat, price: &Cost) {
        pay(&mut self.players[seat].resources, price);
    }

    /// The trade offer with this id.
    pub fn offer(&self, id: u32) -> Option<&TradeOffer> {
        self.offers.iter().find(|o| o.id == id)
    }

    /// `tradeResponseAllowed`: whether the seat may answer the offer now. On its own
    /// Operations turn, an open offer of this round from another faction that it
    /// has not answered.
    pub fn may_answer(&self, seat: Seat, offer: &TradeOffer) -> bool {
        self.taking_turn(seat)
            && offer.status == Status::Open
            && offer.round == self.round.number
            && offer.from != seat
            && offer.answers.get(seat) == Some(&Answer::Pending)
    }

    /// `tradeBlockReason`, as a yes or no: whether the trade can settle now. Both
    /// sides still hold what they give, and neither goes above a limit.
    pub fn trade_settles(&self, seat: Seat, offer: &TradeOffer) -> bool {
        let terms = offer.terms;
        let (from, to) = (&self.players[offer.from], &self.players[seat]);
        if from.resources.get(terms.give) < terms.give_amount
            || to.resources.get(terms.get) < terms.get_amount
        {
            return false;
        }
        let fits = |player: &Player, gives: Resource, n: u32, gets: Resource, m: u32| {
            let mut after = player.resources;
            *after.get_mut(gives) -= n;
            *after.get_mut(gets) += m;
            Resource::ALL
                .iter()
                .all(|&r| after.get(r) <= player.limits.get(r))
        };
        fits(
            from,
            terms.give,
            terms.give_amount,
            terms.get,
            terms.get_amount,
        ) && fits(
            to,
            terms.get,
            terms.get_amount,
            terms.give,
            terms.give_amount,
        )
    }

    /// `expireTrades`: every open offer expires.
    pub fn expire_offers(&mut self) {
        for offer in &mut self.offers {
            if offer.status == Status::Open {
                offer.status = Status::Expired;
            }
        }
    }

    /// `offerTrade`: the seat's offer joins the table's, answerable by every other
    /// faction still in Operations. The table remembers only its latest offers.
    pub fn post_offer(&mut self, seat: Seat, terms: Terms) {
        let id = self.offers.iter().map(|o| o.id).max().unwrap_or(0) + 1;
        let answers = self
            .players
            .iter()
            .enumerate()
            .map(|(other, p)| match () {
                _ if other == seat => Answer::Author,
                _ if p.passed => Answer::Passed,
                _ => Answer::Pending,
            })
            .collect();
        self.offers.push(TradeOffer {
            id,
            from: seat,
            round: self.round.number,
            status: Status::Open,
            terms,
            answers,
            accepted_by: None,
        });
        let excess = self.offers.len().saturating_sub(KEPT_OFFERS);
        self.offers.drain(..excess);
        self.players[seat].trade_used = true;
    }

    /// `respondTrade`, accepting: both sides hand over what the offer names.
    pub fn accept_offer(&mut self, seat: Seat, id: u32) {
        let offer = self.offer(id).expect("an answered offer exists").clone();
        let terms = offer.terms;
        let swap = |p: &mut Player, gives: Resource, n: u32, gets: Resource, m: u32| {
            *p.resources.get_mut(gives) -= n;
            *p.resources.get_mut(gets) += m;
        };
        swap(
            &mut self.players[offer.from],
            terms.give,
            terms.give_amount,
            terms.get,
            terms.get_amount,
        );
        swap(
            &mut self.players[seat],
            terms.get,
            terms.get_amount,
            terms.give,
            terms.give_amount,
        );
        let offer = self.offer_mut(id);
        offer.status = Status::Accepted;
        offer.accepted_by = Some(seat);
        offer.answers[seat] = Answer::Accepted;
    }

    /// `respondTrade`, rejecting.
    pub fn reject_offer(&mut self, seat: Seat, id: u32) {
        let offer = self.offer_mut(id);
        offer.answers[seat] = Answer::Rejected;
    }

    pub fn offer_mut(&mut self, id: u32) -> &mut TradeOffer {
        self.offers
            .iter_mut()
            .find(|o| o.id == id)
            .expect("an answered offer exists")
    }
}

/// Cards and relics: cards played on their own terms.
impl Game {
    /// The movement a card adds to a Move order (`movementRange`): an upgraded Move
    /// starter's, or a movement card's printed range.
    pub fn move_bonus(&self, card: Card) -> u32 {
        match (card, self.design_gives(card)) {
            (Card::MoveTwo | Card::MoveThree, _) => self.n().move_two_bonus,
            (_, Gives::Move { range, .. }) => range,
            _ => 0,
        }
    }

    /// Whether a Move of these units with this card may not enter a hostile hex
    /// (`avoidsHostile`): the card says so, or no Fleet goes with them.
    pub fn avoids_hostile(&self, card: Card, units: Units) -> bool {
        units.fleet == 0
            || matches!(
                self.design_gives(card),
                Gives::Move {
                    avoids_hostile: true,
                    ..
                }
            )
    }

    /// The cards a level III starter draws when its order is played
    /// (`drawStarterBonus`).
    pub fn starter_draw(&self, card: Card) -> u32 {
        match card.level() {
            Some(3) => self.n().level_three_draw,
            _ => 0,
        }
    }

    /// After a Construct order's build (`performConstructOrder`, `finishConstruct`).
    /// A second build closes the card's action. A first build draws what the card
    /// draws, World Engine's or Construct III's, then a Construct II or III opens its
    /// second build.
    pub fn built(&mut self, seat: Seat, id: &str) {
        if self.pending_build.take().is_some() {
            return;
        }
        let card = self
            .card_of(seat, id)
            .expect("the card that built is in play");
        let draw = match self.design_gives(card) {
            Gives::FreeBuild { draw } => draw,
            _ => self.starter_draw(card),
        };
        self.draw(seat, draw);
        if matches!(card, Card::ConstructTwo | Card::ConstructThree) {
            self.pending_build = Some((seat, id.to_string()));
        }
    }

    /// Every second build open to the seat (`second_build`): each Construct order on
    /// each hex where it is legal, at its full price.
    pub fn second_builds(&self, seat: Seat) -> Vec<Choice> {
        let Some((_, card)) = self
            .pending_build
            .as_ref()
            .filter(|_| self.between_builds(seat))
        else {
            return vec![];
        };
        let held = self.players[seat].resources;
        let mut builds = vec![];
        for order in self
            .rules
            .orders
            .iter()
            .filter(|o| o.card == Card::Construct)
        {
            for &hex in self.sites.keys() {
                if !held.covers(&self.cost_at(order, hex)) {
                    continue;
                }
                let play = Play {
                    order: order.kind,
                    card: card.clone(),
                    hex,
                    group: None,
                    pick: None,
                };
                if (order.condition)(self, seat, &play) {
                    builds.push(Choice::SecondBuild {
                        order: order.kind,
                        hex,
                    });
                }
            }
        }
        builds
    }

    /// Construct II's or III's second build: pays the order's full price, and builds
    /// as the order does.
    pub fn second_build(&mut self, seat: Seat, order: OrderKind, hex: Hex) {
        let (_, card) = self.pending_build.clone().expect("a second build is open");
        let order = self.rules.order(order).clone();
        let price = self.cost_at(&order, hex);
        self.spend(seat, &price);
        let play = Play {
            order: order.kind,
            card,
            hex,
            group: None,
            pick: None,
        };
        (order.effect)(self, seat, &play);
    }

    /// `colonyTerms`: whether a Colonize order with this card keeps the Settler.
    pub fn keeps_settler(&self, card: Card) -> bool {
        matches!(
            self.design_gives(card),
            Gives::Colonize {
                keeps_settler: true,
                ..
            }
        )
    }

    /// `colonyTerms`: the permanent Prestige a Colonize order with this card scores.
    pub fn colony_gain(&self, card: Card) -> u32 {
        match self.design_gives(card) {
            Gives::Colonize { prestige, .. } => prestige,
            _ => 0,
        }
    }

    /// Every choice of at most `most` of `ids`, each in the order `ids` lists them,
    /// none first (Echoes of the First Dawn's choices in `relicOperations`).
    pub fn choices_of(ids: &[String], most: u32) -> Vec<Vec<String>> {
        let mut chosen = vec![vec![]];
        let mut fringe: Vec<(usize, Vec<String>)> = vec![(0, vec![])];
        for _ in 0..most {
            let mut next = vec![];
            for (start, picked) in fringe {
                for (i, id) in ids.iter().enumerate().skip(start) {
                    let mut more = picked.clone();
                    more.push(id.clone());
                    chosen.push(more.clone());
                    next.push((i + 1, more));
                }
            }
            fringe = next;
        }
        chosen
    }

    /// The scored Prestige a card prints (`awardCardPrestige`).
    pub fn award_prestige(&mut self, seat: Seat, prestige: u32) {
        self.players[seat].card_prestige += prestige;
    }

    /// Raises each of the seat's limits by `points`, none above the most a limit may
    /// reach (`addStorageCapacity`).
    pub fn raise_each_limit(&mut self, seat: Seat, points: u32) {
        self.raise_limits(seat, Resources::each(points));
    }

    /// Moves a card from in play back to the seat's hand.
    pub fn return_to_hand(&mut self, seat: Seat, id: &str) {
        let player = &mut self.players[seat];
        if let Some(i) = player.in_play.iter().position(|h| h.id == id) {
            let card = player.in_play.remove(i);
            player.hand.push(card);
        }
    }

    /// Moves a card from in play to the trash.
    pub fn trash_from_play(&mut self, seat: Seat, id: &str) {
        let player = &mut self.players[seat];
        if let Some(i) = player.in_play.iter().position(|h| h.id == id) {
            let card = player.in_play.remove(i);
            player.trash.push(card);
        }
    }

    /// `relicCoordInCluster`: the hex of a world or moon where its relic lies, if it
    /// is not excavated yet.
    pub fn relic_site(&self, cluster: usize) -> Option<Hex> {
        self.sites
            .iter()
            .find(|(_, s)| s.cluster == cluster && s.relic)
            .map(|(&hex, _)| hex)
    }

    /// `remainingRelicSites`: each world or moon whose relic is not excavated yet,
    /// with its relic's hex, in the order the worlds and moons are numbered.
    pub fn remaining_relics(&self) -> Vec<(usize, Hex)> {
        (0..self.clusters.len())
            .filter_map(|cluster| self.relic_site(cluster).map(|hex| (cluster, hex)))
            .collect()
    }

    /// `relicKnown`: whether the seat has located this world's or moon's relic.
    pub fn located(&self, cluster: usize, seat: Seat) -> bool {
        self.clusters[cluster].located_by.contains(&seat)
    }

    /// `nearestProbeRelic`: the remaining relic the seat has not located that lies
    /// nearest `from`, by ordinary hex distance. The fixed site order that breaks a
    /// tie is the worlds' and moons' numbering: the earliest first.
    pub fn nearest_unlocated_relic(&self, seat: Seat, from: Hex) -> Option<usize> {
        self.remaining_relics()
            .into_iter()
            .filter(|&(cluster, _)| !self.located(cluster, seat))
            .min_by_key(|&(cluster, hex)| (from.distance(hex), cluster))
            .map(|(cluster, _)| cluster)
    }

    /// The seat privately locates a world's or moon's relic.
    pub fn locate(&mut self, seat: Seat, cluster: usize) {
        let located = &mut self.clusters[cluster].located_by;
        if !located.contains(&seat) {
            located.push(seat);
        }
    }

    /// `excavate`: one of the seat's Explorers on the relic's hex is used up, the
    /// relic card enters its discard and its slot in the row refills from the relic
    /// deck, and the relic leaves the map. The map's last relic clears the row and the
    /// deck (`fillRelicRow`).
    pub fn excavate(&mut self, seat: Seat, hex: Hex, relic: &str) {
        self.use_up(hex, seat, Unit::Explorer);
        let row = &mut self.relics.row;
        let slot = row
            .iter()
            .position(|h| h.id == relic)
            .expect("an excavated relic is in the row");
        let card = match self.relics.deck.pop() {
            Some(refill) => std::mem::replace(&mut row[slot], refill),
            None => row.remove(slot),
        };
        self.players[seat].discard.push(card);
        self.players[seat].relics_excavated += 1;
        self.sites
            .get_mut(&hex)
            .expect("a relic lies on a site")
            .relic = false;
        if self.remaining_relics().is_empty() {
            self.relics = Relics::default();
        }
    }

    /// Prestige from excavated relics (part of `prestigeBreakdown`).
    pub fn relic_prestige(&self, seat: Seat) -> u32 {
        self.players[seat].relics_excavated * self.n().excavation_prestige
    }

    /// One face-up or deck copy of each market design (`relicOperations` for Keepers'
    /// Archive and Oracle of the Unmade): of several copies, the one whose id sorts
    /// first, so neither the choice nor its id shows a deck's order.
    pub fn one_of_each<'a>(cards: impl Iterator<Item = &'a HeldCard>) -> Vec<&'a HeldCard> {
        let mut first: BTreeMap<crate::DesignKind, &HeldCard> = BTreeMap::new();
        for card in cards {
            let Some(design) = Self::design_of(card) else {
                continue;
            };
            let kept = first.entry(design).or_insert(card);
            if card.id < kept.id {
                *kept = card;
            }
        }
        first.into_values().collect()
    }

    /// `acquireRelicPurchase`: the seat buys a market card for its price less
    /// `discount`. One face up leaves the market, which refills its row from that
    /// row's deck, the new card at the row's end (`fillMarket`); one from a deck
    /// leaves its deck. A military card joins the military deck; any other card
    /// enters the discard, or the hand if `to_hand`; and a Wonder gives its Prestige.
    pub fn acquire(&mut self, seat: Seat, id: &str, discount: Resources, to_hand: bool) {
        let take = |piles: &mut BTreeMap<Row, Vec<HeldCard>>| {
            piles.values_mut().find_map(|pile| {
                let i = pile.iter().position(|h| h.id == id)?;
                Some(pile.remove(i))
            })
        };
        let card = match take(&mut self.market.rows) {
            Some(card) => {
                self.fill_market();
                card
            }
            None => take(&mut self.market.decks).expect("an acquired card is in the market"),
        };
        let design = Self::design_of(&card).expect("the market holds designs");
        let design = self.rules.design(design).clone();
        let mut price = design.cost;
        for r in Resource::ALL {
            *price.get_mut(r) -= discount.get(r);
        }
        let player = &mut self.players[seat];
        pay(&mut player.resources, &price);
        player.card_prestige += design.prestige;
        match design.tactic {
            Some(tactic) => player.military.push(tactic),
            None if to_hand => player.hand.push(card),
            None => player.discard.push(card),
        }
    }

    /// `storageAllocations` for Keepers' Archive: every way to take `points` off a
    /// price, none below zero; with a price below `points`, every way to take all of
    /// it.
    pub fn discounts(price: &Cost, points: u32) -> Vec<Resources> {
        let points = points.min(price.total());
        let mut discounts = vec![];
        for matter in 0..=points.min(price.matter) {
            for energy in 0..=(points - matter).min(price.energy) {
                for life in 0..=(points - matter - energy).min(price.life) {
                    let data = points - matter - energy - life;
                    if data <= price.data {
                        discounts.push(Resources {
                            matter,
                            energy,
                            life,
                            data,
                        });
                    }
                }
            }
        }
        discounts
    }

    /// The lowest a Prismatic Reservoir may leave one of the seat's limits: the
    /// starting limit, or what it holds if more.
    pub fn reservoir_floor(&self, seat: Seat, resource: Resource) -> u32 {
        self.n()
            .starting_limit
            .max(self.players[seat].resources.get(resource))
    }

    /// `relicDraftActions`: the moves a Reservoir draft may still make, each some
    /// capacity from one limit to another, keeping each within its floor and the most
    /// a limit may reach.
    pub fn shifts(&self, seat: Seat) -> Vec<Choice> {
        let Some(draft) = self.draft.as_ref().filter(|d| d.seat == seat) else {
            return vec![];
        };
        let max = self.n().max_limit;
        let mut shifts = vec![];
        for give in Resource::ALL {
            let spare = draft
                .limits
                .get(give)
                .saturating_sub(self.reservoir_floor(seat, give));
            for get in Resource::ALL.into_iter().filter(|&get| get != give) {
                let room = max.saturating_sub(draft.limits.get(get));
                for amount in 1..=spare.min(room) {
                    shifts.push(Choice::Shift { give, get, amount });
                }
            }
        }
        shifts
    }

    /// `executeMove` for a relic: the seat's units, or another faction's, leave one
    /// hex for another, survey what they reach, and attack if it is hostile.
    pub fn summon(&mut self, owner: Seat, from: Hex, to: Hex, units: Units) {
        self.relocate(owner, Group { from, units }, to);
        self.survey(to, owner);
        self.attack_if_hostile(to, owner, from);
    }
}

/// Battle relics: played from a side's regular hand in a battle's opening window,
/// before a volley, or after the battle (`battleRelicActions`, `useBattleRelic`).
impl Game {
    /// The ids of the seat's cards of this relic in hand.
    fn relics_held(&self, seat: Seat, relic: Relic) -> Vec<String> {
        self.players[seat]
            .hand
            .iter()
            .filter(|h| h.card == Card::Relic(relic))
            .map(|h| h.id.clone())
            .collect()
    }

    /// The side the seat fights on in the battle.
    fn side_of(&self, seat: Seat) -> Role {
        self.battle().role_of(seat).expect("the seat fights")
    }

    /// The relics a side may play in the opening window, while it is open, whoever's
    /// decision the battle waits for: Crown of the Usurper, with an enemy Fleet still
    /// fighting and room for one more Fleet on the hex and on the map; Eclipse
    /// Regalia; and for the defender, Horizon Sail, for each group of its units within
    /// reach that the hex has room for.
    pub fn opening_relics(&self, role: Role) -> Vec<Choice> {
        let battle = self.battle();
        let side = battle.side(role);
        if battle.stage != Stage::Opening || side.relics_done {
            return vec![];
        }
        let (n, seat, hex) = (self.n(), side.seat, battle.hex);
        let enemy = battle.side(role.other());
        let mut choices = vec![];
        let enemy_fleet = enemy
            .pieces
            .iter()
            .any(|p| p.kind == PieceKind::Fleet && p.alive());
        let room = self.units(hex, seat).fleet < n.fleets_per_hex;
        if enemy_fleet && room {
            for card in self.relics_held(seat, Relic::CrownOfTheUsurper) {
                choices.push(Choice::Crown { card });
            }
        }
        for card in self.relics_held(seat, Relic::EclipseRegalia) {
            choices.push(Choice::Eclipse { card });
        }
        if role == Role::Defender {
            for card in self.relics_held(seat, Relic::HorizonSail) {
                for (&(from, owner), units) in &self.units {
                    if owner != seat || from == hex || from.distance(hex) > n.horizon_reach {
                        continue;
                    }
                    for units in units.groups() {
                        if self.units(hex, seat).fleet + units.fleet <= n.fleets_per_hex {
                            choices.push(Choice::Reinforce {
                                card: card.clone(),
                                from,
                                units,
                            });
                        }
                    }
                }
            }
        }
        choices
    }

    /// The relics a side may play before it commits a volley's tactic: War-Song of
    /// the Hollow Stars, for each tactic it has used and not recovered; and The
    /// Silent Hour, once a volley.
    pub fn volley_relics(&self, role: Role) -> Vec<Choice> {
        let battle = self.battle();
        let side = battle.side(role);
        if battle.stage != Stage::Volleys || side.committed.is_some() {
            return vec![];
        }
        let mut used = side.used.clone();
        used.sort();
        used.dedup();
        let mut choices = vec![];
        for card in self.relics_held(side.seat, Relic::WarSongOfTheHollowStars) {
            for &tactic in &used {
                choices.push(Choice::WarSong {
                    card: card.clone(),
                    tactic,
                });
            }
        }
        if !side.silent {
            for card in self.relics_held(side.seat, Relic::TheSilentHour) {
                choices.push(Choice::Silence { card });
            }
        }
        choices
    }

    /// The relics a side may play after the battle, while that window is open:
    /// Phoenix Crucible, rebuilding at one of its Shipyards free of enemies any of
    /// the ships it lost in the battle, within its unit limits and the Fleets the
    /// Shipyard's hex has room for.
    pub fn aftermath_relics(&self, role: Role) -> Vec<Choice> {
        let battle = self.battle();
        let side = battle.side(role);
        if battle.stage != Stage::Aftermath || side.aftermath_done {
            return vec![];
        }
        let (n, seat) = (self.n(), side.seat);
        let most = |unit: Unit| {
            let lost = side
                .pieces
                .iter()
                .filter(|p| p.kind == PieceKind::of(unit) && !p.alive())
                .count() as u32;
            unit.limit(n).map_or(lost, |limit| {
                lost.min(limit.saturating_sub(self.count(seat, unit)))
            })
        };
        let [settlers, explorers, fleets] = Unit::ALL.map(most);
        let yards: Vec<Hex> = self
            .sites
            .iter()
            .filter(|&(&hex, site)| {
                site.owner == Some(seat)
                    && site.building == Some(Building::Shipyard)
                    && !self.hostile(hex, seat)
            })
            .map(|(&hex, _)| hex)
            .collect();
        let mut choices = vec![];
        for card in self.relics_held(seat, Relic::PhoenixCrucible) {
            for &to in &yards {
                for fleet in 0..=fleets {
                    for explorer in 0..=explorers {
                        for settler in 0..=settlers {
                            let units = Units {
                                settler,
                                explorer,
                                fleet,
                            };
                            let room = self.units(to, seat).fleet + fleet <= n.fleets_per_hex;
                            if units.total() > 0 && room {
                                choices.push(Choice::Phoenix {
                                    card: card.clone(),
                                    to,
                                    units,
                                });
                            }
                        }
                    }
                }
            }
        }
        choices
    }

    /// Crown of the Usurper: the first enemy Fleet still fighting changes sides, and
    /// each side's units on the hex follow its pieces (`syncCombatPieces`).
    pub fn crown(&mut self, seat: Seat) {
        let role = self.side_of(seat);
        let battle = self.battle_mut();
        let enemy = &mut battle.side_mut(role.other()).pieces;
        let at = enemy
            .iter()
            .position(|p| p.kind == PieceKind::Fleet && p.alive())
            .expect("an enemy Fleet to take");
        let fleet = enemy.remove(at);
        battle.side_mut(role).pieces.push(fleet);
        self.remove_destroyed(role.other());
        self.remove_destroyed(role);
    }

    /// Eclipse Regalia: the seat's side sees the enemy's tactics, and the battle waits
    /// until it takes one.
    pub fn eclipse(&mut self, seat: Seat) {
        let role = self.side_of(seat);
        let battle = self.battle_mut();
        battle.taking = Some(role);
        battle.side_mut(role).seen = true;
    }

    /// `takeBattleCard`: one copy of an enemy tactic is the seat's side's for the
    /// battle.
    pub fn take_tactic(&mut self, seat: Seat, tactic: TacticKind) {
        let role = self.side_of(seat);
        let battle = self.battle_mut();
        battle.taking = None;
        if let Some(copies) = battle.side_mut(role.other()).tactics.get_mut(&tactic) {
            *copies = copies.saturating_sub(1);
        }
        let side = battle.side_mut(role);
        *side.tactics.entry(tactic).or_default() += 1;
        side.taken.push(tactic);
    }

    /// Horizon Sail in defence: the group leaves its hex for the battle hex, where
    /// each of its units defends as a piece. It surveys nothing.
    pub fn reinforce(&mut self, seat: Seat, from: Hex, units: Units) {
        let n = *self.n();
        let (role, hex) = (self.side_of(seat), self.battle().hex);
        self.relocate(seat, Group { from, units }, hex);
        let pieces = &mut self.battle_mut().side_mut(role).pieces;
        for unit in Unit::ALL {
            let kind = PieceKind::of(unit);
            for _ in 0..unit.get(&units) {
                pieces.push(Piece {
                    kind,
                    hull: kind.hull(&n),
                    damage: 0,
                });
            }
        }
        self.remove_destroyed(role);
    }

    /// War-Song of the Hollow Stars: one used tactic returns to the side's hand for
    /// the battle. It stays among the tactics played, so a decisive victory scores
    /// it again if it is replayed.
    pub fn war_song(&mut self, seat: Seat, tactic: TacticKind) {
        let role = self.side_of(seat);
        let side = self.battle_mut().side_mut(role);
        if let Some(at) = side.used.iter().position(|&t| t == tactic) {
            side.used.remove(at);
        }
        *side.tactics.entry(tactic).or_default() += 1;
    }

    /// The Silent Hour: the next volley deals the seat's side no damage.
    pub fn silence(&mut self, seat: Seat) {
        let role = self.side_of(seat);
        self.battle_mut().side_mut(role).silent = true;
    }

    /// Phoenix Crucible: the ships join the seat's units at its Shipyard, which
    /// neither commissions nor surveys, and its after-battle window closes.
    pub fn phoenix(&mut self, seat: Seat, to: Hex, units: Units) {
        let arrived = self.units.entry((to, seat)).or_default();
        for unit in Unit::ALL {
            *unit.of(arrived) += unit.get(&units);
        }
        let role = self.side_of(seat);
        self.battle_mut().side_mut(role).aftermath_done = true;
    }
}

/// Scoring and victory.
impl Game {
    /// `ringsAround`: the board's hexes in each ring a world can have, from the one
    /// just outside the world outward.
    pub fn rings_around(&self, center: Hex) -> Vec<Vec<Hex>> {
        let radius = self.n().board_radius;
        let farthest = self.n().most_rings + 1;
        let reach = farthest as i32;
        let mut rings: BTreeMap<u32, Vec<Hex>> = BTreeMap::new();
        for q in -reach..=reach {
            for r in -reach..=reach {
                let hex = Hex::new(center.q + q, center.r + r);
                let distance = center.distance(hex);
                if hex.on_board(radius) && distance > 1 && distance <= farthest {
                    rings.entry(distance).or_default().push(hex);
                }
            }
        }
        rings.into_values().collect()
    }

    /// `ringFilled`: whether the hex is one Terraform added to this world, so a moon
    /// counts once it is terraformed.
    pub fn ring_filled(&self, world: usize, hex: Hex) -> bool {
        self.site(hex)
            .is_some_and(|site| self.colony_of(site.cluster) == world)
    }

    /// `growingRing`: the spaces of the ring Terraform fills now around a world, the
    /// first that is not full. None once every ring is full, or while another world's
    /// hex is in that ring.
    pub fn growing_ring(&self, world: usize) -> Vec<Hex> {
        let rings = self.rings_around(self.clusters[world].center);
        let open = |ring: &Vec<Hex>| !ring.iter().all(|&hex| self.ring_filled(world, hex));
        let blocks = |hex: &Hex| {
            self.site(*hex)
                .is_some_and(|site| !site.is_moon() && self.colony_of(site.cluster) != world)
        };
        rings
            .into_iter()
            .find(open)
            .filter(|ring| !ring.iter().any(blocks))
            .unwrap_or_default()
    }

    /// `worldsOf`: the worlds whose Colonies the seat holds.
    pub fn worlds_of(&self, seat: Seat) -> Vec<usize> {
        (0..self.clusters.len())
            .filter(|&id| !self.clusters[id].moon && self.colony_owner(id) == Some(seat))
            .collect()
    }

    /// `fullRings`: the full rings around the seat's worlds.
    pub fn full_rings(&self, seat: Seat) -> u32 {
        let mut full = 0;
        for world in self.worlds_of(seat) {
            for ring in self.rings_around(self.clusters[world].center) {
                full += u32::from(ring.iter().all(|&hex| self.ring_filled(world, hex)));
            }
        }
        full
    }

    /// `calculatePrestige`: the seat's Prestige, from its Colonies, the relics it
    /// excavated, its decisive victories and what its cards printed
    /// (`prestigeBreakdown`).
    pub fn prestige(&self, seat: Seat) -> u32 {
        self.colony_prestige(seat)
            + self.relic_prestige(seat)
            + self.combat_prestige(seat)
            + self.players[seat].card_prestige
    }

    /// How many worlds the seat's Colonies hold (`worldsHeld`), one each.
    pub fn colonies(&self, seat: Seat) -> u32 {
        self.worlds_of(seat).len() as u32
    }

    /// What ranks the seat at the end of a round (`finishRound`, `standings` in
    /// `adapter.js`): its Prestige, then its worlds, then its stored resources
    /// (`totalResources`), the higher the better.
    pub fn standing(&self, seat: Seat) -> (u32, u32, u32) {
        let stored = self.players[seat].resources.total();
        (self.prestige(seat), self.colonies(seat), stored)
    }

    /// The seat's place in the standings (`standings` in `adapter.js`): one more
    /// than the factions that stand above it, so factions that tie share a place.
    pub fn rank(&self, seat: Seat) -> usize {
        let standing = self.standing(seat);
        1 + self
            .seats()
            .filter(|&other| self.standing(other) > standing)
            .count()
    }

    /// `finishRound`: of the factions at or past the target, the one that stands
    /// highest, the earliest seat on a tie; none if nobody has reached it.
    pub fn victor(&self) -> Option<Seat> {
        self.seats()
            .filter(|&seat| self.prestige(seat) >= self.target)
            .min_by_key(|&seat| (Reverse(self.standing(seat)), seat))
    }
}

/// Automatic turns: the decision the table takes for a faction whose turn has
/// nothing to decide (`automaticTurnAction` in `adapter.js`).
impl Game {
    /// The seat the table waits for (`activeSeat` in `adapter.js`): in a battle, the
    /// side whose choice it waits for; otherwise the faction whose turn it is. None
    /// once the game has ended.
    pub fn to_act(&self) -> Option<Seat> {
        (!self.game_over()).then(|| self.battle_actor().unwrap_or(self.round.active))
    }

    /// The decision the Automatic turns step takes for `seat`, if the table waits
    /// for it and its turn has nothing to decide (`automaticTurnAction`). On a Buy
    /// turn with no choice, Finish Buy. On an Operations turn, End turn when the
    /// seat has acted, holds no card that gives a non-movement action, has no offer
    /// to answer, and movement is open to it next turn; otherwise, when it can take
    /// nothing but those choices that never hold a turn open, End turn after an
    /// action with movement open next turn, or else Pass, unless bank exchanges
    /// could pay for an order or relic it could play.
    pub fn automatic_action(&self, seat: Seat) -> Option<Action> {
        if self.to_act() != Some(seat)
            || self.battle.is_some()
            || self.draft.is_some()
            || self.action_open()
        {
            return None;
        }
        let command = |command| {
            Some(Action::Command {
                command,
                card: None,
            })
        };
        match self.round.phase {
            Phase::Buy if self.buy_has_choice(seat) => return None,
            Phase::Buy => return command(CommandKind::FinishBuy),
            Phase::Operations if !self.players[seat].passed => {}
            _ => return None,
        }
        let actions = self.legal_actions(seat);
        let end_turn = Action::Command {
            command: CommandKind::EndTurn,
            card: None,
        };
        let moves_next = actions.contains(&end_turn) && self.movement_next_turn(seat);
        let answers = actions
            .iter()
            .any(|a| matches!(a, Action::Choice(Choice::Accept(_) | Choice::Reject(_))));
        let player = &self.players[seat];
        let other_action = player.hand.iter().any(|h| self.acts_without_moving(h.card));
        if moves_next && !other_action && !answers {
            return command(CommandKind::EndTurn);
        }
        let holds_open = |action: &Action| {
            !matches!(
                action,
                Action::Command {
                    command: CommandKind::Pass | CommandKind::EndTurn,
                    ..
                } | Action::Choice(
                    Choice::Offer(_)
                        | Choice::Withdraw(_)
                        | Choice::Discard { .. }
                        | Choice::Bank { .. }
                )
            )
        };
        if actions.iter().any(holds_open) {
            return None;
        }
        if moves_next {
            return command(CommandKind::EndTurn);
        }
        let banks = actions
            .iter()
            .any(|a| matches!(a, Action::Choice(Choice::Bank { .. })));
        if banks && self.bank_funds_operation(seat) {
            return None;
        }
        command(CommandKind::Pass)
    }

    /// Takes the decision the Automatic turns step names for the seat the table
    /// waits for, if it has one.
    pub fn take_automatic_turn(&mut self) {
        if let Some(seat) = self.to_act()
            && let Some(action) = self.automatic_action(seat)
        {
            self.act(seat, &action)
                .expect("an automatic decision is a legal one");
        }
    }

    /// Whether a card in hand gives an Operations action other than movement
    /// (`automaticTurnAction`'s `nonMovementCard`): any card with an order or an
    /// effect, but a Move card, a movement relic, a battle relic or a Wonder.
    pub fn acts_without_moving(&self, card: Card) -> bool {
        match card {
            Card::Colonize
            | Card::Construct
            | Card::ConstructTwo
            | Card::ConstructThree
            | Card::ProbeExcavate
            | Card::CapacityModule => true,
            Card::Move | Card::MoveTwo | Card::MoveThree | Card::Other | Card::Hidden => false,
            Card::Relic(relic) => !relic.in_battle() && !relic.moves(),
            Card::Design(_) => {
                !matches!(self.design_gives(card), Gives::Move { .. } | Gives::Nothing)
            }
        }
    }

    /// Whether a movement action would be open to the seat at the start of an
    /// Operations turn (`legalActions` with `allowFutureMovement`): a Move order, or
    /// Starfarer's Compass, Horizon Sail or Gravity Scepter.
    pub fn movement_next_turn(&self, seat: Seat) -> bool {
        let mut fresh = self.clone();
        fresh.round.actions_taken = 0;
        fresh
            .legal_orders(seat)
            .iter()
            .any(|play| play.order == OrderKind::Move)
            || fresh.legal_choices(seat).iter().any(|choice| {
                matches!(
                    choice,
                    Choice::Compass { .. } | Choice::Horizon { .. } | Choice::Gravity { .. }
                )
            })
    }

    /// `bankFundsOperation` in `adapter.js`: whether bank exchanges could pay for an
    /// order or relic the seat could play were each of its resources at its limit:
    /// a build or commission, a Colony, Worldseed, or a purchase with Keepers' Archive
    /// or Oracle of the Unmade.
    pub fn bank_funds_operation(&self, seat: Seat) -> bool {
        let mut rich = self.clone();
        rich.players[seat].resources = rich.players[seat].limits;
        rich.legal_actions(seat).iter().any(|action| {
            let cost = match action {
                Action::Order(play)
                    if !matches!(
                        play.order,
                        OrderKind::Move
                            | OrderKind::Probe
                            | OrderKind::Excavate
                            | OrderKind::UpgradeBuilding
                            | OrderKind::Terraform
                    ) =>
                {
                    let held = rich.players[seat].hand.iter().find(|h| h.id == play.card);
                    let card = held.expect("an order's card is in hand").card;
                    rich.price(rich.rules.order(play.order), card, play.hex)
                }
                Action::Choice(Choice::Keepers {
                    purchase, discount, ..
                }) => {
                    let mut price = self.price_of(purchase);
                    for r in Resource::ALL {
                        *price.get_mut(r) -= discount.get(r);
                    }
                    price
                }
                Action::Choice(Choice::Oracle { purchase, .. }) => self.price_of(purchase),
                _ => return false,
            };
            self.bank_plan(seat, &cost).is_some()
        })
    }

    /// The printed price of a market card, face up or in a deck.
    fn price_of(&self, id: &str) -> Cost {
        let card = self
            .market
            .rows
            .values()
            .chain(self.market.decks.values())
            .flatten()
            .find(|h| h.id == id)
            .expect("a purchase is in the market");
        let design = Self::design_of(card).expect("the market holds designs");
        self.rules.design(design).cost
    }

    /// `humanBuyHasChoice`: whether the seat's Buy turn offers a choice besides
    /// finishing it: a card, a Capacity Module or a starter to buy, a starter to
    /// upgrade, a card to trash, a conversion or an exchange card to play; or a payment for a
    /// purchase, an upgrade or a trash that bank exchanges could fund.
    pub fn buy_has_choice(&self, seat: Seat) -> bool {
        let offered = self.legal_choices(seat).iter().any(|choice| {
            matches!(
                choice,
                Choice::Buy { .. }
                    | Choice::BuyModule
                    | Choice::BuyStarter(_)
                    | Choice::Upgrade { .. }
                    | Choice::Trash { .. }
                    | Choice::TrashTactic { .. }
                    | Choice::Convert { .. }
                    | Choice::Exchange { .. }
            )
        });
        if offered {
            return true;
        }
        let n = self.n();
        let player = &self.players[seat];
        let of_one = |resource: Resource, amount: u32| {
            let mut cost = Cost::FREE;
            *cost.get_mut(resource) = amount;
            cost
        };
        let mut goals: Vec<Cost> = self
            .market
            .face_up()
            .into_iter()
            .filter_map(Self::design_of)
            .map(|design| self.rules.design(design).cost)
            .collect();
        if self.market.modules > 0 && self.room(seat).total() > 0 {
            goals.push(Cost::each(n.module_price));
        }
        goals.extend(self.starter_prices().map(|(_, price)| price));
        for held in player
            .hand
            .iter()
            .chain(&player.discard)
            .chain(&player.in_play)
        {
            if held.card.upgraded().is_some() {
                let price = match held.card.level() {
                    Some(1) => n.upgrade_price,
                    _ => n.top_upgrade_price,
                };
                goals.extend(Resource::ALL.map(|r| of_one(r, price)));
            }
        }
        if !self.trashable(seat).is_empty() || !self.trashable_tactics(seat).is_empty() {
            goals.extend(Resource::ALL.map(|r| of_one(r, n.trash_price)));
        }
        goals
            .iter()
            .any(|goal| self.bank_plan(seat, goal).is_some())
    }

    /// `bankPlanForCost`: the bank exchanges, each one resource given for one of
    /// another, that would let the seat pay `cost`, found greedily resource by
    /// resource: each time giving the resource with the best rate, then the one it
    /// has most of beyond the cost. None if it cannot, or if the cost is above a
    /// limit.
    pub fn bank_plan(&self, seat: Seat, cost: &Cost) -> Option<Vec<(Resource, Resource)>> {
        let player = &self.players[seat];
        if Resource::ALL
            .iter()
            .any(|&r| cost.get(r) > player.limits.get(r))
        {
            return None;
        }
        let rate = |r| i64::from(self.bank_rate(seat, r));
        let mut held = player.resources;
        let mut plan = vec![];
        for get in Resource::ALL {
            while held.get(get) < cost.get(get) {
                let spare =
                    |r: Resource, held: &Resources| i64::from(held.get(r)) - i64::from(cost.get(r));
                let mut givers: Vec<Resource> = Resource::ALL
                    .into_iter()
                    .filter(|&r| r != get && spare(r, &held) >= rate(r))
                    .collect();
                givers.sort_by(|&a, &b| {
                    rate(a)
                        .cmp(&rate(b))
                        .then(spare(b, &held).cmp(&spare(a, &held)))
                });
                let give = *givers.first()?;
                *held.get_mut(give) -= self.bank_rate(seat, give);
                *held.get_mut(get) += 1;
                plan.push((give, get));
            }
        }
        Some(plan)
    }
}

/// How many trade offers the table remembers (`offerTrade` keeps the latest
/// forty). Older ones are forgotten; at most one per faction is open at a time.
const KEPT_OFFERS: usize = 40;

/// Takes the card with this id from the player's hand.
fn take_card(player: &mut Player, id: &str) -> HeldCard {
    let index = player
        .hand
        .iter()
        .position(|h| h.id == id)
        .expect("a legal action's card is in hand");
    player.hand.remove(index)
}

fn pay(stock: &mut Resources, price: &Cost) {
    for resource in Resource::ALL {
        *stock.get_mut(resource) -= price.get(resource);
    }
}
