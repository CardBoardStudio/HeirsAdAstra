// Rules #escorts: only a group with a Destroyer enters a hostile hex.
const assert = require('node:assert/strict');
const createEngine = require('../prototypes/galactic-reach/app.js');
const createAdapter = require('../prototypes/galactic-reach/adapter.js');

function table(seed = 1729, extra = {}) {
  let e;
  global.createGalacticAdapter = port => { e ||= port; return createAdapter(port); };
  global.createGalacticReach = createEngine;
  const a = createEngine({ headless: true, parallelTurns: false, browserPolicy: true, rivalsLookAhead: false,
    random: () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32), ...extra });
  return { a, e, get s() { return e.state; } };
}
const ships = units => ({ settler: 0, explorer: 0, fleet: 0, ...units });
const planet = (at, more) => { const [q, r] = at.split(',').map(Number); return { q, r, cluster: 0, name: 'Test Hex', type: 'matter', special: null, owner: null, originalFounder: null, hasColony: false, upgrade: null, upgradeLevel: 0, ...more }; };
function field(card, units, enemy) {
  const g = table(); g.s.fleets = { '0,0': { 0: ships(units) } }; delete g.s.planets['0,0']; delete g.s.planets['1,0'];
  if (enemy.units) g.s.fleets['1,0'] = { 1: ships(enemy.units) };
  if (enemy.planet) g.s.planets['1,0'] = planet('1,0', { owner: 1, ...enemy.planet });
  g.s.players[0].hand = [{ id: 'm', key: card }]; g.s.activePlayer = 0;
  return g;
}
const enters = g => g.a.legalActions(0, true).filter(a => a.type === 'move' && a.destination === '1,0').map(a => a.units);

for (const card of ['move', 'ionThrusters']) for (const enemy of [{ units: { fleet: 1 } }, { units: { explorer: 1 } }, { planet: { upgrade: 'starbase' } }]) {
  assert.deepEqual(enters(field(card, { settler: 2 }, enemy)), [], 'Settlers alone stay out');
  assert.deepEqual(enters(field(card, { explorer: 2 }, enemy)), [], 'Archaeologists stay out');
  const mixed = field(card, { settler: 1, explorer: 1, fleet: 1 }, enemy), ways = enters(mixed);
  assert(ways.some(u => u.settler && u.fleet) && ways.some(u => u.fleet && !u.settler), 'A Destroyer goes in, with or without a Settler');
  assert(ways.every(u => u.fleet && !u.explorer), 'Every group that goes in has a Destroyer');
  assert.equal(mixed.e.performMoveOrder(0, '0,0', '1,0', mixed.s.players[0].hand[0], { units: ships({ settler: 1 }) }), false, 'The order itself is refused');
}
for (const units of [{ settler: 1 }, { explorer: 1 }]) assert(enters(field('move', units, { planet: { upgrade: 'harvester' } })).length, 'A hex with only a Harvester stays open');
{
  const g = field('move', { explorer: 1 }, { units: { fleet: 1 } });
  assert(!g.e.reachableFrom('0,0', 0, 2).includes('1,0'), 'The board does not highlight it either');
}
{
  // Starfarer's Compass jumps to located relics, but not onto enemy ships.
  const g = table(), site = Object.keys(g.s.planets).find(at => g.s.planets[at].special === 'relic'), world = g.s.clusters[g.s.planets[site].cluster];
  const from = g.e.boardKeys().find(at => !g.s.planets[at] && g.e.travelDistance(at, site) > 4);
  g.s.fleets = { [from]: { 0: ships({ explorer: 1 }) } }; g.s.activePlayer = 0; g.s.players[0].hand = [{ id: 'c', key: 'starfarersCompass' }];
  world.scannedBy = [0, 1, 2, 3];
  const jumps = () => g.a.legalActions(0, true).filter(a => a.ability === 'compass' && a.destination === site).length;
  assert(jumps(), 'The Compass reaches a free relic site'); g.s.fleets[site] = { 1: ships({ fleet: 1 }) }; assert.equal(jumps(), 0, 'The Compass cannot jump onto enemy ships');
}
console.log('ok - only a group with a Destroyer enters a hostile hex');

// A game saved with the old Industrialist goes on as the Terraformer it became.
{
  const g = table(7, { parallelTurns: true }), h = table(7, { parallelTurns: true });
  for (let n = 0; n < 60; n++) for (const [t, name] of [[g, 'industrialist'], [h, 'terraformer']]) t.a.browserStep(t.a.activeSeat(), name);
  const look = t => JSON.stringify(t.s.players.map(p => [p.resources, p.hand.map(c => c.key)]));
  assert.equal(look(g), look(h), 'Both names play the same');
  console.log('ok - an Industrialist plays as the Terraformer');
}
