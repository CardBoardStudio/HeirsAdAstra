//! game-core's shared contract, as far as the ported rules cover it.
//!
//! - `legal_actions` and `apply_action` are the ported orders and turn commands.
//! - `observe` is the table with every other seat's hand hidden, every deck's order
//!   hidden, and this crate's shuffle state withheld.
//! - `active_seat` is the seat whose turn it is, Operations or Buy. Combat is not
//!   ported, so no battle makes another seat act.
//! - `scores` is always `None`: production and victory are not ported, so no match
//!   can end.
use crate::{Action, Card, Game, HeldCard, RULES_VERSION, Seat};
use game_core::GameAdapter;

impl GameAdapter for Game {
    type Observation = Game;
    type Action = Action;
    fn rules_version(&self) -> &str {
        RULES_VERSION
    }
    fn active_seat(&self) -> Option<Seat> {
        (!self.game_over()).then_some(self.round.active)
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
        None
    }
}
