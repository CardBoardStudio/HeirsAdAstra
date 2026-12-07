//! The printed rulebook's statements, checked against the engine, and `rules.rs`
//! checked against the canonical rulebook (`prototypes/galactic-reach/rulebook.html`).
use heirs_rules::{
    Action, Building, Card, Cluster, CommandKind, Cost, Game, Group, HeldCard, Hex, OrderKind,
    Phase, Play, Resource, Resources, Rule, Ruleset, Site, StepKind, Unit, Units, fill,
};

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
            surveyed_by: vec![0, 1],
        },
        Cluster {
            center: MOON,
            moon: true,
            surveyed_by: vec![0],
        },
        Cluster {
            center: FAR,
            moon: false,
            surveyed_by: vec![0, 1],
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
    says(
        OrderKind::Capture,
        "every other building on the world keeps its owner",
    );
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
    assert!(
        !can(&game, OrderKind::BuildShipyard, enemy),
        "a Shipyard never replaces one"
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
        "On an empty hex you already own, you may build too, on any world, even one whose Colony you do not hold",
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
            n.settler_limit,
            "Settlers",
            Some(Card::Colonize),
        ),
        (
            OrderKind::CommissionExplorer,
            Unit::Explorer,
            n.explorer_limit,
            "Explorers",
            Some(Card::ProbeExcavate),
        ),
        (
            OrderKind::CommissionFleet,
            Unit::Fleet,
            n.fleet_limit,
            "Fleets",
            None,
        ),
    ];
    for (kind, unit, limit, plural, brings) in cases {
        says(kind, &format!("pay {} at a Shipyard you own", cost(kind)));
        says(kind, &format!("at most {limit} {plural} on the map"));

        let (mut game, yard) = shipyard();
        assert!(!can(&game, kind, CENTER), "{kind:?}: only at a Shipyard");
        spread(&mut game, unit, limit - 1);
        play(&mut game, kind, yard);
        assert_eq!(paid(&game), cost(kind));
        assert_eq!(game.count(0, unit), limit);
        assert_eq!(
            game.players[0].discard.first().map(|h| h.card),
            brings,
            "{kind:?}"
        );
        hold(&mut game, 0, Card::Construct, "construct-2");
        assert!(!can(&game, kind, yard), "{kind:?}: the limit is {limit}");
    }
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
    assert_eq!(game.battles, vec![yard]);
}

#[test]
fn orders_need_their_card_and_the_turn() {
    let (mut game, yard) = shipyard();
    game.players[0].hand.retain(|h| h.card != Card::Construct);
    hold(&mut game, 0, Card::Other, "construct-9");
    assert!(
        !can(&game, OrderKind::CommissionFleet, yard),
        "Construct II is not ported"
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
        &format!("Move II adds {}", n.move_two_bonus),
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
    assert!(game.battles.is_empty());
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
    assert_eq!(game.battles, vec![middle]);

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
    assert!(game.battles.is_empty());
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

/// The seat takes an action this crate does not port, such as a trade offer.
fn act(game: &mut Game, seat: usize) {
    assert_eq!(game.round.active, seat);
    game.complete_action(false);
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
    assert!(game.legal_actions(0).is_empty(), "seat 0 has passed");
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
        "nobody has passed yet, and the first player takes the first turn",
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
    hold(&mut game, 0, Card::Hourglass, "hourglass-1");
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
    hold(&mut game, 0, Card::Hourglass, "hourglass-2");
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
fn each_round_begins_with_production_from_hexes_harvesters_and_ships() {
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
        &format!(
            "Your Settlers or Fleets on any world hex produce {} more of its resource, whoever owns the hex: once per faction per hex, however many ships",
            n.ship_yield
        ),
    );
    step_says(
        StepKind::Produce,
        "Moons, and Explorers on their own, produce nothing. Enemy ships never stop your production",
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

    end_round(&mut game);
    assert_eq!(game.round.phase, Phase::Operations);
    let matter = n.harvester_yield + n.hex_yield + n.ship_yield;
    assert_eq!(
        game.players[0].resources,
        Resources::FREE
            .matter(matter)
            .life(n.hex_yield)
            .data(n.ship_yield),
        "the Harvester, the Shipyard's hex and one crowd of ships; the Colony; \
         ships on seat 1's Colony; nothing from the Explorer or the moon"
    );
    assert_eq!(
        game.players[1].resources,
        Resources::FREE.life(n.ship_yield).data(n.hex_yield),
        "its Colony despite seat 0's Fleet; its Fleet on seat 0's Colony"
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
        number_after("Explorer</span></th><td>A Probe / Excavate card</td><td>"),
        n.explorer_limit
    );
    assert_eq!(
        number_after("Fleet</span></th><td>No card</td><td>"),
        n.fleet_limit
    );
    assert_eq!(
        number_after("holds the world and scores "),
        n.colony_prestige
    );
    assert_eq!(number_after("<td>Produces "), n.harvester_yield);
    assert!(RULEBOOK.contains(&format!(
        "at most <strong>{} of your Fleets</strong> may share a hex",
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
        "<strong>Speed:</strong> Settlers move {}, Fleets {}, Explorers {}. Each hex step costs {} movement. Move II adds {},",
        n.settler_speed, n.fleet_speed, n.explorer_speed, n.step_cost, n.move_two_bonus
    ));
    says("A group that starts its move on a hostile hex may leave it.".into());
    // #corner-portals, and the Move card's own text.
    says(format!(
        "<strong>Crossing costs {} movement</strong>",
        n.portal_cost
    ));
    says(format!(
        "Crossing the corner portal costs {} movement.",
        n.portal_cost
    ));
    // #setup
    let r = n.board_radius;
    says(format!(
        "hex board {} hexes across (radius {r}, {} hexes)",
        2 * r + 1,
        3 * r * (r + 1) + 1
    ));
    // #round, and #operations-actions: the turn rule the Move order states.
    says("Take any number of non-movement actions, or one movement action by itself.".into());
    says("On an Operations turn, take <strong>any number of non-movement actions</strong>".into());
    says("<strong>Movement must be your only action.</strong> Play it first and your turn ends after it fully resolves. You cannot move after any non-movement action on that turn.".into());
}

#[test]
fn the_canonical_rulebook_states_the_same_rounds_and_turns() {
    let n = Ruleset::standard().numbers;
    let says = |text: String| assert!(RULEBOOK.contains(&text), "rulebook.html: {text:?}");
    // #start: your first minute. A turn takes any number of non-movement orders, or a
    // Move as its first and only action, as the End turn command and the Move order
    // state, not one action. It does not say the next faction acts: once every other
    // faction has passed, the last one takes its turns in a row (Turn order).
    says("<li><strong>Take your turn.</strong> Convert any cards you need, then use any number of non-movement orders and trade offers. A move must be your turn’s first and only action.</li>".into());
    assert!(!RULEBOOK.contains("Take one action."));
    assert!(!RULEBOOK.contains("the next faction acts"));
    // #round
    says("Every round runs Produce, Operations, Buy, then Cleanup &amp; draw.".into());
    says("<strong>Buy</strong>Passing starts your own Buy turn at once. Then play resumes with the next faction still in Operations.".into());
    says(format!(
        "everyone draws {} and the first player moves one seat on.",
        n.hand_size
    ));
    says("Once you pass, you cannot return to Operations that round.".into());
    // #operations-actions
    says("After any action, keep playing or choose <strong>End turn</strong> to stay in Operations for your next turn. <strong>Pass &amp; buy</strong> instead leaves Operations for the rest of the round. Once every other faction has passed, your turns follow one another until you pass too.".into());
    // #cleanup-draw
    says(format!(
        "You draw your next {} cards at the end of the round",
        WORDS[n.hand_size as usize]
    ));
    says("Whenever you must draw from an empty deck, shuffle your discard pile into a new deck. No hand is drawn after the game ends.".into());
    says(format!(
        "You draw your last deck card, shuffle your discard, this round’s purchases included, into a new deck, and draw {} more.",
        WORDS[n.hand_size as usize - 1]
    ));
    // #buy
    says("Choose <strong>Finish Buy</strong> when you are done; you cannot return to Operations this round.".into());
    // #relic-chains
    says(format!(
        "Playing Hourglass ends your ordinary turn, then grants exactly {} {}-card bonus turns, each limited to {} card even though normal turns have no action limit.",
        WORDS[n.bonus_turns as usize],
        WORDS[n.bonus_turn_limit as usize],
        WORDS[n.bonus_turn_limit as usize]
    ));
    says("a movement card may be the sole action of a bonus turn".into());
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
    says(format!(
        "<tr><th>Your Settlers or Fleets on any planet hex</th><td>{} more of that hex’s resource, whoever owns the hex. Once per faction per hex, however many ships.</td></tr>",
        n.ship_yield
    ));
    says("<tr><th>Moons, and Explorers on their own</th><td>Nothing.</td></tr>".into());
    says("Enemy ships never stop your production.".into());
    // #resources: limits and overflow.
    says(format!(
        "Each resource starts with a limit of {}",
        n.starting_limit
    ));
    says("Space for one resource never holds another".into());
    says("Whenever you gain resources, anything above that resource’s limit is discarded at once, with no prompt".into());
    // #setup: the starting kit.
    says(format!(
        "with a limit of {} for each resource.",
        n.starting_limit
    ));
}

#[test]
fn every_rule_cites_a_section_the_canonical_rulebook_has() {
    let rules = Ruleset::standard();
    let cited = rules
        .steps
        .iter()
        .map(|r| (r.name(), r.section()))
        .chain(rules.commands.iter().map(|r| (r.name(), r.section())))
        .chain(rules.orders.iter().map(|r| (r.name(), r.section())));
    for (name, section) in cited {
        assert!(
            RULEBOOK.contains(&format!("id=\"{section}\"")),
            "{name}: no #{section} in rulebook.html"
        );
    }
}
