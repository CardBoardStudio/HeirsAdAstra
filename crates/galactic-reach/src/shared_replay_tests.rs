// Maintained replay coverage lives outside the byte-frozen native policy archive.
use super::*;
use crate::archived_rust::BuiltinAgent;
use game_core::run_match;

/// An archived policy on the current rules. It looks a card to trash up in its hand,
/// discard and play, so it is not offered the battle cards that may go too (#buy).
struct ArchivedPolicy(BuiltinAgent);

impl ArchivedPolicy {
    fn new(strategy: Strategy, seed: [u8; 32]) -> Self {
        Self(BuiltinAgent::new(strategy, seed))
    }
}

impl PlayerAgent<GalacticReach> for ArchivedPolicy {
    fn policy_version(&self) -> &str {
        self.0.policy_version()
    }
    fn select_action(&mut self, view: &Value, legal: &[Value]) -> usize {
        let me = &view["players"][view["seat"].as_u64().unwrap() as usize];
        let holds = |id: &Value| {
            ["hand", "discard", "inPlay"]
                .iter()
                .filter_map(|pile| me[*pile].as_array())
                .flatten()
                .any(|card| card["id"] == *id)
        };
        let known: Vec<usize> = (0..legal.len())
            .filter(|&i| legal[i]["type"] != "decommission" || holds(&legal[i]["card"]))
            .collect();
        let offered: Vec<Value> = known.iter().map(|&i| legal[i].clone()).collect();
        known[self.0.select_action(view, &offered)]
    }
}

#[test]
fn heavy_shared_tables_resume_exactly_on_every_shared_revision() {
    use std::cell::RefCell;
    use std::rc::Rc;
    let snapshot = |g: &GalacticReach| {
        g.extend_deadline(SHARED_STEP);
        g.snapshot().unwrap()
    };
    for rules in SHARED_RULES {
        let log: Rc<RefCell<Vec<Vec<usize>>>> = Rc::default();
        let mut rng = StdRng::from_seed([9; 32]);
        let record = log.clone();
        let seats: [(String, bool); 4] = std::array::from_fn(|i| (format!("P{i}"), i < 2));
        let mut game = GalacticReach::shared(rules, &seats, 20, move |n, _| {
            let mut order: Vec<usize> = (0..n).collect();
            rand::seq::SliceRandom::shuffle(order.as_mut_slice(), &mut rng);
            record.borrow_mut().push(order.clone());
            order
        })
        .unwrap();
        assert_eq!(game.rules_version(), rules);
        let mut agents: Vec<ArchivedPolicy> = (0..4)
            .map(|i| ArchivedPolicy::new(Strategy::Economy, [i; 32]))
            .collect();
        let mut step = |g: &mut GalacticReach| {
            // Each command has the service's request budget, not a whole-replay clock.
            g.extend_deadline(SHARED_STEP);
            let seat = g.active_seat().unwrap();
            let legal = g.legal_actions(seat);
            let pick = agents[seat].select_action(&g.observe(seat).unwrap(), &legal);
            g.apply_action(seat, legal[pick].clone()).unwrap();
            legal[pick].clone()
        };
        for _ in 0..120 {
            step(&mut game);
        }
        let text = snapshot(&game);
        let used = log.borrow().len();
        let replay = log.clone();
        let mut next = used;
        let mut resumed = GalacticReach::shared_on(rules, &seats, 20, Some(&text), move |n, _| {
            let order = replay.borrow()[next].clone();
            assert_eq!(order.len(), n);
            next += 1;
            order
        })
        .unwrap();
        assert_eq!(
            snapshot(&resumed),
            text,
            "{rules}: resumed snapshot is identical"
        );
        for _ in 0..150 {
            let action = step(&mut game);
            resumed.extend_deadline(SHARED_STEP);
            let seat = resumed.active_seat().unwrap();
            resumed.apply_action(seat, action).unwrap();
        }
        assert_eq!(
            snapshot(&resumed),
            snapshot(&game),
            "{rules}: plays on identically"
        );
    }
}

#[test]
fn heavy_reference_policies_complete_reproducible_four_player_matches() {
    let play = || {
        let mut game = GalacticReach::new([8; 32]).unwrap();
        let mut agents: Vec<Box<dyn PlayerAgent<GalacticReach>>> = [
            Strategy::Military,
            Strategy::Economy,
            Strategy::Expansion,
            Strategy::Wanderer,
        ]
        .into_iter()
        .enumerate()
        .map(|(i, s)| {
            Box::new(ArchivedPolicy::new(s, [i as u8; 32])) as Box<dyn PlayerAgent<GalacticReach>>
        })
        .collect();
        run_match(&mut game, &mut agents, 10000).unwrap()
    };
    let result = play();
    assert_eq!(result, play());
    assert_eq!(result.rules_version, RULES);
    assert_eq!(result.scores.len(), 4);
    assert_eq!(result.scores.iter().copied().fold(0.0, f64::max), 3.0);
    assert!(result.scores.iter().all(|s| (0.0..=3.0).contains(s)));
}

/// Rules #rival-cards: the reference rivals that ran shared tables buy market cards,
/// raise their limits toward them and play them.
#[test]
fn heavy_reference_policies_buy_and_play_capacity_cards() {
    let mut game = GalacticReach::new([8; 32]).unwrap();
    let mut agents: Vec<ArchivedPolicy> = [
        Strategy::Military,
        Strategy::Economy,
        Strategy::Expansion,
        Strategy::Military,
    ]
    .into_iter()
    .enumerate()
    .map(|(i, s)| ArchivedPolicy::new(s, [i as u8; 32]))
    .collect();
    // Cards that come from the market, not the ones a deck begins with or is given.
    let basic = ["move", "construct", "colonize", "probe", "excavate"];
    let (mut bought, mut storage, mut played, mut modules) = (0, 0, 0, 0);
    for _ in 0..12000 {
        let Some(seat) = game.active_seat() else {
            break;
        };
        let view = game.observe(seat).unwrap();
        let legal = game.legal_actions(seat);
        let action = legal[agents[seat].select_action(&view, &legal)].clone();
        let key = action["key"].as_str().unwrap_or("");
        match action["type"].as_str().unwrap_or("") {
            "buy" if action["source"] == "market" => bought += 1,
            "buy" if action["source"] == "capacity" => storage += 1,
            "special" if key == "capacityModule" => modules += 1,
            "special" | "move" | "build" | "colonize" if !basic.contains(&key) => played += 1,
            _ => {}
        }
        game.apply_action(seat, action).unwrap();
    }
    eprintln!(
        "market cards: bought {bought}, capacity {storage}, modules played {modules}, played {played}"
    );
    assert!(game.scores().is_some(), "the 40-point match finishes");
    assert!(bought >= 4, "rivals buy new market cards ({bought})");
    assert!(storage > 0, "rivals buy Capacity Modules ({storage})");
    assert!(
        modules > 0 && modules <= storage,
        "Purchased modules are played ({modules}/{storage})"
    );
    let observed = game.observe(0).unwrap();
    let stored: usize = observed["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["storage"].as_array().map_or(0, Vec::len))
        .sum();
    assert_eq!(
        stored, modules,
        "Every played module remains in its permanent pile"
    );
    assert!(played >= 2, "rivals play new cards ({played})");
}
