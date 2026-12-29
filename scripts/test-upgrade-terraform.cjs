// Rules #upgrade-cards, #terraform-cards and #colonies: the two map cards, colonies of several worlds,
// their edge cases, and whole games in which every faction holds the cards. `node scripts/test-upgrade-terraform.cjs [games] [first seed]` plays more.
const assert = require('node:assert/strict');
const createEngine = require('../prototypes/galactic-reach/app.js');
const createAdapter = require('../prototypes/galactic-reach/adapter.js');
const plain = value => JSON.parse(JSON.stringify(value));
const RES = ['matter', 'energy', 'biomass', 'data'];
const UPGRADES = ['upgradeData', 'upgradeEnergy', 'upgradeMatter'], TERRAFORMS = ['terraformEnergy', 'terraformMatter', 'terraformData'];

function table({ parallel = false, seed = 1729, resume, victoryTarget, cornerPortal } = {}) {
  let e;
  global.createGalacticAdapter = port => { e = port; return createAdapter(port); };
  const a = createEngine({ headless: true, parallelTurns: parallel, browserPolicy: true, resume, victoryTarget, cornerPortal,
    random: () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) });
  return { a, e, get s() { return e.state; } };
}
let serial = 0;
const give = (g, seat, key) => { const card = { id: `${key}-t${++serial}`, key }; g.s.players[seat].hand.push(card); return card; };
const rich = p => { for (const r of RES) { p.resourceLimits[r] = 20; p.resources[r] = 12; } };
const near = (g, coord) => { const [q, r] = coord.split(',').map(Number); return [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([x, y]) => `${q + x},${r + y}`)
  .filter(k => { const [a, b] = k.split(',').map(Number); return Math.max(Math.abs(a), Math.abs(b), Math.abs(a + b)) <= g.e.BOARD_RADIUS; }); };
const home = (g, seat) => g.s.clusters.find(c => c.kind === 'world' && g.s.planets[c.center].owner === seat);
const free = g => g.s.clusters.filter(c => c.kind === 'world' && g.s.planets[c.center].owner === null);
// `true` lists movement too and skips the adapter's cache, which these edits to the state would leave stale.
const score = (g, seat) => g.e.calculatePrestige(seat);
const act = (g, seat, want) => { const legal = g.a.legalActions(seat, true).find(a => Object.entries(want).every(([k, v]) => a[k] === v)); assert(legal, `no ${JSON.stringify(want)}`); g.a.applyAction(seat, legal); return legal; };
const can = (g, seat, want) => g.a.legalActions(seat, true).some(a => Object.entries(want).every(([k, v]) => a[k] === v));
// A new hex of the colony at `world`, at each of `at`, as if a Terraform had filled it before.
function fill(g, world, at, type = 'matter') {
  if (Array.isArray(at)) return at.forEach(coord => fill(g, world, coord, type));
  const coord = at;
  const [q, r] = coord.split(',').map(Number);
  g.s.planets[coord] = { q, r, cluster: g.e.colonyId(world.id), name: 'Test Hex', type, special: null, owner: null, originalFounder: null, hasColony: false, upgrade: null, upgradeLevel: 0, relicClaimed: false, conquest: null, terraformed: true };
}
const settle = (g, seat, world) => Object.assign(g.s.planets[world.center], { owner: seat, originalFounder: seat, hasColony: true, conquest: false });
const build = (g, seat, coord, upgrade = 'harvester') => Object.assign(g.s.planets[coord], { owner: seat, upgrade, upgradeLevel: 1 });
const beside = (g, coords) => [...new Set(coords.flatMap(c => near(g, c)))].filter(c => !g.s.planets[c]);
const touching = (g, coord, id) => near(g, coord).filter(k => g.s.planets[k] && g.s.planets[k].type !== 'moon' && g.e.colonyId(g.s.planets[k].cluster) === id).length;
// The rings around a world's center, worked out here from distances alone.
const far = (a, b) => { const [q, r] = a.split(',').map(Number), [x, y] = b.split(',').map(Number); return Math.max(Math.abs(q - x), Math.abs(r - y), Math.abs(q + r - x - y)); };
function ringAt(g, world, n) {
  const R = g.e.BOARD_RADIUS, out = [];
  for (let q = -R; q <= R; q++) for (let r = -R; r <= R; r++) if (Math.abs(q + r) <= R && far(`${q},${r}`, world.center) === n + 1) out.push(`${q},${r}`);
  return out.sort();
}
const holds = (g, seat, k) => { const p = g.s.planets[k]; return !!p && p.type !== 'moon' && g.e.colonyOwner(p.cluster) === seat; };
const nextRing = (g, seat, world) => { for (let n = 1; ; n++) { const ring = n > 3 ? [] : ringAt(g, world, n); if (!ring.length || !ring.every(k => holds(g, seat, k))) return ring; } };
// Fills whole rings around a world, moons too.
function fillRings(g, world, ...rings) {
  for (const n of rings) for (const k of ringAt(g, world, n)) {
    const p = g.s.planets[k];
    if (p?.type === 'moon') { g.s.clusters[p.cluster].joined = g.e.colonyId(world.id); Object.assign(p, { type: 'matter', terraformed: true }); }
    else if (!p) fill(g, world, k);
  }
}
const sites = (g, seat, type = 'terraform') => [...new Set(g.a.legalActions(seat, true).filter(a => a.type === type).map(a => a.coord))].sort();
// A world two full rings from `root`, and a space of the third ring that touches it.
function reach(g, root) {
  for (const world of free(g)) if (world !== root && far(world.center, root.center) === 6) {
    const space = ringAt(g, root, 3).find(k => !g.s.planets[k] && touching(g, k, world.id) && near(g, k).every(n => !g.s.planets[n] || [root.id, world.id].includes(g.e.colonyId(g.s.planets[n].cluster))));
    if (space) return { world, space };
  }
  throw Error('no world to reach');
}
function start(seed, options) { const g = table({ seed, ...options }); for (const p of g.s.players) rich(p); const seat = g.a.activeSeat(); g.s.players[seat].hand = []; return { g, seat, p: g.s.players[seat] }; }

// Rows and copies.
{
  const { g } = start(1);
  const supply = [...g.s.market, ...Object.values(g.s.marketDecks).flat()];
  for (const key of [...UPGRADES, ...TERRAFORMS]) { const upgrade = UPGRADES.includes(key); assert.equal(g.e.marketTier(key), upgrade ? 'cheap' : 'medium'); assert.equal(supply.filter(c => c.key === key).length, g.e.marketCopies(key)); assert.equal(g.e.MARKET_CARDS[key].name, upgrade ? 'Upgrade' : 'Terraform'); }
}

// Upgrade: Colony, Harvester, Shipyard; once each; it is one action and the card stays in play.
{
  const { g, seat, p } = start(2), world = home(g, seat), [center, ...outer] = world.coords[0] === world.center ? world.coords : [world.center, ...world.coords.filter(c => c !== world.center)];
  const [farm, yard] = outer;
  Object.assign(g.s.planets[farm], { owner: seat, upgrade: 'harvester', upgradeLevel: 1 });
  Object.assign(g.s.planets[yard], { owner: seat, upgrade: 'starbase', upgradeLevel: 1 });
  const cards = UPGRADES.map(key => give(g, seat, key)), extra = give(g, seat, 'upgradeData');
  const before = score(g, seat), income = g.e.aiIncome(seat);
  assert.equal(g.a.legalActions(seat, true).filter(a => a.type === 'improve' && a.card === cards[0].id).length, 6, 'your Harvester and Shipyard, and the Colony once for each resource');
  assert(!can(g, seat, { type: 'improve', card: cards[0].id, coord: farm, resource: 'data' }), 'only a Colony takes a resource');
  assert.deepEqual(RES.map(r => g.e.bankTradeRate(seat, r)), [4, 4, 4, 4]);
  act(g, seat, { type: 'improve', card: cards[0].id, coord: center, resource: 'data' });
  assert.deepEqual(RES.map(r => g.e.bankTradeRate(seat, r)), [4, 4, 4, 2]);
  assert.deepEqual(plain(g.e.exchangeResources(seat)), ['matter', 'energy', 'biomass'], 'an exchange card has nothing to add to Data');
  assert.equal(score(g, seat), before + 1);
  assert(p.inPlay.some(c => c.id === cards[0].id));
  assert.equal(g.e.operationsUsed(seat), 1);
  act(g, seat, { type: 'improve', card: cards[1].id, coord: farm });
  const later = g.e.aiIncome(seat), total = i => RES.reduce((n, r) => n + i[r], 0);
  assert.equal(total(later), total(income) + 1, 'an upgraded Harvester makes 1 more, an upgraded Colony does not');
  const full = Object.fromEntries(Object.keys(g.e.SHIP_STATS).map(k => [k, g.e.constructionCost(seat, yard, k)]));
  act(g, seat, { type: 'improve', card: cards[2].id, coord: yard });
  assert.equal(total(g.e.aiIncome(seat)), total(later), 'a Shipyard makes no more');
  assert.deepEqual(full, { settler: { matter: 1, biomass: 2 }, explorer: { energy: 1, data: 2 }, fleet: { matter: 2, energy: 2 } });
  assert.deepEqual(plain(Object.fromEntries(Object.keys(full).map(k => [k, g.e.constructionCost(seat, yard, k)]))), { settler: { matter: 1, biomass: 1 }, explorer: { energy: 1, data: 1 }, fleet: { matter: 2, energy: 1 } });
  assert.deepEqual(plain(g.e.constructionCost(seat, yard, 'fleet', 'free')), {});
  assert(!can(g, seat, { type: 'improve', card: extra.id }), 'one upgrade per building');
  // The price is really charged.
  const build = give(g, seat, 'construct'), stock = plain(p.resources);
  act(g, seat, { type: 'build', card: build.id, coord: yard, kind: 'fleet' });
  assert.deepEqual(plain(p.resources), { ...stock, matter: stock.matter - 2, energy: stock.energy - 1 });
  // Two Data buy one of anything else, now and on every later turn.
  const held = plain(p.resources); assert(g.e.canBankTrade(seat, 'data', 'matter') || held.matter === p.resourceLimits.matter);
}

// The 2:1 rate is charged by the bank, stays after Buy ends, and a second Colony picks another resource.
{
  const { g, seat, p } = start(2), world = free(g)[0]; settle(g, seat, world);
  act(g, seat, { type: 'improve', card: give(g, seat, 'upgradeData').id, coord: home(g, seat).center, resource: 'energy' });
  p.resources = { matter: 0, energy: 2, biomass: 0, data: 0 };
  act(g, seat, { type: 'bank_trade', giveType: 'energy', getType: 'data' });
  assert.deepEqual(plain(p.resources), { matter: 0, energy: 0, biomass: 0, data: 1 });
  const second = give(g, seat, 'upgradeData');
  assert.deepEqual(g.a.legalActions(seat, true).filter(a => a.type === 'improve' && a.card === second.id).map(a => a.resource), ['matter', 'biomass', 'data']);
  p.bankExchangeResources = [];
  assert.equal(g.e.bankTradeRate(seat, 'energy'), 2);
  const seen = g.a.publicState().planets[home(g, seat).center]; assert(seen.improved && seen.tradeResource === 'energy');
}

// A captured Colony loses its upgrade, and its new owner can upgrade it again. A home world is never captured.
{
  const { g, seat } = start(2), rival = (seat + 1) % 4, world = free(g)[0], farm = world.coords.find(c => c !== world.center);
  settle(g, seat, world); build(g, seat, farm); g.s.planets[world.center].improved = g.s.planets[farm].improved = true; g.s.planets[world.center].tradeResource = 'data';
  assert.equal(g.e.bankTradeRate(seat, 'data'), 2);
  const land = at => { g.s.fleets[at] = { [rival]: { settler: 1, explorer: 0, fleet: 1 } }; };
  const at = home(g, seat).center; land(at); land(world.center);
  const [mine, theirs] = [score(g, seat), score(g, rival)];
  assert(!g.e.colonizePlanet(rival, at, {}), 'a home world'); assert.equal(g.s.planets[at].owner, seat);
  g.s.activePlayer = rival; give(g, rival, 'colonize'); rich(g.s.players[rival]);
  assert.deepEqual(g.a.legalActions(rival, true).filter(a => a.type === 'colonize').map(a => a.coord), [world.center]);
  assert(g.e.colonizePlanet(rival, world.center, {}));
  assert.equal(score(g, seat), mine - 4); assert.equal(score(g, rival), theirs + 3);
  assert.deepEqual([seat, rival].map(who => g.e.bankTradeRate(who, 'data')), [4, 4]);
  assert(!g.s.planets[world.center].improved && !g.s.planets[world.center].tradeResource && g.e.canImprove(rival, world.center));
  assert(g.s.planets[farm].improved, 'a Harvester there keeps its upgrade');
  // Replacing the captured world's Harvester starts again without the upgrade.
  assert(g.e.buildUpgrade(rival, farm, 'harvester'));
  assert(!g.s.planets[farm].improved && g.s.planets[farm].owner === rival);
}

// Terraform: from the first turn, any space of the first ring around a world, and of the next ring only
// once that one is full. A new hex is an ordinary empty hex of that colony.
{
  const { g, seat, p } = start(3), world = home(g, seat), rival = (seat + 1) % 4;
  const card = give(g, seat, 'terraformData'), first = ringAt(g, world, 1);
  assert.equal(first.length, 7); assert.equal(ringAt(g, world, 2).length, 9);
  assert.deepEqual(sites(g, seat), first);
  assert(first.some(c => touching(g, c, world.id) === 1), 'a space at a corner of the world will do');
  const space = first[0];
  // Anyone's ships on the space change nothing, nor does a rival's building on the world.
  build(g, rival, world.coords[1]); assert.deepEqual(sites(g, seat), first); Object.assign(g.s.planets[world.coords[1]], { owner: null, upgrade: null, upgradeLevel: 0 });
  g.s.fleets[space] = { [rival]: { settler: 0, explorer: 0, fleet: 2 } };
  const income = plain(g.e.aiIncome(seat)), rivals = plain(g.e.aiIncome(rival)), points = score(g, seat);
  act(g, seat, { type: 'terraform', card: card.id, coord: space, resource: 'energy' });
  const hex = g.s.planets[space];
  assert(hex.cluster === world.id && hex.owner === null && hex.type === 'energy' && !hex.hasColony && !hex.upgrade);
  assert(p.inPlay.some(c => c.id === card.id), 'the card is reusable');
  assert.equal(score(g, seat), points, 'a hex alone scores nothing');
  assert.deepEqual(plain(g.e.aiIncome(seat)), income, 'an empty hex makes nothing');
  assert.deepEqual(plain(g.e.aiIncome(rival)), rivals, 'nor for ships on it');
  delete g.s.fleets[space];
  give(g, seat, 'terraformMatter'); assert.deepEqual(sites(g, seat), first.slice(1), 'the same ring, less the space just filled');
  for (const kind of ['harvester', 'starbase']) assert(!g.e.canBuildStructureAt(rival, space, kind));
  act(g, seat, { type: 'build', card: give(g, seat, 'construct').id, coord: space, kind: 'harvester' });
  assert.equal(g.e.aiIncome(seat).energy, income.energy + 2);
  // The last space scores the ring and opens the next one.
  p.operations = 0; g.s.activePlayer = seat; fill(g, world, first.slice(1, -1)); assert.deepEqual(sites(g, seat), first.slice(-1));
  const before = score(g, seat);
  act(g, seat, { type: 'terraform', coord: first.at(-1) }); assert.equal(score(g, seat), before + 5);
  p.operations = 0; g.s.activePlayer = seat; give(g, seat, 'terraformMatter'); assert.deepEqual(sites(g, seat), ringAt(g, world, 2));
}
// Each world has a next ring of its own.
{
  const { g, seat } = start(3), world = home(g, seat), other = free(g)[0]; settle(g, seat, other); fillRings(g, world, 1); give(g, seat, 'terraformData');
  assert.deepEqual(sites(g, seat), [...ringAt(g, world, 2), ...ringAt(g, other, 1)].sort());
}

// A world has three rings at most: once the third is full nothing more goes around it and it scores three.
// A world a third-ring hex reached grows three rings of its own.
{
  const { g, seat } = start(3), world = home(g, seat), before = score(g, seat);
  assert.equal(g.e.MAX_RINGS, 3); fillRings(g, world, 1, 2); give(g, seat, 'terraformData');
  assert.deepEqual(sites(g, seat).filter(k => far(k, world.center) !== 4), [], 'only the third ring is open');
  fillRings(g, world, 3);
  assert.equal(g.e.fullRings(seat), 3); assert.equal(score(g, seat), before + 15);
  assert.deepEqual(sites(g, seat), [], 'no fourth ring'); assert.deepEqual(plain(g.e.aiTerraformGoals(seat)), []);
  fillRings(g, world, 4); assert.equal(g.e.fullRings(seat), 3, 'a fourth ring scores nothing');
}
{
  const { g, seat } = start(5), root = home(g, seat); fillRings(g, root, 1, 2);
  const { world, space } = reach(g, root); act(g, seat, { type: 'terraform', card: give(g, seat, 'terraformData').id, coord: space });
  assert.equal(world.joined, root.id); fillRings(g, root, 3); give(g, seat, 'terraformMatter');
  const next = nextRing(g, seat, world); assert(next.length); g.s.players[seat].operations = 0; g.s.activePlayer = seat;
  assert(sites(g, seat).length && sites(g, seat).every(k => next.includes(k)), 'the joined world grows on its own rings');
}

// Production at a round's start: upgraded Colony 1, upgraded Harvester 3, an empty hex 0, a new hex with
// its Harvester 2, and ships nothing, on your hexes, a rival's or nobody's.
{
  const { g, seat } = start(3), world = home(g, seat), farm = world.coords.find(c => c !== world.center), edge = beside(g, world.coords);
  g.s.planets[world.center].improved = true;
  build(g, seat, farm); g.s.planets[farm].improved = true;
  fill(g, world, edge[0], 'matter'); fill(g, world, edge[1], 'energy'); build(g, seat, edge[1]);
  const want = Object.fromEntries(RES.map(r => [r, 0])); want.energy += 2; want[g.s.planets[world.center].type] += 1; want[g.s.planets[farm].type] += 3;
  for (const [coord, p] of Object.entries(g.s.planets)) if (p.owner === seat && ![world.center, farm, edge[1]].includes(coord)) want[p.type] += p.upgrade === 'harvester' ? 2 : 1;
  for (const at of [farm, edge[0], free(g)[0].center]) g.s.fleets[at] = { [seat]: { settler: 1, explorer: 0, fleet: 2 } };
  assert.deepEqual(plain(g.e.aiIncome(seat)), want);
  for (let i = 0; i < 20 && g.s.round === 1; i++) { const who = g.a.activeSeat(); for (const r of RES) g.s.players[seat].resources[r] = 0; act(g, who, { type: g.s.phase === 'buy' ? 'finish_buy' : 'pass' }); }
  assert.equal(g.s.round, 2); assert.deepEqual(plain(g.s.players[seat].resources), want);
}

// Excavate costs nothing.
{
  const { g, seat, p } = start(3), [at, site] = Object.entries(g.s.planets).find(([, x]) => x.special === 'relic');
  for (const r of RES) p.resources[r] = 0;
  g.s.clusters[site.cluster].scannedBy.push(seat); g.s.fleets[at] = { [seat]: { settler: 0, explorer: 1, fleet: 0 } };
  const before = score(g, seat);
  act(g, seat, { type: 'excavate', card: give(g, seat, 'probe').id, coord: at });
  assert.equal(score(g, seat), before + 2); assert.deepEqual(plain(p.resources), Object.fromEntries(RES.map(r => [r, 0])));
}

// Every space offered is on the board, at its edge and beside a portal too. A portal space may be filled,
// the portal still works, and a ring does not cross it.
for (const corner of Object.keys(start(4, { cornerPortal: true }).g.s.portalLinks)) {
  const { g, seat } = start(4, { cornerPortal: true }), n = g.e.BOARD_RADIUS;
  if (g.s.planets[corner]) continue;
  const world = free(g).concat(home(g, seat)).sort((a, b) => far(a.center, corner) - far(b.center, corner))[0], ring = far(world.center, corner) - 1;
  settle(g, seat, world); fillRings(g, world, ...Array.from({ length: ring - 1 }, (_, i) => i + 1)); give(g, seat, 'terraformData');
  const offered = sites(g, seat), exit = g.s.portalLinks[corner];
  assert(offered.includes(corner)); assert(offered.every(k => far(k, '0,0') <= n && (g.s.planets[k]?.type ?? 'moon') === 'moon')); assert(!offered.includes(exit));
  act(g, seat, { type: 'terraform', coord: corner, resource: 'data' });
  assert.equal(g.e.portalExit(corner), exit); give(g, seat, 'terraformData'); assert(!can(g, seat, { type: 'terraform', coord: exit }));
  g.s.fleets[corner] = { [seat]: { settler: 0, explorer: 0, fleet: 1 } }; assert(g.e.reachableFrom(corner, seat, 2).includes(exit));
}

// Reaching a free world joins it to the colony, whoever's ships are around it: 3 Prestige, no Colony
// building, and an ordinary hex at its center.
for (const from0 of ['home', 'settled']) {
  const { g, seat, p } = start(5), rival = (seat + 1) % 4, root = from0 === 'home' ? home(g, seat) : free(g).find(c => c.center === '0,0');
  settle(g, seat, root); fillRings(g, root, 1, 2);
  const { world, space } = reach(g, root), from = ringAt(g, root, 1), lost = 6 + g.e.fullRings(seat) * 5;
  g.s.fleets[world.center] = { [rival]: { settler: 1, explorer: 0, fleet: 1 } };
  const [before, stock] = [score(g, seat), plain(p.resources)];
  act(g, seat, { type: 'terraform', card: give(g, seat, 'terraformMatter').id, coord: space, resource: 'biomass' });
  const center = g.s.planets[world.center];
  assert.equal(world.joined, root.id); assert(center.owner === null && !center.hasColony);
  assert.equal(score(g, seat), before + 3); assert.equal(g.e.worldsHeld(seat), from0 === 'home' ? 2 : 3);
  assert.deepEqual(plain(p.resources), stock, 'it costs nothing more');
  assert.equal(g.s.pendingCombat, null); assert.deepEqual(plain(g.s.fleets[world.center]), { [rival]: { settler: 1, explorer: 0, fleet: 1 } });
  // A rival's Settler there can found nothing, nor capture the world alone.
  rich(g.s.players[rival]); assert(!g.e.colonizePlanet(rival, world.center, {}));
  delete g.s.fleets[world.center];
  // Every hex of it is open to build on, its center too, and Terraform goes on around it.
  assert(world.coords.every(c => ['harvester', 'starbase'].every(kind => g.e.canBuildStructureAt(seat, c, kind)) && !g.e.canBuildStructureAt(rival, c, 'harvester')));
  give(g, seat, 'terraformData'); assert(ringAt(g, world, 1).filter(k => !g.s.planets[k] && near(g, k).every(n => !g.s.planets[n] || g.e.colonyId(g.s.planets[n].cluster) === root.id)).every(coord => can(g, seat, { type: 'terraform', coord })));
  act(g, seat, { type: 'build', card: give(g, seat, 'construct').id, coord: world.center, kind: 'harvester' });
  build(g, seat, space);
  // Capturing the one Colony takes every world and hex at once, unless it grew from a home world.
  g.s.fleets[root.center] = { [rival]: { settler: 1, explorer: 0, fleet: 1 } };
  const [mine, theirs] = [score(g, seat), score(g, rival)], captured = g.e.colonizePlanet(rival, root.center, {});
  assert.equal(captured, from0 === 'settled');
  assert.deepEqual([score(g, seat), score(g, rival)], captured ? [mine - lost, theirs + lost] : [mine, theirs]);
  if (!captured) continue;
  // Buildings stay their owner's until the new holder replaces them, as on any captured world.
  assert.equal(g.s.planets[space].owner, seat);
  assert(world.coords.concat(space).every(c => g.e.canBuildStructureAt(rival, c, 'harvester')) && from.every(c => !g.e.canBuildStructureAt(seat, c, 'harvester')));
  assert(g.e.buildUpgrade(rival, world.center, 'harvester')); assert.equal(g.s.planets[world.center].owner, rival);
}

// No new hex may touch a world someone controls, or a hex of another colony, your own included. Such a
// gap closes the rings beyond it.
for (const owner of [0, 1]) {
  const { g, seat } = start(6), root = home(g, seat); fillRings(g, root, 1, 2);
  const { world, space } = reach(g, root), holder = (seat + owner) % 4, card = give(g, seat, 'terraformMatter');
  assert(can(g, seat, { type: 'terraform', coord: space })); settle(g, holder, world);
  const scores = [0, 1, 2, 3].map(i => score(g, i));
  assert(!can(g, seat, { type: 'terraform', coord: space }) && !g.e.terraform(seat, space, 'data', card.id));
  assert.deepEqual([0, 1, 2, 3].map(i => score(g, i)), scores); assert(!g.s.planets[space]);
}
for (const owner of [0, 1]) {
  const { g, seat } = start(6), root = home(g, seat), world = free(g).find(c => far(c.center, root.center) === 6), holder = (seat + owner) % 4;
  settle(g, holder, world); fillRings(g, root, 1); give(g, seat, 'terraformMatter');
  const second = ringAt(g, root, 2); assert.deepEqual(sites(g, seat).filter(k => second.includes(k)), second);
  fillRings(g, world, 1); const closed = second.filter(k => near(g, k).some(n => ringAt(g, world, 1).includes(n)));
  assert(closed.length && closed.length < second.length); assert.deepEqual(sites(g, seat).filter(k => second.includes(k)), second.filter(k => !closed.includes(k)));
  fill(g, root, second.filter(k => !closed.includes(k))); assert(sites(g, seat).every(k => far(k, root.center) !== 4 || !owner && far(k, world.center) === 3), 'the third ring stays shut');
}

// A moon is terraformed like an empty space, hidden or not. Its relic and your Shipyard stay; a rival's
// Shipyard keeps it a moon. It is no world, so it scores only as part of a ring.
for (const known of [false, true]) {
  const { g, seat, p } = start(7), moon = g.s.clusters.find(c => c.kind === 'moon');
  const root = g.s.clusters.filter(c => c.kind === 'world').sort((a, b) => far(a.center, moon.center) - far(b.center, moon.center))[0], ring = far(root.center, moon.center) - 1;
  settle(g, seat, root); fillRings(g, root, ...Array.from({ length: ring - 1 }, (_, i) => i + 1));
  const card = give(g, seat, 'terraformEnergy');
  if (known) moon.revealedBy = [0, 1, 2, 3];
  else assert(!(moon.center in g.a.privateState(seat).planets), 'the seat does not see the moon');
  const site = g.s.planets[moon.center], worlds = g.e.worldsHeld(seat), score = g.e.calculatePrestige(seat);
  if (known) {
    Object.assign(site, { owner: (seat + 1) % 4, upgrade: 'starbase' });
    assert(!can(g, seat, { type: 'terraform', coord: moon.center }), 'a rival’s Shipyard');
    site.owner = seat;
  }
  act(g, seat, { type: 'terraform', card: card.id, coord: moon.center, resource: 'data' });
  assert(p.inPlay.some(c => c.id === card.id)); assert.equal(g.e.operationsUsed(seat), 1);
  assert.equal(site.type, 'data'); assert.equal(site.special, 'relic'); assert.equal(moon.revealedBy.length, 4);
  assert.equal(g.e.colonyOwner(site.cluster), seat); assert.equal(site.upgrade, known ? 'starbase' : null);
  assert.equal(g.e.worldsHeld(seat), worlds); assert.equal(g.e.calculatePrestige(seat), score);
  assert.equal(g.e.canBuildStructureAt(seat, moon.center, 'harvester'), !known);
  assert(!can(g, seat, { type: 'terraform', coord: moon.center }));
}

// A destroyed Shipyard clears its hex's owner, on a new hex as anywhere else.
for (const added of [true, false]) {
  const { g, seat } = start(8), rival = (seat + 1) % 4, world = home(g, rival);
  const at = added ? beside(g, world.coords)[0] : world.coords.find(c => c !== world.center);
  if (added) fill(g, world, at);
  build(g, rival, at, 'starbase'); g.s.planets[at].improved = true;
  const from = near(g, at).find(k => !g.s.planets[k] || !g.s.planets[k].upgrade); g.s.fleets[from] = { [seat]: { settler: 0, explorer: 0, fleet: 5 } };
  act(g, seat, { type: 'move', card: give(g, seat, 'move').id, source: from, destination: at });
  for (let i = 0; i < 40 && g.s.pendingCombat; i++) { const who = g.a.activeSeat(), legal = g.a.legalActions(who); g.a.applyAction(who, legal.find(a => a.tactic === 'concentratedFire') || legal[0]); }
  assert.equal(g.s.pendingCombat, null); const hex = g.s.planets[at];
  assert(!hex.upgrade && !hex.improved); assert.equal(hex.owner, null); delete g.s.fleets[at];
  assert(g.e.canBuildStructureAt(rival, at, 'starbase') && !g.e.canBuildStructureAt(seat, at, 'starbase'));
}

// Two factions make for the same world in one simultaneous set: the first takes it, and the second can no longer touch it.
{
  const g = table({ parallel: true, seed: 9 }); for (const p of g.s.players) rich(p);
  const seats = [0, 1], homes = seats.map(i => home(g, i)), world = free(g).find(c => homes.every(h => far(h.center, c.center) === 6));
  homes.forEach(h => fillRings(g, h, 1, 2));
  const ends = homes.map(h => ({ space: ringAt(g, h, 3).find(k => !g.s.planets[k] && touching(g, k, world.id) && near(g, k).every(n => !g.s.planets[n] || [h.id, world.id].includes(g.s.planets[n].cluster))) }));
  const cards = seats.map(i => give(g, i, 'terraformData'));
  for (let i = 0; i < 4; i++) act(g, i, { type: 'choose_turn', lane: i < 2 ? 'action' : 'buy' });
  const before = seats.map(i => score(g, i));
  // Each played from the position it saw when the set opened.
  act(g, 1, { type: 'terraform', card: cards[1].id, coord: ends[1].space, resource: 'data' });
  assert(!can(g, 0, { type: 'terraform', card: cards[0].id, coord: ends[0].space }));
  assert.deepEqual(seats.map(i => score(g, i)), [before[0], before[1] + 3]);
  assert.equal(g.e.colonyOwner(world.id), 1); assert(!g.s.planets[ends[0].space]);
  // The world is open to its new holder at once.
  act(g, 1, { type: 'build', card: give(g, 1, 'construct').id, coord: world.center, kind: 'harvester' });
}

// Rivals finish one ring, then the next, then reach a free world.
{
  const { g, seat } = start(11), world = home(g, seat), worlds = g.e.worldsHeld(seat), rings = g.e.fullRings(seat);
  for (let n = 1; n <= 17; n++) {
    const goals = g.e.aiTerraformGoals(seat); assert(goals.length && goals.every((goal, i) => !i || goals[i - 1].hexes <= goal.hexes));
    const { coord } = goals.find(goal => goal.coord);
    assert.equal(far(coord, world.center), n <= 7 ? 2 : n <= 16 ? 3 : 4);
    g.s.players[seat].operations = 0; g.s.players[seat].hand = []; g.s.activePlayer = seat;
    assert(g.e.terraform(seat, coord, 'data', give(g, seat, 'terraformData').id));
    assert.equal(g.e.fullRings(seat) - rings, n < 7 ? 0 : n < 16 ? 1 : 2); assert.equal(g.e.worldsHeld(seat) > worlds, n === 17);
  }
}

// Whole games. Every faction starts with an Upgrade and two Terraforms in its deck, so they are played.
function check(g, hexes) {
  const { s, e } = g, ids = new Set();
  for (const [coord, p] of Object.entries(s.planets)) {
    assert(near(g, coord).length >= 3 && s.clusters[p.cluster]);
    if (p.terraformed) { if (!hexes.has(coord)) hexes.set(coord, p.cluster); assert.equal(p.cluster, hexes.get(coord), `${coord} changed colony`); assert(!p.hasColony && (!p.special || s.clusters[p.cluster].kind === 'moon')); }
    else if (s.clusters[p.cluster].kind === 'world') assert(s.clusters[p.cluster].coords.includes(coord));
    assert(!p.tradeResource || p.improved && p.hasColony, `${coord}: a 2:1 resource with no upgraded Colony`);
    if (p.improved) assert(p.owner !== null && (p.hasColony || p.upgrade), `${coord}: an upgrade with no building`);
    if (p.hasColony) { assert.equal(s.clusters[p.cluster].center, coord); assert.equal(s.clusters[p.cluster].joined, undefined, 'one Colony in each colony'); }
    if (p.owner !== null && !p.hasColony) assert(p.upgrade, `${coord}: owned without a building`);
    // Two held colonies touch only where the map put them side by side.
    if (p.terraformed) for (const k of near(g, coord)) { const n = s.planets[k]; if (n && n.type !== 'moon') assert.equal(e.colonyId(n.cluster), e.colonyId(p.cluster), `${coord} touches another colony at ${k}`); }
  }
  for (const c of s.clusters) if (c.joined !== undefined) {
    const root = s.clusters[c.joined], base = s.planets[root.center];
    assert(root.kind === 'world' && root.joined === undefined && base.hasColony && base.owner !== null);
  }
  for (const c of s.clusters.slice(0, 4)) { const p = s.planets[c.center]; assert(p.hasColony && p.owner === p.originalFounder, 'a home world was captured');
  }
  for (const coord of hexes.keys()) assert(s.planets[coord]?.terraformed, `${coord} vanished`);
  s.players.forEach((p, seat) => {
    const held = Object.values(s.planets).filter(x => x.owner === seat && x.hasColony), worlds = held.length + s.clusters.filter(c => c.kind === 'world' && held.some(x => x.cluster === c.joined)).length;
    assert.equal(e.worldsHeld(seat), worlds);
    assert.equal(e.calculatePrestige(seat), worlds * 3 + held.filter(x => x.improved).length + e.fullRings(seat) * 5 + (p.relicsExcavated || 0) * 2 + (p.combatVictories || 0) * 2 + (p.cardPrestige || 0));
    for (const r of RES) assert(p.resources[r] >= 0 && p.resources[r] <= p.resourceLimits[r], `${seat} ${r}`);
    for (const c of [...p.hand, ...p.deck, ...p.discard, ...p.inPlay]) { assert(!ids.has(c.id), `card ${c.id} twice`); ids.add(c.id); }
  });
  return true;
}
// Rules #matter-creation: two hexes, one after the other, each by every Terraform rule.
for (const parallel of [false, true]) {
  const { g, seat, p } = start(3, { parallel });
  if (parallel) { for (let i = 0; i < 4; i++) g.a.applyAction(i, { type: 'choose_turn', lane: 'action' }); p.hand = []; }
  const s = parallel ? () => g.a.observe(seat) : () => g.s;
  const card = give(g, seat, 'matterCreation'), extra = give(g, seat, 'terraformData'), used = () => g.e.operationsUsed(seat);
  const spaces = type => [...new Set(g.a.legalActions(seat, true).filter(a => a.type === type).map(a => a.coord))].sort();
  const before = spaces('terraform'), first = before[0], stock = plain(p.resources);
  act(g, seat, { type: 'terraform', card: card.id, coord: first, resource: 'data' });
  assert.equal(s().pendingTerraform.playerId, seat);
  assert(p.inPlay.some(c => c.id === card.id) && p.hand.some(c => c.id === extra.id));
  const second = spaces('second_terraform'), rest = g.a.legalActions(seat, true).map(a => a.type);
  assert.deepEqual(second, before.slice(1), 'the rest of the same ring');
  for (const type of ['terraform', 'pass', 'end_turn', 'build']) assert(!rest.includes(type), `${type} waits for the second hex`);
  assert(rest.includes('finish_terraform'));
  const onto = second[0];
  assert.deepEqual(RES.filter(resource => can(g, seat, { type: 'second_terraform', coord: onto, resource })), RES);
  act(g, seat, { type: 'second_terraform', coord: onto, resource: 'matter' });
  assert.deepEqual([first, onto].map(coord => g.s.planets[coord].type), ['data', 'matter']);
  assert(!s().pendingTerraform);
  assert.deepEqual(plain(p.resources), stock, 'both hexes are free');
  if (!parallel) assert.equal(used(), 1, 'one Action for both');
  act(g, seat, { type: 'terraform', card: extra.id });
  const again = give(g, seat, 'matterCreation'), count = () => Object.values(g.s.planets).filter(planet => planet.terraformed).length;
  act(g, seat, { type: 'terraform', card: again.id }); const held = count();
  act(g, seat, { type: 'finish_terraform' }); assert.equal(count(), held); assert(!s().pendingTerraform);
}
// Its first hex can fill a ring and its second start the next.
{
  const { g, seat } = start(3), world = home(g, seat), ring = ringAt(g, world, 1); fill(g, world, ring.slice(1));
  act(g, seat, { type: 'terraform', card: give(g, seat, 'matterCreation').id, coord: ring[0] }); assert.deepEqual(sites(g, seat, 'second_terraform'), ringAt(g, world, 2));
}
// With no space for a second hex the card ends after the first.
{
  const { g, seat } = start(3), card = give(g, seat, 'matterCreation'), sites = g.e.terraformSites(seat), all = Object.keys(g.s.planets);
  for (const coord of [...new Set([...all, ...sites].flatMap(coord => near(g, coord)))]) if (!g.s.planets[coord] && coord !== sites[0]) g.s.planets[coord] = { type: 'matter', cluster: g.s.clusters.findIndex(c => c.kind === 'world' && g.s.planets[c.center].owner === (seat + 1) % 4), owner: (seat + 1) % 4, upgrade: 'harvester', special: null, blocked: true };
  // The one space left must still belong to this colony alone.
  for (const coord of near(g, sites[0])) if (g.s.planets[coord]?.blocked) Object.assign(g.s.planets[coord], { type: 'moon' });
  assert.deepEqual(g.e.terraformSites(seat), [sites[0]]);
  assert(g.e.terraform(seat, sites[0], 'data', card.id)); assert.equal(g.s.pendingTerraform, null); assert.equal(g.e.operationsUsed(seat), 1);
}
// Every bot plays both hexes in one step.
for (const profile of ['maxbot', 'expansion', 'economy', 'military', 'militaryFocused']) {
  const { g, seat, p } = start(5); give(g, seat, 'matterCreation'); p.resources = { matter: 0, energy: 0, biomass: 0, data: 0 };
  let steps = 0; while (g.a.activeSeat() === seat && p.hand.length && ++steps < 6) g.a.browserStep(seat, profile);
  const added = Object.values(g.s.planets).filter(planet => planet.terraformed).length;
  if (['maxbot'].includes(profile)) assert.equal(added, 2, profile); else assert([0, 2].includes(added), `${profile} added ${added}`);
}

function playGame(seed, parallel, random) {
  let g = table({ parallel, seed, victoryTarget: 20 }), dice = seed * 7919 + 1, steps = 0;
  const roll = n => (dice = (Math.imul(dice, 1103515245) + 12345) >>> 0, Math.floor(dice / 2 ** 32 * n));
  for (const p of g.s.players) for (const key of [UPGRADES[roll(3)], TERRAFORMS[roll(3)], TERRAFORMS[roll(3)], 'matterCreation']) p.deck.splice(roll(p.deck.length + 1), 0, { id: `${key}-t${++serial}`, key });
  const profiles = ['maxbot', 'expansion', 'economy', 'military'], hexes = new Map(), used = { improve: 0, terraform: 0, joined: 0, captured: 0 };
  let round = 0;
  while (g.a.scores() === null) {
    assert(++steps < 9000, `seed ${seed} is stuck in round ${g.s.round}`);
    const seat = g.a.activeSeat(); assert(seat !== null, `seed ${seed}: nobody to act`);
    const legal = g.a.legalActions(seat); assert(legal.length, `seed ${seed}: no legal action`);
    const open = [0, 1, 2, 3].flatMap(i => g.s.clusters.filter(c => c.kind === 'world' && g.e.colonyOwner(c.id) === i).flatMap(c => nextRing(g, i, c))), had = new Set(Object.entries(g.s.planets).filter(([, p]) => p.terraformed).map(([k]) => k));
    const joined = () => g.s.clusters.filter(c => c.joined !== undefined).length, taken = () => Object.values(g.s.planets).filter(p => p.conquest).length;
    const was = { joined: joined(), taken: taken(), hexes: Object.values(g.s.planets).filter(p => p.terraformed).length, improved: Object.values(g.s.planets).filter(p => p.improved).length };
    // A random player tries the new cards, builds and attacks; the bots finish what it leaves.
    const map = legal.filter(a => ['improve', 'terraform', 'second_terraform'].includes(a.type)), wild = legal.filter(a => ['build', 'second_build', 'colonize', 'move', 'combat_tactic'].includes(a.type));
    if (random && map.length && roll(3)) g.a.applyAction(seat, map[roll(map.length)]);
    else if (random && wild.length && !roll(4)) g.a.applyAction(seat, wild[roll(wild.length)]);
    else g.a.browserStep(seat, profiles[(seat + seed) % 4]);
    const now = Object.values(g.s.planets), added = now.filter(p => p.terraformed).length - was.hexes;
    used.terraform += added; used.improve += Math.max(0, now.filter(p => p.improved).length - was.improved);
    used.joined += joined() - was.joined; used.captured += Math.max(0, taken() - was.taken);
    for (const [coord, p] of Object.entries(g.s.planets)) if (p.terraformed && !had.has(coord)) assert(open.includes(coord) || added > 1, `${coord} was not in the next ring of a world`);
    check(g, hexes);
    if (g.s.round !== round) { round = g.s.round;
      // A saved table resumes as it was.
      if (round % 4 === 0) { const saved = plain(g.a.snapshotState()); g = table({ parallel, seed: seed + round, resume: saved }); assert.deepEqual(plain(g.a.snapshotState()), saved); }
      for (let i = 0; i < 4; i++) assert(g.a.privateState(i) && g.a.publicState()); }
  }
  return { ...used, rounds: g.s.round, steps };
}
const games = Number(process.argv[2]) || 4, first = Number(process.argv[3]) || 100, sum = {};
for (let i = 0; i < games; i++) {
  const mode = `${i % 2 ? 'turn by turn' : 'simultaneous'}, ${i % 4 < 2 ? 'bots' : 'random'}`, result = playGame(first + i, i % 2 === 0, i % 4 >= 2);
  const row = sum[mode] ??= { games: 0 }; row.games++; for (const [k, v] of Object.entries(result)) row[k] = (row[k] || 0) + v;
}
for (const row of Object.values(sum)) assert(row.improve && row.terraform, 'the new cards were played');
console.log(`Upgrade and Terraform: rules, edge cases and ${games} whole games passed.`);
if (process.argv[2]) console.table(sum);
