//! The built site under `dist/`, with headers that let a browser keep it.
//!
//! Each file is sent with a strong ETag of its bytes, and by default with
//! `private, no-cache`: the browser keeps its copy and asks again on every
//! visit. The answer is a bodiless 304 when the bytes are the same and the new
//! file when they are not. Because the tag is the content hash, a deploy that
//! changes a file always changes its tag, so nobody keeps old code. That holds
//! even when a file's modification time moves backwards, as on a rollback or a
//! reused image layer; for this reason the time-based validators are not used.
//!
//! A script or stylesheet may be kept for a year without asking (`immutable`)
//! only when its URL carries that same hash as `?v=`. The build writes those
//! hashes into the pages (scripts/build-web.sh), but the server never trusts a
//! label: it compares `?v=` with the bytes it is about to send. A stale or
//! hand-written label (the sources' `?v=3` is not bumped on every edit) gets
//! `no-cache` instead, and a different file always means a different URL in
//! the freshly revalidated page. Pages are never kept without asking.
//!
//! `private` keeps shared caches, Cloudflare included, from storing files that
//! invite-only hosts serve to members only. Errors, redirects, partial
//! responses and everything outside this service keep the router's `no-store`.
use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tower_http::services::{ServeDir, ServeFile};

/// Kept, but checked on every visit: pages, and files not named by their hash.
pub const REVALIDATE: &str = "private, no-cache";
/// A URL whose `?v=` is the hash of the bytes sent: these bytes, forever.
pub const IMMUTABLE: &str = "private, max-age=31536000, immutable";

/// Marks a response whose Cache-Control this service set; `protect` keeps it.
#[derive(Clone, Copy)]
pub struct Cacheable;

/// Request path to (Last-Modified, Content-Length, content hash): a file is
/// hashed once per version, not on every request. A file rewritten within the
/// same second at the same length keeps its old hash until the server
/// restarts; a deploy always starts a new server.
type Tags = Arc<Mutex<HashMap<String, (HeaderValue, HeaderValue, String)>>>;

pub fn service(dir: &str) -> Router {
    Router::new()
        .fallback_service(
            ServeDir::new(dir).not_found_service(ServeFile::new(format!("{dir}/index.html"))),
        )
        .layer(middleware::from_fn_with_state(Tags::default(), revalidate))
}

async fn revalidate(State(tags): State<Tags>, mut request: Request, next: Next) -> Response {
    let headers = request.headers_mut();
    let wanted = headers.remove(header::IF_NONE_MATCH);
    // ServeDir would answer these from file times; only the content tag decides.
    for name in [
        header::IF_MODIFIED_SINCE,
        header::IF_UNMODIFIED_SINCE,
        header::IF_MATCH,
    ] {
        headers.remove(name);
    }
    // A conditional range would be checked against the time too: send it all.
    if headers.remove(header::IF_RANGE).is_some() {
        headers.remove(header::RANGE);
    }
    let path = request.uri().path().to_owned();
    let version = request.uri().query().and_then(|query| {
        query
            .split('&')
            .find_map(|pair| pair.strip_prefix("v="))
            .map(str::to_owned)
    });
    let read = request.method() == Method::GET;
    let response = next.run(request).await;
    if response.status() != StatusCode::OK {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let (Some(modified), Some(length)) = (
        parts.headers.get(header::LAST_MODIFIED).cloned(),
        parts.headers.get(header::CONTENT_LENGTH).cloned(),
    ) else {
        return Response::from_parts(parts, body);
    };
    let known = tags
        .lock()
        .unwrap()
        .get(&path)
        .filter(|(m, l, _)| *m == modified && *l == length)
        .map(|(.., tag)| tag.clone());
    let (hash, body) = match known {
        Some(hash) => (hash, body),
        // A HEAD before any GET has no bytes to hash: it stays `no-store`.
        None if !read => return Response::from_parts(parts, body),
        None => {
            let Ok(bytes) = to_bytes(body, usize::MAX).await else {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            };
            let hash = hex::encode(Sha256::digest(&bytes))[..32].to_owned();
            tags.lock()
                .unwrap()
                .insert(path, (modified, length, hash.clone()));
            (hash, Body::from(bytes))
        }
    };
    let page = parts
        .headers
        .get(header::CONTENT_TYPE)
        .is_some_and(|kind| kind.as_bytes().starts_with(b"text/html"));
    let policy = HeaderValue::from_static(match version {
        Some(version) if version == hash && !page => IMMUTABLE,
        _ => REVALIDATE,
    });
    let tag = HeaderValue::from_str(&format!("\"{hash}\"")).unwrap();
    parts.headers.remove(header::LAST_MODIFIED);
    parts.headers.insert(header::ETAG, tag.clone());
    parts.headers.insert(header::CACHE_CONTROL, policy.clone());
    parts.extensions.insert(Cacheable);
    if wanted.is_some_and(|wanted| matches(&wanted, &tag)) {
        let mut headers = HeaderMap::new();
        headers.insert(header::ETAG, tag);
        headers.insert(header::CACHE_CONTROL, policy);
        let mut unchanged = (StatusCode::NOT_MODIFIED, headers).into_response();
        unchanged.extensions_mut().insert(Cacheable);
        return unchanged;
    }
    Response::from_parts(parts, body)
}

/// If-None-Match compares weakly: Cloudflare marks a tag weak (`W/`) when it
/// compresses the file, and the bytes it decompresses to are still ours.
fn matches(wanted: &HeaderValue, tag: &HeaderValue) -> bool {
    let Ok(wanted) = wanted.to_str() else {
        return false;
    };
    let tag = tag.to_str().unwrap();
    wanted.split(',').map(str::trim).any(|candidate| {
        candidate == "*" || candidate.strip_prefix("W/").unwrap_or(candidate) == tag
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{access, nido, serve, tests::app};
    use http_body_util::BodyExt;
    use std::{fs, path::PathBuf, time::Duration};
    use tower::ServiceExt;

    fn site() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("assets-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("galactic-reach")).unwrap();
        fs::write(dir.join("index.html"), "<p>home</p>").unwrap();
        fs::write(dir.join("galactic-reach/index.html"), "<p>table</p>").unwrap();
        fs::write(dir.join("galactic-reach/app.js"), "let v = 1;").unwrap();
        dir
    }
    async fn get(
        app: &crate::App,
        dir: &std::path::Path,
        path: &str,
        headers: &[(&str, &str)],
    ) -> (StatusCode, HeaderMap, String) {
        let mut request = axum::http::Request::get(path);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = serve(app.clone(), dir.to_str().unwrap())
            .oneshot(request.body(Body::empty()).unwrap())
            .await
            .unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        let body = response.into_body().collect().await.unwrap().to_bytes();
        (status, headers, String::from_utf8(body.to_vec()).unwrap())
    }
    fn cache(headers: &HeaderMap) -> &str {
        headers[header::CACHE_CONTROL].to_str().unwrap()
    }
    fn hash_of(headers: &HeaderMap) -> String {
        headers[header::ETAG]
            .to_str()
            .unwrap()
            .trim_matches('"')
            .into()
    }

    #[tokio::test]
    async fn built_files_revalidate_by_content_and_everything_else_is_never_stored() {
        let (a, dir) = (app(true), site());
        // Static files and pages alike: kept, but checked on every visit.
        for path in [
            "/",
            "/galactic-reach/",
            "/galactic-reach/index.html",
            "/galactic-reach/app.js",
            "/galactic-reach/app.js?v=playtest-label",
        ] {
            let (status, headers, _) = get(&a, &dir, path, &[]).await;
            assert_eq!(status, StatusCode::OK, "{path}");
            assert_eq!(cache(&headers), REVALIDATE, "{path}");
            assert!(headers.contains_key(header::ETAG), "{path}");
            assert!(!headers.contains_key(header::LAST_MODIFIED), "{path}");
            assert_eq!(headers["x-frame-options"], "DENY", "{path}");
        }
        let (_, headers, _) = get(&a, &dir, "/galactic-reach/app.js", &[]).await;
        assert_eq!(headers["cross-origin-embedder-policy"], "credentialless");
        // Named by the hash of its bytes: kept without asking. A page never is.
        let hash = hash_of(&headers);
        let (_, headers, _) = get(&a, &dir, &format!("/galactic-reach/app.js?v={hash}"), &[]).await;
        assert_eq!(cache(&headers), IMMUTABLE);
        let (_, headers, _) = get(&a, &dir, "/galactic-reach/index.html", &[]).await;
        let page = format!("/galactic-reach/index.html?v={}", hash_of(&headers));
        let (_, headers, _) = get(&a, &dir, &page, &[]).await;
        assert_eq!(cache(&headers), REVALIDATE);
        // The API, generated scripts, redirects and misses are never stored.
        for (path, status) in [
            ("/api/session", StatusCode::OK),
            ("/api/games", StatusCode::UNAUTHORIZED),
            ("/galactic-reach/channel.js", StatusCode::OK),
            ("/galactic-reach", StatusCode::TEMPORARY_REDIRECT),
            ("/galactic-reach/missing.js", StatusCode::NOT_FOUND),
        ] {
            let (got, headers, _) = get(&a, &dir, path, &[]).await;
            assert_eq!(got, status, "{path}");
            assert_eq!(cache(&headers), "no-store", "{path}");
            assert!(!headers.contains_key(header::ETAG), "{path}");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_repeat_visit_downloads_only_changed_files() {
        let (a, dir) = (app(true), site());
        let path = "/galactic-reach/app.js";
        let (_, headers, _) = get(&a, &dir, path, &[]).await;
        let tag = headers[header::ETAG].to_str().unwrap().to_owned();
        // Unchanged: a bodiless 304, still with every security header. The
        // weak form is what the browser sends back after Cloudflare compressed.
        for wanted in [tag.clone(), format!("W/{tag}"), format!("\"other\", {tag}")] {
            let (status, headers, body) = get(&a, &dir, path, &[("if-none-match", &wanted)]).await;
            assert_eq!(status, StatusCode::NOT_MODIFIED, "{wanted}");
            assert_eq!(body, "");
            assert_eq!(headers[header::ETAG], tag);
            assert_eq!(cache(&headers), REVALIDATE);
            assert_eq!(headers["x-content-type-options"], "nosniff");
            assert_eq!(headers["cross-origin-embedder-policy"], "credentialless");
        }
        let named = format!("{path}?v={}", hash_of(&headers));
        let (status, headers, _) = get(&a, &dir, &named, &[("if-none-match", &tag)]).await;
        assert_eq!(status, StatusCode::NOT_MODIFIED);
        assert_eq!(cache(&headers), IMMUTABLE);
        // A deploy that rolls the file back to an older time, same length:
        // the time says "unchanged", the content says otherwise and wins.
        let file = dir.join("galactic-reach/app.js");
        fs::write(&file, "let v = 2;").unwrap();
        let old = std::time::SystemTime::now() - Duration::from_secs(86_400 * 365);
        fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_modified(old)
            .unwrap();
        let (status, headers, body) = get(
            &a,
            &dir,
            path,
            &[
                ("if-none-match", &tag),
                ("if-modified-since", "Fri, 01 Jan 2100 00:00:00 GMT"),
            ],
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, "let v = 2;");
        assert_ne!(headers[header::ETAG], tag);
        // An old page still naming the old hash gets the new bytes, unkept.
        let (status, headers, body) = get(&a, &dir, &named, &[]).await;
        assert_eq!((status, body.as_str()), (StatusCode::OK, "let v = 2;"));
        assert_eq!(cache(&headers), REVALIDATE);
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn invite_only_refusals_are_never_stored() {
        let (mut a, dir) = (app(false), site());
        a.nido = Arc::new(
            nido::Config::new(true, "https://soroban-testnet.stellar.org".into())
                .unwrap()
                .with_access(access::Policy::new(true, None)),
        );
        for path in ["/galactic-reach/", "/galactic-reach/app.js"] {
            let (status, headers, body) = get(&a, &dir, path, &[]).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
            assert_eq!(cache(&headers), "no-store", "{path}");
            assert!(!headers.contains_key(header::ETAG), "{path}");
            assert!(!body.contains("let v"), "{path}");
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
