// Verify desktop tutorial dialogue stays at the top center with no character portraits.
// Sample real pointer interactions and reading steps in Chrome, including reduced motion.
//   CHECK_ONLY='1280x720' node scripts/check-tutorial-note-home.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { findChrome, launch } = require('./check-viewport-fit.cjs');

const dir = path.resolve(__dirname, '../prototypes/galactic-reach');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname.endsWith('/channel.js')) { res.setHeader('content-type', 'text/javascript'); res.end('globalThis.galacticReachChannel=null;'); return; }
  const relative = u.pathname.replace(/^\/galactic-reach\/?/, '') || 'index.html';
  const file = path.resolve(dir, relative);
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

// Desktop and tablet sizes; one with reduced motion.
const CASES = [
  { size: [1440, 900] }, { size: [1280, 720] }, { size: [1024, 768] }, { size: [1440, 900], reduced: true },
].filter(c => !process.env.CHECK_ONLY || new RegExp(process.env.CHECK_ONLY).test(`${c.size.join('x')}${c.reduced ? ' reduced' : ''}`));

// One look at the note, its Next button, the map key and the stage's labels.
const LOOK_FN = `() => {
  const box = e => { if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const note = document.querySelector('#gr-coach');
  const visible = Boolean(note && !note.hidden && note.getClientRects().length && getComputedStyle(note).visibility !== 'hidden');
  const progress = galacticReachTutorial.progress();
  return { step: galacticReachTutorial.steps[progress.step]?.id || 'finished', visible, inDialog: Boolean(note?.classList.contains('in-dialog')), note: visible ? box(note) : null, portrait: Boolean(note?.querySelector('img')),
    copy: box(note?.querySelector('.gr-coach-text')), goals: [...document.querySelectorAll('.hex.gr-coach-goal')].map(box),
    panels: [...document.querySelectorAll('#prestige-track, #resource-grid, .map-tools, #table-menu-button')].map(box).filter(Boolean),
    next: visible ? box(note.querySelector('[data-coach="next"]')) : null, text: note?.querySelector('.gr-coach-text')?.textContent || '',
    labels: [...document.querySelectorAll('.gr-stage-label')].map(l => ({ text: l.textContent, ...box(l) })),
    rings: document.querySelectorAll('.gr-stage-ring').length, status: document.querySelector('#turn-instruction')?.textContent || '' };
}`;
const LOOK = `(${LOOK_FN})()`;
const SUN = `(() => {
  const element = document.querySelector('.turn-star');
  return { original: element === window.__tutorialSun, visible: element.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
    cue: document.body.classList.contains('gr-sun-demo-pulse'),
    bouncing: element.getAnimations().some(animation => animation.animationName === 'turn-sun-pulse') };
})()`;
const openingNote = id => `(() => {
  const step = galacticReachTutorial.steps[galacticReachTutorial.progress().step];
  const note = document.querySelector('#gr-coach');
  const title = note?.querySelector('.gr-coach-title');
  return step?.id === '${id}' && title?.textContent === step.title &&
    note.checkVisibility({ visibilityProperty: true }) && Boolean(note.querySelector('[data-coach=next]'));
})()`;

async function main() {
  const chrome = findChrome();
  assert(chrome, 'Chrome is required');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch(chrome);
  const evaluate = expression => browser.evaluate(expression);
  const wait = async (condition, what, ms = 30000) => {
    const start = Date.now();
    while (!(await evaluate(condition))) { if (Date.now() - start > ms) throw new Error(`Timed out: ${what}`); await new Promise(r => setTimeout(r, 100)); }
  };
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const pointAt = async selector => {
    const point = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 30) }; })()`);
    assert(point, `Nothing to point at: ${selector}`);
    for (const [x, y] of [[point.x, point.y - 120], [point.x, point.y]]) await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  };
  const clickAt = async selector => {
    const point = await evaluate(`(() => {
      const target = document.querySelector(${JSON.stringify(selector)});
      if (!target || target.disabled) return null;
      const rect = target.getBoundingClientRect();
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
      return target.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`);
    assert(point, `No reachable click target: ${selector}`);
    for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  };
  const press = action => evaluate(`(() => { const b = document.querySelector('#gr-coach [data-coach="${action}"]'); if (!b || b.disabled) throw new Error('No ${action} on the note'); b.click(); })()`);
  // Watches the note for a while: it must stay at home, with the same text, Next and labels.
  function checkHome(look, name, width) {
    assert(look.note && !look.portrait && look.copy, `${name}: dialogue is visible without a portrait: ${JSON.stringify(look)}`);
    assert(Math.abs((look.note.left + look.note.right) / 2 - width / 2) <= 1, `${name}: dialogue is horizontally centered`);
    assert.equal(look.note.top, 10, `${name}: dialogue sits above the map`);
    for (const panel of look.panels)
      assert(look.note.left >= panel.right || look.note.right <= panel.left || look.note.top >= panel.bottom || look.note.bottom <= panel.top, `${name}: dialogue is clear of the other panels`);
  }
  async function hold(name, ms, home) {
    // Sampled in the page, so a slow machine still sees every 100 ms.
    await evaluate(`window.__looks = []; window.__watch = setInterval(() => window.__looks.push((${LOOK_FN})()), 100); true`);
    await pause(ms);
    const looks = await evaluate('(() => { clearInterval(window.__watch); return window.__looks; })()');
    const shown = looks.filter(l => l.visible && !l.inDialog);
    assert(shown.length > looks.length / 2, `${name}: the note is showing`);
    const first = shown[0];
    for (const look of shown) {
      assert.equal(look.step, first.step, `${name}: still on one step`);
      assert.deepEqual([look.note.left, look.note.top], [home.left, home.top], `${name}: the note stays at home (${home.left},${home.top}), found ${look.note.left},${look.note.top}`);
      assert.equal(look.text, first.text, `${name}: the note's text does not change`);
      assert.deepEqual(look.next, first.next, `${name}: Next does not move`);
      assert.deepEqual(look.labels.map(l => l.text), first.labels.map(l => l.text), `${name}: the same labels throughout`);
      assert.doesNotMatch(look.text, /Rivals are taking their turns/, `${name}: rivals' turns are not in the note`);
    }
    // Every ringed part is labelled at once, and no label lies over another or over the note.
    assert.equal(first.labels.length, first.rings, `${name}: every part is labelled at once`);
    const over = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    first.labels.forEach((a, i) => {
      assert(!over(a, first.note), `${name}: label "${a.text}" is clear of the note`);
      first.labels.slice(i + 1).forEach(b => assert(!over(a, b), `${name}: labels "${a.text}" and "${b.text}" do not overlap`));
    });
    return first;
  }

  try {
    for (const { size: [width, height], reduced } of CASES) {
      const name = `${width}x${height}${reduced ? ' reduced motion' : ''}`;
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      await browser.navigate(`${origin}/galactic-reach/rulebook.html`);
      await evaluate('localStorage.clear()');
      await browser.navigate(`${origin}/galactic-reach/?tutorial=1`);
      await evaluate(`document.fonts.ready.then(() => { window.__tutorialSun = document.querySelector('.turn-star'); return true; })`);
      const steadySun = { original: true, visible: true, cue: false, bouncing: false };
      const sunDemo = { ...steadySun, cue: true, bouncing: !reduced };
      for (const id of ['briefing', 'rival-colonies', 'action-turns', 'opening-cards', 'opening-build', 'opening-market', 'turn-sun', 'overview-complete', 'mat']) {
        await wait(openingNote(id), `${name}: ${id} dialogue`);
        const look = await evaluate(LOOK);
        checkHome(look, `${name} ${id}`, width);
        assert.deepEqual(await evaluate(SUN), id === 'turn-sun' ? sunDemo : steadySun, `${name}: ${id} shows the original sun with motion only in its own lesson`);
        if (id === 'rival-colonies') assert.equal(look.goals.length, 28, `${name}: all four starting planets are marked`);
        if (id === 'rival-colonies' || id === 'mat') {
          const reading = await hold(`${name} ${id}`, 3000, look.note);
          const labels = id === 'rival-colonies' ? ['Your Colony'] : [];
          assert.deepEqual(reading.labels.map(label => label.text), labels, `${name}: the ${id} callouts are shown`);
        }
        if (id === 'opening-cards') {
          const cue = await evaluate(`(() => {
            const pointer = document.querySelector('.gr-coach-pointer:popover-open')?.getBoundingClientRect();
            const targets = [...document.querySelectorAll('#hand-row > .game-card[data-order="construct"]')].map(card => {
              const rect = card.getBoundingClientRect();
              const next = card.nextElementSibling?.getBoundingClientRect();
              const right = next && next.left > rect.left && next.left < rect.right ? next.left : rect.right;
              return { x: (rect.left + right) / 2, y: rect.top - 4 };
            });
            return { pointer: pointer ? { x: pointer.left + pointer.width / 2, y: pointer.bottom } : null,
              targets, actionCue: Boolean(document.querySelector('#hand-row .gr-coach-card-cue')) };
          })()`);
          assert(!cue.actionCue && cue.pointer && cue.targets.some(({ x, y }) => Math.abs(x - cue.pointer.x) < 10 && Math.abs(y - cue.pointer.y) < 12),
            `${name}: the pointer indicates a Construct without inviting card play: ${JSON.stringify(cue)}`);
          await clickAt('#gr-coach [data-coach="next"]');
          continue;
        }
        if (id === 'opening-market') {
          const closed = `document.querySelector('#market-handle').getAttribute('aria-expanded') === 'false' && document.documentElement.classList.contains('market-closed')`;
          const settled = `!document.documentElement.classList.contains('market-moving')`;
          assert(await evaluate(closed), `${name}: the tutorial leaves the Market closed until asked`);
          await clickAt('#market-handle');
          await wait(`document.querySelector('#market-handle').getAttribute('aria-expanded') === 'true' && document.documentElement.classList.contains('market-full') && ${settled}`, `${name}: Market opens on click`);
          assert(await evaluate(`document.querySelector('#market-row .game-card').checkVisibility({ visibilityProperty: true })`), `${name}: opening the Market shows cards`);
          await clickAt('#market-handle');
          await wait(`${closed} && ${settled}`, `${name}: Market closes on click`);
          assert.equal((await evaluate(LOOK)).step, id, `${name}: opening and closing the Market leaves the note in place`);
        }
        if (id === 'turn-sun') {
          await clickAt('#stepper-round');
          assert.deepEqual(await evaluate(SUN), steadySun, `${name}: the sun stays visible and settles after a real click`);
          assert.equal((await evaluate(LOOK)).step, id, `${name}: stopping the sun leaves the note in place`);
        }
        if (id === 'overview-complete') {
          await clickAt('#gr-coach [data-coach="back"]');
          await wait(openingNote('turn-sun'), `${name}: Back returns to the sun lesson`);
          assert.deepEqual(await evaluate(SUN), sunDemo, `${name}: revisiting the lesson restarts the sun cue`);
          await clickAt('#gr-coach [data-coach="next"]');
          await wait(openingNote(id), `${name}: Next leaves the sun lesson`);
          assert.deepEqual(await evaluate(SUN), steadySun, `${name}: leaving the sun lesson stops the cue`);
        }
        await press('next');
      }
      await wait(`document.querySelector('.gr-coach-card-cue') && galacticReachTutorial.progress().stepId === 'first-construct'`, `${name}: the first card cue`);
      assert.deepEqual(await evaluate(SUN), steadySun, `${name}: the hands-on lesson keeps the original sun steady`);
      await pointAt('.gr-coach-card-cue');
      const first = await evaluate(LOOK);
      checkHome(first, name, width);
      await hold(`${name} first conversion`, 800, first.note);
      for (const index of [1, 2, 4]) { await pointAt(`#hand-row > .game-card:nth-child(${index})`); await pause(300); }
      await hold(`${name} after pointing at other cards`, 600, first.note);
      await press('back');
      await wait(`galacticReachTutorial.progress().stepId === 'mat' && document.querySelector('#gr-coach [data-coach=next]')`, `${name}: rewound to the mat`);
      checkHome(await evaluate(LOOK), `${name} rewound`, width);
      await press('next');
      await wait(`galacticReachTutorial.progress().stepId === 'first-construct' && !document.querySelector('#gr-coach [data-coach=next]')`, `${name}: at the first conversion again`);
      checkHome(await evaluate(LOOK), `${name} resumed`, width);
      // Every later lesson's opening note is at the same home.
      const laterLessons = await evaluate('galacticReachTutorial.lessons.length - 1');
      for (let lesson = 0; lesson < laterLessons; lesson++) {
        await press('skip');
        await pause(900);
        const look = await evaluate(LOOK);
        if (look.step === 'finished') break;
        if (look.visible && !look.inDialog) checkHome(look, `${name} ${look.step}`, width);
        if (!look.visible) { await pointAt('.gr-coach-card-cue'); await wait(`!document.querySelector('#gr-coach').hidden`, `${name}: ${look.step} note`); }
        const shown = await evaluate(LOOK);
        if (shown.visible && !shown.inDialog) checkHome(shown, `${name} ${shown.step}`, width);
        if (shown.step === 'final-track') { await hold(`${name} how to win`, 3000, shown.note); break; }
      }
      console.log(`ok ${name}: desktop dialogue stays at the top center`);
    }
    assert.deepEqual(browser.errors, [], 'No runtime exceptions');
  } finally { browser.close(); server.close(); }
}
main().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
