// Guidance (prototypes/galactic-reach/guide.js) places its note when something it depends on
// changes, and otherwise does nothing: on your own turn with a note showing and nothing happening,
// it runs no animation frames and reads no layout. The note still keeps one place, follows the
// table when it genuinely changes (a resize, a raised card), and answers a window opened without
// a render. Drives headless Chrome (check-viewport-fit.cjs) against the static game.
//   node scripts/check-guide-idle.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { findChrome, launch, operationsState } = require('./check-viewport-fit.cjs');

const ROOT = path.resolve(__dirname, '../prototypes');
const APP = fs.readFileSync(path.join(ROOT, 'galactic-reach/app.js'), 'utf8');
const KEY = `galactic-reach-save-v${APP.match(/const SAVE_FORMAT_VERSION = (\d+)/)[1]}`;
const source = value => JSON.stringify(value);

// Counts, from the page's first script on, the work a positioning pass does.
const COUNTERS = `(() => {
  const c = window.__work = { frames: 0, queries: 0, rects: 0 };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = fn => raf(t => { c.frames++; fn(t); });
  const qsa = Document.prototype.querySelectorAll;
  Document.prototype.querySelectorAll = function (...a) { c.queries++; return qsa.apply(this, a); };
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () { c.rects++; return rect.call(this); };
})();`;
const NOTE = `(() => { const n = document.querySelector('#gr-coach'); if (!n || n.hidden || !n.matches(':popover-open')) return null; const r = n.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), side: n.dataset.side, title: n.querySelector('.gr-coach-title')?.textContent }; })()`;

async function main() {
  const chrome = findChrome(); assert(chrome, 'Chrome is required; set CHROME_PATH.');
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname.endsWith('/channel.js')) { res.setHeader('content-type', 'text/javascript'); res.end('globalThis.galacticReachChannel=null;'); return; }
    if (pathname.endsWith('/zk/seat.js')) { res.setHeader('content-type', 'text/javascript'); res.end('export {};'); return; }
    const file = path.resolve(ROOT, '.' + decodeURIComponent(pathname), pathname.endsWith('/') ? 'index.html' : '');
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`, browser = await launch(chrome);
  const evaluate = expression => browser.evaluate(expression);
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const size = (width, height) => browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const wait = async (condition, what, ms = 10000) => {
    for (const start = Date.now(); !(await evaluate(condition));) { if (Date.now() - start > ms) throw new Error(`Timed out: ${what}`); await pause(50); }
  };
  // The note's place, sampled in the page every 100 ms for a while: it must not change.
  const still = async (name, ms) => {
    const looks = await evaluate(`new Promise(done => { const looks = []; const t = setInterval(() => looks.push(${NOTE}), 100); setTimeout(() => { clearInterval(t); done(looks); }, ${ms}); })`);
    assert(looks.length >= ms / 200 && looks.every(Boolean), `${name}: the note shows throughout`);
    for (const look of looks) assert.deepEqual(look, looks[0], `${name}: the note keeps its place (${JSON.stringify(looks[0])}), found ${JSON.stringify(look)}`);
    return looks[0];
  };
  const work = async ms => { await evaluate('Object.keys(__work).forEach(k => __work[k] = 0), true'); await pause(ms); return evaluate('({ ...__work })'); };
  async function load(width, height) {
    await size(width, height);
    await browser.navigate(origin + '/galactic-reach/rulebook.html');
    const state = operationsState(['move', 'construct', 'probe', 'construct', 'move']);
    await evaluate(`localStorage.clear(); localStorage.setItem('galactic-reach-guide-v1', ${source(JSON.stringify({ enabled: true, seen: { welcome: true, 'hand-lifetime': true } }))}); localStorage.setItem(${source(KEY)}, ${source(JSON.stringify(state))}); true`);
    browser.errors.length = 0;
    await browser.navigate(origin + '/galactic-reach/');
    await evaluate('document.fonts.ready');
    await wait(NOTE, 'a note on your turn');
    await pause(1500);
  }
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COUNTERS });
  try {
    await load(1440, 900);
    const home = await still('Your turn', 1000);
    // Nothing happening: no frames, no queries, no layout reads (the old loop made about 30 frames,
    // 200 queries and 13,000 layout reads a second here).
    const idle = await work(3000);
    assert(idle.frames <= 2 && idle.queries <= 2 && idle.rects <= 20, `Idle on your turn, Guidance does nothing: ${JSON.stringify(idle)} in 3 s`);
    assert.deepEqual(await evaluate(NOTE), home, 'The note is where it was');

    // A window the table opens without a render: the note steps aside, and returns to its place.
    await evaluate(`document.querySelector('#rules-dialog').showModal(), true`);
    await wait(`!${NOTE}`, 'the note to step aside for a window', 3000);
    await evaluate(`document.querySelector('#rules-dialog').close(), true`);
    await wait(NOTE, 'the note to return after the window', 3000);
    await pause(700);
    assert.deepEqual(await still('After the window', 600), home, 'The note is back in its place');

    // A raised hand card: the note may make way, then holds still while the card stays raised,
    // and settles back where it was once the card is lowered.
    const card = await evaluate(`(() => { const r = [...document.querySelectorAll('#hand-row > .game-card')].at(-1).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 20 }; })()`);
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: card.x, y: card.y });
    await pause(900);
    await still('A raised card', 600);
    const raised = await work(1500);
    assert(raised.frames <= 2 && raised.rects <= 20, `A card held raised costs nothing more: ${JSON.stringify(raised)} in 1.5 s`);
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await pause(900);
    assert.deepEqual(await still('Card lowered', 600), home, 'The note returns to its place');

    // A window resize (a phone turned, a laptop window dragged): the note follows the table to the
    // same place a fresh table at that size gives it.
    await size(1280, 720);
    await pause(1500);
    const resized = await still('Resized', 600);
    await load(1280, 720);
    assert.deepEqual(await still('Fresh at 1280x720', 600), resized, 'After a resize the note is where a fresh table puts it');
    assert.deepEqual(browser.errors.filter(e => !/seat\.js|zk\/|channel\.js/.test(e)), [], 'no page errors');
    console.log(`Guidance idle: no work on your turn (${JSON.stringify(idle)} in 3 s); the note keeps its place, steps aside for a window, holds still while a card is raised and follows a resize.`);
  } finally {
    browser.close(); server.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
