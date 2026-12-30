//! The printed rulebook's statements, checked against the engine, and `rules.rs`
//! checked against the canonical rulebook (`prototypes/galactic-reach/rulebook.html`).
use heirs_rules::{
    Action, Building, Card, Choice, Cluster, CommandKind, Cost, DecisionKind, DesignKind, Game,
    Gives, Group, HeldCard, Hex, OrderKind, Outcome, Phase, PieceKind, Play, Relic, Resource,
    Resources, Role, Row, Rule, Ruleset, Site, Stage, Status, StepKind, TacticKind, Terms, Unit,
    Units, Xorshift, fill,
};
use std::collections::{BTreeMap, BTreeSet};

const RICH: Resources = Resources::FREE.matter(20).energy(20).life(20).data(20);
const CENTER: Hex = Hex::new(0, 0);
const MOON: Hex = Hex::new(5, 0);
const FAR: Hex = Hex::new(-5, 0);

/// The printed text of one rule, placeholders filled.
fn printed(kind: OrderKind) -> String {
    let rules = Ruleset::standard();
    fill(rules.order(kind), &rules)
        .unwrap()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn says(kind: OrderKind, statement: &str) {
    let text = printed(kind);
    assert!(
        text.contains(statement),
        "{kind:?} does not say {statement:?}:\n{text}"
    );
}

/// Two seats. A seven-hex world around (0,0), a one-hex moon at (5,0) and a
/// second world center at (-5,0), all unowned. Seat 0 holds every resource and a
/// Colonize and a Construct card, and it is seat 0's turn.
fn table() -> Game {
    let mut game = Game::new(Ruleset::standard(), 2);
    game.clusters = vec![
        Cluster {
            center: CENTER,
            moon: false,
            home: false,
            joined: None,
            surveyed_by: vec![0, 1],
            located_by: vec![],
        },
        Cluster {
            center: MOON,
            moon: true,
            home: false,
            joined: None,
            surveyed_by: vec![0],
            located_by: vec![],
        },
        Cluster {
            center: FAR,
            moon: false,
            home: false,
            joined: None,
            surveyed_by: vec![0, 1],
            located_by: vec![],
        },
    ];
    let empty = |cluster, resource| Site {
        cluster,
        resource,
        owner: None,
        colony: false,
        building: None,
        conquest: None,
        original_founder: None,
        relic: false,
        improved: false,
        trade: None,
    };
    game.sites.insert(CENTER, empty(0, Some(Resource::Life)));
    for hex in CENTER.neighbours() {
        game.sites.insert(hex, empty(0, Some(Resource::Matter)));
    }
    game.sites.insert(MOON, empty(1, None));
    game.sites.insert(FAR, empty(2, Some(Resource::Data)));
    game.players[0].resources = RICH;
    hold(&mut game, 0, Card::Colonize, "colonize-1");
    hold(&mut game, 0, Card::Construct, "construct-1");
    game.round.active = 0;
    game
}

fn hold(game: &mut Game, seat: usize, card: Card, id: &str) {
    game.players[seat].hand.push(HeldCard {
        id: id.into(),
        card,
    });
}

fn place(game: &mut Game, hex: Hex, seat: usize, units: Units) {
    game.units.insert((hex, seat), units);
}

fn own(game: &mut Game, hex: Hex, seat: usize, colony: bool, building: Option<Building>) {
    let site = game.sites.get_mut(&hex).unwrap();
    site.owner = Some(seat);
    site.colony = colony;
    site.building = building;
    site.conquest = Some(false);
}

const SETTLER: Units = Units {
    settler: 1,
    explorer: 0,
    fleet: 0,
};
const ESCORTED: Units = Units {
    settler: 1,
    explorer: 0,
    fleet: 1,
};
const FLEET: Units = Units {
    settler: 0,
    explorer: 0,
    fleet: 1,
};

fn legal(game: &Game, kind: OrderKind, hex: Hex) -> Option<Play> {
    game.legal_orders(0)
        .into_iter()
        .find(|p| p.order == kind && p.hex == hex)
}

fn can(game: &Game, kind: OrderKind, hex: Hex) -> bool {
    legal(game, kind, hex).is_some()
}

fn play(game: &mut Game, kind: OrderKind, hex: Hex) {
    let play = legal(game, kind, hex).unwrap_or_else(|| panic!("{kind:?} at {hex} is legal"));
    game.play(0, &play).unwrap();
}

fn cost(kind: OrderKind) -> Cost {
    Ruleset::standard().order(kind).cost
}

fn paid(game: &Game) -> Resources {
    let have = game.players[0].resources;
    let mut spent = Resources::FREE;
    for r in Resource::ALL {
        *spent.get_mut(r) = RICH.get(r) - have.get(r);
    }
    spent
}

#[test]
fn colonize_founds_a_colony_with_a_settler_for_its_cost() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::Colonize,
        &format!("pay {}", cost(OrderKind::Colonize)),
    );
    says(OrderKind::Colonize, "The Settler is used up");
    says(
        OrderKind::Colonize,
        &format!("scores {} Prestige", n.colony_prestige),
    );
    says(OrderKind::Colonize, "Colonize is trashed after success");

    let mut game = table();
    assert!(!can(&game, OrderKind::Colonize, CENTER), "no Settler there");
    place(&mut game, CENTER.neighbours()[0], 0, SETTLER);
    assert!(
        !can(&game, OrderKind::Colonize, CENTER.neighbours()[0]),
        "not a center"
    );
    place(&mut game, MOON, 0, SETTLER);
    assert!(!can(&game, OrderKind::Colonize, MOON), "never a moon");
    place(&mut game, CENTER, 0, SETTLER);
    game.players[0].resources.life = cost(OrderKind::Colonize).life - 1;
    assert!(!can(&game, OrderKind::Colonize, CENTER), "cannot pay");
    game.players[0].resources = RICH;

    play(&mut game, OrderKind::Colonize, CENTER);
    assert_eq!(paid(&game), cost(OrderKind::Colonize));
    assert_eq!(game.units(CENTER, 0), Units::default(), "Settler used up");
    let site = game.site(CENTER).unwrap();
    assert_eq!(
        (site.owner, site.colony, site.original_founder),
        (Some(0), true, Some(0))
    );
    assert_eq!(game.colony_prestige(0), n.colony_prestige);
    assert_eq!(game.players[0].trash[0].card, Card::Colonize);
    assert!(
        game.players[0]
            .hand
            .iter()
            .all(|h| h.card != Card::Colonize)
    );

    place(&mut game, CENTER, 0, SETTLER);
    hold(&mut game, 0, Card::Colonize, "colonize-2");
    assert!(
        !can(&game, OrderKind::Colonize, CENTER),
        "the world has a Colony"
    );
}

#[test]
fn capture_needs_a_settler_and_a_fleet_and_moves_only_the_center() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::Capture,
        &format!("pay {}", cost(OrderKind::Capture)),
    );
    says(
        OrderKind::Capture,
        "The Settler is used up and the Fleet stays",
    );
    says(OrderKind::Capture, "every other building keeps its owner");
    says(OrderKind::Capture, "A Settler alone cannot capture");

    let mut game = table();
    let harvester = CENTER.neighbours()[2];
    own(&mut game, CENTER, 1, true, None);
    own(&mut game, harvester, 1, false, Some(Building::Harvester));
    place(&mut game, CENTER, 0, SETTLER);
    assert!(!can(&game, OrderKind::Capture, CENTER), "a Settler alone");
    assert!(
        !can(&game, OrderKind::Colonize, CENTER),
        "founding needs no Colony there"
    );
    place(&mut game, CENTER, 0, ESCORTED);
    place(&mut game, CENTER, 1, FLEET);
    assert!(!can(&game, OrderKind::Capture, CENTER), "enemy ships there");
    game.units.remove(&(CENTER, 1));

    play(&mut game, OrderKind::Capture, CENTER);
    assert_eq!(paid(&game), cost(OrderKind::Capture));
    assert_eq!(game.units(CENTER, 0), FLEET, "Settler used up, Fleet stays");
    let center = game.site(CENTER).unwrap();
    assert_eq!(
        (center.owner, center.colony, center.conquest),
        (Some(0), true, Some(true))
    );
    assert_eq!(
        game.site(harvester).unwrap().owner,
        Some(1),
        "other buildings keep their owner"
    );
    assert_eq!(game.colony_prestige(0), n.colony_prestige);
    assert_eq!(game.colony_prestige(1), 0);
    assert_eq!(game.players[0].trash[0].card, Card::Colonize);
}

#[test]
fn harvesters_are_built_beside_a_held_colony_or_replace_an_enemy_one() {
    says(
        OrderKind::BuildHarvester,
        &format!("pay {}", cost(OrderKind::BuildHarvester)),
    );
    says(OrderKind::BuildHarvester, "Never on a moon");
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::BuildHarvester,
        &format!("produces {} of its hex's resource", n.harvester_yield),
    );

    let mut game = table();
    let [beside, other, enemy, ..] = CENTER.neighbours();
    assert!(
        !can(&game, OrderKind::BuildHarvester, beside),
        "no Colony on the world"
    );
    own(&mut game, CENTER, 0, true, None);
    own(&mut game, enemy, 1, false, Some(Building::Harvester));
    place(&mut game, MOON, 0, FLEET);
    assert!(!can(&game, OrderKind::BuildHarvester, MOON));
    assert!(
        can(&game, OrderKind::BuildHarvester, enemy),
        "replace an enemy Harvester"
    );
    let mut replaced = game.clone();
    play(&mut replaced, OrderKind::BuildShipyard, enemy);
    assert_eq!(paid(&replaced), cost(OrderKind::BuildShipyard));
    let site = replaced.site(enemy).unwrap();
    assert_eq!(
        (site.owner, site.building),
        (Some(0), Some(Building::Shipyard)),
        "or build a Shipyard over it"
    );

    play(&mut game, OrderKind::BuildHarvester, beside);
    assert_eq!(paid(&game), cost(OrderKind::BuildHarvester));
    let site = game.site(beside).unwrap();
    assert_eq!(
        (site.owner, site.building),
        (Some(0), Some(Building::Harvester))
    );
    hold(&mut game, 0, Card::Construct, "construct-2");
    assert!(
        !can(&game, OrderKind::BuildShipyard, beside),
        "one building per hex"
    );
    assert!(can(&game, OrderKind::BuildShipyard, other));
    play(&mut game, OrderKind::BuildHarvester, enemy);
    assert_eq!(game.site(enemy).unwrap().owner, Some(0));
}

#[test]
fn an_empty_hex_you_already_own_takes_a_building_on_any_world() {
    says(
        OrderKind::BuildHarvester,
        "On an empty hex you already own, you may build too, even in a Colony you do not hold",
    );

    let mut game = table();
    let [owned, beside, ..] = CENTER.neighbours();
    // Another faction holds this world's Colony; seat 0 owns one empty hex on it.
    own(&mut game, CENTER, 1, true, None);
    own(&mut game, owned, 0, false, None);
    assert!(!game.holds_colony_on(0, 0));
    assert!(
        !can(&game, OrderKind::BuildHarvester, beside),
        "not owned, no Colony held"
    );
    assert!(can(&game, OrderKind::BuildShipyard, owned));
    play(&mut game, OrderKind::BuildHarvester, owned);
    assert_eq!(paid(&game), cost(OrderKind::BuildHarvester));
    let site = game.site(owned).unwrap();
    assert_eq!(
        (site.owner, site.building),
        (Some(0), Some(Building::Harvester))
    );
}

#[test]
fn shipyards_go_on_held_worlds_or_surveyed_moons_with_a_ship() {
    says(
        OrderKind::BuildShipyard,
        &format!("pay {}", cost(OrderKind::BuildShipyard)),
    );
    says(OrderKind::BuildShipyard, "a moon needs no Colony");

    let mut game = table();
    assert!(!can(&game, OrderKind::BuildShipyard, MOON), "no ship there");
    place(
        &mut game,
        MOON,
        0,
        Units {
            settler: 0,
            explorer: 1,
            fleet: 0,
        },
    );
    game.clusters[1].surveyed_by.clear();
    assert!(!can(&game, OrderKind::BuildShipyard, MOON), "not surveyed");
    game.clusters[1].surveyed_by.push(0);
    place(&mut game, MOON, 1, FLEET);
    assert!(!can(&game, OrderKind::BuildShipyard, MOON), "enemy ships");
    game.units.remove(&(MOON, 1));

    play(&mut game, OrderKind::BuildShipyard, MOON);
    assert_eq!(paid(&game), cost(OrderKind::BuildShipyard));
    let site = game.site(MOON).unwrap();
    assert_eq!(
        (site.owner, site.building),
        (Some(0), Some(Building::Shipyard))
    );
}

/// Seat 0 holds the world, with a Shipyard on one of its hexes.
fn shipyard() -> (Game, Hex) {
    let mut game = table();
    let yard = CENTER.neighbours()[0];
    own(&mut game, CENTER, 0, true, None);
    own(&mut game, yard, 0, false, Some(Building::Shipyard));
    (game, yard)
}

/// Fills the map with `limit` of a unit spread over hexes away from the Shipyard.
fn spread(game: &mut Game, unit: Unit, limit: u32) {
    for i in 0..limit {
        let hex = Hex::new(20 + i as i32, 0);
        let mut units = Units::default();
        match unit {
            Unit::Settler => units.settler = 1,
            Unit::Explorer => units.explorer = 1,
            Unit::Fleet => units.fleet = 1,
        }
        place(game, hex, 0, units);
    }
}

#[test]
fn units_are_commissioned_at_your_shipyard_up_to_the_faction_limits() {
    let n = Ruleset::standard().numbers;
    let cases = [
        (
            OrderKind::CommissionSettler,
            Unit::Settler,
            Some(n.settler_limit),
            "Settlers",
            Some(Card::Colonize),
        ),
        (
            OrderKind::CommissionExplorer,
            Unit::Explorer,
            Some(n.explorer_limit),
            "Explorers",
            Some(Card::ProbeExcavate),
        ),
        (
            OrderKind::CommissionFleet,
            Unit::Fleet,
            None,
            "Fleets",
            None,
        ),
    ];
    for (kind, unit, limit, plural, brings) in cases {
        says(kind, &format!("pay {} at a Shipyard you own", cost(kind)));
        let allowed = match limit {
            Some(limit) => format!("at most {limit} {plural} on the map"),
            None => format!("any number of {plural} on the map"),
        };
        says(kind, &allowed);
        assert_eq!(unit.limit(&n), limit);
        // Without a limit, thirty on the map leave room for more.
        let most = limit.unwrap_or(30);

        let (mut game, yard) = shipyard();
        game.sites.get_mut(&MOON).unwrap().relic = true;
        assert!(!can(&game, kind, CENTER), "{kind:?}: only at a Shipyard");
        spread(&mut game, unit, most - 1);
        play(&mut game, kind, yard);
        assert_eq!(paid(&game), cost(kind));
        assert_eq!(game.count(0, unit), most);
        assert_eq!(
            game.players[0].discard.first().map(|h| h.card),
            brings,
            "{kind:?}"
        );
        hold(&mut game, 0, Card::Construct, "construct-2");
        assert_eq!(
            can(&game, kind, yard),
            limit.is_none(),
            "{kind:?}: {allowed}"
        );
    }
}

#[test]
fn no_explorers_are_commissioned_once_the_last_relic_is_excavated() {
    let kind = OrderKind::CommissionExplorer;
    says(
        kind,
        "once the map's last relic is excavated nobody may commission another",
    );
    let (mut game, yard) = shipyard();
    game.sites.get_mut(&MOON).unwrap().relic = true;
    assert!(can(&game, kind, yard), "a relic is left");
    game.sites.get_mut(&MOON).unwrap().relic = false;
    assert!(!can(&game, kind, yard), "no relic is left");
    assert!(
        can(&game, OrderKind::CommissionSettler, yard),
        "other units are still for sale"
    );
}

#[test]
fn at_most_so_many_fleets_share_a_hex() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::CommissionFleet,
        &format!("at most {} on one hex", n.fleets_per_hex),
    );
    let (mut game, yard) = shipyard();
    place(
        &mut game,
        yard,
        0,
        Units {
            settler: 3,
            explorer: 2,
            fleet: n.fleets_per_hex - 1,
        },
    );
    play(&mut game, OrderKind::CommissionFleet, yard);
    hold(&mut game, 0, Card::Construct, "construct-2");
    assert!(!can(&game, OrderKind::CommissionFleet, yard));
    assert!(
        can(&game, OrderKind::CommissionSettler, yard),
        "Settlers use no Fleet places"
    );
}

#[test]
fn a_unit_commissioned_beside_enemy_ships_starts_a_battle() {
    says(
        OrderKind::CommissionFleet,
        "If enemy ships are on the hex, the new Fleet attacks at once",
    );
    let (mut game, yard) = shipyard();
    place(&mut game, yard, 1, FLEET);
    play(&mut game, OrderKind::CommissionFleet, yard);
    assert_eq!(game.battle.as_ref().map(|b| b.hex), Some(yard));
}

#[test]
fn orders_need_their_card_and_the_turn() {
    let (mut game, yard) = shipyard();
    game.players[0].hand.retain(|h| h.card != Card::Construct);
    hold(&mut game, 0, Card::Other, "construct-9");
    assert!(
        !can(&game, OrderKind::CommissionFleet, yard),
        "a card that gives no Construct order"
    );
    hold(&mut game, 0, Card::Construct, "construct-1");
    game.round.active = 1;
    assert!(game.legal_orders(0).is_empty(), "not seat 0's turn");
}

// Moving.

/// An empty stretch of space, clear of every site in [`table`].
const SPACE: Hex = Hex::new(0, 5);

const EXPLORER: Units = Units {
    settler: 0,
    explorer: 1,
    fleet: 0,
};

fn fleets(fleet: u32) -> Units {
    Units {
        fleet,
        ..Units::default()
    }
}

fn distance(a: Hex, b: Hex) -> u32 {
    let (dq, dr) = (a.q - b.q, a.r - b.r);
    ((dq.abs() + dr.abs() + (dq + dr).abs()) / 2) as u32
}

/// [`table`] with a Move and a Move II in seat 0's hand.
fn moving_table() -> Game {
    let mut game = table();
    hold(&mut game, 0, Card::Move, "move-1");
    hold(&mut game, 0, Card::MoveTwo, "move-2");
    game
}

/// The Move seat 0 may give with `card`, taking `units` from `from` to `to`.
fn movement(game: &Game, card: &str, from: Hex, units: Units, to: Hex) -> Option<Play> {
    let group = Some(Group { from, units });
    game.legal_orders(0)
        .into_iter()
        .find(|p| p.order == OrderKind::Move && p.card == card && p.group == group && p.hex == to)
}

fn can_move(game: &Game, card: &str, from: Hex, units: Units, to: Hex) -> bool {
    movement(game, card, from, units, to).is_some()
}

fn make_move(game: &mut Game, card: &str, from: Hex, units: Units, to: Hex) {
    let play = movement(game, card, from, units, to)
        .unwrap_or_else(|| panic!("moving {units:?} from {from} to {to} with {card} is legal"));
    game.play(0, &play).unwrap();
}

/// How far, in hexes, `units` from `from` may go with `card`.
fn farthest(game: &Game, card: &str, from: Hex, units: Units) -> u32 {
    let group = Some(Group { from, units });
    game.legal_orders(0)
        .iter()
        .filter(|p| p.card == card && p.group == group)
        .map(|p| distance(from, p.hex))
        .max()
        .unwrap_or_else(|| panic!("{units:?} may move with {card}"))
}

#[test]
fn a_group_moves_at_its_slowest_units_speed() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::Move,
        &format!(
            "Settlers {}, Fleets {}, Explorers {}",
            n.settler_speed, n.fleet_speed, n.explorer_speed
        ),
    );
    says(
        OrderKind::Move,
        &format!("Move II and Move III add {}", n.move_two_bonus),
    );
    says(
        OrderKind::Move,
        &format!(
            "Each step to a neighbouring hex costs {} movement",
            n.step_cost
        ),
    );
    says(OrderKind::Move, "Explorers never travel with combat ships");

    let mut game = moving_table();
    let all = Units {
        settler: 1,
        explorer: 1,
        fleet: 1,
    };
    place(&mut game, SPACE, 0, all);
    let cases = [
        (SETTLER, n.settler_speed),
        (fleets(1), n.fleet_speed),
        (ESCORTED, n.settler_speed.min(n.fleet_speed)),
        (EXPLORER, n.explorer_speed),
    ];
    for (units, speed) in cases {
        assert_eq!(
            farthest(&game, "move-1", SPACE, units),
            speed / n.step_cost,
            "{units:?}"
        );
        assert_eq!(
            farthest(&game, "move-2", SPACE, units),
            (speed + n.move_two_bonus) / n.step_cost,
            "{units:?} with Move II"
        );
    }
    assert!(
        game.legal_orders(0)
            .iter()
            .filter_map(|p| p.group)
            .all(|g| g.units.explorer == 0 || g.units.settler + g.units.fleet == 0),
        "Explorers never travel with combat ships"
    );

    let to = SPACE.neighbours()[0];
    make_move(&mut game, "move-1", SPACE, fleets(1), to);
    assert_eq!(game.units(to, 0), fleets(1));
    assert_eq!(
        game.units(SPACE, 0),
        Units { fleet: 0, ..all },
        "units left behind stay put"
    );
}

#[test]
fn a_group_may_stay_where_it_is() {
    says(
        OrderKind::Move,
        "A group may also stay where it is, using no movement",
    );
    let mut game = moving_table();
    place(&mut game, SPACE, 0, ESCORTED);
    make_move(&mut game, "move-1", SPACE, ESCORTED, SPACE);
    assert_eq!(game.units(SPACE, 0), ESCORTED);
    assert_eq!(game.players[0].in_play[0].id, "move-1");
    assert!(game.battle.is_none());
}

#[test]
fn a_hostile_hex_stops_a_move_and_starts_a_battle() {
    says(
        OrderKind::Move,
        "The group may end its move there, which starts a battle, but never moves through it",
    );
    says(
        OrderKind::Move,
        "A group may cross or stop on a hex another faction only owns",
    );

    // In a straight line, the only two-step route runs through the middle hex.
    let line = |from: Hex| {
        [
            from,
            Hex::new(from.q, from.r - 1),
            Hex::new(from.q, from.r - 2),
        ]
    };
    let [start, middle, end] = line(SPACE);
    let mut game = moving_table();
    place(&mut game, start, 0, fleets(1));
    place(&mut game, middle, 1, fleets(1));
    assert!(can_move(&game, "move-1", start, fleets(1), middle));
    assert!(
        !can_move(&game, "move-1", start, fleets(1), end),
        "never through"
    );
    make_move(&mut game, "move-1", start, fleets(1), middle);
    assert_eq!(game.battle.as_ref().map(|b| b.hex), Some(middle));

    // Another faction's Harvester alone is not hostile; its Shipyard is.
    let [start, middle, end] = line(Hex::new(0, 2));
    assert_eq!(end, CENTER);
    for (building, through) in [(Building::Harvester, true), (Building::Shipyard, false)] {
        let mut game = moving_table();
        own(&mut game, middle, 1, false, Some(building));
        place(&mut game, start, 0, fleets(1));
        assert_eq!(
            can_move(&game, "move-1", start, fleets(1), end),
            through,
            "{building:?}"
        );
        assert!(can_move(&game, "move-1", start, fleets(1), middle));
    }
}

#[test]
fn a_group_may_leave_a_hostile_hex_it_starts_on() {
    says(
        OrderKind::Move,
        "A group that starts its move on a hostile hex may leave it",
    );
    let mut game = moving_table();
    let away = SPACE.neighbours()[0];
    let past = Hex::new(2 * away.q - SPACE.q, 2 * away.r - SPACE.r);
    place(&mut game, SPACE, 0, fleets(1));
    place(&mut game, SPACE, 1, fleets(1));
    assert!(game.hostile(SPACE, 0));
    assert!(can_move(&game, "move-1", SPACE, fleets(1), past), "leaves");
    assert!(
        can_move(&game, "move-1", SPACE, fleets(1), SPACE),
        "or stays and fights"
    );
    make_move(&mut game, "move-1", SPACE, fleets(1), past);
    assert_eq!(game.units(past, 0), fleets(1));
    assert!(game.battle.is_none());
}

#[test]
fn the_corner_portal_costs_its_crossing() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::Move,
        &format!(
            "crossing from an entrance to its paired exit costs {} movement, and the group may keep moving after it",
            n.portal_cost
        ),
    );
    let (entrance, exit) = (Hex::new(-10, 8), Hex::new(8, -10));
    let beside = Hex::new(-9, 7);
    let past = Hex::new(8, -9);
    assert_eq!(distance(beside, entrance), 1);
    assert_eq!(distance(exit, past), 1);
    let mut game = moving_table();
    game.portals = [(entrance, exit), (exit, entrance)].into();

    // An Explorer walks onto the entrance and crosses.
    place(&mut game, beside, 0, EXPLORER);
    assert_eq!(n.step_cost + n.portal_cost, n.explorer_speed);
    assert!(can_move(&game, "move-1", beside, EXPLORER, exit));
    assert!(!can_move(&game, "move-1", beside, EXPLORER, past));
    assert!(
        can_move(&game, "move-2", beside, EXPLORER, past),
        "keeps moving"
    );

    // A Fleet standing on the entrance crosses; a Settler needs Move II.
    place(&mut game, entrance, 0, ESCORTED);
    assert!(can_move(&game, "move-1", entrance, fleets(1), exit));
    assert!(n.settler_speed < n.portal_cost);
    assert!(!can_move(&game, "move-1", entrance, SETTLER, exit));
    assert!(can_move(&game, "move-2", entrance, SETTLER, exit));

    make_move(&mut game, "move-1", beside, EXPLORER, exit);
    assert_eq!(game.units(exit, 0), EXPLORER);
    assert_eq!(game.units(beside, 0), Units::default());
}

#[test]
fn at_most_so_many_fleets_end_a_move_on_one_hex() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::Move,
        &format!(
            "pass through your own ships, but at most {} of your Fleets may share the hex where it stops",
            n.fleets_per_hex
        ),
    );
    let mut game = moving_table();
    let beside = SPACE.neighbours()[0];
    let half = n.fleets_per_hex / 2 + 1;
    place(&mut game, SPACE, 0, fleets(half));
    place(&mut game, beside, 0, fleets(half));
    assert!(!can_move(&game, "move-1", SPACE, fleets(half), beside));
    assert!(can_move(
        &game,
        "move-1",
        SPACE,
        fleets(n.fleets_per_hex - half),
        beside
    ));

    // A full hex may be passed through: here it is the only two-step route.
    place(&mut game, beside, 0, fleets(n.fleets_per_hex));
    let past = Hex::new(2 * beside.q - SPACE.q, 2 * beside.r - SPACE.r);
    assert_eq!(distance(SPACE, past), 2);
    assert!(can_move(&game, "move-1", SPACE, fleets(1), past));
}

#[test]
fn ending_a_move_on_a_world_or_moon_surveys_it_for_everyone() {
    says(
        OrderKind::Move,
        "Ending a move on a world or moon surveys it for everyone",
    );
    let mut game = moving_table();
    game.clusters[1].surveyed_by.clear();
    let start = Hex::new(MOON.q, MOON.r + 2);
    place(&mut game, start, 0, EXPLORER);
    make_move(&mut game, "move-1", start, EXPLORER, MOON);
    assert_eq!(game.clusters[1].surveyed_by, vec![0, 1]);
}

#[test]
fn movement_is_the_turns_only_action() {
    says(
        OrderKind::Move,
        "Movement must be your turn's only action: play it first, and your turn ends after it",
    );
    says(
        OrderKind::Move,
        "A turn without a Move may give any number of other orders",
    );

    // A Move ends the turn: the next faction takes its turn.
    let mut game = moving_table();
    place(&mut game, SPACE, 0, ESCORTED);
    make_move(&mut game, "move-1", SPACE, ESCORTED, SPACE);
    assert_eq!(game.round.active, 1);
    assert!(game.legal_orders(0).is_empty());

    // After another order, no Move; other orders go on with no limit.
    let mut game = moving_table();
    place(&mut game, SPACE, 0, ESCORTED);
    place(&mut game, CENTER, 0, SETTLER);
    play(&mut game, OrderKind::Colonize, CENTER);
    let builds = CENTER.neighbours().len();
    for (i, beside) in CENTER.neighbours().into_iter().enumerate() {
        assert!(
            game.legal_orders(0)
                .iter()
                .all(|p| p.order != OrderKind::Move),
            "no Move after another order"
        );
        hold(
            &mut game,
            0,
            Card::Construct,
            &format!("construct-{}", i + 2),
        );
        play(&mut game, OrderKind::BuildHarvester, beside);
    }
    assert_eq!(game.round.active, 0, "the turn is still open");
    assert_eq!(game.round.actions_taken, 1 + builds as u32);
}

// Rounds and turns.

fn flat(text: String) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn step_says(kind: StepKind, statement: &str) {
    let rules = Ruleset::standard();
    let text = flat(fill(rules.step(kind), &rules).unwrap());
    assert!(
        text.contains(statement),
        "{kind:?} does not say {statement:?}:\n{text}"
    );
}

fn command_says(kind: CommandKind, statement: &str) {
    let rules = Ruleset::standard();
    let text = flat(fill(rules.command(kind), &rules).unwrap());
    assert!(
        text.contains(statement),
        "{kind:?} does not say {statement:?}:\n{text}"
    );
}

/// Whether the seat may give the command now.
fn may(game: &Game, seat: usize, kind: CommandKind) -> bool {
    game.legal_commands(seat)
        .iter()
        .any(|a| matches!(a, Action::Command { command, .. } if *command == kind))
}

/// Gives a command that is played without a card.
fn give(game: &mut Game, seat: usize, kind: CommandKind) {
    game.command(seat, kind, None)
        .unwrap_or_else(|e| panic!("seat {seat}: {e}"));
}

/// The seat takes one action: it plays a Cargo Expansion, which only raises its
/// limits and trashes itself.
fn act(game: &mut Game, seat: usize) {
    assert_eq!(game.round.active, seat);
    let id = format!("cargoExpansion-act-{}", game.players[seat].trash.len());
    hold(game, seat, Card::Design(DesignKind::CargoExpansion), &id);
    game.choose(seat, &Choice::Play { card: id }).unwrap();
}

fn ids(cards: &[HeldCard]) -> Vec<String> {
    cards.iter().map(|h| h.id.clone()).collect()
}

#[test]
fn turns_go_round_in_seat_order_from_the_first_player() {
    step_says(
        StepKind::TurnOrder,
        "From the first player, factions take Operations turns in seat order",
    );
    step_says(
        StepKind::TurnOrder,
        "A faction that has passed is skipped: play resumes with the next faction still in Operations",
    );
    command_says(
        CommandKind::EndTurn,
        "After at least one action, you may end your Operations turn and stay in Operations",
    );

    let mut game = Game::new(Ruleset::standard(), 4);
    game.round.first_player = 2;
    game.round.active = 2;
    assert!(
        !may(&game, 2, CommandKind::EndTurn),
        "End turn needs an action first"
    );
    assert!(may(&game, 2, CommandKind::Pass));
    act(&mut game, 2);
    act(&mut game, 2);
    assert_eq!(game.round.active, 2, "any number of actions");
    give(&mut game, 2, CommandKind::EndTurn);
    assert_eq!((game.round.active, game.round.actions_taken), (3, 0));
    give(&mut game, 3, CommandKind::Pass);
    give(&mut game, 3, CommandKind::FinishBuy);
    for seat in [0, 1, 2] {
        assert_eq!(game.round.active, seat);
        act(&mut game, seat);
        give(&mut game, seat, CommandKind::EndTurn);
    }
    assert_eq!(game.round.active, 0, "seat 3 has passed");
    assert_eq!(game.round.number, 1);
}

#[test]
fn the_last_faction_in_operations_takes_its_turns_one_after_another() {
    step_says(
        StepKind::TurnOrder,
        "Once every other faction has passed, your turns follow one another until you pass too",
    );
    // Seat 1 has passed. Each of seat 0's turns may hold a Move.
    let mut game = moving_table();
    game.players[1].passed = true;
    place(&mut game, SPACE, 0, ESCORTED);
    let [east, ..] = SPACE.neighbours();
    make_move(&mut game, "move-1", SPACE, ESCORTED, east);
    assert_eq!(
        (game.round.active, game.round.actions_taken),
        (0, 0),
        "the next turn is seat 0's"
    );
    make_move(&mut game, "move-2", east, ESCORTED, SPACE);
    assert_eq!(game.round.active, 0);
    act(&mut game, 0);
    give(&mut game, 0, CommandKind::EndTurn);
    assert_eq!((game.round.active, game.round.number), (0, 1));
    give(&mut game, 0, CommandKind::Pass);
    give(&mut game, 0, CommandKind::FinishBuy);
    assert_eq!(game.round.number, 2, "once it passes too, the round ends");
}

#[test]
fn passing_starts_your_buy_turn_at_once() {
    command_says(
        CommandKind::Pass,
        "At any point in your Operations turn you may pass instead of another action",
    );
    command_says(
        CommandKind::Pass,
        "You leave Operations for the rest of the round",
    );
    command_says(CommandKind::Pass, "take your Buy turn at once");
    command_says(
        CommandKind::FinishBuy,
        "play resumes with the next faction still in Operations. You cannot return to Operations this round",
    );

    let mut game = table();
    own(&mut game, CENTER, 0, true, None);
    play(&mut game, OrderKind::BuildHarvester, CENTER.neighbours()[0]);
    give(&mut game, 0, CommandKind::Pass);
    assert_eq!((game.round.phase, game.round.active), (Phase::Buy, 0));
    assert!(game.players[0].passed);
    assert!(game.legal_orders(0).is_empty(), "no orders on a Buy turn");
    assert_eq!(
        game.legal_commands(0),
        vec![Action::Command {
            command: CommandKind::FinishBuy,
            card: None
        }]
    );
    assert!(!may(&game, 1, CommandKind::FinishBuy), "not seat 1's Buy");
    give(&mut game, 0, CommandKind::FinishBuy);
    assert_eq!(
        (game.round.phase, game.round.active),
        (Phase::Operations, 1)
    );
    assert!(game.legal_orders(0).is_empty(), "seat 0 has passed");
    assert!(game.legal_commands(0).is_empty(), "seat 0 has passed");
    assert!(
        game.legal_choices(0)
            .iter()
            .all(|c| matches!(c, Choice::Bank { .. } | Choice::Convert { .. })),
        "off turn, only the free deals: {:?}",
        game.legal_choices(0)
    );
}

#[test]
fn the_round_ends_with_cleanup_and_the_next_hand() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Round,
        "Every round runs Produce, Operations, Buy, then Cleanup & draw",
    );
    step_says(
        StepKind::Round,
        "nobody has passed or offered a trade yet, and the first player takes the first turn",
    );
    step_says(
        StepKind::CleanupDraw,
        "After the last Buy, hands and cards in play go to discard",
    );
    step_says(
        StepKind::CleanupDraw,
        &format!(
            "everyone draws {}, and the first player moves one seat on",
            n.hand_size
        ),
    );
    step_says(
        StepKind::CleanupDraw,
        "Whenever you must draw from an empty deck, shuffle your discard pile into a new deck",
    );

    // Rules #cleanup-draw's example: seat 0 finishes Buy holding a Move, with a
    // Construct in play and one card left in its deck. Seat 1's deck is full.
    let mut game = Game::new(Ruleset::standard(), 2);
    let card = |id: &str, card| HeldCard {
        id: id.into(),
        card,
    };
    game.players[0].hand = vec![card("move-1", Card::Move)];
    game.players[0].in_play = vec![card("construct-1", Card::Construct)];
    game.players[0].deck = vec![card("construct-2", Card::Construct)];
    game.players[0].discard = (1..=4)
        .map(|i| card(&format!("bought-{i}"), Card::Other))
        .collect();
    game.players[1].deck = (1..=8)
        .map(|i| card(&format!("deck-{i}"), Card::Other))
        .collect();
    let top: Vec<String> = ids(&game.players[1].deck)
        .into_iter()
        .rev()
        .take(n.hand_size as usize)
        .collect();
    for seat in [0, 1] {
        give(&mut game, seat, CommandKind::Pass);
        assert_eq!(game.round.number, 1, "seat {seat}'s Buy comes first");
        give(&mut game, seat, CommandKind::FinishBuy);
    }

    assert_eq!(game.round.number, 2);
    assert_eq!(game.round.first_player, 1, "one seat on");
    assert_eq!(
        (game.round.phase, game.round.active),
        (Phase::Operations, 1)
    );
    assert!(game.players.iter().all(|p| !p.passed));
    let player = &game.players[0];
    assert_eq!(player.hand.len(), n.hand_size as usize);
    assert_eq!(player.hand[0].id, "construct-2", "the last deck card first");
    assert!(player.in_play.is_empty() && player.discard.is_empty());
    let mut every: Vec<String> = ids(&player.hand);
    every.extend(ids(&player.deck));
    every.sort();
    assert_eq!(
        every,
        [
            "bought-1",
            "bought-2",
            "bought-3",
            "bought-4",
            "construct-1",
            "construct-2",
            "move-1"
        ],
        "the discard, hand and play reshuffled into the deck"
    );
    assert_eq!(ids(&game.players[1].hand), top, "the top of the deck");
}

#[test]
fn hourglass_grants_bonus_turns_of_one_card() {
    let n = Ruleset::standard().numbers;
    command_says(
        CommandKind::Hourglass,
        "Once per round, play Hourglass of Two Suns as an action on your Operations turn. It ends your turn",
    );
    command_says(
        CommandKind::Hourglass,
        &format!(
            "then you take {} bonus turns in a row, each limited to {} card",
            n.bonus_turns, n.bonus_turn_limit
        ),
    );
    command_says(
        CommandKind::Hourglass,
        "A movement card may be a bonus turn's only action",
    );
    step_says(
        StepKind::TurnOrder,
        "Bonus turns from Hourglass of Two Suns come first, one after another",
    );
    command_says(CommandKind::Pass, "give up any bonus turns you have left");

    let hourglass = |game: &mut Game, id: &str| {
        game.command(0, CommandKind::Hourglass, Some(id))
            .unwrap_or_else(|e| panic!("{e}"));
    };
    let mut game = moving_table();
    let [a, b, ..] = CENTER.neighbours();
    own(&mut game, CENTER, 0, true, None);
    hold(&mut game, 0, Card::Construct, "construct-2");
    hold(
        &mut game,
        0,
        Card::Relic(Relic::HourglassOfTwoSuns),
        "hourglass-1",
    );
    place(&mut game, SPACE, 0, fleets(1));

    // After an ordinary action, Hourglass ends the turn.
    play(&mut game, OrderKind::BuildHarvester, a);
    hourglass(&mut game, "hourglass-1");
    assert_eq!(game.players[0].in_play.last().unwrap().id, "hourglass-1");
    let bonus = (0, 0, Some(n.bonus_turn_limit));
    let turn = |g: &Game| (g.round.active, g.round.actions_taken, g.round.limit);
    assert_eq!(turn(&game), bonus, "the first bonus turn");
    assert!(!may(&game, 0, CommandKind::EndTurn));
    play(&mut game, OrderKind::BuildHarvester, b);
    assert_eq!(turn(&game), bonus, "the second bonus turn");
    make_move(&mut game, "move-1", SPACE, fleets(1), SPACE.neighbours()[0]);
    assert_eq!(turn(&game), (1, 0, None), "then the next faction");
    assert_eq!(game.round.bonus_turns, None);

    // Once per round.
    act(&mut game, 1);
    give(&mut game, 1, CommandKind::EndTurn);
    hold(
        &mut game,
        0,
        Card::Relic(Relic::HourglassOfTwoSuns),
        "hourglass-2",
    );
    assert!(!may(&game, 0, CommandKind::Hourglass), "once per round");
    game.round.number += 1;
    assert!(may(&game, 0, CommandKind::Hourglass), "the next round");

    // Passing gives up the bonus turns left.
    hourglass(&mut game, "hourglass-2");
    assert_eq!(turn(&game), bonus);
    give(&mut game, 0, CommandKind::Pass);
    assert_eq!(game.round.bonus_turns, None);
    give(&mut game, 0, CommandKind::FinishBuy);
    assert_eq!(turn(&game), (1, 0, None));
}

// Production.

/// [`table`] with nothing held and room for plenty, so production is all that
/// changes the stock.
fn producing_table() -> Game {
    let mut game = table();
    for player in &mut game.players {
        player.resources = Resources::FREE;
        player.limits = Resources::each(15);
    }
    game
}

/// Both seats pass and finish Buy, which ends the round and begins the next one.
fn end_round(game: &mut Game) {
    for seat in [0, 1] {
        give(game, seat, CommandKind::Pass);
        give(game, seat, CommandKind::FinishBuy);
    }
    assert_eq!(game.round.number, 2);
}

#[test]
fn each_round_begins_with_production_from_hexes_and_harvesters() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Produce,
        &format!(
            "Each world hex you own produces {} of its resource, and a hex with your Harvester {} in all",
            n.hex_yield, n.harvester_yield
        ),
    );
    step_says(
        StepKind::Produce,
        "Moons, units and hexes nobody owns produce nothing. Enemy ships never stop your production",
    );
    step_says(StepKind::Round, "In Produce, everyone collects resources");

    // The world around CENTER is Life at its center and Matter around it; FAR is
    // Data.
    let mut game = producing_table();
    let [harvester, shipyard, crowded, explored, ..] = CENTER.neighbours();
    own(&mut game, CENTER, 0, true, None);
    own(&mut game, harvester, 0, false, Some(Building::Harvester));
    own(&mut game, shipyard, 0, false, Some(Building::Shipyard));
    own(&mut game, MOON, 0, false, Some(Building::Shipyard));
    own(&mut game, FAR, 1, true, None);
    // Seat 0's ships: a crowd on an unowned hex, an Explorer alone, a Fleet on the
    // moon and one on seat 1's Colony. Seat 1 has a Fleet on seat 0's Colony.
    place(
        &mut game,
        crowded,
        0,
        Units {
            settler: 1,
            explorer: 1,
            fleet: 3,
        },
    );
    place(&mut game, explored, 0, EXPLORER);
    place(&mut game, MOON, 0, FLEET);
    place(&mut game, FAR, 0, FLEET);
    place(&mut game, CENTER, 1, FLEET);

    for player in &mut game.players {
        player.hand.clear();
    }
    end_round(&mut game);
    assert_eq!(game.round.phase, Phase::Operations);
    let matter = n.harvester_yield + n.hex_yield;
    assert_eq!(
        game.players[0].resources,
        Resources::FREE.matter(matter).life(n.hex_yield),
        "the Harvester, the Shipyard's hex and the Colony; nothing from ships or the moon"
    );
    assert_eq!(
        game.players[1].resources,
        Resources::FREE.data(n.hex_yield),
        "its Colony despite seat 0's Fleet; nothing for its Fleet on seat 0's Colony"
    );
}

#[test]
fn whatever_you_gain_above_a_limit_is_lost() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Produce,
        &format!(
            "Each resource has its own limit, {} when the game begins",
            n.starting_limit
        ),
    );
    step_says(
        StepKind::Produce,
        "Space for one resource never holds another. Whatever you gain above a limit is lost at once, with no prompt",
    );
    let game = Game::new(Ruleset::standard(), 2);
    for player in &game.players {
        assert_eq!(player.limits, Resources::each(n.starting_limit));
    }

    // Rules #resources' example: you hold 3 Matter with a Matter limit of 4, and
    // gain 3 Matter. You keep 4 and lose 2; room for Energy does not help.
    let mut game = Game::new(Ruleset::standard(), 2);
    game.players[0].resources = Resources::FREE.matter(3);
    let lost = game.collect(0, Resources::FREE.matter(3));
    assert_eq!(game.players[0].resources, Resources::FREE.matter(4));
    assert_eq!(lost, Resources::FREE.matter(2));

    // In production: a Harvester and an owned hex make more Matter than fits.
    let mut game = producing_table();
    game.players[0].limits = Resources::each(n.starting_limit);
    game.players[0].resources = Resources::FREE.matter(3);
    let [harvester, owned, ..] = CENTER.neighbours();
    own(&mut game, harvester, 0, false, Some(Building::Harvester));
    own(&mut game, owned, 0, false, None);
    assert!(3 + n.harvester_yield + n.hex_yield > n.starting_limit);
    end_round(&mut game);
    assert_eq!(
        game.players[0].resources,
        Resources::FREE.matter(n.starting_limit)
    );

    // A raised limit holds more: at the starting limit, a Harvester's Matter fits.
    let raised = n.starting_limit + n.harvester_yield;
    let mut game = producing_table();
    game.players[0].limits = Resources::each(n.starting_limit).matter(raised);
    game.players[0].resources = Resources::FREE.matter(n.starting_limit);
    own(&mut game, harvester, 0, false, Some(Building::Harvester));
    end_round(&mut game);
    assert_eq!(game.players[0].resources, Resources::FREE.matter(raised));
}

// Battles.

fn decision_says(kind: DecisionKind, statement: &str) {
    let rules = Ruleset::standard();
    let text = flat(fill(rules.decision(kind), &rules).unwrap());
    assert!(
        text.contains(statement),
        "{kind:?} does not say {statement:?}:\n{text}"
    );
}

fn tactic_says(kind: TacticKind, statement: &str) {
    let rules = Ruleset::standard();
    let text = flat(fill(rules.tactic(kind), &rules).unwrap());
    assert!(
        text.contains(statement),
        "{kind:?} does not say {statement:?}:\n{text}"
    );
}

/// A hex beside [`SPACE`], where seat 0's attackers start.
const NEAR: Hex = Hex::new(0, 6);

/// [`moving_table`] where seat 1 holds `defenders` on [`SPACE`], and seat 0 moves
/// `attackers` there from [`NEAR`], which starts a battle.
fn battle(attackers: Units, defenders: Units) -> Game {
    let mut game = moving_table();
    place(&mut game, SPACE, 1, defenders);
    attack(&mut game, attackers)
}

/// Seat 0 moves `attackers` from [`NEAR`] onto [`SPACE`].
fn attack(game: &mut Game, attackers: Units) -> Game {
    place(game, NEAR, 0, attackers);
    make_move(game, "move-1", NEAR, attackers, SPACE);
    assert!(game.battle.is_some(), "the move starts a battle");
    game.clone()
}

/// Gives a side these tactics in place of the ones it drew.
fn draw_instead(game: &mut Game, role: Role, tactics: &[TacticKind]) {
    let mut drawn = BTreeMap::new();
    for &tactic in tactics {
        *drawn.entry(tactic).or_default() += 1;
    }
    let side = game.battle_mut().side_mut(role);
    side.tactics = drawn.clone();
    side.drawn = drawn;
}

/// The seat commits a tactic, which it drew if it did not hold one.
fn commit(game: &mut Game, seat: usize, tactic: TacticKind) {
    let battle = game.battle_mut();
    let role = battle.role_of(seat).expect("the seat fights");
    let side = battle.side_mut(role);
    let held = side.tactics.entry(tactic).or_default();
    if *held == 0 {
        *held = 1;
        *side.drawn.entry(tactic).or_default() += 1;
    }
    game.choose(seat, &Choice::Commit(tactic))
        .unwrap_or_else(|e| panic!("seat {seat}: {e}"));
}

/// The attacker (seat 0) and then the defender (seat 1) commit a tactic.
fn volley(game: &mut Game, attacker: TacticKind, defender: TacticKind) {
    for (seat, tactic) in [(0, attacker), (1, defender)] {
        assert_eq!(game.battle_actor(), Some(seat));
        commit(game, seat, tactic);
    }
}

/// A side's surviving pieces, each with the hull it has left, in hit order.
fn left(game: &Game, role: Role) -> Vec<(PieceKind, u32)> {
    let mut pieces: Vec<_> = game
        .battle()
        .side(role)
        .pieces
        .iter()
        .filter(|p| p.alive())
        .map(|p| (p.kind, p.left()))
        .collect();
    pieces.sort();
    pieces
}

fn outcome(game: &Game) -> (Outcome, Option<usize>) {
    assert!(game.battle.is_none(), "the battle is over");
    let report = game.last_battle.expect("a battle was fought");
    (report.outcome, report.decisive)
}

const fn units(settler: u32, explorer: u32, fleet: u32) -> Units {
    Units {
        settler,
        explorer,
        fleet,
    }
}

use PieceKind::{Explorer, Fleet, Settler, Shipyard};
use TacticKind::{ConcentratedFire as Fire, DefensiveScreen as Screen, FlankingManeuver as Flank};

#[test]
fn a_battle_plays_out_as_the_rulebooks_worked_example() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Battle,
        &format!(
            "a Fleet has {}, a Settler {} and an Explorer {}",
            n.fleet_hull, n.settler_hull, n.explorer_hull
        ),
    );
    step_says(
        StepKind::Volley,
        &format!("A battle is up to {} volleys", n.volleys),
    );
    step_says(
        StepKind::Volley,
        "Each side deals its tactic's hits minus the hits the opponent's tactic blocks, never below zero",
    );
    step_says(
        StepKind::Volley,
        "Hits land on Fleets first, then Settlers, then Explorers, then a Shipyard; within a kind, on the piece with the least hull left",
    );
    step_says(
        StepKind::Battle,
        "Finish the battle before completing the action that started it: a Move ends the turn",
    );

    // Your two Fleets attack Ember Directorate's Fleet and Settler. Nobody has an
    // Explorer, so the volleys begin at once.
    let mut game = battle(fleets(2), ESCORTED);
    assert_eq!(game.battle().stage, Stage::Volleys);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 3), (Settler, 1)]);
    assert_eq!(game.round.active, 0, "the turn waits for the battle");

    draw_instead(&mut game, Role::Attacker, &[Fire, Fire, Flank, Screen]);
    draw_instead(&mut game, Role::Defender, &[Fire, Screen, Screen, Flank]);
    // Volley 1: you deal 3 x 2 - 4 x 1 = 2; Ember deals 1 x 1 = 1.
    volley(&mut game, Fire, Screen);
    assert_eq!(left(&game, Role::Attacker), [(Fleet, 2), (Fleet, 3)]);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 1), (Settler, 1)]);
    // Volley 2: your Flanking Maneuver meets no Screen, and deals nothing; Ember
    // deals 3 x 1 = 3.
    volley(&mut game, Flank, Fire);
    assert_eq!(left(&game, Role::Attacker), [(Fleet, 2)]);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 1), (Settler, 1)]);
    assert_eq!(
        game.units(SPACE, 0),
        FLEET,
        "a destroyed Fleet leaves the map"
    );
    // Volley 3: your Flanking Maneuver is spent. You deal 3 x 1 = 3; Ember nothing.
    assert!(!game.legal_choices(0).contains(&Choice::Commit(Flank)));
    volley(&mut game, Fire, Flank);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    assert_eq!(game.units(SPACE, 0), fleets(1));
    assert_eq!(game.units(SPACE, 1), Units::default());
    assert_eq!(game.combat_prestige(0), n.victory_prestige);
    assert_eq!(game.round.active, 1, "then the Move's turn ends");
}

#[test]
fn attackers_facing_defenders_after_the_last_volley_retreat_or_are_destroyed() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::BattleEnd,
        "the attackers must retreat to an adjacent hex free of enemy ships and Shipyards, their starting hex if possible",
    );
    step_says(
        StepKind::BattleEnd,
        &format!(
            "at most {} of your Fleets may end up on that hex. If there is no such hex, they are destroyed",
            n.fleets_per_hex
        ),
    );
    // A Fleet against a Fleet: two Screens, then two Flanks that meet no Screen.
    let fight = |game: &mut Game| {
        volley(game, Screen, Screen);
        volley(game, Screen, Screen);
        volley(game, Flank, Flank);
    };

    // Both survive: the attacker retreats to where it came from.
    let mut game = battle(FLEET, FLEET);
    fight(&mut game);
    assert_eq!(outcome(&game), (Outcome::Retreated(NEAR), None));
    assert_eq!(game.units(NEAR, 0), FLEET);
    assert_eq!(game.units(SPACE, 1), FLEET);

    // With every neighbour hostile, it is destroyed: the defender's survivors win a
    // decisive victory, as the attacker brought a Fleet.
    let mut game = battle(FLEET, FLEET);
    for hex in SPACE.neighbours() {
        place(&mut game, hex, 1, EXPLORER);
    }
    fight(&mut game);
    assert_eq!(outcome(&game), (Outcome::Destroyed, Some(1)));
    assert_eq!(game.units(SPACE, 0), Units::default());
    assert_eq!(game.players[1].combat_victories, 1);

    // Its starting hex already holds as many of its Fleets as a hex may.
    let mut game = battle(FLEET, FLEET);
    place(&mut game, NEAR, 0, fleets(n.fleets_per_hex));
    for hex in SPACE.neighbours().into_iter().filter(|&h| h != NEAR) {
        place(&mut game, hex, 1, EXPLORER);
    }
    fight(&mut game);
    assert_eq!(outcome(&game).0, Outcome::Destroyed);
}

#[test]
fn a_retreat_that_cannot_go_back_goes_anticlockwise_from_the_right() {
    step_says(
        StepKind::BattleEnd,
        "If it is not, they take the first such hex going anticlockwise round the battle hex, starting from the hex to its right",
    );
    // The hexes round SPACE, anticlockwise from the one to its right (rows of hexes
    // run left to right, each row half a hex further right than the one above).
    let [
        right,
        upper_right,
        upper_left,
        left_hex,
        lower_left,
        lower_right,
    ] = SPACE.neighbours();
    assert_eq!(right, Hex::new(SPACE.q + 1, SPACE.r));
    assert_eq!(upper_right, Hex::new(SPACE.q + 1, SPACE.r - 1));
    assert_eq!(upper_left, Hex::new(SPACE.q, SPACE.r - 1));
    assert_eq!(left_hex, Hex::new(SPACE.q - 1, SPACE.r));
    assert_eq!(lower_left, Hex::new(SPACE.q - 1, SPACE.r + 1));
    assert_eq!(lower_right, NEAR);
    let fight = |game: &mut Game| {
        volley(game, Screen, Screen);
        volley(game, Screen, Screen);
        volley(game, Flank, Flank);
    };
    // The attackers came from the lower right. With it and the right taken, they
    // go upper right.
    let mut game = battle(FLEET, FLEET);
    for taken in [NEAR, right] {
        place(&mut game, taken, 1, EXPLORER);
    }
    fight(&mut game);
    assert_eq!(outcome(&game), (Outcome::Retreated(upper_right), None));
    // A commissioned unit's starting hex is the battle hex itself, so it goes to
    // the first open hex from the right.
    let (mut game, yard) = shipyard();
    place(&mut game, yard, 1, FLEET);
    play(&mut game, OrderKind::CommissionFleet, yard);
    fight(&mut game);
    assert_eq!(
        outcome(&game),
        (Outcome::Retreated(yard.neighbours()[0]), None)
    );
}

#[test]
fn a_retreat_or_an_escape_surveys_what_it_reaches() {
    decision_says(
        DecisionKind::Escape,
        "It is not a Move, but it still surveys a world or moon it reaches",
    );
    step_says(
        StepKind::BattleEnd,
        "A retreat is not a Move, but it still surveys a world or moon it reaches",
    );
    // A battle beside the moon, which is on the battle hex's right; nobody has
    // surveyed the moon yet.
    let hex = Hex::new(MOON.q - 1, MOON.r);
    assert_eq!(hex.neighbours()[0], MOON);
    let from = hex.neighbours()[3];
    let unsurveyed = |game: &mut Game| game.clusters[1].surveyed_by.clear();

    // Seat 1's Explorer escapes onto the moon, and surveys it for everyone.
    let mut game = moving_table();
    unsurveyed(&mut game);
    game.players[1].resources.energy = 1;
    place(&mut game, hex, 1, units(0, 1, 1));
    place(&mut game, from, 0, FLEET);
    make_move(&mut game, "move-1", from, FLEET, hex);
    game.choose(
        1,
        &Choice::Escape {
            to: MOON,
            explorers: 1,
        },
    )
    .unwrap();
    assert_eq!(game.clusters[1].surveyed_by, [0, 1]);

    // Seat 0's Fleet, with its own hex taken, retreats onto the moon and surveys it.
    let mut game = moving_table();
    unsurveyed(&mut game);
    place(&mut game, hex, 1, FLEET);
    place(&mut game, from, 0, FLEET);
    make_move(&mut game, "move-1", from, FLEET, hex);
    place(&mut game, from, 1, EXPLORER);
    volley(&mut game, Screen, Screen);
    volley(&mut game, Screen, Screen);
    volley(&mut game, Flank, Flank);
    assert_eq!(outcome(&game), (Outcome::Retreated(MOON), None));
    assert_eq!(game.clusters[1].surveyed_by, [0, 1]);
}

#[test]
fn a_battle_ends_when_either_side_has_no_pieces_left() {
    // A Fleet against a lone Explorer: the first volley ends it. Destroying only an
    // Explorer is no decisive victory.
    let mut game = battle(FLEET, EXPLORER);
    assert_eq!(left(&game, Role::Defender), [(Explorer, 1)]);
    volley(&mut game, Fire, Screen);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, None));
    assert_eq!(game.battle, None);

    // An Explorer against a Fleet: the attackers are gone.
    let mut game = moving_table();
    game.players[0].resources.energy = 0;
    place(&mut game, SPACE, 1, FLEET);
    // It stands on the hex already, and stays to fight.
    place(&mut game, SPACE, 0, EXPLORER);
    make_move(&mut game, "move-1", SPACE, EXPLORER, SPACE);
    // It has no Energy to escape with.
    assert_eq!(game.battle().stage, Stage::Volleys);
    volley(&mut game, Fire, Fire);
    assert_eq!(outcome(&game), (Outcome::AttackersGone, None));
}

#[test]
fn a_battle_nobody_can_fire_in_ends_without_a_volley() {
    step_says(
        StepKind::Escapes,
        "If neither side has a Fleet or a Shipyard, nothing can be hit, and the battle ends without a volley too",
    );
    // A Settler against a Settler, on one hex already: the attacker leaves.
    let mut game = moving_table();
    place(&mut game, SPACE, 1, SETTLER);
    place(&mut game, SPACE, 0, SETTLER);
    make_move(&mut game, "move-1", SPACE, SETTLER, SPACE);
    let (Outcome::Retreated(to), None) = outcome(&game) else {
        panic!("the attacker retreats");
    };
    assert_eq!(distance(SPACE, to), 1);
    assert_eq!(game.units(to, 0), SETTLER);
    assert_eq!(game.units(SPACE, 1), SETTLER);

    // One each beside a Fleet: once the last Fleets are gone, so is the battle.
    let mut game = battle(ESCORTED, ESCORTED);
    volley(&mut game, Fire, Fire);
    assert_eq!(outcome(&game), (Outcome::Retreated(NEAR), None));
    assert_eq!(game.units(NEAR, 0), SETTLER);
}

#[test]
fn a_defending_shipyard_fights_and_once_destroyed_clears_its_hex() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Battle,
        &format!(
            "A defending Shipyard fights too: it counts as one more Fleet, with {} hull",
            n.shipyard_hull
        ),
    );
    step_says(
        StepKind::Losses,
        "Destroying a Shipyard is the only way a battle changes who owns a hex: remove it and clear its hex's owner, even if both sides were wiped out",
    );
    step_says(
        StepKind::Losses,
        "a damaged Shipyard that survives keeps its owner",
    );
    // Seat 1 holds the world and a Shipyard beside its Colony; seat 0's Fleet
    // arrives from outside the world.
    let mut game = moving_table();
    let yard = CENTER.neighbours()[0];
    own(&mut game, CENTER, 1, true, None);
    own(&mut game, yard, 1, false, Some(Building::Shipyard));
    let outside = Hex::new(2, 0);
    assert!(game.site(outside).is_none());
    place(&mut game, outside, 0, FLEET);
    make_move(&mut game, "move-1", outside, FLEET, yard);
    assert_eq!(left(&game, Role::Defender), [(Shipyard, 3)]);

    // Your Screen deals 1 and blocks all 3 hits of its Fire: damaged, it keeps its
    // owner.
    volley(&mut game, Screen, Fire);
    assert_eq!(left(&game, Role::Defender), [(Shipyard, 2)]);
    assert_eq!(left(&game, Role::Attacker), [(Fleet, 3)]);
    assert_eq!(game.site(yard).unwrap().owner, Some(1));
    volley(&mut game, Screen, Fire);
    assert_eq!(left(&game, Role::Defender), [(Shipyard, 1)]);
    volley(&mut game, Fire, Fire);
    assert_eq!(outcome(&game), (Outcome::AttackersGone, None));
    let site = game.site(yard).unwrap();
    assert_eq!((site.owner, site.building), (None, None));
    assert_eq!(
        game.site(CENTER).unwrap().owner,
        Some(1),
        "the Colony keeps its owner"
    );
    assert_eq!(game.units(yard, 0), Units::default());
}

#[test]
fn a_commissioned_unit_attacks_with_your_other_units_and_your_shipyard_sits_out() {
    step_says(
        StepKind::Battle,
        "A commissioned unit attacks with your other units there",
    );
    step_says(
        StepKind::Battle,
        "your own Shipyard sits out an attack you make from it",
    );
    let (mut game, yard) = shipyard();
    place(&mut game, yard, 0, SETTLER);
    place(&mut game, yard, 1, FLEET);
    play(&mut game, OrderKind::CommissionFleet, yard);
    // The new Fleet and the Settler; no Shipyard.
    assert_eq!(left(&game, Role::Attacker), [(Fleet, 3), (Settler, 1)]);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 3)]);
    assert_eq!(
        game.round.actions_taken, 0,
        "the order completes after the battle"
    );
    // Two Screens block all; then your Flank bypasses a Screen, which deals 1.
    volley(&mut game, Screen, Screen);
    volley(&mut game, Flank, Screen);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    assert_eq!(game.units(yard, 0), units(1, 0, 1));
    assert_eq!(game.round.actions_taken, 1);
    assert_eq!(game.round.active, 0);
}

#[test]
fn every_unit_you_have_on_the_hex_attacks() {
    step_says(
        StepKind::Battle,
        "All your units on the hex attack, not only those the Move took",
    );
    // Two of your Fleets and a Settler share a hex with an enemy Fleet; one Fleet
    // stays with a Move that has no movement.
    let mut game = moving_table();
    place(&mut game, SPACE, 0, units(1, 0, 2));
    place(&mut game, SPACE, 1, FLEET);
    make_move(&mut game, "move-1", SPACE, FLEET, SPACE);
    assert_eq!(
        left(&game, Role::Attacker),
        [(Fleet, 3), (Fleet, 3), (Settler, 1)]
    );
    // And a Fleet that joins one already there attacks with it.
    let mut game = moving_table();
    place(&mut game, SPACE, 0, FLEET);
    place(&mut game, SPACE, 1, FLEET);
    let game = attack(&mut game, FLEET);
    assert_eq!(left(&game, Role::Attacker), [(Fleet, 3), (Fleet, 3)]);
}

#[test]
fn only_one_faction_defends() {
    step_says(
        StepKind::Battle,
        "If more than one other faction is on the hex, only one defends: the one in the earliest seat with units there or, with none, the Shipyard's owner. Any other faction's Shipyard sits the battle out",
    );
    // Three seats. Seat 1 moves onto a hex where seats 0 and 2 have Fleets: seat 0,
    // the earliest, defends, though seat 2 comes next in turn order.
    let mut game = moving_table();
    game.players.push(game.players[1].clone());
    hold(&mut game, 1, Card::Move, "move-9");
    game.round.active = 1;
    for seat in [0, 2] {
        place(&mut game, SPACE, seat, FLEET);
    }
    place(&mut game, NEAR, 1, FLEET);
    let play = game
        .legal_orders(1)
        .into_iter()
        .find(|p| p.card == "move-9" && p.hex == SPACE)
        .unwrap();
    game.play(1, &play).unwrap();
    let battle = game.battle();
    assert_eq!((battle.attacker.seat, battle.defender.seat), (1, 0));
    assert_eq!(left(&game, Role::Defender), [(Fleet, 3)]);

    // Seat 0 attacks seat 2's Shipyard, where seat 1 has a Fleet: seat 1 defends,
    // and the Shipyard sits the battle out.
    let mut game = moving_table();
    game.players.push(game.players[1].clone());
    let yard = CENTER.neighbours()[0];
    own(&mut game, yard, 2, false, Some(Building::Shipyard));
    place(&mut game, yard, 1, FLEET);
    let outside = Hex::new(2, 0);
    place(&mut game, outside, 0, fleets(2));
    make_move(&mut game, "move-1", outside, fleets(2), yard);
    assert_eq!(game.battle().defender.seat, 1);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 3)]);
    for _ in 0..2 {
        volley(&mut game, Fire, Screen);
    }
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    assert_eq!(game.site(yard).unwrap().owner, Some(2), "untouched");
}

#[test]
fn after_a_constructs_battle_your_turn_goes_on() {
    step_says(
        StepKind::Battle,
        "a Move ends the turn; a Construct counts as one action, and your turn goes on as after any other order",
    );
    let (mut game, yard) = shipyard();
    place(&mut game, yard, 1, SETTLER);
    hold(&mut game, 0, Card::Construct, "construct-2");
    hold(&mut game, 0, Card::Construct, "construct-3");
    play(&mut game, OrderKind::CommissionFleet, yard);
    // 3 hits on the Settler, which no Fleet's Screen covers.
    volley(&mut game, Fire, Screen);
    assert_eq!(outcome(&game).0, Outcome::AttackerWon);
    // One action taken, and the turn is still yours: another Construct, then another.
    assert_eq!((game.round.active, game.round.actions_taken), (0, 1));
    play(&mut game, OrderKind::BuildHarvester, CENTER.neighbours()[1]);
    play(&mut game, OrderKind::BuildHarvester, CENTER.neighbours()[2]);
    assert_eq!((game.round.active, game.round.actions_taken), (0, 3));
}

#[test]
fn a_shipyard_built_beside_enemy_ships_is_attacked_at_once() {
    says(
        OrderKind::BuildShipyard,
        "If enemy ships are on the hex, they attack the new Shipyard at once, and it defends with your units there. If more than one other faction has ships there, only the one in the earliest seat attacks.",
    );
    step_says(
        StepKind::Battle,
        "or when a Shipyard is built on a hex with enemy ships on it",
    );
    step_says(
        StepKind::Battle,
        "A Shipyard you build is attacked instead: the faction in the earliest seat with ships there attacks it, and it defends with your units there",
    );
    // Three seats. Seat 0 holds the world and has a Fleet on an empty hex of it,
    // where seats 1 and 2 have a Fleet each. Seat 0 builds a Shipyard there.
    let mut game = table();
    game.players.push(game.players[1].clone());
    let hex = CENTER.neighbours()[0];
    own(&mut game, CENTER, 0, true, None);
    for seat in [0, 1, 2] {
        place(&mut game, hex, seat, FLEET);
    }
    play(&mut game, OrderKind::BuildShipyard, hex);
    assert_eq!(paid(&game), cost(OrderKind::BuildShipyard));
    let battle = game.battle();
    assert_eq!(
        (battle.attacker.seat, battle.defender.seat, battle.origin),
        (1, 0, hex),
        "seat 1, the earliest other seat, attacks from the hex"
    );
    assert_eq!(left(&game, Role::Attacker), [(Fleet, 3)]);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 3), (Shipyard, 3)]);
    assert_eq!(
        game.round.actions_taken, 0,
        "the order completes after the battle"
    );
    // 1 hit on your Fleet; 6 x 2 past the Screen on the attacking Fleet, as the
    // Shipyard counts too.
    for (seat, tactic) in [(1, Screen), (0, Flank)] {
        assert_eq!(game.battle_actor(), Some(seat));
        commit(&mut game, seat, tactic);
    }
    assert_eq!(outcome(&game), (Outcome::AttackersGone, Some(0)));
    assert_eq!(game.units(hex, 0), FLEET);
    assert_eq!(game.units(hex, 1), Units::default());
    assert_eq!(game.units(hex, 2), FLEET, "seat 2 sits the battle out");
    let site = game.site(hex).unwrap();
    assert_eq!(
        (site.owner, site.building),
        (Some(0), Some(Building::Shipyard))
    );
    assert_eq!((game.round.active, game.round.actions_taken), (0, 1));
}

#[test]
fn explorers_may_escape_a_battle_for_energy() {
    let n = Ruleset::standard().numbers;
    decision_says(
        DecisionKind::Escape,
        &format!(
            "may move some or all of its Explorers to one adjacent hex on the map free of enemy ships and Shipyards, paying {} Energy per Explorer",
            n.escape_cost
        ),
    );
    step_says(
        StepKind::Escapes,
        "Before the first volley, the attacker and then the defender may escape with Explorers; a side is asked only when an escape is open to it",
    );
    step_says(StepKind::DecisiveVictory, "and none escaped or retreated");
    // Seat 1 defends with a Fleet and two Explorers and holds the Energy for one
    // escape; seat 0 holds one hex beside the battle.
    let defenders = units(0, 2, 1);
    let mut game = moving_table();
    let held = SPACE.neighbours()[0];
    assert_ne!(held, NEAR);
    place(&mut game, held, 0, EXPLORER);
    place(&mut game, SPACE, 1, defenders);
    game.players[1].resources = Resources::FREE.energy(n.escape_cost);
    let mut game = attack(&mut game, fleets(3));

    // The attacker has no Explorer to escape with, so the defender decides: stay, or
    // one Explorer, all its Energy pays for, to any neighbour seat 0 does not hold.
    assert_eq!(game.battle_actor(), Some(1));
    let mut expected: Vec<Choice> = SPACE
        .neighbours()
        .into_iter()
        .filter(|&to| to != held)
        .map(|to| Choice::Escape { to, explorers: 1 })
        .collect();
    expected.push(Choice::Stay);
    let mut legal = game.legal_choices(1);
    legal.sort();
    expected.sort();
    assert_eq!(legal, expected);
    let mut stayed = game.clone();

    game.choose(
        1,
        &Choice::Escape {
            to: NEAR,
            explorers: 1,
        },
    )
    .unwrap();
    assert_eq!(game.players[1].resources.energy, 0);
    assert_eq!(game.units(NEAR, 1), EXPLORER);
    assert_eq!(game.units(SPACE, 1), units(0, 1, 1));
    assert_eq!(game.battle().stage, Stage::Volleys);
    // 9 - 4 hits: the Fleet and the Explorer left behind are destroyed, but one
    // escaped, so the victory is not decisive.
    volley(&mut game, Fire, Screen);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, None));

    // Had the Explorers stayed, 9 hits against Fire would have destroyed all three:
    // decisive.
    stayed.choose(1, &Choice::Stay).unwrap();
    volley(&mut stayed, Fire, Fire);
    assert_eq!(outcome(&stayed), (Outcome::AttackerWon, Some(0)));
}

#[test]
fn a_decisive_victory_needs_an_opposing_fleet_and_a_survivor() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::DecisiveVictory,
        &format!("Your side scores {} permanent Prestige", n.victory_prestige),
    );
    step_says(
        StepKind::DecisiveVictory,
        "nobody does if both sides are wiped out. Destroying only Settlers, Explorers or a Shipyard scores nothing",
    );
    // Only a Settler destroyed: no decisive victory.
    let mut game = battle(fleets(2), SETTLER);
    volley(&mut game, Fire, Screen);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, None));
    assert_eq!(game.players[0].combat_victories, 0);

    // Both wiped out: nobody scores. Two Fleets, damaged to 1 hull left, attack one
    // Fleet with 1 hull left.
    let mut game = battle(fleets(2), FLEET);
    for role in Role::BOTH {
        for piece in &mut game.battle_mut().side_mut(role).pieces {
            piece.damage = n.fleet_hull - 1;
        }
    }
    volley(&mut game, Fire, Fire);
    assert_eq!(outcome(&game), (Outcome::AttackersGone, None));
}

#[test]
fn each_side_draws_four_tactics_from_its_battle_deck() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    let [fire, screen, flank] = [Fire, Screen, Flank].map(|kind| rules.tactic(kind));
    tactic_says(
        Fire,
        &format!(
            "Deal {} hits per Fleet. Every battle deck holds {}",
            fire.attack, fire.copies
        ),
    );
    tactic_says(
        Screen,
        &format!(
            "Block {} hits and deal {} hit per Fleet. Every battle deck holds {}",
            screen.shield, screen.attack, screen.copies
        ),
    );
    tactic_says(
        Flank,
        &format!(
            "Deal {} hits per Fleet if the opponent plays Defensive Screen, which does not block them; otherwise none. Every battle deck holds {}",
            flank.attack, flank.copies
        ),
    );
    step_says(
        StepKind::Battle,
        &format!(
            "the basic tactics, plus one for each military card it owns. As the battle begins, each side secretly draws {} of its cards",
            n.battle_draw
        ),
    );
    step_says(
        StepKind::Battle,
        &format!(
            "If fewer than {} are left to draw, every card it has played is shuffled back in first",
            n.battle_draw
        ),
    );
    decision_says(DecisionKind::Commit, "Each tactic is used once in a battle");
    step_says(
        StepKind::BattleEnd,
        "The tactics played go to their factions' battle discards, and those drawn but not played go back into the deck",
    );
    let (torpedo, lance) = (TacticKind::TorpedoSpread, TacticKind::PhaseLance);
    let mut game = moving_table();
    game.players[0].military = vec![torpedo, torpedo, lance];
    let six = [Fire, Fire, Screen, Screen, Flank, Flank];
    assert_eq!(game.battle_deck(1), six);
    let nine = [
        Fire, Fire, Screen, Screen, Flank, Flank, torpedo, torpedo, lance,
    ];
    assert_eq!(game.battle_deck(0), nine);
    // Only four are left to draw: exactly those are drawn.
    game.players[0].battle_discard = vec![Fire, Screen, Flank, Fire, torpedo];
    assert_eq!(game.battle_pile(0), [Screen, Flank, torpedo, lance]);
    // Three are left: the whole deck is shuffled first.
    game.players[1].battle_discard = vec![Flank, Fire, Flank];
    assert_eq!(game.battle_pile(1), [Fire, Screen, Screen]);
    place(&mut game, SPACE, 1, FLEET);
    let mut game = attack(&mut game, FLEET);
    assert_eq!(
        game.tactics_left(Role::Attacker),
        [Screen, Flank, torpedo, lance]
    );
    assert_eq!(game.players[0].battle_discard.len(), 5);
    let drew: u32 = game.battle().defender.tactics.values().sum();
    assert_eq!(drew, n.battle_draw);
    assert!(game.players[1].battle_discard.is_empty());
    let mut legal = game.legal_choices(0);
    legal.sort();
    assert_eq!(legal, [Screen, Flank, torpedo, lance].map(Choice::Commit));

    // Either side commits first, and each tactic once.
    draw_instead(&mut game, Role::Defender, &[Screen, Screen, Flank, Fire]);
    game.choose(1, &Choice::Commit(Screen)).unwrap();
    assert!(game.legal_choices(1).is_empty());
    assert_eq!(game.battle().volleys, 0);
    // Torpedo Spread: 6 - 4 = 2 hits, and the Screen deals 1.
    game.choose(0, &Choice::Commit(torpedo)).unwrap();
    assert_eq!(game.battle().volleys, 1);
    assert!(!game.legal_choices(0).contains(&Choice::Commit(torpedo)));
    volley(&mut game, lance, Fire);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    // What was played waits in the discard; what was not is left to draw.
    assert_eq!(game.battle_pile(0), [Screen, Flank]);
    assert_eq!(game.players[1].battle_discard, [Fire, Screen]);
}

#[test]
fn a_tactic_eclipse_regalia_took_goes_back_to_its_owners_discard() {
    let eclipse = [(0, Relic::EclipseRegalia, "eclipse-1")];
    let mut game = relic_battle(fleets(2), FLEET, &eclipse);
    draw_instead(&mut game, Role::Attacker, &[Fire, Screen, Screen, Flank]);
    draw_instead(&mut game, Role::Defender, &[Fire, Fire, Screen, Flank]);
    let card = "eclipse-1".into();
    game.choose(0, &Choice::Eclipse { card }).unwrap();
    game.choose(0, &Choice::Take(Fire)).unwrap();
    // Two Fires: the first is seat 0's own, the second the one it took. Each deals 2
    // past the Screen, then 6 against no block.
    game.choose(0, &Choice::Commit(Fire)).unwrap();
    game.choose(1, &Choice::Commit(Screen)).unwrap();
    game.choose(0, &Choice::Commit(Fire)).unwrap();
    game.choose(1, &Choice::Commit(Flank)).unwrap();
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    assert_eq!(game.players[0].battle_discard, [Fire]);
    let mut theirs = game.players[1].battle_discard.clone();
    theirs.sort();
    assert_eq!(theirs, [Fire, Screen, Flank]);
}

#[test]
fn flanking_maneuver_bypasses_only_a_defensive_screen() {
    // Against a Screen: 6 x 1, unblocked.
    let mut game = battle(FLEET, FLEET);
    volley(&mut game, Flank, Screen);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    // Against any other card, blocking or not: nothing.
    for other in [Fire, TacticKind::DeflectorGrid] {
        let mut game = battle(fleets(2), FLEET);
        volley(&mut game, Flank, other);
        assert_eq!(left(&game, Role::Defender), [(Fleet, 3)], "{other:?}");
    }
}

#[test]
fn military_tactics_pierce_shields_strike_first_and_score_prestige() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    let (lance, doctrine) = (
        rules.tactic(TacticKind::PhaseLance),
        rules.tactic(TacticKind::VictoryDoctrine),
    );
    tactic_says(
        TacticKind::PhaseLance,
        &format!(
            "Strikes first. Deal {} hits per Fleet that ignore shields",
            lance.attack
        ),
    );
    tactic_says(
        TacticKind::VictoryDoctrine,
        &format!(
            "Gain {} more Prestige for a decisive victory",
            doctrine.prestige
        ),
    );
    step_says(
        StepKind::Volley,
        "Then its hits land before the opponent's, and Fleets they destroy do not fire, though the opponent's tactic still blocks in full",
    );
    let mut game = moving_table();
    game.players[0].military = vec![TacticKind::PhaseLance, TacticKind::VictoryDoctrine];
    place(&mut game, SPACE, 1, FLEET);
    let mut game = attack(&mut game, fleets(2));
    // Phase Lance: 4 x 2 hits, and the Screen prevents none of them.
    volley(&mut game, TacticKind::PhaseLance, Screen);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    assert_eq!(
        game.players[0].card_prestige, 0,
        "Victory Doctrine was not played"
    );

    let mut game = moving_table();
    game.players[0].military = vec![TacticKind::VictoryDoctrine];
    place(&mut game, SPACE, 1, FLEET);
    let mut game = attack(&mut game, fleets(2));
    volley(&mut game, TacticKind::VictoryDoctrine, Fire);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    assert_eq!(game.players[0].combat_victories, 1);
    assert_eq!(game.players[0].card_prestige, doctrine.prestige);
    assert_eq!(game.combat_prestige(0), n.victory_prestige);

    // The rulebook's example: two Fleets' Nova Barrage sinks all three that play
    // Concentrated Fire before they fire. Against Screens it is blocked in full.
    let nova = TacticKind::NovaBarrage;
    let mut game = battle(fleets(2), fleets(3));
    volley(&mut game, nova, Fire);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    assert_eq!(game.units(SPACE, 0), fleets(2));
    let mut game = battle(fleets(2), fleets(3));
    volley(&mut game, nova, Screen);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 3); 3]);
    assert_eq!(left(&game, Role::Attacker), [(Fleet, 3)]);
    // Four of five defenders sunk: only the one left fires. When both sides strike
    // first, both land.
    let mut game = battle(fleets(2), fleets(5));
    volley(&mut game, nova, Fire);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 3)]);
    assert_eq!(left(&game, Role::Attacker), [(Fleet, 3)]);
    let mut game = battle(FLEET, FLEET);
    volley(&mut game, nova, nova);
    assert_eq!(outcome(&game), (Outcome::AttackersGone, None));
}

#[test]
fn a_full_ring_around_a_world_scores_while_you_hold_the_colony() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::Terraform,
        &format!(
            "Close a full ring of hexes around a world in your Colony and it scores {} Prestige while you hold that Colony",
            n.ring_prestige
        ),
    );
    says(
        OrderKind::Terraform,
        "Every space of a ring on the board, moons included, must be a hex added to that world. Spaces off the board do not count.",
    );
    assert_eq!(tile("Each full ring"), n.ring_prestige);
    let mut game = table();
    own(&mut game, CENTER, 0, true, None);
    let ring = game.rings_around(CENTER)[0].clone();
    assert_eq!(ring.len(), 12);
    // At the edge of the map, only the seven spaces on it count.
    let home = Hex::new(1 - n.board_radius as i32, 0);
    assert_eq!(game.rings_around(home)[0].len(), 7);
    let (gap, rest) = ring.split_last().unwrap();
    let filler = game.sites[&CENTER.neighbours()[0]].clone();
    for &hex in rest {
        game.sites.insert(hex, filler.clone());
    }
    assert_eq!(game.prestige(0), n.colony_prestige, "one space short");
    // A moon in the last space leaves a gap until it is terraformed.
    let mut moon = game.clone();
    let site = moon.sites.remove(&MOON).unwrap();
    moon.sites.insert(*gap, site);
    moon.clusters[1].center = *gap;
    assert_eq!(moon.full_rings(0), 0);
    moon.terraform(*gap, 0, Resource::Life);
    assert_eq!(moon.full_rings(0), 1);
    // Closed, it scores, and goes with the Colony to its captor.
    game.sites.insert(*gap, filler);
    assert_eq!(game.prestige(0), n.colony_prestige + n.ring_prestige);
    game.sites.get_mut(&CENTER).unwrap().owner = Some(1);
    assert_eq!(game.prestige(0), 0);
    assert_eq!(game.prestige(1), n.colony_prestige + n.ring_prestige);
}

// Battle relics.

/// [`moving_table`] where seat 1 defends `defenders` on [`SPACE`], each seat holds
/// the relics given, and seat 0 attacks with `attackers` from [`NEAR`].
fn relic_battle(attackers: Units, defenders: Units, relics: &[(usize, Relic, &str)]) -> Game {
    let mut game = moving_table();
    place(&mut game, SPACE, 1, defenders);
    for &(seat, relic, id) in relics {
        game.players[seat].hand.push(relic_card(relic, id));
    }
    attack(&mut game, attackers)
}

fn choices(game: &Game, seat: usize) -> BTreeSet<Choice> {
    game.legal_choices(seat).into_iter().collect()
}

#[test]
fn the_opening_window_comes_before_the_escapes() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Opening,
        "Before the escapes, the attacker and then the defender may play opening relics from their regular hand, one after another, or carry on.",
    );
    step_says(
        StepKind::Opening,
        "once it carries on, or has none to play, its window is closed for the rest of the battle",
    );
    step_says(
        StepKind::Opening,
        "Once both windows close, if either side has no pieces left, the battle ends without a volley; otherwise the escapes begin.",
    );
    decision_says(
        DecisionKind::CarryOn,
        "It keeps its cards, and its window closes for the battle.",
    );
    decision_says(
        DecisionKind::EclipseRegalia,
        "play it to look at the tactics the enemy drew, and take one of them for this battle",
    );
    decision_says(
        DecisionKind::TakeTactic,
        "Only your side may commit it this battle, and it returns after the battle",
    );
    decision_says(
        DecisionKind::HorizonSailInDefense,
        &format!(
            "to the battle hex from up to {} hexes away by ordinary hex distance",
            n.horizon_reach
        ),
    );
    // With no relic to play, the window closes at once.
    let game = battle(units(0, 0, 1), units(0, 0, 1));
    assert_eq!(game.battle().stage, Stage::Volleys);

    // Seat 0 attacks holding Crown and Eclipse; seat 1 defends holding Horizon Sail,
    // with a Fleet at its reach and one beyond it.
    let reach = n.horizon_reach as i32;
    let afar = Hex::new(SPACE.q + reach, SPACE.r);
    let beyond = Hex::new(SPACE.q - reach - 1, SPACE.r);
    let mut game = moving_table();
    place(&mut game, SPACE, 1, units(1, 0, 2));
    place(&mut game, afar, 1, units(0, 0, 1));
    place(&mut game, beyond, 1, units(0, 0, 1));
    game.players[0]
        .hand
        .push(relic_card(Relic::CrownOfTheUsurper, "crown-1"));
    game.players[0]
        .hand
        .push(relic_card(Relic::EclipseRegalia, "eclipse-1"));
    game.players[1]
        .hand
        .push(relic_card(Relic::HorizonSail, "sail-1"));
    let mut game = attack(&mut game, units(0, 0, 2));
    assert_eq!(game.battle().stage, Stage::Opening);
    assert_eq!(game.battle_actor(), Some(0), "the attacker first");
    let crown = Choice::Crown {
        card: "crown-1".into(),
    };
    let open = choices(&game, 0);
    assert!(open.contains(&Choice::CarryOn) && open.contains(&crown));
    let eclipse = Choice::Eclipse {
        card: "eclipse-1".into(),
    };
    assert!(open.contains(&eclipse));
    assert!(game.legal_choices(1).is_empty(), "the defender waits");

    // Crown: one of the enemy's Fleets fights for seat 0.
    game.choose(0, &crown).unwrap();
    assert_eq!(left(&game, Role::Attacker), [(Fleet, n.fleet_hull); 3]);
    assert_eq!(
        (game.units(SPACE, 0).fleet, game.units(SPACE, 1).fleet),
        (3, 1)
    );
    assert_eq!(ids(&game.players[0].in_play), ["move-1", "crown-1"]);
    // Eclipse: seat 0 sees what the enemy drew, and must take one of them before the
    // battle goes on. A Concentrated Fire changes sides.
    draw_instead(&mut game, Role::Attacker, &[Screen, Screen, Flank, Fire]);
    draw_instead(&mut game, Role::Defender, &[Flank, Fire, Fire, Screen]);
    game.choose(0, &eclipse).unwrap();
    assert!(game.battle().attacker.seen && !game.battle().defender.seen);
    assert_eq!(game.battle_actor(), Some(0));
    assert_eq!(
        choices(&game, 0),
        BTreeSet::from([Fire, Screen, Flank].map(Choice::Take))
    );
    assert!(game.legal_choices(1).is_empty(), "the defender still waits");
    let fire = |game: &Game, role| game.battle().side(role).tactics[&Fire];
    game.choose(0, &Choice::Take(Fire)).unwrap();
    assert_eq!(fire(&game, Role::Attacker), 2);
    assert_eq!(fire(&game, Role::Defender), 1);

    // Nothing left to play closes the attacker's window: the defender may summon the
    // Fleet within reach, never the one beyond it.
    assert_eq!(game.battle_actor(), Some(1));
    let reinforce = Choice::Reinforce {
        card: "sail-1".into(),
        from: afar,
        units: units(0, 0, 1),
    };
    let open = choices(&game, 1);
    assert!(open.contains(&reinforce));
    assert!(
        !open
            .iter()
            .any(|c| matches!(c, Choice::Reinforce { from, .. } if *from == beyond))
    );
    game.choose(1, &reinforce).unwrap();
    assert_eq!(game.units(SPACE, 1), units(1, 0, 2));
    assert_eq!(game.units(afar, 1), Units::default());
    assert_eq!(
        left(&game, Role::Defender),
        [
            (Fleet, n.fleet_hull),
            (Fleet, n.fleet_hull),
            (Settler, n.settler_hull)
        ]
    );
    // Both windows are closed, and there is nothing to escape with.
    assert_eq!(game.battle().stage, Stage::Volleys);

    // An attacker holding Horizon Sail has nothing to play with it, even with a
    // Fleet in reach.
    let mut game = moving_table();
    place(&mut game, SPACE, 1, units(0, 0, 1));
    place(&mut game, afar, 0, units(0, 0, 1));
    game.players[0]
        .hand
        .push(relic_card(Relic::HorizonSail, "sail-1"));
    let game = attack(&mut game, units(0, 0, 1));
    assert_eq!(game.battle().stage, Stage::Volleys);
}

#[test]
fn crown_of_the_usurper_needs_an_enemy_fleet_and_room_for_it() {
    let n = Ruleset::standard().numbers;
    decision_says(
        DecisionKind::CrownOfTheUsurper,
        &format!(
            "You need fewer than {} of your Fleets on the battle hex. Taking it earns no Prestige.",
            n.fleets_per_hex
        ),
    );
    let crowned = |game: &Game| {
        choices(game, 0)
            .iter()
            .any(|c| matches!(c, Choice::Crown { .. }))
    };
    let crown = [(0, Relic::CrownOfTheUsurper, "crown-1")];
    // No enemy Fleet to take.
    assert!(!crowned(&relic_battle(
        units(0, 0, 1),
        units(1, 0, 0),
        &crown
    )));
    // No room on the hex.
    let full = units(0, 0, n.fleets_per_hex);
    assert!(!crowned(&relic_battle(full, units(0, 0, 1), &crown)));
    let one_short = units(0, 0, n.fleets_per_hex - 1);
    assert!(crowned(&relic_battle(one_short, units(0, 0, 1), &crown)));
    // Fleets elsewhere on the map never count.
    let mut game = moving_table();
    place(&mut game, FAR, 0, units(0, 0, 30));
    place(&mut game, SPACE, 1, units(0, 0, 1));
    game.players[0]
        .hand
        .push(relic_card(Relic::CrownOfTheUsurper, "crown-1"));
    assert!(crowned(&attack(&mut game, units(0, 0, 1))));

    // Taking the enemy's last unit ends the battle once both windows close, with no
    // volley and no Prestige.
    let mut game = relic_battle(units(0, 0, 1), units(0, 0, 1), &crown);
    game.choose(
        0,
        &Choice::Crown {
            card: "crown-1".into(),
        },
    )
    .unwrap();
    assert_eq!(outcome(&game), (Outcome::AttackerWon, None));
    assert_eq!(game.units(SPACE, 0).fleet, 2);
    assert_eq!(game.players[0].combat_victories, 0);
}

#[test]
fn after_a_crown_a_decisive_victory_needs_an_enemy_fleet_that_remains() {
    decision_says(
        DecisionKind::CrownOfTheUsurper,
        "Destroying every enemy unit that remains still earns a decisive victory if one of them is a Fleet.",
    );
    assert!(RULEBOOK.contains(
        "A Destroyer you take with Crown of the Usurper no longer counts as the enemy’s for a decisive victory"
    ));
    let crown = [(0, Relic::CrownOfTheUsurper, "crown-1")];
    let take = |game: &mut Game| {
        let card = "crown-1".into();
        game.choose(0, &Choice::Crown { card }).unwrap();
    };
    // Two Fleets take the defender's only Fleet, then destroy its Settler: no
    // decisive victory.
    let mut game = relic_battle(units(0, 0, 2), units(1, 0, 1), &crown);
    take(&mut game);
    volley(&mut game, Fire, Fire);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, None));
    // Three take one of two, then destroy the other: a decisive victory.
    let mut game = relic_battle(units(0, 0, 3), units(0, 0, 2), &crown);
    take(&mut game);
    volley(&mut game, Fire, Fire);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
}

#[test]
fn war_song_and_the_silent_hour_are_played_before_a_tactic() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    decision_says(
        DecisionKind::WarSongOfTheHollowStars,
        "Before committing your tactic for a volley, play it to recover one tactic your side has used this battle, so you may commit it again.",
    );
    decision_says(
        DecisionKind::TheSilentHour,
        "your side takes no damage that volley, even from hits no tactic blocks or that land first, and attacks as usual",
    );
    step_says(
        StepKind::Volley,
        "A side The Silent Hour protects takes no damage.",
    );
    // Two Fleets that own Victory Doctrine attack four Fleets that own Phase Lance.
    let mut game = moving_table();
    game.players[0].military = vec![TacticKind::VictoryDoctrine];
    game.players[1].military = vec![TacticKind::PhaseLance];
    place(&mut game, SPACE, 1, units(0, 0, 4));
    game.players[0]
        .hand
        .push(relic_card(Relic::WarSongOfTheHollowStars, "song-1"));
    game.players[0]
        .hand
        .push(relic_card(Relic::TheSilentHour, "hour-1"));
    let mut game = attack(&mut game, units(0, 0, 2));
    let silence = Choice::Silence {
        card: "hour-1".into(),
    };
    // Nothing used yet: nothing to recover.
    assert!(
        !choices(&game, 0)
            .iter()
            .any(|c| matches!(c, Choice::WarSong { .. }))
    );
    assert!(choices(&game, 0).contains(&silence));
    game.choose(0, &silence).unwrap();
    assert!(!choices(&game, 0).contains(&silence), "once a volley");
    // Phase Lance strikes first and ignores shields; The Silent Hour still takes it
    // all, and both Fleets fire: 5 x 2 hits.
    volley(
        &mut game,
        TacticKind::VictoryDoctrine,
        TacticKind::PhaseLance,
    );
    assert_eq!(left(&game, Role::Attacker), [(Fleet, n.fleet_hull); 2]);
    assert_eq!(left(&game, Role::Defender), [(Fleet, 2)]);
    assert!(!game.battle().attacker.silent, "one volley only");
    // War-Song recovers Victory Doctrine, which then scores twice in the decisive
    // victory.
    let song = Choice::WarSong {
        card: "song-1".into(),
        tactic: TacticKind::VictoryDoctrine,
    };
    assert!(choices(&game, 0).contains(&song));
    game.choose(0, &song).unwrap();
    assert!(
        game.tactics_left(Role::Attacker)
            .contains(&TacticKind::VictoryDoctrine)
    );
    volley(&mut game, TacticKind::VictoryDoctrine, Screen);
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    let doctrine = rules.tactic(TacticKind::VictoryDoctrine).prestige;
    assert_eq!(game.players[0].card_prestige, 2 * doctrine);
    assert_eq!(
        ids(&game.players[0].in_play),
        ["move-1", "hour-1", "song-1"]
    );
}

#[test]
fn phoenix_crucible_rebuilds_lost_ships_after_the_battle() {
    let n = Ruleset::standard().numbers;
    decision_says(
        DecisionKind::PhoenixCrucible,
        "rebuild any or all of the ships your side lost in that battle, for free, at one of your Shipyards free of enemy ships",
    );
    decision_says(
        DecisionKind::PhoenixCrucible,
        "they bring no cards, and change neither the battle's outcome nor its score",
    );
    step_says(
        StepKind::Aftermath,
        "the attacker and then the defender may play Phoenix Crucible or carry on, before play resumes; a side is asked only when it can play it",
    );
    // Four Fleets destroy two defending Fleets and two Settlers; the defender holds
    // Phoenix Crucible and a Shipyard on the moon.
    let fight = |game: &mut Game| {
        own(game, MOON, 1, false, Some(Building::Shipyard));
        place(game, SPACE, 1, units(2, 0, 2));
        game.players[1]
            .hand
            .push(relic_card(Relic::PhoenixCrucible, "phoenix-1"));
        let mut game = attack(game, units(0, 0, 4));
        volley(&mut game, Fire, Fire);
        game
    };
    let mut game = fight(&mut moving_table());
    assert_eq!(game.battle().stage, Stage::Aftermath);
    assert_eq!(
        game.battle_actor(),
        Some(1),
        "the attacker has nothing to play"
    );
    let rebuilt: BTreeSet<Units> = choices(&game, 1)
        .into_iter()
        .filter_map(|c| match c {
            Choice::Phoenix { to, units, .. } if to == MOON => Some(units),
            _ => None,
        })
        .collect();
    let expected: BTreeSet<Units> = [
        (0, 1),
        (0, 2),
        (1, 0),
        (1, 1),
        (1, 2),
        (2, 0),
        (2, 1),
        (2, 2),
    ]
    .into_iter()
    .map(|(settler, fleet)| units(settler, 0, fleet))
    .collect();
    assert_eq!(rebuilt, expected, "any or all of what was lost");
    assert!(choices(&game, 1).contains(&Choice::CarryOn));
    game.choose(
        1,
        &Choice::Phoenix {
            card: "phoenix-1".into(),
            to: MOON,
            units: units(2, 0, 2),
        },
    )
    .unwrap();
    assert_eq!(game.units(MOON, 1), units(2, 0, 2));
    assert_eq!(outcome(&game), (Outcome::AttackerWon, Some(0)));
    assert_eq!(game.round.active, 1, "the Move's turn ended after it");
    assert!(
        game.players[1].discard.is_empty(),
        "no cards come with them"
    );

    // Unit limits apply: one short of the Settler limit elsewhere, one more fits.
    // Fleets have none, so both come back.
    let mut table = moving_table();
    place(&mut table, FAR, 1, units(n.settler_limit - 1, 0, 30));
    let game = fight(&mut table);
    let most = |unit: Unit| {
        choices(&game, 1)
            .into_iter()
            .filter_map(|c| match c {
                Choice::Phoenix { units, .. } => Some(unit.get(&units)),
                _ => None,
            })
            .max()
    };
    assert_eq!(most(Unit::Settler), Some(1));
    assert_eq!(most(Unit::Fleet), Some(2));
    // A Shipyard with enemy ships on it takes none.
    let mut table = moving_table();
    place(&mut table, MOON, 0, units(0, 0, 1));
    let game = fight(&mut table);
    assert!(game.battle.is_none(), "the window closed at once");
}

#[test]
fn phoenix_crucible_rebuilds_the_ships_destroyed_on_your_side() {
    decision_says(
        DecisionKind::PhoenixCrucible,
        "The ships your side lost are those destroyed fighting on it: a Fleet you took with Crown of the Usurper counts, and one taken from you does not.",
    );
    assert!(RULEBOOK.contains(
        "A Destroyer you took with Crown of the Usurper counts as yours, and one taken from you does not."
    ));
    let rebuilt = |game: &Game, seat| -> Vec<Units> {
        let mut units: Vec<Units> = choices(game, seat)
            .into_iter()
            .filter_map(|c| match c {
                Choice::Phoenix { units, .. } => Some(units),
                _ => None,
            })
            .collect();
        units.sort();
        units
    };
    let crown = Choice::Crown {
        card: "crown-1".into(),
    };
    // A Settler takes one of two Fleets, which is destroyed fighting for it beside
    // the other: the Settler's side lost one Fleet.
    let mut game = moving_table();
    own(&mut game, MOON, 0, false, Some(Building::Shipyard));
    place(&mut game, SPACE, 1, units(0, 0, 2));
    game.players[0]
        .hand
        .push(relic_card(Relic::CrownOfTheUsurper, "crown-1"));
    game.players[0]
        .hand
        .push(relic_card(Relic::PhoenixCrucible, "phoenix-1"));
    place(&mut game, SPACE, 0, SETTLER);
    make_move(&mut game, "move-1", SPACE, SETTLER, SPACE);
    game.choose(0, &crown).unwrap();
    volley(&mut game, Fire, Fire);
    assert_eq!(game.battle().stage, Stage::Aftermath);
    assert_eq!(rebuilt(&game, 0), [units(0, 0, 1)]);

    // Two Fleets take one of the defender's two and destroy the other: the
    // defender lost one Fleet, not two.
    let mut game = moving_table();
    own(&mut game, MOON, 1, false, Some(Building::Shipyard));
    place(&mut game, SPACE, 1, units(0, 0, 2));
    game.players[0]
        .hand
        .push(relic_card(Relic::CrownOfTheUsurper, "crown-1"));
    game.players[1]
        .hand
        .push(relic_card(Relic::PhoenixCrucible, "phoenix-1"));
    let mut game = attack(&mut game, units(0, 0, 2));
    game.choose(0, &crown).unwrap();
    volley(&mut game, Fire, Fire);
    assert_eq!(game.battle().stage, Stage::Aftermath);
    assert_eq!(rebuilt(&game, 1), [units(0, 0, 1)]);
}

// How to win.

/// Two more world centers, beside [`CENTER`] and [`FAR`], for [`scoring_table`].
const NORTH: Hex = Hex::new(0, -5);
const SOUTH: Hex = Hex::new(0, 5);

/// The two seats of [`table`], each with a deck to draw from, nobody scoring yet,
/// and two more unowned world centers.
fn scoring_table() -> Game {
    let mut game = table();
    for hex in [NORTH, SOUTH] {
        let cluster = game.clusters.len();
        game.clusters.push(Cluster {
            center: hex,
            moon: false,
            home: false,
            joined: None,
            surveyed_by: vec![0, 1],
            located_by: vec![],
        });
        let site = Site {
            cluster,
            ..game.sites[&FAR].clone()
        };
        game.sites.insert(hex, site);
    }
    for (seat, player) in game.players.iter_mut().enumerate() {
        player.resources = Resources::FREE;
        player.deck = (0..10)
            .map(|i| HeldCard {
                id: format!("deck-{seat}-{i}"),
                card: Card::Other,
            })
            .collect();
    }
    game
}

/// Both seats pass and finish Buy, which ends the round.
fn finish_round(game: &mut Game) {
    for seat in [0, 1] {
        give(game, seat, CommandKind::Pass);
        give(game, seat, CommandKind::FinishBuy);
    }
}

#[test]
fn prestige_counts_colonies_relics_decisive_victories_and_cards() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Victory,
        &format!(
            "Score Prestige: {} for each world in your Colonies and {} for each full ring around one while you hold them, which a capture takes to the captor; {} for each relic you excavate; {} for each decisive victory; and what cards print",
            n.colony_prestige, n.ring_prestige, n.excavation_prestige, n.victory_prestige
        ),
    );
    step_says(
        StepKind::Victory,
        "All of it but a Colony's is permanent. Nothing else scores.",
    );
    let mut game = scoring_table();
    own(&mut game, CENTER, 0, true, None);
    own(&mut game, FAR, 0, true, None);
    // A Harvester and a Shipyard score nothing.
    let [harvester, shipyard, ..] = CENTER.neighbours();
    own(&mut game, harvester, 0, false, Some(Building::Harvester));
    own(&mut game, shipyard, 0, false, Some(Building::Shipyard));
    let player = &mut game.players[0];
    player.relics_excavated = 3;
    player.combat_victories = 2;
    player.card_prestige = 5;
    let permanent = 3 * n.excavation_prestige + 2 * n.victory_prestige + 5;
    assert_eq!(game.prestige(0), 2 * n.colony_prestige + permanent);
    assert_eq!(game.prestige(1), 0);

    // A Colony's Prestige goes with it to its captor; the rest stays.
    let mut captured = game.clone();
    captured.sites.get_mut(&FAR).unwrap().owner = Some(1);
    assert_eq!(captured.prestige(0), n.colony_prestige + permanent);
    assert_eq!(captured.prestige(1), n.colony_prestige);

    // Rules #victory's road to the target: five Colonies, three relics, two
    // decisive victories and a Dyson Lattice.
    let dyson = Ruleset::standard()
        .design(DesignKind::DysonLattice)
        .prestige;
    let road = 5 * n.colony_prestige + 3 * n.excavation_prestige + 2 * n.victory_prestige + dyson;
    assert_eq!(road, n.victory_target);
}

#[test]
fn genesis_charter_scores_for_a_colony_it_captures_too() {
    let Gives::Colonize { prestige, .. } = gives(DesignKind::GenesisCharter) else {
        panic!("Genesis Charter colonizes")
    };
    step_says(
        StepKind::Victory,
        "Genesis Charter's for each Colony it founds or captures",
    );
    assert!(RULEBOOK.contains(&format!("Genesis Charter {prestige} per use;")));
    let n = Ruleset::standard().numbers;
    let mut game = scoring_table();
    own(&mut game, FAR, 1, true, None);
    place(&mut game, FAR, 0, ESCORTED);
    game.players[0]
        .hand
        .push(design_card(DesignKind::GenesisCharter, "genesisCharter-1"));
    play_with(&mut game, OrderKind::Capture, FAR, "genesisCharter-1");
    assert_eq!(game.players[0].card_prestige, prestige);
    assert_eq!(game.prestige(0), n.colony_prestige + prestige);
    assert_eq!(game.prestige(1), 0);
}

#[test]
fn victory_is_checked_only_at_the_end_of_a_round() {
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Victory,
        "Victory is checked only at the end of a round, after cleanup. If anyone has reached the table's Prestige target, the highest Prestige wins and the game ends.",
    );
    step_says(
        StepKind::Victory,
        "Reaching the target mid-round locks nothing in, and there is no round limit.",
    );
    step_says(
        StepKind::Victory,
        &format!(
            "The target is chosen when the game is created, {} unless the table chooses another, and never changes.",
            n.victory_target
        ),
    );
    step_says(StepKind::CleanupDraw, "Check victory; if no one has won");
    step_says(
        StepKind::CleanupDraw,
        "No hand is drawn after the game ends.",
    );
    assert_eq!(Game::new(Ruleset::standard(), 2).target, n.victory_target);

    // Seat 0 reaches the target in Operations: nothing is decided until the round
    // ends, after seat 1's Buy.
    let mut game = scoring_table();
    game.players[0].card_prestige = n.victory_target;
    give(&mut game, 0, CommandKind::Pass);
    give(&mut game, 0, CommandKind::FinishBuy);
    assert!(!game.game_over(), "mid-round");
    give(&mut game, 1, CommandKind::Pass);
    assert!(!game.game_over(), "mid-round");
    give(&mut game, 1, CommandKind::FinishBuy);
    assert_eq!(game.winner, Some(0));
    assert!(game.game_over());
    // Cleanup came first; then nobody drew, and the round never moved on.
    assert_eq!((game.round.number, game.round.phase), (1, Phase::Cleanup));
    assert!(
        game.players
            .iter()
            .all(|p| p.hand.is_empty() && p.in_play.is_empty())
    );
    assert!(ids(&game.players[0].discard).contains(&"colonize-1".to_string()));
    for seat in [0, 1] {
        assert!(
            game.legal_actions(seat).is_empty(),
            "seat {seat} after the end"
        );
    }

    // A faction that reaches the target and drops below it before the round ends
    // has not won, and with nobody else there the game goes on.
    let mut game = scoring_table();
    own(&mut game, FAR, 0, true, None);
    game.players[0].card_prestige = n.victory_target - n.colony_prestige;
    assert_eq!(game.prestige(0), n.victory_target);
    game.sites.get_mut(&FAR).unwrap().owner = Some(1);
    finish_round(&mut game);
    assert_eq!(game.winner, None);
    assert_eq!(game.round.number, 2);
    assert_eq!(game.players[0].hand.len(), n.hand_size as usize);

    // Rules #victory's example: you reach the target in Operations, and Ember ends
    // the round one past it. Ember wins.
    let mut game = scoring_table();
    game.players[0].card_prestige = n.victory_target;
    give(&mut game, 0, CommandKind::Pass);
    give(&mut game, 0, CommandKind::FinishBuy);
    game.players[1].card_prestige = n.victory_target + 1;
    give(&mut game, 1, CommandKind::Pass);
    give(&mut game, 1, CommandKind::FinishBuy);
    assert_eq!(game.winner, Some(1));
}

#[test]
fn ties_go_to_the_most_colonies_then_stored_resources_then_the_earliest_seat() {
    use game_core::GameAdapter;
    let n = Ruleset::standard().numbers;
    step_says(
        StepKind::Victory,
        "Ties go to the most worlds in Colonies, then the most stored resources, then the earliest seat.",
    );
    // Both seats end the round on the same Prestige, past the target.
    let tied = |colonies: [u32; 2], stored: [u32; 2]| {
        let mut game = scoring_table();
        for seat in [0, 1] {
            let worlds = [[CENTER, NORTH], [FAR, SOUTH]][seat];
            for hex in worlds.into_iter().take(colonies[seat] as usize) {
                own(&mut game, hex, seat, true, None);
            }
            let player = &mut game.players[seat];
            player.card_prestige =
                n.victory_target + 2 * n.colony_prestige - colonies[seat] * n.colony_prestige;
            player.limits = Resources::each(15);
            player.resources = Resources::FREE.data(stored[seat]);
            player.hand.clear();
        }
        finish_round(&mut game);
        assert_eq!(game.prestige(0), game.prestige(1));
        game
    };
    // The most Colonies, whatever the stored resources.
    let game = tied([1, 2], [9, 0]);
    assert_eq!(game.winner, Some(1));
    assert_eq!(game.scores(), Some(vec![0.0, 1.0]));
    // Then the most stored resources.
    let game = tied([1, 1], [2, 3]);
    assert_eq!(game.winner, Some(1));
    // Then the earliest seat; both share first place.
    let game = tied([1, 1], [3, 3]);
    assert_eq!(game.winner, Some(0));
    assert_eq!((game.rank(0), game.rank(1)), (1, 1));
    assert_eq!(game.scores(), Some(vec![1.0, 1.0]));
}

// The market and trade.

fn deal_says(kind: DecisionKind, statement: &str) {
    decision_says(kind, statement);
}

fn design_says(kind: DesignKind, statement: &str) {
    let rules = Ruleset::standard();
    let text = flat(fill(rules.design(kind), &rules).unwrap());
    assert!(
        text.contains(statement),
        "{kind:?} does not say {statement:?}:\n{text}"
    );
}

/// A market card of a design, with an id.
fn design_card(design: DesignKind, id: &str) -> HeldCard {
    HeldCard {
        id: id.into(),
        card: Card::Design(design),
    }
}

/// Every choice the seat has of one decision.
fn deals(game: &Game, seat: usize, kind: DecisionKind) -> Vec<Choice> {
    let rules = Ruleset::standard();
    (rules.decision(kind).options)(game, seat)
}

fn deal(game: &mut Game, seat: usize, choice: Choice) {
    game.choose(seat, &choice)
        .unwrap_or_else(|e| panic!("seat {seat}: {e}"));
}

/// [`table`] on seat 0's Buy turn, its hand Colonize and a Construct, with the
/// market's rows dealt from decks that hold, top card last, the cards given.
fn buying_table(decks: [(Row, &[(DesignKind, &str)]); 3]) -> Game {
    let mut game = table();
    for (row, cards) in decks {
        let deck = cards.iter().map(|&(d, id)| design_card(d, id)).collect();
        game.market.decks.insert(row, deck);
    }
    game.run(StepKind::Market);
    game.start_buy(0);
    game
}

fn face_up(game: &Game, row: Row) -> Vec<String> {
    ids(game.market.rows.get(&row).map_or(&[][..], Vec::as_slice))
}

#[test]
fn the_market_deals_three_rows() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    step_says(
        StepKind::Market,
        &format!(
            "each deals from its deck until it shows {} face-up cards",
            n.market_slots
        ),
    );
    step_says(
        StepKind::Market,
        "Each design belongs to one row, whatever its price",
    );
    step_says(
        StepKind::Market,
        "A discount changes what you pay, never a card's row",
    );
    let row = |design| rules.design(design).row;
    assert_eq!(row(DesignKind::WorldEngine), Row::Expensive);
    assert_eq!(row(DesignKind::NovaBarrage), Row::Expensive);
    assert_eq!(row(DesignKind::FoldSpaceGate), Row::Moderate);
    assert_eq!(row(DesignKind::IonThrusters), Row::Moderate);
    assert_eq!(row(DesignKind::FlakScreen), Row::Moderate);
    // Its price is no higher than a Cheap card's, and its row is still its own.
    assert_eq!(row(DesignKind::TorpedoSpread), Row::Moderate);
    assert_eq!(
        rules.design(DesignKind::TorpedoSpread).cost.total(),
        rules.design(DesignKind::SignalRelay).cost.total()
    );
    assert_eq!(row(DesignKind::SignalRelay), Row::Cheap);
    assert_eq!(row(DesignKind::ClearingHouse), Row::Cheap);

    // Each row deals from the top of its own deck, and no further than its slots.
    let mut game = Game::new(Ruleset::standard(), 2);
    let cheap: Vec<HeldCard> = (0..4)
        .map(|i| design_card(DesignKind::SignalRelay, &format!("relay-{i}")))
        .collect();
    game.market.decks.insert(Row::Cheap, cheap);
    game.market.decks.insert(
        Row::Moderate,
        vec![design_card(DesignKind::IonThrusters, "ion-1")],
    );
    game.run(StepKind::Market);
    assert_eq!(
        face_up(&game, Row::Cheap),
        ["relay-3", "relay-2", "relay-1"]
    );
    assert_eq!(face_up(&game, Row::Moderate), ["ion-1"]);
    assert_eq!(face_up(&game, Row::Expensive), Vec::<String>::new());
    assert_eq!(game.market.decks[&Row::Cheap].len(), 1);
}

#[test]
fn buying_a_card_pays_its_price_and_refills_its_slot_from_its_row() {
    let rules = Ruleset::standard();
    deal_says(
        DecisionKind::BuyCard,
        "buy any of the face-up market cards you can afford, paying each price separately; there is no purchase limit",
    );
    deal_says(
        DecisionKind::BuyCard,
        "A bought card's slot refills at once from the same row's deck, so you may buy the new card too",
    );
    deal_says(
        DecisionKind::BuyCard,
        "When a row's deck is empty, its slot stays empty: no card moves in from another row",
    );
    deal_says(
        DecisionKind::BuyCard,
        "A bought military card joins your military deck when the next round begins; every other card enters your discard",
    );
    use DesignKind::*;
    let mut game = buying_table([
        (
            Row::Expensive,
            &[
                (MonumentOfAccord, "monument-1"),
                (NovaBarrage, "nova-1"),
                (DysonLattice, "dyson-1"),
            ],
        ),
        (
            Row::Moderate,
            &[
                (StrategyCore, "core-2"),
                (StrategyCore, "core-1"),
                (TorpedoSpread, "torpedo-1"),
                (IonThrusters, "ion-1"),
            ],
        ),
        (
            Row::Cheap,
            &[
                (SignalRelay, "relay-1"),
                (TacticalBriefing, "briefing-1"),
                (ExchangeProtocol, "protocol-1"),
            ],
        ),
    ]);
    assert_eq!(
        face_up(&game, Row::Moderate),
        ["ion-1", "torpedo-1", "core-1"]
    );
    let buy = |id: &str| Choice::Buy { card: id.into() };
    // Nothing is bought outside a Buy turn.
    assert!(deals(&table(), 0, DecisionKind::BuyCard).is_empty());

    // Ion Thrusters' slot refills in place from the Moderate deck.
    let before = game.players[0].resources;
    deal(&mut game, 0, buy("ion-1"));
    assert_eq!(
        face_up(&game, Row::Moderate),
        ["core-2", "torpedo-1", "core-1"]
    );
    let paid = rules.design(IonThrusters).cost;
    assert_eq!(
        game.players[0].resources.energy,
        before.energy - paid.energy
    );
    assert_eq!(game.players[0].discard.last().unwrap().id, "ion-1");
    // The new card can be bought too; with the deck empty, its slot stays empty.
    deal(&mut game, 0, buy("core-2"));
    assert_eq!(face_up(&game, Row::Moderate), ["torpedo-1", "core-1"]);
    assert_eq!(
        face_up(&game, Row::Cheap).len(),
        3,
        "no card moves in from another row"
    );
    // A military card joins the military deck, never the discard.
    let discarded = game.players[0].discard.len();
    deal(&mut game, 0, buy("torpedo-1"));
    assert_eq!(game.players[0].military, [TacticKind::TorpedoSpread]);
    assert_eq!(game.players[0].discard.len(), discarded);
    // A Wonder gives its Prestige the moment it is bought.
    let wonder = rules.design(DysonLattice);
    design_says(
        DysonLattice,
        &format!("When bought, gain {} permanent Prestige", wonder.prestige),
    );
    deal(&mut game, 0, buy("dyson-1"));
    assert_eq!(game.players[0].card_prestige, wonder.prestige);
    // A card the seat cannot afford is not offered.
    game.players[0].resources = Resources::FREE;
    assert!(deals(&game, 0, DecisionKind::BuyCard).is_empty());
}

#[test]
fn a_capacity_module_is_bought_for_one_of_each_and_played_for_its_points() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::BuyModule,
        &format!(
            "for {} of each resource however many you own; it enters your discard",
            n.module_price
        ),
    );
    deal_says(
        DecisionKind::BuyModule,
        &format!(
            "Once all four of your limits are {}, you cannot buy more, and once the supply of {} runs out, nobody can",
            n.max_limit, n.module_supply
        ),
    );
    deal_says(
        DecisionKind::PlayModule,
        &format!(
            "as your action, split {} capacity points among your limits, taking none above {}",
            n.module_points, n.max_limit
        ),
    );
    let mut game = buying_table([
        (Row::Expensive, &[]),
        (Row::Moderate, &[]),
        (Row::Cheap, &[]),
    ]);
    assert_eq!(game.market.modules, n.module_supply);
    let before = game.players[0].resources;
    deal(&mut game, 0, Choice::BuyModule);
    deal(&mut game, 0, Choice::BuyModule);
    let spent = Resources::each(2 * n.module_price);
    for r in Resource::ALL {
        assert_eq!(
            game.players[0].resources.get(r),
            before.get(r) - spent.get(r)
        );
    }
    assert_eq!(game.market.modules, n.module_supply - 2);
    let bought = game.players[0]
        .discard
        .iter()
        .filter(|h| h.card == Card::CapacityModule);
    assert_eq!(bought.count(), 2, "both enter the discard");
    // With the supply gone, or every limit at its most, none can be bought.
    game.market.modules = 0;
    assert!(deals(&game, 0, DecisionKind::BuyModule).is_empty());
    game.market.modules = 1;
    game.players[0].limits = Resources::each(n.max_limit);
    assert!(deals(&game, 0, DecisionKind::BuyModule).is_empty());
    game.players[0].limits.data = n.max_limit - 1;
    assert_eq!(
        deals(&game, 0, DecisionKind::BuyModule),
        [Choice::BuyModule]
    );

    // Played on an Operations turn, as its action: every split of its points.
    let mut game = table();
    hold(&mut game, 0, Card::CapacityModule, "module-1");
    let splits = deals(&game, 0, DecisionKind::PlayModule);
    assert_eq!(
        splits.len(),
        35,
        "every split of four points among four limits"
    );
    let points = Resources::FREE.energy(1).data(3);
    deal(
        &mut game,
        0,
        Choice::Expand {
            card: "module-1".into(),
            points,
        },
    );
    let limits = Resources::each(n.starting_limit);
    assert_eq!(
        game.players[0].limits,
        Resources {
            energy: limits.energy + 1,
            data: limits.data + 3,
            ..limits
        }
    );
    assert_eq!(game.players[0].storage.len(), 1);
    assert_eq!(game.players[0].storage[0].points, points);
    assert!(
        game.players[0]
            .hand
            .iter()
            .all(|h| h.card != Card::CapacityModule)
    );
    assert_eq!(game.round.actions_taken, 1, "playing it is an action");
    // Near the most a limit may reach, only the points that fit.
    let mut game = table();
    hold(&mut game, 0, Card::CapacityModule, "module-1");
    game.players[0].limits = Resources::each(n.max_limit).matter(n.max_limit - 2);
    let fits = Choice::Expand {
        card: "module-1".into(),
        points: Resources::FREE.matter(2),
    };
    assert_eq!(deals(&game, 0, DecisionKind::PlayModule), [fits]);
}

#[test]
fn starters_are_upgraded_on_the_buy_turn_for_any_one_resource() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::Upgrade,
        &format!(
            "pay {} of any one resource to raise a level I starter to level II, or {} to raise a level II starter to level III",
            n.upgrade_price, n.top_upgrade_price
        ),
    );
    let mut game = table();
    hold(&mut game, 0, Card::Move, "move-1");
    game.players[0].discard.push(HeldCard {
        id: "move-2".into(),
        card: Card::MoveTwo,
    });
    game.players[0].in_play.push(HeldCard {
        id: "move-3".into(),
        card: Card::MoveThree,
    });
    assert!(
        deals(&game, 0, DecisionKind::Upgrade).is_empty(),
        "not in Operations"
    );
    // Room under the limits, so both level I starters convert.
    game.players[0].resources = Resources::FREE;
    give(&mut game, 0, CommandKind::Pass);
    game.players[0].resources = Resources::FREE
        .energy(n.upgrade_price)
        .data(n.top_upgrade_price);
    let upgrade = |card: &str, pay| Choice::Upgrade {
        card: card.into(),
        pay,
    };
    let offered = deals(&game, 0, DecisionKind::Upgrade);
    assert_eq!(
        offered,
        [
            upgrade("move-2", Resource::Data),
            upgrade("construct-1", Resource::Energy),
            upgrade("construct-1", Resource::Data),
            upgrade("move-1", Resource::Energy),
            upgrade("move-1", Resource::Data),
        ],
        "level I converted into play for either, level II in the discard for Data only, level III never"
    );
    deal(&mut game, 0, upgrade("move-1", Resource::Energy));
    assert_eq!(game.players[0].resources.energy, 0);
    let held = |game: &Game, id: &str| {
        game.players[0]
            .hand
            .iter()
            .chain(&game.players[0].discard)
            .chain(&game.players[0].in_play)
            .find(|h| h.id == id)
            .unwrap()
            .card
    };
    assert_eq!(held(&game, "move-1"), Card::MoveTwo);
    assert_eq!(
        Card::MoveTwo.converts_to(),
        None,
        "an upgraded starter never converts"
    );
    deal(&mut game, 0, upgrade("move-2", Resource::Data));
    assert_eq!(held(&game, "move-2"), Card::MoveThree);
}

#[test]
fn trashing_takes_only_cards_held_when_the_buy_turn_began() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::Trash,
        &format!(
            "pay {} of any one resource to remove a card from the game",
            n.trash_price
        ),
    );
    deal_says(
        DecisionKind::Trash,
        "not a card you gained, drew or discarded during this Buy turn, or put into play during it",
    );
    use DesignKind::*;
    let mut game = table();
    hold(&mut game, 0, Card::Move, "move-1");
    game.players[0]
        .discard
        .push(design_card(MonumentOfAccord, "monument-1"));
    game.players[0].in_play.push(HeldCard {
        id: "move-2".into(),
        card: Card::Move,
    });
    game.players[0].military.push(TacticKind::TorpedoSpread);
    game.market.decks.insert(
        Row::Cheap,
        vec![design_card(TacticalBriefing, "briefing-1")],
    );
    game.run(StepKind::Market);
    // Room under the limits, so both level I starters convert.
    game.players[0].resources = Resources::FREE;
    give(&mut game, 0, CommandKind::Pass);
    game.players[0].resources = Resources::FREE.matter(10).data(10);
    game.players[0].limits = Resources::each(n.max_limit);
    // The starter converted before Buy is in play when Buy begins.
    deal(
        &mut game,
        0,
        Choice::Buy {
            card: "briefing-1".into(),
        },
    );
    let trashable: BTreeSet<String> = deals(&game, 0, DecisionKind::Trash)
        .into_iter()
        .filter_map(|c| match c {
            Choice::Trash {
                card,
                pay: Resource::Matter,
            } => Some(card),
            _ => None,
        })
        .collect();
    assert_eq!(
        trashable,
        BTreeSet::from(
            [
                "colonize-1",
                "construct-1",
                "move-1",
                "monument-1",
                "move-2"
            ]
            .map(String::from)
        ),
        "the hand, discard and play at the start of Buy, still there"
    );
    let matter = game.players[0].resources.matter;
    deal(
        &mut game,
        0,
        Choice::Trash {
            card: "monument-1".into(),
            pay: Resource::Matter,
        },
    );
    assert_eq!(game.players[0].resources.matter, matter - n.trash_price);
    assert!(game.players[0].discard.iter().all(|h| h.id != "monument-1"));
    // Not on an Operations turn.
    assert!(deals(&table(), 0, DecisionKind::Trash).is_empty());
}

#[test]
fn level_one_starters_convert_for_free_any_time_in_operations_or_buy() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::Convert,
        &format!(
            "a Move gives {} Energy and a Construct {} Matter, and the card goes into play",
            n.conversion_yield, n.conversion_yield
        ),
    );
    deal_says(
        DecisionKind::Convert,
        "Converting is free: it costs no action and draws no card",
    );
    let mut game = table();
    hold(&mut game, 0, Card::Move, "move-1");
    hold(&mut game, 0, Card::MoveTwo, "move-2");
    hold(&mut game, 1, Card::Construct, "construct-9");
    game.players[0].resources = Resources::FREE;
    let convert = |card: &str| Choice::Convert { card: card.into() };
    assert_eq!(
        deals(&game, 0, DecisionKind::Convert),
        [convert("construct-1"), convert("move-1")],
        "level I starters only"
    );
    assert_eq!(
        deals(&game, 1, DecisionKind::Convert),
        [convert("construct-9")],
        "even off turn"
    );
    deal(&mut game, 0, convert("move-1"));
    assert_eq!(
        game.players[0].resources,
        Resources::FREE.energy(n.conversion_yield)
    );
    assert_eq!(ids(&game.players[0].in_play), ["move-1"]);
    assert_eq!(game.round.actions_taken, 0, "no action");
    // At the limit, the card cannot be converted, and stays in the hand.
    deal_says(
        DecisionKind::Convert,
        "A card whose resource does not fit under your limit cannot be converted: it stays in your hand.",
    );
    game.players[0].resources = Resources::FREE.matter(n.starting_limit);
    assert!(deals(&game, 0, DecisionKind::Convert).is_empty());
    assert!(game.choose(0, &convert("construct-1")).is_err());
    game.players[0].resources.matter -= n.conversion_yield;
    deal(&mut game, 0, convert("construct-1"));
    assert_eq!(game.players[0].resources.matter, n.starting_limit);
}

#[test]
fn you_may_discard_resources_on_your_own_turn() {
    decision_says(
        DecisionKind::DiscardResources,
        "On your own turn in Operations or Buy, you may discard as many of your resources as you like, one resource at a time, except during a battle. It costs no action.",
    );
    assert!(RULEBOOK.contains(
        "On your own turn, except during a battle, you may discard any of your resources for free."
    ));
    let mut game = table();
    game.players[0].resources = Resources::FREE.matter(2).data(1);
    game.players[1].resources = Resources::FREE.matter(2);
    let discard = |resource, amount| Choice::Discard { resource, amount };
    assert_eq!(
        deals(&game, 0, DecisionKind::DiscardResources),
        [
            discard(Resource::Matter, 1),
            discard(Resource::Matter, 2),
            discard(Resource::Data, 1),
        ]
    );
    assert!(
        deals(&game, 1, DecisionKind::DiscardResources).is_empty(),
        "only on your own turn"
    );
    deal(&mut game, 0, discard(Resource::Matter, 2));
    assert_eq!(game.players[0].resources, Resources::FREE.data(1));
    assert_eq!(game.round.actions_taken, 0, "no action");
    // On the Buy turn too, but not during a battle.
    give(&mut game, 0, CommandKind::Pass);
    assert_eq!(
        deals(&game, 0, DecisionKind::DiscardResources),
        [discard(Resource::Matter, 1), discard(Resource::Data, 1)]
    );
    let mut game = moving_table();
    game.players[0].resources = Resources::FREE.energy(1);
    place(&mut game, SPACE, 1, FLEET);
    let game = attack(&mut game, FLEET);
    assert!(deals(&game, 0, DecisionKind::DiscardResources).is_empty());
}

#[test]
fn the_bank_takes_four_of_one_or_two_of_a_resource_an_exchange_card_improved() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::BankExchange,
        &format!(
            "Give {} of one resource for one of a different resource, as often as you can pay; a resource your exchange card improved, or one your upgraded Colony trades, costs only {}",
            n.bank_rate, n.exchange_rate
        ),
    );
    deal_says(
        DecisionKind::PlayExchange,
        "Play one from your hand as your Operations action, or free on your own Buy turn, and choose a resource you have not chosen this turn",
    );
    command_says(
        CommandKind::FinishBuy,
        "Any bank rate your exchange cards improved ends with your Buy turn",
    );
    let mut game = table();
    game.players[0].resources = Resources::FREE.matter(n.bank_rate).life(n.exchange_rate);
    let bank = |give, get| Choice::Bank { give, get };
    let banked = deals(&game, 0, DecisionKind::BankExchange);
    assert_eq!(banked.len(), 3, "four Matter for any other one: {banked:?}");
    deal(&mut game, 0, bank(Resource::Matter, Resource::Data));
    assert_eq!(
        game.players[0].resources,
        Resources::FREE.life(n.exchange_rate).data(1)
    );
    assert_eq!(game.round.actions_taken, 0, "the bank is free");

    // An exchange card, played as an action in Operations, improves Life.
    hold(
        &mut game,
        0,
        Card::Design(DesignKind::BarterNetwork),
        "barter-1",
    );
    let exchange = Choice::Exchange {
        card: "barter-1".into(),
        resource: Resource::Life,
    };
    assert_eq!(deals(&game, 0, DecisionKind::PlayExchange).len(), 4);
    deal(&mut game, 0, exchange);
    assert_eq!(game.round.actions_taken, 1, "an action in Operations");
    assert_eq!(game.bank_rate(0, Resource::Life), n.exchange_rate);
    assert_eq!(game.bank_rate(0, Resource::Data), n.bank_rate);
    deal(&mut game, 0, bank(Resource::Life, Resource::Matter));
    assert_eq!(game.players[0].resources, Resources::FREE.matter(1).data(1));
    // Free on the Buy turn; the rates end with it.
    give(&mut game, 0, CommandKind::Pass);
    hold(
        &mut game,
        0,
        Card::Design(DesignKind::ClearingHouse),
        "clearing-1",
    );
    let actions = game.round.actions_taken;
    // Life was chosen this turn, so only the three others are left.
    assert_eq!(deals(&game, 0, DecisionKind::PlayExchange).len(), 3);
    deal(
        &mut game,
        0,
        Choice::Exchange {
            card: "clearing-1".into(),
            resource: Resource::Data,
        },
    );
    assert_eq!(game.round.actions_taken, actions, "free on the Buy turn");
    assert_eq!(game.players[0].exchange, [Resource::Life, Resource::Data]);
    give(&mut game, 0, CommandKind::FinishBuy);
    assert!(game.players[0].exchange.is_empty());
    assert_eq!(game.bank_rate(0, Resource::Life), n.bank_rate);
}

/// [`table`] for four seats, each with plenty of every resource and room for it.
fn trading_table() -> Game {
    let mut game = Game::new(Ruleset::standard(), 4);
    for player in &mut game.players {
        player.resources = Resources::each(4);
        player.limits = Resources::each(10);
    }
    game
}

#[test]
fn a_trade_offer_is_an_action_answered_for_free_on_each_rivals_turn() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::Offer,
        &format!(
            "Once per round, as your Operations action, offer from one up to {} of one resource for one up to {} of a different resource",
            n.offer_most, n.offer_most
        ),
    );
    deal_says(
        DecisionKind::Accept,
        "The first acceptance settles the trade, as long as both sides still hold what they give and have room for what they receive",
    );
    command_says(
        CommandKind::Pass,
        "When the last faction passes, every open trade offer expires before its Buy turn",
    );
    let terms = Terms {
        give: Resource::Matter,
        give_amount: 2,
        get: Resource::Data,
        get_amount: 3,
    };
    let mut game = trading_table();
    let offers = deals(&game, 0, DecisionKind::Offer);
    // Four resources to give, each for three others, in amounts up to what is held
    // (four) and up to the most an offer names.
    assert_eq!(offers.len(), 4 * 3 * 4 * n.offer_most as usize);
    assert!(offers.contains(&Choice::Offer(terms)));
    deal(&mut game, 0, Choice::Offer(terms));
    assert_eq!(game.round.actions_taken, 1, "offering is an action");
    assert!(
        deals(&game, 0, DecisionKind::Offer).is_empty(),
        "once per round"
    );
    assert_eq!(
        deals(&game, 0, DecisionKind::Withdraw),
        [Choice::Withdraw(1)]
    );
    assert!(
        deals(&game, 1, DecisionKind::Accept).is_empty(),
        "not on another faction's turn"
    );
    give(&mut game, 0, CommandKind::EndTurn);

    // Seat 1 rejects, for free; seat 2 cannot hold the Matter, so may only reject.
    assert_eq!(deals(&game, 1, DecisionKind::Accept), [Choice::Accept(1)]);
    deal(&mut game, 1, Choice::Reject(1));
    assert_eq!(game.round.actions_taken, 0, "answering is free");
    give(&mut game, 1, CommandKind::Pass);
    give(&mut game, 1, CommandKind::FinishBuy);
    game.players[2].limits.matter = game.players[2].resources.matter + 1;
    assert!(
        deals(&game, 2, DecisionKind::Accept).is_empty(),
        "no room for the Matter"
    );
    assert_eq!(deals(&game, 2, DecisionKind::Reject), [Choice::Reject(1)]);
    give(&mut game, 2, CommandKind::Pass);
    give(&mut game, 2, CommandKind::FinishBuy);
    // Seat 3 accepts: the trade settles.
    deal(&mut game, 3, Choice::Accept(1));
    let offer = game.offer(1).unwrap();
    assert_eq!(
        (offer.status, offer.accepted_by),
        (Status::Accepted, Some(3))
    );
    assert_eq!(
        game.players[0].resources,
        Resources::each(4).matter(2).data(7)
    );
    assert_eq!(
        game.players[3].resources,
        Resources::each(4).matter(6).data(1)
    );

    // A second round: the offer is made again, withdrawn, and the next expires.
    let mut game = trading_table();
    deal(&mut game, 0, Choice::Offer(terms));
    deal(&mut game, 0, Choice::Withdraw(1));
    assert_eq!(game.offer(1).unwrap().status, Status::Withdrawn);
    assert!(
        deals(&game, 0, DecisionKind::Offer).is_empty(),
        "still once per round"
    );
    give(&mut game, 0, CommandKind::EndTurn);
    deal(&mut game, 1, Choice::Offer(terms));
    for seat in [1, 2, 3, 0] {
        assert_eq!(game.offer(2).unwrap().status, Status::Open);
        give(&mut game, seat, CommandKind::Pass);
        if seat != 0 {
            give(&mut game, seat, CommandKind::FinishBuy);
        }
    }
    assert_eq!(
        game.offer(2).unwrap().status,
        Status::Expired,
        "the last pass expires it"
    );
}

#[test]
fn an_offer_every_rival_rejects_closes() {
    decision_says(
        DecisionKind::Reject,
        "Once every faction still in Operations when the offer was made has rejected it, the offer closes.",
    );
    assert!(RULEBOOK.contains(
        "An offer closes when every rival has rejected it, or when the last faction leaves Operations."
    ));
    let terms = Terms {
        give: Resource::Matter,
        give_amount: 1,
        get: Resource::Data,
        get_amount: 1,
    };
    // Seat 3 has passed, so only seats 1 and 2 may answer.
    let mut game = trading_table();
    game.players[3].passed = true;
    deal(&mut game, 0, Choice::Offer(terms));
    give(&mut game, 0, CommandKind::EndTurn);
    for seat in [1, 2] {
        assert_eq!(game.offer(1).unwrap().status, Status::Open);
        deal(&mut game, seat, Choice::Reject(1));
        give(&mut game, seat, CommandKind::Pass);
        give(&mut game, seat, CommandKind::FinishBuy);
    }
    assert_eq!(game.offer(1).unwrap().status, Status::Rejected);
    assert_eq!(game.round.active, 0);
    assert!(
        deals(&game, 0, DecisionKind::Withdraw).is_empty(),
        "a closed offer cannot be withdrawn"
    );
    // A rival that passes without answering never closes it: it stays open.
    let mut game = trading_table();
    deal(&mut game, 0, Choice::Offer(terms));
    give(&mut game, 0, CommandKind::EndTurn);
    deal(&mut game, 1, Choice::Reject(1));
    give(&mut game, 1, CommandKind::Pass);
    give(&mut game, 1, CommandKind::FinishBuy);
    give(&mut game, 2, CommandKind::Pass);
    give(&mut game, 2, CommandKind::FinishBuy);
    deal(&mut game, 3, Choice::Reject(1));
    assert_eq!(game.offer(1).unwrap().status, Status::Open);
}

#[test]
fn no_trade_is_offered_without_a_rival_in_operations_or_in_a_bonus_turn() {
    let mut game = trading_table();
    for seat in 1..4 {
        game.players[seat].passed = true;
    }
    assert!(
        deals(&game, 0, DecisionKind::Offer).is_empty(),
        "every rival has passed"
    );
    let mut game = trading_table();
    hold(
        &mut game,
        0,
        Card::Relic(Relic::HourglassOfTwoSuns),
        "hourglass-1",
    );
    game.command(0, CommandKind::Hourglass, Some("hourglass-1"))
        .unwrap();
    assert!(game.round.limit.is_some(), "a bonus turn");
    assert!(
        deals(&game, 0, DecisionKind::Offer).is_empty(),
        "not in a bonus turn"
    );
}

// Cards and relics.

/// Gives seat 0 a deck of `count` cards of unknown kind, `deck-1` at the bottom and
/// `deck-{count}` on top.
fn stack_deck(game: &mut Game, count: usize) {
    game.players[0].deck = (1..=count)
        .map(|i| HeldCard {
            id: format!("deck-{i}"),
            card: Card::Other,
        })
        .collect();
}

/// The order seat 0 may give with this card on this hex.
fn legal_with(game: &Game, kind: OrderKind, hex: Hex, card: &str) -> Option<Play> {
    game.legal_orders(0)
        .into_iter()
        .find(|p| p.order == kind && p.hex == hex && p.card == card)
}

fn play_with(game: &mut Game, kind: OrderKind, hex: Hex, card: &str) {
    let play = legal_with(game, kind, hex, card)
        .unwrap_or_else(|| panic!("{kind:?} at {hex} with {card} is legal"));
    game.play(0, &play).unwrap();
}

fn command_with(game: &mut Game, kind: CommandKind, card: &str) {
    game.command(0, kind, Some(card))
        .unwrap_or_else(|e| panic!("{kind:?} with {card}: {e}"));
}

fn relic_card(relic: Relic, id: &str) -> HeldCard {
    HeldCard {
        id: id.into(),
        card: Card::Relic(relic),
    }
}

fn gives(kind: DesignKind) -> Gives {
    Ruleset::standard().design(kind).gives
}

#[test]
fn movement_cards_add_their_printed_range() {
    let n = Ruleset::standard().numbers;
    let range = |kind| match gives(kind) {
        Gives::Move { range, .. } => range,
        other => panic!("{kind:?} gives {other:?}"),
    };
    for kind in [DesignKind::IonThrusters, DesignKind::FoldSpaceGate] {
        design_says(
            kind,
            &format!("Move one group with +{} range.", range(kind)),
        );
    }
    design_says(
        DesignKind::SlipstreamCharts,
        &format!(
            "Move one group with +{} range. It cannot enter hostile hexes.",
            range(DesignKind::SlipstreamCharts)
        ),
    );
    says(OrderKind::Move, "a movement card its printed range");

    let mut game = moving_table();
    for (kind, id) in [
        (DesignKind::IonThrusters, "ionThrusters-1"),
        (DesignKind::FoldSpaceGate, "foldSpaceGate-1"),
        (DesignKind::SlipstreamCharts, "slipstreamCharts-1"),
    ] {
        game.players[0].hand.push(design_card(kind, id));
    }
    place(&mut game, SPACE, 0, EXPLORER);
    for (kind, id) in [
        (DesignKind::IonThrusters, "ionThrusters-1"),
        (DesignKind::FoldSpaceGate, "foldSpaceGate-1"),
        (DesignKind::SlipstreamCharts, "slipstreamCharts-1"),
    ] {
        assert_eq!(
            farthest(&game, id, SPACE, EXPLORER),
            n.explorer_speed + range(kind),
            "{kind:?}"
        );
    }

    // A hostile hex: a Fleet with Ion Thrusters may end there, with Slipstream Charts
    // it may not.
    place(&mut game, NEAR, 1, FLEET);
    place(&mut game, SPACE, 0, units(0, 1, 1));
    assert!(can_move(&game, "ionThrusters-1", SPACE, FLEET, NEAR));
    assert!(!can_move(&game, "slipstreamCharts-1", SPACE, FLEET, NEAR));
    // Staying where it starts is no entry: on a hostile hex it starts a battle, as
    // any zero-movement Move does.
    place(&mut game, SPACE, 1, FLEET);
    make_move(&mut game, "slipstreamCharts-1", SPACE, EXPLORER, SPACE);
    assert!(game.battle.is_some());
}

#[test]
fn only_a_group_with_a_fleet_enters_a_hostile_hex() {
    says(
        OrderKind::Move,
        "Only a group with a Fleet may enter a hostile hex: Settlers need one with them, and Explorers cannot go there, though units already there may stay and fight.",
    );
    let mut game = moving_table();
    place(&mut game, SPACE, 1, SETTLER);
    place(&mut game, NEAR, 0, units(1, 1, 1));
    for (group, enters) in [
        (SETTLER, false),
        (EXPLORER, false),
        (FLEET, true),
        (ESCORTED, true),
    ] {
        assert_eq!(
            can_move(&game, "move-1", NEAR, group, SPACE),
            enters,
            "{group:?}"
        );
    }
    // Units there already may stay, or leave.
    place(&mut game, SPACE, 0, units(1, 1, 0));
    for group in [SETTLER, EXPLORER] {
        assert!(can_move(&game, "move-1", SPACE, group, SPACE));
        assert!(can_move(&game, "move-1", SPACE, group, NEAR));
    }
}

#[test]
fn move_three_moves_as_far_as_move_two_and_draws_first() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::Move,
        &format!(
            "Move III also draws {} card as you play it, before the units move",
            n.level_three_draw
        ),
    );
    let mut game = moving_table();
    hold(&mut game, 0, Card::MoveThree, "move-3");
    stack_deck(&mut game, 3);
    place(&mut game, SPACE, 0, EXPLORER);
    assert_eq!(
        farthest(&game, "move-3", SPACE, EXPLORER),
        farthest(&game, "move-2", SPACE, EXPLORER)
    );
    make_move(&mut game, "move-3", SPACE, EXPLORER, NEAR);
    assert!(game.players[0].hand.iter().any(|h| h.id == "deck-3"));
    assert_eq!(game.players[0].deck.len(), 3 - n.level_three_draw as usize);
    assert!(ids(&game.players[0].in_play).contains(&"move-3".to_string()));
}

#[test]
fn construct_two_builds_twice_as_one_action() {
    decision_says(
        DecisionKind::SecondBuild,
        "any legal ship, structure and site, even the same Shipyard, at its full price",
    );
    decision_says(
        DecisionKind::SecondBuild,
        "you may convert, trade with the bank, discard, accept or reject an offer, or withdraw your own, but take no other action, end your turn or pass",
    );
    decision_says(DecisionKind::SecondBuild, "Both builds are one action.");
    command_says(
        CommandKind::FinishBuild,
        "you may stop instead of paying for a second, even if you could afford one",
    );
    let (mut game, yard) = shipyard();
    let harvester = CENTER.neighbours()[1];
    hold(&mut game, 0, Card::ConstructTwo, "construct-2");
    hold(&mut game, 0, Card::Move, "move-1");
    play_with(&mut game, OrderKind::CommissionFleet, yard, "construct-2");
    assert_eq!(game.pending_build, Some((0, "construct-2".to_string())));
    assert_eq!(game.round.actions_taken, 0, "not over yet");
    assert!(game.legal_orders(0).is_empty(), "no other order");
    assert!(!may(&game, 0, CommandKind::EndTurn));
    assert!(!may(&game, 0, CommandKind::Pass));
    assert!(deals(&game, 0, DecisionKind::PlayCard).is_empty());
    let mut poor = game.clone();
    poor.players[0].resources = Resources::FREE;
    assert!(
        !deals(&poor, 0, DecisionKind::Convert).is_empty(),
        "conversions stay free"
    );
    let builds = deals(&game, 0, DecisionKind::SecondBuild);
    assert!(builds.contains(&Choice::SecondBuild {
        order: OrderKind::CommissionFleet,
        hex: yard,
    }));
    let before = game.players[0].resources;
    deal(
        &mut game,
        0,
        Choice::SecondBuild {
            order: OrderKind::BuildHarvester,
            hex: harvester,
        },
    );
    assert_eq!(
        game.site(harvester).unwrap().building,
        Some(Building::Harvester)
    );
    let mut spent = Resources::FREE;
    for r in Resource::ALL {
        *spent.get_mut(r) = before.get(r) - game.players[0].resources.get(r);
    }
    assert_eq!(spent, cost(OrderKind::BuildHarvester), "at its full price");
    assert_eq!(game.pending_build, None);
    assert_eq!(game.round.actions_taken, 1, "both builds are one action");

    // Or finish after one.
    let (mut game, yard) = shipyard();
    hold(&mut game, 0, Card::ConstructTwo, "construct-2");
    play_with(&mut game, OrderKind::CommissionFleet, yard, "construct-2");
    assert!(may(&game, 0, CommandKind::FinishBuild));
    give(&mut game, 0, CommandKind::FinishBuild);
    assert_eq!(game.pending_build, None);
    assert_eq!(game.round.actions_taken, 1);
}

#[test]
fn construct_three_draws_after_its_first_build_or_instead_of_building() {
    let n = Ruleset::standard().numbers;
    command_says(
        CommandKind::ConstructDraw,
        &format!(
            "play Construct III only to draw {} card: no build, no payment, and no second build",
            n.level_three_draw
        ),
    );
    let (mut game, yard) = shipyard();
    hold(&mut game, 0, Card::ConstructThree, "construct-3");
    stack_deck(&mut game, 2);
    play_with(&mut game, OrderKind::CommissionFleet, yard, "construct-3");
    assert!(game.players[0].hand.iter().any(|h| h.id == "deck-2"));
    assert_eq!(game.pending_build, Some((0, "construct-3".to_string())));
    give(&mut game, 0, CommandKind::FinishBuild);

    // Only the draw: one action, no payment, no second build.
    let (mut game, _) = shipyard();
    hold(&mut game, 0, Card::ConstructThree, "construct-3");
    stack_deck(&mut game, 2);
    let before = game.players[0].resources;
    command_with(&mut game, CommandKind::ConstructDraw, "construct-3");
    assert!(game.players[0].hand.iter().any(|h| h.id == "deck-2"));
    assert_eq!(game.players[0].resources, before);
    assert_eq!(game.pending_build, None);
    assert_eq!(game.round.actions_taken, 1);
    // No other Construct card draws instead of building.
    hold(&mut game, 0, Card::ConstructTwo, "construct-2");
    let draws: Vec<_> = game
        .legal_commands(0)
        .into_iter()
        .filter(|a| {
            matches!(
                a,
                Action::Command {
                    command: CommandKind::ConstructDraw,
                    ..
                }
            )
        })
        .collect();
    assert!(draws.is_empty());
}

#[test]
fn world_engine_builds_free_then_draws() {
    let Gives::FreeBuild { draw } = gives(DesignKind::WorldEngine) else {
        panic!("World Engine builds")
    };
    design_says(
        DesignKind::WorldEngine,
        &format!("Build or commission once at no resource cost, then draw {draw} card."),
    );
    let (mut game, yard) = shipyard();
    game.players[0]
        .hand
        .push(design_card(DesignKind::WorldEngine, "worldEngine-1"));
    game.players[0].resources = Resources::FREE;
    stack_deck(&mut game, 2);
    play_with(
        &mut game,
        OrderKind::CommissionSettler,
        yard,
        "worldEngine-1",
    );
    assert_eq!(game.units(yard, 0).settler, 1);
    assert_eq!(game.players[0].resources, Resources::FREE, "at no cost");
    assert!(game.players[0].hand.iter().any(|h| h.id == "deck-2"));
    assert!(ids(&game.players[0].in_play).contains(&"worldEngine-1".to_string()));
    assert_eq!(game.pending_build, None, "it builds once");
    assert_eq!(game.round.actions_taken, 1);
}

#[test]
fn genesis_charter_colonizes_for_nothing_and_keeps_the_settler() {
    let Gives::Colonize { life, prestige, .. } = gives(DesignKind::GenesisCharter) else {
        panic!("Genesis Charter colonizes")
    };
    design_says(
        DesignKind::GenesisCharter,
        &format!(
            "Colonize for {life} Life without consuming the Settler, and gain {prestige} permanent Prestige."
        ),
    );
    design_says(
        DesignKind::GenesisCharter,
        "a capture still needs your Fleet",
    );
    says(OrderKind::Capture, "Genesis Charter needs the Fleet too");

    let mut game = table();
    game.players[0]
        .hand
        .push(design_card(DesignKind::GenesisCharter, "genesisCharter-1"));
    game.players[0].resources = Resources::FREE.life(life);
    place(&mut game, CENTER, 0, SETTLER);
    play_with(&mut game, OrderKind::Colonize, CENTER, "genesisCharter-1");
    assert_eq!(game.site(CENTER).unwrap().owner, Some(0));
    assert_eq!(game.units(CENTER, 0), SETTLER, "the Settler stays");
    assert_eq!(game.players[0].card_prestige, prestige);
    assert!(ids(&game.players[0].in_play).contains(&"genesisCharter-1".to_string()));

    // A capture: still a Settler and a Fleet, for no Life.
    let mut game = table();
    own(&mut game, FAR, 1, true, None);
    game.players[0]
        .hand
        .push(design_card(DesignKind::GenesisCharter, "genesisCharter-1"));
    game.players[0].resources = Resources::FREE.life(life);
    place(&mut game, FAR, 0, SETTLER);
    assert!(legal_with(&game, OrderKind::Capture, FAR, "genesisCharter-1").is_none());
    place(&mut game, FAR, 0, ESCORTED);
    play_with(&mut game, OrderKind::Capture, FAR, "genesisCharter-1");
    assert_eq!(game.site(FAR).unwrap().owner, Some(0));
    assert_eq!(game.units(FAR, 0), ESCORTED);
}

#[test]
fn draw_capacity_and_prestige_cards_are_actions_of_their_own() {
    let n = Ruleset::standard().numbers;
    for (kind, draw) in [
        (DesignKind::StrategyCore, 3),
        (DesignKind::CommandNexus, 4),
        (DesignKind::SignalRelay, 2),
        (DesignKind::SurveyNetwork, 2),
        (DesignKind::TacticalBriefing, 2),
        (DesignKind::LogisticsBriefing, 2),
        (DesignKind::LivingArchives, 2),
    ] {
        let Gives::Effect { draw: d, .. } = gives(kind) else {
            panic!("{kind:?} has an effect")
        };
        assert_eq!(d, draw, "{kind:?}");
        design_says(kind, &format!("Draw {d} cards."));
    }
    design_says(
        DesignKind::CargoExpansion,
        "Permanently raise each resource limit by 2, then trash this card.",
    );
    design_says(
        DesignKind::HyperspaceVaults,
        "Permanently raise each resource limit by 2, then draw 1 card.",
    );
    design_says(
        DesignKind::AscendancyCodex,
        "Gain 1 permanent Prestige, then draw 1 card.",
    );
    deal_says(
        DecisionKind::PlayCard,
        &format!("none above {}", n.max_limit),
    );

    // Strategy Core draws three from the top of the deck.
    let mut game = table();
    game.players[0]
        .hand
        .push(design_card(DesignKind::StrategyCore, "strategyCore-1"));
    stack_deck(&mut game, 4);
    deal(
        &mut game,
        0,
        Choice::Play {
            card: "strategyCore-1".into(),
        },
    );
    let hand = ids(&game.players[0].hand);
    for drawn in ["deck-4", "deck-3", "deck-2"] {
        assert!(hand.contains(&drawn.to_string()));
    }
    assert_eq!(ids(&game.players[0].deck), ["deck-1"]);
    assert_eq!(game.round.actions_taken, 1);

    // Command Nexus with one card left: the discard is shuffled into a new deck.
    game.players[0]
        .hand
        .push(design_card(DesignKind::CommandNexus, "commandNexus-1"));
    game.players[0].discard = (1..=5)
        .map(|i| HeldCard {
            id: format!("discard-{i}"),
            card: Card::Other,
        })
        .collect();
    deal(
        &mut game,
        0,
        Choice::Play {
            card: "commandNexus-1".into(),
        },
    );
    assert!(ids(&game.players[0].hand).contains(&"deck-1".to_string()));
    assert_eq!(game.players[0].discard.len(), 0);
    assert_eq!(
        game.players[0].deck.len(),
        2,
        "five shuffled in, three drawn"
    );

    // Cargo Expansion: each limit +2, none above the most, then trashed.
    let mut game = table();
    game.players[0].limits = Resources::each(4).data(n.max_limit - 1);
    game.players[0]
        .hand
        .push(design_card(DesignKind::CargoExpansion, "cargoExpansion-1"));
    deal(
        &mut game,
        0,
        Choice::Play {
            card: "cargoExpansion-1".into(),
        },
    );
    assert_eq!(game.players[0].limits, Resources::each(6).data(n.max_limit));
    assert!(game.players[0].in_play.is_empty());
    assert_eq!(ids(&game.players[0].trash), ["cargoExpansion-1"]);

    // Hyperspace Vaults stays in play; Ascendancy Codex scores Prestige.
    let mut game = table();
    stack_deck(&mut game, 2);
    game.players[0].hand.push(design_card(
        DesignKind::HyperspaceVaults,
        "hyperspaceVaults-1",
    ));
    game.players[0].hand.push(design_card(
        DesignKind::AscendancyCodex,
        "ascendancyCodex-1",
    ));
    deal(
        &mut game,
        0,
        Choice::Play {
            card: "hyperspaceVaults-1".into(),
        },
    );
    assert_eq!(game.players[0].limits, Resources::each(6));
    deal(
        &mut game,
        0,
        Choice::Play {
            card: "ascendancyCodex-1".into(),
        },
    );
    assert_eq!(game.players[0].card_prestige, 1);
    assert_eq!(
        ids(&game.players[0].in_play),
        ["hyperspaceVaults-1", "ascendancyCodex-1"]
    );
    assert_eq!(game.players[0].deck.len(), 0);
    assert_eq!(game.round.actions_taken, 2);
}

/// [`table`] with relics on the moon and the far world, and seat 0's Explorer on the
/// center hex, as far from each. The relic row holds three relics and its deck one.
fn relic_table() -> Game {
    let mut game = table();
    for hex in [MOON, FAR] {
        game.sites.get_mut(&hex).unwrap().relic = true;
    }
    place(&mut game, CENTER, 0, EXPLORER);
    game.relics.row = vec![
        relic_card(Relic::FoldedWarehouse, "foldedWarehouse-1"),
        relic_card(Relic::Worldseed, "worldseed-1"),
        relic_card(Relic::OracleOfTheUnmade, "oracleOfTheUnmade-1"),
    ];
    game.relics.deck = vec![relic_card(Relic::GravityScepter, "gravityScepter-1")];
    game
}

#[test]
fn probe_locates_the_nearest_relic_you_have_not_located() {
    says(
        OrderKind::Probe,
        "It privately locates the nearest remaining relic you have not located, by ordinary hex distance, with ties broken in a fixed site order.",
    );
    says(
        OrderKind::Probe,
        "Probe / Excavate stays in play until cleanup",
    );
    let mut game = relic_table();
    assert_eq!(distance(CENTER, MOON), distance(CENTER, FAR));
    // Another faction's signal is not yours.
    game.clusters[1].located_by = vec![1];
    hold(&mut game, 0, Card::ProbeExcavate, "probe-1");
    hold(&mut game, 0, Card::ProbeExcavate, "probe-2");
    hold(&mut game, 0, Card::ProbeExcavate, "probe-3");
    assert!(
        legal_with(&game, OrderKind::Probe, MOON, "probe-1").is_none(),
        "where you have no Explorer"
    );
    play_with(&mut game, OrderKind::Probe, CENTER, "probe-1");
    assert_eq!(
        game.clusters[1].located_by,
        [1, 0],
        "the moon, numbered first"
    );
    assert!(ids(&game.players[0].in_play).contains(&"probe-1".to_string()));
    assert_eq!(game.units(CENTER, 0), EXPLORER, "the Explorer stays");
    play_with(&mut game, OrderKind::Probe, CENTER, "probe-2");
    assert_eq!(game.clusters[2].located_by, [0]);
    assert!(
        legal_with(&game, OrderKind::Probe, CENTER, "probe-3").is_none(),
        "no relic left to locate"
    );
    assert_eq!(game.round.actions_taken, 2);
}

#[test]
fn excavate_takes_a_relic_and_refills_its_slot() {
    let n = Ruleset::standard().numbers;
    says(OrderKind::Excavate, "It costs no resources");
    says(
        OrderKind::Excavate,
        &format!("you gain {} permanent Prestige", n.excavation_prestige),
    );
    says(
        OrderKind::Excavate,
        "its slot in the relic row refills at once from the relic deck, or with that deck empty, stays empty",
    );
    let mut game = relic_table();
    hold(&mut game, 0, Card::ProbeExcavate, "probe-1");
    place(&mut game, MOON, 0, units(0, 2, 1));
    assert!(
        legal_with(&game, OrderKind::Excavate, MOON, "probe-1").is_none(),
        "not located"
    );
    game.locate(0, 1);
    let excavations: Vec<Play> = game
        .legal_orders(0)
        .into_iter()
        .filter(|p| p.order == OrderKind::Excavate)
        .collect();
    assert_eq!(excavations.len(), 3, "one for each face-up relic");
    assert!(excavations.iter().all(|p| p.hex == MOON));
    let take = excavations
        .into_iter()
        .find(|p| p.pick.as_deref() == Some("worldseed-1"))
        .unwrap();
    game.play(0, &take).unwrap();
    assert_eq!(paid(&game), cost(OrderKind::Excavate));
    assert_eq!(ids(&game.players[0].discard), ["worldseed-1"]);
    assert_eq!(
        ids(&game.relics.row),
        [
            "foldedWarehouse-1",
            "gravityScepter-1",
            "oracleOfTheUnmade-1"
        ],
        "its slot refills in place"
    );
    assert!(!game.site(MOON).unwrap().relic);
    assert_eq!(game.relic_prestige(0), n.excavation_prestige);
    assert_eq!(game.units(MOON, 0), units(0, 1, 1), "one Explorer used up");
    assert_eq!(game.players[0].trash[0].id, "probe-1");

    // The last relic on the map clears the row and the deck; with the row empty, none.
    says(
        OrderKind::Excavate,
        "Once no relic is left on the map, the cards still in the row and the deck leave the game.",
    );
    game.locate(0, 2);
    place(&mut game, FAR, 0, EXPLORER);
    hold(&mut game, 0, Card::ProbeExcavate, "probe-2");
    play_with(&mut game, OrderKind::Excavate, FAR, "probe-2");
    assert!(game.relics.row.is_empty() && game.relics.deck.is_empty());
    game.sites.get_mut(&MOON).unwrap().relic = true;
    hold(&mut game, 0, Card::ProbeExcavate, "probe-3");
    assert!(legal_with(&game, OrderKind::Excavate, MOON, "probe-3").is_none());
}

#[test]
fn echoes_returns_up_to_two_cards_from_play() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::EchoesOfTheFirstDawn,
        &format!(
            "return up to {} other cards from your In play pile to your hand, or none",
            n.echoes_returns
        ),
    );
    let mut game = table();
    for id in ["a-1", "b-1", "c-1"] {
        game.players[0].in_play.push(HeldCard {
            id: id.into(),
            card: Card::Construct,
        });
    }
    game.players[0]
        .hand
        .push(relic_card(Relic::EchoesOfTheFirstDawn, "firstDawnEchoes-1"));
    let choices = deals(&game, 0, DecisionKind::EchoesOfTheFirstDawn);
    assert_eq!(choices.len(), 1 + 3 + 3, "none, one, or two of the three");
    let returned = vec!["a-1".to_string(), "c-1".to_string()];
    deal(
        &mut game,
        0,
        Choice::Echoes {
            card: "firstDawnEchoes-1".into(),
            returned,
        },
    );
    assert!(ids(&game.players[0].hand).ends_with(&["a-1".to_string(), "c-1".to_string()]));
    assert_eq!(ids(&game.players[0].in_play), ["b-1", "firstDawnEchoes-1"]);
    assert_eq!(game.round.actions_taken, 1);
}

#[test]
fn echoes_reaches_cards_in_play_which_no_draw_can() {
    deal_says(
        DecisionKind::EchoesOfTheFirstDawn,
        "It reaches cards in play, which no draw can: a level I starter it returns may be converted again.",
    );
    assert!(RULEBOOK.contains("so no draw can reach them"));
    assert!(!RULEBOOK.contains("No draw or recovery effect can reach them"));
    // A converted Move comes back to the hand, and converts again.
    let mut game = table();
    game.players[0].resources = Resources::FREE;
    hold(&mut game, 0, Card::Move, "move-1");
    game.players[0]
        .hand
        .push(relic_card(Relic::EchoesOfTheFirstDawn, "firstDawnEchoes-1"));
    let convert = Choice::Convert {
        card: "move-1".into(),
    };
    deal(&mut game, 0, convert.clone());
    deal(
        &mut game,
        0,
        Choice::Echoes {
            card: "firstDawnEchoes-1".into(),
            returned: vec!["move-1".into()],
        },
    );
    assert!(deals(&game, 0, DecisionKind::Convert).contains(&convert));
    deal(&mut game, 0, convert);
    assert_eq!(game.players[0].resources, Resources::FREE.energy(2));
}

#[test]
fn omniscient_chorus_locates_every_relic_then_is_trashed() {
    let n = Ruleset::standard().numbers;
    command_says(
        CommandKind::OmniscientChorus,
        &format!(
            "privately locate every remaining relic, draw {} card, then permanently trash Omniscient Chorus",
            n.chorus_draw
        ),
    );
    let mut game = relic_table();
    stack_deck(&mut game, 1);
    game.players[0]
        .hand
        .push(relic_card(Relic::OmniscientChorus, "omniscientChorus-1"));
    command_with(
        &mut game,
        CommandKind::OmniscientChorus,
        "omniscientChorus-1",
    );
    assert_eq!(game.clusters[1].located_by, [0]);
    assert_eq!(game.clusters[2].located_by, [0]);
    assert!(game.clusters[0].located_by.is_empty(), "no relic there");
    assert!(ids(&game.players[0].hand).contains(&"deck-1".to_string()));
    assert_eq!(ids(&game.players[0].trash), ["omniscientChorus-1"]);
    assert_eq!(game.round.actions_taken, 1);
}

#[test]
fn folded_warehouse_raises_each_limit_and_draws() {
    let n = Ruleset::standard().numbers;
    command_says(
        CommandKind::FoldedWarehouse,
        &format!(
            "raise each resource's limit by {}, none above {}, then draw {} cards",
            n.warehouse_limits, n.max_limit, n.warehouse_draw
        ),
    );
    let mut game = table();
    game.players[0].limits = Resources::each(4).life(n.max_limit);
    stack_deck(&mut game, 3);
    game.players[0]
        .hand
        .push(relic_card(Relic::FoldedWarehouse, "foldedWarehouse-1"));
    command_with(&mut game, CommandKind::FoldedWarehouse, "foldedWarehouse-1");
    assert_eq!(
        game.players[0].limits,
        Resources::each(4 + n.warehouse_limits).life(n.max_limit)
    );
    assert_eq!(game.players[0].deck.len(), 3 - n.warehouse_draw as usize);
    assert_eq!(ids(&game.players[0].in_play), ["foldedWarehouse-1"]);
}

#[test]
fn starfarers_compass_takes_explorers_to_a_located_relic() {
    deal_says(
        DecisionKind::StarfarersCompass,
        "directly to a remaining relic site you have located, however far",
    );
    deal_says(
        DecisionKind::StarfarersCompass,
        "It cannot reach a hostile hex.",
    );
    let mut game = relic_table();
    let from = Hex::new(-8, 8);
    place(&mut game, from, 0, units(1, 2, 1));
    game.players[0]
        .hand
        .push(relic_card(Relic::StarfarersCompass, "starfarersCompass-1"));
    assert!(
        deals(&game, 0, DecisionKind::StarfarersCompass).is_empty(),
        "no relic located"
    );
    game.locate(0, 1);
    let choices = deals(&game, 0, DecisionKind::StarfarersCompass);
    assert!(!choices.is_empty());
    assert!(choices.iter().all(|c| matches!(c, Choice::Compass { to, units, .. } if *to == MOON && units.explorer > 0 && units.ships() == 0)));
    game.clusters[1].surveyed_by.clear();
    deal(
        &mut game,
        0,
        Choice::Compass {
            card: "starfarersCompass-1".into(),
            from,
            to: MOON,
            units: units(0, 2, 0),
        },
    );
    assert_eq!(game.units(MOON, 0), units(0, 2, 0));
    assert_eq!(game.clusters[1].surveyed_by, [0, 1], "arriving surveys it");
    assert_eq!(game.round.active, 1, "the turn ends after it");

    // Only as the turn's first action, and never onto enemy ships.
    let mut game = relic_table();
    game.locate(0, 1);
    place(&mut game, from, 0, EXPLORER);
    game.players[0]
        .hand
        .push(relic_card(Relic::StarfarersCompass, "starfarersCompass-1"));
    let offered = |game: &Game| !deals(game, 0, DecisionKind::StarfarersCompass).is_empty();
    assert!(offered(&game));
    act(&mut game, 0);
    assert!(!offered(&game));
    game.round.actions_taken = 0;
    place(&mut game, MOON, 1, FLEET);
    assert!(!offered(&game));
}

#[test]
fn horizon_sail_summons_a_group_within_its_reach() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::HorizonSail,
        &format!(
            "from up to {} hexes away by ordinary hex distance",
            n.horizon_reach
        ),
    );
    let mut game = table();
    own(&mut game, CENTER, 0, true, None);
    let near = Hex::new(n.horizon_reach as i32, 0);
    let far = Hex::new(n.horizon_reach as i32 + 1, -1);
    assert_eq!(distance(CENTER, near), n.horizon_reach);
    assert_eq!(distance(CENTER, far), n.horizon_reach + 1);
    place(&mut game, near, 0, units(1, 1, 2));
    place(&mut game, far, 0, FLEET);
    game.players[0]
        .hand
        .push(relic_card(Relic::HorizonSail, "horizonSail-1"));
    let choices = deals(&game, 0, DecisionKind::HorizonSail);
    let to_colony = |from: Hex, units: Units| {
        choices.contains(&Choice::Horizon {
            card: "horizonSail-1".into(),
            from,
            to: CENTER,
            units,
        })
    };
    assert!(to_colony(near, units(1, 0, 2)));
    assert!(to_colony(near, units(0, 1, 0)));
    assert!(
        !to_colony(near, units(1, 1, 2)),
        "Explorers travel on their own"
    );
    assert!(!to_colony(far, FLEET), "too far");
    deal(
        &mut game,
        0,
        Choice::Horizon {
            card: "horizonSail-1".into(),
            from: near,
            to: CENTER,
            units: units(1, 0, 2),
        },
    );
    assert_eq!(game.units(CENTER, 0), units(1, 0, 2));
    assert_eq!(game.round.active, 1, "the turn ends after it");
}

#[test]
fn horizon_sail_summons_only_to_a_world_or_moon_hex() {
    deal_says(
        DecisionKind::HorizonSail,
        "on a world or moon hex, never your ships in open space, free of enemy ships and Shipyards",
    );
    assert!(RULEBOOK.contains(
        "In Operations your ships must be on a world or moon hex with no enemies to receive them"
    ));
    let mut game = table();
    let near = Hex::new(MOON.q, MOON.r + 2);
    place(&mut game, MOON, 0, FLEET);
    place(&mut game, SPACE, 0, FLEET);
    place(&mut game, near, 0, fleets(2));
    game.players[0]
        .hand
        .push(relic_card(Relic::HorizonSail, "horizonSail-1"));
    let hosts: BTreeSet<Hex> = deals(&game, 0, DecisionKind::HorizonSail)
        .into_iter()
        .filter_map(|c| match c {
            Choice::Horizon { from, to, .. } if from == near => Some(to),
            _ => None,
        })
        .collect();
    assert!(hosts.contains(&MOON), "your Fleet on the moon");
    assert!(!hosts.contains(&SPACE), "never your Fleet in open space");
}

#[test]
fn gravity_scepter_moves_another_factions_units() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::GravityScepter,
        &format!(
            "up to {} hexes by ordinary hex distance, ignoring routes",
            n.gravity_reach
        ),
    );
    deal_says(
        DecisionKind::GravityScepter,
        "the moved faction attacks, and you defend",
    );
    let mut game = table();
    place(&mut game, SPACE, 1, units(0, 1, 2));
    let mine = Hex::new(0, 3);
    place(&mut game, mine, 0, FLEET);
    let theirs = Hex::new(2, 3);
    place(&mut game, theirs, 1, FLEET);
    game.players[0]
        .hand
        .push(relic_card(Relic::GravityScepter, "gravityScepter-1"));
    let choices = deals(&game, 0, DecisionKind::GravityScepter);
    let lands = |to: Hex| {
        choices
            .iter()
            .any(|c| matches!(c, Choice::Gravity { from, to: t, .. } if *from == SPACE && *t == to))
    };
    assert!(lands(mine), "onto your units");
    assert!(lands(Hex::new(0, 2)), "onto empty space");
    assert!(!lands(theirs), "never onto another faction's units");
    assert!(!lands(Hex::new(0, 1)), "too far");
    own(
        &mut game,
        CENTER.neighbours()[5],
        0,
        false,
        Some(Building::Harvester),
    );
    let choices = deals(&game, 0, DecisionKind::GravityScepter);
    assert!(
        !choices
            .iter()
            .any(|c| matches!(c, Choice::Gravity { to, .. } if *to == CENTER.neighbours()[5])),
        "never onto a Harvester"
    );
    deal(
        &mut game,
        0,
        Choice::Gravity {
            card: "gravityScepter-1".into(),
            owner: 1,
            from: SPACE,
            to: mine,
            units: FLEET,
        },
    );
    assert_eq!(
        game.units(SPACE, 1),
        units(0, 1, 1),
        "units not chosen stay"
    );
    let battle = game.battle().clone();
    assert_eq!(
        (battle.attacker.seat, battle.defender.seat, battle.origin),
        (1, 0, SPACE)
    );
    // The moved faction fights it out; then the turn the Scepter was played on ends.
    while let Some(seat) = game.battle_actor() {
        let commit = game.legal_choices(seat)[0].clone();
        game.choose(seat, &commit).unwrap();
    }
    assert_eq!(game.round.active, 1, "the turn ends after the battle");
}

#[test]
fn gravity_scepter_can_attack_your_shipyard() {
    let mut game = table();
    let source = Hex::new(3, 0);
    place(&mut game, source, 1, FLEET);
    hold(&mut game, 0, Card::Relic(Relic::GravityScepter), "scepter");
    let command = Choice::Gravity {
        card: "scepter".into(),
        owner: 1,
        from: source,
        to: MOON,
        units: FLEET,
    };

    own(&mut game, MOON, 1, false, Some(Building::Shipyard));
    assert!(!deals(&game, 0, DecisionKind::GravityScepter).contains(&command));
    own(&mut game, MOON, 0, false, Some(Building::Shipyard));
    deal(&mut game, 0, command);
    let battle = game.battle();
    assert_eq!((battle.attacker.seat, battle.defender.seat), (1, 0));
}

#[test]
fn units_horizon_sail_or_gravity_scepter_moves_survey_what_they_reach() {
    deal_says(
        DecisionKind::HorizonSail,
        "and arriving surveys a world or moon as usual.",
    );
    assert!(
        RULEBOOK.contains("A unit that ends on a hidden moon reveals its terrain to everyone.")
    );
    deal_says(
        DecisionKind::GravityScepter,
        "They never change owner, and arriving surveys a world or moon as usual.",
    );
    let near = Hex::new(MOON.q, MOON.r + 2);
    // Horizon Sail summons seat 0's Fleets to its Fleet on the moon nobody surveyed.
    let mut game = table();
    game.clusters[1].surveyed_by.clear();
    place(&mut game, MOON, 0, FLEET);
    place(&mut game, near, 0, fleets(2));
    game.players[0]
        .hand
        .push(relic_card(Relic::HorizonSail, "horizonSail-1"));
    deal(
        &mut game,
        0,
        Choice::Horizon {
            card: "horizonSail-1".into(),
            from: near,
            to: MOON,
            units: fleets(2),
        },
    );
    assert_eq!(game.clusters[1].surveyed_by, [0, 1]);
    // Gravity Scepter moves seat 1's Fleet onto it.
    let mut game = table();
    game.clusters[1].surveyed_by.clear();
    place(&mut game, near, 1, FLEET);
    game.players[0]
        .hand
        .push(relic_card(Relic::GravityScepter, "gravityScepter-1"));
    deal(
        &mut game,
        0,
        Choice::Gravity {
            card: "gravityScepter-1".into(),
            owner: 1,
            from: near,
            to: MOON,
            units: FLEET,
        },
    );
    assert_eq!(game.clusters[1].surveyed_by, [0, 1]);
}

/// [`table`] on seat 0's Operations turn, with the market's rows dealt from decks
/// that hold, top card last, the cards given.
fn market_table(decks: [(Row, &[(DesignKind, &str)]); 3]) -> Game {
    let mut game = table();
    for (row, cards) in decks {
        let deck = cards.iter().map(|&(d, id)| design_card(d, id)).collect();
        game.market.decks.insert(row, deck);
    }
    game.run(StepKind::Market);
    game
}

#[test]
fn keepers_archive_buys_a_face_up_card_for_less() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::KeepersArchive,
        &format!("for {} fewer resources in all", n.keepers_discount),
    );
    deal_says(
        DecisionKind::KeepersArchive,
        "its row refills from its deck",
    );
    let mut game = market_table([
        (Row::Expensive, &[]),
        (
            Row::Moderate,
            &[
                (DesignKind::FoldSpaceGate, "foldSpaceGate-1"),
                (DesignKind::SlipstreamCharts, "slipstreamCharts-1"),
                (DesignKind::IonThrusters, "ionThrusters-2"),
                (DesignKind::IonThrusters, "ionThrusters-1"),
            ],
        ),
        (Row::Cheap, &[]),
    ]);
    assert_eq!(
        face_up(&game, Row::Moderate),
        ["ionThrusters-1", "ionThrusters-2", "slipstreamCharts-1"]
    );
    game.players[0].resources = Resources::FREE.energy(2);
    game.players[0]
        .hand
        .push(relic_card(Relic::KeepersArchive, "keepersArchive-1"));
    let choices = deals(&game, 0, DecisionKind::KeepersArchive);
    assert_eq!(
        choices,
        [Choice::Keepers {
            card: "keepersArchive-1".into(),
            purchase: "ionThrusters-1".into(),
            discount: Resources::FREE.energy(n.keepers_discount),
        }],
        "one copy of each design, two off its Energy; Slipstream Charts would still cost Data"
    );
    deal(&mut game, 0, choices[0].clone());
    assert_eq!(game.players[0].resources, Resources::FREE);
    assert_eq!(ids(&game.players[0].discard), ["ionThrusters-1"]);
    assert_eq!(
        face_up(&game, Row::Moderate),
        ["ionThrusters-2", "slipstreamCharts-1", "foldSpaceGate-1"],
        "the row refills from its deck, the new card at its end"
    );
    assert_eq!(game.round.actions_taken, 1);
    // A price below the discount costs nothing: every split of all of it.
    assert_eq!(
        Game::discounts(&Resources::FREE.energy(1), n.keepers_discount),
        [Resources::FREE.energy(1)]
    );
}

#[test]
fn oracle_buys_from_a_deck_into_your_hand() {
    deal_says(
        DecisionKind::OracleOfTheUnmade,
        "A normal card enters your hand at once; a military card joins your military deck",
    );
    let mut game = market_table([
        (Row::Expensive, &[]),
        (
            Row::Moderate,
            &[
                (DesignKind::TorpedoSpread, "torpedoSpread-1"),
                (DesignKind::IonThrusters, "ionThrusters-4"),
                (DesignKind::IonThrusters, "ionThrusters-3"),
                (DesignKind::CargoExpansion, "cargoExpansion-1"),
                (DesignKind::CargoExpansion, "cargoExpansion-2"),
                (DesignKind::CargoExpansion, "cargoExpansion-3"),
            ],
        ),
        (Row::Cheap, &[]),
    ]);
    let rows = game.market.rows.clone();
    game.players[0].resources = Resources::FREE.energy(6).data(1);
    for id in ["oracleOfTheUnmade-1", "oracleOfTheUnmade-2"] {
        game.players[0]
            .hand
            .push(relic_card(Relic::OracleOfTheUnmade, id));
    }
    let bought = |game: &Game| -> BTreeSet<String> {
        deals(game, 0, DecisionKind::OracleOfTheUnmade)
            .into_iter()
            .filter_map(|c| match c {
                Choice::Oracle { card, purchase } if card == "oracleOfTheUnmade-1" => {
                    Some(purchase)
                }
                _ => None,
            })
            .collect()
    };
    assert_eq!(
        bought(&game),
        BTreeSet::from(["ionThrusters-3".to_string(), "torpedoSpread-1".to_string()]),
        "one copy of each design left in a deck"
    );
    deal(
        &mut game,
        0,
        Choice::Oracle {
            card: "oracleOfTheUnmade-1".into(),
            purchase: "ionThrusters-3".into(),
        },
    );
    assert!(ids(&game.players[0].hand).contains(&"ionThrusters-3".to_string()));
    assert_eq!(game.players[0].resources, Resources::FREE.energy(2).data(1));
    assert_eq!(game.market.rows, rows, "the face-up cards stay");
    deal(
        &mut game,
        0,
        Choice::Oracle {
            card: "oracleOfTheUnmade-2".into(),
            purchase: "torpedoSpread-1".into(),
        },
    );
    assert_eq!(game.players[0].military, [TacticKind::TorpedoSpread]);
    assert_eq!(
        ids(game.market.decks.get(&Row::Moderate).unwrap()),
        ["ionThrusters-4"]
    );
}

#[test]
fn while_a_reservoir_is_drafted_nobody_converts_banks_or_discards() {
    deal_says(
        DecisionKind::PrismaticReservoir,
        "While you draft, play waits: nobody may convert, trade with the bank or discard until you confirm or cancel.",
    );
    // The sequential reference engine paused the table for private drafts.
    assert!(
        RULEBOOK.contains(
            "They pause for your secret choice, your battles and your mandatory choices."
        )
    );
    let mut game = table();
    game.players[0].limits = Resources::each(4).data(8);
    game.players[0].resources = Resources::each(4);
    game.players[1].resources = Resources::each(4);
    hold(&mut game, 0, Card::Move, "move-1");
    hold(&mut game, 1, Card::Move, "move-2");
    game.players[0].hand.push(relic_card(
        Relic::PrismaticReservoir,
        "prismaticReservoir-1",
    ));
    let free = |game: &Game, seat| {
        [
            DecisionKind::Convert,
            DecisionKind::BankExchange,
            DecisionKind::DiscardResources,
        ]
        .into_iter()
        .any(|kind| !deals(game, seat, kind).is_empty())
    };
    assert!(free(&game, 0) && free(&game, 1));
    deal(
        &mut game,
        0,
        Choice::Reservoir {
            card: "prismaticReservoir-1".into(),
        },
    );
    assert!(!free(&game, 0), "not the faction drafting");
    assert!(!free(&game, 1), "nor any other");
    deal(&mut game, 0, Choice::Cancel);
    assert!(free(&game, 0) && free(&game, 1));
}

#[test]
fn prismatic_reservoir_moves_capacity_between_limits() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::PrismaticReservoir,
        &format!(
            "Draft the change a move at a time, no limit ending below {} or what you hold of it, if more, or above {}; then confirm, or cancel and keep the card",
            n.starting_limit, n.max_limit
        ),
    );
    // The rulebook's example: 4/4/4/8, holding 5 Data, becomes 7/4/4/5.
    let mut game = table();
    game.players[0].limits = Resources::each(4).data(8);
    game.players[0].resources = Resources::FREE.data(5);
    hold(&mut game, 0, Card::Move, "move-1");
    game.players[0].hand.push(relic_card(
        Relic::PrismaticReservoir,
        "prismaticReservoir-1",
    ));
    deal(
        &mut game,
        0,
        Choice::Reservoir {
            card: "prismaticReservoir-1".into(),
        },
    );
    // While it is drafted, play waits: no conversion, order or turn command.
    assert!(deals(&game, 0, DecisionKind::Convert).is_empty());
    assert!(game.legal_orders(0).is_empty());
    assert!(game.legal_commands(0).is_empty());
    let shifts = deals(&game, 0, DecisionKind::PrismaticReservoir);
    let most = |give, get| {
        shifts
            .iter()
            .filter_map(|c| match c {
                &Choice::Shift {
                    give: g,
                    get: t,
                    amount,
                } if g == give && t == get => Some(amount),
                _ => None,
            })
            .max()
    };
    assert_eq!(
        most(Resource::Data, Resource::Matter),
        Some(3),
        "down to what it holds"
    );
    assert_eq!(
        most(Resource::Matter, Resource::Data),
        None,
        "never below the start"
    );
    deal(
        &mut game,
        0,
        Choice::Shift {
            give: Resource::Data,
            get: Resource::Matter,
            amount: 3,
        },
    );
    assert_eq!(
        game.players[0].limits,
        Resources::each(4).data(8),
        "only drafted"
    );
    deal(&mut game, 0, Choice::Confirm);
    assert_eq!(game.players[0].limits, Resources::each(4).matter(7).data(5));
    assert_eq!(ids(&game.players[0].in_play), ["prismaticReservoir-1"]);
    assert_eq!(game.round.actions_taken, 1);

    // Cancelling keeps the card and the action.
    let mut game = table();
    game.players[0].limits = Resources::each(4).data(8);
    game.players[0].resources = Resources::FREE;
    game.players[0].hand.push(relic_card(
        Relic::PrismaticReservoir,
        "prismaticReservoir-1",
    ));
    let start = Choice::Reservoir {
        card: "prismaticReservoir-1".into(),
    };
    deal(&mut game, 0, start.clone());
    deal(&mut game, 0, Choice::Cancel);
    assert_eq!(game.draft, None);
    assert_eq!(game.round.actions_taken, 0);
    assert!(deals(&game, 0, DecisionKind::PrismaticReservoir).contains(&start));
    // With every limit at its floor there is nothing to move.
    game.players[0].limits = Resources::each(4);
    assert!(deals(&game, 0, DecisionKind::PrismaticReservoir).is_empty());
}

#[test]
fn a_prismatic_reservoir_needs_a_limit_above_its_floor() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::PrismaticReservoir,
        &format!(
            "You can play it only when at least one limit is above both {} and what you hold of it.",
            n.starting_limit
        ),
    );
    assert!(RULEBOOK.contains(&format!(
        "None may drop below {} or what you hold.",
        n.starting_limit
    )));
    let mut game = table();
    game.players[0].hand.push(relic_card(
        Relic::PrismaticReservoir,
        "prismaticReservoir-1",
    ));
    let playable = |game: &Game| !deals(game, 0, DecisionKind::PrismaticReservoir).is_empty();
    game.players[0].resources = Resources::FREE.matter(6);
    game.players[0].limits = Resources::each(n.starting_limit).matter(6);
    assert!(!playable(&game), "every limit at its floor");
    game.players[0].resources.matter = 5;
    assert!(playable(&game), "Matter's limit is above what it holds");
}

#[test]
fn worldseed_founds_a_colony_without_a_settler() {
    let n = Ruleset::standard().numbers;
    says(
        OrderKind::Worldseed,
        &format!("pay {}, the price of a Colony", cost(OrderKind::Worldseed)),
    );
    assert_eq!(cost(OrderKind::Worldseed), cost(OrderKind::Colonize));
    let mut game = table();
    game.players[0]
        .hand
        .push(relic_card(Relic::Worldseed, "worldseed-1"));
    assert!(legal_with(&game, OrderKind::Worldseed, FAR, "worldseed-1").is_some());
    assert!(
        legal_with(&game, OrderKind::Worldseed, MOON, "worldseed-1").is_none(),
        "never a moon"
    );
    assert!(
        legal_with(
            &game,
            OrderKind::Worldseed,
            CENTER.neighbours()[0],
            "worldseed-1"
        )
        .is_none(),
        "a center hex"
    );
    place(&mut game, FAR, 0, EXPLORER);
    assert!(
        legal_with(&game, OrderKind::Worldseed, FAR, "worldseed-1").is_none(),
        "nobody's units"
    );
    game.units.clear();
    own(&mut game, FAR, 1, false, None);
    assert!(
        legal_with(&game, OrderKind::Worldseed, FAR, "worldseed-1").is_none(),
        "nobody owns it"
    );
    game.sites.get_mut(&FAR).unwrap().owner = None;
    play_with(&mut game, OrderKind::Worldseed, FAR, "worldseed-1");
    assert_eq!(paid(&game), cost(OrderKind::Worldseed));
    let site = game.site(FAR).unwrap();
    assert_eq!((site.owner, site.colony), (Some(0), true));
    assert_eq!(game.colony_prestige(0), n.colony_prestige);
    assert_eq!(ids(&game.players[0].in_play), ["worldseed-1"]);
}

#[test]
fn worldseed_surveys_the_world_it_founds_a_colony_on() {
    says(
        OrderKind::Worldseed,
        "Founding it surveys that world for everyone.",
    );
    assert!(
        RULEBOOK.contains(
            "Found a Colony on an unoccupied neutral world for 3 Life, without a Settler."
        )
    );
    let mut game = table();
    game.clusters[2].surveyed_by.clear();
    game.players[0]
        .hand
        .push(relic_card(Relic::Worldseed, "worldseed-1"));
    play_with(&mut game, OrderKind::Worldseed, FAR, "worldseed-1");
    assert_eq!(game.clusters[2].surveyed_by, [0, 1]);
}

// The canonical rulebook agrees with rules.rs.

const RULEBOOK: &str = include_str!("../../../prototypes/galactic-reach/rulebook.html");

/// "1 Matter, 2 Life" as a price.
fn price(label: &str) -> Resources {
    let mut cost = Resources::FREE;
    for part in label.split(", ") {
        let (count, name) = part.split_once(' ').unwrap();
        let resource = Resource::ALL
            .into_iter()
            .find(|r| r.name() == name)
            .unwrap();
        *cost.get_mut(resource) = count.parse().unwrap();
    }
    cost
}

/// The `aria-label` of the first price after `marker`.
fn price_after(marker: &str) -> Resources {
    let at = RULEBOOK
        .find(marker)
        .unwrap_or_else(|| panic!("rulebook.html has {marker:?}"));
    let rest = &RULEBOOK[at..];
    let label = rest
        .split("aria-label=\"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    price(label)
}

/// The number that follows `marker`.
fn number_after(marker: &str) -> u32 {
    let at = RULEBOOK
        .find(marker)
        .unwrap_or_else(|| panic!("rulebook.html has {marker:?}"));
    let digits: String = RULEBOOK[at + marker.len()..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().unwrap()
}

#[test]
fn the_canonical_rulebook_prints_the_same_prices() {
    let rows = [
        ("settler", OrderKind::CommissionSettler),
        ("explorer", OrderKind::CommissionExplorer),
        ("fleet", OrderKind::CommissionFleet),
        ("colony", OrderKind::Colonize),
        ("harvester", OrderKind::BuildHarvester),
        ("starbase", OrderKind::BuildShipyard),
    ];
    for (row, kind) in rows {
        assert_eq!(
            price_after(&format!("data-cost-kind=\"{row}\"")),
            cost(kind),
            "{row}"
        );
    }
    assert_eq!(
        price_after("Capturing a Colony costs"),
        cost(OrderKind::Capture)
    );
}

#[test]
fn the_canonical_rulebook_prints_the_same_numbers() {
    let n = Ruleset::standard().numbers;
    assert_eq!(
        number_after("Settler</span></th><td>A Colonize card</td><td>"),
        n.settler_limit
    );
    assert_eq!(
        number_after("Archaeologist</span></th><td>A Probe / Excavate card</td><td>"),
        n.explorer_limit
    );
    assert!(RULEBOOK.contains("Destroyer</span></th><td>No card</td><td>None</td>"));
    assert_eq!(tile("Each world in your Colonies"), n.colony_prestige);
    assert_eq!(number_after("Makes its hex produce "), n.harvester_yield);
    assert!(RULEBOOK.contains(&format!(
        "at most <strong>{} of your Destroyers</strong> may end on a hex",
        WORDS[n.fleets_per_hex as usize]
    )));
}

/// Numbers the rulebook spells out.
const WORDS: [&str; 11] = [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
];

#[test]
fn the_canonical_rulebook_states_the_same_movement() {
    let n = Ruleset::standard().numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    // #movement
    says(format!(
        "<strong>Speed:</strong> Settlers move {}, Destroyers {}, Archaeologists {}. Move II and III add {}, and a movement card adds its range.",
        n.settler_speed, n.fleet_speed, n.explorer_speed, n.move_two_bonus
    ));
    says("A group that starts on a hostile hex may leave it.".into());
    // #corner-portals
    says(format!(
        "<strong>Crossing costs {} movement</strong>",
        n.portal_cost
    ));
    // #setup
    let r = n.board_radius;
    says(format!(
        "hex board {} hexes across (radius {r}, {} hexes)",
        2 * r + 1,
        3 * r * (r + 1) + 1
    ));
    // Parallel turns preserve movement itself, and run Moves after the Action turns.
    says("Play one movement order, then resolve its battle.".into());
    says("No Move runs while anyone is still taking an Action turn".into());
    says("Then Moves run in turn order. A Move that starts a battle holds up the Moves behind it until the battle ends.".into());
}

#[test]
fn the_canonical_rulebook_states_the_parallel_round() {
    let n = Ruleset::standard().numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    says("Secretly pick Action, Move or End round &amp; buy. Reveal together.".into());
    says("Everyone who chose Action plays at once. When the last Action turn ends, the Moves run one at a time in turn order.".into());
    says("Buyers shop one at a time in turn order and need not wait for the other groups.".into());
    says("It is lined up, and it runs by itself when your turn comes.".into());
    says("Once you choose End round &amp; buy, you leave Operations for that round.".into());
    says("If you choose Action, start at once, even while others are still choosing.".into());
    says("No battle starts before the reveal".into());
    says("If your pick is gone, refill the row to three and choose again.".into());
    says("Only the host can use <strong>Undo turn</strong>".into());
    says("returns everyone to the start of the set, before the secret choices.".into());
    says("Repeat it to go back further, into earlier rounds too.".into());
    says(format!(
        "everyone draws {} and the first player moves one seat on.",
        n.hand_size
    ));
    // #cleanup-draw
    says(format!(
        "You draw your next {} cards at the end of the round",
        WORDS[n.hand_size as usize]
    ));
    says(
        "Whenever you must draw from an empty deck, shuffle your discard pile into a new deck."
            .into(),
    );
    // #buy
    says("Choose <strong>Finish Buy</strong> when you are done.".into());
    assert!(!RULEBOOK.contains("data-card=\"hourglassOfTwoSuns\""));
}

#[test]
fn the_canonical_rulebook_states_the_same_production() {
    let n = Ruleset::standard().numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    // #round
    says("<li><strong>Produce</strong>Everyone collects resources".into());
    // #resources: the production table.
    says(format!(
        "<tr><th>Each resource planet hex you own</th><td>{} of its resource.</td></tr>",
        n.hex_yield
    ));
    says(format!(
        "<tr><th>A hex with your Harvester</th><td>{0} of its resource in all, not {0} more.</td></tr>",
        n.harvester_yield
    ));
    says("<tr><th>Ships, moons, and hexes nobody owns</th><td>Nothing.</td></tr>".into());
    says("Enemy ships never stop your production.".into());
    // #resources: limits and overflow.
    says(format!(
        "Each resource starts with a limit of {}",
        n.starting_limit
    ));
    says("Four resources, four separate limits.".into());
    says("Anything you gain above a resource’s limit is lost at once.".into());
    // #setup: the starting kit.
    says(format!(
        "with a limit of {} for each resource",
        n.starting_limit
    ));
}

#[test]
fn the_canonical_rulebook_states_the_same_combat() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    // #combat: the pieces' hull, and which of them the cards count.
    let piece = |name: &str, hull: u32, counts: &str| {
        says(format!(
            "{name}</span></th><td>{hull}</td><td>{counts}</td></tr>"
        ))
    };
    piece("Destroyer", n.fleet_hull, "Yes");
    piece(
        "Shipyard",
        n.shipyard_hull,
        "Yes, when it defends: as one more Destroyer",
    );
    piece("Settler", n.settler_hull, "No");
    piece("Archaeologist", n.explorer_hull, "No");
    says(format!(
        "plays one in each of up to {} volleys.",
        WORDS[n.volleys as usize]
    ));
    says(format!(
        "<strong>Draw</strong>Each side draws {} battle cards.",
        n.battle_draw
    ));
    says("<strong>Up to 3 volleys</strong>".replace('3', &n.volleys.to_string()));
    says("Attackers still facing defenders retreat or are destroyed.".into());
    says("Your Shipyard sits that attack out.".into());
    assert!(!RULEBOOK.contains("Construct may leave one non-movement action"));
    says("All your units on the hex attack; a Shipyard you build is <a href=\"#shipyard-battle\">attacked instead</a>.".into());
    says("when a unit or Shipyard is built on a hex with enemy ships,".into());
    // #building
    says("If enemy ships are on the hex where you build a Shipyard, they attack it at once".into());
    says("If more than one other faction has ships there, only the one in the earliest seat attacks.".into());
    says("their starting hex if possible, otherwise the first such hex going anticlockwise from the one to the right.".into());
    says("If more than one other faction is on the hex, only one defends: the one in the earliest seat with units there or, with none, the Shipyard’s owner.".into());
    // #explorer-escape
    assert_eq!(
        price_after("may move any of their Archaeologists"),
        Resources::FREE.energy(n.escape_cost)
    );
    says("If nothing is left to defend, the battle ends without a volley.".into());
    // #military-deck: the basic tactics.
    let [fire, screen, flank] = [
        TacticKind::ConcentratedFire,
        TacticKind::DefensiveScreen,
        TacticKind::FlankingManeuver,
    ]
    .map(|kind| rules.tactic(kind));
    assert_eq!([fire.copies, screen.copies, flank.copies], [2; 3]);
    says("holds six cards from the start, two of each, plus every military card you buy".into());
    says(format!(
        "<th>Concentrated Fire</th><td>{} hits</td>",
        fire.attack
    ));
    says(format!(
        "<th>Defensive Screen</th><td>Blocks {} hits and deals {}</td>",
        screen.shield, screen.attack
    ));
    says(format!(
        "<th>Flanking Maneuver</th><td>{} hits, only if your rival plays Defensive Screen, which it bypasses</td>",
        flank.attack
    ));
    says(format!(
        "Each side shuffles its deck and draws <strong>{}</strong> cards in secret",
        WORDS[n.battle_draw as usize]
    ));
    // #volley
    says("<strong>Damage</strong> = your card’s hits × your Destroyers − your rival’s blocked hits × their Destroyers, never below 0. A defending Shipyard counts as one of its owner’s Destroyers.".into());
    says("Destroyers first, then Settlers, then Archaeologists, then Shipyards. Within a type, the piece with the least hull left goes first.".into());
    // Decisive victory.
    says(format!(
        "Gain <strong>{} permanent Prestige</strong> when your side survives and destroys <strong>every opposing unit that took part</strong>, including at least one Destroyer.",
        n.victory_prestige
    ));
    // #destroyed-shipyards
    says("When a Shipyard is destroyed, nobody owns its hex, and anyone who could normally build there may. Battles change no other ownership.".into());
    // #cards: each military card's tactic, as its row in the card reference.
    // The rules code keeps the unit's saved name, Fleet; players read Destroyer.
    for tactic in rules.tactics.iter().filter(|t| t.copies == 0) {
        let text = flat(fill(tactic, &rules).unwrap())
            .replace('\'', "’")
            .replace("Fleet", "Destroyer");
        let (_, effect) = text.split_once("a military card. ").unwrap();
        let key = {
            let name = tactic.name;
            name[..1].to_lowercase() + &name[1..]
        };
        let row = RULEBOOK
            .split(&format!("<tr data-card=\"{key}\">"))
            .nth(1)
            .and_then(|rest| rest.split("</tr>").next())
            .unwrap_or_else(|| panic!("rulebook.html has a row for {key}"));
        assert!(
            row.ends_with(&format!("<td>{effect}</td>")),
            "rulebook.html's {key} row: {row}"
        );
    }
}

/// The number an "any one resource" price after `marker` names: "2 of any one
/// resource: 2 Matter, 2 Energy, 2 Life or 2 Data".
fn any_one_after(marker: &str) -> u32 {
    let at = RULEBOOK
        .find(marker)
        .unwrap_or_else(|| panic!("rulebook.html has {marker:?}"));
    let label = RULEBOOK[at..]
        .split("aria-label=\"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    let (count, rest) = label.split_once(' ').unwrap();
    let count: u32 = count.parse().unwrap();
    assert_eq!(
        rest,
        format!(
            "of any one resource: {count} Matter, {count} Energy, {count} Life or {count} Data"
        ),
        "after {marker:?}"
    );
    count
}

#[test]
fn the_canonical_rulebook_states_the_same_market_and_trade() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    // #cards: each design's printed price, as its row in the card reference, and a
    // Wonder's Prestige.
    for design in &rules.designs {
        let key = design.name[..1].to_lowercase() + &design.name[1..];
        let row = RULEBOOK
            .split(&format!("<tr data-card=\"{key}\">"))
            .nth(1)
            .and_then(|rest| rest.split("</tr>").next())
            .unwrap_or_else(|| panic!("rulebook.html has a row for {key}"));
        assert!(
            row.contains(&format!("<th>{}</th>", design.title)),
            "{key}: {row}"
        );
        let label = row
            .split("aria-label=\"")
            .nth(1)
            .and_then(|rest| rest.split('"').next())
            .unwrap();
        assert_eq!(price(label), design.cost, "{key}'s price");
        if design.prestige > 0 {
            assert!(
                row.contains(&format!("Gain {} Prestige when bought.", design.prestige)),
                "{key}: {row}"
            );
        }
    }
    // #market-tiers: the rows, and the designs each holds.
    says(format!(
        "each with its own row of <strong>{} face-up cards</strong>",
        WORDS[n.market_slots as usize]
    ));
    for (row, name) in [
        (Row::Expensive, "Breakthroughs"),
        (Row::Moderate, "Enhancements"),
        (Row::Cheap, "Utilities"),
    ] {
        let listed = RULEBOOK
            .split(&format!("<tr><th>{name}</th>"))
            .nth(1)
            .and_then(|rest| rest.split("</tr>").next())
            .unwrap();
        let designs: Vec<_> = rules.designs.iter().filter(|d| d.row == row).collect();
        let prices = || designs.iter().map(|d| d.cost.total());
        let (least, most) = (prices().min().unwrap(), prices().max().unwrap());
        assert!(
            listed.starts_with(&format!("<td>{least} to {most}</td>")),
            "{name}: {listed}"
        );
        let cards: u32 = designs.iter().map(|d| rules.copies_of(d.kind)).sum();
        let counted = format!("<td>{} ({cards})", designs.len());
        assert!(listed.contains(&counted), "{name}: {listed}");
        for design in designs {
            assert!(
                listed.contains(design.title),
                "{name} lists {}",
                design.title
            );
        }
    }
    // #market
    says(
        "Refill each slot at once from the same row’s deck, so you may buy the new card too."
            .into(),
    );
    says("An empty deck leaves its slot empty.".into());
    says("One you buy joins the military deck when the next round begins.".into());
    // #buy: upgrades and trashing.
    assert_eq!(
        price_after("<tr><th>Buy another Move I</th>"),
        Cost::FREE.energy(n.move_price)
    );
    assert_eq!(
        price_after("<tr><th>Buy another Construct I</th>"),
        Cost::FREE.matter(n.construct_price)
    );
    assert_eq!(
        any_one_after("<tr><th>Upgrade a starter, I → II</th>"),
        n.upgrade_price
    );
    assert_eq!(
        any_one_after("<tr><th>Upgrade a starter, II → III</th>"),
        n.top_upgrade_price
    );
    assert_eq!(any_one_after("<tr><th>Trash cards</th>"), n.trash_price);
    says("<strong>Trashing</strong> removes a card from the game.".into());
    says("You may trash any card that was in your hand, discard or in play when your Buy turn began and is still there.".into());
    // #storage-allocation and #capacity-module
    assert_eq!(
        price_after("<strong>Buy it</strong>"),
        Cost::each(n.module_price)
    );
    says(format!(
        "The table shares a supply of <strong>{}</strong>",
        n.module_supply
    ));
    says(format!(
        "split {} points among your limits.",
        n.module_points
    ));
    says(format!(
        "Each resource starts with a limit of {}, which cards can raise for the rest of the game, up to <strong>{}</strong>.",
        n.starting_limit, n.max_limit
    ));
    // #trade
    says(format!(
        "<td>{} of one resource for 1 of another</td>",
        n.bank_rate
    ));
    says(format!(
        "<td>{} of your chosen resource for 1 of another</td>",
        n.exchange_rate
    ));
    says(format!(
        "<td>1–{0} of one resource for 1–{0} of another</td>",
        n.offer_most
    ));
    says(format!(
        "Until your Buy turn ends, the bank takes {} of it instead of {}.",
        n.exchange_rate, n.bank_rate
    ));
    says("or when the last faction leaves Operations.".into());
    // #orders: conversions.
    says(format!("convert a Move for {} Energy", n.conversion_yield));
}

#[test]
fn every_rule_cites_a_section_the_canonical_rulebook_has() {
    let rules = Ruleset::standard();
    let cited = rules
        .steps
        .iter()
        .map(|r| (r.name(), r.section()))
        .chain(rules.commands.iter().map(|r| (r.name(), r.section())))
        .chain(rules.orders.iter().map(|r| (r.name(), r.section())))
        .chain(rules.decisions.iter().map(|r| (r.name(), r.section())))
        .chain(rules.tactics.iter().map(|r| (r.name(), r.section())))
        .chain(rules.designs.iter().map(|r| (r.name(), r.section())));
    for (name, section) in cited {
        assert!(
            RULEBOOK.contains(&format!("id=\"{section}\"")),
            "{name}: no #{section} in rulebook.html"
        );
    }
}

#[test]
fn the_canonical_rulebook_states_the_same_cards_and_relics() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    let row = |key: &str| {
        RULEBOOK
            .split(&format!("<tr data-card=\"{key}\">"))
            .nth(1)
            .and_then(|rest| rest.split("</tr>").next())
            .unwrap_or_else(|| panic!("rulebook.html has a row for {key}"))
            .to_string()
    };
    let row_says = |key: &str, text: String| {
        let row = row(key);
        assert!(
            row.to_lowercase().contains(&text.to_lowercase()),
            "rulebook.html's {key} row does not say {text:?}: {row}"
        );
    };
    // #cards: what playing each market card gives.
    for design in &rules.designs {
        let key = design.name[..1].to_lowercase() + &design.name[1..];
        match design.gives {
            Gives::Move {
                range,
                avoids_hostile,
            } => {
                row_says(&key, format!("Move one group with +{range} range."));
                if avoids_hostile {
                    row_says(&key, "It cannot enter hostile hexes.".into());
                }
            }
            Gives::FreeBuild { draw } => row_says(
                &key,
                format!(
                    "Construct one ship or building for free, then draw {} card.",
                    WORDS[draw as usize]
                ),
            ),
            Gives::Colonize { life, prestige, .. } => {
                assert_eq!(life, 0, "the row says it is free");
                row_says(
                    &key,
                    format!("Colonize for free, gain {prestige} Prestige and keep the Settler."),
                )
            }
            Gives::Effect {
                limits,
                prestige,
                draw,
                trash,
            } => {
                if limits > 0 {
                    row_says(&key, format!("Raise each resource limit by {limits}."));
                }
                if prestige > 0 {
                    row_says(&key, format!("Gain {prestige} Prestige."));
                }
                if draw > 0 {
                    row_says(&key, format!("draw {} card", WORDS[draw as usize]));
                }
                if trash {
                    row_says(&key, "Trash this card.".into());
                }
            }
            Gives::Upgrade => {
                let harvester = n.harvester_yield + n.upgrade_production;
                row_says(
                    &key,
                    format!(
                        "Colony: +{} Prestige and {}:1 trades on one resource. Harvester: makes {harvester}. Shipyard: Settler 1 Matter 1 Life,",
                        n.upgrade_prestige, n.exchange_rate
                    ),
                );
            }
            Gives::Terraform { hexes } => {
                let times = ["Fill", "Twice: fill"][hexes as usize - 1];
                row_says(
                    &key,
                    format!("{times} a space or moon in the next ring around one of your worlds"),
                );
            }
            Gives::Exchange | Gives::Nothing => {}
        }
    }
    // #orders and #construct-two-builds: the level III starters and the second build.
    says(format!(
        "+{} movement; draw {} as you play it, before the units move",
        n.move_two_bonus, n.level_three_draw
    ));
    says(format!(
        "Build up to twice, drawing {0} after the first build; or only draw {0}",
        n.level_three_draw
    ));
    says(format!(
        "just to <strong>draw {} card</strong>",
        n.level_three_draw
    ));
    says("any legal ship, building and site, at its full price.".into());
    // #probe and #excavation
    says("by ordinary hex distance, with ties broken in a fixed order".into());
    assert_eq!(cost(OrderKind::Excavate), Resources::FREE);
    says("<strong>Excavate</strong> with any Probe / Excavate card.".into());
    says(format!(
        "gain <strong>{} permanent Prestige</strong>",
        n.excavation_prestige
    ));
    // #alien-relics: each relic's row.
    row_says(
        "firstDawnEchoes",
        format!(
            "Return up to {} other cards in play to your hand.",
            WORDS[n.echoes_returns as usize]
        ),
    );
    row_says(
        "omniscientChorus",
        format!(
            "draw {} card. Trash this card.",
            WORDS[n.chorus_draw as usize]
        ),
    );
    row_says(
        "foldedWarehouse",
        format!(
            "Raise each resource limit by {}. Draw {} cards.",
            n.warehouse_limits, WORDS[n.warehouse_draw as usize]
        ),
    );
    row_says(
        "horizonSail",
        format!("from up to {} hexes away", n.horizon_reach),
    );
    row_says("gravityScepter", format!("up to {} hexes", n.gravity_reach));
    // This effect differs from the sequential reference engine.
    row_says(
        "keepersArchive",
        "buy one market card for 3 fewer resources of your choice.".into(),
    );
    row_says(
        "worldseed",
        format!(
            "on an unoccupied neutral world for {} Life",
            cost(OrderKind::Worldseed).life
        ),
    );
    // #relic-capacity
    says(format!(
        "None may drop below {} or what you hold.",
        n.starting_limit
    ));
}

/// The Prestige a tile of rules #victory's "Where Prestige comes from" shows for
/// `label`.
fn tile(label: &str) -> u32 {
    let at = RULEBOOK
        .find(&format!("<strong>{label}</strong>"))
        .unwrap_or_else(|| panic!("rulebook.html has the tile {label:?}"));
    let marker = "<span class=\"rb-stars\">";
    let open = RULEBOOK[..at].rfind(marker).unwrap() + marker.len();
    let digits: String = RULEBOOK[open..at]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().unwrap()
}

#[test]
fn the_canonical_rulebook_states_the_same_victory() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    // #victory
    says(
        "When a round ends with anyone at or past the table’s target, the highest score wins."
            .into(),
    );
    assert_eq!(tile("Each world in your Colonies"), n.colony_prestige);
    assert_eq!(tile("Each relic you excavate"), n.excavation_prestige);
    assert_eq!(tile("Each decisive victory"), n.victory_prestige);
    says(format!(
        "While you hold it. An <a href=\"#upgrade-cards\">upgraded</a> Colony scores {} more",
        n.upgrade_prestige
    ));
    says(
        "<strong>Each relic you excavate</strong>Permanent, even after you use or trash the card"
            .into(),
    );
    let bought = |design| rules.design(design).prestige;
    let played = |design| match rules.design(design).gives {
        Gives::Effect { prestige, .. } | Gives::Colonize { prestige, .. } => prestige,
        _ => 0,
    };
    says(format!(
        "Permanent: Monument of Accord {} and Dyson Lattice {} when bought; Ascendancy Codex {} per use; Genesis Charter {} per use;",
        bought(DesignKind::MonumentOfAccord),
        bought(DesignKind::DysonLattice),
        played(DesignKind::AscendancyCodex),
        played(DesignKind::GenesisCharter),
    ));
    says(format!(
        "Victory Doctrine {} per play in a decisive victory",
        rules.tactic(TacticKind::VictoryDoctrine).prestige
    ));
    let (c, r, v) = (n.colony_prestige, n.excavation_prestige, n.victory_prestige);
    says(format!(
        "One way to reach {} Prestige: five Colonies for {}, three relics for {}, two decisive victories for {} and a Dyson Lattice for {}.",
        n.victory_target,
        5 * c,
        3 * r,
        2 * v,
        bought(DesignKind::DysonLattice)
    ));
    says(format!(
        "Lose a one-world Colony afterward and you drop to {}",
        n.victory_target - c
    ));
    // #victory-target
    let targets: Vec<String> = rules.targets().iter().map(u32::to_string).collect();
    let (last, rest) = targets.split_last().unwrap();
    says(format!(
        "{} or {last}, and {} unless you change it.",
        rest.join(", "),
        n.victory_target
    ));
    says("<strong>Victory is checked only at the end of a round</strong>, after cleanup. There is no round limit. Ties go to the most worlds in Colonies, then the most stored resources, then the earliest seat.".into());
    // #cleanup-draw
}

#[test]
fn the_canonical_rulebook_states_the_same_battle_relics() {
    let n = Ruleset::standard().numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    // #alien-relics
    says(format!(
        "take one enemy Destroyer for good, if you have fewer than {} here.",
        n.fleets_per_hex
    ));
    says("see your rival’s four cards and take one for this battle.".into());
    says(format!(
        "Bring one of your ship groups from up to {} hexes away to your ships, Colony or Shipyard. Also playable when you are attacked.",
        n.horizon_reach
    ));
    says("Before you commit a battle card: take back one you used this battle.".into());
    says("Before you commit a battle card: your side takes no damage this volley.".into());
    says("After a battle: rebuild the ships you lost in it for free, at one of your Shipyards with no enemies. They bring no cards.".into());
    // #relic-timing
    says("Play battle relics from your regular hand; they are optional, and do not replace your battle card.".into());
    says("Before escapes, the attacker and then the defender may play start-of-battle relics. Only the defender may play Horizon Sail then".into());
    says("adds 2 more Prestige, again if War-Song lets you replay it.".into());
    says("The Silent Hour stops even Phase Lance, Flanking Maneuver and hits that strike first, so all your Destroyers fire".into());
    says("After the battle, the attacker and then the defender may play Phoenix Crucible.".into());
    // #relic-targeting and #relic-purchases
    says("in defense they may join the battle hex".into());
}

// Setup.

/// A table dealt from this crate's own stream.
fn dealt(rules: Ruleset, seed: u64) -> Game {
    Game::deal(rules, None, Box::new(Xorshift(seed)))
}

#[test]
fn setup_deals_the_board_each_kit_and_the_decks() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    step_says(
        StepKind::Setup,
        &format!(
            "The board is a hexagon of hexes, {} from its center hex to its rim.",
            n.board_radius
        ),
    );
    step_says(
        StepKind::Setup,
        &format!(
            "Each faction begins with its Colony, {} Move and {} Construct starters at level I, shuffled into its deck, and {} Life and {} Data, with a limit of {} for each resource: no units, no Shipyard, and no Matter or Energy. Each faction draws {}.",
            n.starting_moves,
            n.starting_constructs,
            n.starting_life,
            n.starting_data,
            n.starting_limit,
            n.opening_hand
        ),
    );
    step_says(
        StepKind::Setup,
        &format!(
            "Each market row's deck holds {} copies of each design of that row, normal and military mixed, shuffled, except {} of Strategy Core, {} of each Terraform, {} of each Upgrade, {} of each draw-two card and {} of each exchange card",
            n.market_copies,
            n.strategy_core_copies,
            n.terraform_copies,
            n.utility_copies,
            n.draw_copies,
            n.exchange_copies
        ),
    );
    step_says(
        StepKind::Setup,
        &format!(
            "and {} lie face up in the relic row. The Capacity Module supply holds {}.",
            n.face_up_relics, n.module_supply
        ),
    );
    step_says(
        StepKind::Setup,
        &format!(
            "the corner hex and the {} rim hexes along each side of it",
            n.portal_reach
        ),
    );

    let game = dealt(rules.clone(), 7);
    // The board: a home world for each seat, touching the rim, with its owner's
    // Colony at its center and Energy on its inward tile; neutral worlds and moons.
    let radius = n.board_radius;
    assert_eq!(game.players.len(), 4);
    let homes = game.homes();
    for (seat, &home) in homes.iter().enumerate() {
        assert_eq!(
            home.distance(CENTER),
            radius - 1,
            "home {seat} touches the rim"
        );
        let site = game.site(home).unwrap();
        assert_eq!((site.owner, site.colony), (Some(seat), true));
        assert_eq!(site.resource, Some(Resource::Matter));
        let inward = home
            .neighbours()
            .into_iter()
            .min_by_key(|n| n.distance(CENTER))
            .unwrap();
        assert_eq!(game.site(inward).unwrap().resource, Some(Resource::Energy));
        assert_eq!(game.clusters[seat].surveyed_by, [0, 1, 2, 3]);
    }
    let worlds: Vec<_> = game.clusters.iter().filter(|c| !c.moon).collect();
    let moons: Vec<_> = game.clusters.iter().filter(|c| c.moon).collect();
    assert_eq!((worlds.len(), moons.len()), (13, 4));
    assert_eq!(
        worlds.last().unwrap().center,
        CENTER,
        "the last neutral world"
    );
    for cluster in &game.clusters {
        let relics = game
            .sites
            .values()
            .filter(|s| game.clusters[s.cluster].center == cluster.center && s.relic)
            .count();
        let home = homes.contains(&cluster.center);
        assert_eq!(
            relics,
            usize::from(!home),
            "one relic site on {}",
            cluster.center
        );
    }
    assert!(game.sites.keys().all(|hex| hex.on_board(radius)));
    for &home in &homes {
        let six = worlds
            .iter()
            .filter(|w| !homes.contains(&w.center) && w.center.distance(home) == 6)
            .count();
        assert_eq!(six, 2, "two neutral world centers six steps from {home}");
    }
    // Without the corner portal the two corner worlds touch the rim. With it they sit
    // a hex further in.
    let corner = |game: &Game, edge: i32| {
        let has = |q, r| game.clusters.iter().any(|c| c.center == Hex::new(q, r));
        has(edge, -edge) && has(-edge, edge)
    };
    let edge = radius as i32 - 1;
    assert!(game.portals.is_empty());
    assert!(corner(&game, edge));
    let mut chosen = rules.clone();
    chosen.corner_portal = true;
    let linked = dealt(chosen, 7);
    assert!(corner(&linked, edge - 1));
    let entrances = 2 * n.portal_reach as usize + 1;
    assert_eq!(linked.portals.len(), 2 * entrances);
    assert!(
        linked
            .portals
            .iter()
            .all(|(a, b)| (b.q, b.r) == (a.r, a.q) && linked.portals[b] == *a)
    );
    // Each kit, after the first round's production: the Colony's Matter.
    for (seat, player) in game.players.iter().enumerate() {
        assert_eq!(player.hand.len() as u32, n.opening_hand, "seat {seat}");
        let starters = n.starting_moves + n.starting_constructs;
        assert_eq!((player.hand.len() + player.deck.len()) as u32, starters);
        let moves = player
            .hand
            .iter()
            .chain(&player.deck)
            .filter(|h| h.card == Card::Move);
        assert_eq!(moves.count() as u32, n.starting_moves);
        let stock = Resources::FREE
            .matter(n.hex_yield)
            .life(n.starting_life)
            .data(n.starting_data);
        assert_eq!(player.resources, stock, "seat {seat}");
        assert_eq!(player.limits, Resources::each(n.starting_limit));
        assert_eq!(
            game.count(seat, Unit::Fleet) + game.count(seat, Unit::Settler),
            0
        );
    }
    // The decks.
    let face_up = game.market.face_up().len() as u32;
    assert_eq!(face_up, 3 * n.market_slots);
    let in_decks: usize = game.market.decks.values().map(Vec::len).sum();
    let market_cards: u32 = DesignKind::ALL.iter().map(|&d| rules.copies_of(d)).sum();
    assert_eq!(face_up as usize + in_decks, market_cards as usize);
    assert_eq!(game.relics.row.len() as u32, n.face_up_relics);
    let mut relics: Vec<Card> = game
        .relics
        .row
        .iter()
        .chain(&game.relics.deck)
        .map(|h| h.card)
        .collect();
    relics.sort();
    relics.dedup();
    assert_eq!(relics.len(), Relic::ALL.len());
    assert_eq!(game.market.modules, n.module_supply);
    // The first round's Operations, the first seat on its turn.
    assert_eq!(game.round.number, 1);
    assert_eq!(game.round.phase, Phase::Operations);
    assert_eq!((game.round.first_player, game.round.active), (0, 0));
    assert_eq!(game.target, n.victory_target);
    // Every id is the card's key and the table's serial, as app.js names them.
    assert_eq!(game.next_card, 1 + 4 * 6 + u64::from(market_cards) + 16);
    assert!(
        game.players[0]
            .hand
            .iter()
            .all(|h| h.id.starts_with(&h.card.key()))
    );
    // The same stream deals the same table; another shuffles it differently.
    let again = dealt(rules.clone(), 7);
    assert_eq!(again.sites, game.sites);
    assert_eq!(again.players[2].deck, game.players[2].deck);
    let other = dealt(rules, 8);
    assert!(other.sites != game.sites || other.players[2].deck != game.players[2].deck);
}

#[test]
fn a_table_chooses_its_target_from_the_choices() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    step_says(
        StepKind::Victory,
        &format!(
            "The choices run from {} to {} in steps of {}; a save made before tables chose a target keeps its original goal of {}.",
            n.fewest_target, n.most_target, n.target_step, n.legacy_target
        ),
    );
    let targets = rules.targets();
    assert_eq!(targets.first(), Some(&n.fewest_target));
    assert_eq!(targets.last(), Some(&n.most_target));
    assert!(targets.windows(2).all(|w| w[1] - w[0] == n.target_step));
    assert!(targets.contains(&n.victory_target));
    for target in targets {
        let game = Game::deal(rules.clone(), Some(target), Box::new(Xorshift(1)));
        assert_eq!(game.target, target);
    }
    let odd = n.fewest_target + 1;
    assert_eq!(rules.target(Some(odd)), n.victory_target, "not a choice");
    assert_eq!(rules.target(None), n.victory_target);
    assert_eq!(rules.saved_target(None), n.legacy_target);
    assert_eq!(rules.saved_target(Some(n.most_target)), n.most_target);
}

// Automatic turns.

fn automatic(game: &Game, seat: usize) -> Option<CommandKind> {
    match game.automatic_action(seat) {
        Some(Action::Command {
            command,
            card: None,
        }) => Some(command),
        None => None,
        other => panic!("an automatic decision is a command: {other:?}"),
    }
}

#[test]
fn turns_with_nothing_to_decide_finish_by_themselves() {
    step_says(
        StepKind::AutomaticTurn,
        "The table finishes a turn that has nothing to decide, for the faction whose turn it is.",
    );
    step_says(
        StepKind::AutomaticTurn,
        "It waits while a battle is fought, a second build or hex is open, a Prismatic Reservoir is drafted or the game has ended, and while a trade offer needs your answer.",
    );
    // An empty hand, no stock: the table passes you to Buy, and the Buy turn ends.
    let mut game = Game::new(Ruleset::standard(), 2);
    assert_eq!(automatic(&game, 0), Some(CommandKind::Pass));
    assert_eq!(automatic(&game, 1), None, "not seat 1's turn");
    game.run(StepKind::AutomaticTurn);
    assert!(game.players[0].passed);
    assert_eq!(game.round.phase, Phase::Buy);
    assert_eq!(automatic(&game, 0), Some(CommandKind::FinishBuy));
    game.run(StepKind::AutomaticTurn);
    assert_eq!(
        (game.round.phase, game.round.active),
        (Phase::Operations, 1)
    );

    // After an action, only a Move II and a Fleet: the turn ends, the card kept.
    let mut game = Game::new(Ruleset::standard(), 2);
    hold(&mut game, 0, Card::MoveTwo, "move-1");
    place(&mut game, FAR, 0, FLEET);
    assert_eq!(automatic(&game, 0), None, "the Move is playable");
    game.round.actions_taken = 1;
    assert_eq!(automatic(&game, 0), Some(CommandKind::EndTurn));
    game.run(StepKind::AutomaticTurn);
    assert_eq!(game.round.active, 1);
    assert!(!game.players[0].passed);
    assert_eq!(ids(&game.players[0].hand), ["move-1"]);

    // A convertible Move holds nothing open after an action either.
    let mut game = Game::new(Ruleset::standard(), 2);
    hold(&mut game, 0, Card::Move, "move-1");
    place(&mut game, FAR, 0, FLEET);
    game.round.actions_taken = 1;
    assert_eq!(automatic(&game, 0), Some(CommandKind::EndTurn));

    // A battle, or a card to play, waits.
    let mut game = table();
    game.players[0].resources = Resources::FREE;
    assert_eq!(automatic(&game, 0), None, "a card to convert");
    game.players[0].hand.clear();
    place(&mut game, FAR, 0, FLEET);
    place(&mut game, FAR, 1, FLEET);
    game.attack_if_hostile(FAR, 0, FAR);
    assert!(game.battle.is_some());
    assert_eq!(automatic(&game, 0), None, "a battle");
}

#[test]
fn after_an_action_movement_next_turn_ends_the_turn_instead_of_passing() {
    let sentence = "But after an action, if movement is available next turn, your turn ends instead, without passing for the round.";
    step_says(StepKind::AutomaticTurn, sentence);
    // An unusable Colonize, a Move II and a Fleet, after an action: no card can
    // be played, and the turn ends rather than passing.
    let mut game = Game::new(Ruleset::standard(), 2);
    hold(&mut game, 0, Card::Colonize, "colonize-1");
    hold(&mut game, 0, Card::MoveTwo, "move-2");
    place(&mut game, FAR, 0, FLEET);
    game.round.actions_taken = 1;
    assert_eq!(automatic(&game, 0), Some(CommandKind::EndTurn));
    game.run(StepKind::AutomaticTurn);
    assert_eq!(game.round.active, 1);
    assert!(!game.players[0].passed);
}

#[test]
fn a_buy_turn_with_a_choice_waits() {
    step_says(
        StepKind::AutomaticTurn,
        "A Buy turn ends when you cannot buy, upgrade or trash anything",
    );
    let n = Ruleset::standard().numbers;
    let mut game = Game::new(Ruleset::standard(), 2);
    give(&mut game, 0, CommandKind::Pass);
    assert_eq!(automatic(&game, 0), Some(CommandKind::FinishBuy));
    // Enough for a Capacity Module.
    game.players[0].resources = Resources::each(n.module_price);
    assert_eq!(automatic(&game, 0), None);
    // One short in Data, with spare Life to trade at the bank.
    let short = Resources::each(n.module_price).data(0);
    game.players[0].resources = short.life(n.module_price + n.bank_rate);
    assert_eq!(automatic(&game, 0), None, "a bank exchange pays for it");
    game.players[0].resources = short.life(n.trash_price - 1);
    assert_eq!(automatic(&game, 0), Some(CommandKind::FinishBuy));
    // Enough to trash a card of its battle deck.
    game.players[0].resources = Resources::FREE.life(n.trash_price);
    assert_eq!(automatic(&game, 0), None);
    // Enough for another starter.
    game.players[0].resources = Resources::FREE.energy(n.move_price);
    assert_eq!(automatic(&game, 0), None);
}

#[test]
fn another_level_one_starter_is_always_for_sale() {
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::BuyStarter,
        &format!(
            "buy a level I Move for {} Energy or a level I Construct for {} Matter, as many as you can pay for; each enters your discard",
            n.move_price, n.construct_price
        ),
    );
    deal_says(
        DecisionKind::BuyStarter,
        "A bought starter converts and upgrades as the ones you began with do.",
    );
    let mut game = buying_table([
        (Row::Expensive, &[]),
        (Row::Moderate, &[]),
        (Row::Cheap, &[]),
    ]);
    game.players[0].resources = Resources::FREE
        .energy(2 * n.move_price)
        .matter(n.construct_price);
    let (buy_move, buy_construct) = (
        Choice::BuyStarter(Card::Move),
        Choice::BuyStarter(Card::Construct),
    );
    assert_eq!(
        deals(&game, 0, DecisionKind::BuyStarter),
        [buy_move.clone(), buy_construct.clone()]
    );
    let before = game.players[0].discard.len();
    deal(&mut game, 0, buy_move.clone());
    deal(&mut game, 0, buy_move);
    deal(&mut game, 0, buy_construct);
    assert_eq!(game.players[0].resources, Resources::FREE);
    let bought: Vec<Card> = game.players[0].discard[before..]
        .iter()
        .map(|h| h.card)
        .collect();
    assert_eq!(bought, [Card::Move, Card::Move, Card::Construct]);
    assert!(deals(&game, 0, DecisionKind::BuyStarter).is_empty());
    // Bought copies upgrade like the first ones.
    game.players[0].resources = Resources::FREE.data(n.upgrade_price);
    assert!(deals(&game, 0, DecisionKind::Upgrade).len() >= bought.len());
}

#[test]
fn a_bank_exchange_that_pays_for_an_order_holds_the_turn_open() {
    let sentences = [
        "On an Operations turn the table also waits when a bank exchange could pay for an order or relic you could then play.",
        "Posting or withdrawing a trade offer, discarding, and a bank exchange that pays for none of them never hold the turn open.",
    ];
    for sentence in sentences {
        step_says(StepKind::AutomaticTurn, sentence);
    }
    // A Construct II and a held Colony, one Data short of a Harvester.
    let n = Ruleset::standard().numbers;
    let harvester = cost(OrderKind::BuildHarvester);
    let mut game = table();
    game.players[0].hand.clear();
    hold(&mut game, 0, Card::ConstructTwo, "construct-2");
    own(&mut game, CENTER, 0, true, None);
    game.players[0].resources = harvester.data(0).matter(harvester.matter + n.bank_rate);
    assert!(game.legal_orders(0).is_empty());
    assert_eq!(automatic(&game, 0), None, "Matter to the bank pays for it");
    // One Matter fewer: an exchange is still open, but pays for nothing.
    game.players[0].resources.matter -= 1;
    let choices = game.legal_choices(0);
    assert!(choices.iter().any(|c| matches!(c, Choice::Bank { .. })));
    assert!(choices.iter().any(|c| matches!(c, Choice::Discard { .. })));
    assert_eq!(automatic(&game, 0), Some(CommandKind::Pass));
}

#[test]
fn bank_exchanges_are_planned_greedily_within_the_limits() {
    let n = Ruleset::standard().numbers;
    let mut game = Game::new(Ruleset::standard(), 1);
    game.players[0].resources = Resources::FREE.matter(n.bank_rate + 1).energy(n.bank_rate);
    let data = Cost::FREE.data(1);
    // Matter, the resource with most to spare, goes first.
    assert_eq!(
        game.bank_plan(0, &data),
        Some(vec![(Resource::Matter, Resource::Data)])
    );
    assert_eq!(
        game.bank_plan(0, &Cost::FREE.data(2)),
        Some(vec![
            (Resource::Matter, Resource::Data),
            (Resource::Energy, Resource::Data),
        ])
    );
    assert_eq!(game.bank_plan(0, &Cost::FREE.data(3)), None);
    // A cost above a limit is never funded.
    let over = Cost::FREE.life(n.starting_limit + 1);
    game.players[0].resources = Resources::each(n.max_limit);
    assert_eq!(game.bank_plan(0, &over), None);
    // An improved rate is spent first.
    game.players[0].resources = Resources::FREE.matter(n.bank_rate).energy(n.exchange_rate);
    game.players[0].exchange = vec![Resource::Energy];
    assert_eq!(
        game.bank_plan(0, &data),
        Some(vec![(Resource::Energy, Resource::Data)])
    );
}

#[test]
fn an_exchange_card_to_play_holds_a_buy_turn_open() {
    step_says(
        StepKind::AutomaticTurn,
        "An exchange card you could play holds your Buy turn open",
    );
    let sentence = "when you have nothing left to buy, upgrade, trash, convert, exchange or play.";
    assert!(RULEBOOK.contains(sentence), "rulebook.html: {sentence:?}");
    let mut game = Game::new(Ruleset::standard(), 2);
    let card = "barterNetwork-1";
    hold(&mut game, 0, Card::Design(DesignKind::BarterNetwork), card);
    give(&mut game, 0, CommandKind::Pass);
    assert_eq!(automatic(&game, 0), None, "Barter Network to play");
    let play = Choice::Exchange {
        card: card.into(),
        resource: Resource::Life,
    };
    game.choose(0, &play).unwrap();
    assert_eq!(automatic(&game, 0), Some(CommandKind::FinishBuy));
}

/// A number as the rulebook spells it out, up to sixteen.
fn spelled(n: usize) -> &'static str {
    const MORE: [&str; 6] = [
        "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
    ];
    WORDS
        .get(n)
        .copied()
        .unwrap_or_else(|| MORE[n - WORDS.len()])
}

/// The same with a capital first letter.
fn capital(word: &str) -> String {
    word[..1].to_uppercase() + &word[1..]
}

#[test]
fn the_canonical_rulebook_states_the_same_setup() {
    let rules = Ruleset::standard();
    let n = rules.numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    let game = dealt(rules.clone(), 11);
    let worlds = game.clusters.iter().filter(|c| !c.moon).count();
    let moons = game.clusters.len() - worlds;
    let neutral = worlds - game.players.len();
    let radius = n.board_radius;
    // #setup
    says(format!(
        "The galaxy is a hex board {} hexes across (radius {radius}, {} hexes). It holds <strong>{} seven-hex worlds</strong> and <strong>{} single-hex moons</strong>",
        2 * radius + 1,
        3 * radius * (radius + 1) + 1,
        spelled(worlds),
        spelled(moons)
    ));
    says("Every home has two neutral world centers six steps away,".into());
    says(format!(
        "There are <strong>{} relic sites</strong>: one on each of the {} neutral worlds and one on each moon.",
        spelled(neutral + moons),
        spelled(neutral)
    ));
    let starters = (n.starting_moves + n.starting_constructs) as usize;
    assert_eq!(starters, n.opening_hand as usize + 1, "the one left waits");
    says(format!(
        "<li><strong>{} starter cards</strong>{} Move and {} Construct, level I. Shuffle and draw {}; the sixth waits in your deck</li>",
        capital(spelled(starters)),
        n.starting_moves,
        n.starting_constructs,
        n.opening_hand
    ));
    says(format!(
        "<li><strong>{} Life and {} Data</strong>with a limit of {} for each resource</li>",
        n.starting_life, n.starting_data, n.starting_limit
    ));
    says(format!(
        "you open with {} Matter, {} Life and {} Data.",
        n.hex_yield, n.starting_life, n.starting_data
    ));
    // #market-tiers
    let designs = DesignKind::ALL.len();
    let cards: u32 = DesignKind::ALL.iter().map(|&d| rules.copies_of(d)).sum();
    says(format!(
        "{designs} designs, {cards} cards in all. There are {} copies of each design unless the table says otherwise.",
        spelled(n.market_copies as usize)
    ));
    for (text, copies) in [
        ("Strategy Core ({} cards)", n.strategy_core_copies),
        (
            "Terraform (three prices, {} cards each)",
            n.terraform_copies,
        ),
        ("Living Archives ({} cards each)", n.draw_copies),
        ("Clearing House ({} each)", n.exchange_copies),
        ("Upgrade (three prices, {} cards each)", n.utility_copies),
    ] {
        says(text.replace("{}", spelled(copies as usize)));
    }
    // The relic row.
    says(format!(
        "The relic deck holds <strong>{} different cards</strong> (<a href=\"#alien-relics\">card reference</a>), {} of them face up.",
        Relic::ALL.len() - 1, // Hourglass of Two Suns is excluded from the experiment.
        spelled(n.face_up_relics as usize)
    ));
    // #corner-portals
    says(format!(
        "Each corner has <strong>{} entrances</strong>: the corner hex and {} rim hexes along each side.",
        spelled(2 * n.portal_reach as usize + 1),
        spelled(n.portal_reach as usize)
    ));
}

#[test]
fn the_canonical_rulebook_distinguishes_parallel_and_sequential_buy_completion() {
    let says = |text: &str| assert!(RULEBOOK.contains(text), "rulebook.html: {text:?}");
    says("When all have finished, choose again.");
    says(
        "A Buy turn ends by itself when you have nothing left to buy, upgrade, trash, convert, exchange or play.",
    );
}

#[test]
fn the_canonical_rulebook_states_the_same_resource_limit_everywhere() {
    // The limit's sentences the other rulebook checks do not already read.
    let n = Ruleset::standard().numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    // #resources
    says(format!("Any capacity beyond {} is lost.", n.max_limit));
    // #storage-allocation, #storage-pile and #capacity-module
    says(format!(
        "You cannot buy one once all four of your limits are {}.",
        n.max_limit
    ));
    // #alien-relics (Folded Warehouse)
}

#[test]
fn an_upgrade_improves_each_of_your_buildings_once() {
    let n = Ruleset::standard().numbers;
    let order = OrderKind::UpgradeBuilding;
    says(
        order,
        &format!(
            "A Colony scores {} more Prestige, and the bank takes {} of one resource you choose for one of another, both while you hold it",
            n.upgrade_prestige, n.exchange_rate
        ),
    );
    says(
        order,
        "A building that is captured, destroyed or replaced loses its upgrade",
    );
    let mut game = table();
    let [farm, yard, rival, ..] = CENTER.neighbours();
    own(&mut game, CENTER, 0, true, None);
    own(&mut game, farm, 0, false, Some(Building::Harvester));
    own(&mut game, yard, 0, false, Some(Building::Shipyard));
    own(&mut game, rival, 1, false, Some(Building::Harvester));
    assert!(!can(&game, order, CENTER), "no Upgrade in hand");
    for (i, design) in [
        DesignKind::UpgradeData,
        DesignKind::UpgradeEnergy,
        DesignKind::UpgradeMatter,
        DesignKind::UpgradeData,
    ]
    .into_iter()
    .enumerate()
    {
        hold(&mut game, 0, Card::Design(design), &format!("upgrade-{i}"));
    }
    assert!(!can(&game, order, rival), "not your building");
    let before = game.prestige(0);
    for hex in [CENTER, farm, yard] {
        play(&mut game, order, hex);
        assert!(!can(&game, order, hex), "one upgrade per building");
    }
    assert_eq!(game.prestige(0), before + n.upgrade_prestige);
    assert_eq!(paid(&game), Resources::FREE);
    let made = |game: &Game, hex| game.site(hex).unwrap().owner_yield(&n);
    assert_eq!(made(&game, CENTER), n.hex_yield);
    assert_eq!(made(&game, farm), n.harvester_yield + n.upgrade_production);
    assert_eq!(made(&game, yard), n.hex_yield);

    // Each unit costs less of its own resource at the upgraded Shipyard.
    for (commission, saves) in [
        (OrderKind::CommissionSettler, Resource::Life),
        (OrderKind::CommissionExplorer, Resource::Data),
        (OrderKind::CommissionFleet, Resource::Energy),
    ] {
        let mut less = cost(commission);
        *less.get_mut(saves) -= n.upgrade_ship_discount;
        assert_eq!(game.cost_at(game.rules.order(commission), yard), less);
    }
    let mut built = game.clone();
    play(&mut built, OrderKind::CommissionFleet, yard);
    assert_eq!(
        paid(&built),
        game.cost_at(game.rules.order(OrderKind::CommissionFleet), yard)
    );

    // A captured Colony and a building built over another start anew.
    let theirs = game.prestige(1);
    game.capture_colony(CENTER, 1);
    assert_eq!(game.prestige(1), theirs + n.colony_prestige);
    game.build(farm, 1, Building::Harvester);
    assert_eq!(made(&game, farm), n.harvester_yield);
}

#[test]
fn an_upgraded_colony_trades_one_resource_at_the_better_rate_while_held() {
    let n = Ruleset::standard().numbers;
    let order = OrderKind::UpgradeBuilding;
    says(
        order,
        "Choose a resource none of your Colonies trades yet, while there is one",
    );
    deal_says(
        DecisionKind::PlayExchange,
        "a resource your upgraded Colony trades cannot be chosen",
    );
    let mut game = table();
    own(&mut game, CENTER, 0, true, None);
    own(&mut game, FAR, 0, true, None);
    let card = Card::Design(DesignKind::UpgradeData);
    hold(&mut game, 0, card, "upgrade-1");
    hold(&mut game, 0, card, "upgrade-2");
    let offered = |game: &Game, hex: Hex| -> Vec<String> {
        let plays = game.legal_orders(0).into_iter();
        plays
            .filter(|p| p.order == order && p.hex == hex && p.card == "upgrade-2")
            .map(|p| p.pick.expect("a Colony names a resource"))
            .collect()
    };
    assert_eq!(offered(&game, FAR), ["Matter", "Energy", "Life", "Data"]);
    let energy = Play {
        pick: Some("Energy".into()),
        ..legal(&game, order, CENTER).unwrap()
    };
    assert_eq!(energy.card, "upgrade-1");
    game.play(0, &energy).unwrap();
    assert_eq!(offered(&game, FAR), ["Matter", "Life", "Data"]);
    let rates = |game: &Game| Resource::ALL.map(|r| game.bank_rate(0, r));
    let (poor, good) = (n.bank_rate, n.exchange_rate);
    assert_eq!(rates(&game), [poor, good, poor, poor]);
    assert_eq!(game.bank_rate(1, Resource::Energy), n.bank_rate);
    // It outlasts the Buy turn, and no exchange card improves it again.
    hold(
        &mut game,
        0,
        Card::Design(DesignKind::BarterNetwork),
        "barter-1",
    );
    give(&mut game, 0, CommandKind::Pass);
    assert_eq!(deals(&game, 0, DecisionKind::PlayExchange).len(), 3);
    give(&mut game, 0, CommandKind::FinishBuy);
    assert_eq!(rates(&game), [poor, good, poor, poor]);
    game.capture_colony(CENTER, 1);
    assert_eq!(rates(&game), [poor; 4]);
    assert_eq!(game.bank_rate(1, Resource::Energy), n.bank_rate);
}

#[test]
fn battle_cards_are_trashed_down_to_what_a_battle_draws() {
    use TacticKind::*;
    let n = Ruleset::standard().numbers;
    deal_says(
        DecisionKind::Trash,
        &format!(
            "while you keep more than the {} a battle draws",
            n.battle_draw
        ),
    );
    deal_says(
        DecisionKind::Trash,
        "A trashed battle card leaves your battle deck when the next round begins.",
    );
    let mut game = table();
    game.players[0].military = vec![TorpedoSpread];
    game.start_buy(0);
    game.players[0].resources = Resources::each(n.max_limit);
    // Bought during this Buy turn: it counts, but waits.
    game.players[0].military.push(PhaseLance);
    let kinds = [ConcentratedFire, DefensiveScreen, FlankingManeuver];
    assert_eq!(
        game.trashable_tactics(0),
        [&kinds[..], &[TorpedoSpread]].concat()
    );
    let played = vec![FlankingManeuver, DefensiveScreen, FlankingManeuver];
    game.players[0].battle_discard = played.clone();
    let trash = |tactic| Choice::TrashTactic {
        tactic,
        pay: Resource::Life,
    };
    deal(&mut game, 0, trash(FlankingManeuver));
    deal(&mut game, 0, trash(TorpedoSpread));
    assert_eq!(game.players[0].military, [PhaseLance]);
    assert_eq!(game.trashable_tactics(0), kinds);
    deal(&mut game, 0, trash(FlankingManeuver));
    deal(&mut game, 0, trash(ConcentratedFire));
    assert_eq!(
        game.players[0].resources.life,
        n.max_limit - 4 * n.trash_price
    );
    assert!(game.trashable_tactics(0).is_empty(), "four are left");
    // They leave the deck when the next round begins, and then no more copies count
    // as played than it holds.
    let kept = n.battle_draw as usize;
    assert_eq!(game.battle_deck(0).len(), kept + 4);
    assert_eq!(game.players[0].battle_discard, played);
    game.settle_battle_decks();
    assert_eq!(game.battle_deck(0).len(), kept);
    assert_eq!(game.players[0].battle_discard, [DefensiveScreen]);
    assert_eq!(game.battle_deck(1).len(), 6, "the others keep theirs");
}

/// [`table`] where seat 0 holds the Colony at [`CENTER`], with two Terraform cards.
fn terraform_table() -> Game {
    let mut game = table();
    own(&mut game, CENTER, 0, true, None);
    let card = Card::Design(DesignKind::TerraformData);
    hold(&mut game, 0, card, "terraform-1");
    hold(&mut game, 0, card, "terraform-2");
    game
}

/// Terraforms each of these spaces for seat 0.
fn terraform_all(game: &mut Game, spaces: &[Hex]) {
    for &hex in spaces {
        game.terraform(hex, 0, Resource::Life);
    }
}

#[test]
fn terraform_adds_a_hex_like_any_other_in_a_worlds_next_ring() {
    let n = Ruleset::standard().numbers;
    let order = OrderKind::Terraform;
    says(
        order,
        "The next ring is the first one around the world that is not full, and any of its spaces will do, in any order.",
    );
    let mut game = terraform_table();
    let (space, beyond) = (Hex::new(2, -1), Hex::new(3, -1));

    // Any space of the first ring, whoever has ships there, and none beyond it.
    place(&mut game, space, 1, FLEET);
    let rings = game.rings_around(CENTER);
    assert!(rings[0].iter().all(|&hex| can(&game, order, hex)));
    assert!(!can(&game, order, CENTER) && !can(&game, order, beyond));
    let choices = game.legal_orders(0);
    let choices = choices
        .iter()
        .filter(|p| p.order == order && p.hex == space);
    assert_eq!(choices.count(), 2 * Resource::ALL.len());
    play(&mut game, order, space);
    assert_eq!(game.units(space, 1), FLEET);
    assert_eq!(paid(&game), Resources::FREE);
    let added = game.site(space).unwrap();
    assert_eq!((added.cluster, added.owner), (0, None));
    assert!(!can(&game, order, space));
    assert!(!can(&game, order, beyond), "the first ring is not full");
    let mut full = game.clone();
    let rest: Vec<Hex> = rings[0].iter().copied().filter(|&h| h != space).collect();
    terraform_all(&mut full, &rest);
    assert!(can(&full, order, beyond), "the second ring opens");

    play(&mut game, OrderKind::BuildHarvester, space);
    let added = game.site(space).unwrap();
    assert_eq!(added.owner, Some(0));
    assert_eq!(added.owner_yield(&n), n.harvester_yield);
    // A captor may replace the Harvester there, as on the world itself.
    game.capture_colony(CENTER, 1);
    assert!(game.enemy_harvester_on_held_world(space, 1));
}

#[test]
fn a_world_grows_by_at_most_three_rings_and_never_merges() {
    let n = Ruleset::standard().numbers;
    let order = OrderKind::Terraform;
    says(order, &format!("and so on, {} at most", n.most_rings));
    says(
        order,
        "Worlds never merge: a new hex may touch another world, held or not, and nothing happens.",
    );
    let limit = WORDS[n.most_rings as usize];
    assert!(RULEBOOK.contains(&format!(
        "A world has <strong>{limit} rings at most</strong>"
    )));
    let mut game = terraform_table();
    let before = game.prestige(0);
    let rings = game.rings_around(CENTER);
    assert_eq!(rings.len() as u32, n.most_rings);
    for (i, ring) in rings.iter().enumerate() {
        assert_eq!(game.full_rings(0) as usize, i);
        terraform_all(&mut game, ring);
    }
    // The last ring touches the world at FAR, which stays nobody's.
    assert!(FAR.neighbours().iter().any(|hex| rings[2].contains(hex)));
    assert_eq!(game.clusters[2].joined, None);
    assert_eq!(game.colony_owner(2), None);
    assert_eq!(game.colonies(0), 1);
    assert_eq!(
        game.prestige(0),
        before + n.most_rings * n.ring_prestige,
        "each full ring scores"
    );
    assert!(game.terraform_spaces(0).is_empty(), "it grows no further");
}

#[test]
fn a_space_in_two_rings_goes_to_one_world_and_ends_the_others_ring() {
    let n = Ruleset::standard().numbers;
    let order = OrderKind::Terraform;
    says(
        order,
        "the one with fewer spaces left in it gets the hex, then the nearer one",
    );
    says(
        order,
        "it can no longer be filled, and no ring beyond it opens. Rings already full keep scoring.",
    );
    let mut game = terraform_table();
    own(&mut game, FAR, 0, true, None);
    let rings = game.rings_around(CENTER);
    terraform_all(&mut game, &rings[0]);
    // In the second ring of one world and the first of the other.
    let shared = Hex::new(-3, 0);
    let left = |game: &Game, world: usize| {
        let mut ring = game.growing_ring(world);
        ring.retain(|&hex| !game.ring_filled(world, hex));
        ring
    };
    let (ours, theirs) = (left(&game, 0), left(&game, 2));
    assert!(ours.contains(&shared) && theirs.contains(&shared));
    assert!(ours.len() > theirs.len());
    assert_eq!(game.terraform_world(shared, 0), Some(2), "fewer left");
    let apart: Vec<Hex> = ours
        .iter()
        .copied()
        .filter(|h| !theirs.contains(h))
        .collect();
    let more = ours.len() - theirs.len();
    terraform_all(&mut game, &apart[..more]);
    assert_eq!(left(&game, 0).len(), theirs.len());
    assert_eq!(game.terraform_world(shared, 0), Some(2), "nearer");
    let mut fewer = game.clone();
    terraform_all(&mut fewer, &apart[more..=more]);
    assert_eq!(fewer.terraform_world(shared, 0), Some(0), "fewer left");

    // The hex ends the other world's ring, though the seat holds both.
    let before = game.prestige(0);
    play(&mut game, order, shared);
    assert_eq!(game.site(shared).unwrap().cluster, 2);
    assert!(game.growing_ring(0).is_empty());
    assert!(!can(&game, order, apart[more]));
    assert_eq!(game.prestige(0), before, "the full ring still scores");
    assert_eq!(before, 2 * n.colony_prestige + n.ring_prestige);
}

#[test]
fn matter_creation_adds_two_hexes_as_one_action() {
    deal_says(
        DecisionKind::SecondHex,
        "if the first fills a ring, the second may start the next",
    );
    deal_says(DecisionKind::SecondHex, "Both hexes are one action.");
    command_says(
        CommandKind::FinishTerraform,
        "After Matter Creation's first hex, you may stop instead of adding a second.",
    );
    let order = OrderKind::Terraform;
    let mut game = table();
    own(&mut game, CENTER, 0, true, None);
    let rings = game.rings_around(CENTER);
    let (last, rest) = rings[0].split_last().unwrap();
    terraform_all(&mut game, rest);
    let card = Card::Design(DesignKind::MatterCreation);
    hold(&mut game, 0, card, "matterCreation-1");
    let ready = game.clone();
    let kind = DecisionKind::SecondHex;
    assert!(deals(&game, 0, kind).is_empty());
    play(&mut game, order, *last);
    assert_eq!(game.pending_hex, Some((0, "matterCreation-1".to_string())));
    assert_eq!(game.round.actions_taken, 0);
    assert!(game.legal_orders(0).is_empty());
    assert!(!may(&game, 0, CommandKind::EndTurn) && !may(&game, 0, CommandKind::Pass));
    let choices = deals(&game, 0, kind);
    assert_eq!(choices.len(), rings[1].len() * Resource::ALL.len());
    let second = Choice::SecondHex {
        hex: rings[1][0],
        resource: Resource::Data,
    };
    let mut both = game.clone();
    deal(&mut both, 0, second);
    let added = both.site(rings[1][0]).unwrap();
    assert_eq!((added.cluster, added.resource), (0, Some(Resource::Data)));
    assert_eq!((&both.pending_hex, both.round.actions_taken), (&None, 1));

    // Or it stops after one.
    give(&mut game, 0, CommandKind::FinishTerraform);
    assert_eq!((&game.pending_hex, game.round.actions_taken), (&None, 1));

    // With no space for a second, the card is finished after one.
    let mut game = ready;
    let blocker = game.sites[&FAR].clone();
    game.sites.insert(rings[1][0], blocker);
    play(&mut game, order, *last);
    assert_eq!((&game.pending_hex, game.round.actions_taken), (&None, 1));
}

#[test]
fn a_home_world_is_never_captured() {
    says(
        OrderKind::Capture,
        "A faction's home world can never be captured.",
    );
    let mut game = table();
    own(&mut game, CENTER, 1, true, None);
    place(&mut game, CENTER, 0, ESCORTED);
    assert!(can(&game, OrderKind::Capture, CENTER));
    game.clusters[0].home = true;
    assert!(!can(&game, OrderKind::Capture, CENTER));
}

#[test]
fn a_moon_is_terraformed_like_an_empty_space() {
    let order = OrderKind::Terraform;
    says(
        order,
        "A hidden moon in the space you fill is terraformed too, and surveyed for everyone.",
    );
    says(
        order,
        "You may not terraform a moon with another faction's Shipyard.",
    );
    let mut game = table();
    own(&mut game, CENTER, 0, true, None);
    // The moon stands in the first ring.
    let moon = Hex::new(2, 0);
    let site = game.sites.remove(&MOON).unwrap();
    game.sites.insert(moon, site);
    game.clusters[1].center = moon;
    game.sites.get_mut(&moon).unwrap().relic = true;
    let card = Card::Design(DesignKind::TerraformEnergy);
    hold(&mut game, 0, card, "terraform-1");
    assert!(can(&game, order, moon), "seat 0 has surveyed it");
    own(&mut game, moon, 1, false, Some(Building::Shipyard));
    assert!(!can(&game, order, moon), "a rival's Shipyard");
    own(&mut game, moon, 0, false, Some(Building::Shipyard));
    let mut yard = game.clone();
    play(&mut yard, order, moon);
    let site = yard.site(moon).unwrap();
    assert_eq!(
        (site.owner, site.building),
        (Some(0), Some(Building::Shipyard))
    );
    // Hidden from seat 0: legal all the same, and everyone sees it afterwards.
    let site = game.sites.get_mut(&moon).unwrap();
    (site.owner, site.building) = (None, None);
    game.clusters[1].surveyed_by.clear();
    let worlds = game.colonies(0);
    play(&mut game, order, moon);
    let site = game.site(moon).unwrap();
    assert!(!site.is_moon() && site.relic, "its relic stays");
    assert_eq!(game.clusters[1].surveyed_by, [0, 1]);
    assert_eq!(game.clusters[1].joined, Some(0));
    assert_eq!(game.colonies(0), worlds, "a moon is not a world");
    assert!(
        game.players[0]
            .in_play
            .iter()
            .any(|h| h.id == "terraform-1")
    );
    assert_eq!(game.round.actions_taken, 1);
    assert!(game.may_build_on_world(moon, 0));
    assert!(!can(&game, order, moon));
}
