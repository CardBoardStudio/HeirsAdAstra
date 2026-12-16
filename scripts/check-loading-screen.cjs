// The game page shows a loading screen from its first bytes until the table can be used
// (prototypes/galactic-reach/index.html, #table-loading). This holds back the page's stylesheets
// and scripts to see it before they arrive, then lets them through and checks that it leaves.
//   node scripts/check-loading-screen.cjs
// Cases: it paints and animates before any stylesheet or script arrives (desktop and a phone held
// sideways); with JavaScript off it is still and says why; it leaves once the table is drawn (a
// game in this browser, Learn to play, an account table) and announces loading and ready once;
// a slow load says so after 8 s; reduced motion shows the still mark; a failed load stops
// animating and offers Try again.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { findChrome, launch } = require('./check-viewport-fit.cjs');

const ROOT = path.resolve(__dirname, '..');
const GAME_DIR = path.join(ROOT, 'prototypes/galactic-reach');
const LAB_DIR = path.join(ROOT, 'prototypes/lab');
const TABLE_ID = 'b'.repeat(32);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The tabletop client (crates/server/src/tabletop/phones.rs `client`) serves index.html with these
// lines removed; the loading screen must survive that filter whole.
{
  const html = fs.readFileSync(path.join(GAME_DIR, 'index.html'), 'utf8');
  const kept = html.split('\n').filter(line => !line.includes('/galactic-reach/zk/') && !line.includes('type="importmap"') && !line.includes('"pako":') && !line.includes('}}</script>')).join('\n');
  const start = html.indexOf('<style>'), end = html.indexOf('<link rel="stylesheet"');
  const ran = html.match(/<script src="app\.js[^"]*"><\/script>\n\s*<script>globalThis\.galacticReachLoading\?\.engineRan\(\);<\/script>/)?.[0];
  assert(start > 0 && end > start && ran, 'index.html has the loading screen, and calls engineRan just below app.js');
  assert(kept.includes(html.slice(start, end)) && kept.includes(ran), 'the tabletop client filter must not remove any loading-screen line');
  // Before the first external stylesheet, so nothing it needs waits for the network.
  assert(html.indexOf('id="table-loading"') < html.indexOf('<link rel="stylesheet"'), 'the loading screen comes before every stylesheet');
}

// A static server that can hold back stylesheets and scripts, with just enough API for one account table.
let held = null, missing = null, tableFails = false, tableSave = null;
const queue = [];
function release() { held = null; queue.splice(0).forEach(go => go()); }
function serve(request, response) {
  const url = new URL(request.url, 'http://local');
  if (held?.test(url.pathname)) return queue.push(() => answer(url, response));
  answer(url, response);
}
function answer(url, response) {
  const json = (body, status = 200) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
  if (url.pathname === `/api/tables/${TABLE_ID}`) return tableFails ? json({ error: 'The table service did not answer.' }, 503)
    : json({ id: TABLE_ID, name: 'Loading check table', owner_id: 'loading', revision: 1, rules_version: 'galactic-reach/39.44', save: tableSave, lobby: null, settings: {}, shared_url: null });
  if (url.pathname === `/api/tables/${TABLE_ID}/save`) return json({ revision: 2 });
  if (url.pathname.startsWith('/api/')) return json({ error: 'not in fixture' }, 404);
  const [dir, rel] = url.pathname.startsWith('/galactic-reach/') ? [GAME_DIR, url.pathname.slice('/galactic-reach/'.length) || 'index.html']
    : [LAB_DIR, url.pathname.replace(/^\/(lab\/)?/, '') || 'index.html'];
  const file = path.join(dir, rel);
  if (missing?.test(url.pathname) || !file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404); return response.end(); }
  response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(response);
}

const LOADER = `(() => {
  const screen = document.querySelector('#table-loading');
  if (!screen) return null;
  const sky = screen.querySelector('.table-loading-sky'), text = screen.querySelector('.table-loading-text');
  const box = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; };
  return {
    visible: screen.checkVisibility({ opacityProperty: true }) && getComputedStyle(sky).opacity === '1' && getComputedStyle(text).opacity === '1',
    inView: box(sky) && box(text) && document.scrollingElement.scrollWidth <= innerWidth,
    text: text.textContent.trim(),
    running: screen.getAnimations({ subtree: true }).filter(a => a.playState === 'running' && a.effect.getComputedTiming().iterations === Infinity).length,
    failed: screen.classList.contains('is-failed'),
    retry: !screen.querySelector('.table-loading-actions').hidden && document.activeElement?.id === 'table-loading-retry',
    stylesheets: [...document.styleSheets].filter(sheet => sheet.href).length,
    painted: performance.getEntriesByType('paint').some(p => p.name === 'first-paint'),
  };
})()`;
// Rendering is not blocked: animation frames still run (they stop while a stylesheet blocks rendering).
const FRAMES = `new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))); setTimeout(() => resolve(false), 1000); })`;
const READY = `(() => {
  const shell = document.querySelector('.app-shell');
  return !document.querySelector('#table-loading') && !!document.querySelector('.hex') && !!shell && !shell.inert
    && getComputedStyle(shell).visibility === 'visible' && !document.documentElement.classList.contains('table-loading-on');
})()`;
// Every text the status region speaks, in order (installed before the page's own scripts run).
const RECORD = `(() => { const said = globalThis.__said = []; const region = document.querySelector('#table-loading-status');
  new MutationObserver(() => { if (region.textContent) said.push(region.textContent); }).observe(region, { childList: true, characterData: true, subtree: true }); })()`;

async function until(browser, expression, what, ms = 30000) {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(50))
    if (await browser.evaluate(expression).catch(() => false)) return;
  throw new Error(`timed out waiting for ${what}`);
}
// Navigate without waiting for the load event (held resources would keep it from firing).
async function open(browser, url) {
  await browser.send('Page.navigate', { url });
  await until(browser, `location.href === ${JSON.stringify(url)} && !!document.querySelector('#table-loading-status')`, `${url} to start`);
  await browser.evaluate(RECORD);
}
async function device(browser, phone, reduce = false) {
  await browser.send('Emulation.setDeviceMetricsOverride', phone ? { width: 844, height: 390, deviceScaleFactor: 2, mobile: true, screenWidth: 844, screenHeight: 390, screenOrientation: { type: 'landscapePrimary', angle: 90 } } : { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: phone });
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    const message = 'check-loading-screen: no Chrome found; set CHROME_PATH.';
    if (process.env.CI) { console.error(message); process.exit(1); }
    console.log(`${message} Skipped.`); return;
  }
  const server = http.createServer(serve);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch(chrome);
  let passed = 0;
  const check = async (name, body) => { await body(); passed++; console.log(`ok - ${name}`); };
  try {
    await browser.send('Network.enable');
    await browser.send('Network.setCacheDisabled', { cacheDisabled: true });

    for (const phone of [false, true]) {
      const where = phone ? 'phone held sideways' : 'desktop';
      await check(`${where}: paints and animates before any stylesheet or script arrives, then leaves once the table is drawn`, async () => {
        await device(browser, phone);
        held = /\.(css|js)$/;
        await open(browser, `${origin}/galactic-reach/`);
        await sleep(700);
        const early = await browser.evaluate(LOADER);
        assert.equal(early.stylesheets, 0, 'no external stylesheet has arrived');
        assert(early.painted && await browser.evaluate(FRAMES), 'the loading screen painted, and keeps rendering, before the stylesheets arrive');
        assert(early.visible && early.inView, `the constellation and its words show on screen: ${JSON.stringify(early)}`);
        assert.equal(early.text, 'Setting the table…');
        assert(early.running >= 7, `three lines and four stars animate: ${early.running}`);
        release();
        await until(browser, READY, 'the table to be ready and the loading screen gone');
        await sleep(100);
        assert.deepEqual(await browser.evaluate('globalThis.__said'), ['Setting the table…', 'The table is ready.'], 'loading and ready are each announced once');
      });
    }

    await check('a quick load never shows the constellation: it waits 200 ms', async () => {
      await device(browser, false);
      held = /\.(css|js)$/;
      await open(browser, `${origin}/galactic-reach/`);
      const delays = await browser.evaluate(`['.table-loading-sky', '.table-loading-text'].map(s => getComputedStyle(document.querySelector(s)).animationDelay)`);
      assert.deepEqual(delays, ['0.2s', '0.2s'], 'the mark and its words fade in only after 200 ms');
      release();
      await until(browser, READY, 'the table to be ready');
    });

    await check('reduced motion: a still constellation and its words, no animation', async () => {
      await device(browser, false, true);
      held = /\.(css|js)$/;
      await open(browser, `${origin}/galactic-reach/`);
      await sleep(700);
      const still = await browser.evaluate(LOADER);
      assert(still.visible, 'the still mark and words show');
      assert.equal(await browser.evaluate(`document.querySelector('#table-loading').getAnimations({ subtree: true }).filter(a => a.playState === 'running').length`), 0, 'nothing moves');
      release();
      await until(browser, READY, 'the table to be ready');
      await device(browser, false);
    });

    await check('JavaScript off: the constellation is still and says the game needs JavaScript', async () => {
      await browser.send('Emulation.setScriptExecutionDisabled', { value: true });
      await browser.send('Page.navigate', { url: `${origin}/galactic-reach/` });
      await sleep(1500);
      await browser.send('Emulation.setScriptExecutionDisabled', { value: false });
      // Inspect the still page with scripts back on: it is not reloaded, so its own scripts never ran.
      const state = await browser.evaluate(`({ moving: document.querySelector('#table-loading').getAnimations({ subtree: true }).filter(a => a.playState === 'running' && a.effect.getComputedTiming().iterations === Infinity).length,
        words: [...document.querySelectorAll('#table-loading .table-loading-text')].filter(p => p.checkVisibility()).map(p => p.textContent.trim()) })`);
      assert.equal(state.moving, 0, 'no endless animation without JavaScript');
      assert.deepEqual(state.words, ['Heirs Ad Astra needs JavaScript to set the table. Turn it on in your browser and reload this page.']);
    });

    await check('Learn to play: the loading screen leaves once the walkthrough table is drawn', async () => {
      held = /\.js$/;
      await open(browser, `${origin}/galactic-reach/?tutorial=1`);
      await sleep(700);
      const early = await browser.evaluate(LOADER);
      assert(early.visible, JSON.stringify(early));
      release();
      await until(browser, READY, 'the walkthrough table');
    });

    await check('account table: the loading screen stays until the table is fetched and dealt, then leaves', async () => {
      held = /^\/api\/tables\/b+$/;
      await open(browser, `${origin}/galactic-reach/?table=${TABLE_ID}`);
      await until(browser, `!!document.querySelector('.table-save-bar')`, 'the table bar');
      await sleep(700);
      const waiting = await browser.evaluate(LOADER);
      assert(waiting?.visible, 'still loading while the table is fetched');
      assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.app-shell')).visibility`), 'hidden', 'no empty board shows through');
      // Past 8 s it says so plainly, and keeps animating.
      await until(browser, `document.querySelector('#table-loading-text')?.textContent === 'Still setting the table. This is taking longer than usual.'`, 'the slow-load words', 12000);
      assert((await browser.evaluate(LOADER)).running >= 7, 'a slow load keeps animating');
      release();
      await until(browser, READY, 'the account table');
    });

    await check('a table that cannot open: says why, stops animating and offers Try again', async () => {
      tableFails = true;
      await open(browser, `${origin}/galactic-reach/?table=${TABLE_ID}`);
      await until(browser, `document.querySelector('#table-loading')?.classList.contains('is-failed')`, 'the failure');
      const failed = await browser.evaluate(LOADER);
      tableFails = false;
      assert.equal(failed.text, 'The table could not open. The table service did not answer.');
      assert.equal(failed.running, 0, 'a failed load never animates endlessly');
      assert(failed.retry, 'Try again shows and has focus');
      assert(await browser.evaluate(`document.querySelector('.table-save-bar').getBoundingClientRect().height > 0 && document.elementFromPoint(innerWidth / 2, document.querySelector('.table-save-bar').getBoundingClientRect().top + 4)?.closest('.table-save-bar') !== null`), 'the table bar stays above the loading screen');
    });

    await check('a game script that does not download: says so and offers Try again', async () => {
      missing = /\/app\.js$/;
      await open(browser, `${origin}/galactic-reach/`);
      await until(browser, `document.querySelector('#table-loading')?.classList.contains('is-failed')`, 'the failure');
      missing = null;
      const failed = await browser.evaluate(LOADER);
      assert.equal(failed.text, 'The table could not open. Part of the game did not download.');
      assert(failed.retry && failed.running === 0);
    });
  } finally { release(); browser.close(); server.close(); }
  console.log(`${passed} loading-screen checks passed.`);
}
main().catch(error => { console.error(error); process.exit(1); });
