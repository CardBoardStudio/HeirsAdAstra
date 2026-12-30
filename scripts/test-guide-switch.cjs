// The Guidance switch in the game menu (prototypes/galactic-reach/guide.js, index.html): one click turns
// Guidance on or off, the stored setting is the only source of truth (it survives a reload), and
// Learn to play hides it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const GAME = path.join(__dirname, '../prototypes/galactic-reach');
const source = fs.readFileSync(path.join(GAME, 'guide.js'), 'utf8');
const markup = fs.readFileSync(path.join(GAME, 'index.html'), 'utf8');
const STORE = 'galactic-reach-guide-v1';

// Just enough of an element for guide.js's switch.
function element(id) {
  const attributes = {}, listeners = {};
  return {
    id, hidden: false, textContent: '', dataset: {}, style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(name, value) { attributes[name] = String(value); },
    getAttribute: name => (name in attributes ? attributes[name] : null),
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    click() { (listeners.click || []).forEach(fn => fn({ target: this })); },
    matches: () => false, hidePopover() {}, showPopover() {}, appendChild() {},
  };
}

function open({ stored, tutorial = false } = {}) {
  const store = stored === undefined ? {} : { [STORE]: JSON.stringify(stored) };
  const localStorage = { getItem: key => (key in store ? store[key] : null), setItem: (key, value) => { store[key] = String(value); } };
  const menu = element('guide-toggle');
  const byPart = part => ({ '#guide-toggle': [menu] })[part.trim()] || [];
  const document = {
    readyState: 'complete', body: element('body'),
    querySelector: selector => byPart(selector)[0] || null,
    querySelectorAll: selector => selector.split(',').flatMap(byPart),
    createElement: () => element(''), addEventListener() {},
  };
  let frames = [];
  const context = {
    JSON, Object, Math, Boolean, String, Array, Number, console,
    localStorage, document,
    location: { pathname: '/galactic-reach/', search: '' },
    addEventListener() {}, setTimeout() {}, setInterval() {},
    requestAnimationFrame: fn => frames.push(fn),
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    matchMedia: () => ({ matches: false }),
    galacticReachTutorial: tutorial ? { active: true } : undefined,
  };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  const flush = () => { const run = frames; frames = []; run.forEach(fn => fn()); };
  const saved = () => JSON.parse(store[STORE] || 'null');
  return { menu, flush, saved, guide: context.galacticReachGuide };
}

// The switch shows the stored state: pressed for on, and in words.
function inStep(page, on, message) {
  assert.equal(page.guide.prefs.enabled, on, message);
  assert.equal(page.menu.textContent, on ? 'Guidance: on' : 'Guidance: off', message);
  assert.equal(page.menu.getAttribute('aria-pressed'), String(on), message);
}

// A first visit: Guidance is on, and the switch says so.
{
  const page = open();
  inStep(page, true, 'first visit');
  assert.equal(page.saved(), null, 'nothing is stored until the player chooses');
  page.menu.click();
  inStep(page, false, 'switched off');
  assert.equal(page.saved().enabled, false, 'the switch stores the setting');
  page.flush();
  inStep(page, false, 'still off after the next frame');
  page.menu.click();
  inStep(page, true, 'menu on');
  assert.equal(page.saved().enabled, true);
}
// The stored setting is kept across a reload, and what was already seen is not forgotten.
{
  const page = open({ stored: { enabled: false, seen: { welcome: true } } });
  inStep(page, false, 'reloaded while off');
  page.menu.click();
  inStep(page, true, 'turned on after a reload');
  assert.deepEqual(page.saved(), { enabled: true, seen: { welcome: true } });
}
// Learn to play hides it.
{
  assert.equal(open({ tutorial: true }).menu.hidden, true);
  assert.equal(open().menu.hidden, false);
}

// The markup: one switch, in the game menu, and none of the entries that left the menu.
{
  const actions = markup.match(/<div class="header-actions">([^]*?)<\/div>/)[1], shown = actions.replace(/<!--[^]*?-->/g, '');
  assert.match(shown, /<button[^>]*id="guide-toggle"[^>]*type="button"[^>]*aria-pressed="true"[^>]*>Guidance: on<\/button>/);
  assert.equal(markup.match(/Guidance/g).length, 1, 'the table has no switch of its own');
  assert.doesNotMatch(markup, /statistics-toggle|symbol-legend-toggle|playtest-notes|change-queue/);
  const guideStyle = fs.readFileSync(path.join(GAME, 'guide.css'), 'utf8');
  assert.match(guideStyle, /body:not\(\.tutorial-mode\) #learn-to-play \{ display: none !important; \}/, 'only the tutorial itself shows Restart tutorial');
}
console.log('Guidance switch: in the menu, toggles in one click, keeps the stored setting, and hides during Learn to play.');
