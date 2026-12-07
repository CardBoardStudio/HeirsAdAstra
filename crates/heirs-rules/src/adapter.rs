//! game-core's shared contract, as far as the ported orders cover it.
//!
//! - `legal_actions` and `apply_action` are the ported orders.
//! - `observe` is the table with every other seat's hand hidden.
//! - `active_seat` is the seat whose turn was set, until a Move ends it. Turn order
//!   is not ported, so the turn then passes to no one.
//! - `scores` is always `None`: rounds, production and victory are not ported, so no
//!   match can end.
use crate::{Card, Game, HeldCard, Play, RULES_VERSION, Seat};
use game_core::GameAdapter;

impl GameAdapter for Game {
    type Observation = Game;
    type Action = Play;
    fn rules_version(&self) -> &str {
        RULES_VERSION
    }
    fn active_seat(&self) -> Option<Seat> {
        self.turn
    }
    fn observe(&self, seat: Seat) -> Option<Game> {
        if seat >= self.players.len() {
            return None;
        }
        let mut view = self.clone();
        for (other, player) in view.players.iter_mut().enumerate() {
            if other != seat {
                for held in &mut player.hand {
                    *held = HeldCard {
                        id: String::new(),
                        card: Card::Hidden,
                    };
                }
            }
        }
        Some(view)
    }
    fn legal_actions(&self, seat: Seat) -> Vec<Play> {
        self.legal_orders(seat)
    }
    fn apply_action(&mut self, seat: Seat, action: Play) -> Result<(), String> {
        self.play(seat, &action)
    }
    fn scores(&self) -> Option<Vec<f64>> {
        None
    }
}
