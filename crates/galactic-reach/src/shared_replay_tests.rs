// Maintained replay coverage lives outside the byte-frozen native policy archive.
use super::*;
use crate::archived_rust::BuiltinAgent;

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
        let mut agents: Vec<BuiltinAgent> = (0..4)
            .map(|i| BuiltinAgent::new(Strategy::Economy, [i; 32]))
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
fn adapter_enforces_seats_actions_and_private_observations() {
    let mut g = GalacticReach::new([3; 32]).unwrap();
    let before = g.observe(0).unwrap();
    let me = &before["players"][0];
    assert_eq!(me["hand"].as_array().unwrap().len(), 5);
    for seat in 1..4 {
        assert!(before["players"][seat]["hand"].is_null());
    }
    assert!(me.get("deck").is_none());
    assert!(me.get("militaryDeck").is_none());
    assert!(before.get("advancedDeck").is_none());
    // Rules #market-tiers: twelve public cards, three per price row but six Cheap,
    // and no market deck order.
    assert_eq!(before["market"].as_array().unwrap().len(), 12);
    assert_eq!(before["marketCosts"].as_array().unwrap().len(), 12);
    assert!(before.get("marketDecks").is_none());
    assert_eq!(before["planets"].as_object().unwrap().len(), 91);
    assert!(
        before["planets"]
            .as_object()
            .unwrap()
            .values()
            .all(|p| p.get("type").is_some() && p["special"].is_null())
    );
    assert_eq!(
        before["clusters"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|c| c["kind"] == "unknown" && c["center"].is_null())
            .count(),
        4
    );
    assert!(g.legal_actions(1).iter().all(|a| matches!(
        a["type"].as_str(),
        Some("resource" | "bank_trade" | "increase_storage")
    )));
    assert!(g.apply_action(1, json!({"type":"pass"})).is_err());
    assert!(
        g.apply_action(0, json!({"type":"move", "destination":"999,999"}))
            .is_err()
    );
    assert_eq!(g.observe(0).unwrap(), before);
    let legal = g.legal_actions(0);
    assert_eq!(legal, g.legal_actions(0));
    assert_eq!(g.observe(0).unwrap(), before);
    g.apply_action(0, json!({"type":"pass"})).unwrap();
    assert_eq!(g.active_seat(), Some(0));
    assert_eq!(g.observe(0).unwrap()["phase"], "buy");
    g.apply_action(0, json!({"type":"finish_buy"})).unwrap();
    assert_eq!(g.active_seat(), Some(1));
    assert_eq!(g.observe(1).unwrap()["phase"], "operations");
}
