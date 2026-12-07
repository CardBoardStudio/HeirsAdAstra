//! The printed rulebook's statements, checked against the engine, and `rules.rs`
//! checked against the canonical rulebook (`prototypes/galactic-reach/rulebook.html`).
use heirs_rules::{
    Building, Card, Cluster, Cost, Game, Group, HeldCard, Hex, OrderKind, Play, Resource,
    Resources, Ruleset, Site, Unit, Units, fill,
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
    game.turn = Some(0);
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
    game.turn = Some(1);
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

    // A Move ends the turn.
    let mut game = moving_table();
    place(&mut game, SPACE, 0, ESCORTED);
    make_move(&mut game, "move-1", SPACE, ESCORTED, SPACE);
    assert_eq!(game.turn, None);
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
    assert_eq!(game.turn, Some(0), "the turn is still open");
    assert_eq!(game.actions_taken, 1 + builds as u32);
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
fn every_order_cites_a_section_the_canonical_rulebook_has() {
    for order in &Ruleset::standard().orders {
        assert!(
            RULEBOOK.contains(&format!("id=\"{}\"", order.section)),
            "{}: no #{} in rulebook.html",
            order.name,
            order.section
        );
    }
}
