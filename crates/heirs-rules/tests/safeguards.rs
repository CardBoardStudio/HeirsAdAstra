//! The four safeguards that keep the rule text and the engine one thing, for every
//! kind of rule: orders, the round's steps, turn commands, decisions (a battle's,
//! the market's and the cards'), tactics and the market's card designs.
use heirs_rules::{
    CommandKind, DecisionKind, DesignKind, Game, Hex, OrderKind, Ruleset, Site, StepKind,
    TacticKind, render,
};
use std::path::{Path, PathBuf};
use std::process::Command;

/// Builds one fixture from `tests/compile_fail/` as a binary of a scratch package
/// that depends on this crate without its `adapter` feature (and so on nothing
/// from the registry). Returns whether it compiled, and the compiler's messages.
fn compile(fixture: &str) -> (bool, String) {
    let crate_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let scratch = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("compile-fail");
    std::fs::create_dir_all(&scratch).unwrap();
    let bins: String = [
        "clean",
        "digit_in_rule",
        "missing_doc",
        "digit_in_number",
        "number_missing_doc",
        "digit_in_step",
        "command_missing_doc",
        "digit_in_tactic",
        "decision_missing_doc",
        "digit_in_design",
    ]
    .iter()
    .map(|name| {
        let path = crate_dir
            .join("tests/compile_fail")
            .join(format!("{name}.rs"));
        format!(
            "[[bin]]\nname = \"{name}\"\npath = {:?}\n\n",
            path.display().to_string()
        )
    })
    .collect();
    let manifest = format!(
        "[package]\nname = \"heirs-rules-compile-fail\"\nversion = \"0.0.0\"\nedition = \"2024\"\npublish = false\n\n\
         [dependencies]\nheirs-rules = {{ path = {:?}, default-features = false }}\n\n{bins}[workspace]\n",
        crate_dir.display().to_string()
    );
    std::fs::write(scratch.join("Cargo.toml"), manifest).unwrap();
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| env!("CARGO").into());
    let output = Command::new(cargo)
        .args([
            "check",
            "--offline",
            "--quiet",
            "--message-format=short",
            "--bin",
            fixture,
        ])
        .arg("--manifest-path")
        .arg(scratch.join("Cargo.toml"))
        .arg("--target-dir")
        .arg(scratch.join("target"))
        .env_remove("CARGO_TARGET_DIR")
        .env_remove("RUSTFLAGS")
        .output()
        .expect("run cargo");
    (
        output.status.success(),
        String::from_utf8_lossy(&output.stderr).into_owned(),
    )
}

fn fails_with(fixture: &str, message: &str) {
    let (compiled, stderr) = compile(fixture);
    assert!(!compiled, "{fixture} should not compile");
    assert!(
        stderr.contains(message),
        "{fixture} failed without saying {message:?}:\n{stderr}"
    );
}

/// One test, so the fixtures build one after another in one scratch target.
#[test]
fn rule_text_with_a_digit_or_without_a_doc_comment_does_not_compile() {
    let (compiled, stderr) = compile("clean");
    assert!(compiled, "the control fixture must compile:\n{stderr}");
    fails_with(
        "digit_in_rule",
        "rule `Colonize` has a digit in its text; quote the number by name",
    );
    fails_with(
        "missing_doc",
        "rule `Colonize` has no doc comment; its doc comment is its rulebook text",
    );
    fails_with(
        "digit_in_number",
        "number `settler_limit` has a digit in its text",
    );
    fails_with(
        "number_missing_doc",
        "number `settler_limit` has no doc comment",
    );
    // Steps and commands are rules too.
    fails_with(
        "digit_in_step",
        "rule `CleanupDraw` has a digit in its text; quote the number by name",
    );
    fails_with(
        "command_missing_doc",
        "rule `EndTurn` has no doc comment; its doc comment is its rulebook text",
    );
    // And so are a battle's decisions and tactics.
    fails_with(
        "digit_in_tactic",
        "rule `RailBattery` has a digit in its text; quote the number by name",
    );
    fails_with(
        "decision_missing_doc",
        "rule `Stay` has no doc comment; its doc comment is its rulebook text",
    );
    // And so is a market card's design.
    fails_with(
        "digit_in_design",
        "rule `IonThrusters` has a digit in its text; quote the number by name",
    );
}

#[test]
fn a_misspelt_placeholder_fails_the_rulebook_and_names_the_rule() {
    let mut rules = Ruleset::standard();
    rules.order_mut(OrderKind::CommissionSettler).text =
        " You may have at most {setler_limit} Settlers on the map.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `CommissionSettler`"), "{error}");
    assert!(error.contains("{setler_limit}"), "{error}");

    rules.order_mut(OrderKind::CommissionSettler).text = " Pay {cost.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `CommissionSettler`"), "{error}");

    // The round's steps and the turn commands print the same way.
    let mut rules = Ruleset::standard();
    let cleanup = rules
        .steps
        .iter_mut()
        .find(|s| s.kind == StepKind::CleanupDraw)
        .unwrap();
    cleanup.text = " Everyone draws {hand_sise}.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `CleanupDraw`"), "{error}");
    assert!(error.contains("{hand_sise}"), "{error}");

    let mut rules = Ruleset::standard();
    rules.command_mut(CommandKind::Hourglass).text = " Play {crad}.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `Hourglass`"), "{error}");

    // So do a battle's decisions and tactics.
    let mut rules = Ruleset::standard();
    let escape = rules
        .decisions
        .iter_mut()
        .find(|d| d.kind == DecisionKind::Escape)
        .unwrap();
    escape.text = " Pay {escape_costs} Energy.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `Escape`"), "{error}");
    assert!(error.contains("{escape_costs}"), "{error}");

    let mut rules = Ruleset::standard();
    rules.tactic_mut(TacticKind::RailBattery).text = " +{atack} hits.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `RailBattery`"), "{error}");

    // And the market's decisions and card designs.
    let mut rules = Ruleset::standard();
    let bank = rules
        .decisions
        .iter_mut()
        .find(|d| d.kind == DecisionKind::BankExchange)
        .unwrap();
    bank.text = " Give {bank_rates} of one resource.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `BankExchange`"), "{error}");
    assert!(error.contains("{bank_rates}"), "{error}");

    let mut rules = Ruleset::standard();
    rules.design_mut(DesignKind::DysonLattice).text = " Gain {prestiege} Prestige.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `DysonLattice`"), "{error}");

    // And cards played on their own terms: what a design gives, a relic's decision,
    // and a card's command.
    let mut rules = Ruleset::standard();
    rules.design_mut(DesignKind::IonThrusters).text = " Move with +{rnage} range.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `IonThrusters`"), "{error}");
    assert!(error.contains("{rnage}"), "{error}");

    let mut rules = Ruleset::standard();
    let echoes = rules
        .decisions
        .iter_mut()
        .find(|d| d.kind == DecisionKind::EchoesOfTheFirstDawn)
        .unwrap();
    echoes.text = " Return up to {echo_returns} cards.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `EchoesOfTheFirstDawn`"), "{error}");

    let mut rules = Ruleset::standard();
    rules.command_mut(CommandKind::ConstructDraw).text = " Draw {level_three_drew}.\n";
    let error = render(&rules).unwrap_err();
    assert!(error.contains("rule `ConstructDraw`"), "{error}");
}

#[test]
fn the_rules_as_written_print_without_errors() {
    let rulebook = render(&Ruleset::standard()).unwrap();
    assert!(
        !rulebook.contains('{'),
        "an unfilled placeholder:\n{rulebook}"
    );
}

/// A world of one center hex where seat 0 holds the Colony and a Shipyard beside
/// it, and holds a Construct card and plenty of every resource.
fn shipyard_table(rules: Ruleset) -> (Game, Hex) {
    use heirs_rules::{Building, Card, Cluster, HeldCard, Resource};
    let mut game = Game::new(rules, 2);
    let center = Hex::new(0, 0);
    let yard = Hex::new(1, 0);
    game.clusters.push(Cluster {
        center,
        moon: false,
        surveyed_by: vec![0, 1],
        located_by: vec![],
    });
    let site = |colony, building| Site {
        cluster: 0,
        resource: Some(Resource::Matter),
        owner: Some(0),
        colony,
        building,
        conquest: Some(false),
        original_founder: Some(0),
        relic: false,
    };
    game.sites.insert(center, site(true, None));
    game.sites
        .insert(yard, site(false, Some(Building::Shipyard)));
    game.players[0].resources = heirs_rules::Resources::FREE
        .matter(9)
        .energy(9)
        .life(9)
        .data(9);
    game.players[0].hand.push(HeldCard {
        id: "construct-1".into(),
        card: Card::Construct,
    });
    game.round.active = 0;
    (game, yard)
}

#[test]
fn a_changed_price_reaches_the_printed_rule_and_the_engine_with_nothing_else_edited() {
    let standard = Ruleset::standard();
    let mut repriced = standard.clone();
    repriced.order_mut(OrderKind::CommissionSettler).cost.life = 4;

    // The rule text itself is the same declaration in both.
    assert_eq!(
        repriced.order(OrderKind::CommissionSettler).text,
        standard.order(OrderKind::CommissionSettler).text
    );
    let before = render(&standard).unwrap();
    let after = render(&repriced).unwrap();
    assert!(before.contains("pay 1 Matter and 2 Life at a Shipyard you own"));
    assert!(after.contains("pay 1 Matter and 4 Life at a Shipyard you own"));
    assert!(after.contains("- Cost: 1 Matter and 4 Life"));

    // And the engine charges the new price.
    let (mut game, yard) = shipyard_table(repriced);
    let play = game
        .legal_orders(0)
        .into_iter()
        .find(|p| p.order == OrderKind::CommissionSettler)
        .unwrap();
    game.play(0, &play).unwrap();
    assert_eq!(game.players[0].resources.life, 9 - 4);
    assert_eq!(game.players[0].resources.matter, 9 - 1);
    assert_eq!(game.units(yard, 0).settler, 1);
}

#[test]
fn a_changed_hand_size_reaches_the_printed_step_and_the_engine_with_nothing_else_edited() {
    use heirs_rules::{Card, HeldCard};
    let standard = Ruleset::standard();
    let mut larger = standard.clone();
    larger.numbers.hand_size = 7;
    let before = render(&standard).unwrap();
    let after = render(&larger).unwrap();
    assert!(before.contains("everyone draws 5, and the first player moves one seat on"));
    assert!(after.contains("everyone draws 7, and the first player moves one seat on"));

    // And the engine deals the larger hand when the round ends.
    let mut game = Game::new(larger, 1);
    game.players[0].deck = (0..9)
        .map(|i| HeldCard {
            id: format!("card-{i}"),
            card: Card::Other,
        })
        .collect();
    game.command(0, CommandKind::Pass, None).unwrap();
    game.command(0, CommandKind::FinishBuy, None).unwrap();
    assert_eq!(game.round.number, 2);
    assert_eq!(game.players[0].hand.len(), 7);
}

#[test]
fn a_changed_starting_kit_and_decks_reach_the_printed_setup_and_the_deal_with_nothing_else_edited()
{
    use heirs_rules::{Card, Xorshift};
    let standard = Ruleset::standard();
    let mut changed = standard.clone();
    changed.numbers.starting_moves = 4;
    changed.numbers.opening_hand = 6;
    changed.numbers.starting_data = 3;
    changed.numbers.market_copies = 3;
    changed.numbers.face_up_relics = 2;
    changed.numbers.portal_reach = 2;
    let before = render(&standard).unwrap();
    let after = render(&changed).unwrap();
    assert!(before.contains("3 Move and 3 Construct starters"));
    assert!(after.contains("4 Move and 3 Construct starters"));
    assert!(before.contains("2 Life and 2 Data") && before.contains("Each faction draws 5."));
    assert!(after.contains("2 Life and 3 Data") && after.contains("Each faction draws 6."));
    assert!(before.contains("deck holds 2 copies") && after.contains("deck holds 3 copies"));
    assert!(before.contains("and 3 lie face up") && after.contains("and 2 lie face up"));
    assert!(before.contains("the 4 rim hexes") && after.contains("the 2 rim hexes"));

    // And the table deals them.
    let game = Game::deal(changed, None, Box::new(Xorshift(3)));
    let player = &game.players[0];
    assert_eq!(player.hand.len(), 6);
    assert_eq!(player.hand.len() + player.deck.len(), 7);
    let moves = player.hand.iter().chain(&player.deck);
    assert_eq!(moves.filter(|h| h.card == Card::Move).count(), 4);
    assert_eq!(player.resources.data, 3);
    let market: usize =
        game.market.decks.values().map(Vec::len).sum::<usize>() + game.market.face_up().len();
    assert_eq!(market, 3 * DesignKind::ALL.len());
    assert_eq!(game.relics.row.len(), 2);
    assert_eq!(game.portals.len(), 2 * 5);
}

#[test]
fn a_changed_victory_target_and_colony_prestige_reach_the_printed_rule_and_the_game_end_with_nothing_else_edited()
 {
    use heirs_rules::{Card, HeldCard};
    let standard = Ruleset::standard();
    let mut changed = standard.clone();
    changed.numbers.victory_target = 12;
    changed.numbers.colony_prestige = 4;
    let before = render(&standard).unwrap();
    let after = render(&changed).unwrap();
    assert!(before.contains("Score Prestige: 3 for each Colony while you hold it"));
    assert!(after.contains("Score Prestige: 4 for each Colony while you hold it"));
    assert!(before.contains("The target is chosen when the game is created, 30 unless"));
    assert!(after.contains("The target is chosen when the game is created, 12 unless"));

    // And a new table plays to it: three Colonies reach it, and the game ends when
    // the round does, drawing no hand.
    let mut game = Game::new(changed, 1);
    assert_eq!(game.target, 12);
    for (i, q) in [0, 3, 6].into_iter().enumerate() {
        game.sites.insert(
            Hex::new(q, 0),
            Site {
                cluster: i,
                resource: None,
                owner: Some(0),
                colony: true,
                building: None,
                conquest: Some(false),
                original_founder: Some(0),
                relic: false,
            },
        );
    }
    game.players[0].deck = (0..9)
        .map(|i| HeldCard {
            id: format!("card-{i}"),
            card: Card::Other,
        })
        .collect();
    assert_eq!(game.prestige(0), 12);
    game.command(0, CommandKind::Pass, None).unwrap();
    game.command(0, CommandKind::FinishBuy, None).unwrap();
    assert_eq!(game.winner, Some(0));
    assert_eq!(game.round.number, 1);
    assert!(game.players[0].hand.is_empty());
}

#[test]
fn a_changed_harvester_yield_reaches_the_printed_rules_and_production_with_nothing_else_edited() {
    use heirs_rules::{Building, Resource, Resources};
    let standard = Ruleset::standard();
    let mut richer = standard.clone();
    richer.numbers.harvester_yield = 3;
    let before = render(&standard).unwrap();
    let after = render(&richer).unwrap();
    assert!(before.contains("a hex with your Harvester 2 in all"));
    assert!(after.contains("a hex with your Harvester 3 in all"));
    assert!(after.contains("A Harvester produces 3 of its hex's resource each round"));

    // And the engine's production yields it when the round ends: the Colony's hex,
    // the Shipyard's hex and a Harvester, all on Matter.
    let (mut game, yard) = shipyard_table(richer);
    let harvester = Hex::new(-1, 0);
    game.sites.insert(
        harvester,
        Site {
            building: Some(Building::Harvester),
            colony: false,
            ..game.site(yard).unwrap().clone()
        },
    );
    assert_eq!(
        game.site(harvester).unwrap().resource,
        Some(Resource::Matter)
    );
    for player in &mut game.players {
        player.resources = Resources::FREE;
        player.limits = Resources::each(15);
        player.hand.clear();
    }
    for seat in [0, 1] {
        game.command(seat, CommandKind::Pass, None).unwrap();
        game.command(seat, CommandKind::FinishBuy, None).unwrap();
    }
    assert_eq!(game.round.number, 2);
    assert_eq!(game.players[0].resources, Resources::FREE.matter(1 + 1 + 3));
}

#[test]
fn a_changed_hull_and_tactic_reach_the_printed_rules_and_the_battle_with_nothing_else_edited() {
    use heirs_rules::{Card, Choice, Cluster, HeldCard, Outcome, PieceKind, Role, Units};
    let standard = Ruleset::standard();
    let mut changed = standard.clone();
    changed.numbers.fleet_hull = 8;
    changed.tactic_mut(TacticKind::ConcentratedFire).attack = 2;
    let before = render(&standard).unwrap();
    let after = render(&changed).unwrap();
    assert!(before.contains("a Fleet has 3 attack and 7 hull"));
    assert!(after.contains("a Fleet has 3 attack and 8 hull"));
    assert!(before.contains("Concentrated Fire. +1 hit."));
    assert!(after.contains("Concentrated Fire. +2 hit."));

    // And the engine fights with them: a Fleet that moves onto another seat's Fleet
    // has 8 hull, and Concentrated Fire deals 3 + 2 hits.
    let mut game = Game::new(changed, 2);
    game.clusters.push(Cluster {
        center: Hex::new(9, 0),
        moon: true,
        surveyed_by: vec![],
        located_by: vec![],
    });
    let (from, to) = (Hex::new(0, 0), Hex::new(1, 0));
    let fleet = Units {
        fleet: 1,
        ..Units::default()
    };
    game.units.insert((from, 0), fleet);
    game.units.insert((to, 1), fleet);
    game.players[0].hand.push(HeldCard {
        id: "move-1".into(),
        card: Card::Move,
    });
    let play = game
        .legal_orders(0)
        .into_iter()
        .find(|p| p.hex == to)
        .unwrap();
    game.play(0, &play).unwrap();
    let hulls = |game: &Game, role: Role| -> Vec<(PieceKind, u32)> {
        game.battle()
            .side(role)
            .pieces
            .iter()
            .map(|p| (p.kind, p.left()))
            .collect()
    };
    assert_eq!(hulls(&game, Role::Defender), [(PieceKind::Fleet, 8)]);
    let volley = |game: &mut Game, attacker, defender| {
        game.choose(0, &Choice::Commit(attacker)).unwrap();
        game.choose(1, &Choice::Commit(defender)).unwrap();
    };
    use TacticKind::{ConcentratedFire as Fire, DefensiveScreen as Screen};
    // 3 + 2 - 2 hits on the defender, 3 on the attacker.
    volley(&mut game, Fire, Screen);
    assert_eq!(hulls(&game, Role::Defender), [(PieceKind::Fleet, 8 - 3)]);
    assert_eq!(hulls(&game, Role::Attacker), [(PieceKind::Fleet, 8 - 3)]);
    volley(&mut game, Screen, Screen);
    volley(&mut game, Screen, Fire);
    // 3, 1 and 3 hits on each Fleet: with 8 hull both survive, and the attacker
    // retreats where it came from.
    assert_eq!(
        game.last_battle.map(|r| r.outcome),
        Some(Outcome::Retreated(from))
    );
}

#[test]
fn a_changed_phoenix_recovery_reaches_the_printed_rule_and_the_battle_with_nothing_else_edited() {
    use heirs_rules::{
        Building, Card, Choice, Cluster, HeldCard, Relic, Role, Stage, TacticKind, Units,
    };
    let standard = Ruleset::standard();
    let mut changed = standard.clone();
    changed.numbers.phoenix_ships = 1;
    let before = render(&standard).unwrap();
    let after = render(&changed).unwrap();
    assert!(before.contains("play it to rebuild up to 3 ships your side lost"));
    assert!(after.contains("play it to rebuild up to 1 ships your side lost"));

    // And the engine rebuilds no more: three Fleets destroy two defending Fleets,
    // whose faction holds Phoenix Crucible and a Shipyard on a moon.
    let mut game = Game::new(changed, 2);
    let (from, to, moon) = (Hex::new(0, 0), Hex::new(1, 0), Hex::new(5, 0));
    game.clusters.push(Cluster {
        center: moon,
        moon: true,
        surveyed_by: vec![1],
        located_by: vec![],
    });
    game.sites.insert(
        moon,
        Site {
            cluster: 0,
            resource: None,
            owner: Some(1),
            colony: false,
            building: Some(Building::Shipyard),
            conquest: Some(false),
            original_founder: None,
            relic: false,
        },
    );
    let fleets = |fleet| Units {
        fleet,
        ..Units::default()
    };
    game.units.insert((from, 0), fleets(3));
    game.units.insert((to, 1), fleets(2));
    game.players[0].hand.push(HeldCard {
        id: "move-1".into(),
        card: Card::Move,
    });
    game.players[1].hand.push(HeldCard {
        id: "phoenix-1".into(),
        card: Card::Relic(Relic::PhoenixCrucible),
    });
    let play = game
        .legal_orders(0)
        .into_iter()
        .find(|p| p.hex == to && p.group.is_some_and(|g| g.units == fleets(3)))
        .unwrap();
    game.play(0, &play).unwrap();
    use TacticKind::ConcentratedFire as Fire;
    while game.battle().stage == Stage::Volleys {
        game.choose(0, &Choice::Commit(Fire)).unwrap();
        game.choose(1, &Choice::Commit(Fire)).unwrap();
    }
    assert!(!game.battle().side(Role::Defender).alive());
    let rebuilt: Vec<Units> = game
        .legal_choices(1)
        .into_iter()
        .filter_map(|c| match c {
            Choice::Phoenix { units, .. } => Some(units),
            _ => None,
        })
        .collect();
    assert_eq!(rebuilt, [fleets(1)]);
}

#[test]
fn a_changed_bank_rate_and_card_price_reach_the_printed_rules_and_the_market_with_nothing_else_edited()
 {
    use heirs_rules::{Card, Choice, HeldCard, Resource, Resources, Row};
    let standard = Ruleset::standard();
    let mut changed = standard.clone();
    changed.numbers.bank_rate = 3;
    changed.design_mut(DesignKind::SignalRelay).cost = heirs_rules::Cost::FREE.energy(5);
    let before = render(&standard).unwrap();
    let after = render(&changed).unwrap();
    assert!(before.contains("Give 4 of one resource for one of a different resource"));
    assert!(after.contains("Give 3 of one resource for one of a different resource"));
    let relay = |rulebook: &str| {
        let at = rulebook.find("### Signal Relay").unwrap();
        rulebook[at..]
            .lines()
            .take(6)
            .collect::<Vec<_>>()
            .join("\n")
    };
    assert!(relay(&before).contains("- Cost: 1 Matter and 2 Energy\n- Row: Cheap"));
    assert!(relay(&after).contains("- Cost: 5 Energy\n- Row: Moderate"));

    // And the engine trades at the new rate, puts the card in its new row, and
    // charges its new price.
    let mut game = Game::new(changed, 2);
    game.players[0].resources = Resources::FREE.matter(3).energy(5);
    let bank = Choice::Bank {
        give: Resource::Matter,
        get: Resource::Data,
    };
    game.choose(0, &bank).unwrap();
    assert_eq!(game.players[0].resources, Resources::FREE.energy(5).data(1));
    assert_eq!(game.row_of(DesignKind::SignalRelay), Row::Moderate);
    let relay = HeldCard {
        id: "relay-1".into(),
        card: Card::Design(DesignKind::SignalRelay),
    };
    game.market.rows.insert(Row::Moderate, vec![relay]);
    game.command(0, CommandKind::Pass, None).unwrap();
    let buy = Choice::Buy {
        card: "relay-1".into(),
    };
    game.choose(0, &buy).unwrap();
    assert_eq!(game.players[0].resources, Resources::FREE.data(1));
}

#[test]
fn a_changed_draw_and_range_reach_the_printed_rules_and_the_cards_with_nothing_else_edited() {
    use heirs_rules::{Card, Choice, Gives, HeldCard, Resources, Units};
    let standard = Ruleset::standard();
    let mut changed = standard.clone();
    changed.numbers.level_three_draw = 2;
    changed.design_mut(DesignKind::IonThrusters).gives = Gives::Move {
        range: 4,
        avoids_hostile: false,
    };
    changed.design_mut(DesignKind::StrategyCore).gives = Gives::Effect {
        limits: 0,
        prestige: 0,
        draw: 1,
        trash: false,
    };
    let before = render(&standard).unwrap();
    let after = render(&changed).unwrap();
    assert!(before.contains("play Construct III only to draw 1 card"));
    assert!(after.contains("play Construct III only to draw 2 card"));
    assert!(before.contains("Ion Thrusters, a movement card. Move one group with +2 range."));
    assert!(after.contains("Ion Thrusters, a movement card. Move one group with +4 range."));
    assert!(before.contains("Strategy Core, a deckcraft card. Draw 3 cards."));
    assert!(after.contains("Strategy Core, a deckcraft card. Draw 1 cards."));

    // And the engine plays them: Ion Thrusters takes an Explorer seven hexes,
    // Construct III draws two, and Strategy Core draws one.
    let mut game = Game::new(changed, 2);
    game.players[0].deck = (1..=6)
        .map(|i| HeldCard {
            id: format!("deck-{i}"),
            card: Card::Other,
        })
        .collect();
    let hold = |game: &mut Game, card, id: &str| {
        game.players[0].hand.push(HeldCard {
            id: id.into(),
            card,
        })
    };
    hold(
        &mut game,
        Card::Design(DesignKind::IonThrusters),
        "ionThrusters-1",
    );
    let explorer = Units {
        explorer: 1,
        ..Units::default()
    };
    game.units.insert((Hex::new(0, 0), 0), explorer);
    game.players[0].resources = Resources::FREE;
    let farthest = game
        .legal_orders(0)
        .iter()
        .filter(|p| p.card == "ionThrusters-1")
        .map(|p| p.hex.distance(Hex::new(0, 0)))
        .max();
    assert_eq!(farthest, Some(3 + 4));
    hold(&mut game, Card::ConstructThree, "construct-3");
    hold(
        &mut game,
        Card::Design(DesignKind::StrategyCore),
        "strategyCore-1",
    );
    game.command(0, CommandKind::ConstructDraw, Some("construct-3"))
        .unwrap();
    assert_eq!(game.players[0].deck.len(), 4);
    game.choose(
        0,
        &Choice::Play {
            card: "strategyCore-1".into(),
        },
    )
    .unwrap();
    assert_eq!(game.players[0].deck.len(), 3);
}
