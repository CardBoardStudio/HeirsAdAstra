// Learn to play's steps 5 and 17 (prototypes/galactic-reach/tutorial.js, docs/rules/tutorial.md):
// - "Your home world" invites the player to select a hex: the Sector Scan they open stays open.
//   Only a scan left open from the step before is closed, once, as a step begins.
// - "Archaeologists fly alone": the Archaeologist has its hex to itself when the step begins, so the Move
//   dropped there flies the Archaeologist, and the walkthrough aims only while the Archaeologist is moving.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../prototypes/galactic-reach/tutorial.js'), 'utf8');
const PROGRESS = 'galactic-reach-tutorial-progress-v1';
const RULES = /const RULES = '([^']+)'/.exec(source)[1];
const SHIP_STATS = { settler: { name: 'Settler', move: 1 }, explorer: { name: 'Archaeologist', move: 3 }, fleet: { name: 'Destroyer', move: 2 } };

// Just enough of an element for the walkthrough's anchors.
const element = (props = {}) => ({ closest: () => null, matches: () => false, ...props });

// The page at a saved step (a reload, so the place is kept), with a Sector Scan that can open and close.
function open(stepId, staged = {}) {
  const store = { [PROGRESS]: JSON.stringify({ rules: RULES, step: 1, view: 1, base: null, staged, cardFirst: true, stepId }) };
  const localStorage = {
    getItem: key => (key in store ? store[key] : null), setItem: (key, value) => { store[key] = String(value); }, removeItem: key => { delete store[key]; },
  };
  const scan = { open: false, closes: 0, buttons: [], commission: null };
  scan.el = element({ id: 'sector-popover', matches: selector => selector === ':popover-open' && scan.open, hidePopover() { scan.open = false; scan.closes += 1; } });
  const turn = { end: null };
  const lit = new Set();
  const hexes = {};
  const hex = coord => (hexes[coord] ||= element({ coord }));
  const querySelector = selector => {
    if (selector === '#sector-popover') return scan.el;
    if (selector === '#sector-popover .commission-unit[aria-label^="Construct Destroyer"]:not([disabled])') return scan.commission;
    const one = /^\.hex\.cf-drop-target\[data-coord="([^"]+)"\]/.exec(selector);
    if (one) return lit.has(one[1]) ? hex(one[1]) : null;
    if (selector === '.hex.cf-drop-target, .hex.target') return lit.size ? hex([...lit][0]) : null;
    return null;
  };
  const context = {
    URLSearchParams, JSON, Number, Object, Math, Boolean, String, Array,
    localStorage, Object_keys: Object.keys,
    location: { search: '?tutorial=1', pathname: '/galactic-reach/', reload() {} },
    performance: { getEntriesByType: () => [{ type: 'reload' }] },
    document: { readyState: 'complete', title: 'Heirs Ad Astra', body: element({ classList: { add() {} } }), querySelector, querySelectorAll: selector => selector === '#sector-popover button' ? scan.buttons : [], addEventListener() {} },
    addEventListener() {},
  };
  context.globalThis = context;
  context.galacticReachGuide = { handCard: id => (id ? element({ cardId: id }) : null), hex, turnButton: () => null, firstShown: () => turn.end };
  vm.runInNewContext(source, context);
  const tutorial = context.galacticReachTutorial;
  const port = (state, log = []) => ({
    state, turnSerial: () => 1, limits: () => ({}), canAfford: () => true, structures: {}, ships: SHIP_STATS,
    stage(change) {
      change({ state, SHIP_STATS, logEvent: message => log.push(message), ensureFleet: (coord, player) => { ((state.fleets[coord] ||= {})[player] ||= { settler: 0, explorer: 0, fleet: 0 }); return state.fleets[coord][player]; } });
      return true;
    },
  });
  return { tutorial, scan, lit, hex, turn, port, progress: () => tutorial.progress() };
}

// Your home world (a Colony, a Shipyard and three empty hexes) and a free world two hexes on.
function table({ fleets = {}, hand = [] } = {}) {
  const planets = {
    '0,0': { cluster: 0, owner: 0, hasColony: true, type: 'matter' },
    '1,0': { cluster: 0, owner: 0, upgrade: 'starbase', type: 'energy' },
    '0,1': { cluster: 0, owner: null, type: 'biomass' }, '1,-1': { cluster: 0, owner: null, type: 'data' }, '0,-1': { cluster: 0, owner: null, type: 'matter' },
    '3,-1': { cluster: 1, owner: null, type: 'biomass' }, '3,-2': { cluster: 1, owner: null, type: 'matter' },
  };
  const player = { resources: { matter: 1, energy: 1, biomass: 1, data: 1 }, hand, deck: [], discard: [], inPlay: [] };
  return {
    tutorialRules: RULES, round: 2, phase: 'operations', activePlayer: 0, winner: null, pendingCombat: null, players: [player], planets,
    clusters: [{ id: 0, kind: 'home', center: '0,0', coords: ['0,0', '1,0', '0,1', '1,-1', '0,-1'] }, { id: 1, kind: 'world', name: 'Vesta', center: '3,-2', coords: ['3,-1', '3,-2'] }],
    fleets, actionMode: null, moveSource: null, actionOptions: {},
  };
}
const unitsOf = state => Object.entries(state.fleets).flatMap(([coord, f]) => Object.entries(f[0] || {}).filter(([, n]) => n > 0).map(([type]) => `${type}@${coord}`)).sort();

// A scan the player opens in the home-world lesson stays open as the note is redrawn.
{
  const page = open('home');
  const state = table();
  const tip = page.tutorial.tip(page.port(state), null);
  assert.equal(tip.id, 'home');
  page.scan.open = true; // the player selects a hex: its Sector Scan opens
  for (let i = 0; i < 5; i++) page.tutorial.tip(page.port(state), null);
  assert.equal(page.scan.open, true, 'the Sector Scan the player opens must stay open');
  assert.equal(page.scan.closes, 0);
}
// A scan left open from the step before (a build's scan) is still closed once, as the step begins;
// one opened again during the step then stays open.
{
  const page = open('home');
  const state = table();
  page.scan.open = true;
  page.tutorial.tip(page.port(state), null);
  assert.equal(page.scan.open, false, 'a leftover Sector Scan is closed as the step begins');
  page.scan.open = true;
  page.tutorial.tip(page.port(state), null);
  assert.equal(page.scan.open, true);
  assert.equal(page.scan.closes, 1);
}

// Starting movement leaves every existing unit in place.
{
  const page = open('move-explorer');
  const log = [];
  const state = table({ fleets: { '1,0': { 0: { settler: 1, explorer: 1, fleet: 0 } }, '2,-1': { 0: { settler: 0, explorer: 0, fleet: 1 } } }, hand: [{ id: 'move-5', key: 'move' }] });
  page.tutorial.tip(page.port(state, log), null);
  assert.deepEqual(unitsOf(state), ['explorer@1,0', 'fleet@2,-1', 'settler@1,0']);
  assert.deepEqual(log, []);
}

// The aimed pointer follows only the Archaeologist: while other units are the ones chosen to move, the
// note stays on the step's own cue and never lights their destinations; with the Archaeologist chosen,
// it aims at the Archaeologist's lit hexes.
{
  const page = open('move-explorer', { 'move-split': true });
  const state = table({ fleets: { '1,0': { 0: { settler: 1, explorer: 1, fleet: 0 } } }, hand: [{ id: 'move-5', key: 'move' }] });
  page.tutorial.tip(page.port(state), null); // staging done
  Object.assign(state, { actionMode: 'move', actionCardId: 'move-5', moveSource: '1,-1', actionOptions: { units: { settler: 1, explorer: 0, fleet: 0 } } });
  page.lit.add('0,-1');
  let tip = page.tutorial.tip(page.port(state), null);
  assert.notEqual(tip.anchor, page.hex('0,-1'), 'no aim at a Settler destination in the Archaeologist step');
  assert.doesNotMatch(tip.text, /choose a lit hex/);
  Object.assign(state, { moveSource: '1,0', actionOptions: { units: { settler: 0, explorer: 1, fleet: 0 } } });
  page.lit.clear(); page.lit.add('2,0');
  tip = page.tutorial.tip(page.port(state), null);
  assert.equal(tip.anchor, page.hex('2,0'));
  assert.match(tip.text, /choose a lit hex/);
}
// Excavation can leave the player on the same turn. The visible End turn control comes first;
// after the engine starts a fresh turn, the same lesson goes back to the Move card and map.
{
  const page = open('settler-center', { 'settler-center': true });
  const state = table({ fleets: { '3,-1': { 0: { settler: 1 } } }, hand: [{ id: 'move-3', key: 'move' }] });
  page.turn.end = element({ id: 'board-primary' });
  const tip = page.tutorial.tip(page.port(state), null);
  assert.equal(tip.anchor, page.turn.end);
  assert.match(tip.text, /Moving takes a whole turn\. Choose End turn/);
  assert.equal(tip.rule, 'round');
  assert.equal(tip.show, null, 'the blocked Move card and its destination are not cued');
  page.turn.end = null;
  const ready = page.tutorial.tip(page.port(state), null);
  assert.equal(ready.anchor.cardId, 'move-3');
  assert.equal(ready.show.ghost.to, page.hex('3,-1'));
  assert.equal(page.progress().stepId, 'settler-center');
}
console.log('Tutorial steps: Sector Scan stays open when selected, existing ships stay in place, and movement waits for a fresh turn when required.');


// With a Destroyer at the Shipyard, the Scan may offer Move before opening Construct.
{
  const page = open('combat-second-fleet');
  const state = table({ fleets: { '1,0': { 0: { fleet: 1 } } }, hand: [{ id: 'construct-1', key: 'construct' }] });
  const step = page.tutorial.steps.find(step => step.id === 'combat-second-fleet');
  page.scan.open = true;
  page.scan.buttons = [element({ textContent: 'Move Destroyer · Move' })];
  assert.match(step.text(state), /Click the Shipyard hex/);
  page.scan.commission = element({ textContent: 'Destroyer' });
  assert.equal(step.anchor(state), page.scan.commission);
}

// Portal practice stages one Destroyer and makes the player commit two regular Moves on the marked route.
{
  const page = open('portal-approach', { 'portal-approach': true });
  const approach = page.tutorial.steps.find(step => step.id === 'portal-approach');
  const entry = '-10,8', exit = '8,-10', start = '-9,7';
  const old = { id: 'move-II', key: 'move', starter: true, upgraded: true };
  const move = { id: 'move-1', key: 'move', starter: true };
  const next = { id: 'move-2', key: 'move', starter: true };
  const state = table({ fleets: { '2,-1': { 0: { fleet: 1 } }, '-10,7': { 1: { fleet: 1 } } }, hand: [old, move] });
  state.portalLinks = { '-10,7': '7,-10', [entry]: exit, [exit]: entry };
  const staging = {
    state,
    reachableFrom: coord => [coord, '-10,7', start],
    portalExit: coord => state.portalLinks[coord],
    ensureFleet: (coord, player) => { state.fleets[coord] = { [player]: {} }; return state.fleets[coord][player]; },
    makeCard: () => next,
  };
  assert.match(approach.prepare(staging), /a Destroyer beside the portal and a Move card/);
  assert.deepEqual({ ...state.tutorialPortal }, { start, entry, exit });
  assert.deepEqual(unitsOf(state), ['fleet@-9,7', 'fleet@2,-1']);
  assert.deepEqual(state.players[0].hand, [old, move, next]);

  page.tutorial.tip(page.port(state), null);
  const fleet = { fleet: 1, settler: 0, explorer: 0 };
  assert.equal(page.tutorial.allows(state, 'order', { card: old }), false);
  assert.equal(page.tutorial.allows(state, 'move-source', { coord: '2,-1' }), false);
  assert.equal(page.tutorial.allows(state, 'move-source', { coord: start }), true);
  assert.equal(page.tutorial.allows(state, 'move', { source: start, coord: exit, card: move, units: fleet }), false);
  assert.equal(page.tutorial.allows(state, 'move', { source: start, coord: entry, card: move, units: fleet }), true);

  state.fleets[entry] = state.fleets[start];
  delete state.fleets[start];
  state.players[0].hand = [old, next];
  state.players[0].inPlay = [move];
  assert.equal(page.tutorial.tip(page.port(state), null).id, 'portal-cross');
  assert.equal(page.tutorial.allows(state, 'move', { source: entry, coord: start, card: next, units: fleet }), false);
  assert.equal(page.tutorial.allows(state, 'move', { source: entry, coord: exit, card: next, units: fleet }), true);

  state.fleets[exit] = state.fleets[entry];
  delete state.fleets[entry];
  const scorePort = { ...page.port(state), prestigeBreakdown: () => ({ total: 10 }), victoryTarget: () => 100 };
  assert.equal(page.tutorial.tip(scorePort, null).id, 'final-track');
}
