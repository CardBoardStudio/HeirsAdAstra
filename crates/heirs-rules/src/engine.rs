//! The state the ported rules read and change, and the vocabulary `rules.rs` is
//! written in. Each helper mirrors a named function of the JavaScript engine
//! (`prototypes/galactic-reach/app.js`, or `adapter.js` where it says so); the
//! comment names it.
use crate::{
    Card, CommandKind, Cost, HeldCard, Hex, Numbers, Order, OrderKind, Resource, Resources,
    Ruleset, Seat, StepKind, TacticKind, Targets,
};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};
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
    /// `None` on a moon, which never produces.
    pub resource: Option<Resource>,
    pub owner: Option<Seat>,
    pub colony: bool,
    pub building: Option<Building>,
    /// `Some(true)` once a Colony here was captured; `None` before anyone owned it.
    pub conquest: Option<bool>,
    /// Who founded the Colony here, if anyone still counts as having founded it.
    pub original_founder: Option<Seat>,
}

impl Site {
    pub fn is_moon(&self) -> bool {
        self.resource.is_none()
    }
    /// `hasBuilding`: a Colony or any other building.
    pub fn has_building(&self) -> bool {
        self.colony || self.building.is_some()
    }
}

/// A seven-hex world or a one-hex moon.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cluster {
    pub center: Hex,
    pub moon: bool,
    /// Seats that have surveyed it. A moon is unknown to the others.
    pub surveyed_by: Vec<Seat>,
}

/// One faction's units on one hex.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Units {
    pub settler: u32,
    pub explorer: u32,
    pub fleet: u32,
}

impl Units {
    pub fn total(&self) -> u32 {
        self.settler + self.explorer + self.fleet
    }
    /// Settlers and Fleets: the units that fight, and that produce where they stand
    /// (`combatShipCount`). Explorers are neither.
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
    /// The most of each resource the faction may hold (`resourceLimits`). Raising
    /// them (Capacity Modules, relics and market cards) is not ported, so whoever
    /// deals the table sets any above the starting limit.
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
    /// The military cards it owns, each one more tactic in every battle (`military`).
    /// Buying them is not ported, so whoever deals the table sets them.
    pub military: Vec<TacticKind>,
    /// Decisive victories it has won (`combatVictories`).
    pub combat_victories: u32,
    /// Permanent Prestige printed on its cards (`cardPrestige`). Of the cards that
    /// give it, only Victory Doctrine is ported; the table sets the rest.
    pub card_prestige: u32,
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
/// its group, and its hex is where the group ends.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Play {
    pub order: OrderKind,
    pub card: String,
    pub hex: Hex,
    pub group: Option<Group>,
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

/// What a side chooses in a battle: an option of one of its decisions.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Choice {
    /// Keep its Explorers in the battle (`combat_stay`).
    Stay,
    /// Move this many of its Explorers out to a neighbouring hex (`combat_escape`).
    Escape { to: Hex, explorers: u32 },
    /// Commit this tactic for the volley (`combat_tactic`).
    Commit(TacticKind),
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
    /// The hits it deals each volley (`SHIP_STATS[type].power`).
    pub fn attack(self, n: &Numbers) -> u32 {
        match self {
            PieceKind::Fleet => n.fleet_attack,
            PieceKind::Settler => n.settler_attack,
            PieceKind::Explorer => n.explorer_attack,
            PieceKind::Shipyard => n.shipyard_attack,
        }
    }
    /// The hits it takes to destroy (`hull`, or `defendingHull` for a defender).
    pub fn hull(self, n: &Numbers, role: Role) -> u32 {
        match (self, role) {
            (PieceKind::Settler, Role::Defender) => n.settler_defending_hull,
            (PieceKind::Settler, Role::Attacker) => n.settler_hull,
            (PieceKind::Fleet, _) => n.fleet_hull,
            (PieceKind::Explorer, _) => n.explorer_hull,
            (PieceKind::Shipyard, _) => n.shipyard_hull,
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
    /// Both sides, the attacker first: the order in which they decide.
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
    /// The copies of each tactic it may still commit this battle (`hands`).
    pub tactics: BTreeMap<TacticKind, u32>,
    /// The tactics it has revealed, in order (`played`).
    pub played: Vec<TacticKind>,
    /// This volley's tactic, once committed (`commitments`).
    pub committed: Option<Commitment>,
    /// Whether it has stayed or escaped (`escapeDone`).
    pub escape_done: bool,
    /// Explorers it moved out of the battle (`escapedUnits`).
    pub escaped: u32,
}

impl Side {
    pub fn new(seat: Seat) -> Self {
        Self {
            seat,
            pieces: vec![],
            tactics: BTreeMap::new(),
            played: vec![],
            committed: None,
            escape_done: false,
            escaped: 0,
        }
    }
    /// Whether any of its pieces is still in the battle.
    pub fn alive(&self) -> bool {
        self.pieces.iter().any(Piece::alive)
    }
}

/// Where a battle stands (`stage`). Battle relics' opening and aftermath windows are
/// not ported: a battle passes through them at once.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    /// The attacker, then the defender, may escape with Explorers.
    Escapes,
    /// Each side commits a tactic for the next volley.
    Volleys,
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
    /// commissioned unit or a group that stayed.
    pub origin: Hex,
    pub stage: Stage,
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
    pub players: Vec<Player>,
    pub sites: BTreeMap<Hex, Site>,
    pub clusters: Vec<Cluster>,
    /// Units by hex and owner. A group with no units is removed.
    pub units: BTreeMap<(Hex, Seat), Units>,
    /// The corner portal (`state.portalLinks`): each entrance hex and its paired
    /// exit, listed both ways. Setup is not ported, so whoever deals the table sets
    /// them.
    pub portals: BTreeMap<Hex, Hex>,
    /// Where the round stands, and whose turn it is.
    pub round: Round,
    /// The battle being fought, if any. Play stops until it is over.
    pub battle: Option<Battle>,
    /// The report of the last battle fought.
    pub last_battle: Option<Report>,
    /// The state of this crate's own shuffle. The JavaScript engine shuffles from
    /// the table's hidden random stream instead, so a reshuffled deck's order is
    /// this crate's own.
    pub seed: u64,
    next_card: u64,
    /// Turns begun so far, Operations and Buy: how an order or command tells that it
    /// ended its turn.
    turns_begun: u64,
}

impl Game {
    /// An empty table of `players` seats, playing by `rules`. It is the first round's
    /// Operations, and seat 0 is the first player, on its turn. Each faction's
    /// limits are the starting limit (`createPlayer`). Setup is not ported, so
    /// whoever deals the table sets the rest.
    pub fn new(rules: Ruleset, players: usize) -> Self {
        let player = Player {
            limits: Resources::each(rules.numbers.starting_limit),
            ..Player::default()
        };
        Self {
            rules,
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
            seed: 0x9E37_79B9_7F4A_7C15,
            next_card: 0,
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

    /// `isColonySite`: the center hex of a world (never a moon).
    pub fn is_world_center(&self, hex: Hex) -> bool {
        self.site(hex)
            .is_some_and(|s| !s.is_moon() && self.clusters[s.cluster].center == hex)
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

    /// `clusterHasColony`: whether the seat holds a Colony on this cluster.
    pub fn holds_colony_on(&self, cluster: usize, seat: Seat) -> bool {
        self.sites
            .values()
            .any(|s| s.cluster == cluster && s.owner == Some(seat) && s.colony)
    }

    /// `canBuildStructureAt` for a world hex, without the Harvester replacement: an
    /// empty hex the seat owns, or an empty, unowned hex next to one it owns on a
    /// world whose Colony it holds (`canClaimStructureHex`).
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
        site.owner.is_none()
            && self.holds_colony_on(site.cluster, seat)
            && hex.neighbours().iter().any(|n| {
                self.site(*n)
                    .is_some_and(|s| s.cluster == site.cluster && s.owner == Some(seat))
            })
    }

    /// `canBuildStructureAt`'s replacement branch: another faction's Harvester, with
    /// no Colony, on a world whose Colony the seat holds.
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
        self.battle = Some(Battle {
            hex,
            origin,
            stage: Stage::Escapes,
            volleys: 0,
            attacker: Side::new(seat),
            defender: Side::new(defender),
            decisive: None,
            then: None,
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

    /// `combatPieces` and `tacticHand`: a side's pieces and tactics. Every unit its
    /// faction has on the hex is a piece, with its defending hull for the defender;
    /// a Shipyard there fights only for its owner, as the defender. Each tactic's
    /// copies, and one more for each military card the faction owns.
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
                    hull: kind.hull(&n, role),
                    damage: 0,
                });
            }
        }
        if role == Role::Defender && self.owns_shipyard(hex, seat) {
            let kind = PieceKind::Shipyard;
            pieces.push(Piece {
                kind,
                hull: kind.hull(&n, role),
                damage: 0,
            });
        }
        let mut tactics = BTreeMap::new();
        for tactic in self.rules.tactics.iter().filter(|t| t.copies > 0) {
            tactics.insert(tactic.kind, tactic.copies);
        }
        for &card in &self.players[seat].military {
            *tactics.entry(card).or_default() += 1;
        }
        let side = self.battle_mut().side_mut(role);
        side.pieces = pieces;
        side.tactics = tactics;
    }

    /// `combatActor`: the seat whose decision the battle waits for. In the escapes,
    /// the attacker and then the defender, until each has stayed or escaped; in the
    /// volleys, the attacker and then the defender, until each has committed.
    pub fn battle_actor(&self) -> Option<Seat> {
        let battle = self.battle.as_ref()?;
        Role::BOTH
            .into_iter()
            .map(|role| battle.side(role))
            .find(|side| match battle.stage {
                Stage::Escapes => !side.escape_done,
                Stage::Volleys => side.committed.is_none(),
            })
            .map(|side| side.seat)
    }

    /// The side the seat decides for, if the battle is at `stage` and waiting for it.
    pub fn deciding(&self, seat: Seat, stage: Stage) -> Option<Role> {
        let battle = self.battle.as_ref()?;
        (battle.stage == stage && self.battle_actor() == Some(seat))
            .then(|| battle.role_of(seat))
            .flatten()
    }

    /// Whether either side has no piece left.
    pub fn side_gone(&self) -> bool {
        let battle = self.battle();
        !battle.attacker.alive() || !battle.defender.alive()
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
        tactic
    }

    /// `combatPower`: the attack of all a side's surviving pieces.
    pub fn attack(&self, role: Role) -> u32 {
        let n = self.n();
        self.battle()
            .side(role)
            .pieces
            .iter()
            .filter(|p| p.alive())
            .map(|p| p.kind.attack(n))
            .sum()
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

    /// Begins the seat's Buy turn (`startBuyPhase`). The Operations turn it passed
    /// on keeps its count of actions.
    pub fn start_buy(&mut self, seat: Seat) {
        self.round.phase = Phase::Buy;
        self.round.active = seat;
        self.turns_begun += 1;
    }

    /// Whether it is the seat's Operations turn, it has not passed, and no battle
    /// stops play.
    pub fn taking_turn(&self, seat: Seat) -> bool {
        self.round.phase == Phase::Operations
            && self.round.active == seat
            && self.battle.is_none()
            && self.players.get(seat).is_some_and(|p| !p.passed)
    }

    /// Whether the seat may take an action now: it is its Operations turn, below the
    /// turn's limit (`operationAllowed`).
    pub fn may_act(&self, seat: Seat) -> bool {
        self.taking_turn(seat)
            && self
                .round
                .limit
                .is_none_or(|limit| self.round.actions_taken < limit)
    }

    /// Whether it is the seat's Buy turn, and no battle stops play.
    pub fn buying(&self, seat: Seat) -> bool {
        self.round.phase == Phase::Buy && self.round.active == seat && self.battle.is_none()
    }

    /// `completeAction`: one more action on the current Operations turn. A
    /// movement action ends the turn, and so does reaching the turn's limit. The
    /// ported orders and commands count their own; this is for actions this crate
    /// does not port.
    pub fn complete_action(&mut self, movement: bool) {
        if movement {
            self.end_turn();
        } else {
            self.count_action();
        }
    }

    /// One more action on the current Operations turn; a bonus turn ends at its
    /// limit.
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

    /// Whether the game has ended. Scoring and victory are not ported, so no game
    /// ends.
    pub fn game_over(&self) -> bool {
        false
    }

    /// The seat's hand and cards in play go to its discard (`cleanupRound`).
    pub fn discard_hand_and_play(&mut self, seat: Seat) {
        let player = &mut self.players[seat];
        player.discard.append(&mut player.hand);
        player.discard.append(&mut player.in_play);
    }

    /// `drawCards`: the seat draws up to `count` cards from the top of its deck. An
    /// empty deck is first refilled by shuffling the discard pile into it; with
    /// both empty, the draw stops.
    pub fn draw(&mut self, seat: Seat, count: u32) {
        for _ in 0..count {
            if self.players[seat].deck.is_empty() && !self.players[seat].discard.is_empty() {
                let mut cards = std::mem::take(&mut self.players[seat].discard);
                self.shuffle(&mut cards);
                self.players[seat].deck = cards;
            }
            let player = &mut self.players[seat];
            let Some(card) = player.deck.pop() else {
                break;
            };
            player.hand.push(card);
        }
    }

    /// Shuffles `cards` with this crate's own generator (xorshift64*).
    fn shuffle(&mut self, cards: &mut [HeldCard]) {
        for i in (1..cards.len()).rev() {
            self.seed ^= self.seed >> 12;
            self.seed ^= self.seed << 25;
            self.seed ^= self.seed >> 27;
            let roll = self.seed.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33;
            cards.swap(i, (roll % (i as u64 + 1)) as usize);
        }
    }

    /// Prestige from held Colonies (part of `prestigeBreakdown`).
    pub fn colony_prestige(&self, seat: Seat) -> u32 {
        let colonies = self
            .sites
            .values()
            .filter(|s| s.owner == Some(seat) && s.colony)
            .count() as u32;
        colonies * self.n().colony_prestige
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

    /// `colonizePlanet`, capturing: only the center changes owner.
    pub fn capture_colony(&mut self, hex: Hex, seat: Seat) {
        let site = self
            .sites
            .get_mut(&hex)
            .expect("a legal order names a site");
        site.owner = Some(seat);
        site.colony = true;
        site.building = None;
        site.conquest = Some(true);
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
    }

    /// `buildShip`: the unit joins the seat's group on the hex. On a hostile hex it
    /// attacks at once, with the seat's other units there.
    pub fn commission(&mut self, hex: Hex, seat: Seat, unit: Unit) {
        *unit.of(self.units.entry((hex, seat)).or_default()) += 1;
        self.attack_if_hostile(hex, seat, hex);
    }

    /// `gainCard`: a new card into the seat's discard.
    pub fn gain(&mut self, seat: Seat, card: Card) {
        self.next_card += 1;
        let id = format!("{}-rust-{}", card.name().to_lowercase(), self.next_card);
        self.players[seat].discard.push(HeldCard { id, card });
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
            if !player.resources.covers(&order.cost) {
                continue;
            }
            for held in player.hand.iter().filter(|h| h.card.plays(order.card)) {
                for play in self.targets(seat, order, held) {
                    if (order.condition)(self, seat, &play) {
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
        };
        match order.targets {
            Targets::Sites => self.sites.keys().map(|&hex| play(hex, None)).collect(),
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

    /// Gives an order: the card goes from hand to in play, the cost is paid, then the
    /// order's effect happens. Unless the effect ended the turn, as a Move does, the
    /// order counts as one of the turn's actions (`completeAction`): a turn takes any
    /// number of them, and a bonus turn ends at its limit. An order that started a
    /// battle completes once the battle is over. Refuses anything
    /// [`Game::legal_orders`] does not list.
    pub fn play(&mut self, seat: Seat, play: &Play) -> Result<(), String> {
        if !self.legal_orders(seat).contains(play) {
            return Err(format!("Illegal order: {play:?}"));
        }
        let order = self.rules.order(play.order).clone();
        let player = &mut self.players[seat];
        let card = take_card(player, &play.card);
        player.in_play.push(card);
        pay(&mut player.resources, &order.cost);
        let turn = self.turns_begun;
        (order.effect)(self, seat, play);
        if self.turns_begun == turn {
            self.complete(Then::CountAction);
        }
        Ok(())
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
