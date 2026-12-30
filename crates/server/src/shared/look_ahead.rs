//! Looking ahead for Hard bots at shared tables (rulebook #rivals-look-ahead).
//!
//! The table engine takes over a second for one such decision, and every table waits for
//! it. So the server keeps one helper process, Node running `look_ahead.js`, and sends it
//! the position; hidden cards never leave the machine, and the helper deals again at random
//! whatever the bot may not know. Without Node, or when an answer is late or wrong, the bot
//! takes its usual step, which is how a Moderate bot plays.
use super::channel::Engine;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::oneshot,
};

const SCRIPT: &str = include_str!("look_ahead.js");
/// How long the helper may think about one decision.
const BUDGET: Duration = Duration::from_secs(5);
/// How long the server waits for its answer before it stops the helper.
const LIMIT: Duration = Duration::from_secs(8);
/// How long bots do without a helper that failed.
const REST: Duration = Duration::from_secs(60);
/// How long one decision may take when the table keeps changing meanwhile.
pub const PATIENCE: Duration = Duration::from_secs(10);

/// Everything the helper needs to think about one decision.
pub struct Position {
    /// The table's head: an answer counts only while nothing has changed.
    pub seq: u64,
    pub seat: usize,
    pub profile: &'static str,
    pub rules: String,
    pub engine: Engine,
    /// The engine's own JSON text, secrets included.
    pub snapshot: String,
    /// The options the table was dealt with.
    pub table: Value,
}
/// The action a bot found better than its usual step.
pub struct Looked {
    pub seq: u64,
    pub seat: usize,
    pub action: Value,
}

type Waiting = Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>;
struct Helper {
    /// Killed when dropped.
    _child: Child,
    stdin: ChildStdin,
    waiting: Waiting,
    /// The rules whose engine it has.
    knows: HashSet<String>,
}
#[derive(Default)]
struct State {
    helper: Option<Helper>,
    asked: u64,
    rests_until: Option<Instant>,
}
pub struct LookAhead {
    /// Off in tests, so their tables play the same way on every machine.
    pub on: bool,
    state: tokio::sync::Mutex<State>,
}
impl LookAhead {
    pub fn new(on: bool) -> Self {
        Self {
            on,
            state: tokio::sync::Mutex::default(),
        }
    }
    /// The action to take instead of the usual step, if looking ahead finds a better one.
    pub async fn choose(&self, position: Position) -> Option<Value> {
        let answer = match tokio::time::timeout(LIMIT, self.ask(position)).await {
            Ok(Ok(answer)) => answer,
            Ok(Err(error)) => {
                self.rest(&error).await;
                return None;
            }
            Err(_) => {
                self.rest("no answer in time").await;
                return None;
            }
        };
        if let Some(error) = answer["error"].as_str() {
            tracing::warn!(error, "a Hard bot did not finish looking ahead");
        }
        Some(answer["action"].clone()).filter(Value::is_object)
    }
    async fn ask(&self, position: Position) -> Result<Value, String> {
        let answer = {
            let mut state = self.state.lock().await;
            if state
                .rests_until
                .is_some_and(|until| Instant::now() < until)
            {
                return Ok(Value::Null);
            }
            state.rests_until = None;
            state.asked += 1;
            let id = state.asked;
            if state.helper.is_none() {
                state.helper = Some(start()?);
            }
            let helper = state.helper.as_mut().ok_or("no helper")?;
            if !helper.knows.contains(&position.rules) {
                let sources = match &position.engine {
                    Engine::Builtin => galactic_reach::builtin_sources(&position.rules),
                    Engine::Kept(kept) => kept.sources(),
                };
                send(
                    &mut helper.stdin,
                    &json!({"rules": position.rules, "app": sources.app, "adapter": sources.adapter}),
                )
                .await?;
                helper.knows.insert(position.rules.clone());
            }
            let (tell, answer) = oneshot::channel();
            helper
                .waiting
                .lock()
                .map_err(|e| e.to_string())?
                .insert(id, tell);
            send(
                &mut helper.stdin,
                &json!({
                    "id": id, "rules": position.rules, "seat": position.seat, "profile": position.profile,
                    "snapshot": position.snapshot, "table": position.table, "budget": BUDGET.as_millis() as u64,
                }),
            )
            .await?;
            answer
        };
        answer.await.map_err(|_| "it stopped".into())
    }
    /// Stops the helper; the next decision after [`REST`] starts a new one.
    async fn rest(&self, error: &str) {
        let mut state = self.state.lock().await;
        // Every decision that was waiting reports the same failure.
        if state.rests_until.is_none() {
            tracing::warn!(
                error,
                "the look-ahead helper failed; Hard bots play on as Moderate"
            );
            state.helper = None;
            state.rests_until = Some(Instant::now() + REST);
        }
    }
}

async fn send(stdin: &mut ChildStdin, message: &Value) -> Result<(), String> {
    let line = format!("{message}\n");
    stdin
        .write_all(line.as_bytes())
        .await
        .map_err(|e| e.to_string())
}

fn start() -> Result<Helper, String> {
    // It gets no environment but PATH: the server's settings are none of its business.
    let mut child = Command::new("node")
        .args(["--max-old-space-size=256", "--max-semi-space-size=8", "-e"])
        .arg(SCRIPT)
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("node did not start: {e}"))?;
    let stdin = child.stdin.take().ok_or("node has no input")?;
    let stdout = child.stdout.take().ok_or("node has no output")?;
    let waiting = Waiting::default();
    let answers = waiting.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(answer) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let asked = answer["id"].as_u64().unwrap_or_default();
            if let Some(tell) = answers.lock().ok().and_then(|mut w| w.remove(&asked)) {
                let _ = tell.send(answer);
            }
        }
        // It ended: whoever still waits hears so at once.
        if let Ok(mut waiting) = answers.lock() {
            waiting.clear();
        }
    });
    Ok(Helper {
        _child: child,
        stdin,
        waiting,
        knows: HashSet::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use galactic_reach::GalacticReach;

    fn position(rules: &str, engine: Engine) -> Position {
        let seats = std::array::from_fn(|seat| (format!("Seat {seat}"), seat == 0));
        let game = GalacticReach::shared(galactic_reach::RULES, &seats, 30, |n, _| {
            (0..n).collect::<Vec<usize>>()
        })
        .unwrap();
        Position {
            seq: 1,
            seat: 1,
            profile: "warlord",
            rules: rules.into(),
            engine,
            snapshot: game.snapshot().unwrap(),
            table: json!({"parallelTurns": false, "victoryTarget": 30}),
        }
    }
    #[tokio::test]
    async fn the_helper_reads_a_table_and_rests_after_a_failure() {
        let helper = LookAhead::new(true);
        // Nobody looks ahead in round 1, so a table it could read gets no action and no error.
        let answer = helper
            .ask(position(galactic_reach::RULES, Engine::Builtin))
            .await
            .unwrap();
        assert_eq!(answer, json!({"id": 1, "action": null}));
        // A table it cannot read costs only that decision.
        let mut broken = position(galactic_reach::RULES, Engine::Builtin);
        broken.snapshot = "{}".into();
        assert!(helper.choose(broken).await.is_none());
        assert!(helper.state.lock().await.helper.is_some());
        // Without the helper, bots take their usual step and nobody waits.
        helper.rest("a test").await;
        assert!(helper.state.lock().await.helper.is_none());
        let next = helper.ask(position(galactic_reach::RULES, Engine::Builtin));
        assert_eq!(next.await.unwrap(), Value::Null);
    }
}
