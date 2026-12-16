# Issue reports

**Report an issue** in the game menu (player rules: [rulebook #report-issue](../prototypes/galactic-reach/rulebook.html#report-issue)) files a screenshot, a short note and the game state on the server the page came from. Nothing goes to GitHub or any other service. Administrators read reports on the home page's **Reports** page.

## Filing

`prototypes/galactic-reach/report-issue.js` adds the menu entry. When a player opens it, the page:

1. closes the game menu, then draws the window as the player sees it into a JPEG with the vendored [modern-screenshot](../prototypes/galactic-reach/vendor/README.md), loaded on first use from `/galactic-reach/vendor/`. It renders the page through an SVG `foreignObject`, so the board's clip paths and inline SVG come out as the browser draws them. The image is at most 2560 px wide and is made smaller until it fits the limit below; if no picture can be taken, the report says so and is sent without one;
2. takes the game state from whatever runs the page: a shared or tabletop table's current seat view (`shared.js`), an account table's save (`table.js`), or the guest game or Learn to play save in this browser (the engine's own storage keys). A state over the limit drops its game history first, then everything but the position, and says what it left out;
3. shows the screenshot, a note box and the rules version, round, window size and interface, then `POST /api/reports`.

`index.html` loads the script and its stylesheet from `/galactic-reach/`, so a table kept on an older revision's page still files reports the current server accepts.

## Who can do what

| Action | Who | Check |
| --- | --- | --- |
| `POST /api/reports` | A signed-in account, or a local identity where `DEV_AUTH` allows local play | `user()`; on an invite-only host, the access gate first admits members only |
| `GET /api/admin/reports`, `…/{id}/image`, `…/{id}/state` | Administrators | `invites::admin()`: a non-temporary account with the admin role |

Tests: `crates/server/src/issue_reports.rs`.

## Storage and limits

Reports are rows of `issue_reports` in the server's SQLite database (`DATABASE_PATH`), so they are backed up with it. Each holds the account id and the name it had, the time, the note, rules version, round, window size (`1280x720@2`), page path (with only the query parameters that name a table), interface, the screenshot as a BLOB and the state as JSON text.

| Field | Limit |
| --- | --- |
| Screenshot | 2 MB decoded, JPEG or PNG (checked by its first bytes) |
| Game state | 4 MB of JSON, an object |
| Note | 2,000 printable characters (new lines and tabs allowed) |
| Request | about 6.7 MB; larger requests are refused before they are read |
| Rate | 20 reports per account per hour |

The admin list returns the newest 200 reports with their sizes, never their images or states; the page loads each screenshot from its own URL and downloads the state as a file.
