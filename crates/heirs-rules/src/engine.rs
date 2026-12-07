//! The state the ported orders read and change, and the vocabulary `rules.rs` is
//! written in. Each helper mirrors a named function of the JavaScript engine
//! (`prototypes/galactic-reach/app.js`, or `adapter.js` where it says so); the
//! comment names it.
use crate::{
    Card, Cost, HeldCard, Hex, Numbers, Order, OrderKind, Resource, Resources, Ruleset, Seat,
    Targets,
};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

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
    pub hand: Vec<HeldCard>,
    pub in_play: Vec<HeldCard>,
    pub discard: Vec<HeldCard>,
    pub trash: Vec<HeldCard>,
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

/// The table, as far as the ported orders see it.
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
    /// The seat whose Operations turn may give an order now, if any. A Move ends the
    /// turn, but turn order is not ported, so it passes to no one.
    pub turn: Option<Seat>,
    /// Actions taken so far in the current Operations turn.
    pub actions_taken: u32,
    /// Hexes where a commissioned or moving unit started a battle. Combat is not
    /// ported, so the battle is recorded rather than fought.
    pub battles: Vec<Hex>,
    next_card: u64,
}

impl Game {
    /// An empty table of `players` seats, playing by `rules`.
    pub fn new(rules: Ruleset, players: usize) -> Self {
        Self {
            rules,
            players: vec![Player::default(); players],
            sites: BTreeMap::new(),
            clusters: vec![],
            units: BTreeMap::new(),
            portals: BTreeMap::new(),
            turn: None,
            actions_taken: 0,
            battles: vec![],
            next_card: 0,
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
        self.actions_taken == 0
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

    /// Ends the current Operations turn (`nextOperationsPlayer`). Turn order is not
    /// ported, so no seat takes the next turn.
    pub fn end_turn(&mut self) {
        self.turn = None;
        self.actions_taken = 0;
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
        if self.turn != Some(seat) {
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

    /// Gives an order: the card goes from hand to in play, the cost is paid, then the
    /// order's effect happens. The order counts as one of the turn's actions
    /// (`completeAction`); a turn takes any number of them unless a Move ends it.
    /// Refuses anything [`Game::legal_orders`] does not list.
    pub fn play(&mut self, seat: Seat, play: &Play) -> Result<(), String> {
        if !self.legal_orders(seat).contains(play) {
            return Err(format!("Illegal order: {play:?}"));
        }
        let order = self.rules.order(play.order).clone();
        let player = &mut self.players[seat];
        let index = player
            .hand
            .iter()
            .position(|h| h.id == play.card)
            .expect("a legal order's card is in hand");
        let card = player.hand.remove(index);
        player.in_play.push(card);
        pay(&mut player.resources, &order.cost);
        (order.effect)(self, seat, play);
        if self.turn == Some(seat) {
            self.actions_taken += 1;
        }
        Ok(())
    }
}

fn pay(stock: &mut Resources, price: &Cost) {
    for resource in Resource::ALL {
        *stock.get_mut(resource) -= price.get(resource);
    }
}
