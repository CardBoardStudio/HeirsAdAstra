//! game-core's shared contract, for a whole match: deal a table with
//! [`Game::deal`] and play it to its end.
//!
//! - `legal_actions` and `apply_action` are every decision of the current rules,
//!   as `adapter.js` lists them: orders, turn commands, deals on resources and
//!   cards, cards and relics played on their own terms, and in a battle each
//!   side's choices. Like `adapter.js`, `apply_action` takes no automatic turn:
//!   whoever runs the table takes it (`Game::automatic_action`, the Automatic turns
//!   step).
//! - `observe` is the table with every other seat's hand hidden, every deck's order
//!   hidden, the market's and the relic row's decks hidden, the relics this seat has
//!   not located hidden and every other seat's signals withheld, the opponent's
//!   tactics hidden, committed and held, and the table's random stream withheld.
//! - `active_seat` is the seat whose turn it is, Operations or Buy; while a battle
//!   is fought, the side whose choice it waits for.
//! - `scores` is `None` until the game ends; then each seat scores the number of
//!   seats below its place in the standings (`scores` in `adapter.js`, which plays
//!   four seats: `4 - rank`), so factions that tie score the same.
use crate::{Action, Card, Commitment, Game, HeldCard, RULES_VERSION, Role, Seat, Withheld};
use game_core::GameAdapter;

impl GameAdapter for Game {
    type Observation = Game;
    type Action = Action;
    fn rules_version(&self) -> &str {
        RULES_VERSION
    }
    fn active_seat(&self) -> Option<Seat> {
        self.to_act()
    }
    fn observe(&self, seat: Seat) -> Option<Game> {
        if seat >= self.players.len() {
            return None;
        }
        let hidden = || HeldCard {
            id: String::new(),
            card: Card::Hidden,
        };
        let mut view = self.clone();
        view.stream = Box::new(Withheld);
        for (other, player) in view.players.iter_mut().enumerate() {
            if other == seat {
                // You may look through your own deck, never at its order.
                player.deck.sort_by(|a, b| a.id.cmp(&b.id));
            } else {
                player.hand.iter_mut().for_each(|held| *held = hidden());
                player.deck.iter_mut().for_each(|held| *held = hidden());
                // The ids held when a Buy turn began name cards in hand.
                player.buy_start.hand.clear();
            }
        }
        // The market's decks and the relic deck are face down: only how many cards
        // each holds shows.
        for deck in view.market.decks.values_mut() {
            deck.iter_mut().for_each(|held| *held = hidden());
        }
        view.relics
            .deck
            .iter_mut()
            .for_each(|held| *held = hidden());
        // A relic signal is its finder's secret: a seat sees only the relics it has
        // located, and whether it has.
        for cluster in &mut view.clusters {
            cluster.located_by.retain(|&finder| finder == seat);
        }
        for site in view.sites.values_mut() {
            if !view.clusters[site.cluster].located_by.contains(&seat) {
                site.relic = false;
            }
        }
        if let Some(battle) = &mut view.battle {
            // You see whether your opponent has committed, never what, and how many
            // tactics it holds, never which, unless Eclipse Regalia showed you them.
            for role in Role::BOTH {
                let viewer = battle.side(role.other());
                let shown = viewer.seat == seat && viewer.seen;
                let side = battle.side_mut(role);
                if side.seat == seat {
                    continue;
                }
                if side.committed.is_some() {
                    side.committed = Some(Commitment::Hidden);
                }
                side.drawn.clear();
                if !shown {
                    side.unseen = side.tactics.values().sum();
                    side.tactics.clear();
                }
            }
        }
        Some(view)
    }
    fn legal_actions(&self, seat: Seat) -> Vec<Action> {
        self.legal_actions(seat)
    }
    fn apply_action(&mut self, seat: Seat, action: Action) -> Result<(), String> {
        self.act(seat, &action)
    }
    fn scores(&self) -> Option<Vec<f64>> {
        let seats = self.players.len();
        self.game_over().then(|| {
            self.seats()
                .map(|seat| (seats - self.rank(seat)) as f64)
                .collect()
        })
    }
}
