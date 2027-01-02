//! Heirs Ad Astra waiting room. A host's table gets a private invite link, seats
//! fill as signed-in friends join, and the host chooses the bots for the seats
//! nobody takes before Start.
//!
//! The current rules seat four factions with standard rivals. Start opens a solo
//! browser table for one person, or a shared table (the `shared` table service)
//! when friends have taken seats. Other choices are kept with the table and
//! Start explains what is still missing.
use crate::*;
use axum::extract::Query;
use galactic_reach::BrowserProfile;
use rusqlite::{Connection, OptionalExtension, params};

const SEATS: u32 = 4;
/// Prestige targets a host may choose for a new table (rules #victory). New games default to 30.
pub const VICTORY_TARGETS: [u32; 5] = [20, 30, 40, 50, 60];
pub const DEFAULT_VICTORY_TARGET: u32 = 30;
/// Difficulty choices, named after the existing Heirs Ad Astra AI policies.
pub const DIFFICULTIES: [(&str, &str, &str); 2] = [
    (
        "standard",
        "Standard",
        "Vanguard, Architect and Pathfinder. With friends seated, the table service plays them with the AI arena's matching policies.",
    ),
    (
        "easy",
        "Easy",
        "Wanderer: seeded random legal play, from the AI arena.",
    ),
];

/// The bots a person can choose, as Play alone offers them (rules #solo-seating), and what each does.
pub const BOTS: [(BrowserProfile, &str); 4] = [
    (
        BrowserProfile::Warlord,
        "Builds Destroyers first and buys battle cards. Hunts enemy fleets and captures Colonies.",
    ),
    (
        BrowserProfile::Expansionist,
        "Sends out the most Settlers and captures weakly defended Colonies.",
    ),
    (
        BrowserProfile::Terraformer,
        "Builds no Settlers and few Destroyers. Fills rings with Terraform and buys Prestige cards.",
    ),
    (
        BrowserProfile::Archaeologist,
        "Keeps up to 2 Archaeologists at work and picks relics that suit its position.",
    ),
];
/// How well a bot plays (rules #bot-levels). Hard is a bot's plain name; it looks ahead in the
/// server's helper process (shared/look_ahead.rs).
pub const LEVELS: [(&str, &str); 3] =
    [("easy", "Easy"), ("moderate", "Moderate"), ("hard", "Hard")];
/// A new room's bots. The empty seats take them in order, so a friend who joins replaces the last.
pub const DEFAULT_BOTS: [BrowserProfile; 3] = [
    BrowserProfile::Warlord,
    BrowserProfile::Terraformer,
    BrowserProfile::Expansionist,
];
/// A bot a person can choose, by its name with its level: `warlord-easy`, and `warlord` for Hard.
pub fn bot(name: &str) -> Option<BrowserProfile> {
    let strategy = LEVELS
        .iter()
        .find_map(|(level, _)| name.strip_suffix(level)?.strip_suffix('-'))
        .unwrap_or(name);
    BOTS.iter()
        .any(|(bot, _)| bot.name() == strategy)
        .then(|| BrowserProfile::named(name))
        .flatten()
}
/// The bots saved with a room; one from before the host could choose has the default three.
fn saved_bots(saved: Option<&str>) -> [BrowserProfile; 3] {
    let names = saved.and_then(|text| serde_json::from_str::<[String; 3]>(text).ok());
    match names.map(|names| names.map(|name| BrowserProfile::named(&name))) {
        Some([Some(a), Some(b), Some(c)]) => [a, b, c],
        _ => DEFAULT_BOTS,
    }
}
/// The bots a waiting room starts with. One saved with a bot no longer offered gets the default
/// for that place; the Industrialist became the Terraformer.
pub fn waiting_bots(saved: Option<&str>) -> [BrowserProfile; 3] {
    let saved = saved_bots(saved);
    std::array::from_fn(|i| match saved[i] {
        BrowserProfile::Industrialist => BrowserProfile::Terraformer,
        chosen if bot(chosen.name()).is_some() => chosen,
        _ => DEFAULT_BOTS[i],
    })
}

pub fn migrate(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS gr_lobbies(
        table_id TEXT PRIMARY KEY REFERENCES solo_tables(id) ON DELETE CASCADE,
        invite TEXT NOT NULL UNIQUE, ai_rivals INTEGER NOT NULL DEFAULT 3,
        difficulty TEXT NOT NULL DEFAULT 'standard', status TEXT NOT NULL DEFAULT 'waiting',
        created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS gr_lobby_seats(
        table_id TEXT NOT NULL REFERENCES gr_lobbies(table_id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES accounts(id), joined INTEGER NOT NULL,
        PRIMARY KEY(table_id,user_id));",
    )?;
    // Additive: rooms created before the Prestige-target setting keep the 31.36 default.
    let has_target = db
        .prepare("PRAGMA table_info(gr_lobbies)")?
        .query_map([], |r| r.get::<_, String>(1))?
        .any(|c| c.as_deref() == Ok("victory_target"));
    if !has_target {
        db.execute_batch(
            "ALTER TABLE gr_lobbies ADD COLUMN victory_target INTEGER NOT NULL DEFAULT 40;",
        )?;
    }
    let has_portal = db
        .prepare("PRAGMA table_info(gr_lobbies)")?
        .query_map([], |r| r.get::<_, String>(1))?
        .any(|c| c.as_deref() == Ok("corner_portal"));
    if !has_portal {
        db.execute_batch(
            "ALTER TABLE gr_lobbies ADD COLUMN corner_portal INTEGER NOT NULL DEFAULT 0;",
        )?;
    }
    let has_engine = db
        .prepare("PRAGMA table_info(gr_lobbies)")?
        .query_map([], |r| r.get::<_, String>(1))?
        .any(|c| c.as_deref() == Ok("dormant_engine"));
    if !has_engine {
        db.execute_batch(
            "ALTER TABLE gr_lobbies ADD COLUMN dormant_engine INTEGER NOT NULL DEFAULT 0;",
        )?;
    }
    let has_bots = db
        .prepare("PRAGMA table_info(gr_lobbies)")?
        .query_map([], |r| r.get::<_, String>(1))?
        .any(|c| c.as_deref() == Ok("bot_profiles"));
    if !has_bots {
        db.execute_batch("ALTER TABLE gr_lobbies ADD COLUMN bot_profiles TEXT;")?;
    }
    // Rooms still waiting while games went to 100 Prestige move to the matching new target.
    // Started tables keep the target and the engine they were dealt with.
    db.execute_batch(
        "UPDATE gr_lobbies SET victory_target=CASE victory_target
        WHEN 70 THEN 20 WHEN 100 THEN 30 WHEN 130 THEN 40 WHEN 170 THEN 50 ELSE 60 END
        WHERE status='waiting' AND victory_target IN (70,100,130,170,200);",
    )?;
    Ok(())
}

/// Settings a started table hands to the browser engine for its new game: the
/// waiting room's choice, or the one made when the game was started alone.
pub fn table_settings(db: &Connection, table_id: &str) -> ApiResult<Option<serde_json::Value>> {
    let settings = db
        .query_row(
            "SELECT coalesce((SELECT victory_target FROM gr_lobbies WHERE table_id=t.id),t.victory_target),t.bot_profiles,
                coalesce((SELECT corner_portal FROM gr_lobbies WHERE table_id=t.id),t.corner_portal),
                coalesce((SELECT dormant_engine FROM gr_lobbies WHERE table_id=t.id),t.dormant_engine)
         FROM solo_tables t WHERE t.id=?",
            [table_id],
            |r| {
                Ok((
                    r.get::<_, Option<u32>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, bool>(3)?,
                ))
            },
        )
        .optional()
        .map_err(internal)?;
    let Some((target, profiles, portal, engine)) = settings else {
        return Ok(None);
    };
    if target.is_none() && profiles.is_none() && !portal && !engine {
        return Ok(None);
    }
    let profiles = profiles
        .map(|text| serde_json::from_str::<Vec<String>>(&text))
        .transpose()
        .map_err(internal)?;
    Ok(Some(
        json!({"victory_target":target,"bot_profiles":profiles,"corner_portal":portal,"dormant_engine":engine}),
    ))
}

/// Opens a waiting room for a freshly created table and returns its invite token.
pub fn open(db: &Connection, table_id: &str) -> ApiResult<String> {
    let invite =
        uuid::Uuid::new_v4().simple().to_string() + &uuid::Uuid::new_v4().simple().to_string();
    db.execute(
        "INSERT INTO gr_lobbies(table_id,invite,created,victory_target) VALUES(?,?,?,?)",
        params![table_id, invite, now(), DEFAULT_VICTORY_TARGET],
    )
    .map_err(internal)?;
    Ok(invite)
}

pub fn url(id: &str) -> String {
    format!("/?game=galactic-reach#lobby/{id}")
}

/// Where the host waits for a table that has not started: the waiting screen that
/// holds its player link once it is played with others, else this waiting room.
pub fn host_url(db: &Connection, id: &str) -> ApiResult<String> {
    Ok(if crate::tabletop::enabled(db, id)? {
        format!("/tabletop/host.html?table={id}")
    } else {
        url(id)
    })
}

/// Why Start waits at a table played with others (rulebook #shared-tables): the same
/// condition `tabletop::check_start` refuses, in words that say what to do instead.
pub const NEEDS_A_SECOND_PERSON: &str = "Playing with others starts once a second person joins; computer rivals never count as one. Send the link, or play alone instead.";

/// The waiting-room status of a table, if it was created with one.
pub fn status(db: &Connection, table_id: &str) -> ApiResult<Option<String>> {
    db.query_row(
        "SELECT status FROM gr_lobbies WHERE table_id=?",
        [table_id],
        |r| r.get(0),
    )
    .optional()
    .map_err(internal)
}

/// Waiting rooms this account joined as a guest, for the table shelf.
pub fn joined(db: &Connection, user_id: &str) -> ApiResult<Vec<serde_json::Value>> {
    let mut query = db
        .prepare(
            "SELECT t.id,t.name,coalesce(g.status,l.status),(SELECT count(*) FROM gr_lobby_seats s2 WHERE s2.table_id=t.id),g.id IS NOT NULL
             FROM gr_lobby_seats s JOIN gr_lobbies l USING(table_id) JOIN solo_tables t ON t.id=s.table_id
             LEFT JOIN gr_shared_tables g ON g.id=t.id
             WHERE s.user_id=? ORDER BY s.joined DESC",
        )
        .map_err(internal)?;
    let rows = query
        .query_map([user_id], |r| {
            Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"game":"galactic-reach",
                "rules_version":galactic_reach::RULES,"status":r.get::<_,String>(2)?,
                "players":1+r.get::<_,u32>(3)?,"round":1,"guest":true,
                "url":if r.get::<_,bool>(4)? {crate::shared::url(&r.get::<_,String>(0)?)} else {url(&r.get::<_,String>(0)?)}}))
        })
        .map_err(internal)?;
    rows.collect::<Result<_, _>>().map_err(internal)
}

struct Lobby {
    name: String,
    owner: (String, String),
    invite: String,
    ai_rivals: u32,
    difficulty: String,
    victory_target: u32,
    corner_portal: bool,
    dormant_engine: bool,
    /// The host's bots, in the order the empty seats take them.
    bots: [BrowserProfile; 3],
    status: String,
    guests: Vec<(String, String)>,
    /// Started as a shared table (friends seated), not a solo browser table.
    shared: bool,
    /// Played with others (it has a tabletop room): Start needs a second person.
    paired: bool,
}
impl Lobby {
    fn humans(&self) -> u32 {
        1 + self.guests.len() as u32
    }
    /// The bots now at the table: one for each seat nobody has taken.
    fn seated_bots(&self) -> &[BrowserProfile] {
        &self.bots[..self.ai_rivals as usize]
    }
    fn member(&self, id: &str) -> bool {
        self.owner.0 == id || self.guests.iter().any(|g| g.0 == id)
    }
    /// Why Start cannot open this configuration yet, if it cannot.
    fn blocked(&self) -> Option<&'static str> {
        if self.paired && self.guests.is_empty() {
            Some(NEEDS_A_SECOND_PERSON)
        } else if self.humans() + self.ai_rivals != SEATS {
            Some("The current rules always seat four factions.")
        } else if self.difficulty != "standard" {
            Some("Easy rivals (Wanderer) play in the AI arena but not yet in the browser game.")
        } else {
            None
        }
    }
}

fn load(db: &Connection, id: &str) -> ApiResult<Lobby> {
    let found = db
        .query_row(
            "SELECT t.name,t.owner_id,a.name,l.invite,l.ai_rivals,l.difficulty,l.status,l.victory_target,l.corner_portal,l.dormant_engine,l.bot_profiles
             FROM gr_lobbies l JOIN solo_tables t ON t.id=l.table_id JOIN accounts a ON a.id=t.owner_id
             WHERE l.table_id=?",
            [id],
            |r| {
                let status: String = r.get(6)?;
                let bots: Option<String> = r.get(10)?;
                Ok(Lobby {
                    name: r.get(0)?,
                    owner: (r.get(1)?, r.get(2)?),
                    invite: r.get(3)?,
                    ai_rivals: r.get(4)?,
                    difficulty: r.get(5)?,
                    victory_target: r.get(7)?,
                    corner_portal: r.get(8)?,
                    dormant_engine: r.get(9)?,
                    bots: if status == "waiting" {
                        waiting_bots(bots.as_deref())
                    } else {
                        saved_bots(bots.as_deref())
                    },
                    status,
                    guests: vec![],
                    shared: false,
                    paired: false,
                })
            },
        )
        .optional()
        .map_err(internal)?;
    let mut lobby = found.ok_or(ApiError(
        StatusCode::NOT_FOUND,
        "This waiting room does not exist.".into(),
    ))?;
    let mut query = db
        .prepare("SELECT a.id,a.name FROM gr_lobby_seats s JOIN accounts a ON a.id=s.user_id WHERE s.table_id=? ORDER BY s.joined,a.id")
        .map_err(internal)?;
    lobby.guests = query
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(internal)?
        .collect::<Result<_, _>>()
        .map_err(internal)?;
    lobby.shared = crate::shared::status(db, id)?.is_some();
    lobby.paired = crate::tabletop::enabled(db, id)?;
    // Bots fill every seat a person has not taken, and the host chooses which.
    // Fewer or Easy rivals return once built.
    lobby.ai_rivals = SEATS - lobby.humans();
    lobby.difficulty = "standard".into();
    Ok(lobby)
}

fn view(app: &App, id: &str, lobby: &Lobby, me: &str) -> serde_json::Value {
    let host = lobby.owner.0 == me;
    let mut seats = vec![json!({"kind":"host","name":lobby.owner.1,"you":host})];
    seats.extend(
        lobby
            .guests
            .iter()
            .map(|(gid, name)| json!({"kind":"friend","name":name,"you":gid==me})),
    );
    let open = SEATS - lobby.humans() - lobby.ai_rivals;
    for bot in lobby.seated_bots() {
        seats.push(
            json!({"kind":"ai","difficulty":lobby.difficulty,"bot":bot.name(),"name":bot.title()}),
        );
    }
    seats.extend((0..open).map(|_| json!({"kind":"open"})));
    json!({
        "id":id,"name":lobby.name,"status":lobby.status,"host":host,"member":lobby.member(me),
        "rules_version":galactic_reach::RULES,"ai_rivals":lobby.ai_rivals,"difficulty":lobby.difficulty,
        "victory_target":lobby.victory_target,"victory_targets":VICTORY_TARGETS,
        "corner_portal":lobby.corner_portal,"dormant_engine":lobby.dormant_engine,
        "bot_profiles":lobby.bots.map(|bot|bot.name()),
        "bots":BOTS.map(|(bot,about)|json!({"id":bot.name(),"name":bot.title(),"about":about})),
        "levels":LEVELS.map(|(id,name)|json!({"id":id,"name":name})),
        "max_ai_rivals":SEATS-lobby.humans(),"min_ai_rivals":u32::from(lobby.humans()==1),
        "difficulties":DIFFICULTIES.iter().map(|(id,name,about)|json!({"id":id,"name":name,"description":about})).collect::<Vec<_>>(),
        "seats":seats,"blocked":lobby.blocked(),"paired":lobby.paired,
        "invite_url":host.then(|| format!("{}/?game=galactic-reach#lobby/{id}/{}", app.origin, lobby.invite)),
        "shared": lobby.shared,
        "table_url":(lobby.status=="started").then(|| if lobby.shared { crate::shared::url(id) } else { format!("/galactic-reach/?table={id}") }),
    })
}

/// What a friend who waits sees of the host's choices.
pub fn choices(db: &Connection, id: &str) -> ApiResult<serde_json::Value> {
    let lobby = load(db, id)?;
    let bots: Vec<_> = lobby.seated_bots().iter().map(|bot| bot.title()).collect();
    Ok(json!({
        "bots":bots,"victory_target":lobby.victory_target,"corner_portal":lobby.corner_portal,
        "dormant_engine":lobby.dormant_engine,
    }))
}

#[derive(Deserialize, Default)]
pub struct Invite {
    #[serde(default)]
    invite: Option<String>,
}
fn valid_id(id: &str) -> ApiResult<()> {
    if id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(bad("Invalid table link."))
    }
}
fn invited(lobby: &Lobby, invite: Option<&str>) -> bool {
    invite.is_some_and(|t| t.len() == lobby.invite.len() && t == lobby.invite)
}

/// Members see the room; anyone holding the invite link may preview it before joining.
pub async fn get(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(q): Query<Invite>,
) -> ApiResult<Json<serde_json::Value>> {
    valid_id(&id)?;
    let u = user(&app, &headers)?;
    let db = app.store.0.lock().map_err(internal)?;
    let lobby = load(&db, &id)?;
    if !lobby.member(&u.id) && !invited(&lobby, q.invite.as_deref()) {
        return Err(ApiError(
            StatusCode::NOT_FOUND,
            "This waiting room does not exist.".into(),
        ));
    }
    Ok(Json(view(&app, &id, &lobby, &u.id)))
}

pub async fn join(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Invite>,
) -> ApiResult<Json<serde_json::Value>> {
    valid_id(&id)?;
    let u = user(&app, &headers)?;
    let db = app.store.0.lock().map_err(internal)?;
    let lobby = load(&db, &id)?;
    if !invited(&lobby, input.invite.as_deref()) && !lobby.member(&u.id) {
        return Err(ApiError(
            StatusCode::NOT_FOUND,
            "This waiting room does not exist.".into(),
        ));
    }
    if !lobby.member(&u.id) {
        if lobby.status != "waiting" {
            return Err(bad("This game has already started."));
        }
        if lobby.humans() >= SEATS {
            return Err(bad("Every seat at this table is taken."));
        }
        db.execute(
            "INSERT INTO gr_lobby_seats(table_id,user_id,joined) VALUES(?,?,?)",
            params![id, u.id, now()],
        )
        .map_err(internal)?;
        // A friend takes an AI seat when the table is full.
        db.execute(
            "UPDATE gr_lobbies SET ai_rivals=min(ai_rivals,?) WHERE table_id=?",
            params![SEATS - lobby.humans() - 1, id],
        )
        .map_err(internal)?;
    }
    Ok(Json(view(&app, &id, &load(&db, &id)?, &u.id)))
}

pub async fn leave(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    valid_id(&id)?;
    let u = user(&app, &headers)?;
    let db = app.store.0.lock().map_err(internal)?;
    db.execute(
        "DELETE FROM gr_lobby_seats WHERE table_id=? AND user_id=?",
        params![id, u.id],
    )
    .map_err(internal)?;
    Ok(Json(json!({"left":true})))
}

#[derive(Deserialize)]
pub struct Settings {
    ai_rivals: u32,
    difficulty: String,
    #[serde(default = "default_victory_target")]
    victory_target: u32,
    #[serde(default)]
    corner_portal: bool,
    #[serde(default)]
    dormant_engine: bool,
    /// Every bot the room keeps, also those a friend has replaced; left out, they stay.
    #[serde(default)]
    bot_profiles: Option<[String; 3]>,
}
fn default_victory_target() -> u32 {
    DEFAULT_VICTORY_TARGET
}
fn host_lobby(db: &Connection, id: &str, me: &str) -> ApiResult<Lobby> {
    valid_id(id)?;
    let lobby = load(db, id)?;
    if lobby.owner.0 != me {
        return Err(ApiError(
            StatusCode::FORBIDDEN,
            "Only the host can change this table.".into(),
        ));
    }
    if lobby.status != "waiting" {
        return Err(bad("This game has already started."));
    }
    Ok(lobby)
}

pub async fn settings(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Settings>,
) -> ApiResult<Json<serde_json::Value>> {
    let u = user(&app, &headers)?;
    let db = app.store.0.lock().map_err(internal)?;
    let lobby = host_lobby(&db, &id, &u.id)?;
    if input.ai_rivals != lobby.ai_rivals || input.difficulty != lobby.difficulty {
        return Err(bad(
            "The table changed. Bots fill every seat not taken by a player.",
        ));
    }
    // The host's table choices: the Prestige target (rules #victory-target), the
    // corner portal (rules #corner-portals), the Dormant Engine (rules #dormant-engine)
    // and the bots (rules #shared-tables).
    if !VICTORY_TARGETS.contains(&input.victory_target) {
        return Err(bad("Choose a listed Prestige target."));
    }
    let bots = match input.bot_profiles.map(|names| names.map(|name| bot(&name))) {
        None => lobby.bots,
        Some([Some(a), Some(b), Some(c)]) => [a, b, c],
        Some(_) => return Err(bad("Choose a listed bot for each empty seat.")),
    };
    let bots = serde_json::to_string(&bots.map(|bot| bot.name())).map_err(internal)?;
    db.execute(
        "UPDATE gr_lobbies SET victory_target=?,corner_portal=?,dormant_engine=?,bot_profiles=? WHERE table_id=?",
        params![
            input.victory_target,
            input.corner_portal,
            input.dormant_engine,
            bots,
            id
        ],
    )
    .map_err(internal)?;
    Ok(Json(view(&app, &id, &load(&db, &id)?, &u.id)))
}

pub async fn start(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    let u = user(&app, &headers)?;
    let paired = {
        let db = app.store.0.lock().map_err(internal)?;
        crate::tabletop::enabled(&db, &id)?
    };
    if paired {
        return crate::tabletop::start_paired(State(app), headers, Path(id)).await;
    }
    let lobby = {
        let db = app.store.0.lock().map_err(internal)?;
        host_lobby(&db, &id, &u.id)?
    };
    if let Some(reason) = lobby.blocked() {
        return Err(ApiError(StatusCode::CONFLICT, reason.into()));
    }
    if !lobby.guests.is_empty() {
        // People take random seats (rulebook #shared-tables); the host's bots fill the rest.
        let people: Vec<(String, String)> = std::iter::once(lobby.owner.clone())
            .chain(lobby.guests.iter().cloned())
            .collect();
        let seats = crate::shared::random_seats(&people, &lobby.bots, &mut rand::thread_rng());
        #[cfg(test)]
        let seats = match app.shared.seed {
            Some(seed) => crate::shared::random_seats(
                &people,
                &lobby.bots,
                &mut <rand::rngs::StdRng as rand::SeedableRng>::from_seed(seed),
            ),
            None => seats,
        };
        app.shared
            .open(crate::shared::log::Table {
                id: id.clone(),
                name: lobby.name.clone(),
                rules: app.shared.channel.rules.clone(),
                authority: String::new(),
                status: "active".into(),
                seats,
                victory_target: lobby.victory_target,
                corner_portal: lobby.corner_portal,
                dormant_engine: lobby.dormant_engine,
                committed_only: false,
                parallel_turns: true,
            })
            .await?;
    }
    let db = app.store.0.lock().map_err(internal)?;
    db.execute(
        "UPDATE gr_lobbies SET status='started' WHERE table_id=?",
        [&id],
    )
    .map_err(internal)?;
    Ok(Json(view(&app, &id, &load(&db, &id)?, &u.id)))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_waiting_room_from_the_100_prestige_scale_moves_to_the_matching_target() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        super::migrate(&db).unwrap();
        for (id, status, target) in [
            ("a", "waiting", 130),
            ("b", "started", 130),
            ("c", "waiting", 50),
        ] {
            db.execute(
                "INSERT INTO gr_lobbies(table_id,invite,created,status,victory_target) VALUES(?,?,0,?,?)",
                rusqlite::params![id, id, status, target],
            )
            .unwrap();
        }
        super::migrate(&db).unwrap();
        let targets: Vec<u32> = db
            .prepare("SELECT victory_target FROM gr_lobbies ORDER BY table_id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(targets, [40, 130, 50]);
    }
    #[test]
    fn a_waiting_room_keeps_its_bots_unless_they_are_no_longer_offered() {
        let bots = |saved| super::waiting_bots(saved).map(|bot| bot.name());
        let default = ["warlord", "terraformer", "expansionist"];
        assert_eq!(bots(None), default);
        assert_eq!(
            bots(Some(r#"["maxbot","industrialist","archaeologist-easy"]"#)),
            ["warlord", "terraformer", "archaeologist-easy"]
        );
        assert_eq!(bots(Some(r#"["warlord","unknown","maxbot"]"#)), default);
        for name in ["warlord", "warlord-moderate", "terraformer-easy"] {
            assert_eq!(super::bot(name).map(|bot| bot.name()), Some(name));
        }
        for name in ["maxbot", "maxbot-easy", "warlord-hard", "economy", ""] {
            assert!(super::bot(name).is_none(), "{name}");
        }
    }
    #[test]
    fn rulebook_masthead_names_the_current_rules() {
        let book = include_str!("../../../prototypes/galactic-reach/rulebook.html");
        let version = galactic_reach::RULES.rsplit('/').next().unwrap();
        assert!(book.contains(&format!(
            "{} · {version}",
            galactic_reach::EXPERIMENT.to_uppercase()
        )));
    }
}
