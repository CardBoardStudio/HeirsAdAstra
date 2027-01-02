use super::authority::{HiddenInfoAuthority, TrustedAuthority};
use super::log::SqliteTableLog;
use super::*;
use crate::tests::{app, call};

impl Service {
    /// Test driver access: the active seat, its observation and legal actions.
    async fn turn(self: &Arc<Self>, id: &str) -> Option<(usize, Value, Vec<Value>)> {
        let id = id.to_string();
        self.call(move |t| {
            let live = t.live(&id)?;
            Ok(live.engine.active_seat().map(|seat| {
                (
                    seat,
                    live.engine.observe(seat).unwrap(),
                    live.engine.legal_actions(seat),
                )
            }))
        })
        .await
        .unwrap()
    }
    /// Any seat's legal actions, for sets played in parallel.
    async fn legal(self: &Arc<Self>, id: &str, seat: usize) -> Vec<Value> {
        let id = id.to_string();
        self.call(move |t| Ok(t.live(&id)?.engine.legal_actions(seat)))
            .await
            .unwrap()
    }
    /// The engine's own private view after forgetting it and folding the log
    /// again: once from the newest snapshot and once from the whole log.
    async fn refolded(self: &Arc<Self>, id: &str, seat: usize) -> Value {
        let id = id.to_string();
        self.call(move |t| {
            let before = t.live(&id)?.engine.private_state(seat).map_err(broken)?;
            t.live.remove(&id);
            let after = t.live(&id)?.engine.private_state(seat).map_err(broken)?;
            assert_eq!(
                before, after,
                "resuming from a snapshot rebuilds the same position"
            );
            let table = t.log.table(&id).map_err(broken)?.unwrap();
            let events = t.log.read(&id).map_err(broken)?;
            let source = t.channel.engine(&table.rules).unwrap();
            let full =
                build(table, events, vec![], t.authority.clone(), &source).map_err(broken)?;
            assert_eq!(
                full.engine.private_state(seat).map_err(broken)?,
                after,
                "fold(log) from the start rebuilds the same position"
            );
            Ok(after)
        })
        .await
        .unwrap()
    }
}

fn table(id: &str, people: &[(&str, &str)]) -> Table {
    let people: Vec<(String, String)> = people
        .iter()
        .map(|(a, n)| (a.to_string(), n.to_string()))
        .collect();
    Table {
        id: id.into(),
        name: "Test table".into(),
        rules: galactic_reach::RULES.into(),
        authority: String::new(),
        status: "active".into(),
        seats: seats(&people),
        victory_target: 40,
        corner_portal: false,
        dormant_engine: false,
        committed_only: false,
        parallel_turns: false,
    }
}
fn store_with(accounts: &[&str]) -> Arc<Store> {
    let store = Arc::new(Store::open(":memory:").unwrap());
    {
        let db = store.0.lock().unwrap();
        for id in accounts {
            db.execute(
                "INSERT INTO accounts(id,name,kind,created) VALUES(?,?,'human',0)",
                [id, id],
            )
            .unwrap();
        }
    }
    store
}

async fn parallel_table(rules: &str, bot: bool) -> (Arc<Service>, Arc<SqliteTableLog>) {
    let store = store_with(&["a", "b", "c", "d"]);
    {
        let db = store.0.lock().unwrap();
        db.execute(
            "INSERT INTO solo_tables(id,owner_id,name,created,updated) VALUES('parallel','c','Parallel',0,0)",
            [],
        )
        .unwrap();
    }
    let log = Arc::new(SqliteTableLog(store));
    // Advance a computer seat explicitly so it cannot race a human command.
    let service = Service::start_seeded(log.clone(), Duration::from_secs(60), [7; 32]);
    let mut dealt = table(
        "parallel",
        &[("a", "Ada"), ("b", "Bo"), ("c", "Cy"), ("d", "Dee")],
    );
    dealt.parallel_turns = true;
    dealt.rules = rules.into();
    if bot {
        dealt.seats[3].account = None;
        dealt.seats[3].policy = Some(BrowserProfile::Expansion.version().into());
    }
    service.open(dealt).await.unwrap();
    assert!(log.table("parallel").unwrap().unwrap().parallel_turns);
    (service, log)
}

async fn parallel_act(service: &Arc<Service>, account: &str, intent: Value) -> u64 {
    let seq = service.view("parallel", account).await.unwrap()["seq"]
        .as_u64()
        .unwrap();
    service
        .act("parallel", account, seq, vec![intent])
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap()
}

#[tokio::test]
async fn parallel_choices_are_private_and_only_the_host_can_rewind_the_set() {
    let (service, log) = parallel_table(galactic_reach::RULES, false).await;

    let before = service.view("parallel", "a").await.unwrap();
    let seq = before["seq"].as_u64().unwrap();
    assert_eq!(before["state"]["parallelTurns"]["status"], "choose");
    assert_eq!(before["undo"]["host"], false);
    let after = service
        .act(
            "parallel",
            "a",
            seq,
            vec![json!({"type":"choose_turn","lane":"move"})],
        )
        .await
        .unwrap();
    let seq = after["seq"].as_u64().unwrap();
    let view = service.view("parallel", "b").await.unwrap();
    assert!(view["state"]["parallelTurns"]["choices"]["0"].is_null());
    let events = log.read("parallel").unwrap();
    let choice = events.iter().find(|event| event.kind == "action").unwrap();
    assert!(choice.public["action"]["lane"].is_null());
    assert_eq!(choice.private.as_ref().unwrap()["action"]["lane"], "move");
    assert!(service.undo("parallel", "a", seq).await.is_err());

    let host = service.view("parallel", "c").await.unwrap();
    assert_eq!(host["undo"]["available"], true);
    service.undo("parallel", "c", seq).await.unwrap();
    let restored = service.view("parallel", "a").await.unwrap();
    assert_eq!(restored["state"]["parallelTurns"]["status"], "choose");
    assert_eq!(
        restored["state"]["players"][0]["resources"],
        before["state"]["players"][0]["resources"]
    );
}

// #parallel-close: a Move ends its turn immediately. When it also closes the
// set, the host can recover the ship and its card from the next chooser.
#[tokio::test]
async fn parallel_undo_repeats_from_a_move_back_through_production() {
    let (service, _) = parallel_table(galactic_reach::RULES, false).await;
    let dealt = service.refolded("parallel", 0).await;
    let buy = json!({"type":"choose_turn","lane":"buy"});
    // Bank the opening hands to build a Shipyard and a Settler in round two.
    for account in ["a", "b", "c", "d"] {
        parallel_act(&service, account, buy.clone()).await;
    }
    for account in ["a", "b", "c", "d"] {
        parallel_act(&service, account, json!({"type":"finish_buy"})).await;
    }
    let next_round = service.view("parallel", "c").await.unwrap();
    assert_eq!(next_round["state"]["round"], 2);
    assert_eq!(
        next_round["undo"]["previous"], true,
        "Undo reaches past production"
    );
    parallel_act(&service, "a", json!({"type":"choose_turn","lane":"action"})).await;
    for account in ["b", "c", "d"] {
        parallel_act(&service, account, buy.clone()).await;
    }
    for account in ["b", "c", "d"] {
        parallel_act(&service, account, json!({"type":"finish_buy"})).await;
    }
    for kind in ["starbase", "settler"] {
        let (_, _, legal) = service.turn("parallel").await.unwrap();
        let build = legal
            .into_iter()
            .find(|a| a["type"] == "build" && a["kind"] == kind)
            .unwrap();
        parallel_act(&service, "a", build).await;
    }
    parallel_act(&service, "a", json!({"type":"end_turn"})).await;
    let before = service.refolded("parallel", 0).await;
    parallel_act(&service, "a", json!({"type":"choose_turn","lane":"move"})).await;
    let (_, _, legal) = service.turn("parallel").await.unwrap();
    let movement = legal
        .into_iter()
        .find(|a| a["type"] == "move" && a["destination"] != a["source"])
        .unwrap();
    let seq = parallel_act(&service, "a", movement).await;
    let moved = service.refolded("parallel", 0).await;
    assert_ne!(moved["fleets"], before["fleets"]);
    assert_eq!(moved["parallelTurns"]["status"], "choose");
    let host = service.view("parallel", "c").await.unwrap();
    assert_eq!(host["undo"]["previous"], true);
    assert!(service.undo("parallel", "a", seq).await.is_err());
    let undone = service.undo("parallel", "c", seq).await.unwrap();
    assert_eq!(undone["undone"], 2);
    assert_eq!(service.refolded("parallel", 0).await, before);
    // Again: the Action turn, then round one, where nothing is left to undo.
    let again = service
        .undo("parallel", "c", undone["seq"].as_u64().unwrap())
        .await
        .unwrap();
    let round = service.refolded("parallel", 0).await;
    assert_eq!(round["round"], 2);
    assert_eq!(round["parallelTurns"]["number"], 1);
    let first = service
        .undo("parallel", "c", again["seq"].as_u64().unwrap())
        .await
        .unwrap();
    assert_eq!(service.refolded("parallel", 0).await, dealt);
    assert!(
        service
            .undo("parallel", "c", first["seq"].as_u64().unwrap())
            .await
            .is_err()
    );
}

// #parallel-queue: a lined-up Move is its owner's secret, even from someone
// watching that seat, and it runs once the last Action turn is over.
#[tokio::test]
async fn a_lined_up_move_stays_secret_until_it_runs() {
    let (service, log) = parallel_table(galactic_reach::RULES, false).await;
    let buy = json!({"type":"choose_turn","lane":"buy"});
    let action = json!({"type":"choose_turn","lane":"action"});
    for account in ["a", "b", "c", "d"] {
        parallel_act(&service, account, buy.clone()).await;
    }
    for account in ["a", "b", "c", "d"] {
        parallel_act(&service, account, json!({"type":"finish_buy"})).await;
    }
    for (account, lane) in [("a", &action), ("b", &action), ("c", &buy), ("d", &buy)] {
        parallel_act(&service, account, lane.clone()).await;
    }
    for kind in ["starbase", "settler"] {
        let build = service
            .legal("parallel", 0)
            .await
            .into_iter()
            .find(|a| a["type"] == "build" && a["kind"] == kind)
            .unwrap();
        parallel_act(&service, "a", build).await;
    }
    for account in ["c", "d"] {
        parallel_act(&service, account, json!({"type":"finish_buy"})).await;
    }
    for account in ["a", "b"] {
        parallel_act(&service, account, json!({"type":"end_turn"})).await;
    }
    let before = service.refolded("parallel", 0).await;
    parallel_act(&service, "a", json!({"type":"choose_turn","lane":"move"})).await;
    let movement = service
        .legal("parallel", 0)
        .await
        .into_iter()
        .find(|a| a["type"] == "move" && a["destination"] != a["source"])
        .unwrap();
    assert_eq!(movement["plan"], true);
    parallel_act(&service, "a", movement.clone()).await;

    let own = service.view("parallel", "a").await.unwrap();
    assert_eq!(own["state"]["parallelTurns"]["held"], true);
    assert_eq!(
        own["state"]["parallelTurns"]["plan"]["move"]["destination"],
        movement["destination"]
    );
    let watched = service.view_as("parallel", "b", Some(0)).await.unwrap();
    for view in [&watched, &service.view("parallel", "b").await.unwrap()] {
        assert!(view["state"]["parallelTurns"]["plan"].is_null());
        assert_eq!(view["state"]["parallelTurns"]["held"], false);
        assert_eq!(view["state"]["fleets"], before["fleets"]);
    }
    assert_eq!(watched["state"]["phase"], "choose");
    let events = log.read("parallel").unwrap();
    let planned = events.iter().rfind(|e| e.kind == "action").unwrap();
    assert_eq!(planned.public["action"], json!({"type":"plan"}));
    assert_eq!(planned.private.as_ref().unwrap()["action"], movement);

    parallel_act(&service, "b", action).await;
    let waiting = service.refolded("parallel", 0).await;
    assert_eq!(waiting["fleets"], before["fleets"]);
    parallel_act(&service, "b", json!({"type":"end_turn"})).await;
    let moved = service.refolded("parallel", 0).await;
    assert_ne!(moved["fleets"], before["fleets"]);
}

async fn parallel_after_bot_choice() -> (Arc<Service>, Value) {
    let (service, _) = parallel_table(galactic_reach::RULES, true).await;
    let before = service.refolded("parallel", 0).await;
    let step = || service.call(|t| t.step_ai("parallel"));
    step().await.unwrap();
    assert_eq!(
        service.view("parallel", "c").await.unwrap()["undo"]["available"],
        false
    );
    for account in ["a", "b", "c"] {
        parallel_act(
            &service,
            account,
            json!({"type":"choose_turn","lane":"action"}),
        )
        .await;
        parallel_act(&service, account, json!({"type":"end_turn"})).await;
    }
    // Finish the rival's turn and let it choose again in the next set.
    for _ in 0..10 {
        if !step().await.unwrap() {
            break;
        }
    }
    let host = service.view("parallel", "c").await.unwrap();
    assert_eq!(host["state"]["parallelTurns"]["number"], 2);
    assert_eq!(host["state"]["parallelTurns"]["ready"][3], true);
    assert_eq!(host["undo"]["previous"], true);
    (service, before)
}

#[tokio::test]
async fn parallel_undo_includes_new_bot_choices_with_the_previous_set() {
    let (service, before) = parallel_after_bot_choice().await;
    let host = service.view("parallel", "c").await.unwrap();
    service
        .undo("parallel", "c", host["seq"].as_u64().unwrap())
        .await
        .unwrap();
    assert_eq!(service.refolded("parallel", 0).await, before);
}

#[tokio::test]
async fn parallel_undo_passes_choices_others_made_before_the_host_chooses() {
    let (service, before) = parallel_after_bot_choice().await;
    let seq = parallel_act(&service, "b", json!({"type":"choose_turn","lane":"move"})).await;
    let host = service.view("parallel", "c").await.unwrap();
    assert_eq!(host["undo"]["previous"], true);
    service.undo("parallel", "c", seq).await.unwrap();
    assert_eq!(service.refolded("parallel", 0).await, before);
}

#[tokio::test]
async fn parallel_undo_returns_to_the_open_set_once_the_host_has_chosen() {
    let (service, _) = parallel_after_bot_choice().await;
    let seq = parallel_act(&service, "c", json!({"type":"choose_turn","lane":"move"})).await;
    let host = service.view("parallel", "c").await.unwrap();
    assert_eq!(host["undo"]["previous"], false);
    assert_eq!(host["undo"]["actions"], 2);
    service.undo("parallel", "c", seq).await.unwrap();
    let restored = service.refolded("parallel", 0).await;
    assert_eq!(restored["parallelTurns"]["number"], 2);
    assert_eq!(
        restored["parallelTurns"]["ready"],
        json!([false, false, false, false])
    );
}

/// A long rewind resumes from the stored start of its set, so those outlive the
/// newest snapshots while Undo can still reach them.
#[test]
fn pruning_keeps_the_newest_snapshots_and_every_set_start() {
    let log = SqliteTableLog(store_with(&["a"]));
    log.create(&table("prune", &[("a", "Ada")])).unwrap();
    for seq in 1..=100 {
        log.save_snapshot("prune", seq, &json!({"seq": seq}))
            .unwrap();
    }
    log.prune_snapshots("prune", &[3, 20]).unwrap();
    let kept = |seq: u64| log.snapshots_to("prune", seq).unwrap();
    assert_eq!(kept(100).len(), 64);
    assert_eq!(kept(100)[0].0, 100);
    assert_eq!(kept(36)[0].0, 20);
    assert_eq!(kept(19), vec![(3, json!({"seq": 3}))]);
    log.prune_snapshots("prune", &[]).unwrap();
    assert!(kept(36).is_empty());
}

#[tokio::test]
async fn parallel_undo_on_an_archived_engine_stops_at_the_open_set() {
    let (service, _) = parallel_table("galactic-reach/45.50", false).await;
    for account in ["a", "b", "c", "d"] {
        parallel_act(
            &service,
            account,
            json!({"type":"choose_turn","lane":"action"}),
        )
        .await;
        parallel_act(&service, account, json!({"type":"end_turn"})).await;
    }
    let host = service.view("parallel", "c").await.unwrap();
    assert_eq!(host["state"]["parallelTurns"]["status"], "choose");
    assert_eq!(host["undo"]["available"], false);
}

#[tokio::test]
async fn decision_clocks_are_public_persisted_and_not_rewound_by_undo() {
    let log = Arc::new(SqliteTableLog(store_with(&["a", "b", "c", "d"])));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    service
        .open(table(
            "clocks",
            &[("a", "Ada"), ("b", "Bo"), ("c", "Cy"), ("d", "Dee")],
        ))
        .await
        .unwrap();
    service
        .call(|tables| {
            tables.live("clocks")?.turn_clock =
                TurnClock::new(Some(0), now_ms().saturating_sub(1_000));
            tables.save_snapshot("clocks");
            Ok(())
        })
        .await
        .unwrap();
    let ada = service.view("clocks", "a").await.unwrap();
    assert!(ada["state"]["turnClock"]["elapsedMs"][0].as_u64().unwrap() >= 1_000);
    let board = service.public_view("clocks").await.unwrap();
    assert_eq!(board["state"]["turnClock"]["activeSeat"], 0);
    assert_eq!(board["state"]["turnClock"]["elapsedMs"][1], 0);
    let card = ada["state"]["players"][0]["hand"][0]["id"]
        .as_str()
        .unwrap();
    let seq = service
        .act(
            "clocks",
            "a",
            ada["seq"].as_u64().unwrap(),
            vec![json!({"type":"resource","card":card})],
        )
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    let before = service.view("clocks", "a").await.unwrap()["state"]["turnClock"]["elapsedMs"][0]
        .as_u64()
        .unwrap();
    service.undo("clocks", "a", seq).await.unwrap();
    service
        .call(|tables| {
            tables.live.remove("clocks");
            Ok(())
        })
        .await
        .unwrap();
    let restored = service.view("clocks", "a").await.unwrap();
    assert!(
        restored["state"]["turnClock"]["elapsedMs"][0]
            .as_u64()
            .unwrap()
            >= before
    );
    assert_eq!(restored["state"]["turnClock"]["activeSeat"], 0);
    assert!(log.read("clocks").unwrap().last().unwrap().public["turnClock"].is_object());
}

#[test]
fn trusted_shuffles_commit_and_replay_only_their_own_purpose() {
    let a = TrustedAuthority;
    let s = a.shuffle("t", 0, 12, "deck:1").unwrap();
    let mut sorted = s.order.clone();
    sorted.sort();
    assert_eq!(sorted, (0..12).collect::<Vec<_>>());
    assert!(
        !s.event.public.to_string().contains("order"),
        "the public record carries a commitment, not the order"
    );
    let logged = Event {
        seq: 1,
        kind: "shuffle".into(),
        seat: None,
        public: s.event.public.clone(),
        private: s.event.private.clone(),
        hash: String::new(),
    };
    assert_eq!(a.replay_shuffle(&logged, 12, "deck:1").unwrap(), s.order);
    assert!(a.replay_shuffle(&logged, 12, "deck:2").is_err());
    assert!(a.replay_shuffle(&logged, 11, "deck:1").is_err());
    let reveal = a.reveal("t", std::slice::from_ref(&logged)).unwrap();
    assert_eq!(reveal.public["shuffles"][0]["valid"], true);
    assert_eq!(reveal.public["shuffles"][0]["order"], json!(s.order));
    let mut forged = logged.clone();
    forged.private.as_mut().unwrap()["order"][0] = json!(99);
    assert_eq!(
        a.reveal("t", &[forged]).unwrap().public["shuffles"][0]["valid"],
        false,
        "an opening that does not match its commitment is flagged"
    );
}

#[test]
fn sqlite_log_appends_in_order_and_rejects_a_stale_head() {
    let store = store_with(&["a", "b"]);
    let log = SqliteTableLog(store);
    let t = table("t1", &[("a", "Ada"), ("b", "Bo")]);
    log.create(&t).unwrap();
    assert_eq!(log.table("t1").unwrap().unwrap().seats, t.seats);
    assert_eq!(log.tables_for("b").unwrap()[0].id, "t1");
    assert!(log.tables_for("c").unwrap().is_empty());
    let event = |n| NewEvent {
        kind: "action",
        seat: Some(0),
        public: json!({"action":{"type":"pass","n":n}}),
        private: None,
    };
    assert_eq!(log.append("t1", 0, &[event(1), event(2)]).unwrap(), 2);
    assert!(
        log.append("t1", 1, &[event(3)]).is_err(),
        "a writer that missed an event cannot append"
    );
    assert_eq!(log.append("t1", 2, &[event(3)]).unwrap(), 3);
    let events = log.read("t1").unwrap();
    assert_eq!(
        events.iter().map(|e| e.seq).collect::<Vec<_>>(),
        vec![1, 2, 3]
    );
    assert!(events.windows(2).all(|w| w[0].hash != w[1].hash));
}

#[tokio::test]
async fn private_views_never_hold_another_seats_hand_or_deck_order() {
    let store = store_with(&["a", "b"]);
    let service = Service::start(
        Arc::new(SqliteTableLog(store)),
        Arc::new(TrustedAuthority),
        Duration::ZERO,
    );
    service
        .open(table("t2", &[("a", "Ada"), ("b", "Bo")]))
        .await
        .unwrap();
    let full = service
        .call(|t| {
            let live = t.live("t2")?;
            live.engine.extend_deadline(SHARED_STEP);
            Ok(live.engine.private_state(0).unwrap())
        })
        .await
        .unwrap();
    // Seat 0's own projection still holds its hand; compare against seat 1's view.
    let ada = service.view("t2", "a").await.unwrap();
    let bo = service.view("t2", "b").await.unwrap();
    assert_eq!(
        (ada["seat"].as_u64(), bo["seat"].as_u64()),
        (Some(0), Some(1))
    );
    let ada_hand: Vec<String> = full["players"][0]["hand"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(ada_hand.len(), 5);
    let bo_text = bo.to_string();
    for id in &ada_hand {
        assert!(
            !bo_text.contains(&format!("\"{id}\"")),
            "Bo's view contains Ada's card {id}"
        );
    }
    assert_eq!(bo["state"]["players"][0]["hand"], json!([]));
    assert_eq!(bo["state"]["players"][0]["handCount"], 5);
    assert_eq!(bo["state"]["players"][0]["deck"], json!([]));
    assert!(
        bo["state"]["relicDeck"]
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c == &json!({"hidden":true}))
    );
    // Rules #market-tiers: each of the three market decks keeps its size but hides its order.
    let decks = bo["state"]["marketDecks"].as_object().unwrap();
    assert_eq!(
        decks.keys().collect::<Vec<_>>(),
        ["cheap", "expensive", "medium"]
    );
    assert!(
        decks
            .values()
            .flat_map(|deck| deck.as_array().unwrap())
            .all(|c| c == &json!({"hidden":true}))
    );
    let supply = |state: &Value| {
        let decks = state["marketDecks"].as_object().unwrap();
        decks
            .values()
            .map(|deck| deck.as_array().unwrap().len())
            .sum::<usize>()
            + state["market"].as_array().unwrap().len()
    };
    assert_eq!(supply(&bo["state"]), supply(&full));
    // A seat's own deck is listed without its order.
    let deck: Vec<&str> = bo["state"]["players"][1]["deck"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["key"].as_str().unwrap())
        .collect();
    let mut sorted = deck.clone();
    sorted.sort();
    assert_eq!(deck, sorted);
    assert!(
        !bo_text.contains("\"salt\"") && !bo_text.contains("\"order\""),
        "no authority secret reaches a seat"
    );
    assert_eq!(service.view("t2", "stranger").await, Err(Refusal::NotFound));
}

async fn account(a: &App, name: &str) -> String {
    let (s, h, _) = call(
        a,
        "POST",
        "/api/accounts/register",
        "",
        json!({"name":name}),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    h[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .into()
}

/// Two accounts play a whole shared game through the HTTP API, with the table
/// service's AI rivals in the other two seats. The seeded service deals the same
/// game every run, so the test's coverage and run time do not vary.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn heavy_two_accounts_play_a_shared_game_to_the_end_over_http() {
    let mut a = app(true);
    a.shared = Service::start_seeded(
        Arc::new(SqliteTableLog(a.store.clone())),
        Duration::ZERO,
        [11; 32],
    );
    let host = account(&a, "Ada").await;
    let friend = account(&a, "Bo").await;
    let stranger = account(&a, "Cy").await;
    let created = call(
        &a,
        "POST",
        "/api/tables",
        &host,
        json!({"game":"galactic-reach","name":"Friday","lobby":true}),
    )
    .await
    .2;
    let id = created["id"].as_str().unwrap().to_string();
    let lobby = format!("/api/tables/{id}/lobby");
    let room = call(&a, "GET", &lobby, &host, json!({})).await.2;
    let invite = room["invite_url"]
        .as_str()
        .unwrap()
        .rsplit('/')
        .next()
        .unwrap()
        .to_string();
    let joined = call(
        &a,
        "POST",
        &format!("{lobby}/join"),
        &friend,
        json!({"invite":invite}),
    )
    .await
    .2;
    assert!(
        joined["blocked"].is_null(),
        "two people and two rivals can start"
    );
    let started = call(&a, "POST", &format!("{lobby}/start"), &host, json!({}))
        .await
        .2;
    assert_eq!(started["table_url"], url(&id));
    assert_eq!(started["shared"], true);
    let guest_room = call(&a, "GET", &lobby, &friend, json!({})).await.2;
    assert_eq!(guest_room["table_url"], url(&id), "guests can open it too");
    let shelf = call(&a, "GET", "/api/tables", &friend, json!({})).await.2;
    assert!(
        shelf
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["url"] == url(&id))
    );
    assert_eq!(
        call(&a, "GET", &format!("/api/tables/{id}"), &host, json!({}))
            .await
            .2["shared_url"],
        url(&id)
    );

    let endpoint = format!("/api/shared/{id}");
    assert_eq!(
        call(&a, "GET", &endpoint, &stranger, json!({})).await.0,
        StatusCode::NOT_FOUND
    );
    let first = call(&a, "GET", &endpoint, &host, json!({})).await.2;
    // Seats are dealt at random when the host starts (rulebook #shared-tables).
    let seat_of = |name: &str| {
        first["seats"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == name && s["human"] == true)
            .map(|s| s["seat"].as_u64().unwrap() as usize)
            .unwrap()
    };
    let people = [seat_of("Ada"), seat_of("Bo")];
    let rival = (0..4).find(|s| !people.contains(s)).unwrap();
    assert_eq!(first["seats"][rival]["human"], false);
    assert_eq!(first["seats"][people[0]]["you"], true);
    assert_eq!(
        call(&a, "GET", &format!("{endpoint}/report"), &host, json!({}))
            .await
            .0,
        StatusCode::CONFLICT,
        "no report while cards are hidden"
    );

    let cookies = [host.clone(), friend.clone()];
    let mut last_action_round = [None, None];
    let mut human_moves = 0;
    let mut undid = false;
    let mut checked_stale = false;
    for tick in 0..20000 {
        let Some((seat, _observation, legal)) = a.shared.turn(&id).await else {
            break;
        };
        let Some(person) = people.iter().position(|s| *s == seat) else {
            if tick % 100 == 0 {
                // The HTTP view carries any authority error behind a stuck rival.
                let view = call(&a, "GET", &endpoint, &host, json!({})).await.2;
                assert!(view["ai_error"].is_null(), "{}", view["ai_error"]);
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
            continue;
        };
        let me = &cookies[person];
        let view = call(&a, "GET", &endpoint, me, json!({})).await.2;
        assert_eq!(view["active"], seat);
        let other = &view["state"]["players"][people[1 - person]];
        assert_eq!(
            other["hand"],
            json!([]),
            "a seat never sees the other's hand"
        );
        let other_seat = call(&a, "GET", &endpoint, &cookies[1 - person], json!({}))
            .await
            .2;
        let seq = view["seq"].as_u64().unwrap();
        // The retired Pass command and commands based on a stale view are rejected.
        let wrong = call(
            &a,
            "POST",
            &format!("{endpoint}/act"),
            &cookies[1 - person],
            json!({"seq":other_seat["seq"],"actions":[{"type":"pass"}]}),
        )
        .await;
        assert_eq!(wrong.0, StatusCode::CONFLICT);
        let round = view["state"]["round"].as_u64();
        let action = if legal.iter().any(|a| a["type"] == "choose_turn") {
            // Script the two browser clients. The table's rivals still use
            // the canonical browser policy.
            let lane = if last_action_round[person] == round {
                "buy"
            } else {
                last_action_round[person] = round;
                "action"
            };
            legal.iter().find(|a| a["lane"] == lane).unwrap()
        } else {
            [
                "combat_take",
                "combat_tactic",
                "combat_stay",
                "combat_continue",
                "pick_relic",
                "build",
                "buy",
                "finish_construct",
                "finish_terraform",
                "finish_colony_build",
                "end_turn",
                "finish_buy",
            ]
            .iter()
            .find_map(|kind| legal.iter().find(|a| a["type"] == *kind))
            .unwrap_or(&legal[0])
        }
        .clone();
        if !checked_stale && seq > 0 {
            checked_stale = true;
            let stale = call(
                &a,
                "POST",
                &format!("{endpoint}/act"),
                me,
                json!({"seq":seq-1,"actions":[action.clone()]}),
            )
            .await;
            assert_eq!(stale.0, StatusCode::CONFLICT);
        }
        // Send the command as a browser would: without fields the server computes.
        let mut intent = action.clone();
        if intent["type"] == "resource" {
            intent.as_object_mut().unwrap().remove("gain");
        }
        let (status, _, result) = call(
            &a,
            "POST",
            &format!("{endpoint}/act"),
            me,
            json!({"seq":seq,"actions":[intent]}),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{result}");
        assert_eq!(result["applied"], 1);
        human_moves += 1;
        if person == 0 && action["type"] == "choose_turn" && !undid {
            // Other lanes may be advancing while the host decides to undo.
            for _ in 0..50 {
                let current = call(&a, "GET", &endpoint, me, json!({})).await.2;
                assert_eq!(current["undo"]["available"], true);
                let rolled_back = call(
                    &a,
                    "POST",
                    &format!("{endpoint}/undo"),
                    me,
                    json!({"seq":current["seq"]}),
                )
                .await;
                if rolled_back.0 == StatusCode::CONFLICT {
                    continue;
                }
                assert_eq!(rolled_back.0, StatusCode::OK, "{}", rolled_back.2);
                assert_eq!(
                    rolled_back.2["view"]["state"]["parallelTurns"]["status"],
                    "choose"
                );
                last_action_round[person] = None;
                undid = true;
                break;
            }
        }
    }
    let end = call(&a, "GET", &endpoint, &friend, json!({})).await.2;
    eprintln!(
        "shared game: seats {people:?}, {human_moves} human moves, seq {}, winner {}",
        end["seq"], end["state"]["winner"]
    );
    assert!(human_moves > 20, "both people played many decisions");
    assert!(undid, "the host rewound a set over HTTP");
    assert_eq!(end["status"], "finished");
    assert!(end["state"]["winner"].is_u64());
    a.shared.refolded(&id, 1).await;
    let report = call(&a, "GET", &format!("{endpoint}/report"), &host, json!({})).await;
    assert_eq!(report.0, StatusCode::OK);
    let events = report.2["events"].as_array().unwrap();
    let reveal = events.last().unwrap();
    assert_eq!(reveal["kind"], "reveal");
    assert!(
        reveal["public"]["shuffles"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["valid"] == true),
        "every shuffle opens to its commitment"
    );
    assert!(
        events
            .iter()
            .any(|e| e["seat"] == rival && e["kind"] == "action")
    );
    assert!(events.iter().any(|e| e["kind"] == "undo"));
    // Level III conversions may draw or shuffle; ordinary conversions reveal nothing.
    let actions = || events.iter().filter(|e| e["kind"] == "action");
    assert!(
        actions()
            .filter(|e| e["public"]["action"]["type"] == "resource")
            .all(|e| e["public"]["revealed"].is_null()
                || matches!(
                    e["public"]["revealed"].as_str(),
                    Some("cards were drawn" | "cards were shuffled")
                ))
    );
    // A market buy turns up a card (or reshuffles the pile) unless the pile is empty.
    let market: Vec<_> = actions()
        .filter(|e| e["public"]["action"]["source"] == "market")
        .collect();
    assert!(market.is_empty() || market.iter().any(|e| e["public"]["revealed"].is_string()));
}

#[tokio::test]
async fn a_live_view_streams_the_current_seat_view_first() {
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use tower::ServiceExt;
    let a = app(true);
    let host = account(&a, "Ada").await;
    let friend = account(&a, "Bo").await;
    {
        let db = a.store.0.lock().unwrap();
        db.execute(
            "INSERT INTO solo_tables(id,owner_id,name,created,updated,rules_version) SELECT 'ffffffffffffffffffffffffffffffff',id,'Stream',0,0,'x' FROM accounts WHERE name='Ada'",
            [],
        )
        .unwrap();
    }
    let ids: Vec<(String, String)> = {
        let db = a.store.0.lock().unwrap();
        ["Ada", "Bo"]
            .iter()
            .map(|n| {
                db.query_row("SELECT id,name FROM accounts WHERE name=?", [n], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .unwrap()
            })
            .collect()
    };
    let id = "ffffffffffffffffffffffffffffffff";
    a.shared
        .open(Table {
            id: id.into(),
            name: "Stream".into(),
            rules: galactic_reach::RULES.into(),
            authority: String::new(),
            status: "active".into(),
            seats: seats(&ids),
            victory_target: 40,
            corner_portal: false,
            dormant_engine: false,
            committed_only: false,
            parallel_turns: false,
        })
        .await
        .unwrap();
    let request = |cookie: &str| {
        Request::builder()
            .uri(format!("/api/shared/{id}/stream"))
            .header("cookie", cookie)
            .body(Body::empty())
            .unwrap()
    };
    a.shared.set_ping_every(Duration::from_millis(100));
    let response = crate::router(a.clone())
        .oneshot(request(&friend))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let mut body = response.into_body();
    let frame = body.frame().await.unwrap().unwrap().into_data().unwrap();
    let text = String::from_utf8(frame.to_vec()).unwrap();
    assert!(text.starts_with("event: view\n"), "{text}");
    let data = text.lines().find_map(|l| l.strip_prefix("data: ")).unwrap();
    let view: Value = serde_json::from_str(data).unwrap();
    assert_eq!(view["seat"], 1);
    let _ = host;
    // A quiet stream sends `ping {seq}` so a page can spot silence or a gap.
    async fn next(body: &mut axum::body::Body) -> String {
        let frame = tokio::time::timeout(Duration::from_secs(5), body.frame())
            .await
            .expect("the stream keeps talking")
            .unwrap()
            .unwrap()
            .into_data()
            .unwrap();
        String::from_utf8(frame.to_vec()).unwrap()
    }
    let ping = loop {
        let text = next(&mut body).await;
        if text.starts_with("event: ping\n") {
            break text;
        }
    };
    let data = ping.lines().find_map(|l| l.strip_prefix("data: ")).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(data).unwrap()["seq"],
        view["seq"]
    );
    // A change pushes the new view to the other seat.
    let seq = view["seq"].as_u64().unwrap();
    a.shared
        .act(id, &ids[0].0, seq, vec![json!({"type":"pass"})])
        .await
        .unwrap();
    let pushed = loop {
        let text = next(&mut body).await;
        if text.starts_with("event: view\n") {
            break text;
        }
    };
    let data = pushed
        .lines()
        .find_map(|l| l.strip_prefix("data: "))
        .unwrap();
    assert!(
        serde_json::from_str::<Value>(data).unwrap()["seq"]
            .as_u64()
            .unwrap()
            > seq
    );
    // At shutdown every stream ends, so browsers reconnect to the next server
    // rather than hearing a frozen copy of the table from the old process.
    a.shared.close();
    let ended = loop {
        match tokio::time::timeout(Duration::from_secs(5), body.frame()).await {
            Ok(None) => break true,
            Ok(Some(_)) => continue,
            Err(_) => break false,
        }
    };
    assert!(ended, "the stream ends at shutdown");
    let stranger = account(&a, "Cy").await;
    assert_eq!(
        crate::router(a.clone())
            .oneshot(request(&stranger))
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
}

fn hand_count(view: &Value, seat: usize) -> u64 {
    view["state"]["players"][seat]["handCount"]
        .as_u64()
        .unwrap()
}

/// Undo (rulebook #shared-tables): back to the start of the current turn, never past
/// a reveal, never after the turn ends; every seat's view rolls back; the log stays
/// append-only and folds to the same position.
#[tokio::test]
async fn undo_takes_back_this_turn_but_not_past_a_reveal_or_the_turn() {
    let store = store_with(&["a", "b"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    let mut legacy = table("t3", &[("a", "Ada"), ("b", "Bo")]);
    legacy.rules = "galactic-reach/33.38".into();
    service.open(legacy).await.unwrap();
    let ada = service.view("t3", "a").await.unwrap();
    assert_eq!(ada["active"], 0);
    assert_eq!(ada["undo"]["available"], false);
    assert_eq!(ada["undo"]["reason"], "Nothing to undo this turn.");
    let cards: Vec<String> = ada["state"]["players"][0]["hand"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["id"].as_str().unwrap().to_string())
        .collect();
    let convert = |card: &str| vec![json!({"type":"resource","card":card})];

    // Two conversions this turn; Bo sees Ada's hand shrink, then Ada undoes both.
    let mut seq = ada["seq"].as_u64().unwrap();
    for card in &cards[..2] {
        seq = service.act("t3", "a", seq, convert(card)).await.unwrap()["seq"]
            .as_u64()
            .unwrap();
    }
    let bo = service.view("t3", "b").await.unwrap();
    assert_eq!(hand_count(&bo, 0), 3);
    let ada = service.view("t3", "a").await.unwrap();
    assert_eq!(ada["undo"]["available"], true);
    assert_eq!(ada["undo"]["actions"], 2);
    assert_eq!(
        service.undo("t3", "b", seq).await,
        Err(Refusal::Conflict("Undo works on your own turn.".into()))
    );
    assert!(
        matches!(
            service.undo("t3", "a", seq - 1).await,
            Err(Refusal::Conflict(_))
        ),
        "a stale view cannot undo"
    );
    let undone = service.undo("t3", "a", seq).await.unwrap();
    assert_eq!(undone["undone"], 2);
    seq = undone["seq"].as_u64().unwrap();
    let bo = service.view("t3", "b").await.unwrap();
    assert_eq!(hand_count(&bo, 0), 5, "the other seat's view rolls back");
    let ada = service.view("t3", "a").await.unwrap();
    assert_eq!(hand_count(&ada, 0), 5);
    assert_eq!(ada["undo"]["reason"], "Nothing to undo this turn.");
    service.refolded("t3", 0).await;

    // A reveal is a checkpoint. Mark one conversion as revealing (as a draw
    // would be) straight in the log; Undo then stops just after it.
    let logged = NewEvent {
        kind: "action",
        seat: Some(0),
        public: json!({"action": {"type":"resource","card":cards[0],"key":cards[0].split('-').next().unwrap(),
            "gain": if cards[0].starts_with("move") {json!({"energy":1})} else {json!({"matter":1})}},
            "turn": log.read("t3").unwrap().iter().rev().find(|e| e.kind=="action").unwrap().public["turn"],
            "revealed": "cards were drawn"}),
        private: None,
    };
    seq = log.append("t3", seq, &[logged]).unwrap();
    service
        .call(|t| {
            t.live.remove("t3");
            Ok(())
        })
        .await
        .unwrap();
    let ada = service.view("t3", "a").await.unwrap();
    assert_eq!(ada["undo"]["available"], false);
    assert_eq!(
        ada["undo"]["reason"],
        "Undo stops here: cards were drawn, so earlier choices this turn are final."
    );
    seq = service
        .act("t3", "a", seq, convert(&cards[1]))
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    let ada = service.view("t3", "a").await.unwrap();
    assert_eq!(ada["undo"]["actions"], 1);
    assert_eq!(ada["undo"]["stop"], "cards were drawn");
    seq = service.undo("t3", "a", seq).await.unwrap()["seq"]
        .as_u64()
        .unwrap();
    assert_eq!(
        hand_count(&service.view("t3", "b").await.unwrap(), 0),
        4,
        "only the choice after the reveal is taken back"
    );
    assert!(
        matches!(service.undo("t3", "a", seq).await, Err(Refusal::Conflict(r)) if r.starts_with("Undo stops here"))
    );

    // Passing ends the Operations turn; the Buy turn that follows starts fresh.
    seq = service
        .act("t3", "a", seq, vec![json!({"type":"pass"})])
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    assert_eq!(
        service.undo("t3", "a", seq).await,
        Err(Refusal::Conflict("Nothing to undo this turn.".into()))
    );
    service.refolded("t3", 1).await;
    // The log only grew: two undo events, nothing deleted.
    let kinds: Vec<String> = log
        .read("t3")
        .unwrap()
        .iter()
        .map(|e| e.kind.clone())
        .collect();
    assert_eq!(kinds.iter().filter(|k| *k == "undo").count(), 2);
    assert_eq!(log.read("t3").unwrap().last().unwrap().seq, seq);
}

#[test]
fn reveal_checkpoints_name_what_changed() {
    let mark = |decks: u64, market: u64| json!({"turn":3,"reveal":{"decks":[decks],"market":market,"relics":0,"surveys":[],"located":[],"combat":null,"combats":null}});
    assert_eq!(revealed(&mark(5, 9), &mark(5, 9), false), None);
    assert_eq!(
        revealed(&mark(5, 9), &mark(5, 9), true).as_deref(),
        Some("cards were shuffled")
    );
    assert_eq!(
        revealed(&mark(5, 9), &mark(3, 9), false).as_deref(),
        Some("cards were drawn")
    );
    assert_eq!(
        revealed(&mark(5, 9), &mark(5, 8), false).as_deref(),
        Some("a new market card was turned up")
    );
}

/// Server rivals move on the current rules, including at a table dealt with an
/// older version of their policies (a stuck table must resume after a redeploy).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn server_rivals_move_on_the_current_rules_even_with_older_policy_versions() {
    assert!(rival("gr-economy/25").is_some() && rival("gr-military/1").is_some());
    assert!(rival("someone-else/26").is_none());
    let store = store_with(&["a"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    for (id, old) in [("current", false), ("older", true)] {
        let mut t = table(id, &[("a", "Ada")]);
        if old {
            for seat in t.seats.iter_mut().filter(|s| s.policy.is_some()) {
                let profile = seat
                    .policy
                    .as_ref()
                    .unwrap()
                    .split('/')
                    .next()
                    .unwrap()
                    .to_string();
                seat.policy = Some(format!("{profile}/25"));
            }
        }
        service.open(t).await.unwrap();
        let seq = service.view(id, "a").await.unwrap()["seq"]
            .as_u64()
            .unwrap();
        service
            .act(
                id,
                "a",
                seq,
                vec![json!({"type":"pass"}), json!({"type":"finish_buy"})],
            )
            .await
            .unwrap();
        let mut moved = false;
        for _ in 0..400 {
            let events = log.read(id).unwrap();
            if [1, 2, 3].iter().all(|s| {
                events
                    .iter()
                    .any(|e| e.kind == "action" && e.seat == Some(*s))
            }) {
                moved = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        assert!(moved, "every rival at the {id} table moved");
        assert!(service.view(id, "a").await.unwrap()["ai_error"].is_null());
    }
}

// 32.37 cutover: a shared table keeps the rules it was dealt with, so a running
// 31.36 table keeps playing on the archived 31.36 engine (old prices) and its
// rivals keep moving; 30.35 tables keep loading as well.
#[tokio::test]
async fn archived_31_36_shared_tables_keep_playing_after_the_cutover() {
    let store = store_with(&["a"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    let mut t = table("archived", &[("a", "Ada")]);
    t.rules = "galactic-reach/31.36".into();
    service.open(t).await.unwrap();
    let view = service.view("archived", "a").await.unwrap();
    assert_eq!(view["rules_version"], "galactic-reach/31.36");
    assert!(
        galactic_reach::GalacticReach::with_rules([3; 32], "galactic-reach/31.36").is_ok(),
        "the archived engine is embedded"
    );
    let seq = view["seq"].as_u64().unwrap();
    service
        .act(
            "archived",
            "a",
            seq,
            vec![json!({"type":"pass"}), json!({"type":"finish_buy"})],
        )
        .await
        .unwrap();
    let mut moved = false;
    for _ in 0..400 {
        let events = log.read("archived").unwrap();
        if [1, 2, 3].iter().all(|s| {
            events
                .iter()
                .any(|e| e.kind == "action" && e.seat == Some(*s))
        }) {
            moved = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert!(moved, "every rival at the 31.36 table moved");
    let view = service.view("archived", "a").await.unwrap();
    assert!(view["ai_error"].is_null());
    let dealt = view["state"]["market"]
        .as_array()
        .into_iter()
        .flatten()
        .chain(
            view["state"]["advancedDeck"]
                .as_array()
                .into_iter()
                .flatten(),
        )
        .count();
    assert!(dealt > 0, "the 31.36 market is dealt");
    // 30.35 shared tables (archived with the shared hooks by #47) still load too.
    let mut older = table("older", &[("a", "Ada")]);
    older.rules = "galactic-reach/30.35".into();
    service.open(older).await.unwrap();
    assert_eq!(
        service.view("older", "a").await.unwrap()["rules_version"],
        "galactic-reach/30.35"
    );
}

/// A shared table resumes from its stored snapshot, like a solo save, so an
/// engine edit that changes how older events replay does not strand it; with no
/// usable snapshot, players get a clear message instead of a server error.
#[tokio::test]
async fn tables_resume_from_snapshots_and_explain_when_they_cannot() {
    let store = store_with(&["a", "b"]);
    let log = Arc::new(SqliteTableLog(store.clone()));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    service
        .open(table("t4", &[("a", "Ada"), ("b", "Bo")]))
        .await
        .unwrap();
    let ada = service.view("t4", "a").await.unwrap();
    let mut seq = ada["seq"].as_u64().unwrap();
    for card in ada["state"]["players"][0]["hand"].as_array().unwrap()[..2].iter() {
        seq = service
            .act(
                "t4",
                "a",
                seq,
                vec![json!({"type":"resource","card":card["id"]})],
            )
            .await
            .unwrap()["seq"]
            .as_u64()
            .unwrap();
    }
    assert_eq!(
        log.snapshots("t4").unwrap()[0].0,
        seq,
        "a snapshot follows every change"
    );
    // The snapshot resumes to exactly the position a full replay builds.
    let resumed = service.refolded("t4", 0).await;
    let first_action = log
        .read("t4")
        .unwrap()
        .into_iter()
        .find(|e| e.kind == "action")
        .unwrap()
        .seq;
    // Simulate an engine edit: an early event no longer replays.
    store
        .0
        .lock()
        .unwrap()
        .execute(
            "UPDATE gr_shared_events SET public=json_set(public,'$.action.card','gone-1') WHERE table_id='t4' AND seq=?",
            [first_action],
        )
        .unwrap();
    service
        .call(|t| {
            t.live.remove("t4");
            Ok(())
        })
        .await
        .unwrap();
    let after = service.view("t4", "a").await.unwrap();
    let mut position = after["state"].clone();
    position.as_object_mut().unwrap().remove("turnClock");
    assert_eq!(position, resumed, "the table continues from its snapshot");
    // It keeps playing, and Undo still works on top of the snapshot.
    seq = service
        .act("t4", "a", seq, vec![json!({"type":"pass"})])
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    assert!(seq > after["seq"].as_u64().unwrap());
    // Without a usable snapshot the table cannot be rebuilt: say why, plainly.
    store
        .0
        .lock()
        .unwrap()
        .execute("DELETE FROM gr_shared_snapshots WHERE table_id='t4'", [])
        .unwrap();
    service
        .call(|t| {
            t.live.remove("t4");
            Ok(())
        })
        .await
        .unwrap();
    assert_eq!(
        service.view("t4", "b").await,
        Err(Refusal::Conflict(EARLIER_BUILD.into()))
    );
    // snapshot-shared reports the same table instead of crashing.
    let all = service.snapshot_all().await;
    assert!(all.iter().any(|(id, r)| id == "t4" && r.is_err()));
}

/// A shared table keeps the rules revision it was dealt with and plays on that
/// revision's archived engine after the current rules move on (as solo tables
/// do): people act, rivals move, Undo works, and the table rebuilds both from
/// its snapshot and from the whole log. Its browser is the archived copy.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_table_dealt_on_an_archived_revision_keeps_playing_on_it() {
    let archived = galactic_reach::SHARED_RULES
        .iter()
        .find(|r| **r != galactic_reach::RULES)
        .expect("an archived revision with shared-table support");
    let store = store_with(&["a", "b"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    let mut t = table("t5", &[("a", "Ada"), ("b", "Bo")]);
    t.rules = archived.to_string();
    service.open(t).await.unwrap();
    let ada = service.view("t5", "a").await.unwrap();
    assert_eq!(ada["rules_version"], *archived);
    let revision = archived.rsplit('/').next().unwrap();
    assert_eq!(
        ada["client_path"],
        format!("/galactic-reach/rules/{revision}/")
    );
    let card = ada["state"]["players"][0]["hand"][0]["id"].clone();
    let mut seq = service
        .act(
            "t5",
            "a",
            ada["seq"].as_u64().unwrap(),
            vec![json!({"type":"resource","card":card})],
        )
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    seq = service.undo("t5", "a", seq).await.unwrap()["seq"]
        .as_u64()
        .unwrap();
    for (account, steps) in [("a", ["pass", "finish_buy"]), ("b", ["pass", "finish_buy"])] {
        for step in steps {
            // Wait for this seat's turn (the rivals between move on the server).
            for _ in 0..400 {
                let v = service.view("t5", account).await.unwrap();
                if v["active"] == v["seat"] {
                    seq = v["seq"].as_u64().unwrap();
                    break;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            seq = service
                .act("t5", account, seq, vec![json!({"type": step})])
                .await
                .unwrap()["seq"]
                .as_u64()
                .unwrap();
        }
    }
    let mut rivals_moved = false;
    for _ in 0..400 {
        let events = log.read("t5").unwrap();
        if [2, 3].iter().all(|s| {
            events
                .iter()
                .any(|e| e.kind == "action" && e.seat == Some(*s))
        }) {
            rivals_moved = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert!(rivals_moved, "rivals move on the archived engine");
    service.refolded("t5", 1).await;
    // The current rules still open fresh tables; an unknown revision is refused plainly.
    let mut unknown = table("t6", &[("a", "Ada")]);
    unknown.rules = "galactic-reach/1.1".into();
    log.create(&unknown).unwrap();
    assert_eq!(
        service.view("t6", "a").await,
        Err(Refusal::Conflict(
            "This shared table plays galactic-reach/1.1, which this server cannot run.".into()
        ))
    );
}

/// Undo needs a position to roll back to. If an earlier build dealt the turn and
/// only a later snapshot exists, Undo is refused with an explanation instead of
/// recording an undo the table could never rebuild.
#[tokio::test]
async fn undo_is_refused_when_no_rebuildable_position_exists() {
    let store = store_with(&["a", "b"]);
    let log = Arc::new(SqliteTableLog(store.clone()));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    service
        .open(table("t7", &[("a", "Ada"), ("b", "Bo")]))
        .await
        .unwrap();
    let ada = service.view("t7", "a").await.unwrap();
    let cards = ada["state"]["players"][0]["hand"]
        .as_array()
        .unwrap()
        .clone();
    let mut seq = ada["seq"].as_u64().unwrap();
    for card in &cards[..2] {
        seq = service
            .act(
                "t7",
                "a",
                seq,
                vec![json!({"type":"resource","card":card["id"]})],
            )
            .await
            .unwrap()["seq"]
            .as_u64()
            .unwrap();
    }
    // As if the table moved here from an earlier build: its deal no longer
    // replays, and only the snapshot after this turn's choices survives.
    {
        let db = store.0.lock().unwrap();
        db.execute(
            "UPDATE gr_shared_events SET private=json_set(private,'$.order',json('[0]')) WHERE table_id='t7' AND seq=1",
            [],
        )
        .unwrap();
        db.execute(
            "DELETE FROM gr_shared_snapshots WHERE table_id='t7' AND seq<?",
            [seq],
        )
        .unwrap();
    }
    service
        .call(|t| {
            t.live.remove("t7");
            Ok(())
        })
        .await
        .unwrap();
    assert_eq!(
        service.view("t7", "a").await.unwrap()["undo"]["available"],
        true
    );
    let refused = service.undo("t7", "a", seq).await;
    assert!(
        matches!(&refused, Err(Refusal::Conflict(m)) if m.starts_with("Undo is not available here")),
        "{refused:?}"
    );
    // Nothing was recorded, and the table still plays.
    assert!(log.read("t7").unwrap().iter().all(|e| e.kind != "undo"));
    service
        .act("t7", "a", seq, vec![json!({"type":"pass"})])
        .await
        .unwrap();
}

// Rulebook #shared-tables: people take random seats when the host starts, so the first
// two are not always neighbors on one half of the map (homes pair seats 0-1 and 2-3).
#[test]
fn start_deals_people_to_random_seats_and_rivals_fill_the_rest() {
    use rand::SeedableRng;
    let bots = [
        BrowserProfile::Economy,
        BrowserProfile::MaxBot,
        BrowserProfile::Expansion,
    ];
    let people = [
        ("a".to_string(), "Ada".to_string()),
        ("b".to_string(), "Bo".to_string()),
    ];
    let rivals = [
        "Cyan Concord",
        "Ember Directorate",
        "Violet Assembly",
        "Helios Compact",
    ];
    let (mut split, mut host_seats) = (0, std::collections::BTreeSet::new());
    for seed in 0..64 {
        let mut rng = rand::rngs::StdRng::seed_from_u64(seed);
        let dealt = random_seats(&people, &bots, &mut rng);
        assert_eq!(
            dealt.iter().map(|s| s.seat).collect::<Vec<_>>(),
            [0, 1, 2, 3]
        );
        let at = |account: &str| {
            dealt
                .iter()
                .find(|s| s.account.as_deref() == Some(account))
                .unwrap()
                .seat
        };
        let (ada, bo) = (at("a"), at("b"));
        assert_ne!(ada, bo);
        assert_eq!(dealt[ada].name, "Ada");
        assert_eq!(dealt[bo].name, "Bo");
        // The first bots the host chose take the two seats left; the third was replaced.
        let left: Vec<_> = dealt.iter().filter(|s| s.account.is_none()).collect();
        assert_eq!(left.len(), 2);
        assert_eq!(left[0].policy.as_deref(), Some(bots[0].version()));
        assert_eq!(left[1].policy.as_deref(), Some(bots[1].version()));
        assert_eq!(
            left[0].name, rivals[left[0].seat],
            "rivals keep their seat's faction"
        );
        assert_eq!(left[1].name, "MaxBot");
        host_seats.insert(ada);
        split += usize::from(ada / 2 != bo / 2);
    }
    assert_eq!(host_seats.len(), 4, "the host can land in any seat");
    assert!(
        (24..=60).contains(&split),
        "two people sit on opposite halves about two times in three ({split}/64)"
    );
    let ordered = seats(&people);
    assert_eq!(
        (ordered[0].name.as_str(), ordered[1].name.as_str()),
        ("Ada", "Bo")
    );
}

// Shared movement fixtures load a real persisted position with human-controlled seats.
async fn prepared_shared_movement(source: &str) -> (Arc<Service>, u64) {
    let store = store_with(&["a", "b", "c", "d"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    service
        .open(Table {
            // Only the portal test starts on one of its entrances (rules #corner-portals).
            corner_portal: source == "-10,8",
            ..table(
                "split",
                &[("a", "Ada"), ("b", "Bo"), ("c", "Cy"), ("d", "Dee")],
            )
        })
        .await
        .unwrap();
    let (seq, mut snapshot) = log.snapshots("split").unwrap().into_iter().next().unwrap();
    let mut engine: Value = serde_json::from_str(snapshot["engine"].as_str().unwrap()).unwrap();
    let card = engine["state"]["players"][0]["hand"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["key"] == "move")
        .unwrap()
        .clone();
    engine["state"]["fleets"] = json!({});
    engine["state"]["fleets"][source] = json!({"0":{"settler":1,"explorer":1,"fleet":2}});
    engine["state"]["players"][0]["hand"] = json!([card]);
    snapshot["engine"] = json!(engine.to_string());
    log.save_snapshot("split", seq, &snapshot).unwrap();
    service
        .call(|t| {
            t.live.remove("split");
            Ok(())
        })
        .await
        .unwrap();
    (service, seq)
}

/// #split-moves: the real server moves only the browser's chosen units.
#[tokio::test]
async fn a_shared_move_can_leave_units_behind() {
    let (service, seq) = prepared_shared_movement("0,0").await;
    let (seat, _, legal) = service.turn("split").await.unwrap();
    assert_eq!(seat, 0);
    let split = legal
        .iter()
        .find(|a| {
            a["type"] == "move"
                && a["source"] == "0,0"
                && a["destination"] == "2,0"
                && a["units"] == json!({"settler":0,"explorer":0,"fleet":1})
        })
        .expect("one Fleet can move two hexes from the prepared stack");
    let intent = json!({"type":"move","card":split["card"],"source":split["source"],
        "destination":split["destination"],"moveGroup":split["moveGroup"],"units":split["units"]});
    for invalid_units in [
        json!({"settler":0,"explorer":0,"fleet":0.5}),
        json!({"settler":0,"explorer":1,"fleet":1}),
    ] {
        let mut invalid = intent.clone();
        invalid["units"] = invalid_units;
        assert!(
            service.act("split", "a", seq, vec![invalid]).await.is_err(),
            "the server refuses fractional or mixed-team choices"
        );
        assert_eq!(
            service.view("split", "a").await.unwrap()["seq"],
            seq,
            "refused choices do not change the table"
        );
    }
    service
        .act("split", "a", seq, vec![intent.clone()])
        .await
        .unwrap();
    let after = service.view("split", "a").await.unwrap();
    assert_eq!(
        after["state"]["fleets"]["0,0"]["0"],
        json!({"settler":1,"explorer":1,"fleet":1}),
        "the Settler, Explorer and unchosen Fleet stay behind"
    );
    assert_eq!(
        after["state"]["fleets"]["2,0"]["0"],
        json!({"settler":0,"explorer":0,"fleet":1}),
        "only the selected Fleet arrives"
    );
    assert!(
        after["state"]["players"][0]["inPlay"]
            .as_array()
            .unwrap()
            .iter()
            .any(|card| card["id"] == intent["card"]),
        "the move uses its card"
    );
    assert!(
        matches!(
            service.act("split", "a", seq, vec![intent]).await,
            Err(Refusal::Conflict(_))
        ),
        "a stale command cannot move another Fleet"
    );
}

// 36.41 #shared-tables: human Undo crosses later bot actions, but no later human action.
async fn exercise_human_undo(dev: bool) {
    let store = store_with(&["a", "b"]);
    let log = Arc::new(SqliteTableLog(store.clone()));
    let channel = if dev {
        let channel = Channel::dev(store, galactic_reach::dev_rules(), "undo-test".into());
        channel.keep_current(1).unwrap();
        channel
    } else {
        Channel::stable()
    };
    let service = Service::start_on(
        log.clone(),
        Arc::new(super::authority::SeededAuthority([2; 32])),
        Duration::from_secs(3600),
        Arc::new(channel),
    );
    let mut dealt = table("human-undo", &[("a", "Ada"), ("b", "Bo")]);
    dealt.rules = service.channel.rules.clone();
    service.open(dealt).await.unwrap();
    let mut seq = service.view("human-undo", "a").await.unwrap()["seq"]
        .as_u64()
        .unwrap();
    for (account, action) in [
        ("a", "pass"),
        ("a", "finish_buy"),
        ("b", "pass"),
        ("b", "finish_buy"),
    ] {
        seq = service
            .act("human-undo", account, seq, vec![json!({"type":action})])
            .await
            .unwrap()["seq"]
            .as_u64()
            .unwrap();
    }
    assert_eq!(service.turn("human-undo").await.unwrap().0, 2);
    service
        .call(|tables| {
            tables.step_ai("human-undo")?;
            Ok(())
        })
        .await
        .unwrap();
    let bo = service.view("human-undo", "b").await.unwrap();
    assert_eq!(bo["undo"]["available"], true);
    assert!(bo["undo"]["actions"].as_u64().unwrap() >= 2);
    seq = bo["seq"].as_u64().unwrap();
    seq = service.undo("human-undo", "b", seq).await.unwrap()["seq"]
        .as_u64()
        .unwrap();
    let restored = service.view("human-undo", "b").await.unwrap();
    assert_eq!(restored["active"], 1);
    assert_eq!(restored["state"]["phase"], "buy");
    service.refolded("human-undo", 1).await;
    seq = service
        .act("human-undo", "b", seq, vec![json!({"type":"finish_buy"})])
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    // Ada already converted her starters on passing. Her bank trade is a later
    // human decision even though the rival still has the active turn.
    let ada = service.view("human-undo", "a").await.unwrap();
    assert_eq!(ada["state"]["players"][0]["resources"]["matter"], 4);
    seq = service
        .act(
            "human-undo",
            "a",
            seq,
            vec![json!({"type":"bank_trade","giveType":"matter","getType":"data"})],
        )
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    assert_eq!(
        service.view("human-undo", "b").await.unwrap()["undo"]["available"],
        false
    );
    assert!(service.undo("human-undo", "b", seq).await.is_err());
    assert!(
        log.read("human-undo")
            .unwrap()
            .iter()
            .any(|e| e.kind == "undo")
    );
}

#[tokio::test]
async fn human_undo_rewinds_bots_until_another_human_acts() {
    exercise_human_undo(false).await;
}
#[tokio::test]
async fn dev_human_undo_rewinds_bots_until_another_human_acts() {
    exercise_human_undo(true).await;
}

#[tokio::test]
async fn off_turn_economy_is_private_authorized_and_preserves_the_active_turn() {
    let store = store_with(&["a", "b", "c", "d"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    service
        .open(table(
            "free-economy",
            &[("a", "Ada"), ("b", "Bo"), ("c", "Cy"), ("d", "Dee")],
        ))
        .await
        .unwrap();
    let bo = service.view("free-economy", "b").await.unwrap();
    let seq = bo["seq"].as_u64().unwrap();
    assert!(
        service
            .act("free-economy", "b", seq, vec![json!({"type":"pass"})])
            .await
            .is_err()
    );
    let card = bo["state"]["players"][1]["hand"][0]["id"].clone();
    let seq = service
        .act(
            "free-economy",
            "b",
            seq,
            vec![json!({"type":"resource","card":card})],
        )
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    let after = service.view("free-economy", "b").await.unwrap();
    assert_eq!(after["active"], 0);
    assert_eq!(
        after["state"]["players"][1]["inPlay"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(
        service
            .act(
                "free-economy",
                "a",
                seq,
                vec![json!({"type":"resource","card":card})]
            )
            .await
            .is_err()
    );
    service.refolded("free-economy", 1).await;
}

#[tokio::test]
async fn undo_reuses_a_reversed_shuffle_and_resumes_its_snapshot() {
    let store = store_with(&["a", "b", "c", "d"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    service
        .open(table(
            "shuffle-undo",
            &[("a", "Ada"), ("b", "Bo"), ("c", "Cy"), ("d", "Dee")],
        ))
        .await
        .unwrap();
    let (seq, mut snapshot) = log
        .snapshots("shuffle-undo")
        .unwrap()
        .into_iter()
        .next()
        .unwrap();
    let mut engine: Value = serde_json::from_str(snapshot["engine"].as_str().unwrap()).unwrap();
    let starters = engine["state"]["players"][0]["hand"].clone();
    engine["state"]["players"][0]["hand"] = json!([{"id":"qa-draw","key":"strategyCore"}]);
    engine["state"]["players"][0]["deck"] = json!([]);
    engine["state"]["players"][0]["discard"] = starters;
    snapshot["engine"] = json!(engine.to_string());
    log.save_snapshot("shuffle-undo", seq, &snapshot).unwrap();
    service
        .call(|t| {
            t.live.remove("shuffle-undo");
            Ok(())
        })
        .await
        .unwrap();
    let action = json!({"type":"special","card":"qa-draw"});
    let seq = service
        .act("shuffle-undo", "a", seq, vec![action.clone()])
        .await
        .unwrap()["seq"]
        .as_u64()
        .unwrap();
    let first = service.view("shuffle-undo", "a").await.unwrap();
    assert_eq!(first["undo"]["available"], true);
    let seq = service.undo("shuffle-undo", "a", seq).await.unwrap()["seq"]
        .as_u64()
        .unwrap();
    service
        .call(|t| {
            t.live.remove("shuffle-undo");
            Ok(())
        })
        .await
        .unwrap();
    let restored = service.view("shuffle-undo", "a").await.unwrap();
    assert_eq!(restored["state"]["players"][0]["hand"][0]["id"], "qa-draw");
    service
        .act("shuffle-undo", "a", seq, vec![action])
        .await
        .unwrap();
    let second = service.view("shuffle-undo", "a").await.unwrap();
    assert_eq!(
        first["state"]["players"][0]["hand"],
        second["state"]["players"][0]["hand"]
    );
    let events = log.read("shuffle-undo").unwrap();
    let dealt: Vec<_> = events
        .iter()
        .filter(|e| e.seq > seq - 3 && e.kind == "shuffle" && e.public["purpose"] == "deck:0")
        .collect();
    let last = dealt.last().unwrap();
    assert!(
        events
            .iter()
            .any(|e| e.seq < last.seq && e.kind == "shuffle" && e.public == last.public),
        "repeating the order reuses its commitment and permutation"
    );
    service
        .call(|t| {
            t.live.remove("shuffle-undo");
            Ok(())
        })
        .await
        .unwrap();
    let mut restored = service.view("shuffle-undo", "a").await.unwrap()["state"].clone();
    let mut expected = second["state"].clone();
    // Real elapsed time continues while the identical game position is resumed.
    restored.as_object_mut().unwrap().remove("turnClock");
    expected.as_object_mut().unwrap().remove("turnClock");
    assert_eq!(restored, expected);
}

/// #corner-portals: the command service enforces the cost-2 aligned crossing.
#[tokio::test]
async fn a_shared_move_uses_the_aligned_corner_portal() {
    let (service, seq) = prepared_shared_movement("-10,8").await;
    let (seat, observation, legal) = service.turn("split").await.unwrap();
    assert_eq!(seat, 0);
    assert_eq!(observation["portalLinks"]["-10,8"], "8,-10");
    assert_eq!(observation["portalMovementCost"], 2);
    let action = legal
        .iter()
        .find(|a| {
            a["type"] == "move"
                && a["source"] == "-10,8"
                && a["destination"] == "8,-10"
                && a["units"] == json!({"settler":0,"explorer":0,"fleet":1})
        })
        .unwrap()
        .clone();
    let mut too_far = action.clone();
    too_far["destination"] = json!("8,-9");
    assert!(
        service.act("split", "a", seq, vec![too_far]).await.is_err(),
        "crossing plus one step costs 3, beyond Fleet Move's 2"
    );
    service.act("split", "a", seq, vec![action]).await.unwrap();
    let after = service.view("split", "a").await.unwrap();
    assert_eq!(
        after["state"]["fleets"]["-10,8"]["0"],
        json!({"settler":1,"explorer":1,"fleet":1})
    );
    assert_eq!(after["state"]["fleets"]["8,-10"]["0"]["fleet"], 1);
}

/// #dormant-engine: the host's choice is stored with the table and reaches its engine.
#[tokio::test]
async fn a_shared_table_keeps_the_dormant_engine_option() {
    let log = Arc::new(SqliteTableLog(store_with(&["a", "b"])));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    for (id, dormant_engine) in [("with", true), ("without", false)] {
        service
            .open(Table {
                dormant_engine,
                ..table(id, &[("a", "Ada"), ("b", "Bo")])
            })
            .await
            .unwrap();
    }
    for service in [
        service,
        Service::start(log, Arc::new(TrustedAuthority), Duration::ZERO),
    ] {
        let with = service.view("with", "a").await.unwrap();
        assert_eq!(with["state"]["dormantEngine"], true);
        let without = service.view("without", "a").await.unwrap();
        assert!(without["state"]["dormantEngine"].is_null());
    }
}

/// docs/release.md#dev-channel: on a dev server (every merge to main deploys),
/// a table keeps the engine it was dealt with when a rules-changing merge
/// deploys, a save-compatible merge reaches tables at once, and a kept revision
/// is pruned only when no unfinished table plays it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_dev_table_keeps_its_build_when_a_rules_change_deploys() {
    use super::channel::{Channel, KEEP_FOR};
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use tower::ServiceExt;
    let store = store_with(&["a", "b"]);
    let log = Arc::new(SqliteTableLog(store.clone()));
    let dev = |n: u32| format!("{}+dev.{n}", galactic_reach::RULES);
    // Each deploy is a fresh server process over the same database.
    let deploy = |rules: String, app: &str, now: u64| {
        let channel = Channel::dev(store.clone(), rules, format!("c{now}"));
        channel
            .keep_current_as(app, galactic_reach::ADAPTER_SOURCE, now)
            .unwrap();
        Service::start_on(
            log.clone(),
            Arc::new(TrustedAuthority),
            Duration::ZERO,
            Arc::new(channel),
        )
    };
    let resource = |view: &Value| {
        let card = view["state"]["players"][0]["hand"][0]["id"].clone();
        vec![json!({"type":"resource","card":card})]
    };
    let limit = |view: &Value| view["state"]["players"][0]["resourceLimits"]["matter"].clone();
    let current = galactic_reach::APP_SOURCE;
    let original = "resourceLimits: { matter:4,";
    assert!(
        current.contains(original),
        "the engine still sets the starting limit here"
    );
    // Build A's rules differ visibly: a starting Matter limit of 9.
    let build_a = current.replace(original, "resourceLimits: { matter:9,");

    // A dev revision nothing plays, last current long ago.
    deploy(dev(0), current, 1);

    // Build A deals table d1.
    let a = deploy(dev(1), &build_a, 2 * KEEP_FOR);
    let mut t = table("d1", &[("a", "Ada"), ("b", "Bo")]);
    t.rules = a.channel.rules.clone();
    a.open(t).await.unwrap();
    let view = a.view("d1", "a").await.unwrap();
    assert_eq!(view["rules_version"], dev(1));
    assert_eq!(view["client_path"], "/galactic-reach/");
    assert_eq!(limit(&view), 9);
    let seq = view["seq"].as_u64().unwrap();
    a.act("d1", "a", seq, resource(&view)).await.unwrap();
    drop(a);

    // Build B merges a rules change (a new breaking entry: +dev.2).
    let b = deploy(dev(2), current, 2 * KEEP_FOR + 1);
    assert!(
        b.channel.kept(&dev(0)).is_none(),
        "an unplayed revision is pruned after KEEP_FOR"
    );
    let view = b.view("d1", "a").await.unwrap();
    assert_eq!(view["rules_version"], dev(1), "d1 keeps its dealt revision");
    assert_eq!(limit(&view), 9, "d1 still plays build A's rules");
    assert_eq!(
        view["client_path"],
        format!(
            "/galactic-reach/dev/{}/",
            dev(1).rsplit('/').next().unwrap()
        )
    );
    let seq = view["seq"].as_u64().unwrap();
    let after = b.act("d1", "a", seq, resource(&view)).await.unwrap();
    assert!(
        after["seq"].as_u64().unwrap() > seq,
        "d1 keeps playing on build B's server"
    );
    let mut t = table("d2", &[("a", "Ada"), ("b", "Bo")]);
    t.rules = b.channel.rules.clone();
    b.open(t).await.unwrap();
    let fresh = b.view("d2", "a").await.unwrap();
    assert_eq!(fresh["rules_version"], dev(2));
    assert_eq!(limit(&fresh), 4, "new tables get build B's rules");
    drop(b);

    // Build B' merges an interface-only change: same revision, new build.
    let interface = format!("{current}\n// interface-only edit\n");
    let b2 = deploy(dev(2), &interface, 2 * KEEP_FOR + 2);
    for (id, rules, matter) in [("d1", dev(1), 9), ("d2", dev(2), 4)] {
        let view = b2.view(id, "a").await.unwrap();
        assert_eq!(view["rules_version"], rules);
        assert_eq!(limit(&view), matter);
        let seq = view["seq"].as_u64().unwrap();
        b2.act(id, "a", seq, resource(&view)).await.unwrap();
    }
    assert_eq!(
        b2.channel.kept(&dev(2)).unwrap().app,
        interface,
        "the current revision runs the newest build"
    );

    // d1's browser: build A's engine with the current interface files.
    let mut app = crate::tests::app(false);
    app.store = store.clone();
    app.shared = b2.clone();
    let get = |path: String| {
        let app = app.clone();
        async move {
            let req = Request::builder().uri(path).body(Body::empty()).unwrap();
            let res = crate::router(app).oneshot(req).await.unwrap();
            let status = res.status();
            let location = res.headers().get("location").cloned();
            let body = res.into_body().collect().await.unwrap().to_bytes();
            (
                status,
                location,
                String::from_utf8_lossy(&body).into_owned(),
            )
        }
    };
    let base = format!("/galactic-reach/dev/{}", dev(1).rsplit('/').next().unwrap());
    let (status, _, body) = get(format!("{base}/app.js")).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        body.contains("resourceLimits: { matter:9,"),
        "build A's engine"
    );
    let (_, _, body) = get(format!("{base}/channel.js")).await;
    assert!(body.contains(&dev(1)), "the page plays build A's revision");
    let (status, location, _) = get(format!("{base}/styles.css")).await;
    assert_eq!(status, StatusCode::TEMPORARY_REDIRECT);
    assert_eq!(
        location.unwrap(),
        "/galactic-reach/styles.css",
        "current interface"
    );
    let (_, _, body) = get("/galactic-reach/channel.js".into()).await;
    assert!(body.contains(&dev(2)) && body.contains("\"dev\""));
    let (status, _, _) = get(format!("{base}/../../app.js")).await;
    assert_ne!(status, StatusCode::OK);
    let (status, _, _) = get("/galactic-reach/dev/33.38/app.js".into()).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "released revisions are not dev builds"
    );
}

/// A private (server-saved) table dealt on a dev revision keeps that revision's
/// engine through a rules-changing deploy and the [`KEEP_FOR`] prune while it is
/// unfinished, and the table API names the page that runs it. Its save is never
/// changed: the dealt revision is read from `state.devRules`.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_private_dev_table_keeps_its_engine_until_it_finishes() {
    use super::channel::{Channel, KEEP_FOR};
    let mut a = app(true);
    let store = a.store.clone();
    let dev = |n: u32| format!("{}+dev.{n}", galactic_reach::RULES);
    let label = |n: u32| dev(n).rsplit('/').next().unwrap().to_string();
    let deploy = |rules: String, now: u64| {
        let channel = Channel::dev(store.clone(), rules, format!("c{now}"));
        channel
            .keep_current_as(
                galactic_reach::APP_SOURCE,
                galactic_reach::ADAPTER_SOURCE,
                now,
            )
            .unwrap();
        channel
    };
    let host = account(&a, "Ada").await;
    let mut tables = vec![];
    for name in ["Open", "Finished", "Stable", "Broken"] {
        let created = call(
            &a,
            "POST",
            "/api/tables",
            &host,
            json!({"game":"galactic-reach","name":name}),
        )
        .await
        .2;
        tables.push(created["id"].as_str().unwrap().to_string());
    }
    let saves = [
        json!({"state":{"devRules":dev(1),"winner":null}}).to_string(),
        json!({"state":{"devRules":dev(0),"winner":2}}).to_string(),
        json!({"state":{"winner":null}}).to_string(),
        "not json".to_string(),
    ];
    {
        let db = store.0.lock().unwrap();
        for (id, save) in tables.iter().zip(&saves) {
            db.execute(
                "UPDATE solo_tables SET state=?,revision=1 WHERE id=?",
                [save, id],
            )
            .unwrap();
        }
    }
    let stored = || -> Vec<Option<String>> {
        let db = store.0.lock().unwrap();
        tables
            .iter()
            .map(|id| {
                db.query_row("SELECT state FROM solo_tables WHERE id=?", [id], |r| {
                    r.get(0)
                })
                .unwrap()
            })
            .collect()
    };
    let before = stored();

    // dev.0 dealt the finished table; dev.1 dealt the open one.
    deploy(dev(0), 1);
    deploy(dev(1), 2);
    // A rules-changing deploy (dev.2) long after both stopped being current.
    let b = deploy(dev(2), 2 * KEEP_FOR);
    assert!(
        b.kept(&dev(1)).is_some(),
        "an unfinished private table keeps its dealt engine past KEEP_FOR"
    );
    assert!(
        b.kept(&dev(0)).is_none(),
        "a finished private table does not keep its engine"
    );

    // The table API names the page that runs the dealt engine.
    a.shared = Service::start_on(
        Arc::new(SqliteTableLog(store.clone())),
        Arc::new(TrustedAuthority),
        Duration::ZERO,
        Arc::new(b),
    );
    let get = |id: &str| {
        let (a, host, path) = (a.clone(), host.clone(), format!("/api/tables/{id}"));
        async move { call(&a, "GET", &path, &host, json!({})).await.2 }
    };
    let open = get(&tables[0]).await;
    assert_eq!(open["rules_version"], galactic_reach::RULES);
    assert_eq!(open["dev_rules"], dev(1));
    assert_eq!(
        open["dev_client"],
        format!("/galactic-reach/dev/{}/", label(1))
    );
    let finished = get(&tables[1]).await;
    assert_eq!(finished["dev_rules"], dev(0));
    assert_eq!(
        finished["dev_client"],
        Value::Null,
        "its engine is gone, and table.js says so"
    );
    let stable = get(&tables[2]).await;
    assert_eq!(stable["dev_rules"], Value::Null);
    assert_eq!(stable["dev_client"], Value::Null);

    // Once the table finishes, its engine goes at the next prune.
    {
        let db = store.0.lock().unwrap();
        db.execute(
            "UPDATE solo_tables SET state=? WHERE id=?",
            [
                json!({"state":{"devRules":dev(1),"winner":0}}).to_string(),
                tables[0].clone(),
            ],
        )
        .unwrap();
    }
    let later = deploy(dev(2), 2 * KEEP_FOR + 1);
    assert!(later.kept(&dev(1)).is_none());
    assert!(later.kept(&dev(2)).is_some(), "the current revision stays");
    let after = stored();
    assert_eq!(
        after[1..],
        before[1..],
        "loading and pruning never rewrite a save"
    );
}

// Fast stand-ins on change PRs for the whole-match tests in the heavy tier
// (.config/nextest.toml, docs/release.md#heavy-tests). They live here rather than in
// crates/galactic-reach so that test-only edits there do not count as rule changes.

/// The first 300 decisions of a four-rival match, twice: every pick is legal and
/// the two runs choose identically.
#[test]
fn reference_rivals_open_a_match_legally_and_reproducibly() {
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
        .map(|(i, s)| historical_fixture(s, [i as u8; 32]))
        .collect();
        let mut trace = vec![];
        for _ in 0..300 {
            let seat = game.active_seat().expect("the match is still running");
            let legal = game.legal_actions(seat);
            let pick = agents[seat].select_action(&game.observe(seat).unwrap(), &legal);
            game.apply_action(seat, legal[pick].clone()).unwrap();
            trace.push((seat, legal[pick].clone()));
        }
        trace
    };
    assert_eq!(play(), play());
}

/// A shared table on the current rules resumes from its snapshot text exactly:
/// the resumed engine re-snapshots byte for byte and plays on identically. The
/// galactic-reach heavy test does the same for every revision in SHARED_RULES.
#[test]
fn shared_tables_resume_exactly_on_current_rules() {
    use rand::{SeedableRng, rngs::StdRng, seq::SliceRandom};
    use std::{cell::RefCell, rc::Rc};
    let rules = galactic_reach::RULES;
    assert!(galactic_reach::SHARED_RULES.contains(&rules));
    let log: Rc<RefCell<Vec<Vec<usize>>>> = Rc::default();
    let mut rng = StdRng::from_seed([9; 32]);
    let record = log.clone();
    let seats: [(String, bool); 4] = std::array::from_fn(|i| (format!("P{i}"), i < 2));
    let mut game = GalacticReach::shared(rules, &seats, 20, move |n, _| {
        let mut order: Vec<usize> = (0..n).collect();
        order.shuffle(&mut rng);
        record.borrow_mut().push(order.clone());
        order
    })
    .unwrap();
    assert_eq!(game.rules_version(), rules);
    let mut agents: Vec<Box<dyn PlayerAgent<GalacticReach>>> = (0..4)
        .map(|i| historical_fixture(Strategy::Economy, [i; 32]))
        .collect();
    let snapshot = |g: &GalacticReach| {
        g.extend_deadline(SHARED_STEP);
        g.snapshot().unwrap()
    };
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
    let mut next = log.borrow().len();
    let replay = log.clone();
    let mut resumed = GalacticReach::shared_on(rules, &seats, 20, Some(&text), move |n, _| {
        let order = replay.borrow()[next].clone();
        assert_eq!(order.len(), n);
        next += 1;
        order
    })
    .unwrap();
    assert_eq!(snapshot(&resumed), text, "resumed snapshot is identical");
    for _ in 0..150 {
        let action = step(&mut game);
        resumed.extend_deadline(SHARED_STEP);
        let seat = resumed.active_seat().unwrap();
        resumed.apply_action(seat, action).unwrap();
    }
    assert_eq!(snapshot(&resumed), snapshot(&game), "plays on identically");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn new_browser_rivals_are_logged_and_refold_exactly() {
    let store = store_with(&["a"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(log.clone(), Arc::new(TrustedAuthority), Duration::ZERO);
    let mut t = table("browser-policy", &[("a", "Ada")]);
    t.seats = seats_at(
        &[("a".into(), "Ada".into())],
        &[0, 1, 2, 3],
        &crate::lobby::DEFAULT_BOTS,
    );
    service.open(t).await.unwrap();
    let seq = service.view("browser-policy", "a").await.unwrap()["seq"]
        .as_u64()
        .unwrap();
    assert!(
        service
            .act(
                "browser-policy",
                "a",
                seq,
                vec![json!({"type":"browser_policy","profile":"military"})]
            )
            .await
            .is_err()
    );
    service
        .act(
            "browser-policy",
            "a",
            seq,
            vec![json!({"type":"pass"}), json!({"type":"finish_buy"})],
        )
        .await
        .unwrap();
    let mut moved = false;
    for _ in 0..400 {
        let events = log.read("browser-policy").unwrap();
        if [1, 2, 3].iter().all(|seat| {
            events.iter().any(|e| {
                e.seat == Some(*seat)
                    && e.kind == "action"
                    && e.public["action"]["type"] == "browser_policy"
            })
        }) {
            moved = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert!(moved, "Every new rival must use the browser decision path");
    assert!(service.view("browser-policy", "a").await.unwrap()["ai_error"].is_null());
    service.refolded("browser-policy", 0).await;
}

#[tokio::test]
async fn a_hard_bots_better_action_stays_secret_and_refolds_exactly() {
    let store = store_with(&["a"]);
    let log = Arc::new(SqliteTableLog(store));
    let service = Service::start(
        log.clone(),
        Arc::new(TrustedAuthority),
        Duration::from_secs(3600),
    );
    let mut t = table("look-ahead", &[("a", "Ada")]);
    t.parallel_turns = true;
    t.seats = seats_at(
        &[("a".into(), "Ada".into())],
        &[0, 1, 2, 3],
        &crate::lobby::DEFAULT_BOTS,
    );
    service.open(t).await.unwrap();
    service
        .call(|tables| {
            let head = tables.live("look-ahead")?.head;
            let position = tables.position("look-ahead")?.unwrap();
            assert_eq!((position.seq, position.profile), (head, "warlord"));
            let looked = |seq| Looked {
                seq,
                seat: position.seat,
                action: json!({"type": "choose_turn", "lane": "buy"}),
            };
            // One found for an earlier position is not played.
            tables.play_ai("look-ahead", Some(looked(head + 1)))?;
            Ok(())
        })
        .await
        .unwrap();
    service
        .call(|tables| {
            let position = tables.position("look-ahead")?.unwrap();
            let action = json!({"type": "choose_turn", "lane": "buy"});
            let looked = Looked {
                seq: position.seq,
                seat: position.seat,
                action,
            };
            tables.play_ai("look-ahead", Some(looked))?;
            Ok(())
        })
        .await
        .unwrap();
    let events = log.read("look-ahead").unwrap();
    let steps: Vec<&Event> = events.iter().filter(|e| e.kind == "action").collect();
    assert_eq!(steps.len(), 2);
    assert!(steps[0].private.is_none());
    assert_eq!(
        steps[1].private.as_ref().unwrap()["action"]["looked"],
        json!({"type": "choose_turn", "lane": "buy"})
    );
    assert!(steps[1].public["action"].get("looked").is_none());
    service.refolded("look-ahead", 0).await;
}

// Frozen legacy drivers for archived-table and human-command compatibility fixtures.
fn historical_fixture(strategy: Strategy, seed: [u8; 32]) -> Box<dyn PlayerAgent<GalacticReach>> {
    galactic_reach::historical_agent(strategy.version(), seed).unwrap()
}

/// A table of Ada and Bo (seats 0 and 1) with two rivals, opened over HTTP
/// accounts: returns the app, the table id and Ada's, Bo's and a stranger's cookies.
async fn watched_table(rules: &str) -> (App, String, [String; 3]) {
    let a = app(true);
    let cookies = [
        account(&a, "Ada").await,
        account(&a, "Bo").await,
        account(&a, "Cy").await,
    ];
    let ids: Vec<(String, String)> = {
        let db = a.store.0.lock().unwrap();
        ["Ada", "Bo"]
            .iter()
            .map(|n| {
                db.query_row("SELECT id,name FROM accounts WHERE name=?", [n], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .unwrap()
            })
            .collect()
    };
    let id = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
    a.shared
        .open(Table {
            id: id.into(),
            name: "Watched".into(),
            rules: rules.into(),
            authority: String::new(),
            status: "active".into(),
            seats: seats(&ids),
            victory_target: 40,
            corner_portal: false,
            dormant_engine: false,
            committed_only: false,
            parallel_turns: false,
        })
        .await
        .unwrap();
    (a, id.into(), cookies)
}

/// Rulebook #view-as: anyone holding a seat may watch another person's seat,
/// hand included; nobody else sees anything new.
#[tokio::test]
async fn a_seated_player_sees_another_persons_screen() {
    let (a, id, [ada, bo, cy]) = watched_table(galactic_reach::RULES).await;
    let endpoint = format!("/api/shared/{id}");
    let own = call(&a, "GET", &endpoint, &bo, json!({})).await.2;
    assert_eq!(own["seat"], 1);
    assert!(own["watching"].is_null());
    assert_eq!(own["can_watch"], true);
    let (s, _, watched) = call(&a, "GET", &format!("{endpoint}?as=1"), &ada, json!({})).await;
    assert_eq!(s, StatusCode::OK, "{watched}");
    assert_eq!(watched["seat"], 1);
    assert_eq!(
        watched["watching"],
        json!({"seat":1,"name":"Bo","viewer":0})
    );
    assert_eq!(watched["seats"][0]["you"], true, "you is still the watcher");
    assert_eq!(watched["seats"][1]["you"], false);
    let hand = &own["state"]["players"][1]["hand"];
    assert_eq!(hand.as_array().unwrap().len(), 5);
    assert_eq!(&watched["state"]["players"][1]["hand"], hand);
    assert_eq!(
        watched["state"]["players"][0]["hand"],
        json!([]),
        "not your own hand"
    );
    assert_eq!(watched["undo"]["available"], false);
    // Watching your own seat is your own view.
    let mine = call(&a, "GET", &format!("{endpoint}?as=0"), &ada, json!({}))
        .await
        .2;
    assert_eq!(
        (mine["seat"].clone(), mine["watching"].clone()),
        (json!(0), Value::Null)
    );
    // A rival has no screen to watch, and a seat must exist.
    for seat in ["2", "3", "4", "-1", "x"] {
        assert_eq!(
            call(&a, "GET", &format!("{endpoint}?as={seat}"), &ada, json!({}))
                .await
                .0,
            StatusCode::BAD_REQUEST,
            "?as={seat}"
        );
    }
    // Someone without a seat here, or nobody signed in, gets nothing new.
    for (cookie, status) in [
        (&cy, StatusCode::NOT_FOUND),
        (&String::new(), StatusCode::UNAUTHORIZED),
    ] {
        for path in [
            format!("{endpoint}?as=0"),
            format!("{endpoint}?as=1"),
            format!("{endpoint}/stream?as=1"),
        ] {
            assert_eq!(
                call(&a, "GET", &path, cookie, json!({})).await.0,
                status,
                "{path}"
            );
        }
    }
}

#[test]
fn screen_watching_follows_the_pinned_base_rules() {
    for rules in [
        "galactic-reach/39.44",
        "galactic-reach/39.44+dev.15",
        "galactic-reach/40.45",
        "galactic-reach/100.105+dev.1",
    ] {
        assert!(rules_allow_watching(rules), "{rules}");
    }
    for rules in [
        "galactic-reach/38.43",
        "galactic-reach/38.43+dev.99",
        "galactic-reach/6.11",
        "galactic-reach/invalid",
        "other-game/39.44",
    ] {
        assert!(!rules_allow_watching(rules), "{rules}");
    }
}

#[tokio::test]
async fn a_construct_iii_table_keeps_private_screens_private() {
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;

    let (a, id, [ada, _, _]) = watched_table("galactic-reach/38.43").await;
    let endpoint = format!("/api/shared/{id}");
    let (status, _, own) = call(&a, "GET", &format!("{endpoint}?as=0"), &ada, json!({})).await;
    assert_eq!(status, StatusCode::OK, "{own}");
    assert_eq!(own["seat"], 0);
    assert_eq!(own["can_watch"], false);
    assert!(own["watching"].is_null());
    assert_eq!(
        own["state"]["players"][0]["hand"].as_array().unwrap().len(),
        5
    );
    assert_eq!(own["state"]["players"][1]["hand"], json!([]));

    let (status, _, denied) = call(&a, "GET", &format!("{endpoint}?as=1"), &ada, json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{denied}");
    assert!(denied.get("state").is_none(), "{denied}");

    let request = Request::builder()
        .uri(format!("{endpoint}/stream?as=1"))
        .header("cookie", &ada)
        .body(Body::empty())
        .unwrap();
    let response = crate::router(a).oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

/// Watching is read-only on the server: a command or Undo always acts for the
/// caller's own seat, whatever it watches, names or sends.
#[tokio::test]
async fn watching_never_acts_or_undoes_for_the_watched_seat() {
    let (a, id, [ada, bo, _]) = watched_table(galactic_reach::RULES).await;
    let endpoint = format!("/api/shared/{id}");
    let ada_view = call(&a, "GET", &endpoint, &ada, json!({})).await.2;
    assert_eq!(ada_view["active"], 0, "Ada opens the round");
    let seq = ada_view["seq"].as_u64().unwrap();
    let card = ada_view["state"]["players"][0]["hand"][0]["id"].clone();
    // Bo watches Ada and sends Ada's moves every way a page could name her seat.
    let watched = call(&a, "GET", &format!("{endpoint}?as=0"), &bo, json!({}))
        .await
        .2;
    assert_eq!(watched["seat"], 0);
    for (path, body) in [
        (
            format!("{endpoint}/act"),
            json!({"seq":seq,"actions":[{"type":"resource","card":card}]}),
        ),
        (
            format!("{endpoint}/act?as=0"),
            json!({"seq":seq,"actions":[{"type":"pass"}]}),
        ),
        (
            format!("{endpoint}/act"),
            json!({"seq":seq,"seat":0,"as":0,"actions":[{"type":"pass"}]}),
        ),
    ] {
        let (s, _, body) = call(&a, "POST", &path, &bo, body).await;
        assert_eq!(s, StatusCode::CONFLICT, "{path}: {body}");
    }
    for path in [format!("{endpoint}/undo"), format!("{endpoint}/undo?as=0")] {
        assert_eq!(
            call(&a, "POST", &path, &bo, json!({"seq":seq})).await.0,
            StatusCode::CONFLICT,
            "{path}"
        );
    }
    // Nothing reached the table: Ada still plays from the same position.
    let after = call(&a, "GET", &endpoint, &ada, json!({})).await.2;
    assert_eq!(after["seq"].as_u64(), Some(seq));
    assert_eq!(
        after["state"]["players"][0]["hand"],
        ada_view["state"]["players"][0]["hand"]
    );
    let (s, _, played) = call(
        &a,
        "POST",
        &format!("{endpoint}/act"),
        &ada,
        json!({"seq":seq,"actions":[{"type":"resource","card":card}]}),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{played}");
    assert!(
        played["view"]["watching"].is_null(),
        "acting returns your own view"
    );
}

/// The live stream follows the watched seat, and only for someone seated here.
#[tokio::test]
async fn a_watching_stream_follows_the_watched_seat() {
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use tower::ServiceExt;
    let (a, id, [ada, _, _]) = watched_table(galactic_reach::RULES).await;
    let request = Request::builder()
        .uri(format!("/api/shared/{id}/stream?as=1"))
        .header("cookie", &ada)
        .body(Body::empty())
        .unwrap();
    let response = crate::router(a.clone()).oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let frame = response.into_body().frame().await.unwrap().unwrap();
    let text = String::from_utf8(frame.into_data().unwrap().to_vec()).unwrap();
    let data = text.lines().find_map(|l| l.strip_prefix("data: ")).unwrap();
    let view: Value = serde_json::from_str(data).unwrap();
    assert_eq!(
        (view["seat"].clone(), view["watching"]["name"].clone()),
        (json!(1), json!("Bo"))
    );
}

/// The one switch (`WATCH`): seated players today; administrators only if it is
/// restricted later. A temporary identity or a paired device is never an administrator.
#[tokio::test]
async fn the_watch_policy_is_one_permission_check() {
    let a = app(true);
    let person = |id: &str, development: bool| User {
        id: id.into(),
        name: id.into(),
        development,
    };
    a.store
        .0
        .lock()
        .unwrap()
        .execute_batch(
            "INSERT INTO accounts(id,name,kind,created) VALUES('human:admin','Host','human',0),('dev:admin','Temp','human',0),('human:ada','Ada','human',0);
             INSERT INTO account_roles VALUES('human:admin','admin'),('dev:admin','admin');",
        )
        .unwrap();
    let (admin, temp, ada) = (
        person("human:admin", false),
        person("dev:admin", true),
        person("human:ada", false),
    );
    assert_eq!(
        WATCH,
        Watchers::SeatedPlayers,
        "the playtest lets every seated player watch"
    );
    for viewer in [Some(&admin), Some(&temp), Some(&ada), None] {
        assert!(may_watch(&a, viewer, Watchers::SeatedPlayers).is_ok());
    }
    assert!(may_watch(&a, Some(&admin), Watchers::Administrators).is_ok());
    for viewer in [Some(&temp), Some(&ada), None] {
        assert_eq!(
            may_watch(&a, viewer, Watchers::Administrators)
                .unwrap_err()
                .0,
            StatusCode::FORBIDDEN
        );
    }
}
