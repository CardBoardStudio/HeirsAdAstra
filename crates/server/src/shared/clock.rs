//! Informational decision time, separate from the deterministic rules engine.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

pub(super) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TurnClock {
    elapsed_ms: [u64; 4],
    active_seat: Option<usize>,
    started_at: u64,
}

impl TurnClock {
    pub fn new(active: Option<usize>, now: u64) -> Self {
        Self {
            elapsed_ms: [0; 4],
            active_seat: active.filter(|seat| *seat < 4),
            started_at: now,
        }
    }

    pub fn advance(&mut self, active: Option<usize>, now: u64) {
        let at = now.max(self.started_at);
        if let Some(elapsed) = self
            .active_seat
            .and_then(|seat| self.elapsed_ms.get_mut(seat))
        {
            *elapsed = elapsed.saturating_add(at - self.started_at);
        }
        self.active_seat = active.filter(|seat| *seat < 4);
        self.started_at = at;
    }

    pub fn view(&self, now: u64) -> Value {
        let mut shown = self.clone();
        shown.advance(self.active_seat, now);
        json!(shown)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cumulative_time_survives_actions_reload_and_undo_without_charging_other_seats() {
        let mut clock = TurnClock::new(Some(0), 1_000);
        clock.advance(Some(0), 6_000); // A second action is the same player's time.
        clock.advance(Some(2), 11_000);
        assert_eq!(
            clock.view(14_000)["elapsedMs"],
            json!([10_000, 0, 3_000, 0])
        );
        let mut resumed: TurnClock = serde_json::from_value(json!(clock)).unwrap();
        resumed.advance(Some(0), 16_000); // Undo changes the actor, not elapsed time.
        resumed.advance(None, 18_000); // Finished game.
        assert_eq!(
            resumed.view(99_000)["elapsedMs"],
            json!([12_000, 0, 5_000, 0])
        );
        assert_eq!(clock.view(11_000)["elapsedMs"], json!([10_000, 0, 0, 0]));
    }

    #[test]
    fn backwards_wall_clock_never_subtracts_or_double_counts_time() {
        let mut clock = TurnClock::new(Some(0), 10_000);
        clock.advance(Some(0), 9_000);
        assert_eq!(clock.view(11_000)["elapsedMs"][0], 1_000);
    }
}
