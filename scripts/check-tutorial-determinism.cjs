// A real practice table must deal the same position twice and reach the same next round
// after the same inputs, including when a browser reload happens before the reshuffle.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { findChrome, launch } = require('./check-viewport-fit.cjs');

const dir = path.resolve(__dirname, '../prototypes/galactic-reach');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const relative = url.pathname.replace(/^\/galactic-reach\/?/, '') || 'index.html';
  const file = path.resolve(dir, relative);
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(response);
});

const engine = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
const format = Number(/const SAVE_FORMAT_VERSION = (\d+);/.exec(engine)[1]);
const revision = Number(/const RULES_REVISION = (\d+);/.exec(engine)[1]);
const KEY = `galactic-reach-tutorial-save-v${format}`;
const PROGRESS = 'galactic-reach-tutorial-progress-v1';
const GUEST = `galactic-reach-save-v${format}`;
const state = `JSON.parse(localStorage.getItem('${KEY}') || 'null')`;
const time = 'performance.timeOrigin';

async function main() {
  const chrome = findChrome();
  assert(chrome, 'Chrome is required');
  let browser;
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}/galactic-reach/`;
    browser = await launch(chrome);
    const { evaluate } = browser;
    const wait = async condition => {
      for (const deadline = Date.now() + 10000; Date.now() < deadline;) {
        if (await evaluate(condition)) return;
        await new Promise(resolve => setTimeout(resolve, 75));
      }
      throw new Error(`Practice table did not reach ${condition}`);
    };
    const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const settle = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const position = () => evaluate(state);
    const compare = (actual, expected, label) => {
      assert.deepEqual(Object.keys(actual).filter(key => JSON.stringify(actual[key]) !== JSON.stringify(expected[key])), [], label);
      assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), label);
    };
    const opening = () => wait(`document.querySelector('.hex') && ${state}?.tutorialRules === globalThis.galacticReachTutorial?.rules && ${state}?.phase === 'operations'`);
    async function restart(action) {
      const before = await evaluate(time);
      await evaluate(action);
      await wait(`${time} !== ${before}`);
      await opening();
      await settle();
    }
    async function advanceOpening() {
      await evaluate(`while (galacticReachTutorial.steps[galacticReachTutorial.progress().step]?.info) galacticReachTutorial.coachAction('next'); galacticReachGuide.refresh();`);
      await wait(`galacticReachTutorial.progress().stepId === 'first-construct' && document.querySelector('#hand-row .gr-coach-card-cue[data-order=move] [data-resource-card]:not([disabled])')`);
      await click('#hand-row .gr-coach-card-cue [data-resource-card]');
      await wait(`galacticReachTutorial.progress().stepId === 'convert-second-move'`);
      await settle();
    }
    async function finishRound() {
      await click('#pass-button');
      for (let round = 1; round <= 2; round++) {
        await wait(`(() => { const s = ${state}; return s.round > ${round} || s.phase === 'buy' && s.activePlayer === 0; })()`);
        if ((await position()).round === round) await click('#hand-finish-buy-button');
        await wait(`(() => { const s = ${state}; return s.round === ${round + 1} && s.phase === 'operations' && s.activePlayer === 0; })()`);
        if (round === 1) await click('#pass-button');
      }
      await settle();
      return position();
    }

    await browser.navigate(`${origin}rulebook.html`);
    await evaluate(`localStorage.setItem('${GUEST}', 'existing guest save')`);
    await browser.navigate(`${origin}?tutorial=1`);
    await opening();
    await settle();
    const fresh = await position();
    assert.equal(fresh.victoryTarget, 100);
    assert.deepEqual(fresh.players[0].hand.map(card => card.key).sort(), ['construct', 'construct', 'construct', 'move', 'move']);
    assert.deepEqual(fresh.players[0].discard.map(card => card.key), ['move']);
    assert.equal(await evaluate(`(() => {
      try { createGalacticReach({ tutorial: true, tutorialRules: 'galactic-reach/38.43' }); }
      catch (error) { return error.message; }
      return '';
    })()`), `This tutorial needs Heirs Ad Astra 38.43. This table uses ${format}.${revision}. Return home to open the current game.`);
    await advanceOpening();
    const checkpoint = await position();
    const completed = await finishRound();
    assert.notEqual(completed.tutorialRuntime.random, checkpoint.tutorialRuntime.random, 'rounds must exercise the shuffle stream');
    assert(completed.tutorialRuntime.turnSerial > checkpoint.tutorialRuntime.turnSerial, 'rounds must exercise the turn serial');

    await restart("galacticReachTutorial.coachAction('restart')");
    compare(await position(), fresh, 'Restart dealt the same practice position');
    await advanceOpening();
    compare(await position(), checkpoint, 'Repeating the opening yielded the same checkpoint');
    const progress = await evaluate(`localStorage.getItem('${PROGRESS}')`);
    await restart('location.reload()');
    compare(await position(), checkpoint, 'Reload restored the same practice position');
    assert.equal(await evaluate(`localStorage.getItem('${PROGRESS}')`), progress, 'reload retained the current step');
    compare(await finishRound(), completed, 'Reload preserved the shuffle stream and the following rounds');
    assert.equal(await evaluate(`localStorage.getItem('${GUEST}')`), 'existing guest save', 'practice never touched the guest save');

    await evaluate(`const stale = ${state}; stale.tutorialRules = 'galactic-reach/38.43'; localStorage.setItem('${KEY}', JSON.stringify(stale));`);
    await restart('location.reload()');
    compare(await position(), fresh, 'An older practice scenario restarts cleanly');
    assert.equal(await evaluate(`localStorage.getItem('${GUEST}')`), 'existing guest save');
    assert.deepEqual(browser.errors, []);
    console.log("Max's tutorial repeats the deal and shuffles across restart and reload, with isolated guest saves.");
  } finally {
    browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
