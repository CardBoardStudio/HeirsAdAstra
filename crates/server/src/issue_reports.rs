//! Issue reports from the table (rulebook #report-issue, docs/issue-reports.md).
//! A player files what they see: a screenshot, a short note, and the game state,
//! rules version, round, window size and time. Filing takes a signed-in account,
//! or a local identity where this host already allows local play (`DEV_AUTH`).
//! Reports stay in this server's database and go nowhere else. Only an
//! administrator lists them, opens their screenshots or downloads their state.
use crate::*;
use base64::Engine as _;
use rusqlite::{Connection, OptionalExtension, params};

/// The largest screenshot kept, decoded. The table's own capture is a JPEG well under it.
pub const IMAGE_LIMIT: usize = 2 * 1024 * 1024;
/// The largest game state kept, as JSON. A long game's save with its history fits.
pub const STATE_LIMIT: usize = 4 * 1024 * 1024;
pub const NOTE_LIMIT: usize = 2000;
/// The request limit for filing: the screenshot as base64, the state and the small fields.
pub const BODY_LIMIT: usize = IMAGE_LIMIT.div_ceil(3) * 4 + STATE_LIMIT + 64 * 1024;
/// Reports one account may file in an hour, so one player cannot fill the disk.
const PER_HOUR: u32 = 20;
/// The admin list shows the newest reports; `truncated` says when there are more.
const LIST_LIMIT: usize = 200;

pub fn migrate(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS issue_reports(
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL, name TEXT NOT NULL,
        created INTEGER NOT NULL, note TEXT NOT NULL, rules_version TEXT NOT NULL,
        round INTEGER, viewport TEXT NOT NULL, page TEXT NOT NULL, interface TEXT NOT NULL,
        image_type TEXT NOT NULL, image BLOB NOT NULL, state TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS issue_reports_created ON issue_reports(created);
        CREATE INDEX IF NOT EXISTS issue_reports_account ON issue_reports(account_id,created);",
    )
}

#[derive(Deserialize)]
pub struct Viewport {
    width: u32,
    height: u32,
    #[serde(default = "unit_scale")]
    scale: f64,
}
fn unit_scale() -> f64 {
    1.0
}

#[derive(Deserialize)]
pub struct Filing {
    #[serde(default)]
    note: String,
    /// A `data:image/jpeg;base64,` or `data:image/png;base64,` URL, or empty
    /// when the page could not take one: a report is still worth filing.
    #[serde(default)]
    image: String,
    rules_version: String,
    #[serde(default)]
    round: Option<u32>,
    viewport: Viewport,
    /// The page's path and the query that names its table, if any.
    #[serde(default)]
    page: String,
    /// Which interface was showing: Willem's or Max's.
    #[serde(default)]
    interface: String,
    state: serde_json::Value,
}

#[derive(Debug)]
struct Report {
    note: String,
    rules_version: String,
    round: Option<u32>,
    viewport: String,
    page: String,
    interface: String,
    image_type: &'static str,
    image: Vec<u8>,
    state: String,
}

fn printable(text: &str, max: usize, keep: &[char]) -> bool {
    text.chars().count() <= max && !text.chars().any(|c| c.is_control() && !keep.contains(&c))
}

/// The screenshot's type and bytes, checked against its limit and its magic
/// number; none when the page sent none.
fn screenshot(data: &str) -> ApiResult<(&'static str, Vec<u8>)> {
    if data.is_empty() {
        return Ok(("", vec![]));
    }
    let (kind, magic, encoded): (_, &[u8], _) =
        if let Some(rest) = data.strip_prefix("data:image/jpeg;base64,") {
            ("image/jpeg", b"\xff\xd8\xff", rest)
        } else if let Some(rest) = data.strip_prefix("data:image/png;base64,") {
            ("image/png", b"\x89PNG\r\n\x1a\n", rest)
        } else {
            return Err(bad("Attach the screenshot as a JPEG or PNG."));
        };
    let too_large = || {
        bad(format!(
            "The screenshot is over {} MB.",
            IMAGE_LIMIT / 1024 / 1024
        ))
    };
    if encoded.len() > IMAGE_LIMIT.div_ceil(3) * 4 {
        return Err(too_large());
    }
    let image = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| bad("The screenshot could not be read."))?;
    if !image.starts_with(magic) {
        return Err(bad("The screenshot is not the image it says it is."));
    }
    if image.len() > IMAGE_LIMIT {
        return Err(too_large());
    }
    Ok((kind, image))
}

/// Checks a filing against the limits and returns what is stored.
fn validate(input: &Filing) -> ApiResult<Report> {
    let note = input.note.trim();
    if !printable(note, NOTE_LIMIT, &['\n', '\t']) {
        return Err(bad(format!(
            "Keep the note under {NOTE_LIMIT} printable characters."
        )));
    }
    let rules = input.rules_version.trim();
    if rules.is_empty()
        || rules.len() > 64
        || !rules
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"./+_-".contains(&b))
    {
        return Err(bad("Name the rules version, such as galactic-reach/39.44."));
    }
    if input.round.is_some_and(|round| round > 10_000) {
        return Err(bad("The round is out of range."));
    }
    let Viewport {
        width,
        height,
        scale,
    } = input.viewport;
    if !(1..=16_384).contains(&width)
        || !(1..=16_384).contains(&height)
        || !(scale > 0.0 && scale <= 8.0)
    {
        return Err(bad("The window size is out of range."));
    }
    let page = input.page.trim();
    if !printable(page, 300, &[]) || !(page.is_empty() || page.starts_with('/')) {
        return Err(bad("The page must be a path on this site."));
    }
    let interface = input.interface.trim();
    if !printable(interface, 40, &[]) {
        return Err(bad("Name the interface in under 40 characters."));
    }
    let (image_type, image) = screenshot(&input.image)?;
    if !input.state.is_object() {
        return Err(bad("Attach the game state as a JSON object."));
    }
    let state = serde_json::to_string(&input.state).map_err(internal)?;
    if state.len() > STATE_LIMIT {
        return Err(bad(format!(
            "The game state is over {} MB.",
            STATE_LIMIT / 1024 / 1024
        )));
    }
    Ok(Report {
        note: note.into(),
        rules_version: rules.into(),
        round: input.round,
        viewport: format!("{width}x{height}@{scale}"),
        page: page.into(),
        interface: interface.into(),
        image_type,
        image,
        state,
    })
}

/// Files a report. The account is whoever is signed in: an invite-only host has
/// already refused anyone who is not a member before this runs.
pub async fn file(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<Filing>,
) -> ApiResult<Json<serde_json::Value>> {
    let u = user(&app, &headers)?;
    let report = validate(&input)?;
    let db = app.store.0.lock().map_err(internal)?;
    let recent: u32 = db
        .query_row(
            "SELECT count(*) FROM issue_reports WHERE account_id=? AND created>?",
            params![u.id, now().saturating_sub(3600)],
            |r| r.get(0),
        )
        .map_err(internal)?;
    if recent >= PER_HOUR {
        return Err(ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            format!("You have sent {PER_HOUR} reports this hour. Try again later."),
        ));
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    db.execute(
        "INSERT INTO issue_reports(id,account_id,name,created,note,rules_version,round,viewport,page,interface,image_type,image,state)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        params![
            id,
            u.id,
            u.name,
            now(),
            report.note,
            report.rules_version,
            report.round,
            report.viewport,
            report.page,
            report.interface,
            report.image_type,
            report.image,
            report.state
        ],
    )
    .map_err(internal)?;
    Ok(Json(json!({"id":id,"saved":true})))
}

/// Every report, newest first, without its screenshot or state (those have their own URLs).
pub async fn list(
    State(app): State<App>,
    headers: HeaderMap,
) -> ApiResult<Json<serde_json::Value>> {
    invites::admin(&app, &headers)?;
    let db = app.store.0.lock().map_err(internal)?;
    let total: u64 = db
        .query_row("SELECT count(*) FROM issue_reports", [], |r| r.get(0))
        .map_err(internal)?;
    let mut query = db
        .prepare(
            "SELECT id,account_id,name,created,note,rules_version,round,viewport,page,interface,length(image),length(state)
             FROM issue_reports ORDER BY created DESC,rowid DESC LIMIT ?",
        )
        .map_err(internal)?;
    let rows = query
        .query_map([LIST_LIMIT as u64], |r| {
            let id: String = r.get(0)?;
            let account: String = r.get(1)?;
            Ok(json!({
                "id": id, "account_id": account, "sign_in": admin::sign_in(&account),
                "name": r.get::<_, String>(2)?, "created": r.get::<_, u64>(3)?,
                "note": r.get::<_, String>(4)?, "rules_version": r.get::<_, String>(5)?,
                "round": r.get::<_, Option<u32>>(6)?, "viewport": r.get::<_, String>(7)?,
                "page": r.get::<_, String>(8)?, "interface": r.get::<_, String>(9)?,
                "image_bytes": r.get::<_, u64>(10)?, "state_bytes": r.get::<_, u64>(11)?,
                "image_url": (r.get::<_, u64>(10)? > 0).then(|| format!("/api/admin/reports/{id}/image")),
                "state_url": format!("/api/admin/reports/{id}/state"),
            }))
        })
        .map_err(internal)?;
    let reports = rows.collect::<Result<Vec<_>, _>>().map_err(internal)?;
    Ok(Json(json!({
        "reports": reports,
        "total": total,
        "truncated": total as usize > LIST_LIMIT,
        "limits": {"image_bytes": IMAGE_LIMIT, "state_bytes": STATE_LIMIT, "note_chars": NOTE_LIMIT},
    })))
}

fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "No such report.".into())
}

fn stored<T: rusqlite::types::FromSql>(
    app: &App,
    id: &str,
    column: &str,
) -> ApiResult<(T, String)> {
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(not_found());
    }
    let db = app.store.0.lock().map_err(internal)?;
    db.query_row(
        &format!("SELECT {column},image_type FROM issue_reports WHERE id=?"),
        [id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(internal)?
    .ok_or_else(not_found)
}

/// The screenshot, for the admin page's `<img>`.
pub async fn image(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    invites::admin(&app, &headers)?;
    let (bytes, kind): (Vec<u8>, String) = stored(&app, &id, "image")?;
    if bytes.is_empty() {
        return Err(ApiError(
            StatusCode::NOT_FOUND,
            "This report has no screenshot.".into(),
        ));
    }
    Ok(([(header::CONTENT_TYPE, kind)], bytes).into_response())
}

/// The game state as the player's page held it, as a JSON download.
pub async fn state(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    invites::admin(&app, &headers)?;
    let (text, _): (String, String) = stored(&app, &id, "state")?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/json".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"issue-report-{id}-state.json\""),
            ),
        ],
        text,
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{app, call};
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    const JPEG: &[u8] = b"\xff\xd8\xff\xe0 a tiny stand-in for a capture";
    fn jpeg(bytes: &[u8]) -> String {
        format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )
    }
    fn filing() -> serde_json::Value {
        json!({
            "note": "  The Move card would not play.  ",
            "image": jpeg(JPEG),
            "rules_version": "galactic-reach/39.44",
            "round": 3,
            "viewport": {"width": 1280, "height": 720, "scale": 2},
            "page": "/galactic-reach/?shared=0123",
            "interface": "Willem's UI",
            "state": {"kind": "guest", "save": {"state": {"round": 3}}},
        })
    }
    fn parsed(value: serde_json::Value) -> Filing {
        serde_json::from_value(value).unwrap()
    }
    fn cookie(h: &HeaderMap) -> String {
        h[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .into()
    }
    fn token(invite: &serde_json::Value) -> String {
        invite["url"]
            .as_str()
            .unwrap()
            .rsplit('/')
            .next()
            .unwrap()
            .into()
    }
    async fn register(a: &App, name: &str, invite: &str) -> String {
        let (s, h, body) = call(
            a,
            "POST",
            "/api/accounts/register",
            "",
            json!({"name":name,"invite_token":invite}),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{body}");
        cookie(&h)
    }
    /// An administrator and a member with recovery keys, on an open host.
    async fn host_and_member(a: &App) -> (String, String) {
        let setup = invites::bootstrap(a).unwrap();
        let host = register(a, "Host", &token(&setup)).await;
        let (_, _, invite) = call(
            a,
            "POST",
            "/api/admin/invites",
            &host,
            json!({"label":"Players","max_uses":3}),
        )
        .await;
        let member = register(a, "Ada", &token(&invite)).await;
        (host, member)
    }
    async fn raw(a: &App, path: &str, cookie: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
        let request = Request::builder()
            .uri(path)
            .header("cookie", cookie)
            .body(Body::empty())
            .unwrap();
        let response = router(a.clone()).oneshot(request).await.unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        let body = response.into_body().collect().await.unwrap().to_bytes();
        (status, headers, body.to_vec())
    }

    #[test]
    fn a_filing_keeps_its_note_rules_round_window_and_capture() {
        let report = validate(&parsed(filing())).unwrap();
        assert_eq!(report.note, "The Move card would not play.");
        assert_eq!(report.rules_version, "galactic-reach/39.44");
        assert_eq!(report.round, Some(3));
        assert_eq!(report.viewport, "1280x720@2");
        assert_eq!(report.image_type, "image/jpeg");
        assert_eq!(report.image, JPEG);
        assert_eq!(
            report.state,
            r#"{"kind":"guest","save":{"state":{"round":3}}}"#
        );
        let mut png = filing();
        png["image"] = json!(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nrest")
        ));
        png["note"] = json!("");
        png["round"] = json!(null);
        let report = validate(&parsed(png)).unwrap();
        assert_eq!((report.image_type, report.round), ("image/png", None));
        let mut blind = filing();
        blind["image"] = json!("");
        let report = validate(&parsed(blind)).unwrap();
        assert!(report.image_type.is_empty() && report.image.is_empty());
    }

    #[test]
    fn anything_over_the_limits_or_malformed_is_refused() {
        let refused = |change: &dyn Fn(&mut serde_json::Value)| {
            let mut input = filing();
            change(&mut input);
            validate(&parsed(input)).is_err()
        };
        let mut big = JPEG.to_vec();
        big.resize(IMAGE_LIMIT + 1, 0);
        let mut fits = JPEG.to_vec();
        fits.resize(IMAGE_LIMIT, 0);
        assert!(!refused(&|r| r["image"] = json!(jpeg(&fits))));
        assert!(refused(&|r| r["image"] = json!(jpeg(&big))));
        assert!(refused(&|r| r["image"] = json!(jpeg(b"GIF89a not a jpeg"))));
        assert!(refused(
            &|r| r["image"] = json!("data:image/gif;base64,R0lG")
        ));
        assert!(refused(
            &|r| r["image"] = json!("data:image/jpeg;base64,***")
        ));
        assert!(refused(
            &|r| r["image"] = json!("https://example.com/shot.jpg")
        ));
        assert!(!refused(&|r| r["note"] = json!("x".repeat(NOTE_LIMIT))));
        assert!(refused(&|r| r["note"] = json!("x".repeat(NOTE_LIMIT + 1))));
        assert!(!refused(&|r| r["note"] = json!("two\nlines\tand a tab")));
        assert!(refused(&|r| r["note"] = json!("bell\u{7}")));
        assert!(refused(&|r| r["state"] = json!("not an object")));
        assert!(refused(
            &|r| r["state"] = json!({"log": "x".repeat(STATE_LIMIT)})
        ));
        assert!(refused(&|r| r["rules_version"] = json!("")));
        assert!(refused(&|r| r["rules_version"] = json!("39.44 <b>")));
        assert!(refused(&|r| r["round"] = json!(10_001)));
        assert!(refused(&|r| r["viewport"]["width"] = json!(0)));
        assert!(refused(&|r| r["viewport"]["scale"] = json!(9)));
        assert!(refused(&|r| r["page"] = json!("https://elsewhere.example/")));
        assert!(refused(&|r| r["interface"] = json!("x".repeat(41))));
    }

    #[tokio::test]
    async fn players_file_reports_and_only_administrators_read_them() {
        let a = app(true);
        let (host, member) = host_and_member(&a).await;
        // Nobody signed in: nothing is filed.
        let (s, _, _) = call(&a, "POST", "/api/reports", "", filing()).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED);
        // A member with an account, and a local identity on a host that allows them.
        let (s, _, filed) = call(&a, "POST", "/api/reports", &member, filing()).await;
        assert_eq!(s, StatusCode::OK, "{filed}");
        let (_, h, _) = call(&a, "POST", "/api/auth/dev", "", json!({"name":"Local"})).await;
        let local = cookie(&h);
        let mut second = filing();
        second["note"] = json!("From the local table.");
        second["image"] = json!("");
        let (s, _, _) = call(&a, "POST", "/api/reports", &local, second).await;
        assert_eq!(s, StatusCode::OK);

        // Reading needs an administrator; a local identity never is one.
        let id = filed["id"].as_str().unwrap();
        let image = format!("/api/admin/reports/{id}/image");
        let state = format!("/api/admin/reports/{id}/state");
        for cookie in ["", member.as_str(), local.as_str()] {
            let expected = if cookie.is_empty() {
                StatusCode::UNAUTHORIZED
            } else {
                StatusCode::FORBIDDEN
            };
            for path in ["/api/admin/reports", image.as_str(), state.as_str()] {
                assert_eq!(raw(&a, path, cookie).await.0, expected, "{path}");
            }
        }
        let (s, _, listed) = call(&a, "GET", "/api/admin/reports", &host, json!({})).await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(listed["total"], 2);
        let reports = listed["reports"].as_array().unwrap();
        assert_eq!(reports[0]["name"], "Local", "newest first");
        assert_eq!(reports[0]["sign_in"], "development");
        assert!(
            reports[0]["image_url"].is_null(),
            "filed without a screenshot"
        );
        let blind = format!(
            "/api/admin/reports/{}/image",
            reports[0]["id"].as_str().unwrap()
        );
        assert_eq!(raw(&a, &blind, &host).await.0, StatusCode::NOT_FOUND);
        let ada = &reports[1];
        assert_eq!(ada["id"], filed["id"]);
        assert_eq!(ada["name"], "Ada");
        assert_eq!(ada["sign_in"], "recovery-key");
        assert_eq!(ada["note"], "The Move card would not play.");
        assert_eq!(ada["rules_version"], "galactic-reach/39.44");
        assert_eq!(ada["round"], 3);
        assert_eq!(ada["viewport"], "1280x720@2");
        assert_eq!(ada["image_url"], image.as_str());
        assert!(ada["created"].as_u64().unwrap() > 0);
        assert!(ada.get("image").is_none() && ada.get("state").is_none());
        let (s, h, bytes) = raw(&a, &image, &host).await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(h[header::CONTENT_TYPE], "image/jpeg");
        assert_eq!(bytes, JPEG);
        let (s, h, bytes) = raw(&a, &state, &host).await;
        assert_eq!(s, StatusCode::OK);
        assert!(
            h[header::CONTENT_DISPOSITION]
                .to_str()
                .unwrap()
                .starts_with("attachment;")
        );
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),
            filing()["state"]
        );
        assert_eq!(
            raw(
                &a,
                "/api/admin/reports/00000000000000000000000000000000/image",
                &host
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            raw(&a, "/api/admin/reports/..%2Fx/state", &host).await.0,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn a_host_without_local_play_takes_reports_only_from_accounts() {
        let a = app(false);
        let (_, member) = host_and_member(&a).await;
        let (s, _, _) = call(&a, "POST", "/api/auth/dev", "", json!({"name":"Local"})).await;
        assert_eq!(s, StatusCode::NOT_FOUND, "no local identities here");
        assert_eq!(
            call(&a, "POST", "/api/reports", &member, filing()).await.0,
            StatusCode::OK
        );
    }

    #[tokio::test]
    async fn invite_only_hosts_take_reports_from_members_alone() {
        let mut a = app(false);
        a.nido = Arc::new(
            nido::Config::new(true, "https://soroban-testnet.stellar.org".into())
                .unwrap()
                .with_access(access::Policy::new(true, None)),
        );
        // A Nido session as the callback leaves it, verified just now.
        let session = |seed: u8| {
            let db = a.store.0.lock().unwrap();
            let wallet = stellar_strkey::Contract([seed; 32]).to_string();
            let id = nido::ensure_account(&db, &wallet).unwrap();
            let token = accounts::issue_session(&db, &HeaderMap::new(), &id, "Pilot").unwrap();
            db.execute(
                "INSERT INTO nido_sessions VALUES(?,?,?)",
                params![digest(&token), "04aa", now()],
            )
            .unwrap();
            (wallet, format!("drawing_board_alien_v11_session={token}"))
        };
        let (_, stranger) = session(3);
        let (wallet, admin) = session(1);
        access::grant_admin(&a, &wallet).unwrap();
        let (s, _, body) = call(&a, "POST", "/api/reports", "", filing()).await;
        assert_eq!(
            (s, body["access"].clone()),
            (StatusCode::UNAUTHORIZED, json!("invite-required"))
        );
        let (s, _, body) = call(&a, "POST", "/api/reports", &stranger, filing()).await;
        assert_eq!(
            (s, body["access"].clone()),
            (StatusCode::FORBIDDEN, json!("invite-required"))
        );
        assert_eq!(
            call(&a, "GET", "/api/admin/reports", &stranger, json!({}))
                .await
                .0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            call(&a, "POST", "/api/reports", &admin, filing()).await.0,
            StatusCode::OK
        );
        let (s, _, listed) = call(&a, "GET", "/api/admin/reports", &admin, json!({})).await;
        assert_eq!((s, listed["total"].clone()), (StatusCode::OK, json!(1)));
    }

    #[tokio::test]
    async fn each_account_files_at_most_twenty_reports_an_hour() {
        let a = app(true);
        let (_, member) = host_and_member(&a).await;
        for _ in 0..PER_HOUR {
            assert_eq!(
                call(&a, "POST", "/api/reports", &member, filing()).await.0,
                StatusCode::OK
            );
        }
        assert_eq!(
            call(&a, "POST", "/api/reports", &member, filing()).await.0,
            StatusCode::TOO_MANY_REQUESTS
        );
        let (_, h, _) = call(&a, "POST", "/api/auth/dev", "", json!({"name":"Other"})).await;
        assert_eq!(
            call(&a, "POST", "/api/reports", &cookie(&h), filing())
                .await
                .0,
            StatusCode::OK,
            "the limit is per account"
        );
    }

    #[tokio::test]
    async fn a_request_over_the_body_limit_is_refused_before_it_is_read() {
        let a = app(true);
        let (_, member) = host_and_member(&a).await;
        let mut input = filing();
        input["state"] = json!({"log": "x".repeat(BODY_LIMIT)});
        assert_eq!(
            call(&a, "POST", "/api/reports", &member, input).await.0,
            StatusCode::PAYLOAD_TOO_LARGE
        );
        // Other endpoints keep the server's small default limit.
        let mut card = json!({"card":"N01","vote":"like"});
        card["note"] = json!("x".repeat(20_000));
        assert_eq!(
            call(
                &a,
                "POST",
                "/api/galactic-reach/card-feedback",
                &member,
                card
            )
            .await
            .0,
            StatusCode::PAYLOAD_TOO_LARGE
        );
    }
}
