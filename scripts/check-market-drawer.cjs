// The market drawer (rulebook #shared-board), in Chrome against the real page: the supply is
// closed by default and the map takes its room; the Market handle opens the market's whole cards
// and the Relics handle the relics' card, both over the map, which never moves for them, and the
// choice stays; your Buy turn brings the market and its end restores what you had; choosing a
// relic for Excavate opens the relics while it lasts; a guidance note never rides along with the
// moving panel; phones have a Market and a Relics handle for the Supply drawer; Max's table keeps
// its card banks.
//   node scripts/check-market-drawer.cjs
//   CHECK_SIZES=1440x900,844x390 node scripts/check-market-drawer.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { findChrome, launch, operationsState, buyState } = require('./check-viewport-fit.cjs');
const { marketTierLabelCheck } = require('./lib/market-tier-label-check.cjs');
const ROOT = path.resolve(__dirname, '../prototypes');
const APP = fs.readFileSync(path.join(ROOT, 'galactic-reach/app.js'), 'utf8');
const KEY = `galactic-reach-save-v${APP.match(/const SAVE_FORMAT_VERSION = (\d+)/)[1]}`;
const SIZES = process.env.CHECK_SIZES ? process.env.CHECK_SIZES.split(',').map(v => v.split('x').map(Number)) : [[1280, 720], [1440, 900], [1920, 1080], [1024, 768], [820, 1180], [844, 390], [667, 375]];
const isPhone = ([w, h]) => Math.min(w, h) < 600;
const source = value => JSON.stringify(value);
const MARKET = ['worldEngine', 'ascendancyCodex', 'aegisLattice', 'deflectorGrid', 'torpedoSpread', 'railBattery', 'colonyPods', 'prefabYards', 'signalRelay'];

async function main() {
  const chrome = findChrome(); assert(chrome, 'Chrome is required; set CHROME_PATH.');
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const file = path.resolve(ROOT, '.' + decodeURIComponent(pathname), pathname.endsWith('/') ? 'index.html' : '');
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`, browser = await launch(chrome);
  const evaluate = expression => browser.evaluate(expression);
  const wait = ms => evaluate(`new Promise(r => setTimeout(r, ${ms}))`);
  // Settled: the panel has stopped moving and the map has re-fitted.
  const settled = () => evaluate(`new Promise(done => {
    let last = '', calm = 0, frames = 0;
    const tick = () => {
      const r = document.querySelector('#galaxy-board').getBoundingClientRect(), now = [r.x, r.y, r.width].map(Math.round).join();
      calm = now === last && !document.documentElement.classList.contains('market-moving') ? calm + 1 : 0; last = now;
      if (calm >= 8 || ++frames >= 240) done(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })`);
  let touch = false;
  async function load(state, { stars = false, guide = false, view = null, reduce = false } = {}) {
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
    await browser.navigate(origin + '/galactic-reach/rulebook.html');
    await evaluate(`localStorage.clear(); localStorage.setItem('galactic-reach-guide-v1', ${source(JSON.stringify(guide ? { enabled: true, seen: { welcome: true, 'hand-lifetime': true } } : { enabled: false }))}); localStorage.setItem(${source(KEY)}, ${source(JSON.stringify(state))}); localStorage.setItem('galactic-reach-background', ${source(stars ? 'stars' : 'green')}); ${view ? `localStorage.setItem('galactic-reach-market-view', ${source(view)});` : ''} true`);
    browser.errors.length = 0;
    await browser.navigate(origin + '/galactic-reach/');
    await evaluate('document.fonts.ready');
    await settled(); await wait(150);
  }
  async function click(selector) {
    const point = await evaluate(`(() => { const e = document.querySelector(${source(selector)}); if (!e?.checkVisibility() || e.disabled) return null; const r = e.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
    assert(point, 'visible, enabled control: ' + selector);
    if (touch) {
      await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, radiusX: 2, radiusY: 2, force: 1, id: 1 }] });
      await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
    }
    await wait(30); await settled();
  }
  async function key(name) {
    const code = { Escape: 27, Enter: 13 }[name];
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' ? { text: '\r' } : {}) });
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
    await wait(30); await settled();
  }
  const view = () => evaluate(`(() => { const c = document.documentElement.classList; return c.contains('market-drawer') ? ['closed','full','relics'].find(v => c.contains('market-' + v)) : 'none'; })()`);
  // The board's place and size, and how far its window is scrolled.
  const board = () => evaluate(`(() => { const g = document.querySelector('#galaxy-board').getBoundingClientRect(), r = document.querySelector('.board-map-region'); return [g.x, g.y, g.width, g.height, r.scrollLeft, r.scrollTop].map(v => Math.round(v)).join(); })()`);
  const shown = selector => evaluate(`!!document.querySelector(${source(selector)})?.checkVisibility()`);
  const mapWidth = () => evaluate(`Math.round(document.querySelector('#galaxy-board').getBoundingClientRect().width)`);
  const checkLabels = async viewport => assert.deepEqual(
    await evaluate(marketTierLabelCheck('.market-tier-labels > .market-tier-label[data-tier]')), [], `${viewport}: market labels`
  );
  const drawer = () => evaluate('document.body.dataset.drawer');
  const clean = () => assert.deepEqual(browser.errors.filter(e => !/seat\.js|zk\/|channel\.js/.test(e)), []);
  const fitsWindow = async () => {
    const problems = await evaluate(`(() => {
      const out = [];
      // The Market and Relics buttons share a row with the Guidance switch (rulebook #shared-board):
      // never on it, at least 4px apart. Willem's UI has no Map key or Zoom map.
      const box = s => { const e = document.querySelector(s); return e?.checkVisibility() ? e.getBoundingClientRect() : null; };
      for (const a of ['#market-handle', '#relics-handle'].map(box).filter(Boolean)) for (const [name, c] of [['Guidance switch', box('#guide-switch')]]) {
        if (c && Math.max(c.left - a.right, a.left - c.right, c.top - a.bottom, a.top - c.bottom) < 4) out.push('the market handle crowds the ' + name);
      }
      if (box('#open-map-key') || box('#map-zoom')) out.push('Willem’s UI shows Map key or Zoom map');
      if (document.documentElement.scrollWidth > innerWidth + 1 || document.documentElement.scrollHeight > innerHeight + 1) out.push('page scrolls');
      for (const e of document.querySelectorAll('.market-handles button, #market-row .game-card, #upgrade-market .game-card')) {
        if (!e.checkVisibility()) continue;
        const r = e.getBoundingClientRect();
        if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) out.push('outside the window: ' + (e.id || e.textContent.trim().slice(0, 30)));
      }
      return out.concat(window.galacticReachRenderErrors || []);
    })()`);
    assert.deepEqual(problems, []);
  };

  const ops = () => operationsState(['move', 'construct', 'move', 'construct', 'move']);
  const buy = () => buyState(MARKET, { matter: 8, energy: 8, biomass: 8, data: 8 });
  const excavating = () => { const s = operationsState(['move', 'construct']); s.actionMode = 'excavate'; return s; };
  try {
    for (const size of SIZES) {
      const [width, height] = size, phone = isPhone(size);
      touch = phone || width < 1100;
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: touch, screenWidth: width, screenHeight: height });
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
      const label = `${width}x${height}`;
      if (phone) {
        // Phones: the Supply drawer is closed by default, has a Market and a Relics handle, comes
        // forward for the Buy turn and goes back to the drawer you had when it ends; Excavate opens
        // it on the relics.
        await load(ops());
        assert.equal(await view(), 'none', `${label}: phones use the drawers, not the handle`);
        assert.equal(await shown('#market-handle'), false, `${label}: no table handle on a phone`);
        assert.equal(await drawer(), 'hand', `${label}: Operations opens the hand`);
        assert.equal(await shown('#market-row > .game-card'), false, `${label}: the market starts closed`);
        const still = await board();
        await click('.phone-drawers [data-supply="market"]');
        assert.equal(await shown('#market-row > .game-card'), true, `${label}: the Market handle opens the market`);
        await checkLabels(label);
        assert.equal(await shown('#relic-row .game-card'), false, `${label}: without the relics`);
        await click('.phone-drawers [data-supply="relics"]');
        assert.equal(await shown('#relic-row .game-card'), true, `${label}: the Relics handle opens the relics`);
        assert.equal(await shown('#market-row > .game-card'), false, `${label}: without the market`);
        assert.equal(await board(), still, `${label}: the map stays where it was`);
        await click('.phone-drawers [data-supply="relics"]');
        assert.equal(await shown('#relic-row .game-card'), false, `${label}: and closes again`);
        // Held sideways (phones are played sideways) the hand is always on the table and has no
        // drawer: the drawer you had is none. Held upright (a narrow desktop window) it is Hand.
        const had = width > height ? '' : 'hand';
        if (had) await click('.phone-drawers [data-drawer="hand"]');
        await click('#board-primary');
        assert.equal(await drawer(), 'supply', `${label}: the Buy turn brings the Supply drawer forward`);
        assert.equal(await shown('#market-row > .game-card'), true, `${label}: on the market`);
        await checkLabels(label);
        await click('#board-primary');
        assert.equal(await drawer(), had, `${label}: Finish Buy returns the drawer you had`);
        await load(excavating());
        assert.equal(await drawer(), 'supply', `${label}: Excavate opens the Supply drawer`);
        assert.equal(await shown('#relic-row .game-card'), true, `${label}: on the relics`);
        await click('#cancel-excavate');
        assert.equal(await drawer(), 'hand', `${label}: cancelling returns the drawer you had`);
        clean();
        console.log(`ok - ${label} phone Supply drawer: closed, Market and Relics handles, Buy turn, Excavate`);
        continue;
      }
      if (height > width) {
        // An upright table: the open card is a band over the foot of the map, closed by default,
        // opened by its handle, by the Buy turn and by Excavate; the map never moves for it.
        await load(ops());
        assert.equal(await view(), 'closed', `${label}: the band starts closed`);
        assert.equal(await shown('#market-row > .game-card'), false, `${label}: no market cards on the table`);
        const still = await board();
        await click('#market-handle');
        assert.equal(await view(), 'full', `${label}: the Market handle opens the band`);
        await checkLabels(label);
        assert.equal(await shown('#market-row > .game-card'), true, `${label}: with the market`);
        assert.equal(await board(), still, `${label}: the map stays where it was`);
        await fitsWindow();
        await click('#relics-handle');
        assert.equal(await view(), 'relics', `${label}: the Relics handle opens the relics`);
        assert.equal(await board(), still, `${label}: the map stays where it was`);
        await click('#relics-handle');
        await click('#board-primary');
        assert.equal(await view(), 'full', `${label}: the Buy turn opens the band`);
        await checkLabels(label);
        await fitsWindow();
        await click('#board-primary');
        assert.equal(await view(), 'closed', `${label}: Finish Buy closes it again`);
        await load(excavating());
        assert.equal(await view(), 'relics', `${label}: Excavate opens the band`);
        assert.equal(await shown('#relic-row .game-card'), true, `${label}: with the relics`);
        clean();
        console.log(`ok - ${label} upright market band: closed, handles over a still map, Buy turn, Excavate`);
        continue;
      }
      // Closed by default: no supply on the table and a larger map; the handle is a real button.
      await load(ops());
      assert.equal(await view(), 'closed', `${label}: the market starts closed`);
      for (const part of ['#market-row', '#relic-row', '#upgrade-market']) assert.equal(await shown(part), false, `${label}: ${part} is off the table`);
      assert.equal(await shown('#market-handle'), true, `${label}: the Market handle shows`);
      const handle = await evaluate(`(() => { const b = document.querySelector('#market-handle'), r = b.getBoundingClientRect(); return { tag: b.tagName, expanded: b.getAttribute('aria-expanded'), name: b.getAttribute('aria-label'), w: r.width, h: r.height }; })()`);
      assert.equal(handle.tag, 'BUTTON'); assert.equal(handle.expanded, 'false'); assert.match(handle.name, /market/i);
      assert(handle.h >= 44, `${label}: the handle is at least a finger tall`);
      assert.equal(await shown('#relics-handle'), true, `${label}: the Relics handle shows`);
      await fitsWindow();
      const still = await board();
      // Market: the whole cards over the map, which stays where it was; the choice survives a reload.
      await click('#market-handle');
      assert.equal(await view(), 'full', `${label}: the Market handle opens the whole cards`);
      await checkLabels(label);
      assert.equal(await evaluate(`document.querySelector('#market-handle').getAttribute('aria-expanded')`), 'true');
      for (const part of ['#market-row', '#upgrade-market']) assert.equal(await shown(part), true, `${label}: ${part} shows`);
      assert.equal(await shown('#relic-row'), false, `${label}: the relics are not in the market`);
      assert.equal(await board(), still, `${label}: the map stays where it was under the market`);
      await fitsWindow();
      // Relics: their own card over the map, with nothing to buy.
      await click('#relics-handle');
      assert.equal(await view(), 'relics', `${label}: the Relics handle opens the relics`);
      assert.equal(await evaluate(`document.querySelector('#relics-handle').getAttribute('aria-expanded')`), 'true');
      assert.equal(await shown('#relic-row .game-card'), true, `${label}: the relics show`);
      for (const part of ['#market-row', '#upgrade-market', '#relics-panel .relic-payment']) assert.equal(await shown(part), false, `${label}: ${part} is not on the relics' card`);
      assert.equal(await board(), still, `${label}: the map stays where it was under the relics`);
      await fitsWindow();
      await load(ops(), { view: 'relics' });
      assert.equal(await view(), 'relics', `${label}: the relics stay open across a reload`);
      await click('#relics-handle');
      assert.equal(await view(), 'closed', `${label}: the handle closes them`);
      // A page loaded with a card open fits the map once under it, to within a pixel of the closed fit.
      { const now = (await board()).split(',').map(Number), was = still.split(',').map(Number); assert(now.every((v, i) => Math.abs(v - was[i]) <= 2), `${label}: and the map is where it was (${now} vs ${was})`); }
      // Keyboard: Enter on a handle opens it, Escape inside it closes it and returns focus.
      await evaluate(`document.querySelector('#market-handle').focus()`);
      await key('Enter');
      assert.equal(await view(), 'full', `${label}: Enter on the handle opens the market`);
      await evaluate(`document.querySelector('#market-gallery').focus()`);
      await key('Escape');
      assert.equal(await view(), 'closed', `${label}: Escape on the market's controls closes it`);
      assert.equal(await evaluate('document.activeElement?.id'), 'market-handle', `${label}: focus returns to the handle`);
      clean();

      // Your Buy turn: whole cards (63:88, picture shown), then back to how you left it.
      for (const before of ['closed', 'relics']) {
        await load(ops(), { view: before });
        const opsMap = await mapWidth();
        await click('#board-primary');
        assert.equal(await view(), 'full', `${label}: the Buy turn shows whole cards (from ${before})`);
        { const under = await mapWidth(); assert(Math.abs(under - opsMap) <= 2, `${label}: the map keeps its size under the whole cards (${under} vs ${opsMap})`); }
        await fitsWindow();
        // Each card is its printed face (rulebook #card-face): the sheet is card-shaped and its picture shows.
        const cards = await evaluate(`[...document.querySelectorAll('#market-row > .game-card')].map(c => { const r = c.querySelector('.cf-sheet').getBoundingClientRect(), art = c.querySelector('.cf-art:not([hidden])'); return { ratio: r.height / r.width, art: art ? art.getBoundingClientRect().height : 0 }; })`);
        assert.equal(cards.length, 9, `${label}: nine market cards`);
        for (const c of cards) assert(Math.abs(c.ratio - 88 / 63) < 0.06, `${label}: a whole card is card-shaped (${c.ratio.toFixed(2)})`);
        assert(cards.filter(c => c.art > 30).length >= 6, `${label}: the cards show their pictures`);
        assert.equal(await shown('#upgrade-market .trash-pile'), true, `${label}: Upgrades and the Trash pile are in reach`);
        await click('#board-primary');
        assert.equal(await view(), before, `${label}: Finish Buy returns the market to ${before}`);
        // Rivals start their turns after Finish Buy and their comms entries may re-fit the map a little.
        { const after = await mapWidth(); assert(Math.abs(after - opsMap) <= Math.max(2, 0.03 * opsMap), `${label}: and the map to its place (${after} vs ${opsMap}, from ${before})`); }
      }
      // During the Buy turn the player may close and reopen it, or look at the relics; the next Buy turn starts with the market again.
      await load(buy());
      assert.equal(await view(), 'full', `${label}: a saved Buy turn opens whole`);
      await checkLabels(label);
      await click('#market-handle');
      assert.equal(await view(), 'closed', `${label}: the handle closes it during the Buy turn`);
      await click('#market-handle');
      assert.equal(await view(), 'full', `${label}: and reopens it whole`);
      await click('#relics-handle');
      assert.equal(await view(), 'relics', `${label}: the Relics handle shows the relics`);
      await click('#market-handle');
      assert.equal(await view(), 'full', `${label}: and the Market handle the market again`);
      assert.equal(await evaluate(`localStorage.getItem('galactic-reach-market-view')`), null, `${label}: choices during the Buy turn are not kept after it`);
      clean();

      // A guidance note keeps its place while the panel moves and is placed once it settles.
      await load(buy(), { guide: true });
      const trail = await evaluate(`new Promise(done => {
        const note = () => document.querySelector('#gr-coach');
        const at = () => { const n = note(); if (!n || n.hidden || getComputedStyle(n).visibility === 'hidden') return 'hidden'; const r = n.getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top); };
        const out = [], start = performance.now();
        document.querySelector('#relics-handle').click();
        const tick = () => { out.push([document.documentElement.classList.contains('market-moving'), at()]); performance.now() - start < 700 ? requestAnimationFrame(tick) : done(out); };
        tick();
      })`);
      // Places within 2px are one place (sub-pixel re-placement as the map settles).
      const places = list => list.reduce((out, at) => out.some(p => p === at || (p !== 'hidden' && at !== 'hidden' && p.split(',').every((v, i) => Math.abs(v - at.split(',')[i]) <= 2))) ? out : [...out, at], []);
      const moving = places(trail.filter(([m]) => m).map(([, at]) => at)), after = places(trail.filter(([m]) => !m).map(([, at]) => at));
      assert(moving.length <= 1, `${label}: the note does not move with the panel (${[...moving]})`);
      assert(after.length <= 1, `${label}: the note is placed once after the panel settles (${[...after]})`);
      clean();

      // Excavate opens the relics' card while you choose, then restores the table.
      await load(excavating());
      assert.equal(await view(), 'relics', `${label}: Excavate opens the relics`);
      assert.equal(await shown('#relic-row'), true, `${label}: with the relics`);
      await click('#cancel-excavate');
      assert.equal(await view(), 'closed', `${label}: cancelling closes it again`);
      // Reduced motion: the same states with no slide.
      await load(ops(), { reduce: true });
      const classes = await evaluate(`new Promise(done => { const seen = new Set(); const o = new MutationObserver(() => document.documentElement.classList.forEach(c => seen.add(c))); o.observe(document.documentElement, { attributes: true }); document.querySelector('#market-handle').click(); setTimeout(() => { o.disconnect(); done([...seen]); }, 300); })`);
      assert(!classes.includes('market-in') && !classes.includes('market-out'), `${label}: no slide under reduced motion`);
      assert.equal(await view(), 'full');
      // Max's table keeps its card banks and has no drawer.
      await load(ops(), { stars: true });
      assert.equal(await view(), 'none', `${label}: Max's table has no market drawer`);
      assert.equal(await shown('#market-handle'), false);
      clean();
      console.log(`ok - ${label} market drawer: closed, market and relics over a still map, Buy turn and restore, notes, Excavate, keyboard, reduced motion`);
    }
  } finally { browser.close(); server.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
