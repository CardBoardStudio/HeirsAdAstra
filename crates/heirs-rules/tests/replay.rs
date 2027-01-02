//! Replays games recorded from the JavaScript engine through both engines.
//!
//! A game is played on the current JavaScript rules (`galactic_reach::GalacticReach`)
//! and recorded with the repository's own recorder (`galactic_reach::Trace`, the
//! format arena replays are stored in). Each recorded state is rebuilt from the
//! trace, and both engines must agree:
//!
//! - at every decision where a turn is open, on whose turn it is and which phase
//!   the round is in: the round, the first player, who has passed, and the actions
//!   taken and allowed on the current Operations turn. This crate carries its own
//!   turn state through the whole game: after the first decision it is never copied
//!   from the JavaScript engine;
//! - on which orders and turn commands are legal (the JavaScript engine's
//!   `colonize`, `build`, `move`, `pass`, `end_turn`, `finish_buy` and Hourglass of
//!   Two Suns commands, against this crate's `legal_orders` and `legal_commands`);
//! - for each ported order played, on the table that follows, and on the battle it
//!   starts;
//! - at each decision in a battle, on who decides and which opening relics, escapes,
//!   volley relics, tactics and after-battle relics are legal, then on the table and
//!   the battle that follow; and once the battle is over, on its report: how it
//!   ended and who scored a decisive victory;
//! - at every decision, on the market: the face-up cards of each row and the
//!   Capacity Modules left. This crate carries the market, its hidden decks
//!   included, from the dealt table through the whole game;
//! - where a turn is open, on which deals on resources and cards are legal
//!   (conversions, the bank, discards, buying a market card or a Capacity Module,
//!   upgrades, trashing, exchange cards, playing a Capacity Module, and offering,
//!   accepting, rejecting or withdrawing a trade), and after each one played, and
//!   after each turn command, on the table: every faction's resources, limits, hand,
//!   cards in play, discard, military cards, Storage pile and improved bank rates,
//!   the trade offers, and the market;
//! - wherever a turn is open, on which cards and relics may be played on their own
//!   terms (Probe, Excavate, every market card, Construct II's second build,
//!   Construct III's draw and each Operations relic), and after each one, on the
//!   table: the cards drawn, limits, Prestige, relics located and excavated, the
//!   relic row, the market, and the second build left open; and at each decision of
//!   a Prismatic Reservoir draft, on its choices;
//! - and at each round's end, on the cards every faction discards and draws, and on
//!   every faction's resources once the next round's production is collected;
//! - after every decision, on each faction's Prestige (app.js's own total,
//!   `calculatePrestige`) and its place in the standings, and on the winner: at
//!   each round's end, on whether the game ends, and when it does, on who won and
//!   every seat's score (`scores` in `adapter.js`). Every recorded game is played to
//!   its end.
//!
//! Each comparison of the table starts again from the JavaScript engine's recorded
//! state, a battle in progress included; this crate carries its own turn, market,
//! relic row and decks, second build and Reservoir draft from one decision to the
//! next. What completes an order that started a battle is carried, like the turn,
//! until the battle is over, and so is how it ended while its after-battle window is
//! open. Every decision must be one this crate plays: a battle relic's, and carrying
//! on past its window, included.
//!
//! Decks are hidden in the trace. A card drawn is taken from what the trace shows
//! the JavaScript engine drew, as the corner portal is taken from what the acting
//! seat was shown. A table rebuilt from a recorded state has this crate's own random
//! stream: when a draw reshuffles the discard into a new deck, the hand is then
//! checked by its size and by where its cards came from, and taken from the
//! JavaScript engine.
//!
//! Whole matches carry nothing from the JavaScript engine ([`whole_match`]). This
//! crate deals its own table from the match's seed, with the JavaScript engine's
//! random stream, and plays every decision on it from the deal to the game's end.
//! At every decision both engines must agree on the whole table, every deck's order
//! and the next card's id included; on who acts; on every seat's legal decisions;
//! on the decision the table would take automatically (`automaticTurnAction`); and
//! on every faction's Prestige, the winner and the scores.
//!
//! Arena replays recorded with the browser rivals cannot be used: their frames
//! record `browser_policy` steps, not the command each step chose. The games here
//! are played by a seeded test driver that picks among the engine's own legal
//! commands, favouring orders; it is not a rival policy.
use galactic_reach::GalacticReach;
use game_core::GameAdapter;
use heirs_rules::{
    Action, Answer, Battle, Building, BuyStart, Card, Choice, Cluster, CommandKind, Commitment,
    DecisionKind, DesignKind, Draft, Game, Gives, HeldCard, Hex, Market, OrderKind, Outcome, Phase,
    Piece, PieceKind, Play, Player, Relic, Relics, Report, Resource, Resources, Role, Round, Row,
    Ruleset, Side, Site, Stage, Status, StepKind, Stored, Stream, TacticKind, Terms, Then,
    TradeOffer, Units,
};
use rand::{Rng, SeedableRng, rngs::StdRng};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// A small deterministic generator (xorshift64*), so a failing game replays exactly.
struct Dice(u64);
impl Dice {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33) as usize % n.max(1)
    }
    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
}

fn kind(action: &Value) -> &str {
    action["type"].as_str().unwrap_or("")
}

/// Picks a command: an order when one is legal; otherwise a Move, preferring one
/// that takes a Settler toward a world center it does not hold; otherwise turning
/// Move cards into Energy, a rare purchase, or ending the turn. Discarding,
/// trading, upgrading and trashing cards happen only when nothing else is legal.
fn choose(game: &GalacticReach, seat: usize, legal: &[Value], dice: &mut Dice) -> usize {
    let of = |f: &dyn Fn(&Value) -> bool| -> Vec<usize> {
        (0..legal.len()).filter(|&i| f(&legal[i])).collect()
    };
    let pick = |dice: &mut Dice, of: &[usize]| of[dice.below(of.len())];
    let colonize = of(&|a| kind(a) == "colonize");
    if !colonize.is_empty() {
        return pick(dice, &colonize);
    }
    let build = of(&|a| kind(a) == "build");
    if !build.is_empty() {
        return pick(dice, &build);
    }
    let moves = of(&|a| kind(a) == "move");
    if !moves.is_empty() {
        let view = game.observe(seat).unwrap_or(Value::Null);
        let targets: BTreeSet<&str> = view["clusters"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|c| c["kind"] == "world")
            .filter_map(|c| c["center"].as_str())
            .filter(|center| view["planets"][*center]["owner"] != json!(seat))
            .collect();
        let settling: Vec<usize> = moves
            .iter()
            .copied()
            .filter(|&i| {
                legal[i]["units"]["settler"].as_u64().unwrap_or(0) > 0
                    && legal[i]["destination"]
                        .as_str()
                        .is_some_and(|d| targets.contains(d))
            })
            .collect();
        return pick(
            dice,
            if settling.is_empty() {
                &moves
            } else {
                &settling
            },
        );
    }
    // Trade toward the price of a Harvester or a Settler, one resource at a time.
    let view = game.observe(seat).unwrap_or(Value::Null);
    let have = |r: &str| view["players"][seat]["resources"][r].as_u64().unwrap_or(0);
    let goal: &[(&str, u64)] = if dice.chance(50) {
        &[("matter", 1), ("energy", 1), ("data", 1)]
    } else {
        &[("matter", 1), ("biomass", 2)]
    };
    let short: Vec<&str> = goal
        .iter()
        .filter(|(r, n)| have(r) < *n)
        .map(|(r, _)| *r)
        .collect();
    let spare = |r: &str| have(r) > goal.iter().find(|(g, _)| *g == r).map_or(0, |(_, n)| *n);
    let trade = of(&|a| {
        kind(a) == "bank_trade"
            && a["getType"].as_str().is_some_and(|r| short.contains(&r))
            && a["giveType"].as_str().is_some_and(spare)
    });
    if !trade.is_empty() {
        return pick(dice, &trade);
    }
    let convert = of(&|a| kind(a) == "resource" && a["key"] == "move");
    if !convert.is_empty() {
        return pick(dice, &convert);
    }
    // Starters are always for sale, and a deck full of them never lets a match end:
    // the driver leaves them (their legality is compared all the same), and
    // `upgrades_and_trashing_agree_in_both_engines` buys them.
    let buy = of(&|a| kind(a) == "buy" && a["source"] != "starter");
    if !buy.is_empty() && dice.chance(20) {
        return pick(dice, &buy);
    }
    let housekeeping = [
        "discard_resources",
        "bank_trade",
        "decommission",
        "upgrade",
        "construct_draw",
        "resource",
    ];
    let rest = of(&|a| {
        !kind(a).starts_with("trade_")
            && !housekeeping.contains(&kind(a))
            && a["source"] != "starter"
    });
    if !rest.is_empty() {
        return pick(dice, &rest);
    }
    let forced = of(&|a| !kind(a).starts_with("trade_"));
    if forced.is_empty() {
        dice.below(legal.len())
    } else {
        pick(dice, &forced)
    }
}

/// One recorded game: the trace and, for each frame, what the JavaScript engine
/// showed the seat that acted. The trace leaves out the Operations turn, the first
/// player, who has passed, the corner portal, the market and every discard pile, so
/// they come from that seat's observation.
struct Recording {
    trace: Value,
    /// The commands listed as legal.
    listed: Vec<Vec<Value>>,
    /// What the acting seat saw before each frame, and once more after the last
    /// ([`shown`]): the turn (`operationsTurn`, `firstPlayer`, who has passed), the
    /// face-up market and the Capacity Modules left, and every faction's public
    /// piles.
    turns: Vec<Value>,
    /// The market and the relic row with their hidden decks, read from the whole
    /// table before the first frame: the table as it was dealt.
    dealt: Value,
    /// `portalLinks`, fixed at setup.
    portals: Value,
    /// At each decision that ends a round, the whole table before and after it,
    /// decks included (`snapshotState`): the cleanup draw is compared card by card,
    /// and the next round's production resource by resource.
    round_ends: BTreeMap<usize, (Value, Value)>,
    /// Each seat's score once the game has ended (`scores` in `adapter.js`).
    scores: Option<Vec<f64>>,
}

/// The whole JavaScript table, secrets included.
fn table_state(game: &GalacticReach) -> Value {
    let snapshot: Value = serde_json::from_str(&game.snapshot().unwrap()).unwrap();
    snapshot["state"].clone()
}

/// The market and the relic row of a whole JavaScript table, their decks included.
fn market_state(state: &Value) -> Value {
    json!({"market": state["market"], "marketDecks": state["marketDecks"], "capacitySupply": state["capacitySupply"], "relicRow": state["relicRow"], "relicDeck": state["relicDeck"]})
}

/// What an observation shows of the turn, the market and each faction's public
/// piles, in the shape a [`Recording`] keeps.
fn shown(view: &Value) -> Value {
    let players = view["players"].as_array().unwrap();
    let piles: Vec<Value> = players
        .iter()
        .map(|p| json!({"discard": p["discard"], "storage": p["storage"], "bankExchangeResources": p["bankExchangeResources"]}))
        .collect();
    json!({
        "operationsTurn": view["operationsTurn"],
        "firstPlayer": view["firstPlayer"],
        "passed": players.iter().map(|p| p["passed"].clone()).collect::<Vec<_>>(),
        "pendingTerraform": view["pendingTerraform"],
        "market": view["market"],
        "capacitySupply": view["capacitySupply"],
        "piles": piles,
    })
}

/// Plays one recorded game.
fn record(seed: u8, decisions: usize) -> Recording {
    let mut game = GalacticReach::new([seed; 32]).unwrap();
    game.start_trace().unwrap();
    let mut dice = Dice(0x9E37_79B9_7F4A_7C15 ^ u64::from(seed));
    let (mut listed, mut turns, mut portals) = (vec![], vec![], Value::Null);
    let mut round_ends = BTreeMap::new();
    let dealt = market_state(&table_state(&game));
    for decision in 0..decisions {
        if game.scores().is_some() {
            break;
        }
        let Some(seat) = game.active_seat() else {
            break;
        };
        let legal = game.legal_actions(seat);
        if legal.is_empty() {
            break;
        }
        let view = game.observe(seat).unwrap();
        portals = view["portalLinks"].clone();
        let record = shown(&view);
        let everyone_passed = record["passed"]
            .as_array()
            .unwrap()
            .iter()
            .all(|p| *p == json!(true));
        turns.push(record);
        let index = choose(&game, seat, &legal, &mut dice);
        // The last Buy of a round ends it.
        let ends_round = everyone_passed && kind(&legal[index]) == "finish_buy";
        let before = ends_round.then(|| table_state(&game));
        game.apply_action(seat, legal[index].clone()).unwrap();
        if let Some(before) = before {
            round_ends.insert(decision, (before, table_state(&game)));
        }
        listed.push(legal);
    }
    let seat = game.active_seat().unwrap_or(0);
    turns.push(shown(&game.observe(seat).unwrap()));
    Recording {
        trace: game.take_trace().unwrap().finish(),
        listed,
        turns,
        dealt,
        portals,
        round_ends,
        scores: game.scores(),
    }
}

/// Applies one frame's recorded changes (`replay.rs`'s `diff` format).
fn apply_changes(state: &mut Value, changes: &[Value]) {
    for change in changes {
        let path = change["path"].as_array().unwrap();
        let mut target = &mut *state;
        for step in &path[..path.len().saturating_sub(1)] {
            target = match step {
                Value::String(key) => &mut target[key.as_str()],
                Value::Number(i) => &mut target[i.as_u64().unwrap() as usize],
                _ => unreachable!(),
            };
        }
        match path.last() {
            None => *state = change["value"].clone(),
            Some(Value::String(key)) if change["remove"] == json!(true) => {
                target.as_object_mut().unwrap().remove(key);
            }
            Some(Value::String(key)) => target[key.as_str()] = change["value"].clone(),
            Some(Value::Number(i)) => {
                target[i.as_u64().unwrap() as usize] = change["value"].clone()
            }
            Some(_) => unreachable!(),
        }
    }
}

/// The relic a JavaScript key names (`RELIC_CARDS`).
const JS_RELICS: [(&str, Relic); 16] = [
    ("firstDawnEchoes", Relic::EchoesOfTheFirstDawn),
    ("omniscientChorus", Relic::OmniscientChorus),
    ("warSongOfHollowStars", Relic::WarSongOfTheHollowStars),
    ("starfarersCompass", Relic::StarfarersCompass),
    ("horizonSail", Relic::HorizonSail),
    ("foldedWarehouse", Relic::FoldedWarehouse),
    ("keepersArchive", Relic::KeepersArchive),
    ("prismaticReservoir", Relic::PrismaticReservoir),
    ("hourglassOfTwoSuns", Relic::HourglassOfTwoSuns),
    ("crownOfTheUsurper", Relic::CrownOfTheUsurper),
    ("phoenixCrucible", Relic::PhoenixCrucible),
    ("worldseed", Relic::Worldseed),
    ("theSilentHour", Relic::TheSilentHour),
    ("gravityScepter", Relic::GravityScepter),
    ("eclipseRegalia", Relic::EclipseRegalia),
    ("oracleOfTheUnmade", Relic::OracleOfTheUnmade),
];

/// What a JavaScript card is to the ported rules: a starter at its level, a market
/// card's design, a relic, a Capacity Module, or a card a ported order plays.
fn card(js: &Value) -> Card {
    let upgraded = js["upgraded"] == json!(true);
    let top = js["level"] == json!(3);
    if let Some(&(_, relic)) = JS_RELICS.iter().find(|(key, _)| js["key"] == *key) {
        return Card::Relic(relic);
    }
    match js["key"].as_str() {
        Some("move") if top => Card::MoveThree,
        Some("construct") if top => Card::ConstructThree,
        Some("colonize") => Card::Colonize,
        Some("construct") if !upgraded => Card::Construct,
        Some("construct") => Card::ConstructTwo,
        Some("move") if !upgraded => Card::Move,
        Some("move") => Card::MoveTwo,
        Some("probe") => Card::ProbeExcavate,
        Some("capacityModule") => Card::CapacityModule,
        Some(key) => design(key).map_or(Card::Other, Card::Design),
        None => Card::Other,
    }
}

/// The market design a JavaScript key names: `ionThrusters` is Ion Thrusters.
fn design(key: &str) -> Option<DesignKind> {
    DesignKind::ALL
        .iter()
        .copied()
        .find(|&d| camel(&format!("{d:?}")) == key)
}

fn camel(name: &str) -> String {
    name[..1].to_lowercase() + &name[1..]
}

/// The resource a JavaScript key names (`biomass` is Life).
fn resource(key: &Value) -> Option<Resource> {
    JS_RESOURCES
        .iter()
        .find(|(k, _)| key == *k)
        .map(|(_, r)| *r)
}

/// An amount of each resource, from a JavaScript object keyed by resource.
fn amounts(of: &Value) -> Resources {
    let mut amounts = Resources::FREE;
    for (key, resource) in JS_RESOURCES {
        *amounts.get_mut(resource) = of[key].as_u64().unwrap_or(0) as u32;
    }
    amounts
}

/// The JavaScript market row a deck belongs to (`MARKET_TIERS`).
const JS_ROWS: [(&str, Row); 3] = [
    ("expensive", Row::Expensive),
    ("medium", Row::Moderate),
    ("cheap", Row::Cheap),
];

/// The market from what a JavaScript table or observation shows: the face-up cards,
/// by row, the decks if `decks` lists them, and the Capacity Modules left.
fn js_market(rules: &Ruleset, face_up: &Value, decks: &Value, modules: &Value) -> Market {
    let mut market = Market {
        modules: modules.as_u64().unwrap() as u32,
        ..Market::default()
    };
    for held in held(face_up) {
        let Card::Design(design) = held.card else {
            panic!("a market card that is not a design: {}", held.id);
        };
        let row = rules.design(design).row;
        market.rows.entry(row).or_default().push(held);
    }
    for (key, row) in JS_ROWS {
        market.decks.insert(row, held(&decks[key]));
    }
    market
}

/// The relic row and its deck (`relicRow`, `relicDeck`): the deck as listed, or as
/// many cards of unknown kind as `count` says.
fn js_relics(row: &Value, deck: &Value, count: &Value) -> Relics {
    let unknown = HeldCard {
        id: String::new(),
        card: Card::Other,
    };
    Relics {
        row: held(row),
        deck: match deck.as_array() {
            Some(_) => held(deck),
            None => vec![unknown; count.as_u64().unwrap_or(0) as usize],
        },
    }
}

/// The trade offers of a JavaScript table (`tradeOffers`).
fn js_offers(offers: &Value) -> Vec<TradeOffer> {
    let answer = |a: &Value| match a.as_str() {
        Some("author") => Answer::Author,
        Some("passed") => Answer::Passed,
        Some("pending") => Answer::Pending,
        Some("accepted") => Answer::Accepted,
        Some("rejected") => Answer::Rejected,
        other => panic!("unknown answer {other:?}"),
    };
    offers
        .as_array()
        .into_iter()
        .flatten()
        .map(|o| TradeOffer {
            id: o["id"].as_u64().unwrap() as u32,
            from: seat_of(&o["from"]).unwrap(),
            round: o["round"].as_u64().unwrap() as u32,
            status: match o["status"].as_str() {
                Some("open") => Status::Open,
                Some("accepted") => Status::Accepted,
                Some("rejected") => Status::Rejected,
                Some("withdrawn") => Status::Withdrawn,
                Some("expired") => Status::Expired,
                other => panic!("unknown offer status {other:?}"),
            },
            terms: Terms {
                give: resource(&o["giveType"]).unwrap(),
                give_amount: o["giveAmount"].as_u64().unwrap() as u32,
                get: resource(&o["getType"]).unwrap(),
                get_amount: o["getAmount"].as_u64().unwrap() as u32,
            },
            answers: o["responses"]
                .as_array()
                .unwrap()
                .iter()
                .map(answer)
                .collect(),
            accepted_by: seat_of(&o["acceptedBy"]),
        })
        .collect()
}

fn held(cards: &Value) -> Vec<HeldCard> {
    cards
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| HeldCard {
            id: c["id"].as_str().unwrap().into(),
            card: card(c),
        })
        .collect()
}

fn seat_of(value: &Value) -> Option<usize> {
    value.as_u64().map(|s| s as usize)
}

const JS_RESOURCES: [(&str, Resource); 4] = [
    ("matter", Resource::Matter),
    ("energy", Resource::Energy),
    ("biomass", Resource::Life),
    ("data", Resource::Data),
];

/// What a live JavaScript state says of the turn, in the shape a [`Recording`]
/// keeps: `operationsTurn`, `firstPlayer`, who has passed, and the Hourglass of Two
/// Suns state the observation does not show (`chainedActions`, `hourglassRound`).
fn turn_record(state: &Value) -> Value {
    let players = state["players"].as_array().unwrap();
    json!({
        "operationsTurn": state["operationsTurn"],
        "firstPlayer": state["firstPlayer"],
        "passed": players.iter().map(|p| p["passed"].clone()).collect::<Vec<_>>(),
        "pendingTerraform": state["pendingTerraform"],
        "chainedActions": state["chainedActions"],
        "hourglassRound": players.iter().map(|p| p["hourglassRound"].clone()).collect::<Vec<_>>(),
    })
}

fn phase(js: &Value) -> Phase {
    match js.as_str() {
        Some("production") => Phase::Production,
        Some("operations") => Phase::Operations,
        Some("buy") => Phase::Buy,
        Some("cleanup") => Phase::Cleanup,
        other => panic!("unknown phase {other:?}"),
    }
}

/// This crate's table from a JavaScript state: a live state, or a recorded replay
/// view with `portalLinks` added from the recording. `turn` is what the JavaScript
/// engine says of the turn ([`turn_record`], or what a recorded observation showed,
/// [`shown`]): a recorded observation also shows the market's face-up cards and
/// every discard pile. Decks are cards of unknown kind, so many as the view counts,
/// and the market's decks are empty, unless `cards` is a whole table that lists
/// them (a live state, or [`table_state`]).
fn to_game(view: &Value, turn: &Value, cards: Option<&Value>) -> Game {
    let rules = Ruleset::standard();
    let mut game = Game::new(rules.clone(), 4);
    if let Some(state) = cards {
        game.convert_on_buy_pass = state["convertOnBuyPass"].as_bool().unwrap_or(false);
    }
    for (seat, js) in view["players"].as_array().unwrap().iter().enumerate() {
        let unknown = HeldCard {
            id: String::new(),
            card: Card::Other,
        };
        let listed = cards.map(|table| &table["players"][seat]);
        // The public piles: from the whole table, or what the observation showed.
        let piles = listed.unwrap_or(&turn["piles"][seat]);
        let ids = |key: &str| -> Vec<String> {
            listed
                .and_then(|table| table[key].as_array())
                .into_iter()
                .flatten()
                .map(|id| id.as_str().unwrap().to_string())
                .collect()
        };
        game.players[seat] = Player {
            resources: amounts(&js["resources"]),
            limits: amounts(&js["resourceLimits"]),
            hand: held(&js["hand"]),
            in_play: held(&js["inPlay"]),
            discard: match piles["discard"].as_array() {
                Some(_) => held(&piles["discard"]),
                None => vec![unknown.clone(); discarded(js)],
            },
            storage: piles["storage"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|stored| Stored {
                    card: HeldCard {
                        id: stored["id"].as_str().unwrap().into(),
                        card: card(stored),
                    },
                    points: amounts(&stored["allocation"]),
                })
                .collect(),
            exchange: piles["bankExchangeResources"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(resource)
                .collect(),
            trade_used: listed.is_some_and(|table| table["tradeUsed"] == json!(true)),
            buy_start: BuyStart {
                hand: ids("buyStartHandIds"),
                in_play: ids("buyStartInPlayIds"),
                discard: ids("buyStartDiscardIds"),
                // This crate forgets a card it noted once the card is trashed.
                military: js["military"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|card| {
                        let id = card["id"].as_str().unwrap_or_default();
                        ids("buyStartMilitaryIds").iter().any(|noted| noted == id)
                    })
                    .map(|card| tactic(card["key"].as_str().unwrap()))
                    .collect(),
            },
            trash: vec![],
            deck: match listed {
                Some(table) => held(&table["deck"]),
                None => vec![unknown; js["deckCount"].as_u64().unwrap() as usize],
            },
            passed: turn["passed"][seat] == json!(true),
            hourglass_round: turn["hourglassRound"][seat].as_u64().map(|r| r as u32),
            military: js["military"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|card| tactic(card["key"].as_str().unwrap()))
                .collect(),
            battle_discard: js["battleDiscard"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|key| tactic(key.as_str().unwrap()))
                .collect(),
            trashed_tactics: js["trashedBattleCards"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|id| battle_card(id.as_str().unwrap()).expect("a basic tactic"))
                .collect(),
            // The JavaScript engine notes the round each was trashed in.
            leaving_tactics: js["leavingBattleCards"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|card| card["round"] == view["round"])
                .map(|card| tactic(card["key"].as_str().unwrap()))
                .collect(),
            combat_victories: js["combatVictories"].as_u64().unwrap_or(0) as u32,
            card_prestige: js["cardPrestige"].as_u64().unwrap_or(0) as u32,
            relics_excavated: js["relicsExcavated"].as_u64().unwrap_or(0) as u32,
        };
    }
    let seats = |js: &Value| -> Vec<usize> {
        js.as_array()
            .into_iter()
            .flatten()
            .filter_map(seat_of)
            .collect()
    };
    for js in view["clusters"].as_array().unwrap() {
        // Each seat's home world is the cluster of its number.
        let home = game.clusters.len() < game.players.len();
        game.clusters.push(Cluster {
            center: js["center"].as_str().unwrap().parse().unwrap(),
            moon: js["kind"] == "moon",
            home,
            joined: js["joined"].as_u64().map(|c| c as usize),
            surveyed_by: seats(&js["revealedBy"]),
            located_by: seats(&js["scannedBy"]),
        });
    }
    for (coord, js) in view["planets"].as_object().unwrap() {
        game.sites.insert(
            coord.parse().unwrap(),
            Site {
                cluster: js["cluster"].as_u64().unwrap() as usize,
                resource: resource(&js["type"]),
                owner: seat_of(&js["owner"]),
                colony: js["hasColony"] == json!(true),
                building: match js["upgrade"].as_str() {
                    Some("harvester") => Some(Building::Harvester),
                    Some("starbase") => Some(Building::Shipyard),
                    _ => None,
                },
                conquest: js["conquest"].as_bool(),
                original_founder: seat_of(&js["originalFounder"]),
                relic: js["special"] == "relic" && js["relicClaimed"] != json!(true),
                improved: js["improved"] == json!(true),
                trade: resource(&js["tradeResource"]),
            },
        );
    }
    for (coord, groups) in view["fleets"].as_object().unwrap() {
        let hex: Hex = coord.parse().unwrap();
        for (seat, js) in groups.as_object().unwrap() {
            let count = |k: &str| js[k].as_u64().unwrap_or(0) as u32;
            let units = Units {
                settler: count("settler"),
                explorer: count("explorer"),
                fleet: count("fleet"),
            };
            if units.total() > 0 {
                game.units.insert((hex, seat.parse().unwrap()), units);
            }
        }
    }
    for (entrance, exit) in view["portalLinks"].as_object().into_iter().flatten() {
        game.portals.insert(
            entrance.parse().unwrap(),
            exit.as_str().unwrap().parse().unwrap(),
        );
    }
    // A live state names its active player; a replay view, the seat to act, which
    // during a battle is the combatant. The Operations turn names its player.
    let operations = &turn["operationsTurn"];
    let active = seat_of(&view["activePlayer"])
        .or(seat_of(&operations["playerId"]))
        .unwrap();
    let chain = &turn["chainedActions"];
    game.round = Round {
        number: view["round"].as_u64().unwrap() as u32,
        phase: phase(&view["phase"]),
        first_player: seat_of(&turn["firstPlayer"]).unwrap(),
        active,
        actions_taken: if seat_of(&operations["playerId"]) == Some(active) {
            operations["used"].as_u64().unwrap() as u32
        } else {
            0
        },
        limit: operations["limit"].as_u64().map(|l| l as u32),
        // `remaining` also counts the turn being played.
        bonus_turns: seat_of(&chain["playerId"]).map(|owner| {
            let remaining = chain["remaining"].as_u64().unwrap() as u32;
            (owner, remaining.saturating_sub(1))
        }),
    };
    game.battle = js_battle(&view["pendingCombat"]);
    game.offers = js_offers(&view["tradeOffers"]);
    game.target = rules.saved_target(view["victoryTarget"].as_u64().map(|t| t as u32));
    game.winner = seat_of(&view["winner"]);
    let build = &view["pendingConstruct"];
    game.pending_build = seat_of(&build["playerId"])
        .map(|seat| (seat, build["cardId"].as_str().unwrap().to_string()));
    // A replay view leaves the second hex out.
    let terraform = &turn["pendingTerraform"];
    game.pending_hex = seat_of(&terraform["playerId"])
        .map(|seat| (seat, terraform["cardId"].as_str().unwrap().to_string()));
    // Only a live table shows a Reservoir draft; a recording's is this crate's own.
    let draft = &view["pendingRelic"];
    game.draft = seat_of(&draft["playerId"]).map(|seat| Draft {
        seat,
        card: draft["card"].as_str().unwrap().into(),
        limits: amounts(&draft["limits"]),
    });
    let relic_deck = cards.map_or(&Value::Null, |table| &table["relicDeck"]);
    game.relics = js_relics(&view["relicRow"], relic_deck, &view["relicDeckCount"]);
    if let Some(table) = cards {
        game.market = js_market(
            &rules,
            &table["market"],
            &table["marketDecks"],
            &table["capacitySupply"],
        );
    } else if turn["market"].is_array() {
        game.market = js_market(
            &rules,
            &turn["market"],
            &Value::Null,
            &turn["capacitySupply"],
        );
    }
    game
}

/// The tactic a JavaScript key names: `concentratedFire` is Concentrated Fire.
fn tactic(key: &str) -> TacticKind {
    *TacticKind::ALL
        .iter()
        .find(|&&t| js_key(t) == key)
        .unwrap_or_else(|| panic!("unknown tactic {key}"))
}

/// The tactic a battle card's id names: `battle-defensiveScreen-1` is a basic one, and
/// `torpedoSpread-12` a military card.
fn battle_card(id: &str) -> Option<TacticKind> {
    let key = id.strip_prefix("battle-").unwrap_or(id).split('-').next()?;
    TacticKind::ALL.iter().copied().find(|&t| js_key(t) == key)
}

fn js_key(tactic: TacticKind) -> String {
    let name = format!("{tactic:?}");
    name[..1].to_lowercase() + &name[1..]
}

/// A battle in progress (`pendingCombat`). What completes the action that started
/// it, and how it ended once it has, are this crate's own ([`Carried`]).
fn js_battle(js: &Value) -> Option<Battle> {
    if js.is_null() {
        return None;
    }
    let count = |v: &Value| v.as_u64().unwrap() as u32;
    let side = |role: &str| {
        let pieces = js[format!("{role}Pieces")]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| Piece {
                kind: match p["type"].as_str().unwrap() {
                    "fleet" => PieceKind::Fleet,
                    "settler" => PieceKind::Settler,
                    "explorer" => PieceKind::Explorer,
                    "starbase" => PieceKind::Shipyard,
                    other => panic!("unknown piece {other}"),
                },
                hull: count(&p["hull"]),
                damage: count(&p["damage"]),
            })
            .collect();
        let copies_of = |hand: &Value| -> BTreeMap<TacticKind, u32> {
            let cards = hand[role].as_object().unwrap().iter();
            cards
                .map(|(key, copies)| (tactic(key), count(copies)))
                .collect()
        };
        // Net of what each side took from the other: below zero for what it lost.
        let taken = js["taken"][role].as_object().unwrap().iter();
        let taken = taken.filter(|(_, net)| net.as_i64().unwrap() > 0);
        let tactics_of = |keys: &Value| -> Vec<TacticKind> {
            let keys = keys.as_array().unwrap();
            keys.iter()
                .map(|key| tactic(key.as_str().unwrap()))
                .collect()
        };
        let used = &js["used"][role];
        // `played` starts at the first volley; before it, the tactics used so far.
        let played = js["played"][role]
            .as_array()
            .map_or(used, |_| &js["played"][role]);
        let done = |key: &str| js[key][role] == json!(true);
        Side {
            seat: seat_of(&js[format!("{role}Id")]).unwrap(),
            pieces,
            tactics: copies_of(&js["hands"]),
            drawn: copies_of(&js["drawn"]),
            unseen: 0,
            taken: taken.map(|(key, _)| tactic(key)).collect(),
            seen: done("seen"),
            played: tactics_of(played),
            used: tactics_of(used),
            committed: js["commitments"][role]
                .as_str()
                .map(|key| Commitment::Tactic(tactic(key))),
            relics_done: done("relicDone"),
            escape_done: done("escapeDone"),
            escaped: js["escapedUnits"][role].as_u64().unwrap_or(0) as u32,
            silent: done("silent"),
            aftermath_done: done("aftermathDone"),
        }
    };
    let hex = |key: &str| js[key].as_str().unwrap().parse().unwrap();
    Some(Battle {
        hex: hex("coord"),
        origin: hex("origin"),
        stage: match js["stage"].as_str() {
            Some("opening") => Stage::Opening,
            Some("escape") => Stage::Escapes,
            Some("tactic") => Stage::Volleys,
            Some("aftermath") => Stage::Aftermath,
            other => panic!("an unknown battle stage {other:?}"),
        },
        taking: match js["taking"].as_str() {
            Some("attacker") => Some(Role::Attacker),
            Some("defender") => Some(Role::Defender),
            _ => None,
        },
        volleys: count(&js["volley"]),
        attacker: side("attacker"),
        defender: side("defender"),
        decisive: seat_of(&js["prestigeWinner"]),
        then: None,
        outcome: None,
    })
}

/// A JavaScript command as this crate's choice, for `seat` on this crate's table
/// `game`: in a battle, staying, an escape or a tactic; otherwise a deal on
/// resources and cards, or a card played on its own terms. A market purchase names
/// its card by its place in the market, read from `game`'s. In a battle, also a
/// battle relic, or carrying on past its window (`combat_continue`).
fn js_choice(action: &Value, game: &Game, seat: usize) -> Option<Choice> {
    let card = || action["card"].as_str().map(String::from);
    let paid = |key: &str| resource(&action[key]);
    let amount = |key: &str| action[key].as_u64().map(|n| n as u32);
    let hex = |key: &str| action[key].as_str()?.parse::<Hex>().ok();
    let units = || {
        let count = |unit: &str| action["units"][unit].as_u64().unwrap_or(0) as u32;
        Units {
            settler: count("settler"),
            explorer: count("explorer"),
            fleet: count("fleet"),
        }
    };
    match kind(action) {
        "combat_stay" => Some(Choice::Stay),
        "combat_escape" => Some(Choice::Escape {
            to: action["destination"].as_str()?.parse().ok()?,
            explorers: action["amount"].as_u64()? as u32,
        }),
        "combat_tactic" => Some(Choice::Commit(tactic(action["tactic"].as_str()?))),
        "combat_take" => Some(Choice::Take(tactic(action["tactic"].as_str()?))),
        "combat_continue" => Some(Choice::CarryOn),
        "combat_relic" => {
            let card = card()?;
            let taken = || Some(tactic(action["tactic"].as_str()?));
            match action["ability"].as_str()? {
                "crown" => Some(Choice::Crown { card }),
                "eclipse" => Some(Choice::Eclipse { card }),
                "horizon" => Some(Choice::Reinforce {
                    card,
                    from: hex("source")?,
                    units: units(),
                }),
                "warsong" => Some(Choice::WarSong {
                    card,
                    tactic: taken()?,
                }),
                "silent" => Some(Choice::Silence { card }),
                "phoenix" => Some(Choice::Phoenix {
                    card,
                    to: hex("destination")?,
                    units: units(),
                }),
                _ => None,
            }
        }
        "resource" => Some(Choice::Convert { card: card()? }),
        "bank_trade" => Some(Choice::Bank {
            give: paid("giveType")?,
            get: paid("getType")?,
        }),
        "discard_resources" => Some(Choice::Discard {
            resource: paid("resource")?,
            amount: amount("amount")?,
        }),
        "buy" if action["source"] == "capacity" => Some(Choice::BuyModule),
        "buy" if action["source"] == "starter" => match action["key"].as_str()? {
            "move" => Some(Choice::BuyStarter(Card::Move)),
            "construct" => Some(Choice::BuyStarter(Card::Construct)),
            _ => None,
        },
        "buy" if action["source"] == "market" => {
            let index = action["index"].as_u64()? as usize;
            let card = game.market.face_up().get(index)?.id.clone();
            Some(Choice::Buy { card })
        }
        "upgrade" => Some(Choice::Upgrade {
            card: card()?,
            pay: paid("resource")?,
        }),
        "decommission" => {
            let (card, pay) = (card()?, paid("resource")?);
            Some(match battle_card(&card) {
                Some(tactic) => Choice::TrashTactic { tactic, pay },
                None => Choice::Trash { card, pay },
            })
        }
        "special" => {
            let id = card()?;
            let held = game.players[seat].hand.iter().find(|h| h.id == id)?;
            match (held.card, game.design_gives(held.card)) {
                (Card::CapacityModule, _) if action["allocation"].is_object() => {
                    Some(Choice::Expand {
                        card: id,
                        points: amounts(&action["allocation"]),
                    })
                }
                (_, Gives::Exchange) => Some(Choice::Exchange {
                    card: id,
                    resource: paid("resource")?,
                }),
                (_, Gives::Effect { .. }) => Some(Choice::Play { card: id }),
                _ => None,
            }
        }
        "second_build" => Some(Choice::SecondBuild {
            order: building_order(action["kind"].as_str()?)?,
            hex: hex("coord")?,
        }),
        "second_terraform" => Some(Choice::SecondHex {
            hex: hex("coord")?,
            resource: paid("resource")?,
        }),
        "relic" => {
            let card = card()?;
            match action["ability"].as_str()? {
                "echoes" => Some(Choice::Echoes {
                    card,
                    returned: action["cards"]
                        .as_array()?
                        .iter()
                        .map(|id| id.as_str().unwrap().to_string())
                        .collect(),
                }),
                "compass" => Some(Choice::Compass {
                    card,
                    from: hex("source")?,
                    to: hex("destination")?,
                    units: units(),
                }),
                "horizon" => Some(Choice::Horizon {
                    card,
                    from: hex("source")?,
                    to: hex("destination")?,
                    units: units(),
                }),
                "gravity" => Some(Choice::Gravity {
                    card,
                    owner: seat_of(&action["owner"])?,
                    from: hex("source")?,
                    to: hex("destination")?,
                    units: units(),
                }),
                "keepers" => Some(Choice::Keepers {
                    card,
                    purchase: action["purchase"].as_str()?.into(),
                    discount: amounts(&action["discount"]),
                }),
                "oracle" => Some(Choice::Oracle {
                    card,
                    purchase: action["purchase"].as_str()?.into(),
                }),
                "reservoir" => Some(Choice::Reservoir { card }),
                _ => None,
            }
        }
        "relic_shift" => Some(Choice::Shift {
            give: paid("giveType")?,
            get: paid("getType")?,
            amount: amount("amount")?,
        }),
        "relic_confirm" => Some(Choice::Confirm),
        "relic_cancel" => Some(Choice::Cancel),
        "trade_offer" => Some(Choice::Offer(Terms {
            give: paid("giveType")?,
            give_amount: amount("giveAmount")?,
            get: paid("getType")?,
            get_amount: amount("getAmount")?,
        })),
        "trade_accept" => Some(Choice::Accept(amount("offer")?)),
        "trade_reject" => Some(Choice::Reject(amount("offer")?)),
        "trade_cancel" => Some(Choice::Withdraw(amount("offer")?)),
        _ => None,
    }
}

/// The decision a choice belongs to.
fn decision(choice: &Choice) -> DecisionKind {
    match choice {
        Choice::Stay => DecisionKind::Stay,
        Choice::Escape { .. } => DecisionKind::Escape,
        Choice::Commit(_) => DecisionKind::Commit,
        Choice::CarryOn => DecisionKind::CarryOn,
        Choice::Crown { .. } => DecisionKind::CrownOfTheUsurper,
        Choice::Eclipse { .. } => DecisionKind::EclipseRegalia,
        Choice::Take(_) => DecisionKind::TakeTactic,
        Choice::Reinforce { .. } => DecisionKind::HorizonSailInDefense,
        Choice::WarSong { .. } => DecisionKind::WarSongOfTheHollowStars,
        Choice::Silence { .. } => DecisionKind::TheSilentHour,
        Choice::Phoenix { .. } => DecisionKind::PhoenixCrucible,
        Choice::Convert { .. } => DecisionKind::Convert,
        Choice::Bank { .. } => DecisionKind::BankExchange,
        Choice::Discard { .. } => DecisionKind::DiscardResources,
        Choice::Buy { .. } => DecisionKind::BuyCard,
        Choice::BuyModule => DecisionKind::BuyModule,
        Choice::BuyStarter(_) => DecisionKind::BuyStarter,
        Choice::Upgrade { .. } => DecisionKind::Upgrade,
        Choice::Trash { .. } | Choice::TrashTactic { .. } => DecisionKind::Trash,
        Choice::Exchange { .. } => DecisionKind::PlayExchange,
        Choice::Expand { .. } => DecisionKind::PlayModule,
        Choice::Offer(_) => DecisionKind::Offer,
        Choice::Accept(_) => DecisionKind::Accept,
        Choice::Reject(_) => DecisionKind::Reject,
        Choice::Withdraw(_) => DecisionKind::Withdraw,
        Choice::Play { .. } => DecisionKind::PlayCard,
        Choice::SecondBuild { .. } => DecisionKind::SecondBuild,
        Choice::SecondHex { .. } => DecisionKind::SecondHex,
        Choice::Echoes { .. } => DecisionKind::EchoesOfTheFirstDawn,
        Choice::Compass { .. } => DecisionKind::StarfarersCompass,
        Choice::Horizon { .. } => DecisionKind::HorizonSail,
        Choice::Gravity { .. } => DecisionKind::GravityScepter,
        Choice::Keepers { .. } => DecisionKind::KeepersArchive,
        Choice::Oracle { .. } => DecisionKind::OracleOfTheUnmade,
        Choice::Reservoir { .. } | Choice::Shift { .. } | Choice::Confirm | Choice::Cancel => {
            DecisionKind::PrismaticReservoir
        }
    }
}

/// The Construct order a JavaScript build kind names.
fn building_order(kind: &str) -> Option<OrderKind> {
    match kind {
        "harvester" => Some(OrderKind::BuildHarvester),
        "starbase" => Some(OrderKind::BuildShipyard),
        "settler" => Some(OrderKind::CommissionSettler),
        "explorer" => Some(OrderKind::CommissionExplorer),
        "fleet" => Some(OrderKind::CommissionFleet),
        _ => None,
    }
}

/// The market as both engines can show it: each row's face-up cards, and the
/// Capacity Modules left.
fn market_view(market: &Market) -> Value {
    let rows: Map<String, Value> = Row::ALL
        .iter()
        .map(|row| {
            let ids: Vec<&str> = market
                .rows
                .get(row)
                .into_iter()
                .flatten()
                .map(|h| h.id.as_str())
                .collect();
            (format!("{row:?}"), json!(ids))
        })
        .collect();
    json!({"rows": rows, "modules": market.modules})
}

/// The trade offers as both engines show them.
fn offers_view(offers: &[TradeOffer]) -> Value {
    offers
        .iter()
        .map(|o| {
            let answers: Vec<String> = o.answers.iter().map(|a| format!("{a:?}")).collect();
            json!({"id": o.id, "from": o.from, "round": o.round, "status": format!("{:?}", o.status), "terms": format!("{:?}", o.terms), "answers": answers, "acceptedBy": o.accepted_by})
        })
        .collect()
}

/// Where a JavaScript battle stands, if one is being fought: `opening`, `escape`,
/// `tactic` or `aftermath`.
fn js_stage(state: &Value) -> Option<&str> {
    state["pendingCombat"]["stage"].as_str()
}

/// A battle as both engines can show it. With `full`, also where it stands: the
/// stage, who has committed what before the battle is decided, who has closed each
/// window, who has stayed or
/// escaped, the tactics War-Song may recover, and who The Silent Hour protects.
fn battle_view(game: &Game, full: bool) -> Value {
    let Some(battle) = &game.battle else {
        return Value::Null;
    };
    let side = |side: &Side| {
        let mut pieces: Vec<String> = side
            .pieces
            .iter()
            .map(|p| format!("{:?} {}/{}", p.kind, p.damage, p.hull))
            .collect();
        pieces.sort();
        let copies = |tactics: &BTreeMap<TacticKind, u32>| -> Value {
            let held = tactics.iter().filter(|&(_, &copies)| copies > 0);
            held.map(|(t, &copies)| (format!("{t:?}"), json!(copies)))
                .collect()
        };
        let tactics = copies(&side.tactics);
        let played: Vec<String> = side.played.iter().map(|t| format!("{t:?}")).collect();
        let mut view = json!({"seat": side.seat, "pieces": pieces, "tactics": tactics, "played": played, "escaped": side.escaped});
        if full {
            let used: Vec<String> = side.used.iter().map(|t| format!("{t:?}")).collect();
            // Once the battle is decided, app.js keeps the last volley's
            // commitments, which this crate revealed: neither has any use left.
            if battle.stage != Stage::Aftermath {
                view["committed"] = json!(format!("{:?}", side.committed));
            }
            view["relicsDone"] = json!(side.relics_done);
            view["escapeDone"] = json!(side.escape_done);
            view["aftermathDone"] = json!(side.aftermath_done);
            view["used"] = json!(used);
            view["silent"] = json!(side.silent);
            view["drawn"] = copies(&side.drawn);
            view["taken"] = json!(format!("{:?}", side.taken));
            view["seen"] = json!(side.seen);
        }
        view
    };
    let mut view = json!({
        "hex": battle.hex.to_string(),
        "origin": battle.origin.to_string(),
        "volleys": battle.volleys,
        "attacker": side(&battle.attacker),
        "defender": side(&battle.defender),
    });
    if full {
        view["stage"] = json!(format!("{:?}", battle.stage));
        view["taking"] = json!(format!("{:?}", battle.taking));
    }
    view
}

/// How a report says a battle ended, by its kind alone: where a retreat went is
/// compared on the table.
fn ending(outcome: Outcome) -> &'static str {
    match outcome {
        Outcome::AttackersGone => "no attackers left",
        Outcome::AttackerWon => "attacker won",
        Outcome::Retreated(_) => "retreated",
        Outcome::Destroyed => "destroyed",
    }
}

/// The last battle's report in app.js: a battle in its after-battle window, or
/// `lastCombat`. Its outcome is a sentence; the kind of ending is read from it.
fn js_report(state: &Value) -> Value {
    let battle = &state["pendingCombat"];
    let report = if battle["resolved"] == json!(true) {
        battle
    } else {
        &state["lastCombat"]
    };
    let outcome = report["outcome"].as_str().unwrap_or_default();
    let kind = if outcome.contains("no attacking ships left") {
        "no attackers left"
    } else if outcome.contains("could not retreat") {
        "destroyed"
    } else if outcome.contains(" retreated to ") {
        "retreated"
    } else if outcome.ends_with(" won the battle.") {
        "attacker won"
    } else {
        panic!("an unknown battle outcome: {outcome:?}")
    };
    let id = |side: &str| report[format!("{side}Id")].clone();
    json!({"hex": report["coord"], "attacker": id("attacker"), "defender": id("defender"), "outcome": kind, "decisive": report["prestigeWinner"]})
}

fn report_view(report: &Report) -> Value {
    json!({
        "hex": report.hex.to_string(),
        "attacker": report.attacker,
        "defender": report.defender,
        "outcome": ending(report.outcome),
        "decisive": report.decisive,
    })
}

/// Requires this crate's table and battle after a decision to be app.js's (`after`,
/// a recorded or live state). Once app.js's battle is over, this crate's must be
/// over too.
fn same_table_and_battle(ours: &Game, theirs: &Game, after: &Value, what: &str) {
    let mut differ = vec![];
    differences(&project(ours), &project(theirs), "", &mut differ);
    let (ours_view, theirs_view) = match js_stage(after) {
        Some(_) => (battle_view(ours, true), battle_view(theirs, true)),
        None => (battle_view(ours, false), Value::Null),
    };
    differences(&ours_view, &theirs_view, "/battle", &mut differ);
    assert!(
        differ.is_empty(),
        "{what} left different tables (this crate, then app.js):\n{}",
        differ.join("\n")
    );
}

/// Every faction's Prestige and place in the standings, and the winner, as this
/// crate counts them.
fn standings(game: &Game) -> Value {
    json!({
        "prestige": game.seats().map(|seat| game.prestige(seat)).collect::<Vec<_>>(),
        "rank": game.seats().map(|seat| game.rank(seat)).collect::<Vec<_>>(),
        "winner": game.winner,
    })
}

/// The same from a recorded JavaScript state: app.js's own totals
/// (`calculatePrestige`), the replay view's places (`rank`), and `winner`.
fn js_standings(state: &Value) -> Value {
    let players = state["players"].as_array().unwrap();
    let each = |key: &str| players.iter().map(|p| p[key].clone()).collect::<Vec<_>>();
    json!({"prestige": each("prestige"), "rank": each("rank"), "winner": state["winner"]})
}

/// The same from the JavaScript engine itself: its Prestige totals as an
/// observation shows them, and its winner. A live table shows no places, so they
/// are compared through the scores once the game ends.
fn live_standings(js: &GalacticReach, state: &Value) -> Value {
    let view = js.observe(0).unwrap();
    let players = view["players"].as_array().unwrap();
    let prestige: Vec<Value> = players.iter().map(|p| p["prestige"].clone()).collect();
    json!({"prestige": prestige, "rank": Value::Null, "winner": state["winner"]})
}

/// Requires every faction's Prestige and the winner to be app.js's (`js`), and each
/// place in the standings where app.js shows them.
fn same_standings(ours: &Game, js: &Value, what: &str) {
    let mut view = standings(ours);
    if js["rank"].is_null() {
        view["rank"] = Value::Null;
    }
    assert_eq!(
        view, *js,
        "{what}: Prestige, standings and winner (left: this crate, right: app.js)"
    );
}

/// How many cards a player has discarded: a replay view counts them, a live
/// state lists them.
fn discarded(js: &Value) -> usize {
    js["discardCount"]
        .as_u64()
        .map(|n| n as usize)
        .or(js["discard"].as_array().map(Vec::len))
        .unwrap()
}

/// The JavaScript command name for a ported order.
fn command(order: OrderKind) -> &'static str {
    match order {
        OrderKind::Colonize | OrderKind::Capture => "colonize",
        OrderKind::BuildHarvester => "harvester",
        OrderKind::BuildShipyard => "starbase",
        OrderKind::CommissionSettler => "settler",
        OrderKind::CommissionExplorer => "explorer",
        OrderKind::CommissionFleet => "fleet",
        OrderKind::Move => "move",
        OrderKind::Probe => "probe",
        OrderKind::Excavate => "excavate",
        OrderKind::Worldseed => "worldseed",
        OrderKind::UpgradeBuilding => "improve",
        OrderKind::Terraform => "terraform",
    }
}

/// An order as (card, hex, what). For a Move, the hex is where the group ends,
/// and `what` names the hex it leaves and its Settlers, Explorers and Fleets; for an
/// Excavate, the relic it takes; for a Terraform, the new hex's resource; for a Colony's
/// upgrade, the resource it trades.
type Listed = (String, String, String);

fn moving(from: &str, settler: u64, explorer: u64, fleet: u64) -> String {
    format!("move from {from}: {settler}/{explorer}/{fleet}")
}

/// A JavaScript command as (card, hex, what), if it is an order: `colonize`,
/// `build`, `move`, `probe`, `excavate`, `improve`, `terraform`, or Worldseed's `relic`.
fn js_order(action: &Value) -> Option<Listed> {
    let id = action["card"].as_str()?;
    let coord = || action["coord"].as_str();
    let (hex, what) = match kind(action) {
        "colonize" => (coord()?, "colonize".into()),
        "build" => (coord()?, action["kind"].as_str()?.into()),
        "move" => {
            let units = &action["units"];
            let count = |unit: &str| units[unit].as_u64().unwrap_or(0);
            let from = action["source"].as_str()?;
            let what = moving(from, count("settler"), count("explorer"), count("fleet"));
            (action["destination"].as_str()?, what)
        }
        "probe" => (coord()?, "probe".into()),
        "excavate" => (coord()?, format!("excavate {}", action["relic"].as_str()?)),
        // A Colony's upgrade names the resource it trades.
        "improve" => match resource(&action["resource"]) {
            Some(trade) => (coord()?, format!("improve {}", trade.name())),
            None => (coord()?, "improve".into()),
        },
        "terraform" => {
            let made = resource(&action["resource"])?;
            (coord()?, format!("terraform {}", made.name()))
        }
        "relic" if action["ability"] == "worldseed" => {
            (action["destination"].as_str()?, "worldseed".into())
        }
        _ => return None,
    };
    Some((id.into(), hex.into(), what))
}

fn rust_order(play: &Play) -> Listed {
    let what = match (play.group, &play.pick) {
        (Some(group), _) => {
            let u = group.units;
            let from = group.from.to_string();
            moving(&from, u.settler.into(), u.explorer.into(), u.fleet.into())
        }
        (None, Some(pick)) => format!("{} {pick}", command(play.order)),
        (None, None) => command(play.order).into(),
    };
    (play.card.clone(), play.hex.to_string(), what)
}

/// The part of a table the ported rules read or change.
fn project(game: &Game) -> Value {
    let players: Vec<Value> = game
        .players
        .iter()
        .enumerate()
        .map(|(seat, p)| {
            let ids = |cards: &[HeldCard]| cards.iter().map(|h| h.id.clone()).collect::<Vec<_>>();
            let amounts = |r: &Resources| json!([r.matter, r.energy, r.life, r.data]);
            // A card this crate gains has an id of its own, so the discard is
            // compared by what each card is.
            let mut discard: Vec<&str> = p.discard.iter().map(|h| h.card.name()).collect();
            discard.sort();
            let mut military: Vec<String> = p.military.iter().map(|t| format!("{t:?}")).collect();
            military.sort();
            let mut battle_discard: Vec<String> =
                p.battle_discard.iter().map(|t| format!("{t:?}")).collect();
            battle_discard.sort();
            let trashed = p.trashed_tactics.iter();
            let mut trashed: Vec<String> = trashed.map(|t| format!("{t:?}")).collect();
            trashed.sort();
            let leaving = p.leaving_tactics.iter();
            let mut leaving: Vec<String> = leaving.map(|t| format!("{t:?}")).collect();
            leaving.sort();
            let storage: Vec<Value> = p
                .storage
                .iter()
                .map(|s| json!([s.card.id, amounts(&s.points)]))
                .collect();
            let exchange: Vec<&str> = p.exchange.iter().map(|r| r.name()).collect();
            json!({
                "resources": amounts(&p.resources),
                "limits": amounts(&p.limits),
                "hand": ids(&p.hand),
                "inPlay": ids(&p.in_play),
                "discardCount": p.discard.len(),
                "discard": discard,
                "military": military,
                "battleDiscard": battle_discard,
                "trashedTactics": trashed,
                "leavingTactics": leaving,
                "storage": storage,
                "exchange": exchange,
                "colonyPrestige": game.colony_prestige(seat),
                "combatPrestige": game.combat_prestige(seat),
                "cardPrestige": p.card_prestige,
                "relicPrestige": game.relic_prestige(seat),
            })
        })
        .collect();
    let sites: Map<String, Value> = game
        .sites
        .iter()
        .map(|(hex, s)| {
            let building = match s.building {
                Some(Building::Harvester) => json!("harvester"),
                Some(Building::Shipyard) => json!("starbase"),
                None => Value::Null,
            };
            (
                hex.to_string(),
                json!({"owner": s.owner, "colony": s.colony, "building": building, "conquest": s.conquest, "founder": s.original_founder, "relic": s.relic, "improved": s.improved, "trade": s.trade.map(Resource::name)}),
            )
        })
        .collect();
    let units: Map<String, Value> = game
        .units
        .iter()
        .map(|((hex, seat), u)| {
            (
                format!("{hex}/{seat}"),
                json!([u.settler, u.explorer, u.fleet]),
            )
        })
        .collect();
    let surveyed: Vec<&[usize]> = game.clusters.iter().map(|c| &c.surveyed_by[..]).collect();
    let located: Vec<&[usize]> = game.clusters.iter().map(|c| &c.located_by[..]).collect();
    let joined: Vec<Option<usize>> = game.clusters.iter().map(|c| c.joined).collect();
    let relic_row: Vec<&str> = game.relics.row.iter().map(|h| h.id.as_str()).collect();
    let relics = json!({"row": relic_row, "deck": game.relics.deck.len()});
    json!({"players": players, "sites": sites, "units": units, "surveyed": surveyed, "located": located, "joined": joined, "relics": relics, "secondBuild": game.pending_build, "secondHex": game.pending_hex, "market": market_view(&game.market), "offers": offers_view(&game.offers)})
}

/// A turn command as (command, card): `pass`, `end_turn`, `finish_buy`,
/// `finish_construct`, `finish_terraform`, or a card played on its own with no choice, which names its
/// card: Hourglass of Two Suns (`relic`), Construct III's draw (`construct_draw`),
/// Folded Warehouse and Omniscient Chorus (`special`).
type Called = (String, String);

fn js_command(action: &Value, hand: &[HeldCard]) -> Option<Called> {
    let with_card = |command: CommandKind| {
        let id = action["card"].as_str()?;
        hand.iter().find(|h| h.id == id)?;
        Some((format!("{command:?}"), id.to_string()))
    };
    let held = || {
        let id = action["card"].as_str()?;
        hand.iter().find(|h| h.id == id).map(|h| h.card)
    };
    let command = match kind(action) {
        "pass" => CommandKind::Pass,
        "end_turn" => CommandKind::EndTurn,
        "finish_buy" => CommandKind::FinishBuy,
        "finish_construct" => CommandKind::FinishBuild,
        "finish_terraform" => CommandKind::FinishTerraform,
        "relic" if action["ability"] == "hourglass" => return with_card(CommandKind::Hourglass),
        "construct_draw" => return with_card(CommandKind::ConstructDraw),
        "special" => match held()? {
            Card::Relic(Relic::FoldedWarehouse) => return with_card(CommandKind::FoldedWarehouse),
            Card::Relic(Relic::OmniscientChorus) => {
                return with_card(CommandKind::OmniscientChorus);
            }
            _ => return None,
        },
        _ => return None,
    };
    Some((format!("{command:?}"), String::new()))
}

fn rust_command(action: &Action) -> Option<Called> {
    match action {
        Action::Command { command, card } => {
            Some((format!("{command:?}"), card.clone().unwrap_or_default()))
        }
        Action::Order(_) | Action::Choice(_) => None,
    }
}

/// Gives a turn command listed as `called` in this crate.
fn give(game: &mut Game, seat: usize, called: &Called) {
    let action = game
        .legal_commands(seat)
        .into_iter()
        .find(|a| rust_command(a).as_ref() == Some(called))
        .unwrap_or_else(|| panic!("this crate lists {called:?}"));
    game.act(seat, &action).unwrap();
}

/// Whether a turn is open: the JavaScript engine lists Pass on an Operations turn,
/// Finish Buy on a Buy turn, and finishing a Construct between its two builds or a
/// Matter Creation between its two hexes; none while a battle is fought or a Prismatic Reservoir drafted.
fn turn_open(legal: &[Value]) -> bool {
    let open = ["pass", "finish_buy", "finish_construct", "finish_terraform"];
    legal.iter().any(|a| open.contains(&kind(a)))
}

/// Whether a Prismatic Reservoir is being drafted: the JavaScript engine lists only
/// the draft's choices, cancelling among them.
fn draft_open(legal: &[Value]) -> bool {
    legal.iter().any(|a| kind(a) == "relic_cancel")
}

/// The cards the JavaScript engine drew in a decision: those in the acting seat's
/// hand after it (`theirs`) that were in none of its piles before (`ours`), its deck
/// apart, nor in the market. In the order drawn.
fn drawn(ours: &Game, theirs: &Game, seat: usize) -> Vec<HeldCard> {
    let before = &ours.players[seat];
    let known: BTreeSet<&str> = before
        .hand
        .iter()
        .chain(&before.in_play)
        .chain(&before.discard)
        .chain(ours.market.rows.values().flatten())
        .chain(ours.market.decks.values().flatten())
        .map(|h| h.id.as_str())
        .collect();
    theirs.players[seat]
        .hand
        .iter()
        .filter(|h| !known.contains(h.id.as_str()))
        .cloned()
        .collect()
}

/// Takes a decision in this crate as the JavaScript engine took it (`theirs` is its
/// table after). The cards it draws from the top of the deck are the ones the trace
/// shows were drawn: they are dealt there first. A draw that empties the deck
/// shuffles the discard into a new one, each engine with its own random stream:
/// then the hand, cards in play, discard and deck must be as large in both, and
/// this crate takes the JavaScript engine's hand and deck. A battle the decision
/// starts draws its tactics by those streams too ([`take_tactics`]). Returns how many
/// cards the deck dealt and whether it was reshuffled.
fn follow(
    ours: &mut Game,
    theirs: &Game,
    seat: usize,
    decide: impl FnOnce(&mut Game),
) -> (usize, bool) {
    let drawn = drawn(ours, theirs, seat);
    let deck = &mut ours.players[seat].deck;
    let top = deck.len();
    for (i, card) in drawn.iter().take(top).enumerate() {
        deck[top - 1 - i] = card.clone();
    }
    let reshuffles = ours.reshuffles;
    let fighting = ours.battle.is_some();
    decide(ours);
    if !fighting {
        take_tactics(ours, theirs);
    }
    let reshuffled = ours.reshuffles != reshuffles;
    if reshuffled {
        let sizes = |p: &Player| [p.hand.len(), p.in_play.len(), p.discard.len(), p.deck.len()];
        let (mine, js) = (&ours.players[seat], &theirs.players[seat]);
        assert_eq!(
            sizes(mine),
            sizes(js),
            "after a draw that reshuffled, seat {seat}'s hand, play, discard and deck sizes (left: this crate, right: app.js)"
        );
        let (hand, deck) = (js.hand.clone(), js.deck.clone());
        let mine = &mut ours.players[seat];
        mine.hand = hand;
        mine.deck = deck;
    }
    (drawn.len().min(top), reshuffled)
}

/// A battle just started: each side drew as many tactics in both engines, all of them
/// left in its battle deck, and this crate takes the ones the JavaScript engine drew.
fn take_tactics(ours: &mut Game, theirs: &Game) {
    let Some(js) = &theirs.battle else {
        return;
    };
    for role in Role::BOTH {
        let theirs = js.side(role);
        let mut pile = ours.battle_pile(theirs.seat);
        for (&tactic, &copies) in &theirs.drawn {
            for _ in 0..copies {
                let at = pile.iter().position(|&card| card == tactic);
                pile.swap_remove(at.expect("app.js drew a card left in the battle deck"));
            }
        }
        let mine = ours.battle_mut().side_mut(role);
        assert_eq!(
            mine.drawn.values().sum::<u32>(),
            theirs.drawn.values().sum::<u32>(),
            "the tactics drawn (left: this crate, right: app.js)"
        );
        mine.drawn = theirs.drawn.clone();
        mine.tactics = theirs.tactics.clone();
    }
}

/// Whose turn it is and where the round stands, as both engines can show it. Once
/// the game has ended nobody acts (`activeSeat` in `adapter.js`), whoever app.js
/// last handed the turn to, and so no turn counts its actions.
fn turn_of(game: &Game) -> Value {
    let phase = match game.round.phase {
        Phase::Production => "production",
        Phase::Operations => "operations",
        Phase::Buy => "buy",
        Phase::Cleanup => "cleanup",
    };
    let passed: Vec<bool> = game.players.iter().map(|p| p.passed).collect();
    json!({
        "round": game.round.number,
        "phase": phase,
        "first": game.round.first_player,
        "active": (!game.game_over()).then_some(game.round.active),
        "actions": (!game.game_over()).then_some(game.round.actions_taken),
        "limit": game.round.limit,
        "passed": passed,
    })
}

/// This crate's own state, carried from one decision to the next: the round, each
/// faction's pass, Hourglass of Two Suns round, trade offer this round and the
/// cards it held when its Buy turn began, what completes the order that started the
/// battle being fought and how that battle ended, the market and the relic row with their hidden decks, the
/// second build or hex left open, and a Prismatic Reservoir draft.
#[derive(Clone, Debug)]
struct Carried {
    round: Round,
    players: Vec<(bool, Option<u32>, bool, BuyStart)>,
    then: Option<Then>,
    outcome: Option<Outcome>,
    market: Market,
    relics: Relics,
    pending_build: Option<(usize, String)>,
    pending_hex: Option<(usize, String)>,
    draft: Option<Draft>,
}

impl Carried {
    fn of(game: &Game) -> Self {
        Self {
            round: game.round.clone(),
            players: game
                .players
                .iter()
                .map(|p| {
                    let start = p.buy_start.clone();
                    (p.passed, p.hourglass_round, p.trade_used, start)
                })
                .collect(),
            then: game.battle.as_ref().and_then(|b| b.then),
            outcome: game.battle.as_ref().and_then(|b| b.outcome),
            market: game.market.clone(),
            relics: game.relics.clone(),
            pending_build: game.pending_build.clone(),
            pending_hex: game.pending_hex.clone(),
            draft: game.draft.clone(),
        }
    }
    fn apply(&self, game: &mut Game) {
        game.round = self.round.clone();
        for (player, (passed, hourglass, traded, start)) in
            game.players.iter_mut().zip(&self.players)
        {
            player.passed = *passed;
            player.hourglass_round = *hourglass;
            player.trade_used = *traded;
            player.buy_start = start.clone();
        }
        if let Some(battle) = &mut game.battle {
            battle.then = self.then;
            battle.outcome = self.outcome;
        }
        game.market = self.market.clone();
        game.relics = self.relics.clone();
        game.pending_build = self.pending_build.clone();
        game.pending_hex = self.pending_hex.clone();
        game.draft = self.draft.clone();
    }
}

/// The cards each faction holds, plays, discards and keeps in its deck.
fn piles(game: &Game) -> Vec<[Vec<String>; 4]> {
    let ids = |cards: &[HeldCard]| cards.iter().map(|h| h.id.clone()).collect::<Vec<_>>();
    game.players
        .iter()
        .map(|p| [ids(&p.hand), ids(&p.in_play), ids(&p.discard), ids(&p.deck)])
        .collect()
}

/// After the last Buy: the same cards discarded and drawn in both engines. Each
/// engine shuffles a discard pile into a new deck with its own random stream, so
/// after a reshuffle only the cards drawn before it are compared in order.
fn compare_cleanup(before: &Game, ours: &Game, theirs: &Game, at: &str) {
    let hand_size = ours.n().hand_size as usize;
    for (seat, (ours, theirs)) in piles(ours).iter().zip(piles(theirs)).enumerate() {
        let sizes = |piles: &[Vec<String>; 4]| piles.clone().map(|p| p.len());
        assert_eq!(
            sizes(ours),
            sizes(&theirs),
            "{at}: seat {seat}'s hand, play, discard and deck sizes after cleanup (left: this crate, right: app.js)"
        );
        let every = |piles: &[Vec<String>; 4]| {
            let mut ids = piles.concat();
            ids.sort();
            ids
        };
        assert_eq!(every(ours), every(&theirs), "{at}: seat {seat}'s cards");
        let kept = before.players[seat].deck.len().min(hand_size);
        assert_eq!(
            ours[0][..kept],
            theirs[0][..kept],
            "{at}: seat {seat} drew from the top of its deck"
        );
    }
}

/// After the last Buy, once the next round's production is collected: every
/// faction's resources the same in both engines.
fn compare_production(before: &Game, ours: &Game, theirs: &Game, at: &str) {
    for (seat, (ours, theirs)) in ours.players.iter().zip(&theirs.players).enumerate() {
        assert_eq!(
            ours.resources, theirs.resources,
            "{at}: seat {seat}'s resources after production, from {:?} with limits {:?} (left: this crate, right: app.js)",
            before.players[seat].resources, before.players[seat].limits
        );
    }
}

/// How much more of every resource each faction holds in `after` than in `before`.
fn gained(before: &Game, after: &Game) -> u32 {
    let mut total = 0;
    for (was, now) in before.players.iter().zip(&after.players) {
        for resource in Resource::ALL {
            total += now
                .resources
                .get(resource)
                .saturating_sub(was.resources.get(resource));
        }
    }
    total
}

/// Each path where two projections differ, with both values.
fn differences(ours: &Value, theirs: &Value, path: &str, out: &mut Vec<String>) {
    match (ours, theirs) {
        (Value::Object(a), Value::Object(b)) => {
            for key in a.keys().chain(b.keys()).collect::<BTreeSet<_>>() {
                let (x, y) = (
                    a.get(key).unwrap_or(&Value::Null),
                    b.get(key).unwrap_or(&Value::Null),
                );
                differences(x, y, &format!("{path}/{key}"), out);
            }
        }
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => {
            for (i, (x, y)) in a.iter().zip(b).enumerate() {
                differences(x, y, &format!("{path}/{i}"), out);
            }
        }
        _ if ours != theirs => out.push(format!("{path}: {ours} vs {theirs}")),
        _ => {}
    }
}

/// What both engines agreed on in one game.
#[derive(Default, Debug)]
struct Agreement {
    /// Decisions with a turn open, where both engines agreed on whose turn it was
    /// and where the round stood.
    turns: usize,
    /// Of those, ones in a bonus turn from Hourglass of Two Suns.
    bonus_turns: usize,
    legal_sets: usize,
    orders: BTreeMap<String, usize>,
    commands: BTreeMap<String, usize>,
    /// Battles both engines fought to the same end, and how each ended.
    battles: BTreeMap<String, usize>,
    /// Decisions in battles where both engines agreed on the legal choices and on the
    /// table and battle that followed, by decision.
    battle_choices: BTreeMap<String, usize>,
    /// Decisive victories both engines scored.
    decisive_victories: usize,
    /// Decisions at which both engines showed the same market.
    markets: usize,
    /// Deals on resources and cards, and cards and relics played on their own terms,
    /// both engines agreed on, and the table after, by decision.
    deals: BTreeMap<String, usize>,
    /// Decisions of a Prismatic Reservoir draft both engines agreed on.
    drafts: usize,
    /// Cards dealt from a deck in a decision, taken from what the trace shows drawn.
    drawn: usize,
    /// Decisions whose draws reshuffled a discard into a new deck.
    reshuffles: usize,
    /// Turn commands after which both engines left the same table.
    tables_after_commands: usize,
    round_ends: usize,
    /// Decisions after which both engines agreed on every faction's Prestige, its
    /// place in the standings and the winner.
    standings: usize,
    /// Games both engines ended at the same decision, with the same winner and
    /// scores, and the winner.
    game_ends: usize,
    winner: Option<usize>,
    /// Resources the round ends' production gave, every faction's together.
    produced: u32,
    /// Of what production would have given, how much the limits took.
    lost_to_limits: u32,
}

fn compare(seed: u8, decisions: usize) -> Agreement {
    let recording = record(seed, decisions);
    let frames = recording.trace["frames"].as_array().unwrap();
    assert_eq!(frames.len(), recording.listed.len());
    let mut state = recording.trace["initial"].clone();
    let mut agreed = Agreement::default();
    let mut carried: Option<Carried> = None;
    for (i, (frame, legal)) in frames.iter().zip(&recording.listed).enumerate() {
        let seat = frame["seat"].as_u64().unwrap() as usize;
        let mut before = state.clone();
        before["portalLinks"] = recording.portals.clone();
        apply_changes(&mut state, frame["changes"].as_array().unwrap());
        let observed = &recording.turns[i];
        let round_end = recording.round_ends.get(&i);
        let mut game = to_game(&before, observed, round_end.map(|(was, _)| was));
        // What the JavaScript engine shows after this decision.
        let after = &recording.turns[i + 1];
        let at = format!(
            "seed {seed}, frame {i}, round {}, seat {seat}",
            before["round"]
        );

        // Whose turn it is, and where the round stands. The market and the relic row
        // start as dealt, their decks included.
        let theirs = turn_of(&game);
        let ours = carried.get_or_insert_with(|| {
            let mut carried = Carried::of(&game);
            let dealt = &recording.dealt;
            let decks = &dealt["marketDecks"];
            carried.market = js_market(
                &game.rules,
                &dealt["market"],
                decks,
                &dealt["capacitySupply"],
            );
            carried.relics = js_relics(&dealt["relicRow"], &dealt["relicDeck"], &Value::Null);
            carried
        });
        ours.apply(&mut game);
        let open_now = turn_open(legal);

        // The same market, at every decision.
        let shown_market = js_market(
            &game.rules,
            &observed["market"],
            &Value::Null,
            &observed["capacitySupply"],
        );
        assert_eq!(
            market_view(&game.market),
            market_view(&shown_market),
            "{at}: the market differs (left: this crate, right: app.js)"
        );
        agreed.markets += 1;
        if open_now {
            assert_eq!(
                turn_of(&game),
                theirs,
                "{at}: the turn differs (left: this crate, right: app.js)"
            );
            assert_eq!(game.active_seat(), Some(seat), "{at}: the seat to act");
            agreed.turns += 1;
            if game.round.limit.is_some() {
                agreed.bonus_turns += 1;
            }

            // The same orders and turn commands are legal.
            let hand = &game.players[seat].hand;
            let js: BTreeSet<Listed> = legal.iter().filter_map(js_order).collect();
            let rust: BTreeSet<Listed> = game.legal_orders(seat).iter().map(rust_order).collect();
            assert_eq!(
                rust, js,
                "{at}: legal orders differ (left: this crate, right: app.js)"
            );
            let js: BTreeSet<Called> = legal.iter().filter_map(|a| js_command(a, hand)).collect();
            let rust: BTreeSet<Called> = game
                .legal_commands(seat)
                .iter()
                .filter_map(rust_command)
                .collect();
            assert_eq!(
                rust, js,
                "{at}: legal turn commands differ (left: this crate, right: app.js)"
            );
            // The same deals on resources and cards, and cards played on their own
            // terms.
            let js: BTreeSet<Choice> = legal
                .iter()
                .filter_map(|a| js_choice(a, &game, seat))
                .collect();
            let rust: BTreeSet<Choice> = game.legal_choices(seat).into_iter().collect();
            assert_eq!(
                rust, js,
                "{at}: legal deals differ (left: this crate, right: app.js)"
            );
            agreed.legal_sets += 1;
        }

        let action = &frame["action"];
        let hand = game.players[seat].hand.clone();
        if !before["pendingCombat"].is_null() {
            // The same side decides, with the same choices, and its choice leaves the
            // same table and battle.
            let choice = js_choice(action, &game, seat).unwrap_or_else(|| {
                panic!("{at}: app.js took a battle decision this crate does not play: {action}")
            });
            assert_eq!(game.active_seat(), Some(seat), "{at}: the side to decide");
            let js: BTreeSet<Choice> = legal
                .iter()
                .filter_map(|a| js_choice(a, &game, seat))
                .collect();
            let rust: BTreeSet<Choice> = game.legal_choices(seat).into_iter().collect();
            assert_eq!(
                rust, js,
                "{at}: legal battle choices differ (left: this crate, right: app.js)"
            );
            let mut ours = game.clone();
            ours.choose(seat, &choice).unwrap();
            let theirs = to_game(&state, after, None);
            same_table_and_battle(&ours, &theirs, &state, &format!("{at}: {choice:?}"));
            same_standings(&ours, &js_standings(&state), &format!("{at}: {choice:?}"));
            agreed.standings += 1;
            if ours.battle.is_none() {
                // The battle is over: the same report.
                let report = ours.last_battle.expect("a battle over has a report");
                assert_eq!(
                    report_view(&report),
                    js_report(&state),
                    "{at}: the battle report (left: this crate, right: app.js)"
                );
                *agreed
                    .battles
                    .entry(ending(report.outcome).into())
                    .or_default() += 1;
                agreed.decisive_victories += usize::from(report.decisive.is_some());
            }
            carried = Some(Carried::of(&ours));
            *agreed
                .battle_choices
                .entry(format!("{:?}", decision(&choice)))
                .or_default() += 1;
            continue;
        }

        let theirs = to_game(&state, after, None);
        let mut ours = game.clone();
        if draft_open(legal) {
            // A Prismatic Reservoir draft: the same seat decides with the same
            // choices, and its choice leaves the same table.
            assert_eq!(game.active_seat(), Some(seat), "{at}: the seat drafting");
            let js: BTreeSet<Choice> = legal
                .iter()
                .filter_map(|a| js_choice(a, &game, seat))
                .collect();
            let rust: BTreeSet<Choice> = game.legal_choices(seat).into_iter().collect();
            assert_eq!(
                rust, js,
                "{at}: legal draft choices differ (left: this crate, right: app.js)"
            );
            let choice = js_choice(action, &game, seat).expect("a draft's choice");
            ours.choose(seat, &choice).unwrap();
            same_table_and_battle(&ours, &theirs, &state, &format!("{at}: {choice:?}"));
            same_standings(&ours, &js_standings(&state), &format!("{at}: {choice:?}"));
            agreed.standings += 1;
            agreed.drafts += 1;
        } else if let Some(choice) = js_choice(action, &game, seat) {
            // A deal, or a card played on its own terms, leaves the same table.
            assert!(open_now, "{at}: {choice:?} with no turn open");
            let (dealt, reshuffled) = follow(&mut ours, &theirs, seat, |g| {
                g.choose(seat, &choice).unwrap();
            });
            agreed.drawn += dealt;
            agreed.reshuffles += usize::from(reshuffled);
            same_table_and_battle(&ours, &theirs, &state, &format!("{at}: {choice:?}"));
            same_standings(&ours, &js_standings(&state), &format!("{at}: {choice:?}"));
            agreed.standings += 1;
            *agreed
                .deals
                .entry(format!("{:?}", decision(&choice)))
                .or_default() += 1;
        } else if let Some(listed) = js_order(action) {
            // An order played leaves the same table, and starts the same battle.
            assert!(open_now, "{at}: {listed:?} with no turn open");
            let play = game
                .legal_orders(seat)
                .into_iter()
                .find(|p| rust_order(p) == listed)
                .unwrap_or_else(|| panic!("{at}: this crate lists {listed:?}"));
            let (dealt, reshuffled) = follow(&mut ours, &theirs, seat, |g| {
                g.play(seat, &play).unwrap();
            });
            agreed.drawn += dealt;
            agreed.reshuffles += usize::from(reshuffled);
            same_table_and_battle(&ours, &theirs, &state, &format!("{at}: {play:?}"));
            same_standings(&ours, &js_standings(&state), &format!("{at}: {play:?}"));
            agreed.standings += 1;
            *agreed
                .orders
                .entry(format!("{:?}", play.order))
                .or_default() += 1;
        } else if let Some(called) = js_command(action, &hand) {
            give(&mut ours, seat, &called);
            if ours.round.number != game.round.number {
                // The last Buy ended the round: everyone discarded and drew, and the
                // next round's production was collected.
                let Some((_, after)) = round_end else {
                    panic!("{at}: this crate ended the round and app.js did not");
                };
                // Nobody has won: the game goes on in both.
                assert!(
                    after["winner"].is_null(),
                    "{at}: app.js ended the game and this crate did not"
                );
                let theirs = to_game(after, &turn_record(after), Some(after));
                compare_cleanup(&game, &ours, &theirs, &at);
                compare_production(&game, &ours, &theirs, &at);
                same_standings(&ours, &js_standings(&state), &at);
                agreed.standings += 1;
                agreed.round_ends += 1;
                // The same round end with no limits: what production would give.
                let mut unlimited = game.clone();
                for player in &mut unlimited.players {
                    player.limits = Resources::each(u32::MAX / 2);
                }
                give(&mut unlimited, seat, &called);
                agreed.produced += gained(&game, &ours);
                agreed.lost_to_limits += gained(&game, &unlimited) - gained(&game, &ours);
            } else {
                // Any other command leaves the same table: a pass, which may expire
                // the trade offers; the end of a turn or of a Buy turn, which ends its
                // improved bank rates; or a card played with no choice, which may draw.
                let mut ours = game.clone();
                let (dealt, reshuffled) = follow(&mut ours, &theirs, seat, |g| {
                    give(g, seat, &called);
                });
                agreed.drawn += dealt;
                agreed.reshuffles += usize::from(reshuffled);
                same_table_and_battle(&ours, &theirs, &state, &format!("{at}: {called:?}"));
                same_standings(&ours, &js_standings(&state), &format!("{at}: {called:?}"));
                agreed.standings += 1;
                agreed.tables_after_commands += 1;
                if ours.game_over() {
                    // The last Buy ended the game, in app.js too: the same winner
                    // and the same scores, at the recording's last decision.
                    assert_eq!(
                        ours.scores(),
                        recording.scores,
                        "{at}: the scores (left: this crate, right: app.js)"
                    );
                    assert_eq!(i + 1, frames.len(), "{at}: the game ended early");
                    agreed.game_ends += 1;
                    agreed.winner = ours.winner;
                }
                carried = Some(Carried::of(&ours));
                *agreed.commands.entry(called.0).or_default() += 1;
                continue;
            }
            *agreed.commands.entry(called.0).or_default() += 1;
        } else {
            panic!("{at}: app.js took a decision this crate does not play: {action}");
        }
        carried = Some(Carried::of(&ours));
    }
    // A game app.js ended, this crate ended too.
    assert_eq!(
        agreed.game_ends,
        usize::from(recording.scores.is_some()),
        "seed {seed}: the game's end (app.js's scores: {:?})",
        recording.scores
    );
    agreed
}

/// A full recorded game with battles, excavation, and resource and market deals.
/// Seed 17 exercises the ordinary order and turn paths through the end of the
/// game. Colony capture and Worldseed are covered by deterministic resumed
/// tables below, since the seed's route changes when the resource cap changes.
#[test]
fn a_recorded_game_agrees_with_the_javascript_engine_on_every_turn() {
    let agreed = compare(17, 3000);
    println!("{agreed:?}");
    assert!(agreed.legal_sets > 0);
    assert!(agreed.turns > 0);
    assert!(agreed.round_ends > 0, "no round ended: {agreed:?}");
    assert!(agreed.produced > 0, "nothing was produced: {agreed:?}");
    assert!(
        agreed.lost_to_limits > 0,
        "no production went above a limit: {agreed:?}"
    );
    // The automatic conversion changes this seed's trajectory. The whole-match
    // check and the focused battle and order fixtures cover the other paths.
    for order in [
        OrderKind::Move,
        OrderKind::Colonize,
        OrderKind::BuildHarvester,
        OrderKind::Probe,
    ] {
        assert!(
            agreed
                .orders
                .get(&format!("{order:?}"))
                .is_some_and(|n| *n > 0),
            "no {order:?} was compared: {agreed:?}"
        );
    }
    for command in [
        CommandKind::EndTurn,
        CommandKind::Pass,
        CommandKind::FinishBuy,
    ] {
        assert!(
            agreed
                .commands
                .get(&format!("{command:?}"))
                .is_some_and(|n| *n > 0),
            "no {command:?} was compared: {agreed:?}"
        );
    }
    assert!(agreed.markets > 0, "no market was compared: {agreed:?}");
    assert!(
        agreed.tables_after_commands > 0,
        "no table after a command was compared: {agreed:?}"
    );
    for deal in [
        DecisionKind::Convert,
        DecisionKind::BankExchange,
        DecisionKind::BuyCard,
        DecisionKind::BuyModule,
        DecisionKind::PlayExchange,
        DecisionKind::PlayModule,
        DecisionKind::PlayCard,
    ] {
        assert!(
            agreed
                .deals
                .get(&format!("{deal:?}"))
                .is_some_and(|n| *n > 0),
            "no {deal:?} was compared: {agreed:?}"
        );
    }
    assert!(agreed.drawn > 0, "no card drawn was compared: {agreed:?}");
    assert!(
        agreed.reshuffles > 0,
        "no draw reshuffled a discard: {agreed:?}"
    );
    assert!(agreed.standings > 0, "no Prestige was compared: {agreed:?}");
    assert_eq!(agreed.game_ends, 1, "the game did not end: {agreed:?}");
}

// Seeds 5 and 10 take more than 2,000 decisions under the current rules.
const HEAVY_MATCH_DECISION_LIMIT: usize = 3_000;

/// More recorded games (the heavy tier: docs/release.md#heavy-tests). Between them they
/// play Matter Creation both ways, with a second hex and without. Games this short
/// rarely excavate Echoes or Hourglass; the focused tests below play those two,
/// Compass and the Reservoir's complete draft in both engines.
#[test]
fn heavy_recorded_games_agree_with_the_javascript_engine() {
    let mut played: BTreeMap<String, usize> = BTreeMap::new();
    for seed in [2, 3, 4, 5, 11, 18, 21, 34] {
        let agreed = compare(seed, HEAVY_MATCH_DECISION_LIMIT);
        println!("seed {seed}: {agreed:?}");
        assert!(agreed.legal_sets > 0, "seed {seed}");
        assert_eq!(agreed.game_ends, 1, "seed {seed}: the game did not end");
        for (kind, n) in agreed.deals.into_iter().chain(agreed.commands) {
            *played.entry(kind).or_default() += n;
        }
    }
    for kind in [
        format!("{:?}", DecisionKind::SecondHex),
        format!("{:?}", CommandKind::FinishTerraform),
    ] {
        assert!(
            played.get(&kind).is_some_and(|n| *n > 0),
            "no {kind} was compared"
        );
    }
}

/// The JavaScript engine's random stream (`gameRandom` in galactic-reach): its
/// generator from the match's seed, each number a uniform `f64`.
#[derive(Clone, Debug)]
struct Seeded(StdRng);

impl Seeded {
    fn new(seed: u8) -> Self {
        Self(StdRng::from_seed([seed; 32]))
    }
}

impl Stream for Seeded {
    fn random(&mut self) -> f64 {
        self.0.r#gen::<f64>()
    }
    fn boxed(&self) -> Box<dyn Stream> {
        Box::new(self.clone())
    }
}

/// A shared table's authority, as `deal` below supplies it: every shuffle leaves
/// its cards in order.
#[derive(Clone, Debug)]
struct InOrder;

impl Stream for InOrder {
    fn random(&mut self) -> f64 {
        unreachable!("a shared table draws no random number")
    }
    fn shuffle(&mut self, n: usize, _: &str) -> Vec<usize> {
        (0..n).collect()
    }
    fn pick(&mut self, _: usize, _: &str) -> usize {
        0
    }
    fn boxed(&self) -> Box<dyn Stream> {
        Box::new(InOrder)
    }
}

/// The whole table, as both engines can show it: [`project`], with every pile's
/// cards in order and what each card is, every deck included; the board's tiles
/// and the corner portal; the market's and the relic decks; the turn, the battle,
/// a Prismatic Reservoir draft, the target and the winner; and the serial the next
/// new card takes.
fn whole(game: &Game) -> Value {
    let mut view = project(game);
    let cards = |cards: &[HeldCard]| -> Vec<String> {
        cards
            .iter()
            .map(|h| format!("{} {:?}", h.id, h.card))
            .collect()
    };
    for (seat, p) in game.players.iter().enumerate() {
        let player = &mut view["players"][seat];
        player["hand"] = json!(cards(&p.hand));
        player["inPlay"] = json!(cards(&p.in_play));
        player["discard"] = json!(cards(&p.discard));
        player["deck"] = json!(cards(&p.deck));
        player["military"] = json!(format!("{:?}", p.military));
        player["passed"] = json!(p.passed);
        player["tradeUsed"] = json!(p.trade_used);
        player["hourglass"] = json!(p.hourglass_round);
        player["buyStart"] = json!(format!("{:?}", p.buy_start));
        player["victories"] = json!(p.combat_victories);
        player["excavated"] = json!(p.relics_excavated);
    }
    let tiles: Map<String, Value> = game
        .sites
        .iter()
        .map(|(hex, s)| {
            (
                hex.to_string(),
                json!([s.cluster, format!("{:?}", s.resource)]),
            )
        })
        .collect();
    view["tiles"] = Value::Object(tiles);
    view["clusters"] = json!(
        game.clusters
            .iter()
            .map(|c| format!("{} {}", c.center, if c.moon { "moon" } else { "world" }))
            .collect::<Vec<_>>()
    );
    view["portals"] = json!(format!("{:?}", game.portals));
    let decks: Map<String, Value> = Row::ALL
        .iter()
        .map(|row| {
            let deck = game
                .market
                .decks
                .get(row)
                .map(Vec::as_slice)
                .unwrap_or_default();
            (format!("{row:?}"), json!(cards(deck)))
        })
        .collect();
    view["marketDecks"] = Value::Object(decks);
    view["relicRow"] = json!(cards(&game.relics.row));
    view["relicDeck"] = json!(cards(&game.relics.deck));
    view["turn"] = turn_of(game);
    view["bonusTurns"] = json!(format!("{:?}", game.round.bonus_turns));
    view["battle"] = battle_view(game, true);
    view["draft"] = json!(format!("{:?}", game.draft));
    view["target"] = json!(game.target);
    view["standings"] = standings(game);
    view["serial"] = json!(game.next_card);
    view
}

/// The JavaScript engine's whole table as this crate's, from its snapshot: the
/// state and the serial its next new card takes.
fn snapshot_game(js: &GalacticReach) -> (Value, Game) {
    let snapshot: Value = serde_json::from_str(&js.snapshot().unwrap()).unwrap();
    let mut game = live(&snapshot["state"]);
    game.next_card = snapshot["cardSerial"].as_u64().unwrap();
    (snapshot["state"].clone(), game)
}

/// Requires both engines' whole tables to be the same ([`whole`]).
fn same_whole_table(ours: &Game, theirs: &Game, what: &str) {
    let mut differ = vec![];
    differences(&whole(ours), &whole(theirs), "", &mut differ);
    assert!(
        differ.is_empty(),
        "{what}: the tables differ (this crate, then app.js):\n{}",
        differ.join("\n")
    );
}

/// The decision a JavaScript command names, as this crate's action for `seat`:
/// a choice, an order or a turn command.
fn action_of(action: &Value, game: &Game, seat: usize) -> Option<Action> {
    if let Some(choice) = js_choice(action, game, seat) {
        return Some(Action::Choice(choice));
    }
    if let Some(listed) = js_order(action) {
        return game
            .legal_orders(seat)
            .into_iter()
            .find(|p| rust_order(p) == listed)
            .map(Action::Order);
    }
    let called = js_command(action, &game.players[seat].hand)?;
    game.legal_commands(seat)
        .into_iter()
        .find(|a| rust_command(a).as_ref() == Some(&called))
}

/// Requires every seat's legal decisions to be the same in both engines: every
/// command app.js lists is one this crate plays, and the orders, turn commands and
/// choices of each seat are the same. Returns how many decisions were listed.
fn same_legal_decisions(js: &GalacticReach, ours: &Game, what: &str) -> usize {
    let mut listed = 0;
    for seat in ours.seats() {
        let legal = js.legal_actions(seat);
        let hand = &ours.players[seat].hand;
        for action in &legal {
            assert!(
                js_order(action).is_some()
                    || js_command(action, hand).is_some()
                    || js_choice(action, ours, seat).is_some(),
                "{what}: app.js lists a decision this crate does not play for seat {seat}: {action}"
            );
        }
        let js_orders: BTreeSet<Listed> = legal.iter().filter_map(js_order).collect();
        let orders: BTreeSet<Listed> = ours.legal_orders(seat).iter().map(rust_order).collect();
        assert_eq!(
            orders, js_orders,
            "{what}: seat {seat}'s legal orders (left: this crate, right: app.js)"
        );
        let js_commands: BTreeSet<Called> =
            legal.iter().filter_map(|a| js_command(a, hand)).collect();
        let commands: BTreeSet<Called> = ours
            .legal_commands(seat)
            .iter()
            .filter_map(rust_command)
            .collect();
        assert_eq!(
            commands, js_commands,
            "{what}: seat {seat}'s legal turn commands (left: this crate, right: app.js)"
        );
        let js_choices: BTreeSet<Choice> = legal
            .iter()
            .filter_map(|a| js_choice(a, ours, seat))
            .collect();
        let choices: BTreeSet<Choice> = ours.legal_choices(seat).into_iter().collect();
        assert_eq!(
            choices, js_choices,
            "{what}: seat {seat}'s legal choices (left: this crate, right: app.js)"
        );
        assert_eq!(
            GameAdapter::legal_actions(ours, seat).len(),
            orders.len() + commands.len() + choices.len(),
            "{what}: seat {seat}'s legal actions are its orders, commands and choices"
        );
        listed += legal.len();
    }
    listed
}

/// The decision app.js's table would take for `seat` (`automaticTurnAction`, read
/// through the shared table's hints), as this crate's.
fn js_automatic(js: &GalacticReach, seat: usize) -> Option<Action> {
    let auto = &js.hints(seat).unwrap()["auto"];
    let command = match kind(auto) {
        "" => return None,
        "pass" => CommandKind::Pass,
        "end_turn" => CommandKind::EndTurn,
        "finish_buy" => CommandKind::FinishBuy,
        other => panic!("an unknown automatic decision {other}"),
    };
    Some(Action::Command {
        command,
        card: None,
    })
}

/// What both engines agreed on in one whole match.
#[derive(Default, Debug)]
struct Match {
    /// Decisions taken, every one compared.
    decisions: usize,
    /// Legal decisions of every seat compared, all decisions together.
    listed: usize,
    /// Decisions at which the table would have taken an automatic decision, by
    /// kind, both engines agreeing.
    automatic: BTreeMap<String, usize>,
    /// Rounds played.
    rounds: u32,
    /// Discard piles shuffled into new decks, in both engines alike.
    reshuffles: u32,
    battles: usize,
    winner: Option<usize>,
}

/// Plays a match from its deal to its end in the JavaScript engine, from `seed`,
/// and the same match in this crate, dealt from the same seed's random stream: each
/// decision app.js takes (the test driver's, as in [`record`]), this crate takes
/// on its own table, never copied from app.js's. Both engines must agree on the
/// dealt table and, at every decision, on the whole table, decks and their order
/// included; on who acts; on every seat's legal decisions; on the decision the
/// table would take automatically; and on every faction's Prestige and the winner.
/// The match must end at the same decision, with the same scores.
fn whole_match(seed: u8, decisions: usize) -> Match {
    let mut js = GalacticReach::new([seed; 32]).unwrap();
    let mut ours = Game::deal(Ruleset::standard(), None, Box::new(Seeded::new(seed)));
    let mut dice = Dice(0x9E37_79B9_7F4A_7C15 ^ u64::from(seed));
    let mut agreed = Match::default();
    let (_, theirs) = snapshot_game(&js);
    same_whole_table(&ours, &theirs, &format!("seed {seed}: the dealt table"));
    for decision in 0..decisions {
        let (state, theirs) = snapshot_game(&js);
        let at = format!(
            "seed {seed}, decision {decision}, round {}",
            ours.round.number
        );
        same_whole_table(&ours, &theirs, &at);
        same_standings(&ours, &live_standings(&js, &state), &at);
        assert_eq!(
            GameAdapter::scores(&ours),
            js.scores(),
            "{at}: the scores (left: this crate, right: app.js)"
        );
        assert_eq!(
            GameAdapter::active_seat(&ours),
            js.active_seat(),
            "{at}: the seat to act (left: this crate, right: app.js)"
        );
        let Some(seat) = js.active_seat() else {
            break;
        };
        agreed.listed += same_legal_decisions(&js, &ours, &at);
        let automatic = ours.automatic_action(seat);
        assert_eq!(
            automatic,
            js_automatic(&js, seat),
            "{at}: the automatic decision for seat {seat} (left: this crate, right: app.js)"
        );
        if let Some(Action::Command { command, .. }) = automatic {
            *agreed.automatic.entry(format!("{command:?}")).or_default() += 1;
        }
        let legal = js.legal_actions(seat);
        let action = legal[choose(&js, seat, &legal, &mut dice)].clone();
        let ours_action = action_of(&action, &ours, seat)
            .unwrap_or_else(|| panic!("{at}: this crate plays {action}"));
        let fighting = ours.battle.is_some();
        js.apply_action(seat, action).unwrap();
        GameAdapter::apply_action(&mut ours, seat, ours_action).unwrap();
        agreed.battles += usize::from(fighting && ours.battle.is_none());
        agreed.decisions += 1;
    }
    let (_, theirs) = snapshot_game(&js);
    same_whole_table(&ours, &theirs, &format!("seed {seed}: the end"));
    assert!(ours.game_over(), "seed {seed}: the match ended in app.js");
    assert_eq!(
        GameAdapter::scores(&ours),
        js.scores(),
        "seed {seed}: the scores"
    );
    agreed.rounds = ours.round.number;
    agreed.reshuffles = ours.reshuffles;
    agreed.winner = ours.winner;
    agreed
}

/// Rules #setup, #cleanup-draw and #automatic-turns, and every rule a match
/// reaches: a whole match, dealt in both engines from one seed and played to its
/// end on each engine's own state, here seed 19, a match with a battle.
#[test]
fn a_whole_match_from_its_deal_agrees_with_the_javascript_engine() {
    let agreed = whole_match(19, 2000);
    println!("{agreed:?}");
    assert!(agreed.decisions > 0);
    assert!(agreed.reshuffles > 0, "no deck was reshuffled: {agreed:?}");
    assert!(agreed.battles > 0, "no battle was fought: {agreed:?}");
    for command in [CommandKind::Pass, CommandKind::FinishBuy] {
        assert!(
            agreed
                .automatic
                .get(&format!("{command:?}"))
                .is_some_and(|n| *n > 0),
            "no automatic {command:?} was compared: {agreed:?}"
        );
    }
}

/// More whole matches (the heavy tier: docs/release.md#heavy-tests).
#[test]
fn heavy_whole_matches_from_their_deal_agree_with_the_javascript_engine() {
    for seed in [2, 3, 5, 10, 11, 21, 34, 38] {
        let agreed = whole_match(seed, HEAVY_MATCH_DECISION_LIMIT);
        println!("seed {seed}: {agreed:?}");
        assert!(agreed.winner.is_some(), "seed {seed}");
    }
}

/// Rules #setup at a shared table: the hidden-information authority names every
/// shuffle and the moons' layout, and this crate deals the table it names. Here
/// each shuffle leaves its cards in order, as the resumed-table tests' authority
/// does.
#[test]
fn a_shared_table_is_dealt_as_its_authority_names() {
    let table = GalacticReach::shared(galactic_reach::RULES, &seats(), 40, deal).unwrap();
    let ours = Game::deal(Ruleset::standard(), Some(40), Box::new(InOrder));
    let (_, theirs) = snapshot_game(&table);
    same_whole_table(&ours, &theirs, "the dealt shared table");
    assert_eq!(ours.target, 40);
    // The same with the corner portal, whose corner worlds sit a hex further in.
    let table = GalacticReach::shared_on_with_turns(
        galactic_reach::RULES,
        &seats(),
        40,
        true,
        false,
        None,
        false,
        deal,
    )
    .unwrap();
    let mut linked = Ruleset::standard();
    linked.corner_portal = true;
    let ours = Game::deal(linked, Some(40), Box::new(InOrder));
    let (_, theirs) = snapshot_game(&table);
    same_whole_table(&ours, &theirs, "the shared table with the corner portal");
    // A target that is not one of the choices plays to the default.
    let rules = Ruleset::standard();
    let default = Game::deal(rules.clone(), Some(35), Box::new(InOrder));
    assert_eq!(default.target, rules.numbers.victory_target);
    let table = GalacticReach::shared(galactic_reach::RULES, &seats(), 35, deal).unwrap();
    let (state, _) = snapshot_game(&table);
    assert_eq!(state["victoryTarget"], json!(rules.numbers.victory_target));
}

/// A dealt table where the seat to act holds only `hand` and `held` of each
/// resource, as listed (Matter, Energy, Life, Data), the market emptied so no card
/// is for sale, and has taken `actions` actions this turn.
fn holding(hand: &[&Value], held: [u32; 4], actions: u32) -> (Value, usize) {
    let (mut snapshot, seat) = dealt();
    let state = &mut snapshot["state"];
    let [matter, energy, biomass, data] = held;
    state["players"][seat]["hand"] = json!(hand);
    state["players"][seat]["resources"] =
        json!({"matter": matter, "energy": energy, "biomass": biomass, "data": data});
    state["market"] = json!([]);
    state["operationsTurn"]["used"] = json!(actions);
    (snapshot, seat)
}

/// Rules #automatic-turns on Operations turns, where the recorded games rarely go:
/// a hand with nothing to play passes, an unusable card included; after an action,
/// only movement cards left end the turn; a bank exchange that could pay for an
/// order holds the turn open, and one that could pay for nothing does not; a trade
/// offer to answer holds it open, and withdrawing one's own does not. Checked on
/// the JavaScript engine itself, resumed from dealt tables, against this crate: the
/// decision each table would take, then that decision taken in both.
#[test]
fn automatic_operations_turns_agree_in_both_engines() {
    use CommandKind::{EndTurn, Pass};
    let colonize = js_card("colonize", "colonize-900");
    let move_two = starter("move", "move-901", 2);
    let construct_two = starter("construct", "construct-902", 2);
    let fleet_at_home = |snapshot: &mut Value, seat: usize| {
        let state = &mut snapshot["state"];
        let (center, _) = home_world(state, seat);
        put(state, center, seat, (0, 0, 1));
    };

    // An unusable Colonize, no Settler: the table passes you to Buy.
    let (snapshot, _) = holding(&[&colonize], [0, 0, 0, 0], 0);
    let mut both = Both::new(&snapshot);
    assert_eq!(both.automatic("an unusable card"), Some(Pass));

    // After an action, a Move II and a Fleet: the turn ends, the card kept.
    let (mut snapshot, seat) = holding(&[&move_two], [0, 0, 0, 0], 1);
    fleet_at_home(&mut snapshot, seat);
    let mut both = Both::new(&snapshot);
    assert_eq!(both.automatic("only movement left"), Some(EndTurn));
    assert!(!both.ours.players[seat].passed);
    assert_eq!(both.ours.players[seat].hand.len(), 1);

    // The same with an unusable Colonize too: still the turn ends, not a pass.
    let (mut snapshot, seat) = holding(&[&colonize, &move_two], [0, 0, 0, 0], 1);
    fleet_at_home(&mut snapshot, seat);
    let mut both = Both::new(&snapshot);
    assert_eq!(both.automatic("movement next turn"), Some(EndTurn));
    assert!(!both.ours.players[seat].passed);

    // The same after an action, with a rival's offer to answer: the table waits.
    let (mut snapshot, seat) = holding(&[&move_two], [1, 1, 1, 1], 1);
    fleet_at_home(&mut snapshot, seat);
    let rival = (seat + 1) % 4;
    let responses: Vec<&str> = (0..4)
        .map(|s| if s == rival { "author" } else { "pending" })
        .collect();
    snapshot["state"]["tradeOffers"] = json!([{"id": 1, "from": rival, "round": 1, "status": "open", "giveType": "matter", "giveAmount": 1, "getType": "data", "getAmount": 1, "responses": responses, "acceptedBy": null}]);
    snapshot["state"]["nextTradeOfferId"] = json!(2);
    let mut both = Both::new(&snapshot);
    assert_eq!(both.automatic("an offer to answer after an action"), None);
    both.step("rejected", command_named("trade_reject"));
    assert_eq!(both.automatic("answered"), Some(EndTurn));

    // Before any action, the same hand passes.
    let (mut snapshot, seat) = holding(&[&colonize, &move_two], [0, 0, 0, 0], 0);
    fleet_at_home(&mut snapshot, seat);
    let mut both = Both::new(&snapshot);
    assert_eq!(
        both.automatic("no action yet"),
        None,
        "the Move is playable"
    );

    // A Construct II with no Data: four Matter to the bank pays for a Harvester,
    // so the table waits; with three, no exchange is open, and it passes.
    let (snapshot, _) = holding(&[&construct_two], [5, 1, 0, 0], 0);
    let mut both = Both::new(&snapshot);
    assert_eq!(both.automatic("a bank exchange pays for a build"), None);
    let (snapshot, seat) = holding(&[&construct_two], [3, 1, 0, 0], 0);
    let mut both = Both::new(&snapshot);
    // Withdrawing one's own offer, or discarding, holds nothing open.
    both.step("an offer", |a| {
        kind(a) == "trade_offer" && a["giveAmount"] == 1 && a["getAmount"] == 1
    });
    assert!(
        both.ours
            .legal_choices(seat)
            .iter()
            .any(|c| matches!(c, Choice::Withdraw(_)))
    );
    assert_eq!(both.automatic("an offer to withdraw"), Some(Pass));

    // Nothing in hand but stock enough for a bank exchange that pays for nothing.
    let (snapshot, _) = holding(&[], [5, 1, 1, 0], 0);
    let mut both = Both::new(&snapshot);
    assert_eq!(
        both.automatic("an exchange that pays for nothing"),
        Some(Pass)
    );

    // An offer to answer holds the next faction's empty turn open; answered, it
    // passes.
    let (mut snapshot, seat) = holding(&[&construct_two], [3, 1, 0, 0], 0);
    let next = (seat + 1) % 4;
    snapshot["state"]["players"][next]["hand"] = json!([]);
    snapshot["state"]["players"][next]["resources"] =
        json!({"matter": 1, "energy": 1, "biomass": 1, "data": 1});
    let mut both = Both::new(&snapshot);
    both.step("an offer", |a| {
        kind(a) == "trade_offer"
            && a["giveType"] == "matter"
            && a["getType"] == "data"
            && a["giveAmount"] == 1
            && a["getAmount"] == 1
    });
    both.step("End turn", command_named("end_turn"));
    assert_eq!(both.ours.round.active, next);
    assert_eq!(both.automatic("an offer to answer"), None);
    both.step("rejected", command_named("trade_reject"));
    assert_eq!(both.automatic("answered"), Some(Pass));
}

/// Rules #automatic-turns on Buy turns, where the recorded games rarely go: with
/// nothing to buy, upgrade, trash or play, the Buy turn ends; an exchange card to
/// play holds it open; and a bank exchange that could pay for a Capacity Module
/// holds it open. Checked on the JavaScript engine itself, resumed from dealt
/// tables with the market emptied, against this crate.
#[test]
fn automatic_buy_turns_agree_in_both_engines() {
    use CommandKind::{FinishBuy, Pass};

    // Nothing in hand and nothing held: the Operations turn passes, and the Buy
    // turn ends.
    let (snapshot, seat) = holding(&[], [0, 0, 0, 0], 0);
    let mut both = Both::new(&snapshot);
    assert_eq!(both.automatic("an empty hand"), Some(Pass));
    assert_eq!(both.ours.round.phase, Phase::Buy);
    assert_eq!(both.automatic("nothing to buy"), Some(FinishBuy));
    assert!(both.ours.players[seat].passed);

    // An exchange card in hand holds the Buy turn open.
    let (snapshot, _) = holding(&[&js_card("barterNetwork", "barterNetwork-900")], [0; 4], 0);
    let mut both = Both::new(&snapshot);
    assert_eq!(both.automatic("an exchange card to play"), None);
    both.step("Pass & buy", command_named("pass"));
    assert_eq!(both.automatic("an exchange card on the Buy turn"), None);
    both.step(
        "played",
        dealing("special", "barterNetwork-900", "resource", json!("matter")),
    );
    assert_eq!(both.automatic("nothing left to do"), Some(FinishBuy));

    // No Data for a Capacity Module, but four spare Life for the bank: the Buy turn
    // waits.
    let (snapshot, _) = holding(&[], [1, 1, 5, 0], 0);
    let mut both = Both::new(&snapshot);
    assert_eq!(
        both.automatic("an exchange that pays for nothing"),
        Some(Pass)
    );
    assert_eq!(both.automatic("a bank exchange pays for a module"), None);
    both.step("Life for Data", banking("biomass", "data"));
    assert_eq!(both.automatic("a module to buy"), None);
    both.step("a module", |a| {
        kind(a) == "buy" && a["source"] == "capacity"
    });
    assert_eq!(both.automatic("nothing left to buy"), Some(FinishBuy));

    // Two Energy buys a Move and nothing else: the Buy turn waits for it, then ends.
    let (snapshot, seat) = holding(&[], [1, 2, 0, 0], 0);
    let mut both = Both::new(&snapshot);
    assert_eq!(both.automatic("nothing to play"), Some(Pass));
    assert_eq!(both.automatic("a Move to buy"), None);
    both.step("a Move", starter_sale("move"));
    let bought = both.ours.players[seat].discard.last().unwrap();
    assert_eq!(bought.card, Card::Move);
}

/// A level I starter bought from the supply.
fn starter_sale(key: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == "buy" && a["source"] == "starter" && a["key"] == key
}

/// Rules #victory-target: a save made before tables chose a target keeps its
/// original goal. Checked on the JavaScript engine itself, resumed from a dealt
/// table saved with no target, against this crate: a round ending with a faction
/// one short of that goal goes on, and one ending on it ends the game.
#[test]
fn a_save_made_before_targets_plays_to_its_original_goal_in_both_engines() {
    let n = Ruleset::standard().numbers;
    for (short, ends) in [(1, false), (0, true)] {
        let (mut snapshot, _) = dealt_with(&[]);
        let state = &mut snapshot["state"];
        state.as_object_mut().unwrap().remove("victoryTarget");
        state["players"][2]["cardPrestige"] = json!(n.legacy_target - short - n.colony_prestige);
        let mut both = Both::new(&snapshot);
        assert_eq!(both.ours.target, n.legacy_target);
        for _ in 0..4 {
            both.step("Pass & buy", command_named("pass"));
            both.step("Finish Buy", command_named("finish_buy"));
        }
        assert_eq!(both.ours.game_over(), ends, "{short} short of the goal");
        assert_eq!(both.ours.winner, ends.then_some(2));
    }
}

fn seats() -> [(String, bool); 4] {
    std::array::from_fn(|i| (format!("P{i}"), true))
}

fn deal(n: usize, _: &str) -> Vec<usize> {
    (0..n).collect()
}

/// A table dealt on the current JavaScript rules, as a snapshot to edit, and the
/// seat to act.
fn dealt() -> (Value, usize) {
    dealt_on(false)
}

/// [`dealt`], with the corner portal if `corner_portal`.
fn dealt_on(corner_portal: bool) -> (Value, usize) {
    let table = GalacticReach::shared_on_with_turns(
        galactic_reach::RULES,
        &seats(),
        30,
        corner_portal,
        false,
        None,
        false,
        deal,
    )
    .unwrap();
    let seat = table.active_seat().unwrap();
    (
        serde_json::from_str(&table.snapshot().unwrap()).unwrap(),
        seat,
    )
}

/// The JavaScript engine, resumed from an edited snapshot.
fn resume(snapshot: &Value) -> GalacticReach {
    let snapshot = snapshot.to_string();
    GalacticReach::shared_on(galactic_reach::RULES, &seats(), 30, Some(&snapshot), deal).unwrap()
}

/// This crate's table from a live JavaScript state.
fn live(state: &Value) -> Game {
    to_game(state, &turn_record(state), Some(state))
}

/// Rules #building: you may build on an empty hex you already own, even in a Colony
/// you do not hold. Checked on the JavaScript engine itself,
/// resumed from a dealt table with that position set up, against this crate.
#[test]
fn an_empty_hex_you_already_own_takes_a_building_in_both_engines() {
    let (mut snapshot, seat) = dealt();
    let state = &mut snapshot["state"];

    // An empty, unowned hex on a world whose Colony another faction holds.
    let held_by_other = |cluster: &Value, state: &Value| {
        let center = cluster["center"].as_str().unwrap();
        cluster["kind"] == "world"
            && state["planets"][center]["hasColony"] == json!(true)
            && seat_of(&state["planets"][center]["owner"]).is_some_and(|o| o != seat)
    };
    let hex = state["clusters"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| held_by_other(c, state))
        .flat_map(|c| c["coords"].as_array().unwrap().iter())
        .filter_map(Value::as_str)
        .find(|coord| {
            let p = &state["planets"][*coord];
            p["owner"].is_null() && p["upgrade"].is_null() && p["hasColony"] != json!(true)
        })
        .expect("a rival home world has an empty hex")
        .to_string();
    state["planets"][&hex]["owner"] = json!(seat);
    state["planets"][&hex]["conquest"] = json!(false);
    state["players"][seat]["resources"] =
        json!({"matter": 4, "energy": 4, "biomass": 4, "data": 4});
    state["players"][seat]["hand"].as_array_mut().unwrap().push(
        json!({"key": "construct", "id": "construct-900", "starter": true, "upgraded": false}),
    );

    let resumed = resume(&snapshot);
    assert_eq!(resumed.active_seat(), Some(seat));
    let legal = resumed.legal_actions(seat);
    let game = live(&snapshot["state"]);
    let js: BTreeSet<Listed> = legal.iter().filter_map(js_order).collect();
    let rust: BTreeSet<Listed> = game.legal_orders(seat).iter().map(rust_order).collect();
    assert_eq!(
        rust, js,
        "legal orders differ (left: this crate, right: app.js)"
    );

    let here: BTreeSet<&str> = js
        .iter()
        .filter(|(card, coord, _)| card == "construct-900" && *coord == hex)
        .map(|(_, _, what)| what.as_str())
        .collect();
    assert_eq!(
        here,
        BTreeSet::from(["harvester", "starbase"]),
        "builds on {hex}"
    );
    assert!(!game.holds_colony_on(game.site(hex.parse().unwrap()).unwrap().cluster, seat));
}

/// Gives one listed order on a resumed table in both engines, and requires the same
/// table, and the same turn, after it.
fn play_both(snapshot: &Value, seat: usize, listed: &Listed) {
    let mut resumed = resume(snapshot);
    let legal = resumed.legal_actions(seat);
    let game = live(&snapshot["state"]);
    let action = legal
        .iter()
        .find(|a| js_order(a).as_ref() == Some(listed))
        .unwrap_or_else(|| panic!("app.js lists {listed:?}"))
        .clone();
    resumed.apply_action(seat, action).unwrap();
    let after: Value = serde_json::from_str(&resumed.snapshot().unwrap()).unwrap();

    let mut ours = game.clone();
    let play = game
        .legal_orders(seat)
        .into_iter()
        .find(|p| rust_order(p) == *listed)
        .unwrap_or_else(|| panic!("this crate lists {listed:?}"));
    ours.play(seat, &play).unwrap();
    assert!(ours.battle.is_none(), "{listed:?} started a battle");
    let theirs = live(&after["state"]);
    let mut differ = vec![];
    differences(&project(&ours), &project(&theirs), "", &mut differ);
    assert!(
        differ.is_empty(),
        "{listed:?} left different tables (this crate, then app.js):\n{}",
        differ.join("\n")
    );
    assert_eq!(
        turn_of(&ours),
        turn_of(&theirs),
        "{listed:?} left the turn differently (left: this crate, right: app.js)"
    );
}

/// Rules #movement and #corner-portals where the recorded games rarely go: Move II,
/// crossing the corner portal, leaving a hostile hex, a hostile exit, and the
/// Fleets one hex may hold.
/// Checked on the JavaScript engine itself, resumed from a dealt table with that
/// position set up, against this crate.
#[test]
fn moves_through_the_corner_portal_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_on(true);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    // Two lower-left entrances and their upper-right exits.
    assert_eq!(state["portalLinks"]["-10,8"], "8,-10");
    assert_eq!(state["portalLinks"]["-7,10"], "10,-7");
    let group = |owner: usize, settler: u32, explorer: u32, fleet: u32| {
        let mut groups = Map::new();
        groups.insert(
            owner.to_string(),
            json!({"settler": settler, "explorer": explorer, "fleet": fleet}),
        );
        Value::Object(groups)
    };
    // An Explorer one step from entrance (-10,8), on a hex an enemy Fleet makes
    // hostile: it may leave.
    state["fleets"]["-9,7"] = group(seat, 0, 1, 0);
    state["fleets"]["-9,7"][enemy.to_string()] = json!({"settler": 0, "explorer": 0, "fleet": 1});
    // A Settler and three Fleets on entrance (-7,10), beside three more Fleets.
    state["fleets"]["-7,10"] = group(seat, 1, 0, 3);
    state["fleets"]["-6,9"] = group(seat, 0, 0, 3);
    // An enemy Fleet on the exit of (-7,10).
    state["fleets"]["10,-7"] = group(enemy, 0, 0, 1);
    let hand = state["players"][seat]["hand"].as_array_mut().unwrap();
    hand.push(json!({"key": "move", "id": "move-900", "starter": true, "upgraded": false}));
    hand.push(
        json!({"key": "move", "id": "move-901", "starter": true, "upgraded": true, "level": 2}),
    );

    let resumed = resume(&snapshot);
    assert_eq!(resumed.active_seat(), Some(seat));
    let legal = resumed.legal_actions(seat);
    let game = live(&snapshot["state"]);
    let js: BTreeSet<Listed> = legal.iter().filter_map(js_order).collect();
    let rust: BTreeSet<Listed> = game.legal_orders(seat).iter().map(rust_order).collect();
    assert_eq!(
        rust, js,
        "legal orders differ (left: this crate, right: app.js)"
    );

    // The position reaches what it is for.
    let order = |card: &str, to: &str, from: &str, units: (u64, u64, u64)| {
        let what = moving(from, units.0, units.1, units.2);
        (card.to_string(), to.to_string(), what)
    };
    let explorer = (0, 1, 0);
    let expected = [
        // One step and the crossing: an Explorer's whole movement.
        (order("move-900", "8,-10", "-9,7", explorer), true),
        (order("move-900", "8,-9", "-9,7", explorer), false),
        // Move II adds a step after the crossing.
        (order("move-901", "8,-9", "-9,7", explorer), true),
        // A Settler crosses only with Move II, and enters the hostile exit only
        // with a Fleet.
        (order("move-900", "10,-7", "-7,10", (1, 0, 1)), false),
        (order("move-901", "10,-7", "-7,10", (1, 0, 1)), true),
        (order("move-901", "10,-7", "-7,10", (1, 0, 0)), false),
        // Fleets with Move II could take a step past the exit, but it is hostile.
        // The hex beside it is still reached through the next entrance, (-8,10).
        (order("move-901", "10,-7", "-7,10", (0, 0, 3)), true),
        (order("move-901", "9,-7", "-7,10", (0, 0, 3)), false),
        (order("move-901", "10,-8", "-7,10", (0, 0, 3)), true),
        // Three Fleets cannot join three; two can.
        (order("move-900", "-6,9", "-7,10", (0, 0, 3)), false),
        (order("move-900", "-6,9", "-7,10", (0, 0, 2)), true),
        // A group may stay; on its hostile hex, the Explorer stays to fight.
        (order("move-900", "-7,10", "-7,10", (1, 0, 3)), true),
        (order("move-900", "-9,7", "-9,7", explorer), true),
    ];
    for (listed, legal) in expected {
        assert_eq!(js.contains(&listed), legal, "{listed:?}");
    }

    play_both(
        &snapshot,
        seat,
        &order("move-900", "8,-10", "-9,7", explorer),
    );
    play_both(
        &snapshot,
        seat,
        &order("move-901", "-6,9", "-7,10", (0, 0, 2)),
    );
}

/// Takes in this crate the decision a JavaScript command names: a choice, an order
/// or a command.
fn take(game: &mut Game, seat: usize, action: &Value) {
    let hand = game.players[seat].hand.clone();
    if let Some(choice) = js_choice(action, game, seat) {
        game.choose(seat, &choice).unwrap();
    } else if let Some(listed) = js_order(action) {
        let play = game
            .legal_orders(seat)
            .into_iter()
            .find(|p| rust_order(p) == listed)
            .unwrap_or_else(|| panic!("this crate lists {listed:?}"));
        game.play(seat, &play).unwrap();
    } else {
        let called = js_command(action, &hand).expect("a ported command");
        give(game, seat, &called);
    }
}

/// One table in both engines: resumed in the JavaScript engine, and rebuilt in this
/// crate once. Afterwards each engine keeps its own state.
struct Both {
    js: GalacticReach,
    ours: Game,
}

impl Both {
    fn new(snapshot: &Value) -> Self {
        let mut ours = live(&snapshot["state"]);
        // A starter bought is upgradeable at once, by the id both engines give it.
        ours.next_card = snapshot["cardSerial"].as_u64().unwrap();
        Self {
            js: resume(snapshot),
            ours,
        }
    }

    /// Takes the same decision in both engines, the JavaScript command `pick`
    /// chooses, after requiring the same legal orders and turn commands, or in a
    /// battle the same choices; then requires the same table, the same battle and
    /// the same turn, and once a battle is over, the same report. At a round's end
    /// the cleanup draw is compared card by card, and the table that follows holds
    /// the next round's production. Each engine shuffles with its own random
    /// stream, so this crate then takes app.js's hands and decks, as it does after
    /// any draw that reshuffles ([`follow`]). After every decision, every faction's
    /// Prestige, the winner and, once the game ends, the scores are app.js's. Before
    /// it, the decision the table would take automatically is app.js's too.
    fn step(&mut self, what: &str, pick: impl Fn(&Value) -> bool) {
        let seat = self.js.active_seat().unwrap();
        assert_eq!(
            self.ours.active_seat(),
            Some(seat),
            "{what}: the seat to act"
        );
        assert_eq!(
            self.ours.automatic_action(seat),
            js_automatic(&self.js, seat),
            "{what}: the automatic decision (left: this crate, right: app.js)"
        );
        let legal = self.js.legal_actions(seat);
        let hand = self.ours.players[seat].hand.clone();
        let js: BTreeSet<Choice> = legal
            .iter()
            .filter_map(|a| js_choice(a, &self.ours, seat))
            .collect();
        let rust: BTreeSet<Choice> = self.ours.legal_choices(seat).into_iter().collect();
        assert_eq!(
            rust, js,
            "{what}: legal choices differ (left: this crate, right: app.js)"
        );
        let js: BTreeSet<Listed> = legal.iter().filter_map(js_order).collect();
        let rust: BTreeSet<Listed> = self
            .ours
            .legal_orders(seat)
            .iter()
            .map(rust_order)
            .collect();
        assert_eq!(
            rust, js,
            "{what}: legal orders differ (left: this crate, right: app.js)"
        );
        let js: BTreeSet<Called> = legal.iter().filter_map(|a| js_command(a, &hand)).collect();
        let rust: BTreeSet<Called> = self
            .ours
            .legal_commands(seat)
            .iter()
            .filter_map(rust_command)
            .collect();
        assert_eq!(
            rust, js,
            "{what}: legal turn commands differ (left: this crate, right: app.js)"
        );

        let action = legal
            .iter()
            .find(|a| pick(a))
            .unwrap_or_else(|| panic!("{what}: app.js lists it"))
            .clone();
        self.js.apply_action(seat, action.clone()).unwrap();
        let state = table_state(&self.js);
        let theirs = live(&state);

        let before = self.ours.clone();
        let mut ending = before.clone();
        take(&mut ending, seat, &action);
        if ending.round.number != before.round.number {
            self.ours = ending;
            compare_cleanup(&before, &self.ours, &theirs, what);
            compare_production(&before, &self.ours, &theirs, what);
            for (ours, theirs) in self.ours.players.iter_mut().zip(&theirs.players) {
                ours.hand = theirs.hand.clone();
                ours.deck = theirs.deck.clone();
            }
        } else {
            follow(&mut self.ours, &theirs, seat, |g| take(g, seat, &action));
        }
        same_table_and_battle(&self.ours, &theirs, &state, what);
        same_standings(&self.ours, &live_standings(&self.js, &state), what);
        assert_eq!(
            self.ours.scores(),
            self.js.scores(),
            "{what}: the scores (left: this crate, right: app.js)"
        );
        if before.battle.is_some() && self.ours.battle.is_none() {
            let report = self.ours.last_battle.expect("a battle over has a report");
            assert_eq!(
                report_view(&report),
                js_report(&state),
                "{what}: the battle report (left: this crate, right: app.js)"
            );
        }
        assert_eq!(
            turn_of(&self.ours),
            turn_of(&theirs),
            "{what}: the turn differs (left: this crate, right: app.js)"
        );
        assert_eq!(
            self.ours.round.bonus_turns, theirs.round.bonus_turns,
            "{what}: bonus turns left (left: this crate, right: app.js)"
        );
    }
}

impl Both {
    /// The decision the table takes automatically for the seat to act, the same in
    /// both engines; if there is one, it is taken in both, as [`Both::step`] takes a
    /// decision, and this crate's Automatic turns step takes the same one.
    fn automatic(&mut self, what: &str) -> Option<CommandKind> {
        let seat = self.js.active_seat().unwrap();
        let decision = self.ours.automatic_action(seat);
        assert_eq!(
            decision,
            js_automatic(&self.js, seat),
            "{what}: the automatic decision (left: this crate, right: app.js)"
        );
        let Some(Action::Command { command, .. }) = decision else {
            return None;
        };
        let mut stepped = self.ours.clone();
        stepped.run(StepKind::AutomaticTurn);
        let name = match command {
            CommandKind::Pass => "pass",
            CommandKind::EndTurn => "end_turn",
            CommandKind::FinishBuy => "finish_buy",
            other => panic!("{what}: an automatic {other:?}"),
        };
        self.step(what, move |a| kind(a) == name);
        assert_eq!(
            turn_of(&stepped),
            turn_of(&self.ours),
            "{what}: the Automatic turns step"
        );
        Some(command)
    }
}

fn command_named(name: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == name
}

fn hourglass(id: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == "relic" && a["ability"] == "hourglass" && a["card"] == id
}

fn harvester(id: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == "build" && a["card"] == id && a["kind"] == "harvester"
}

/// A dealt table where the seat to act holds the stock and cards given.
fn dealt_with(cards: &[(&str, &str)]) -> (Value, usize) {
    let (mut snapshot, seat) = dealt();
    let player = &mut snapshot["state"]["players"][seat];
    player["resources"] = json!({"matter": 4, "energy": 4, "biomass": 4, "data": 4});
    let hand = player["hand"].as_array_mut().unwrap();
    for (key, id) in cards {
        let starter = *key == "construct" || *key == "move";
        hand.push(json!({"key": key, "id": id, "starter": starter, "upgraded": false}));
    }
    (snapshot, seat)
}

/// Rules #relic-chains and #round where the recorded games rarely go: Hourglass of
/// Two Suns ends the turn and grants two bonus turns of one card each, once per
/// round; then the round runs to its end. Checked on the JavaScript engine itself,
/// resumed from a dealt table, against this crate.
#[test]
fn hourglass_bonus_turns_and_the_round_end_agree_in_both_engines() {
    let (snapshot, seat) = dealt_with(&[
        ("hourglassOfTwoSuns", "hourglassOfTwoSuns-900"),
        ("hourglassOfTwoSuns", "hourglassOfTwoSuns-901"),
        ("construct", "construct-901"),
        ("construct", "construct-902"),
    ]);
    let mut both = Both::new(&snapshot);
    let turn = |both: &Both| (both.ours.round.active, both.ours.round.limit);

    both.step(
        "Hourglass after no action",
        hourglass("hourglassOfTwoSuns-900"),
    );
    assert_eq!(turn(&both), (seat, Some(1)), "the first bonus turn");
    both.step("the first bonus turn's card", harvester("construct-901"));
    assert_eq!(turn(&both), (seat, Some(1)), "the second bonus turn");
    both.step("the second bonus turn's card", harvester("construct-902"));
    let next = (seat + 1) % 4;
    assert_eq!(turn(&both), (next, None), "then the next faction");

    // The others pass and buy. On the seat's next turn the second Hourglass is not
    // offered: once per round.
    for other in [next, (seat + 2) % 4, (seat + 3) % 4] {
        assert_eq!(both.ours.round.active, other);
        both.step("Pass & buy", command_named("pass"));
        both.step("Finish Buy", command_named("finish_buy"));
    }
    assert_eq!(both.ours.round.active, seat);
    both.step("Pass & buy", command_named("pass"));
    both.step("the round's last Buy", command_named("finish_buy"));
    assert_eq!(both.ours.round.number, 2);
}

/// Rules #relic-chains: passing gives up the bonus turns left.
#[test]
fn passing_gives_up_bonus_turns_in_both_engines() {
    let (snapshot, seat) = dealt_with(&[("hourglassOfTwoSuns", "hourglassOfTwoSuns-900")]);
    let mut both = Both::new(&snapshot);
    both.step("Hourglass", hourglass("hourglassOfTwoSuns-900"));
    both.step("Pass & buy in a bonus turn", command_named("pass"));
    assert_eq!(both.ours.round.bonus_turns, None);
    both.step("Finish Buy", command_named("finish_buy"));
    assert_eq!(both.ours.round.active, (seat + 1) % 4);
}

/// Rules #operations-actions: once every other faction has passed, your turns
/// follow one another until you pass too. Checked on the JavaScript engine itself,
/// resumed from a dealt table where the other three have passed, against this
/// crate.
#[test]
fn the_last_faction_in_operations_takes_its_turns_in_a_row_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("construct", "construct-901"),
        ("construct", "construct-902"),
    ]);
    for other in (0..4).filter(|&s| s != seat) {
        snapshot["state"]["players"][other]["passed"] = json!(true);
    }
    let mut both = Both::new(&snapshot);
    both.step("a Harvester", harvester("construct-901"));
    both.step("End turn", command_named("end_turn"));
    assert_eq!(
        (both.ours.round.active, both.ours.round.actions_taken),
        (seat, 0),
        "the next turn is the same faction's"
    );
    both.step("a Harvester on the next turn", harvester("construct-902"));
    both.step("Pass & buy", command_named("pass"));
    both.step("the round's last Buy", command_named("finish_buy"));
    assert_eq!(both.ours.round.number, 2);
}

/// Rules #resources where the recorded games rarely go: ships, which produce
/// nothing, on every kind of hex, a Shipyard and a Fleet on a moon, raised limits, and production above a limit. Checked on the
/// JavaScript engine itself, resumed from a dealt table with that position set up,
/// against this crate: every faction passes, and the round's end collects the next
/// round's production in both engines.
#[test]
fn production_agrees_in_both_engines() {
    let n = Ruleset::standard().numbers;
    let (mut snapshot, seat) = dealt();
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let planets = state["planets"].clone();
    let clusters = state["clusters"].as_array().unwrap().clone();
    let center = |c: &Value| c["center"].as_str().unwrap().to_string();
    let hexes = |c: &Value| -> Vec<String> {
        c["coords"]
            .as_array()
            .unwrap()
            .iter()
            .map(|h| h.as_str().unwrap().to_string())
            .filter(|h| *h != center(c))
            .collect()
    };
    let world_of = |owner: Option<usize>| {
        clusters
            .iter()
            .find(|c| c["kind"] == "world" && seat_of(&planets[center(c)]["owner"]) == owner)
            .unwrap()
    };
    let (home, rival) = (world_of(Some(seat)), world_of(Some(enemy)));
    let neutral = world_of(None);
    let moon = clusters.iter().find(|c| c["kind"] == "moon").unwrap();
    let (home_hexes, neutral_hexes) = (hexes(home), hexes(neutral));
    let [harvester, shipyard, ..] = home_hexes.iter().map(String::as_str).collect::<Vec<_>>()[..]
    else {
        panic!("a home world has six hexes around its Colony")
    };
    let [taken, shared, explored, ..] =
        neutral_hexes.iter().map(String::as_str).collect::<Vec<_>>()[..]
    else {
        panic!("a neutral world has six hexes around its center")
    };
    let moon = center(moon);
    assert_eq!(planets[&moon]["type"], "moon");
    let resource = |hex: &str| {
        JS_RESOURCES
            .iter()
            .find(|(key, _)| planets[hex]["type"] == *key)
            .map(|(_, r)| *r)
            .unwrap()
    };

    // What each faction should produce, case by case.
    let mut gain = [Resources::FREE; 4];
    let mut add = |seat: usize, hex: &str, amount: u32| {
        *gain[seat].get_mut(resource(hex)) += amount;
    };
    state["fleets"] = json!({});
    let ships = |state: &mut Value,
                 hex: &str,
                 owner: usize,
                 (settler, explorer, fleet): (u32, u32, u32)| {
        state["fleets"][hex][owner.to_string()] =
            json!({"settler": settler, "explorer": explorer, "fleet": fleet});
    };
    let build = |state: &mut Value, hex: &str, owner: usize, upgrade: &str| {
        let site = &mut state["planets"][hex];
        site["owner"] = json!(owner);
        site["upgrade"] = json!(upgrade);
        site["conquest"] = json!(false);
    };
    // Every faction's home Colony.
    for owner in 0..4 {
        add(owner, &center(world_of(Some(owner))), n.hex_yield);
    }
    // A Harvester; a Shipyard's hex, with a Settler and two Fleets on it.
    build(state, harvester, seat, "harvester");
    add(seat, harvester, n.harvester_yield);
    build(state, shipyard, seat, "starbase");
    add(seat, shipyard, n.hex_yield);
    ships(state, shipyard, seat, (1, 0, 2));
    // A Fleet on the rival's Harvester: only the Harvester produces.
    build(state, taken, enemy, "harvester");
    add(enemy, taken, n.harvester_yield);
    ships(state, taken, seat, (0, 0, 1));
    // Two factions' Fleets on one unowned hex: nobody produces there.
    ships(state, shared, seat, (0, 0, 1));
    ships(state, shared, enemy, (0, 0, 1));
    // A Settler on the rival's Colony.
    let rival_colony = center(rival);
    ships(state, &rival_colony, seat, (1, 0, 0));
    // Nothing from an Explorer alone, or from a moon with a Shipyard and a Fleet.
    ships(state, explored, seat, (0, 1, 0));
    build(state, &moon, seat, "starbase");
    ships(state, &moon, seat, (0, 0, 1));

    // The seat holds 5 of each under raised limits of 7; the rival holds a full
    // Matter limit of 4; the others hold nothing, with room for plenty.
    let stock = |r: &Resources| json!({"matter": r.matter, "energy": r.energy, "biomass": r.life, "data": r.data});
    let mut holding = [(Resources::FREE, Resources::each(15)); 4];
    holding[seat] = (Resources::each(5), Resources::each(7));
    holding[enemy] = (
        Resources::FREE.matter(n.starting_limit),
        Resources::each(n.starting_limit),
    );
    for (owner, (held, limits)) in holding.iter().enumerate() {
        state["players"][owner]["resources"] = stock(held);
        state["players"][owner]["resourceLimits"] = stock(limits);
        // No held cards in this fixture: isolate production from the Pass & buy conversion.
        state["players"][owner]["hand"] = json!([]);
    }

    let owned: BTreeSet<String> = state["planets"]
        .as_object()
        .unwrap()
        .iter()
        .filter(|(_, p)| !p["owner"].is_null())
        .map(|(hex, _)| hex.clone())
        .collect();
    let mut expected_owned: BTreeSet<String> =
        (0..4).map(|owner| center(world_of(Some(owner)))).collect();
    expected_owned.extend([harvester, shipyard, taken].map(String::from));
    expected_owned.insert(moon.clone());
    assert_eq!(owned, expected_owned, "only the hexes set up are owned");

    let mut both = Both::new(&snapshot);
    for _ in 0..4 {
        both.step("Pass & buy", command_named("pass"));
        both.step("Finish Buy", command_named("finish_buy"));
    }
    assert_eq!(both.ours.round.number, 2);

    // Both engines agree (Both::step); and this is what the position is for.
    for (owner, (held, limits)) in holding.iter().enumerate() {
        let mut after = Resources::FREE;
        for r in Resource::ALL {
            *after.get_mut(r) = (held.get(r) + gain[owner].get(r)).min(limits.get(r));
        }
        assert_eq!(both.ours.players[owner].resources, after, "seat {owner}");
    }
    assert_eq!(
        both.ours.players[seat].resources.get(resource(harvester)),
        7,
        "the Harvester fills the seat's raised limit, and no more"
    );
    assert!(gain[enemy].matter > 0, "the rival's Colony produces Matter");
    assert_eq!(
        both.ours.players[enemy].resources.matter, n.starting_limit,
        "the rival's Matter, already at its limit, takes none of it"
    );
}

/// Puts a faction's units on a hex of a JavaScript table.
fn put(state: &mut Value, hex: Hex, seat: usize, (settler, explorer, fleet): (u32, u32, u32)) {
    state["fleets"][hex.to_string()][seat.to_string()] =
        json!({"settler": settler, "explorer": explorer, "fleet": fleet});
}

/// Whether a hex of a JavaScript table is on the board, in empty space, with no
/// units and no portal.
fn clear(state: &Value, hex: Hex) -> bool {
    let key = hex.to_string();
    hex.on_board(Ruleset::standard().numbers.board_radius)
        && state["planets"][&key].is_null()
        && state["fleets"][&key].is_null()
        && state["portalLinks"][&key].is_null()
}

/// A hex for a battle on a dealt table, and the neighbour the attackers come from:
/// the first hex in empty space whose neighbours are empty space too.
fn open_space(state: &Value) -> (Hex, Hex) {
    let radius = Ruleset::standard().numbers.board_radius as i32;
    (-radius..=radius)
        .flat_map(|q| (-radius..=radius).map(move |r| Hex::new(q, r)))
        .find(|&hex| clear(state, hex) && hex.neighbours().iter().all(|&n| clear(state, n)))
        .map(|hex| (hex, hex.neighbours()[3]))
        .expect("a dealt table has open space")
}

/// A Move of `units` (Settlers, Explorers, Fleets) from `from` to `to` with `card`.
fn moving_to(
    card: &'static str,
    from: Hex,
    to: Hex,
    (settler, explorer, fleet): (u32, u32, u32),
) -> impl Fn(&Value) -> bool {
    move |a| {
        kind(a) == "move"
            && a["card"] == card
            && a["source"] == from.to_string()
            && a["destination"] == to.to_string()
            && a["units"] == json!({"settler": settler, "explorer": explorer, "fleet": fleet})
    }
}

/// Committing a tactic, by its JavaScript key.
fn committing(tactic: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == "combat_tactic" && a["tactic"] == tactic
}

/// The last battle's ending and decisive victory, once it is over.
fn ended(both: &Both) -> (Outcome, Option<usize>) {
    assert!(both.ours.battle.is_none(), "the battle is over");
    let report = both.ours.last_battle.expect("a battle was fought");
    (report.outcome, report.decisive)
}

const FIRE: &str = "concentratedFire";
const SCREEN: &str = "defensiveScreen";
const FLANK: &str = "flankingManeuver";

/// Leaves a faction of a JavaScript table to draw all but these cards of its battle
/// deck: four left are the four it draws.
fn played(state: &mut Value, seat: usize, cards: &[&str]) {
    state["players"][seat]["battleDiscard"] = json!(cards);
}

/// Rules #combat and #combat-tactics where the recorded games rarely go: the
/// rulebook's worked battle, volley by volley. Your two Fleets attack a Fleet and a
/// Settler, and win a decisive victory.
/// Checked on the JavaScript engine itself, resumed from a dealt table with that
/// position set up, against this crate.
#[test]
fn the_rulebooks_worked_battle_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    put(state, from, seat, (0, 0, 2));
    put(state, hex, enemy, (1, 0, 1));
    played(state, seat, &[SCREEN, SCREEN]);
    played(state, enemy, &[FIRE, SCREEN]);
    let mut both = Both::new(&snapshot);
    both.step(
        "two Fleets attack a Fleet and a Settler",
        moving_to("move-900", from, hex, (0, 0, 2)),
    );
    for (attacker, defender) in [(FIRE, SCREEN), (FLANK, FIRE), (FIRE, FLANK)] {
        both.step("the attacker commits", committing(attacker));
        both.step("the defender commits", committing(defender));
    }
    assert_eq!(ended(&both), (Outcome::AttackerWon, Some(seat)));
    assert_eq!(both.ours.players[seat].combat_victories, 1);
    assert_eq!(
        both.ours.round.active, enemy,
        "the Move's turn ends after it"
    );
}

/// Rules #combat where the recorded games rarely go: attackers that survive the last
/// volley beside surviving defenders retreat to where they came from, or with
/// nowhere to go are destroyed, which is the defenders' decisive victory.
#[test]
fn retreats_agree_in_both_engines() {
    // A Fleet against a Fleet: two Screens, then two Flanks: both survive.
    let fight = |both: &mut Both| {
        for (attacker, defender) in [(SCREEN, SCREEN), (SCREEN, SCREEN), (FLANK, FLANK)] {
            both.step("the attacker commits", committing(attacker));
            both.step("the defender commits", committing(defender));
        }
    };
    for blocked in [false, true] {
        let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
        let enemy = (seat + 1) % 4;
        let state = &mut snapshot["state"];
        let (hex, from) = open_space(state);
        put(state, from, seat, (0, 0, 1));
        put(state, hex, enemy, (0, 0, 1));
        played(state, seat, &[FIRE, FIRE]);
        played(state, enemy, &[FIRE, FIRE]);
        if blocked {
            // Enemy Explorers on every neighbour, the attackers' own hex included.
            for near in hex.neighbours() {
                put(state, near, enemy, (0, 1, 0));
            }
        }
        let mut both = Both::new(&snapshot);
        both.step(
            "a Fleet attacks a Fleet",
            moving_to("move-900", from, hex, (0, 0, 1)),
        );
        fight(&mut both);
        if blocked {
            assert_eq!(ended(&both), (Outcome::Destroyed, Some(enemy)));
        } else {
            assert_eq!(ended(&both), (Outcome::Retreated(from), None));
        }
    }
}

/// Rules #destroyed-shipyards where the recorded games rarely go: two Fleets attack a
/// Shipyard on a moon, which fights back until it is destroyed and its hex's owner
/// cleared.
#[test]
fn a_destroyed_shipyard_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let moon: Hex = state["clusters"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["kind"] == "moon")
        .map(|c| c["center"].as_str().unwrap().parse().unwrap())
        .find(|&moon: &Hex| moon.neighbours().iter().any(|&n| clear(state, n)))
        .expect("a moon beside empty space");
    let from = moon
        .neighbours()
        .into_iter()
        .find(|&n| clear(state, n))
        .unwrap();
    let site = &mut state["planets"][moon.to_string()];
    site["owner"] = json!(enemy);
    site["upgrade"] = json!("starbase");
    site["conquest"] = json!(false);
    put(state, from, seat, (0, 0, 2));
    let mut both = Both::new(&snapshot);
    both.step(
        "two Fleets attack a Shipyard",
        moving_to("move-900", from, moon, (0, 0, 2)),
    );
    for _ in 0..2 {
        both.step("the attacker commits", committing(FIRE));
        both.step("the Shipyard's owner commits", committing(SCREEN));
    }
    assert_eq!(ended(&both), (Outcome::AttackerWon, None));
    assert_eq!(both.ours.site(moon).unwrap().owner, None);
}

/// Rules #explorer-escape where the recorded games rarely go: a defender pays
/// Energy for one of its two Explorers to escape, and loses the rest; with an
/// Explorer escaped, the victory is not decisive.
#[test]
fn explorer_escapes_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    put(state, from, seat, (0, 0, 3));
    put(state, hex, enemy, (0, 2, 1));
    state["players"][enemy]["resources"]["energy"] = json!(1);
    let mut both = Both::new(&snapshot);
    both.step(
        "three Fleets attack",
        moving_to("move-900", from, hex, (0, 0, 3)),
    );
    let to = hex.neighbours()[0];
    both.step("the defender's Explorer escapes", move |a| {
        kind(a) == "combat_escape" && a["destination"] == to.to_string() && a["amount"] == 1
    });
    assert_eq!(both.ours.players[enemy].resources.energy, 0);
    both.step("the attacker commits", committing(FIRE));
    both.step("the defender commits", committing(SCREEN));
    assert_eq!(ended(&both), (Outcome::AttackerWon, None));
}

/// Rules #military-deck and the military cards where the recorded games rarely go:
/// a faction that owns Phase Lance and Victory Doctrine draws them as tactics. The
/// Lance's hits pierce a Screen; Victory Doctrine scores its Prestige in a decisive
/// victory.
#[test]
fn military_tactics_agree_in_both_engines() {
    for (tactic, defender) in [("phaseLance", SCREEN), ("victoryDoctrine", FIRE)] {
        let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
        let enemy = (seat + 1) % 4;
        let state = &mut snapshot["state"];
        state["players"][seat]["military"] = json!([
            {"key": "phaseLance", "id": "phaseLance-900"},
            {"key": "victoryDoctrine", "id": "victoryDoctrine-900"},
        ]);
        played(state, seat, &[FIRE, FIRE, SCREEN, SCREEN]);
        let (hex, from) = open_space(state);
        put(state, from, seat, (0, 0, 2));
        put(state, hex, enemy, (0, 0, 1));
        let mut both = Both::new(&snapshot);
        both.step(
            "two Fleets attack a Fleet",
            moving_to("move-900", from, hex, (0, 0, 2)),
        );
        both.step("the attacker commits", committing(tactic));
        both.step("the defender commits", committing(defender));
        assert_eq!(ended(&both), (Outcome::AttackerWon, Some(seat)));
        let doctrine = Ruleset::standard()
            .tactic(TacticKind::VictoryDoctrine)
            .prestige;
        let scored = if tactic == "victoryDoctrine" {
            doctrine
        } else {
            0
        };
        assert_eq!(both.ours.players[seat].card_prestige, scored, "{tactic}");
    }
}

/// A faction's home world on a dealt table: its center and its other six hexes.
fn home_world(state: &Value, seat: usize) -> (Hex, Vec<Hex>) {
    let cluster = state["clusters"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| {
            c["kind"] == "world"
                && seat_of(&state["planets"][c["center"].as_str().unwrap()]["owner"]) == Some(seat)
        })
        .expect("every faction starts with a home world");
    let center: Hex = cluster["center"].as_str().unwrap().parse().unwrap();
    let others = cluster["coords"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c.as_str().unwrap().parse().unwrap())
        .filter(|&hex| hex != center)
        .collect();
    (center, others)
}

/// A Construct order of `what` (`fleet`, `harvester`, ...) on a hex with `card`.
fn building(card: &'static str, what: &'static str, hex: Hex) -> impl Fn(&Value) -> bool {
    move |a| {
        kind(a) == "build"
            && a["card"] == card
            && a["kind"] == what
            && a["coord"] == hex.to_string()
    }
}

/// Rules #combat: a Construct that starts a battle counts as one action once the
/// battle is over, and the turn goes on. Checked on the JavaScript engine itself,
/// resumed from a dealt table where an enemy Settler sits on the seat's Shipyard,
/// against this crate.
#[test]
fn after_a_constructs_battle_the_turn_goes_on_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("construct", "construct-901"),
        ("construct", "construct-902"),
    ]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (_, hexes) = home_world(state, seat);
    let (yard, harvester) = (hexes[0], hexes[1]);
    let site = &mut state["planets"][yard.to_string()];
    site["owner"] = json!(seat);
    site["upgrade"] = json!("starbase");
    site["conquest"] = json!(false);
    put(state, yard, enemy, (1, 0, 0));
    let mut both = Both::new(&snapshot);
    both.step(
        "commission a Fleet beside an enemy Settler",
        building("construct-901", "fleet", yard),
    );
    both.step("the attacker commits", committing(FIRE));
    both.step("the defender commits", committing(SCREEN));
    assert_eq!(ended(&both), (Outcome::AttackerWon, None));
    assert_eq!(
        (both.ours.round.active, both.ours.round.actions_taken),
        (seat, 1),
        "one action taken, and the turn goes on"
    );
    both.step(
        "a Harvester on the same turn",
        building("construct-902", "harvester", harvester),
    );
    assert_eq!(both.ours.round.actions_taken, 2);
}

/// Rules #building and #combat: enemy ships on the hex attack a Shipyard built
/// there at once, and it defends with the builder's units there; the Construct
/// counts as one action once the battle is over, and the turn goes on. Checked on
/// the JavaScript engine itself, resumed from a dealt table where an enemy Fleet
/// sits on an empty hex of the seat's home world, against this crate: once with
/// the seat's own Fleet there too, which with the Shipyard destroys the attacker,
/// and once with the Shipyard alone, when both pieces are destroyed.
#[test]
fn a_shipyard_built_beside_enemy_ships_is_attacked_in_both_engines() {
    for defended in [true, false] {
        let (mut snapshot, seat) = dealt_with(&[
            ("construct", "construct-901"),
            ("construct", "construct-902"),
        ]);
        let enemy = (seat + 1) % 4;
        let state = &mut snapshot["state"];
        let (_, hexes) = home_world(state, seat);
        let (yard, harvester) = (hexes[0], hexes[1]);
        put(state, yard, enemy, (0, 0, 1));
        if defended {
            put(state, yard, seat, (0, 0, 1));
        }
        let mut both = Both::new(&snapshot);
        both.step(
            "a Shipyard beside an enemy Fleet",
            building("construct-901", "starbase", yard),
        );
        let battle = both.ours.battle();
        assert_eq!(
            (battle.attacker.seat, battle.defender.seat),
            (enemy, seat),
            "the enemy Fleet attacks the new Shipyard"
        );
        if defended {
            // 3 hits on the seat's Fleet; 3 x 2 destroy the enemy Fleet.
            both.step("the enemy Fleet commits", committing(FIRE));
            both.step("the Shipyard's owner commits", committing(FIRE));
            assert_eq!(ended(&both), (Outcome::AttackersGone, Some(seat)));
            assert_eq!(both.ours.site(yard).unwrap().owner, Some(seat));
        } else {
            // The Shipyard survives two volleys of Screens.
            for _ in 0..2 {
                both.step("the enemy Fleet commits", committing(SCREEN));
                both.step("the Shipyard's owner commits", committing(SCREEN));
            }
            assert_eq!(both.ours.site(yard).unwrap().owner, Some(seat));
            // Three hits each destroy both.
            both.step("the enemy Fleet commits fire", committing(FIRE));
            both.step("the Shipyard's owner commits fire", committing(FIRE));
            assert_eq!(ended(&both), (Outcome::AttackersGone, None));
            let site = both.ours.site(yard).unwrap();
            assert_eq!((site.owner, site.building), (None, None));
        }
        assert_eq!(
            (both.ours.round.active, both.ours.round.actions_taken),
            (seat, 1),
            "one action taken, and the turn goes on"
        );
        both.step(
            "a Harvester on the same turn",
            building("construct-902", "harvester", harvester),
        );
    }
}

/// Rules #combat: all your units on the hex attack, not only those the Move took.
/// Checked on the JavaScript engine itself, resumed from a dealt table where two of
/// the seat's Fleets share a hex with an enemy Fleet and one stays with a Move that
/// has no movement, against this crate.
#[test]
fn every_unit_on_the_hex_attacks_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (hex, _) = open_space(state);
    put(state, hex, seat, (0, 0, 2));
    put(state, hex, enemy, (0, 0, 1));
    let mut both = Both::new(&snapshot);
    both.step(
        "one Fleet stays",
        moving_to("move-900", hex, hex, (0, 0, 1)),
    );
    let fleets = both.ours.battle().attacker.pieces.len();
    assert_eq!(fleets, 2, "both Fleets attack");
    for _ in 0..2 {
        both.step("the attacker commits", committing(FIRE));
        both.step("the defender commits", committing(SCREEN));
    }
    assert_eq!(ended(&both), (Outcome::AttackerWon, Some(seat)));
}

/// Rules #combat: if more than one other faction is on the hex, only one defends:
/// the earliest seat with units there. Checked on the JavaScript engine itself,
/// resumed from a dealt table where two other factions' Fleets share the hex the
/// seat attacks, against this crate.
#[test]
fn only_one_faction_defends_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
    let others = [(seat + 1) % 4, (seat + 2) % 4];
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    put(state, from, seat, (0, 0, 2));
    for other in others {
        put(state, hex, other, (0, 0, 1));
    }
    let mut both = Both::new(&snapshot);
    both.step(
        "two Fleets attack",
        moving_to("move-900", from, hex, (0, 0, 2)),
    );
    let defender = *others.iter().min().unwrap();
    assert_eq!(both.ours.battle().defender.seat, defender);
    for _ in 0..2 {
        both.step("the attacker commits", committing(FIRE));
        both.step("the defender commits", committing(SCREEN));
    }
    assert_eq!(ended(&both), (Outcome::AttackerWon, Some(seat)));
    let bystander = *others.iter().max().unwrap();
    assert_eq!(both.ours.units(hex, bystander).fleet, 1, "untouched");
}

/// Rules #combat: attackers that cannot retreat where they came from take the first
/// open hex going anticlockwise round the battle hex, from the one to its right.
/// Checked on the JavaScript engine itself, resumed from a dealt table where the
/// attackers' own hex and the hex to the right of the battle are taken, against
/// this crate.
#[test]
fn a_retreat_goes_anticlockwise_from_the_right_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    let [right, upper_right, ..] = hex.neighbours();
    put(state, from, seat, (0, 0, 1));
    put(state, hex, enemy, (0, 0, 1));
    played(state, seat, &[FIRE, FIRE]);
    played(state, enemy, &[FIRE, FIRE]);
    for taken in [from, right] {
        put(state, taken, enemy, (0, 1, 0));
    }
    let mut both = Both::new(&snapshot);
    both.step(
        "a Fleet attacks a Fleet",
        moving_to("move-900", from, hex, (0, 0, 1)),
    );
    for (attacker, defender) in [(SCREEN, SCREEN), (SCREEN, SCREEN), (FLANK, FLANK)] {
        both.step("the attacker commits", committing(attacker));
        both.step("the defender commits", committing(defender));
    }
    assert_eq!(ended(&both), (Outcome::Retreated(upper_right), None));
}

/// Rules #movement and #explorer-escape: an escape is not a Move, but it still
/// surveys a world or moon it reaches. Checked on the JavaScript engine itself,
/// resumed from a dealt table where an Explorer escapes onto a moon nobody has
/// surveyed, against this crate.
#[test]
fn an_escape_surveys_a_moon_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    // A moon nobody has surveyed, with open space beside it.
    let (moon, cluster) = state["clusters"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .filter(|(_, c)| c["kind"] == "moon" && c["revealedBy"] == json!([]))
        .map(|(i, c)| (c["center"].as_str().unwrap().parse::<Hex>().unwrap(), i))
        .find(|&(moon, _)| moon.neighbours().iter().any(|&n| clear(state, n)))
        .expect("an unsurveyed moon beside open space");
    let hex = moon
        .neighbours()
        .into_iter()
        .find(|&n| {
            clear(state, n) && n.neighbours().iter().filter(|&&m| clear(state, m)).count() >= 2
        })
        .unwrap();
    let from = hex
        .neighbours()
        .into_iter()
        .find(|&n| clear(state, n))
        .unwrap();
    put(state, from, seat, (0, 0, 3));
    put(state, hex, enemy, (0, 1, 1));
    state["players"][enemy]["resources"]["energy"] = json!(1);
    let mut both = Both::new(&snapshot);
    both.step(
        "three Fleets attack",
        moving_to("move-900", from, hex, (0, 0, 3)),
    );
    both.step("the defender's Explorer escapes onto the moon", move |a| {
        kind(a) == "combat_escape" && a["destination"] == moon.to_string()
    });
    assert_eq!(both.ours.clusters[cluster].surveyed_by, [0, 1, 2, 3]);
}

/// A battle relic of this ability (`combat_relic`).
fn battle_relic(ability: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == "combat_relic" && a["ability"] == ability
}

/// The first hex of a dealt table in empty space, away from `hex` by `distance`
/// steps, with no units and no portal.
fn clear_at(state: &Value, hex: Hex, distance: u32) -> Hex {
    let radius = Ruleset::standard().numbers.board_radius as i32;
    (-radius..=radius)
        .flat_map(|q| (-radius..=radius).map(move |r| Hex::new(q, r)))
        .find(|&far| far.distance(hex) == distance && clear(state, far))
        .expect("a dealt table has open space")
}

/// The units of a JavaScript command, (Settlers, Explorers, Fleets).
fn units_are(a: &Value, (settler, explorer, fleet): (u32, u32, u32)) -> bool {
    a["units"] == json!({"settler": settler, "explorer": explorer, "fleet": fleet})
}

/// Rules #relic-timing, #alien-relics and #relic-targeting where the recorded games
/// never go: the opening window. Two Fleets attack a Settler and two Fleets. The
/// attacker takes a Fleet with Crown of the Usurper and a Concentrated Fire with
/// Eclipse Regalia, and has nothing left to play; the defender summons a Fleet from
/// three hexes away with Horizon Sail; then the battle is fought out. Checked on the
/// JavaScript engine itself, resumed from a dealt table, against this crate.
#[test]
fn opening_relics_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("move", "move-900"),
        ("crownOfTheUsurper", "crownOfTheUsurper-900"),
        ("eclipseRegalia", "eclipseRegalia-900"),
    ]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    put(state, from, seat, (0, 0, 2));
    put(state, hex, enemy, (1, 0, 2));
    let far = clear_at(state, hex, 3);
    put(state, far, enemy, (0, 0, 1));
    let hand = state["players"][enemy]["hand"].as_array_mut().unwrap();
    hand.push(js_card("horizonSail", "horizonSail-900"));
    let mut both = Both::new(&snapshot);
    both.step(
        "two Fleets attack",
        moving_to("move-900", from, hex, (0, 0, 2)),
    );
    assert_eq!(both.ours.battle().stage, Stage::Opening);
    both.step("Crown of the Usurper", battle_relic("crown"));
    assert_eq!(both.ours.units(hex, seat).fleet, 3);
    both.step("Eclipse Regalia", battle_relic("eclipse"));
    assert_eq!(both.ours.battle_actor(), Some(seat), "it must take a card");
    both.step("taking a Concentrated Fire", |a| {
        kind(a) == "combat_take" && a["tactic"] == FIRE
    });
    assert_eq!(
        both.ours.battle_actor(),
        Some(enemy),
        "the attacker is done"
    );
    both.step("Horizon Sail in defense", move |a| {
        battle_relic("horizon")(a) && a["source"] == far.to_string() && units_are(a, (0, 0, 1))
    });
    assert_eq!(both.ours.battle().stage, Stage::Volleys);
    assert_eq!(
        both.ours.units(hex, enemy),
        Units {
            settler: 1,
            explorer: 0,
            fleet: 2
        }
    );
    while both.ours.battle.is_some() {
        both.step("a tactic", |a| kind(a) == "combat_tactic");
    }
    let played = |seat: usize| ids_of(&both.ours.players[seat].in_play);
    assert!(played(seat).contains(&"crownOfTheUsurper-900".to_string()));
    assert!(played(enemy).contains(&"horizonSail-900".to_string()));
}

fn ids_of(cards: &[HeldCard]) -> Vec<String> {
    cards.iter().map(|h| h.id.clone()).collect()
}

/// Rules #relic-timing where the recorded games never go: a Fleet taken with Crown of
/// the Usurper that was the enemy's last unit ends the battle once both opening
/// windows close, without a volley, and taking it earns no Prestige. The defender,
/// holding Horizon Sail, carries on instead of playing it, and keeps it.
#[test]
fn a_crown_that_takes_the_last_enemy_unit_ends_the_battle_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("move", "move-900"),
        ("crownOfTheUsurper", "crownOfTheUsurper-900"),
    ]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    put(state, from, seat, (0, 0, 1));
    put(state, hex, enemy, (0, 0, 1));
    let far = clear_at(state, hex, 2);
    put(state, far, enemy, (0, 0, 1));
    let hand = state["players"][enemy]["hand"].as_array_mut().unwrap();
    hand.push(js_card("horizonSail", "horizonSail-900"));
    let mut both = Both::new(&snapshot);
    both.step(
        "a Fleet attacks",
        moving_to("move-900", from, hex, (0, 0, 1)),
    );
    both.step("Crown of the Usurper", battle_relic("crown"));
    both.step("the defender carries on", command_named("combat_continue"));
    assert_eq!(ended(&both), (Outcome::AttackerWon, None));
    assert_eq!(both.ours.units(hex, seat).fleet, 2);
    assert_eq!(both.ours.players[seat].combat_victories, 0);
    assert!(ids_of(&both.ours.players[enemy].hand).contains(&"horizonSail-900".to_string()));
}

/// Rules #relic-timing where the recorded games never go: after Crown of the Usurper,
/// a decisive victory needs a Fleet among the enemy units that remain. Two Fleets
/// take a Settler's escort and destroy the Settler: no decisive victory.
#[test]
fn after_a_crown_a_decisive_victory_needs_a_remaining_fleet_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("move", "move-900"),
        ("crownOfTheUsurper", "crownOfTheUsurper-900"),
    ]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    put(state, from, seat, (0, 0, 2));
    put(state, hex, enemy, (1, 0, 1));
    let mut both = Both::new(&snapshot);
    both.step(
        "two Fleets attack",
        moving_to("move-900", from, hex, (0, 0, 2)),
    );
    both.step("Crown of the Usurper", battle_relic("crown"));
    both.step("the attacker commits", committing(FIRE));
    both.step("the defender commits", committing(FIRE));
    assert_eq!(ended(&both), (Outcome::AttackerWon, None));
    assert_eq!(both.ours.players[seat].combat_victories, 0);
}

/// Rules #relic-timing and #alien-relics where the recorded games never go: the
/// volley relics. Three Fleets that own Victory Doctrine attack three. The attacker
/// plays The Silent Hour and Victory Doctrine, so it takes no damage; recovers
/// Victory Doctrine with War-Song of the Hollow Stars and plays it again; and wins a
/// decisive victory that scores the Doctrine twice.
#[test]
fn volley_relics_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("move", "move-900"),
        ("warSongOfHollowStars", "warSongOfHollowStars-900"),
        ("theSilentHour", "theSilentHour-900"),
    ]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    state["players"][seat]["military"] = json!([js_card("victoryDoctrine", "victoryDoctrine-900")]);
    played(state, seat, &[FIRE, FIRE, SCREEN]);
    let (hex, from) = open_space(state);
    put(state, from, seat, (0, 0, 3));
    put(state, hex, enemy, (0, 0, 3));
    // Horizon Sail reinforces only a defender: the attacker's Fleet in reach stays.
    let near = clear_at(state, hex, 2);
    put(state, near, seat, (0, 0, 1));
    let hand = state["players"][seat]["hand"].as_array_mut().unwrap();
    hand.push(js_card("horizonSail", "horizonSail-900"));
    let mut both = Both::new(&snapshot);
    let before = both.ours.prestige(seat);
    both.step(
        "three Fleets attack",
        moving_to("move-900", from, hex, (0, 0, 3)),
    );
    const DOCTRINE: &str = "victoryDoctrine";
    both.step("The Silent Hour", battle_relic("silent"));
    both.step("the attacker commits", committing(DOCTRINE));
    both.step("the defender commits", committing(SCREEN));
    assert_eq!(
        both.ours
            .battle()
            .attacker
            .pieces
            .iter()
            .map(|p| p.damage)
            .sum::<u32>(),
        0
    );
    both.step("War-Song of the Hollow Stars", |a| {
        battle_relic("warsong")(a) && a["tactic"] == DOCTRINE
    });
    both.step("the attacker commits again", committing(DOCTRINE));
    both.step("the defender commits", committing(SCREEN));
    assert_eq!(ended(&both), (Outcome::AttackerWon, Some(seat)));
    let n = Ruleset::standard().numbers;
    let doctrine = Ruleset::standard()
        .tactic(TacticKind::VictoryDoctrine)
        .prestige;
    assert_eq!(
        both.ours.prestige(seat),
        before + n.victory_prestige + 2 * doctrine
    );
}

/// Rules #relic-timing and #relic-purchases where the recorded games never go: the
/// after-battle window. Three Fleets attack two defending Fleets and a Settler and
/// destroy them for two Fleets of their own. The defender, holding Phoenix Crucible,
/// rebuilds a Fleet and the Settler at its Shipyard on its home world, or skips the
/// recovery and keeps the card; or the attacker, holding it, rebuilds one of the
/// Fleets it lost, never one that survived.
#[test]
fn phoenix_crucible_agrees_in_both_engines() {
    for (attacker_keeps, rebuilt) in [
        (false, Some((1, 0, 1))),
        (false, None),
        (true, Some((0, 0, 1))),
    ] {
        let (mut snapshot, seat) = dealt_with(&[("move", "move-900")]);
        let enemy = (seat + 1) % 4;
        let keeper = if attacker_keeps { seat } else { enemy };
        let state = &mut snapshot["state"];
        let (hex, from) = open_space(state);
        put(state, from, seat, (0, 0, 3));
        put(state, hex, enemy, (1, 0, 2));
        let (_, hexes) = home_world(state, keeper);
        let yard = hexes[0];
        shipyard_at(state, yard, keeper);
        let hand = state["players"][keeper]["hand"].as_array_mut().unwrap();
        hand.push(js_card("phoenixCrucible", "phoenixCrucible-900"));
        let mut both = Both::new(&snapshot);
        both.step(
            "three Fleets attack",
            moving_to("move-900", from, hex, (0, 0, 3)),
        );
        while both.ours.battle().stage != Stage::Aftermath {
            both.step("a tactic", |a| kind(a) == "combat_tactic");
        }
        assert_eq!(both.ours.battle_actor(), Some(keeper));
        let at = both.ours.units(yard, keeper);
        match rebuilt {
            None => {
                both.step("Skip recovery", command_named("combat_continue"));
                assert_eq!(both.ours.units(yard, keeper), at);
            }
            Some(units) => {
                both.step("Phoenix Crucible", move |a| {
                    battle_relic("phoenix")(a)
                        && a["destination"] == yard.to_string()
                        && units_are(a, units)
                });
                let after = both.ours.units(yard, keeper);
                assert_eq!(
                    (after.settler, after.fleet),
                    (at.settler + units.0, at.fleet + units.2)
                );
            }
        }
        assert!(both.ours.battle.is_none());
    }
}

/// Rules #alien-relics where the recorded games never go: the ships Phoenix Crucible
/// rebuilds are those destroyed fighting on its side. A Settler takes one of two
/// Fleets with Crown of the Usurper, which is destroyed fighting for it; then two
/// Fleets take one of two and destroy the other, and the defender rebuilds one.
#[test]
fn phoenix_crucible_counts_the_ships_destroyed_on_its_side_in_both_engines() {
    for attacker_holds_it in [true, false] {
        let (mut snapshot, seat) = dealt_with(&[
            ("move", "move-900"),
            ("crownOfTheUsurper", "crownOfTheUsurper-900"),
        ]);
        let enemy = (seat + 1) % 4;
        let keeper = if attacker_holds_it { seat } else { enemy };
        let state = &mut snapshot["state"];
        let (hex, near) = open_space(state);
        // A Settler alone cannot enter the hex, so it is there already and stays.
        let (from, attackers) = if attacker_holds_it {
            (hex, (1, 0, 0))
        } else {
            (near, (0, 0, 2))
        };
        put(state, from, seat, attackers);
        put(state, hex, enemy, (0, 0, 2));
        let (_, hexes) = home_world(state, keeper);
        shipyard_at(state, hexes[0], keeper);
        let hand = state["players"][keeper]["hand"].as_array_mut().unwrap();
        hand.push(js_card("phoenixCrucible", "phoenixCrucible-900"));
        let mut both = Both::new(&snapshot);
        both.step("the attack", moving_to("move-900", from, hex, attackers));
        both.step("Crown of the Usurper", battle_relic("crown"));
        while both.ours.battle().stage != Stage::Aftermath {
            both.step("Concentrated Fire", committing(FIRE));
        }
        assert_eq!(both.ours.battle_actor(), Some(keeper));
        both.step("Phoenix Crucible", |a| {
            battle_relic("phoenix")(a) && units_are(a, (0, 0, 1))
        });
        assert!(both.ours.battle.is_none());
    }
}

/// Rules #victory and #victory-target where the recorded games rarely go: a round
/// ends with seats 1 and 3 past the table's own target on the same Prestige, and the
/// tie goes to the most Colonies, then the most stored resources, then the earliest
/// seat. Each table plays to a different target. Checked on the JavaScript engine
/// itself, resumed from a dealt table, against this crate, through every faction's
/// pass and Buy to the game's end.
#[test]
fn ties_at_the_game_end_agree_in_both_engines() {
    let rivals = [1, 3];
    for (target, colonies, stored, winner) in [
        (20, [1, 2], [6, 0], 3),
        (40, [1, 1], [2, 3], 3),
        (30, [2, 2], [4, 4], 1),
    ] {
        let (mut snapshot, _) = dealt_with(&[]);
        let state = &mut snapshot["state"];
        state["victoryTarget"] = json!(target);
        stock(state, 0, 15);
        let mut free: Vec<String> = state["clusters"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|c| c["kind"] == "world")
            .map(|c| c["center"].as_str().unwrap().to_string())
            .filter(|center| state["planets"][center]["owner"].is_null())
            .collect();
        let colony_prestige = Ruleset::standard().numbers.colony_prestige;
        for (i, rival) in rivals.into_iter().enumerate() {
            // Every faction starts with one Colony.
            for _ in 1..colonies[i] {
                let planet = &mut state["planets"][free.pop().unwrap()];
                planet["owner"] = json!(rival);
                planet["originalFounder"] = json!(rival);
                planet["hasColony"] = json!(true);
                planet["conquest"] = json!(false);
            }
            let player = &mut state["players"][rival];
            player["cardPrestige"] = json!(target + 2 - colony_prestige * colonies[i]);
            player["resources"]["data"] = json!(stored[i]);
        }
        let mut both = Both::new(&snapshot);
        assert_eq!(both.ours.target, target);
        for _ in 0..4 {
            assert!(!both.ours.game_over());
            both.step("Pass & buy", command_named("pass"));
            both.step("Finish Buy", command_named("finish_buy"));
        }
        assert_eq!(both.ours.winner, Some(winner), "target {target}");
        assert_eq!(both.ours.prestige(1), both.ours.prestige(3));
        assert_eq!(both.ours.round.number, 1, "no round follows");
    }
}

/// Rules #victory where the recorded games never go: Genesis Charter scores its
/// Prestige for a Colony it captures, as for one it founds. Checked on the
/// JavaScript engine itself, resumed from a dealt table where a Settler and a Fleet
/// stand on a Colony another faction founded, against this crate.
#[test]
fn genesis_charter_scores_for_a_capture_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("genesisCharter", "genesisCharter-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let center: Hex = state["clusters"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["kind"] == "world")
        .map(|c| c["center"].as_str().unwrap())
        .find(|center| state["planets"][center]["owner"].is_null())
        .expect("a neutral world")
        .parse()
        .unwrap();
    let site = &mut state["planets"][center.to_string()];
    site["owner"] = json!(enemy);
    site["originalFounder"] = json!(enemy);
    site["hasColony"] = json!(true);
    site["conquest"] = json!(false);
    put(state, center, seat, (1, 0, 1));
    let mut both = Both::new(&snapshot);
    let before = both.ours.prestige(seat);
    both.step("Genesis Charter captures", move |a| {
        kind(a) == "colonize"
            && a["card"] == "genesisCharter-900"
            && a["coord"] == center.to_string()
    });
    let rules = Ruleset::standard();
    let Gives::Colonize { prestige, .. } = rules.design(DesignKind::GenesisCharter).gives else {
        panic!("Genesis Charter colonizes")
    };
    assert_eq!(both.ours.site(center).unwrap().owner, Some(seat));
    assert_eq!(
        both.ours.prestige(seat),
        before + rules.numbers.colony_prestige + prestige
    );
}

/// A JavaScript card object, as `makeCard` writes one.
fn js_card(key: &str, id: &str) -> Value {
    json!({"key": key, "id": id, "starter": false, "upgraded": false})
}

/// Gives every faction of a JavaScript table `held` of each resource under limits
/// of `limits`.
fn stock(state: &mut Value, held: u32, limits: u32) {
    for player in state["players"].as_array_mut().unwrap() {
        player["resources"] =
            json!({"matter": held, "energy": held, "biomass": held, "data": held});
        player["resourceLimits"] =
            json!({"matter": limits, "energy": limits, "biomass": limits, "data": limits});
    }
}

/// Buying the market card of this JavaScript key.
fn buying(key: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == "buy" && a["source"] == "market" && a["key"] == key
}

/// A deal on one card, of a kind, with one more field equal to `value`.
fn dealing(
    what: &'static str,
    card: &'static str,
    field: &'static str,
    value: Value,
) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == what && a["card"] == card && a[field] == value
}

/// A bank exchange of one resource for another, by JavaScript key.
fn banking(give: &'static str, get: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == "bank_trade" && a["giveType"] == give && a["getType"] == get
}

/// A relic's command, by its JavaScript ability.
fn relic_named(ability: &'static str) -> impl Fn(&Value) -> bool {
    move |a| kind(a) == "relic" && a["ability"] == ability
}

/// An upgraded starter, as `upgradeStarter` leaves it.
fn starter(key: &str, id: &str, level: u32) -> Value {
    json!({"key": key, "id": id, "starter": true, "upgraded": true, "level": level})
}

/// Makes a hex of a dealt table the seat's Shipyard.
fn shipyard_at(state: &mut Value, hex: Hex, seat: usize) {
    let site = &mut state["planets"][hex.to_string()];
    site["owner"] = json!(seat);
    site["upgrade"] = json!("starbase");
    site["conquest"] = json!(false);
}

/// Rules #construct-two-builds and #construct-three-draw where the recorded games
/// never go: Construct II builds twice as one action, with a conversion between;
/// Construct III draws after its first build, and may finish after it; and played
/// only to draw, it draws one. Checked on the JavaScript engine itself, resumed from
/// a dealt table, against this crate.
#[test]
fn construct_two_and_three_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("construct", "construct-901")]);
    let state = &mut snapshot["state"];
    let hand = state["players"][seat]["hand"].as_array_mut().unwrap();
    hand.push(starter("construct", "construct-902", 2));
    hand.push(starter("construct", "construct-903", 3));
    hand.push(starter("construct", "construct-904", 3));
    stock(state, 8, 15);
    let (_, hexes) = home_world(state, seat);
    let (yard, harvester) = (hexes[0], hexes[1]);
    shipyard_at(state, yard, seat);
    let mut both = Both::new(&snapshot);
    both.step(
        "Construct II's first build",
        building("construct-902", "fleet", yard),
    );
    assert_eq!(
        both.ours.pending_build,
        Some((seat, "construct-902".into()))
    );
    both.step("a conversion between builds", |a| {
        kind(a) == "resource" && a["card"] == "construct-901"
    });
    both.step("the second build", |a| {
        kind(a) == "second_build" && a["kind"] == "harvester" && a["coord"] == harvester.to_string()
    });
    assert_eq!(
        both.ours.round.actions_taken, 1,
        "both builds are one action"
    );
    both.step(
        "Construct III's first build, then its draw",
        building("construct-903", "fleet", yard),
    );
    both.step("finishing after one", command_named("finish_construct"));
    both.step("Construct III only to draw", |a| {
        kind(a) == "construct_draw" && a["card"] == "construct-904"
    });
    assert_eq!(both.ours.round.actions_taken, 3);
}

/// Rules #relic-capacity: while a Prismatic Reservoir is drafted, play waits, and
/// nobody converts, trades with the bank or discards. Checked on the JavaScript
/// engine itself, resumed from a dealt table where every faction could, against
/// this crate.
#[test]
fn a_reservoir_draft_pauses_free_actions_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("move", "move-900"),
        ("prismaticReservoir", "prismaticReservoir-900"),
    ]);
    stock(&mut snapshot["state"], 8, 15);
    snapshot["state"]["players"][seat]["resourceLimits"]["data"] = json!(12);
    let mut both = Both::new(&snapshot);
    let free = |both: &Both, other: usize| {
        let js = both.js.legal_actions(other);
        let ours = both.ours.legal_actions(other);
        (js.is_empty(), ours.is_empty())
    };
    let others = (1..4).map(|n| (seat + n) % 4);
    for other in others.clone() {
        assert_eq!(
            free(&both, other),
            (false, false),
            "seat {other} may convert or bank"
        );
    }
    both.step("Prismatic Reservoir", relic_named("reservoir"));
    for other in others.clone() {
        assert_eq!(free(&both, other), (true, true), "seat {other} waits");
    }
    let drafting = both.js.legal_actions(seat);
    assert!(drafting.iter().all(|a| kind(a).starts_with("relic_")));
    both.step("cancelled", command_named("relic_cancel"));
    for other in others {
        assert_eq!(free(&both, other), (false, false), "seat {other} may again");
    }
}

/// Rules #orders where the recorded games never go: Move III moves as Move II does
/// and draws a card before the units move. Checked on the JavaScript engine itself,
/// resumed from a dealt table, against this crate.
#[test]
fn move_three_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[]);
    let state = &mut snapshot["state"];
    state["players"][seat]["hand"]
        .as_array_mut()
        .unwrap()
        .push(starter("move", "move-903", 3));
    let (hex, from) = open_space(state);
    put(state, from, seat, (0, 1, 0));
    let mut both = Both::new(&snapshot);
    let deck = both.ours.players[seat].deck.len();
    both.step("Move III", moving_to("move-903", from, hex, (0, 1, 0)));
    assert_eq!(both.ours.players[seat].deck.len(), deck - 1, "it drew");
}

/// Rules #gaining-cards and #relic-chains: Echoes of the First Dawn returns a
/// converted Move from in play to the hand, where it converts again. Checked on the
/// JavaScript engine itself, resumed from a dealt table, against this crate.
#[test]
fn echoes_returns_a_converted_starter_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("move", "move-900"),
        ("firstDawnEchoes", "firstDawnEchoes-900"),
    ]);
    // Room for the Energy it converts to: a full limit would refuse it.
    snapshot["state"]["players"][seat]["resources"]["energy"] = json!(0);
    let mut both = Both::new(&snapshot);
    let converting = |a: &Value| kind(a) == "resource" && a["card"] == "move-900";
    both.step("a Move converted", converting);
    both.step("Echoes returns it", |a| {
        relic_named("echoes")(a) && a["cards"] == json!(["move-900"])
    });
    both.step("converted again", converting);
    assert!(
        both.ours.players[seat]
            .in_play
            .iter()
            .any(|h| h.id == "move-900")
    );
}

/// Rules #relic-purchases and #relic-capacity where the recorded games rarely go:
/// Keepers' Archive buys a face-up card for less, Oracle of the Unmade buys one from
/// a deck into the hand, and a Prismatic Reservoir draft moves capacity and is
/// confirmed. Checked on the JavaScript engine itself, resumed from a dealt table,
/// against this crate.
#[test]
fn relic_purchases_and_the_reservoir_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("keepersArchive", "keepersArchive-900"),
        ("oracleOfTheUnmade", "oracleOfTheUnmade-900"),
        ("prismaticReservoir", "prismaticReservoir-900"),
    ]);
    // Every limit at the most it may reach but Data, so capacity can move only into Data.
    let max = Ruleset::standard().numbers.max_limit;
    stock(&mut snapshot["state"], 8, max);
    snapshot["state"]["players"][seat]["resourceLimits"]["data"] = json!(max - 3);
    let mut both = Both::new(&snapshot);
    let total = both.ours.players[seat].limits.total();
    both.step("Keepers' Archive", relic_named("keepers"));
    both.step("Oracle of the Unmade", relic_named("oracle"));
    both.step("Prismatic Reservoir", relic_named("reservoir"));
    assert!(both.ours.draft.is_some());
    both.step("a shift", command_named("relic_shift"));
    both.step("cancelled", command_named("relic_cancel"));
    assert_eq!(
        both.ours.round.actions_taken, 2,
        "cancelling keeps the action"
    );
    both.step("Prismatic Reservoir again", relic_named("reservoir"));
    both.step("a shift", command_named("relic_shift"));
    both.step("confirmed", command_named("relic_confirm"));
    assert_eq!(both.ours.round.actions_taken, 3);
    assert_eq!(
        both.ours.players[seat].limits.total(),
        total,
        "the same total"
    );
    assert!(
        both.ours.players[seat].limits.data > max - 3,
        "moved into Data"
    );
}

/// Rules #relic-capacity: a Prismatic Reservoir can be played only when at least one
/// limit is above both the starting limit and what the faction holds of it. Checked
/// on the JavaScript engine itself, resumed from a dealt table where every limit is
/// at that floor, against this crate.
#[test]
fn a_reservoir_at_its_floor_is_not_played_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("prismaticReservoir", "prismaticReservoir-900")]);
    let player = &mut snapshot["state"]["players"][seat];
    player["resources"] = json!({"matter": 6, "energy": 0, "biomass": 0, "data": 0});
    player["resourceLimits"] = json!({"matter": 6, "energy": 4, "biomass": 4, "data": 4});
    let mut both = Both::new(&snapshot);
    assert!(
        !both
            .js
            .legal_actions(seat)
            .iter()
            .any(relic_named("reservoir"))
    );
    // Both engines list the same choices, the Reservoir not among them.
    both.step("Pass & buy", command_named("pass"));
}

/// Rules #relic-targeting where the recorded games never go: Horizon Sail summons a
/// group to the seat's Colony. Checked on the JavaScript engine itself, resumed from
/// a dealt table, against this crate.
#[test]
fn horizon_sail_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("horizonSail", "horizonSail-900")]);
    let state = &mut snapshot["state"];
    let (center, hexes) = home_world(state, seat);
    put(state, hexes[2], seat, (1, 0, 2));
    let mut both = Both::new(&snapshot);
    both.step("Horizon Sail", move |a| {
        relic_named("horizon")(a)
            && a["source"] == hexes[2].to_string()
            && a["destination"] == center.to_string()
            && a["units"] == json!({"settler": 1, "explorer": 0, "fleet": 2})
    });
    assert_eq!(both.ours.units(center, seat).fleet, 2);
    assert_eq!(both.ours.round.active, (seat + 1) % 4, "the turn ends");
}

/// Rules #relic-targeting: Horizon Sail summons only to a world or moon hex, never to
/// the seat's ships in open space. Checked on the JavaScript engine itself, resumed
/// from a dealt table with the seat's Fleets in open space beside a group within
/// reach, against this crate: both list the same summons, none into open space.
#[test]
fn horizon_sail_never_summons_into_open_space_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("horizonSail", "horizonSail-900")]);
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    put(state, hex, seat, (0, 0, 1));
    put(state, from, seat, (0, 0, 2));
    let mut both = Both::new(&snapshot);
    let legal = both.js.legal_actions(seat);
    assert!(legal.iter().any(relic_named("horizon")));
    assert!(
        !legal
            .iter()
            .any(|a| relic_named("horizon")(a) && a["destination"] == hex.to_string()),
        "no summons into open space"
    );
    // Both engines list the same summons, and agree on one of them.
    both.step("Horizon Sail", relic_named("horizon"));
}

/// Rules #relic-targeting where the recorded games never go: Gravity Scepter moves an
/// enemy Fleet onto the seat's Fleet, the moved faction attacks, and once the battle
/// is over the seat's turn ends. Checked on the JavaScript engine itself, resumed
/// from a dealt table, against this crate.
#[test]
fn gravity_scepter_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("gravityScepter", "gravityScepter-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (hex, from) = open_space(state);
    put(state, hex, seat, (0, 0, 1));
    put(state, from, enemy, (0, 1, 1));
    let mut both = Both::new(&snapshot);
    both.step("Gravity Scepter", move |a| {
        relic_named("gravity")(a)
            && a["source"] == from.to_string()
            && a["destination"] == hex.to_string()
            && a["units"] == json!({"settler": 0, "explorer": 0, "fleet": 1})
    });
    let battle = both.ours.battle().clone();
    assert_eq!((battle.attacker.seat, battle.defender.seat), (enemy, seat));
    while both.ours.battle.is_some() {
        both.step("a tactic", |a| kind(a) == "combat_tactic");
    }
    assert_eq!(both.ours.round.active, enemy, "the seat's turn ended");
}

/// Rules #relic-targeting: units Gravity Scepter moves survey a world or moon they
/// reach. Checked on the JavaScript engine itself, resumed from a dealt table where
/// an enemy Fleet beside a moon nobody has surveyed is moved onto it, against this
/// crate.
#[test]
fn gravity_scepter_surveys_a_moon_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("gravityScepter", "gravityScepter-900")]);
    let enemy = (seat + 1) % 4;
    let state = &mut snapshot["state"];
    let (moon, cluster) = state["clusters"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .filter(|(_, c)| c["kind"] == "moon" && c["revealedBy"] == json!([]))
        .map(|(i, c)| (c["center"].as_str().unwrap().parse::<Hex>().unwrap(), i))
        .find(|&(moon, _)| moon.neighbours().iter().any(|&n| clear(state, n)))
        .expect("an unsurveyed moon beside open space");
    let from = moon
        .neighbours()
        .into_iter()
        .find(|&n| clear(state, n))
        .unwrap();
    put(state, from, enemy, (0, 0, 1));
    let mut both = Both::new(&snapshot);
    both.step("Gravity Scepter onto the moon", move |a| {
        relic_named("gravity")(a)
            && a["source"] == from.to_string()
            && a["destination"] == moon.to_string()
    });
    assert_eq!(both.ours.clusters[cluster].surveyed_by, [0, 1, 2, 3]);
}

/// Rules #alien-relics and #relic-targeting where the recorded games never go:
/// Omniscient Chorus locates every relic and is trashed, and Worldseed founds a
/// Colony without a Settler. Checked on the JavaScript engine itself, resumed from a
/// dealt table, against this crate.
#[test]
fn the_chorus_and_worldseed_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("omniscientChorus", "omniscientChorus-900"),
        ("worldseed", "worldseed-900"),
    ]);
    stock(&mut snapshot["state"], 4, 15);
    let mut both = Both::new(&snapshot);
    both.step("Omniscient Chorus", |a| {
        kind(a) == "special" && a["card"] == "omniscientChorus-900"
    });
    let relics = both.ours.remaining_relics();
    assert!(!relics.is_empty());
    assert!(
        relics
            .iter()
            .all(|&(cluster, _)| both.ours.located(cluster, seat))
    );
    both.step("Worldseed", relic_named("worldseed"));
    assert_eq!(both.ours.round.actions_taken, 2);
}

/// Rules #relic-targeting: Starfarer's Compass moves an Archaeologist from open space
/// to a relic its seat has located. Checked on the JavaScript engine itself, resumed
/// from a dealt table, against this crate.
#[test]
fn starfarers_compass_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("starfarersCompass", "starfarersCompass-900")]);
    let state = &mut snapshot["state"];
    for cluster in state["clusters"].as_array_mut().unwrap() {
        cluster["scannedBy"] = json!([seat]);
    }
    let (from, _) = open_space(state);
    put(state, from, seat, (0, 1, 0));
    let mut both = Both::new(&snapshot);
    both.step("Starfarer's Compass", move |a| {
        relic_named("compass")(a) && a["source"] == from.to_string()
    });
    assert_eq!(both.ours.units(from, seat).explorer, 0, "it moved");
}

/// Rules #relic-targeting: founding a Colony with Worldseed surveys that world for
/// everyone. Checked on the JavaScript engine itself, resumed from a dealt table
/// where nobody has surveyed the world, against this crate.
#[test]
fn worldseed_surveys_its_world_in_both_engines() {
    let (mut snapshot, _) = dealt_with(&[("worldseed", "worldseed-900")]);
    let state = &mut snapshot["state"];
    let (cluster, center) = state["clusters"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .find(|(_, c)| {
            let center = c["center"].as_str().unwrap();
            c["kind"] == "world"
                && c["revealedBy"] == json!([])
                && state["planets"][center]["owner"].is_null()
        })
        .map(|(i, c)| (i, c["center"].as_str().unwrap().to_string()))
        .expect("a world nobody has surveyed");
    let mut both = Both::new(&snapshot);
    both.step("Worldseed", move |a| {
        relic_named("worldseed")(a) && a["destination"] == center
    });
    assert_eq!(both.ours.clusters[cluster].surveyed_by, [0, 1, 2, 3]);
}

/// Rules #market, #market-tiers and #buy where the recorded games rarely go: a
/// bought card's slot refills in place from its row's deck, and the new card can be
/// bought too; a row whose deck is empty keeps its slot empty; a military card joins
/// the military deck; a Wonder gives its Prestige; a Capacity Module comes from the
/// supply. Checked on the JavaScript engine itself, resumed from a dealt table with
/// the market set up, against this crate.
#[test]
fn buying_from_the_market_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[]);
    let state = &mut snapshot["state"];
    state["market"] = json!([
        js_card("dysonLattice", "dysonLattice-900"),
        js_card("novaBarrage", "novaBarrage-900"),
        js_card("monumentOfAccord", "monumentOfAccord-900"),
        js_card("ionThrusters", "ionThrusters-900"),
        js_card("torpedoSpread", "torpedoSpread-900"),
        js_card("strategyCore", "strategyCore-900"),
        js_card("signalRelay", "signalRelay-900"),
        js_card("exchangeProtocol", "exchangeProtocol-900"),
        js_card("tacticalBriefing", "tacticalBriefing-900"),
    ]);
    // One card left in the Moderate deck, and none in the Cheap.
    state["marketDecks"]["medium"] = json!([js_card("slipstreamCharts", "slipstreamCharts-900")]);
    state["marketDecks"]["cheap"] = json!([]);
    stock(state, 15, 15);
    // Room below the most for one more point of Life, so a Capacity Module sells.
    state["players"][seat]["resourceLimits"]["biomass"] = json!(14);
    state["players"][seat]["resources"]["biomass"] = json!(14);
    let mut both = Both::new(&snapshot);
    both.step("Pass & buy", command_named("pass"));
    both.step("Ion Thrusters", buying("ionThrusters"));
    let row = |both: &Both, row| {
        let cards = both.ours.market.rows.get(&row).cloned().unwrap_or_default();
        cards.into_iter().map(|h| h.id).collect::<Vec<_>>()
    };
    assert_eq!(
        row(&both, Row::Moderate),
        [
            "slipstreamCharts-900",
            "torpedoSpread-900",
            "strategyCore-900"
        ],
        "its slot refills in place"
    );
    both.step(
        "the card that refilled its slot",
        buying("slipstreamCharts"),
    );
    assert_eq!(
        row(&both, Row::Moderate),
        ["torpedoSpread-900", "strategyCore-900"]
    );
    both.step(
        "Tactical Briefing, from an empty deck",
        buying("tacticalBriefing"),
    );
    assert_eq!(
        row(&both, Row::Cheap),
        ["signalRelay-900", "exchangeProtocol-900"],
        "no card moves in from another row"
    );
    both.step("a military card", buying("torpedoSpread"));
    assert_eq!(
        both.ours.players[seat].military,
        [TacticKind::TorpedoSpread]
    );
    both.step("a Capacity Module", |a| {
        kind(a) == "buy" && a["source"] == "capacity"
    });
    both.step("a Wonder", buying("dysonLattice"));
    let wonder = Ruleset::standard()
        .design(DesignKind::DysonLattice)
        .prestige;
    assert_eq!(both.ours.players[seat].card_prestige, wonder);
    both.step("Finish Buy", command_named("finish_buy"));
}

#[test]
fn passing_converts_starters_before_buy_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900"), ("construct", "construct-901")]);
    let player = &mut snapshot["state"]["players"][seat];
    player["resources"]["energy"] = json!(0);
    player["hand"] = json!([
        {"key": "move", "id": "move-900", "starter": true},
        {"key": "construct", "id": "construct-901", "starter": true, "upgraded": true, "level": 2},
    ]);
    let mut both = Both::new(&snapshot);
    let energy = both.ours.players[seat].resources.get(Resource::Energy);
    both.step("Pass & buy converts a Move", command_named("pass"));
    let player = &both.ours.players[seat];
    assert_eq!(player.resources.get(Resource::Energy), energy + 1);
    assert_eq!(player.in_play[0].id, "move-900");
    assert_eq!(player.hand[0].id, "construct-901");
}

/// Rules #buy: a starter whose resource would go over the limit stays in hand.
#[test]
fn passing_leaves_overflowing_starters_in_hand_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900"), ("move", "move-901")]);
    let player = &mut snapshot["state"]["players"][seat];
    player["hand"] = json!([
        {"key": "move", "id": "move-900", "starter": true},
        {"key": "move", "id": "move-901", "starter": true},
    ]);
    let limit = Ruleset::standard().numbers.starting_limit;
    player["resources"]["energy"] = json!(limit - 1);
    let mut both = Both::new(&snapshot);
    both.step("Pass & buy converts one Move", command_named("pass"));
    let player = &both.ours.players[seat];
    assert_eq!(player.resources.get(Resource::Energy), limit);
    assert_eq!(player.in_play[0].id, "move-900");
    assert_eq!(player.hand[0].id, "move-901");
}

/// Rules #buy where the recorded games never go: starters are upgraded, and cards
/// held when the Buy turn began are trashed, from the hand, the discard or in play;
/// a card converted during the Buy turn cannot be. Checked on the JavaScript engine
/// itself, resumed from a dealt table, against this crate.
#[test]
fn upgrades_and_trashing_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("move", "move-900"), ("construct", "construct-901")]);
    let state = &mut snapshot["state"];
    // This fixture exercises manual conversion during Buy, which remains possible in older games.
    state["convertOnBuyPass"] = json!(false);
    let player = &mut state["players"][seat];
    player["discard"].as_array_mut().unwrap().extend([
        json!({"key": "construct", "id": "construct-902", "starter": true, "upgraded": true, "level": 2}),
        js_card("monumentOfAccord", "monumentOfAccord-904"),
    ]);
    player["inPlay"]
        .as_array_mut()
        .unwrap()
        .push(json!({"key": "move", "id": "move-903", "starter": true, "upgraded": false}));
    player["military"] = json!([js_card("torpedoSpread", "torpedoSpread-905")]);
    stock(state, 10, 15);
    let mut both = Both::new(&snapshot);
    both.step("Pass & buy", command_named("pass"));
    both.step(
        "a Construct converted during Buy",
        dealing("resource", "construct-901", "type", json!("resource")),
    );
    both.step(
        "a Move upgraded to level II with Energy",
        dealing("upgrade", "move-900", "resource", json!("energy")),
    );
    both.step(
        "a Construct upgraded to level III with Data",
        dealing("upgrade", "construct-902", "resource", json!("data")),
    );
    both.step(
        "the Monument trashed from the discard",
        dealing(
            "decommission",
            "monumentOfAccord-904",
            "resource",
            json!("matter"),
        ),
    );
    both.step(
        "a Move in play trashed",
        dealing("decommission", "move-903", "resource", json!("biomass")),
    );
    both.step(
        "a basic tactic trashed from the battle deck",
        dealing(
            "decommission",
            "battle-flankingManeuver-2",
            "resource",
            json!("matter"),
        ),
    );
    both.step(
        "a military card trashed from the battle deck",
        dealing(
            "decommission",
            "torpedoSpread-905",
            "resource",
            json!("data"),
        ),
    );
    let player = &both.ours.players[seat];
    assert!(
        player
            .hand
            .iter()
            .any(|h| h.id == "move-900" && h.card == Card::MoveTwo)
    );
    assert!(
        player
            .discard
            .iter()
            .any(|h| h.id == "construct-902" && h.card == Card::ConstructThree)
    );
    assert!(player.in_play.iter().all(|h| h.id != "move-903"));
    // Level I starters are for sale, and one just bought can be upgraded.
    both.step("another Move", starter_sale("move"));
    both.step("another Construct", starter_sale("construct"));
    let bought = both.ours.players[seat].discard.last().unwrap().clone();
    assert_eq!(bought.card, Card::Construct);
    both.step("the bought Construct upgraded", move |a| {
        kind(a) == "upgrade" && a["card"] == bought.id && a["resource"] == "biomass"
    });
    both.step("Finish Buy", command_named("finish_buy"));
}

/// Rules #trade and #exchange-orders where the recorded games rarely go: an
/// exchange card played as an Operations action improves one resource to two for
/// one; another, free on the Buy turn, improves a second; both end with the Buy
/// turn. Checked on the JavaScript engine itself, resumed from a dealt table,
/// against this crate.
#[test]
fn exchange_cards_and_the_bank_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("barterNetwork", "barterNetwork-900"),
        ("clearingHouse", "clearingHouse-901"),
    ]);
    stock(&mut snapshot["state"], 6, 15);
    let mut both = Both::new(&snapshot);
    both.step(
        "Barter Network, as an action, for Life",
        dealing("special", "barterNetwork-900", "resource", json!("biomass")),
    );
    assert_eq!(both.ours.round.actions_taken, 1);
    both.step("Life at two for one", banking("biomass", "matter"));
    both.step("Data at four for one", banking("data", "energy"));
    both.step("Pass & buy", command_named("pass"));
    both.step(
        "Clearing House, free on the Buy turn, for Data",
        dealing("special", "clearingHouse-901", "resource", json!("data")),
    );
    assert_eq!(
        both.ours.players[seat].exchange,
        [Resource::Life, Resource::Data]
    );
    both.step("Data at two for one", banking("data", "biomass"));
    both.step("Finish Buy", command_named("finish_buy"));
    assert!(both.ours.players[seat].exchange.is_empty());
}

/// Rules #storage-allocation where the recorded games rarely go: a Capacity Module
/// assigns only the points that fit below the most a limit may reach, and once no
/// limit has room, a module adds nothing and none can be bought. Checked on the
/// JavaScript engine itself, resumed from a dealt table, against this crate.
#[test]
fn capacity_modules_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("capacityModule", "capacityModule-900"),
        ("capacityModule", "capacityModule-901"),
    ]);
    let state = &mut snapshot["state"];
    let max = Ruleset::standard().numbers.max_limit;
    state["players"][seat]["resourceLimits"] =
        json!({"matter": max, "energy": max, "biomass": max - 2, "data": max - 2});
    let mut both = Both::new(&snapshot);
    let split =
        |life: u32, data: u32| json!({"matter": 0, "energy": 0, "biomass": life, "data": data});
    both.step(
        "a module with room for two Life and two Data",
        dealing("special", "capacityModule-900", "allocation", split(2, 2)),
    );
    assert_eq!(both.ours.players[seat].limits, Resources::each(max));
    both.step(
        "a module with no room left",
        dealing("special", "capacityModule-901", "allocation", split(0, 0)),
    );
    assert_eq!(both.ours.players[seat].storage.len(), 2);
    both.step("Pass & buy, with no module to buy", command_named("pass"));
    both.step("Finish Buy", command_named("finish_buy"));
}

/// Rules #trade where the recorded games never go: a trade offer is an action; a
/// rival rejects it for free, another cannot accept it without room for what it
/// would receive, and a third accepts it, which settles the trade. Checked on the
/// JavaScript engine itself, resumed from a dealt table, against this crate.
#[test]
fn an_accepted_trade_offer_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[("construct", "construct-901")]);
    let state = &mut snapshot["state"];
    stock(state, 4, 10);
    let [first, second, third] = [1, 2, 3].map(|n| (seat + n) % 4);
    state["players"][second]["resourceLimits"]["matter"] = json!(5);
    let mut both = Both::new(&snapshot);
    let offering = |a: &Value| {
        kind(a) == "trade_offer"
            && a["giveType"] == "matter"
            && a["giveAmount"] == 2
            && a["getType"] == "data"
            && a["getAmount"] == 3
    };
    both.step("an offer, as an action", offering);
    assert_eq!(both.ours.round.actions_taken, 1);
    both.step("End turn", command_named("end_turn"));
    both.step("the first rival rejects it", command_named("trade_reject"));
    both.step("Pass & buy", command_named("pass"));
    both.step("Finish Buy", command_named("finish_buy"));
    assert_eq!(both.ours.round.active, second);
    let first_stock = both.ours.players[first].resources;
    both.step("the second, with no room, passes", command_named("pass"));
    both.step("Finish Buy", command_named("finish_buy"));
    both.step("the third accepts it", command_named("trade_accept"));
    let offer = &both.ours.offers[0];
    assert_eq!(
        (offer.status, offer.accepted_by),
        (Status::Accepted, Some(third))
    );
    assert_eq!(
        both.ours.players[seat].resources,
        Resources::each(4).matter(2).data(7)
    );
    assert_eq!(both.ours.players[first].resources, first_stock);
}

/// Rules #trade: once every rival still in Operations when an offer was made has
/// rejected it, the offer closes, and its author can no longer withdraw it. Checked
/// on the JavaScript engine itself, resumed from a dealt table where one rival has
/// passed, against this crate.
#[test]
fn an_offer_every_rival_rejects_closes_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[]);
    let state = &mut snapshot["state"];
    stock(state, 4, 10);
    state["players"][(seat + 3) % 4]["passed"] = json!(true);
    let mut both = Both::new(&snapshot);
    let offering =
        |a: &Value| kind(a) == "trade_offer" && a["giveAmount"] == 1 && a["getAmount"] == 1;
    both.step("an offer", offering);
    both.step("End turn", command_named("end_turn"));
    for _ in 0..2 {
        both.step("a rival rejects it", command_named("trade_reject"));
        both.step("Pass & buy", command_named("pass"));
        both.step("Finish Buy", command_named("finish_buy"));
    }
    assert_eq!(both.ours.round.active, seat);
    assert_eq!(both.ours.offers[0].status, Status::Rejected);
}

/// Rules #trade: an offer may be withdrawn, and one left open expires when the last
/// faction passes. Checked on the JavaScript engine itself, resumed from a dealt
/// table, against this crate.
#[test]
fn withdrawn_and_expired_offers_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[]);
    stock(&mut snapshot["state"], 4, 10);
    let mut both = Both::new(&snapshot);
    let offering =
        |a: &Value| kind(a) == "trade_offer" && a["giveAmount"] == 1 && a["getAmount"] == 1;
    both.step("an offer", offering);
    both.step("withdrawn", command_named("trade_cancel"));
    both.step("End turn", command_named("end_turn"));
    both.step("the next faction's offer", offering);
    for _ in 0..4 {
        both.step("Pass & buy", command_named("pass"));
        if both.ours.players.iter().all(|p| p.passed) {
            break;
        }
        both.step("Finish Buy", command_named("finish_buy"));
    }
    let statuses: Vec<Status> = both.ours.offers.iter().map(|o| o.status).collect();
    assert_eq!(statuses, [Status::Withdrawn, Status::Expired]);
    assert_eq!(both.ours.round.active, seat, "the last to pass");
}

/// Rules #resources: on your own turn in Operations or Buy, you may discard as many
/// of your resources as you like, one resource at a time. The recorded games never
/// do. Checked on the JavaScript engine itself, resumed from a dealt table, against
/// this crate.
#[test]
fn discarding_resources_agrees_in_both_engines() {
    let (mut snapshot, _) = dealt_with(&[]);
    stock(&mut snapshot["state"], 4, 10);
    let mut both = Both::new(&snapshot);
    let discarding = |resource: &'static str, amount: u32| {
        move |a: &Value| {
            kind(a) == "discard_resources" && a["resource"] == resource && a["amount"] == amount
        }
    };
    both.step("two Data in Operations", discarding("data", 2));
    assert_eq!(both.ours.round.actions_taken, 0, "no action");
    both.step("Pass & buy", command_named("pass"));
    both.step("all the Matter on the Buy turn", discarding("matter", 4));
    both.step("Finish Buy", command_named("finish_buy"));
}

/// Makes every space of a world's first `count` rings a hex Terraform added to it. None
/// if another world is in one of them.
fn fill_rings(state: &mut Value, world: usize, count: usize) -> Option<()> {
    let game = live(state);
    let rings = game.rings_around(game.clusters[world].center);
    for &hex in rings.iter().take(count).flatten() {
        match game.site(hex) {
            Some(site) if site.is_moon() => {
                let planet = &mut state["planets"][hex.to_string()];
                planet["type"] = json!("matter");
                planet["terraformed"] = json!(true);
                state["clusters"][site.cluster]["joined"] = json!(world);
            }
            Some(site) if game.colony_of(site.cluster) == world => {}
            Some(_) => return None,
            None => terraform_at(state, hex, world),
        }
    }
    Some(())
}

/// Makes a space a hex Terraform added to a world.
fn terraform_at(state: &mut Value, hex: Hex, world: usize) {
    state["planets"][hex.to_string()] = json!({"q": hex.q, "r": hex.r, "cluster": world, "name": "Added", "type": "matter", "special": null, "owner": null, "originalFounder": null, "hasColony": false, "upgrade": null, "upgradeLevel": 0, "relicClaimed": false, "conquest": null, "terraformed": true});
}

/// The worlds of a dealt table nobody holds.
fn neutral_worlds(state: &Value) -> Vec<usize> {
    let game = live(state);
    (0..game.clusters.len())
        .filter(|&id| !game.clusters[id].moon && game.colony_owner(id).is_none())
        .collect()
}

/// A dealt table edited so that the seat also holds a neutral world.
fn giving_world(state: &Value, seat: usize, world: usize) -> Value {
    let mut state = state.clone();
    let center = state["clusters"][world]["center"].as_str().unwrap();
    let center = center.to_string();
    let site = &mut state["planets"][center];
    site["owner"] = json!(seat);
    site["originalFounder"] = json!(seat);
    site["hasColony"] = json!(true);
    site["conquest"] = json!(false);
    state
}

/// Checks that both engines list the same orders on this table, and gives each of
/// `plays` in both.
fn same_orders(state: Value, seat: usize, snapshot: &Value, plays: &[(&str, Hex, &str)]) {
    let mut snapshot = snapshot.clone();
    snapshot["state"] = state;
    let legal = resume(&snapshot).legal_actions(seat);
    let game = live(&snapshot["state"]);
    let js: BTreeSet<Listed> = legal.iter().filter_map(js_order).collect();
    let rust: BTreeSet<Listed> = game.legal_orders(seat).iter().map(rust_order).collect();
    assert_eq!(
        rust, js,
        "legal orders differ (left: this crate, right: app.js)"
    );
    for (card, hex, what) in plays {
        let listed = (card.to_string(), hex.to_string(), what.to_string());
        play_both(&snapshot, seat, &listed);
    }
}

/// Rules #upgrade-cards, #terraform-cards and #terraform-rings, which recorded games
/// play rarely: every building, the discount at an upgraded Shipyard, a new hex in the
/// first ring, one in a later ring that is a hidden moon, a space in the rings of two
/// worlds, and a ring another world ends. Checked on the JavaScript engine itself,
/// resumed from dealt tables with those positions set up, against this crate.
#[test]
fn upgrade_and_terraform_agree_in_both_engines() {
    let (mut snapshot, seat) = dealt();
    let state = &mut snapshot["state"];
    stock(state, 8, 8);
    let (home, around) = home_world(state, seat);
    let world = live(state).site(home).unwrap().cluster;
    let (farm, yard, plain_yard) = (around[0], around[1], around[2]);
    for (hex, upgrade, improved) in [
        (farm, "harvester", false),
        (yard, "starbase", true),
        (plain_yard, "starbase", false),
    ] {
        let site = &mut state["planets"][hex.to_string()];
        site["owner"] = json!(seat);
        site["upgrade"] = json!(upgrade);
        site["conquest"] = json!(false);
        if improved {
            site["improved"] = json!(true);
        }
    }
    let hand = state["players"][seat]["hand"].as_array_mut().unwrap();
    hand.push(js_card("upgradeMatter", "upgradeMatter-900"));
    hand.push(js_card("terraformData", "terraformData-900"));
    hand.push(
        json!({"key": "construct", "id": "construct-900", "starter": true, "upgraded": false}),
    );
    let state = snapshot["state"].clone();
    let rings = live(&state).rings_around(home);

    // The first ring is open, one of its spaces already a hex to build on.
    let mut first = state.clone();
    let mut spaces = rings[0].iter().filter(|&&h| live(&state).site(h).is_none());
    let (added, beside) = (*spaces.next().unwrap(), *spaces.next().unwrap());
    terraform_at(&mut first, added, world);
    assert_eq!(live(&first).terraform_world(beside, seat), Some(world));
    assert_eq!(live(&first).terraform_world(rings[1][0], seat), None);
    same_orders(
        first,
        seat,
        &snapshot,
        &[
            ("upgradeMatter-900", home, "improve Energy"),
            ("upgradeMatter-900", home, "improve Life"),
            ("upgradeMatter-900", farm, "improve"),
            ("upgradeMatter-900", plain_yard, "improve"),
            ("terraformData-900", beside, "terraform Energy"),
            ("construct-900", yard, "settler"),
            ("construct-900", yard, "explorer"),
            ("construct-900", yard, "fleet"),
            ("construct-900", added, "harvester"),
        ],
    );

    // Any world the seat could hold, with none to two rings full.
    let tables = || {
        let worlds = neutral_worlds(&state).into_iter();
        worlds.flat_map(|other| {
            let state = &state;
            (0..3).filter_map(move |full| {
                let mut state = giving_world(state, seat, other);
                fill_rings(&mut state, other, full)?;
                Some((state, other))
            })
        })
    };

    // A hidden moon in the ring one of them fills.
    let (table, moon) = tables()
        .find_map(|(state, other)| {
            let game = live(&state);
            let ring = game.growing_ring(other);
            let hidden = |hex: &Hex| {
                game.site(*hex).is_some_and(|site| {
                    site.is_moon() && game.clusters[site.cluster].surveyed_by.is_empty()
                })
            };
            let moon = ring.into_iter().find(hidden)?;
            Some((state, moon))
        })
        .expect("a hidden moon in a world's ring");
    let play = ("terraformData-900", moon, "terraform Data");
    same_orders(table, seat, &snapshot, &[play]);

    // A space in the rings of two worlds.
    let (table, shared) = tables()
        .flat_map(|(state, other)| (0..3).map(move |full| (state.clone(), other, full)))
        .find_map(|(mut state, other, full)| {
            fill_rings(&mut state, world, full)?;
            let game = live(&state);
            let ring = game.growing_ring(other);
            let mut both = game.growing_ring(world).into_iter();
            let shared = both.find(|h| ring.contains(h) && game.site(*h).is_none())?;
            Some((state, shared))
        })
        .expect("two worlds with a space in both their rings");
    let play = ("terraformData-900", shared, "terraform Life");
    same_orders(table, seat, &snapshot, &[play]);

    // A hex of another world, the seat's own too, ends the ring.
    let other = neutral_worlds(&state)[0];
    for held in [false, true] {
        let mut ended = state.clone();
        if held {
            ended = giving_world(&ended, seat, other);
        }
        terraform_at(&mut ended, beside, other);
        assert!(live(&ended).growing_ring(world).is_empty());
        same_orders(ended, seat, &snapshot, &[]);
    }
}

/// Rules #matter-creation, which recorded games play rarely: its first hex fills a
/// ring, a conversion comes between, and its second starts the next ring; or it stops
/// after one. Checked on the JavaScript engine itself, resumed from a dealt table with
/// a ring one space short, against this crate.
#[test]
fn matter_creation_agrees_in_both_engines() {
    let (mut snapshot, seat) = dealt_with(&[
        ("matterCreation", "matterCreation-900"),
        ("matterCreation", "matterCreation-901"),
        ("construct", "construct-902"),
    ]);
    let state = &mut snapshot["state"];
    stock(state, 4, 15);
    // A world with its first ring full and its second open.
    let (table, last, next) = neutral_worlds(state)
        .into_iter()
        .find_map(|world| {
            let mut table = giving_world(state, seat, world);
            let before = live(&table);
            fill_rings(&mut table, world, 1)?;
            let after = live(&table);
            let empty = |game: &Game, ring: Vec<Hex>| {
                let mut spaces = ring.into_iter();
                spaces.find(|&hex| game.site(hex).is_none())
            };
            let last = empty(&before, before.growing_ring(world))?;
            let next = empty(&after, after.growing_ring(world))?;
            Some((table, last, next))
        })
        .expect("a world whose second ring is open");
    *state = table;
    // Its first ring is one space short.
    let planets = state["planets"].as_object_mut().unwrap();
    planets.remove(&last.to_string()).unwrap();

    let adding = |what: &'static str, hex: Hex, made: &'static str| {
        move |a: &Value| kind(a) == what && a["coord"] == hex.to_string() && a["resource"] == made
    };
    let mut both = Both::new(&snapshot);
    let full = |both: &Both| both.ours.full_rings(seat);
    assert_eq!(full(&both), 0);
    both.step("the first hex", adding("terraform", last, "energy"));
    assert_eq!(full(&both), 1);
    let card = Some((seat, "matterCreation-900".to_string()));
    let other = Some((seat, "matterCreation-901".to_string()));
    assert!(both.ours.pending_hex == card || both.ours.pending_hex == other);
    both.step("a conversion between hexes", |a| {
        kind(a) == "resource" && a["card"] == "construct-902"
    });
    both.step("the second", adding("second_terraform", next, "data"));
    assert_eq!(both.ours.round.actions_taken, 1, "both are one action");
    both.step("another card's first", |a| kind(a) == "terraform");
    both.step("stopping after one", command_named("finish_terraform"));
    assert_eq!(both.ours.round.actions_taken, 2);
    assert_eq!(both.ours.pending_hex, None);
}
