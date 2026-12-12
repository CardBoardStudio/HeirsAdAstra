use super::*;
use crate::tests::call;

fn session(headers: &HeaderMap) -> String {
    headers[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .into()
}
fn secret(link: &Value, key: &str) -> String {
    link["url"]
        .as_str()
        .unwrap()
        .split(&format!("#{key}="))
        .nth(1)
        .unwrap()
        .into()
}
// Compare the game and seat assignment while elapsed display time keeps running.
fn without_clock(mut view: Value) -> Value {
    if let Some(state) = view.get_mut("state").and_then(Value::as_object_mut) {
        state.remove("turnClock");
    }
    view
}
async fn setup() -> (App, String, String) {
    let app = crate::tests::app(true);
    let (code, h, _) = call(&app, "POST", "/api/auth/dev", "", json!({"name":"Host"})).await;
    assert_eq!(code, StatusCode::OK);
    let host = session(&h);
    let (code, _, table) = call(
        &app,
        "POST",
        "/api/tables",
        &host,
        json!({"name":"Phones","game":"galactic-reach","lobby":true}),
    )
    .await;
    assert_eq!(code, StatusCode::OK, "{table}");
    (app, host, table["id"].as_str().unwrap().into())
}
async fn scoped(
    app: &App,
    id: &str,
    path: &str,
    cookie: &str,
    body: Value,
) -> (StatusCode, HeaderMap, Value) {
    call(
        app,
        "POST",
        &format!("/api/tabletop/{id}/{path}"),
        cookie,
        body,
    )
    .await
}
async fn view(app: &App, id: &str, cookie: &str) -> (StatusCode, HeaderMap, Value) {
    call(
        app,
        "GET",
        &format!("/api/tabletop/{id}/seat"),
        cookie,
        json!({}),
    )
    .await
}
async fn redeem_phone(app: &App, id: &str, link: &Value) -> String {
    let (code, h, result) =
        scoped(app, id, "redeem", "", json!({"token":secret(link,"pair")})).await;
    assert_eq!(code, StatusCode::OK, "{result}");
    session(&h)
}
async fn join_phone(app: &App, id: &str, invite: &Value, name: &str) -> (String, String) {
    let (code, h, result) = scoped(
        app,
        id,
        "join",
        "",
        json!({"invite":secret(invite,"invite"),"name":name}),
    )
    .await;
    assert_eq!(code, StatusCode::OK, "{result}");
    (session(&h), result["code"].as_str().unwrap().into())
}
async fn requests(app: &App, id: &str, host: &str) -> Value {
    call(
        app,
        "GET",
        &format!("/api/tabletop/{id}/requests"),
        host,
        json!({}),
    )
    .await
    .2
}
#[tokio::test]
async fn guest_approval_scopes_private_hands_and_reconnects_without_accounts() {
    let (mut app, host, id) = setup().await;
    let (_, _, host_link) = scoped(&app, &id, "host-phone", &host, json!({})).await;
    assert!(host_link["qr"].as_str().unwrap().contains("<svg"));
    let host_phone = redeem_phone(&app, &id, &host_link).await;
    assert_eq!(
        call(
            &app,
            "POST",
            &format!("/api/tables/{id}/lobby/start"),
            &host,
            json!({})
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    let mut cookies = vec![];
    for name in ["Ada", "Bo", "Cy"] {
        let (cookie, code) = join_phone(&app, &id, &invite, name).await;
        assert_eq!(view(&app, &id, &cookie).await.2["status"], "pending");
        assert_eq!(
            scoped(
                &app,
                &id,
                "act",
                &cookie,
                json!({"seq":0,"actions":[{"type":"pass"}]})
            )
            .await
            .0,
            StatusCode::UNAUTHORIZED
        );
        let rows = requests(&app, &id, &host).await;
        let participant = rows["requests"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["code"] == code)
            .unwrap()["participant"]
            .clone();
        let again = scoped(
            &app,
            &id,
            "join",
            &cookie,
            json!({"invite":secret(&invite,"invite"),"name":name}),
        )
        .await;
        assert_eq!(again.2["code"], code, "retry keeps one request");
        assert!(
            !scoped(
                &app,
                &id,
                "approve",
                &cookie,
                json!({"participant":participant,"approve":true})
            )
            .await
            .0
            .is_success()
        );
        let accepted = scoped(
            &app,
            &id,
            "approve",
            &host,
            json!({"participant":participant,"approve":true}),
        )
        .await;
        assert_eq!(accepted.0, StatusCode::OK, "{}", accepted.2);
        cookies.push(cookie);
    }
    assert_eq!(
        scoped(
            &app,
            &id,
            "join",
            "",
            json!({"invite":secret(&invite,"invite"),"name":"Fifth"})
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let started = call(
        &app,
        "POST",
        &format!("/api/tables/{id}/lobby/start"),
        &host,
        json!({}),
    )
    .await;
    assert_eq!(started.0, StatusCode::OK, "{}", started.2);
    let before = view(&app, &id, &host_phone).await.2;
    assert_eq!(before["committed_only"], true);
    assert_eq!(
        call(
            &app,
            "POST",
            &format!("/api/tables/{id}/lobby/start"),
            &host,
            json!({})
        )
        .await
        .0,
        StatusCode::OK,
        "start retry is idempotent"
    );
    assert_eq!(
        without_clock(before.clone()),
        without_clock(view(&app, &id, &host_phone).await.2),
        "start never rerolls"
    );
    let guest = view(&app, &id, &cookies[0]).await.2;
    assert_ne!(guest["seat"], before["seat"]);
    assert_eq!(guest["client_path"], format!("/api/tabletop/{id}/client/"));
    let hs = before["seat"].as_u64().unwrap() as usize;
    assert_eq!(guest["state"]["players"][hs]["hand"], json!([]));
    let own_card = &before["state"]["players"][hs]["hand"][0]["id"];
    let denied = scoped(
        &app,
        &id,
        "act",
        &cookies[0],
        json!({"seq":guest["seq"],"seat":hs,"actions":[{"type":"resource","card":own_card}]}),
    )
    .await;
    assert!(!denied.0.is_success(), "a guest cannot spend another hand");
    assert_eq!(view(&app, &id, &host_phone).await.2["seq"], before["seq"]);
    app.shared.snapshot_all().await;
    app.shared = table_service(&app.store, std::time::Duration::ZERO);
    assert_eq!(
        without_clock(guest.clone()),
        without_clock(view(&app, &id, &cookies[0]).await.2),
        "cookie resumes the same seat after server reload"
    );
    assert_eq!(
        view(&app, &"f".repeat(32), &cookies[0]).await.0,
        StatusCode::UNAUTHORIZED
    );
    for path in ["/api/account", "/api/tables", "/api/admin/overview"] {
        assert!(
            !call(&app, "GET", path, &cookies[0], json!({}))
                .await
                .0
                .is_success()
        );
    }
    let participant = requests(&app, &id, &host).await["requests"][0]["participant"].clone();
    let (_, _, replacement) = scoped(
        &app,
        &id,
        "repair",
        &host,
        json!({"participant":participant}),
    )
    .await;
    assert_eq!(
        view(&app, &id, &cookies[0]).await.0,
        StatusCode::UNAUTHORIZED
    );
    let renewed = redeem_phone(&app, &id, &replacement).await;
    assert_eq!(view(&app, &id, &renewed).await.2["seat"], guest["seat"]);
    let host_view = view(&app, &id, &host_phone).await.2;
    let seat = host_view["seat"].as_u64().unwrap() as usize;
    let action = json!({"seq":host_view["seq"],"actions":[{"type":"resource","card":host_view["state"]["players"][seat]["hand"][0]["id"]}]});
    let accepted = scoped(&app, &id, "act", &host_phone, action.clone()).await;
    assert_eq!(accepted.0, StatusCode::OK, "{}", accepted.2);
    let head = accepted.2["view"]["seq"].clone();
    assert_eq!(
        scoped(&app, &id, "act", &host_phone, action).await.0,
        StatusCode::CONFLICT,
        "a lost response cannot apply the same command twice"
    );
    assert_eq!(accepted.2["view"]["undo"]["available"], true);
    let undone = scoped(&app, &id, "undo", &host_phone, json!({"seq":head})).await;
    assert_eq!(undone.0, StatusCode::OK, "{}", undone.2);
    assert_eq!(undone.2["undone"], 1);
    assert_eq!(
        undone.2["view"]["state"]["players"][seat]["hand"],
        host_view["state"]["players"][seat]["hand"],
        "Undo restores the converted card to the paired player's hand"
    );
    let stale = scoped(&app, &id, "undo", &host_phone, json!({"seq":head})).await;
    assert_eq!(stale.0, StatusCode::CONFLICT, "{}", stale.2);
    let head = undone.2["view"]["seq"].clone();
    app.shared.kick(&id);
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    assert_eq!(
        view(&app, &id, &host_phone).await.2["seq"],
        head,
        "no automatic replacement of a waiting human"
    );
    let (_, _, board_link) = scoped(&app, &id, "board-grant", &host, json!({})).await;
    let board = redeem_phone(&app, &id, &board_link).await;
    assert_eq!(view(&app, &id, &board).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        call(
            &app,
            "GET",
            &format!("/api/tabletop/{id}/client/app.js"),
            &board,
            json!({})
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
}
#[tokio::test]
async fn approve_and_start_cannot_accept_a_phone_outside_the_frozen_roster() {
    let (app, host, id) = setup().await;
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    let (one, _) = join_phone(&app, &id, &invite, "One").await;
    let first = requests(&app, &id, &host).await["requests"][0]["participant"].clone();
    assert_eq!(
        scoped(
            &app,
            &id,
            "approve",
            &host,
            json!({"participant":first,"approve":true})
        )
        .await
        .0,
        StatusCode::OK
    );
    let (two, _) = join_phone(&app, &id, &invite, "Two").await;
    let second = requests(&app, &id, &host).await["requests"][1]["participant"].clone();
    let path = format!("/api/tables/{id}/lobby/start");
    let (approved, started) = tokio::join!(
        scoped(
            &app,
            &id,
            "approve",
            &host,
            json!({"participant":second,"approve":true})
        ),
        call(&app, "POST", &path, &host, json!({}))
    );
    assert_eq!(started.0, StatusCode::OK, "{}", started.2);
    let second_view = view(&app, &id, &two).await;
    if approved.0.is_success() {
        assert!(
            second_view.2.get("seat").is_some(),
            "approved phone must be seated"
        );
    } else {
        assert_eq!(second_view.2["status"], "closed");
    }
    assert!(view(&app, &id, &one).await.2.get("seat").is_some());
    assert_eq!(
        scoped(
            &app,
            &id,
            "join",
            "",
            json!({"invite":secret(&invite,"invite"),"name":"Late"})
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn board_focus_is_public_ephemeral_and_only_reaches_the_acting_phone() {
    let (app, host, id) = setup().await;
    let (_, _, host_link) = scoped(&app, &id, "host-phone", &host, json!({})).await;
    let mut phones = vec![redeem_phone(&app, &id, &host_link).await];
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    for name in ["A", "B", "C"] {
        let (cookie, code) = join_phone(&app, &id, &invite, name).await;
        let participant = requests(&app, &id, &host).await["requests"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["code"] == code)
            .unwrap()["participant"]
            .clone();
        assert_eq!(
            scoped(
                &app,
                &id,
                "approve",
                &host,
                json!({"participant":participant,"approve":true})
            )
            .await
            .0,
            StatusCode::OK
        );
        phones.push(cookie);
    }
    call(
        &app,
        "POST",
        &format!("/api/tables/{id}/lobby/start"),
        &host,
        json!({}),
    )
    .await;
    let (_, _, link) = scoped(&app, &id, "board-grant", &host, json!({})).await;
    let board = redeem_phone(&app, &id, &link).await;
    let before = app.shared.public_view(&id).await.unwrap();
    let seq = before["seq"].as_u64().unwrap();
    assert_eq!(
        scoped(
            &app,
            &id,
            "focus",
            &phones[0],
            json!({"seq":seq,"coord":"0,0"})
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    for coord in ["99,0", "1,x,2", "0,0,0"] {
        assert_eq!(
            scoped(&app, &id, "focus", &board, json!({"seq":seq,"coord":coord}))
                .await
                .0,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        scoped(
            &app,
            &id,
            "focus",
            &board,
            json!({"seq":seq-1,"coord":"0,0"})
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        scoped(&app, &id, "focus", &board, json!({"seq":seq,"coord":"0,0"}))
            .await
            .0,
        StatusCode::OK
    );
    let mut after = app.shared.public_view(&id).await.unwrap();
    let mut before = before;
    // Elapsed time is projected at each read; the position and log stay unchanged.
    before["state"].as_object_mut().unwrap().remove("turnClock");
    after["state"].as_object_mut().unwrap().remove("turnClock");
    assert_eq!(before, after, "suggestion never mutates game state or log");
    let mut recipients = 0;
    for cookie in phones {
        let v = view(&app, &id, &cookie).await.2;
        if v["active"] == v["seat"] {
            assert_eq!(v["board_focus"]["coord"], "0,0");
            recipients += 1;
        } else {
            assert!(v.get("board_focus").is_none());
        }
    }
    assert_eq!(recipients, 1);
    assert!(
        app.shared.sector_suggestion(&id, seq + 1).is_none(),
        "suggestions expire when the position changes"
    );
}

#[tokio::test]
async fn optional_board_waits_without_taking_a_seat_and_keeps_player_cookies() {
    let (app, host, id) = setup().await;
    let (_, _, host_link) = scoped(&app, &id, "host-phone", &host, json!({})).await;
    let other_device = redeem_phone(&app, &id, &host_link).await;
    let (code, h, _) = scoped(&app, &id, "play-here", &host, json!({})).await;
    assert_eq!(code, StatusCode::OK);
    let player = session(&h);
    assert_eq!(
        view(&app, &id, &other_device).await.0,
        StatusCode::OK,
        "opening here does not revoke another device"
    );
    let (code, h, _) = scoped(
        &app,
        &id,
        "play-here",
        &format!("{host}; {player}"),
        json!({}),
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert!(
        !h.contains_key(header::SET_COOKIE),
        "reopening reuses the player credential"
    );
    let (code, _, link) = scoped(&app, &id, "board-grant", &host, json!({})).await;
    assert_eq!(code, StatusCode::OK, "{link}");
    assert!(link["qr"].as_str().unwrap().contains("<svg"));
    let board = redeem_phone(&app, &id, &link).await;
    assert!(board.starts_with(&board_cookie_name(&id)));
    assert!(!player.starts_with(&board_cookie_name(&id)));
    let both = format!("{player}; {board}");
    let board_view = |cookie: String| {
        let app = &app;
        let id = &id;
        async move {
            call(
                app,
                "GET",
                &format!("/api/tabletop/{id}/board"),
                &cookie,
                json!({}),
            )
            .await
        }
    };
    let waiting = board_view(both.clone()).await;
    assert_eq!(waiting.0, StatusCode::OK);
    assert_eq!(waiting.2, json!({"status":"waiting","name":"Phones"}));
    assert_eq!(view(&app, &id, &both).await.2["status"], "waiting");
    // Old board credentials remain valid, but a board credential never becomes a player.
    let legacy = board.replacen(&board_cookie_name(&id), &cookie_name(&id), 1);
    assert_eq!(board_view(legacy.clone()).await.0, StatusCode::OK);
    assert_eq!(view(&app, &id, &legacy).await.0, StatusCode::UNAUTHORIZED);
    assert!(
        !scoped(&app, &id, "play-here", &board, json!({}))
            .await
            .0
            .is_success()
    );
    let (code, h, _) = call(
        &app,
        "POST",
        "/api/auth/dev",
        "",
        json!({"name":"Another account"}),
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(
        scoped(&app, &id, "play-here", &session(&h), json!({}))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert!(
        !call(
            &app,
            "POST",
            &format!("/api/tables/{id}/lobby/start"),
            &host,
            json!({})
        )
        .await
        .0
        .is_success(),
        "a display does not fill the second human seat"
    );
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    let (guest, _) = join_phone(&app, &id, &invite, "Guest").await;
    let pending = requests(&app, &id, &host).await;
    assert_eq!(
        scoped(
            &app,
            &id,
            "approve",
            &host,
            json!({"participant":pending["requests"][0]["participant"],"approve":true})
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        call(
            &app,
            "POST",
            &format!("/api/tables/{id}/lobby/start"),
            &host,
            json!({})
        )
        .await
        .0,
        StatusCode::OK
    );
    // Seating is randomized. Let the opening AI turns finish before capturing
    // the sequence used below; display operations do not pause the authority.
    let mut before = view(&app, &id, &both).await.2;
    for _ in 0..200 {
        if before["seats"][before["active"].as_u64().unwrap() as usize]["human"] == true {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        before = view(&app, &id, &both).await.2;
    }
    assert_eq!(
        before["seats"][before["active"].as_u64().unwrap() as usize]["human"],
        true
    );
    assert_eq!(
        before["seats"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| s["human"] == true)
            .count(),
        2
    );
    let public = board_view(both.clone()).await;
    assert_eq!(public.0, StatusCode::OK);
    assert!(
        public.2["state"]["players"]
            .as_array()
            .unwrap()
            .iter()
            .all(|p| p.get("hand").is_none())
    );
    assert_eq!(
        scoped(&app, &id, "board-revoke", &host, json!({})).await.0,
        StatusCode::OK
    );
    assert_eq!(board_view(both.clone()).await.0, StatusCode::UNAUTHORIZED);
    let seat = before["seat"].as_u64().unwrap() as usize;
    let card = &before["state"]["players"][seat]["hand"][0]["id"];
    let result = scoped(
        &app,
        &id,
        "act",
        &both,
        json!({"seq":before["seq"],"actions":[{"type":"resource","card":card}]}),
    )
    .await;
    assert_eq!(
        result.0,
        StatusCode::OK,
        "play continues after board revocation: {}",
        result.2
    );
    assert_eq!(view(&app, &id, &guest).await.0, StatusCode::OK);
    assert_eq!(view(&app, &id, &other_device).await.0, StatusCode::OK);
}

#[tokio::test]
async fn waiting_display_alone_cannot_start_the_table_as_solo() {
    let (app, host, id) = setup().await;
    assert_eq!(
        scoped(&app, &id, "board-grant", &host, json!({})).await.0,
        StatusCode::OK
    );
    let result = call(
        &app,
        "POST",
        &format!("/api/tables/{id}/lobby/start"),
        &host,
        json!({}),
    )
    .await;
    assert_eq!(result.0, StatusCode::BAD_REQUEST);
    assert!(
        result.2["error"]
            .as_str()
            .unwrap()
            .contains("two to four people")
    );
}

#[tokio::test]
async fn invitation_details_are_scoped_and_host_phone_readiness_tracks_redemption() {
    let (app, host, id) = setup().await;
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    let details = json!({"invite":secret(&invite,"invite")});
    let (code, headers, body) = scoped(&app, &id, "invite-details", "", details.clone()).await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(body, json!({"name":"Phones"}));
    assert!(!headers.contains_key(header::SET_COOKIE));
    let (code, _, _) = scoped(&app, &"a".repeat(32), "invite-details", "", details.clone()).await;
    assert_eq!(code, StatusCode::UNAUTHORIZED);
    let (code, _, _) = scoped(&app, &id, "invite-details", "", json!({"invite":"invalid"})).await;
    assert_eq!(code, StatusCode::UNAUTHORIZED);
    let (_, _, link) = scoped(&app, &id, "host-phone", &host, json!({})).await;
    let requests = format!("/api/tabletop/{id}/requests");
    assert_eq!(
        call(&app, "GET", &requests, &host, json!({})).await.2["host_device_ready"],
        false
    );
    let phone = redeem_phone(&app, &id, &link).await;
    assert_eq!(
        call(&app, "GET", &requests, &host, json!({})).await.2["host_device_ready"],
        true
    );
    assert_eq!(
        call(&app, "GET", &requests, &phone, json!({})).await.0,
        StatusCode::UNAUTHORIZED
    );
    let (guest, _) = join_phone(&app, &id, &invite, "Alex").await;
    let pending = view(&app, &id, &guest).await.2;
    assert_eq!(pending["name"], "Phones");
    assert!(pending.get("seats").is_none());
    scoped(&app, &id, "phone-invite", &host, json!({})).await;
    assert_eq!(
        scoped(&app, &id, "invite-details", "", details).await.0,
        StatusCode::UNAUTHORIZED
    );
    scoped(&app, &id, "host-phone", &host, json!({})).await;
    assert_eq!(
        call(&app, "GET", &requests, &host, json!({})).await.2["host_device_ready"],
        false
    );
}

#[tokio::test]
async fn waiting_screen_learns_whether_its_invitation_is_live_but_never_the_link() {
    let (app, host, id) = setup().await;
    assert_eq!(requests(&app, &id, &host).await["invite_live"], false);
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    let token = secret(&invite, "invite");
    let rows = requests(&app, &id, &host).await;
    assert_eq!(rows["invite_live"], true);
    assert!(!rows.to_string().contains(&token), "{rows}");
    app.store
        .0
        .lock()
        .unwrap()
        .execute("UPDATE tabletop_rooms SET invite_expires=0", [])
        .unwrap();
    assert_eq!(requests(&app, &id, &host).await["invite_live"], false);
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    assert_eq!(requests(&app, &id, &host).await["invite_live"], true);
    let (_, _) = join_phone(&app, &id, &invite, "Bea").await;
    let participant = requests(&app, &id, &host).await["requests"][0]["participant"].clone();
    scoped(
        &app,
        &id,
        "approve",
        &host,
        json!({"participant":participant,"approve":true}),
    )
    .await;
    let (code, _, started) = call(
        &app,
        "POST",
        &format!("/api/tables/{id}/lobby/start"),
        &host,
        json!({}),
    )
    .await;
    assert_eq!(code, StatusCode::OK, "{started}");
    assert_eq!(requests(&app, &id, &host).await["invite_live"], false);
}

/// A table played with others and only its host seated: the waiting room says Start
/// waits for a second person instead of offering a Start the server refuses, and the
/// game page sends the host to the same waiting screen as Your tables.
#[tokio::test]
async fn waiting_room_says_start_waits_for_a_second_person() {
    let (app, host, id) = setup().await;
    let lobby = format!("/api/tables/{id}/lobby");
    let room = call(&app, "GET", &lobby, &host, json!({})).await.2;
    assert!(room["blocked"].is_null(), "no tabletop room yet: {room}");
    assert_eq!(room["paired"], false);
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    let room = call(&app, "GET", &lobby, &host, json!({})).await.2;
    assert_eq!(room["paired"], true);
    assert_eq!(room["blocked"], crate::lobby::NEEDS_A_SECOND_PERSON);
    assert_eq!(
        room["seats"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| s["kind"] == "ai")
            .count(),
        3
    );
    let refused = call(&app, "POST", &format!("{lobby}/start"), &host, json!({})).await;
    assert_eq!(refused.0, StatusCode::BAD_REQUEST, "{}", refused.2);
    let waiting = format!("/tabletop/host.html?table={id}");
    let table = call(&app, "GET", &format!("/api/tables/{id}"), &host, json!({}))
        .await
        .2;
    assert_eq!(table["lobby_url"], waiting.as_str());
    let shelf = call(&app, "GET", "/api/tables", &host, json!({})).await.2;
    let listed = shelf
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == id.as_str())
        .unwrap();
    assert_eq!(listed["url"], waiting.as_str());
    // Once someone is let in, Start opens the game.
    join_phone(&app, &id, &invite, "Bea").await;
    let participant = requests(&app, &id, &host).await["requests"][0]["participant"].clone();
    scoped(
        &app,
        &id,
        "approve",
        &host,
        json!({"participant":participant,"approve":true}),
    )
    .await;
    let room = call(&app, "GET", &lobby, &host, json!({})).await.2;
    assert!(room["blocked"].is_null(), "{room}");
    let (code, _, started) = call(&app, "POST", &format!("{lobby}/start"), &host, json!({})).await;
    assert_eq!(code, StatusCode::OK, "{started}");
}
/// Rulebook #view-as at a table played on phones: an approved phone may watch
/// another person's seat, read-only; a phone still waiting, the public board and
/// a stranger get nothing new.
#[tokio::test]
async fn an_approved_phone_watches_another_seat_read_only() {
    let (app, host, id) = setup().await;
    let (_, _, host_link) = scoped(&app, &id, "host-phone", &host, json!({})).await;
    let host_phone = redeem_phone(&app, &id, &host_link).await;
    let (_, _, invite) = scoped(&app, &id, "phone-invite", &host, json!({})).await;
    let (ada, code) = join_phone(&app, &id, &invite, "Ada").await;
    let participant = requests(&app, &id, &host).await["requests"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["code"] == code)
        .unwrap()["participant"]
        .clone();
    let approved = scoped(
        &app,
        &id,
        "approve",
        &host,
        json!({"participant":participant,"approve":true}),
    )
    .await;
    assert_eq!(approved.0, StatusCode::OK, "{}", approved.2);
    let (waiting, _) = join_phone(&app, &id, &invite, "Late").await;
    let started = call(
        &app,
        "POST",
        &format!("/api/tables/{id}/lobby/start"),
        &host,
        json!({}),
    )
    .await;
    assert_eq!(started.0, StatusCode::OK, "{}", started.2);

    // Seating is random, so an AI rival may open. Its moves would advance the
    // table during this test; wait until a person is to move, when no rival can.
    let mut host_view = view(&app, &id, &host_phone).await.2;
    for _ in 0..200 {
        if host_view["seats"][host_view["active"].as_u64().unwrap() as usize]["human"] == true {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        host_view = view(&app, &id, &host_phone).await.2;
    }
    assert_eq!(
        host_view["seats"][host_view["active"].as_u64().unwrap() as usize]["human"],
        true
    );
    let ada_view = view(&app, &id, &ada).await.2;
    let (hs, ads) = (
        host_view["seat"].as_u64().unwrap(),
        ada_view["seat"].as_u64().unwrap(),
    );
    let watch = |cookie: String, seat: u64| {
        let app = app.clone();
        let id = id.clone();
        async move {
            call(
                &app,
                "GET",
                &format!("/api/tabletop/{id}/seat?as={seat}"),
                &cookie,
                json!({}),
            )
            .await
        }
    };
    let (s, _, watched) = watch(ada.clone(), hs).await;
    assert_eq!(s, StatusCode::OK, "{watched}");
    assert_eq!(watched["watching"]["seat"], hs);
    assert_eq!(watched["watching"]["viewer"], ads);
    assert_eq!(
        watched["state"]["players"][hs as usize]["hand"],
        host_view["state"]["players"][hs as usize]["hand"]
    );
    assert_eq!(watched["undo"]["available"], false);
    // A phone not let in, nobody, or the public board: no seat's view at all.
    assert!(watch(waiting, hs).await.2.get("state").is_none());
    assert_eq!(watch(String::new(), hs).await.0, StatusCode::UNAUTHORIZED);
    let (_, _, board_link) = scoped(&app, &id, "board-grant", &host, json!({})).await;
    let board = redeem_phone(&app, &id, &board_link).await;
    assert_eq!(watch(board, hs).await.0, StatusCode::UNAUTHORIZED);

    // Commands from a watching phone act for its own seat only.
    let card = &host_view["state"]["players"][hs as usize]["hand"][0]["id"];
    let denied = call(
        &app,
        "POST",
        &format!("/api/tabletop/{id}/act?as={hs}"),
        &ada,
        json!({"seq":host_view["seq"],"seat":hs,"actions":[{"type":"resource","card":card}]}),
    )
    .await;
    assert!(!denied.0.is_success(), "{}", denied.2);
    // The command carried the current seq, so it was refused for the seat, and
    // the table is exactly as it was.
    let after = view(&app, &id, &host_phone).await.2;
    assert_eq!(after["seq"], host_view["seq"]);
    assert_eq!(
        without_clock(after)["state"],
        without_clock(host_view)["state"]
    );
}
