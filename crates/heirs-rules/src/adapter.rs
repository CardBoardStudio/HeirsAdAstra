//! game-core's shared contract, as far as the ported rules cover it.
//!
//! - `legal_actions` and `apply_action` are the ported orders, turn commands and
//!   deals on resources and cards, and in a battle the ported choices.
//! - `observe` is the table with every other seat's hand hidden, every deck's order
//!   hidden, the market's and the relic row's decks hidden, the relics this seat has
//!   not located hidden and every other seat's signals withheld, the opponent's
//!   committed tactic hidden, and this crate's shuffle state withheld.
//! - `active_seat` is the seat whose turn it is, Operations or Buy; while a battle
//!   is fought, the side whose choice it waits for.
//! - `scores` is `None` until the game ends; then each seat scores the number of
//!   seats below its place in the standings (`scores` in `adapter.js`, which plays
//!   four seats: `4 - rank`), so factions that tie score the same.
use crate::{Action, Card, Commitment, Game, HeldCard, RULES_VERSION, Role, Seat};
use game_core::GameAdapter;

impl GameAdapter for Game {
    type Observation = Game;
    type Action = Action;
    fn rules_version(&self) -> &str {
        RULES_VERSION
    }
    fn active_seat(&self) -> Option<Seat> {
        (!self.game_over()).then(|| self.battle_actor().unwrap_or(self.round.active))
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
        view.seed = 0;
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
            // You see whether your opponent has committed, never what.
            for role in Role::BOTH {
                let side = battle.side_mut(role);
                if side.seat != seat && side.committed.is_some() {
                    side.committed = Some(Commitment::Hidden);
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
