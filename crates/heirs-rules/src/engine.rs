//! The state the ported rules read and change, and the vocabulary `rules.rs` is
//! written in. Each helper mirrors a named function of the JavaScript engine
//! (`prototypes/galactic-reach/app.js`, or `adapter.js` where it says so); the
//! comment names it.
use crate::{
    Card, CommandKind, Cost, HeldCard, Hex, Numbers, Order, OrderKind, Resource, Resources,
    Ruleset, Seat, StepKind, Targets,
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

/// A decision on a turn: an order, or a turn command.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Order(Play),
    /// A turn command. One played with a card (Hourglass of Two Suns) names it.
    Command {
        command: CommandKind,
        card: Option<String>,
    },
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
    /// Hexes where a commissioned or moving unit started a battle. Combat is not
    /// ported, so the battle is recorded rather than fought.
    pub battles: Vec<Hex>,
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
            battles: vec![],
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

    /// Arriving on a hostile hex starts a battle (`resolveCombat`). Combat is not
    /// ported, so the battle is only recorded.
    pub fn attack_if_hostile(&mut self, hex: Hex, seat: Seat) {
        if self.hostile(hex, seat) {
            self.battles.push(hex);
        }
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

    /// Whether it is the seat's Operations turn, and it has not passed.
    pub fn taking_turn(&self, seat: Seat) -> bool {
        self.round.phase == Phase::Operations
            && self.round.active == seat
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

    /// Whether it is the seat's Buy turn.
    pub fn buying(&self, seat: Seat) -> bool {
        self.round.phase == Phase::Buy && self.round.active == seat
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
    /// attacks at once; combat is not ported, so the battle is only recorded.
    pub fn commission(&mut self, hex: Hex, seat: Seat, unit: Unit) {
        *unit.of(self.units.entry((hex, seat)).or_default()) += 1;
        self.attack_if_hostile(hex, seat);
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

    /// Every action the seat may take now: its orders, then its commands.
    pub fn legal_actions(&self, seat: Seat) -> Vec<Action> {
        let mut actions: Vec<Action> = self
            .legal_orders(seat)
            .into_iter()
            .map(Action::Order)
            .collect();
        actions.extend(self.legal_commands(seat));
        actions
    }

    /// Takes an order or gives a command. Refuses anything
    /// [`Game::legal_actions`] does not list.
    pub fn act(&mut self, seat: Seat, action: &Action) -> Result<(), String> {
        match action {
            Action::Order(play) => self.play(seat, play),
            Action::Command { command, card } => self.command(seat, *command, card.as_deref()),
        }
    }

    /// Gives an order: the card goes from hand to in play, the cost is paid, then the
    /// order's effect happens. Unless the effect ended the turn, as a Move does, the
    /// order counts as one of the turn's actions (`completeAction`): a turn takes any
    /// number of them, and a bonus turn ends at its limit. Refuses anything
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
            self.count_action();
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
