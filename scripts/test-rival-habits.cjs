// The variants' habits in rules #rival-turns: no empty Action turns, nothing bought that cannot count
// any more, and a Destroyer on each open Colony that an enemy could land on.
const assert = require('node:assert/strict');
const createEngine = require('../prototypes/galactic-reach/app.js');
const createAdapter = require('../prototypes/galactic-reach/adapter.js');
const all = ['warlord', 'expansionist', 'archaeologist', 'terraformer'];

function table(seed, extra = {}) {
  let e;
  global.createGalacticAdapter = port => { e ||= port; return createAdapter(port); };
  global.createGalacticReach = createEngine;
  const a = createEngine({ headless: true, parallelTurns: false, browserPolicy: true, rivalsLookAhead: false,
    random: () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32), ...extra });
  return { a, e, get s() { return e.state; } };
}

// A Settler and a Destroyer can be built and land in one round, so waiting until they are close is too late.
function posts(strategy, { yard, round = 10, guard = 0 }) {
  const g = table(1729, { parallelTurns: true }), s = g.s, ships = fleet => ({ settler: 0, explorer: 0, fleet });
  for (const seat of [0, 1, 2, 3]) g.a.applyAction(seat, { type: 'choose_turn', lane: seat ? 'buy' : 'move' });
  s.round = round; s.players.forEach(p => { p.strategy = strategy; });
  const [home] = Object.entries(s.planets).find(([, p]) => p.owner === 0 && p.hasColony);
  const worlds = s.clusters.filter(c => c.kind === 'world' && s.planets[c.center].owner === null)
    .sort((x, y) => g.e.travelDistance(home, x.center) - g.e.travelDistance(home, y.center));
  const colony = worlds[0].center;
  Object.assign(s.planets[colony], { owner: 0, originalFounder: 0, hasColony: true });
  for (const p of Object.values(s.planets)) if (p.owner !== null && p.owner !== 0) p.upgrade = null;
  const near = Object.keys(s.planets).find(at => s.planets[at].owner === null && ![worlds[0].id, s.planets[home].cluster].includes(s.planets[at].cluster) && at !== colony && g.e.travelDistance(at, colony) >= 4 && g.e.travelDistance(at, colony) <= 8);
  if (yard) Object.assign(s.planets[near], { owner: 1, upgrade: 'starbase' });
  s.fleets = { [home]: { 0: ships(4) } };
  if (guard) s.fleets[colony] = { 0: ships(guard) };
  s.players[0].hand = [{ id: 'm', key: 'move' }];
  const before = g.e.travelDistance(home, colony);
  assert.equal(g.a.activeSeat(), 0);
  g.a.browserStep(0, strategy);
  const moved = Object.entries(s.fleets).filter(([at, f]) => at !== home && at !== colony && f[0]?.fleet === 1 && g.e.travelDistance(at, colony) < before);
  return s.fleets[home]?.[0]?.fleet === 3 && (moved.length === 1 || (s.fleets[colony]?.[0]?.fleet || 0) === guard + 1);
}
for (const strategy of all) {
  assert(posts(strategy, { yard: true }), `${strategy} sends one Destroyer to an open Colony near an enemy Shipyard`);
  assert(!posts(strategy, { yard: true, guard: 1 }), `${strategy} sends none to a guarded Colony`);
}
console.log('ok - open Colonies near an enemy Shipyard get a guard');

// A Warlord's lone Settler and its Destroyers close in on each other, for a capture together.
{
  const gap = strategy => {
    const g = table(1729, { parallelTurns: true }), s = g.s;
    s.players.forEach(p => { p.strategy = strategy; });
    for (const seat of [0, 1, 2, 3]) g.a.applyAction(seat, { type: 'choose_turn', lane: seat ? 'buy' : 'move' });
    const open = g.e.boardKeys().filter(at => !s.planets[at]).sort(), a = open[0], b = open.find(at => g.e.travelDistance(a, at) === 6);
    for (const c of s.clusters) if (c.kind === 'world' && s.planets[c.center].owner === null) Object.assign(s.planets[c.center], { owner: 1, originalFounder: 1, hasColony: true });
    s.fleets = { [a]: { 0: { settler: 1, explorer: 0, fleet: 0 } }, [b]: { 0: { settler: 0, explorer: 0, fleet: 3 } } };
    s.players[0].hand = [{ id: 'm', key: 'move' }];
    g.a.browserStep(0, strategy);
    const at = kind => Object.keys(s.fleets).find(k => s.fleets[k][0]?.[kind]);
    return g.e.travelDistance(at('settler'), at('fleet'));
  };
  assert(gap('warlord') < 6, 'The Settler and the Destroyers close in');
  console.log('ok - a Warlord brings its Settler and Destroyers together');
}

// Whole games: Action turns that end without one action used to be a quarter of all.
let turns = 0, empty = 0, late = 0;
for (const seed of [11, 12]) {
  const { a, e } = table(seed * 7919, { parallelTurns: true });
  e.state.players.forEach((p, i) => { p.strategy = all[(i + seed) % 4]; });
  let last = '';
  for (let n = 0; e.state.winner === null && n < 4000; n++) {
    const seat = a.activeSeat(), before = e.state.parallelTurns.choices[seat], over = Math.max(...e.state.players.map((_, id) => e.calculatePrestige(id))) >= e.state.victoryTarget;
    const cards = () => e.state.players[seat].discard.concat(e.state.players[seat].military), owned = new Set(cards().map(c => c.id));
    a.browserStep(seat, all[(seat + seed) % 4]);
    if (!before && e.state.parallelTurns.choices[seat] === 'action') turns++;
    if (e.state.log[0] !== last && /ended its Operations turn after 0 actions/.test(e.state.log.slice(0, 2).join())) empty++;
    last = e.state.log[0];
    if (over && before === 'buy' && e.state.winner === null) late += cards().filter(c => !owned.has(c.id) && e.ALL_CARDS[c.key].military).length;
  }
  assert(e.state.winner !== null, `game ${seed} ends`);
}
assert(empty <= turns * .05, `${empty} of ${turns} Action turns were empty`);
assert.equal(late, 0, 'No battle card is bought once the game is decided');
console.log(`ok - ${empty} of ${turns} Action turns empty, no late battle cards`);
