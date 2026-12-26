// Rules #upgrade-cards and #terraform-cards: the two map cards, their edge cases, and whole games
// in which every faction holds them. `node scripts/test-upgrade-terraform.cjs [games] [first seed]` plays more.
const assert = require('node:assert/strict');
const createEngine = require('../prototypes/galactic-reach/app.js');
const createAdapter = require('../prototypes/galactic-reach/adapter.js');
const plain = value => JSON.parse(JSON.stringify(value));
const RES = ['matter', 'energy', 'biomass', 'data'];
const UPGRADES = ['upgradeData', 'upgradeEnergy', 'upgradeMatter'], TERRAFORMS = ['terraformEnergy', 'terraformMatter', 'terraformData'];

function table({ parallel = false, seed = 1729, resume, victoryTarget } = {}) {
  let e;
  global.createGalacticAdapter = port => { e = port; return createAdapter(port); };
  const a = createEngine({ headless: true, parallelTurns: parallel, browserPolicy: true, resume, victoryTarget,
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
// A hex of `seat`'s own, made beside `coord`, as a bridge that already reached this far.
function ownBridge(g, seat, coord, type = 'matter') {
  const [q, r] = coord.split(',').map(Number);
  g.s.planets[coord] = { q, r, cluster: home(g, seat).id, name: 'Test Bridge', type, special: null, owner: seat, originalFounder: null, hasColony: false, upgrade: null, upgradeLevel: 0, relicClaimed: false, conquest: false, terraformed: true };
}
// An empty space touching exactly the wanted worlds and nothing else, with a second empty space beside it.
function approach(g, world) {
  for (const hex of world.coords) for (const space of near(g, hex)) {
    if (g.s.planets[space]) continue;
    const touches = new Set(near(g, space).map(k => g.s.planets[k]).filter(Boolean).map(p => p.cluster));
    if (touches.size !== 1) continue;
    const from = near(g, space).find(k => !g.s.planets[k] && near(g, k).every(n => !g.s.planets[n]));
    if (from) return { space, from };
  }
  return null;
}
const reachable = g => { for (const world of free(g)) { const at = approach(g, world); if (at) return { world, ...at }; } throw Error('no approach'); };
function start(seed) { const g = table({ seed }); for (const p of g.s.players) rich(p); const seat = g.a.activeSeat(); g.s.players[seat].hand = []; return { g, seat, p: g.s.players[seat] }; }

// Prices, rows and copies.
{
  const { g } = start(1);
  const price = key => RES.map(r => g.e.MARKET_CARDS[key].cost[r] || 0);
  assert.deepEqual(UPGRADES.map(price), [[1, 1, 0, 2], [0, 2, 1, 1], [2, 0, 1, 1]]);
  assert.deepEqual(TERRAFORMS.map(price), [[1, 2, 2, 0], [2, 0, 1, 2], [0, 2, 1, 2]]);
  const supply = [...g.s.market, ...Object.values(g.s.marketDecks).flat()];
  for (const key of [...UPGRADES, ...TERRAFORMS]) { assert.equal(g.e.marketTier(key), 'medium'); assert.equal(supply.filter(c => c.key === key).length, 2); assert.equal(g.e.MARKET_CARDS[key].name, UPGRADES.includes(key) ? 'Upgrade' : 'Terraform'); }
  assert.equal(supply.filter(c => g.e.marketTier(c.key) === 'medium').length, 32);
}

// Upgrade: Colony, Harvester, Shipyard; once each; it is one action and the card stays in play.
{
  const { g, seat, p } = start(2), world = home(g, seat), [center, ...outer] = world.coords[0] === world.center ? world.coords : [world.center, ...world.coords.filter(c => c !== world.center)];
  const [farm, yard] = outer;
  Object.assign(g.s.planets[farm], { owner: seat, upgrade: 'harvester', upgradeLevel: 1 });
  Object.assign(g.s.planets[yard], { owner: seat, upgrade: 'starbase', upgradeLevel: 1 });
  const cards = UPGRADES.map(key => give(g, seat, key)), extra = give(g, seat, 'upgradeData');
  const before = score(g, seat), income = g.e.aiIncome(seat);
  assert.equal(g.a.legalActions(seat, true).filter(a => a.type === 'improve' && a.card === cards[0].id).length, 3, 'only your three buildings');
  act(g, seat, { type: 'improve', card: cards[0].id, coord: center });
  assert.equal(score(g, seat), before + 1);
  assert(p.inPlay.some(c => c.id === cards[0].id));
  assert.equal(g.e.operationsUsed(seat), 1);
  act(g, seat, { type: 'improve', card: cards[1].id, coord: farm });
  const later = g.e.aiIncome(seat), total = i => RES.reduce((n, r) => n + i[r], 0);
  assert.equal(total(later), total(income) + 2, 'a Colony and a Harvester make 1 more each');
  const full = Object.fromEntries(Object.keys(g.e.SHIP_STATS).map(k => [k, g.e.constructionCost(seat, yard, k)]));
  act(g, seat, { type: 'improve', card: cards[2].id, coord: yard });
  assert.equal(total(g.e.aiIncome(seat)), total(later), 'a Shipyard makes no more');
  assert.deepEqual(full, { settler: { matter: 1, biomass: 2 }, explorer: { energy: 1, data: 2 }, fleet: { matter: 2, energy: 2 } });
  assert.deepEqual(plain(Object.fromEntries(Object.keys(full).map(k => [k, g.e.constructionCost(seat, yard, k)]))), { settler: { matter: 1, biomass: 1 }, explorer: { energy: 1, data: 1 }, fleet: { matter: 1, energy: 2 } });
  assert.deepEqual(plain(g.e.constructionCost(seat, yard, 'fleet', 'free')), {});
  assert(!can(g, seat, { type: 'improve', card: extra.id }), 'one upgrade per building');
  // The price is really charged.
  const build = give(g, seat, 'construct'), stock = plain(p.resources);
  act(g, seat, { type: 'build', card: build.id, coord: yard, kind: 'fleet' });
  assert.deepEqual(plain(p.resources), { ...stock, matter: stock.matter - 1, energy: stock.energy - 2 });
  // A captured Colony keeps its upgrade, for its new owner.
  const rival = (seat + 1) % 4;
  g.s.fleets[center] = { [rival]: { settler: 1, explorer: 0, fleet: 1 } };
  const [mine, theirs] = [score(g, seat), score(g, rival)];
  assert(g.e.colonizePlanet(rival, center, {}));
  assert.equal(score(g, seat), mine - 4); assert.equal(score(g, rival), theirs + 4);
  // Replacing the captured world's Harvester starts again without the upgrade.
  rich(g.s.players[rival]);
  assert(g.e.buildUpgrade(rival, farm, 'harvester'));
  assert(!g.s.planets[farm].improved && g.s.planets[farm].owner === rival);
}

// Terraform: where, what a new hex is, and that it makes nothing until its Harvester.
{
  const { g, seat, p } = start(3), world = home(g, seat);
  const card = give(g, seat, 'terraformData'), sites = new Set(g.a.legalActions(seat, true).filter(a => a.type === 'terraform').map(a => a.coord));
  const expected = new Set(Object.entries(g.s.planets).filter(([, q]) => q.owner === seat).flatMap(([c]) => near(g, c)).filter(c => !g.s.planets[c]));
  // The home Colony sits inside its world, so a new hex needs a sector on the edge first.
  assert.deepEqual([...sites].sort(), [...expected].sort());
  const edge = world.coords.find(c => near(g, c).some(k => !g.s.planets[k]));
  g.s.planets[edge].owner = seat;
  const space = near(g, edge).find(k => !g.s.planets[k]);
  // Anyone's ships on the space change nothing.
  g.s.fleets[space] = { [(seat + 1) % 4]: { settler: 0, explorer: 0, fleet: 2 } };
  const income = plain(g.e.aiIncome(seat));
  assert.equal(g.a.legalActions(seat, true).filter(a => a.type === 'terraform' && a.coord === space).length, 4);
  g.s.players[seat].hand.push({ id: 'second', key: 'terraformMatter' });
  act(g, seat, { type: 'terraform', card: card.id, coord: space, resource: 'energy' });
  const hex = g.s.planets[space];
  assert(hex.terraformed && hex.owner === seat && hex.type === 'energy' && !hex.hasColony && !hex.upgrade);
  assert(p.inPlay.some(c => c.id === card.id), 'the card is reusable');
  assert.deepEqual(plain(g.s.fleets[space]), { [(seat + 1) % 4]: { settler: 0, explorer: 0, fleet: 2 } });
  assert.deepEqual(plain(g.e.aiIncome(seat)), income, 'nothing before a Harvester');
  assert.equal(g.e.aiIncome((seat + 1) % 4).energy, table({ seed: 3 }).e.aiIncome((seat + 1) % 4).energy, 'nor for ships on it');
  delete g.s.fleets[space];
  assert(!can(g, seat, { type: 'terraform', coord: space }), 'an occupied space cannot be filled again');
  assert(near(g, space).filter(k => !g.s.planets[k]).every(k => can(g, seat, { type: 'terraform', card: 'second', coord: k })), 'a bridge goes on from its own hexes');
  act(g, seat, { type: 'build', card: give(g, seat, 'construct').id, coord: space, kind: 'harvester' });
  assert.equal(g.e.aiIncome(seat).energy, income.energy + 2);
  // Losing the world never loses the bridge, and no rival can replace its Harvester or claim it.
  const rival = (seat + 1) % 4;
  g.s.planets[world.center].owner = rival; rich(g.s.players[rival]);
  for (const kind of ['harvester', 'starbase']) assert(!g.e.buildUpgrade(rival, space, kind, 0, true));
  assert(g.e.canBuildStructureAt === undefined || !g.e.canBuildStructureAt(rival, space));
}

// Production at a round's start: upgraded Colony 2, upgraded Harvester 3, a new hex 0, then 2 with its Harvester.
{
  const { g, seat } = start(3), world = home(g, seat), farm = world.coords.find(c => c !== world.center && near(g, c).every(k => g.s.planets[k])) || world.coords.find(c => c !== world.center);
  const edge = world.coords.flatMap(c => near(g, c)).filter((k, i, all) => !g.s.planets[k] && all.indexOf(k) === i);
  g.s.planets[world.center].improved = true;
  Object.assign(g.s.planets[farm], { owner: seat, upgrade: 'harvester', upgradeLevel: 1, improved: true });
  ownBridge(g, seat, edge[0], 'matter'); ownBridge(g, seat, edge[1], 'energy');
  Object.assign(g.s.planets[edge[1]], { upgrade: 'harvester', upgradeLevel: 1 });
  const want = Object.fromEntries(RES.map(r => [r, 0])); want.energy += 2; want[g.s.planets[world.center].type] += 2; want[g.s.planets[farm].type] += 3;
  for (const [coord, p] of Object.entries(g.s.planets)) if (p.owner === seat && ![world.center, farm, edge[0], edge[1]].includes(coord)) want[p.type] += p.upgrade === 'harvester' ? 2 : 1;
  for (const coord of Object.keys(g.s.fleets)) delete g.s.fleets[coord][seat];
  for (let i = 0; i < 20 && g.s.round === 1; i++) { const who = g.a.activeSeat(); for (const r of RES) g.s.players[seat].resources[r] = 0; act(g, who, { type: g.s.phase === 'buy' ? 'finish_buy' : 'pass' }); }
  assert.equal(g.s.round, 2); assert.deepEqual(plain(g.s.players[seat].resources), want);
}

// Every space offered is on the board, at its edge and beside a portal too.
{
  const { g, seat } = start(4), n = g.e.BOARD_RADIUS;
  for (const corner of [`${n},0`, ...Object.keys(g.s.portalLinks)]) {
    if (g.s.planets[corner]) continue;
    const from = near(g, corner).find(k => !g.s.planets[k]);
    ownBridge(g, seat, from);
    const card = give(g, seat, 'terraformData');
    const offered = g.a.legalActions(seat, true).filter(a => a.type === 'terraform');
    assert(offered.every(a => Math.max(...a.coord.split(',').map(Number).flatMap((x, i, [q, r]) => [Math.abs(x), Math.abs(q + r)])) <= n));
    act(g, seat, { type: 'terraform', card: card.id, coord: corner, resource: 'data' });
    // A portal space may be filled; the portal still works, and a bridge does not cross it.
    const exit = g.s.portalLinks[corner];
    if (exit) { assert.equal(g.e.portalExit(corner), exit); give(g, seat, 'terraformData');
      const beyond = near(g, exit).filter(k => !near(g, k).some(x => g.s.planets[x]?.owner === seat));
      assert(beyond.every(k => !can(g, seat, { type: 'terraform', coord: k }))); g.s.fleets[corner] = { [seat]: { settler: 0, explorer: 0, fleet: 1 } };
      assert(g.e.reachableFrom(corner, seat, 2).includes(exit)); }
  }
}

// Reaching an unclaimed world founds a Colony there, whoever's ships are around it.
{
  const { g, seat, p } = start(5), { world, space, from } = reachable(g), rival = (seat + 1) % 4;
  ownBridge(g, seat, from);
  g.s.fleets[world.center] = { [rival]: { settler: 1, explorer: 0, fleet: 1 } };
  const [before, stock] = [score(g, seat), plain(p.resources)];
  act(g, seat, { type: 'terraform', card: give(g, seat, 'terraformMatter').id, coord: space, resource: 'biomass' });
  const center = g.s.planets[world.center];
  assert(center.owner === seat && center.hasColony && center.originalFounder === seat && center.conquest === false);
  assert.equal(score(g, seat), before + 3);
  assert.deepEqual(plain(p.resources), stock, 'it costs nothing more');
  assert.equal(g.s.pendingCombat, null); assert.deepEqual(plain(g.s.fleets[world.center]), { [rival]: { settler: 1, explorer: 0, fleet: 1 } });
  assert(world.coords.some(c => c !== world.center && g.e.constructAt(seat, c, 'harvester', null, true)), 'the world is open to build on');
  // The rival may capture it afterwards by the ordinary rules, and the bridge stays.
  rich(g.s.players[rival]); assert(g.e.colonizePlanet(rival, world.center, {}));
  assert.equal(score(g, seat), before); assert.equal(g.s.planets[space].owner, seat);
}

// Reaching a world someone controls does nothing.
for (const owner of [0, 1]) {
  const { g, seat } = start(6), { world, space, from } = reachable(g), holder = (seat + owner) % 4;
  ownBridge(g, seat, from);
  Object.assign(g.s.planets[world.center], { owner: holder, hasColony: true, originalFounder: holder });
  const scores = [0, 1, 2, 3].map(i => score(g, i));
  act(g, seat, { type: 'terraform', card: give(g, seat, 'terraformMatter').id, coord: space, resource: 'biomass' });
  assert.deepEqual([0, 1, 2, 3].map(i => score(g, i)), scores); assert.equal(g.s.planets[world.center].owner, holder);
}

// A moon nobody has surveyed looks like space: trying it surveys the moon and keeps the card and action.
{
  const { g, seat, p } = start(7), moon = g.s.clusters.find(c => c.kind === 'moon');
  ownBridge(g, seat, near(g, moon.center).find(k => !g.s.planets[k]));
  const card = give(g, seat, 'terraformEnergy');
  assert(!(moon.center in g.a.privateState(seat).planets), 'the seat does not see the moon');
  act(g, seat, { type: 'terraform', card: card.id, coord: moon.center, resource: 'data' });
  assert(p.hand.some(c => c.id === card.id)); assert.equal(g.e.operationsUsed(seat), 0);
  assert.equal(g.s.planets[moon.center].type, 'moon'); assert(moon.revealedBy.length === 4);
  assert(!can(g, seat, { type: 'terraform', coord: moon.center }));
}

// A destroyed Shipyard on a new hex leaves the hex its owner's, without the upgrade; elsewhere the hex is lost.
for (const bridge of [true, false]) {
  const { g, seat } = start(8), rival = (seat + 1) % 4, world = home(g, rival);
  const at = bridge ? near(g, world.coords.find(c => near(g, c).some(k => !g.s.planets[k]))).find(k => !g.s.planets[k]) : world.coords.find(c => c !== world.center);
  if (bridge) ownBridge(g, rival, at);
  Object.assign(g.s.planets[at], { owner: rival, upgrade: 'starbase', upgradeLevel: 1, improved: true });
  const from = near(g, at).find(k => !g.s.planets[k] || !g.s.planets[k].upgrade); g.s.fleets[from] = { [seat]: { settler: 0, explorer: 0, fleet: 5 } };
  act(g, seat, { type: 'move', card: give(g, seat, 'move').id, source: from, destination: at });
  for (let i = 0; i < 40 && g.s.pendingCombat; i++) { const who = g.a.activeSeat(), legal = g.a.legalActions(who); g.a.applyAction(who, legal.find(a => a.tactic === 'concentratedFire') || legal[0]); }
  assert.equal(g.s.pendingCombat, null); const hex = g.s.planets[at];
  assert(!hex.upgrade && !hex.improved); assert.equal(hex.owner, bridge ? rival : null);
}

// Two factions reach the same world in one simultaneous set: the first takes it, the second gets a hex.
{
  const g = table({ parallel: true, seed: 9 }); for (const p of g.s.players) rich(p);
  let world, ends;
  for (world of free(g)) {
    ends = world.coords.flatMap(h => near(g, h)).filter((k, i, all) => !g.s.planets[k] && all.indexOf(k) === i)
      .map(space => ({ space, from: near(g, space).find(k => !g.s.planets[k] && near(g, k).every(n => !g.s.planets[n])) })).filter(x => x.from
        && near(g, x.space).every(k => !g.s.planets[k] || g.s.planets[k].cluster === world.id));
    ends = ends.filter((x, i) => i === 0 || x.from !== ends[0].from && x.space !== ends[0].space && x.space !== ends[0].from && x.from !== ends[0].space);
    if (ends.length > 1) break;
  }
  assert(ends.length > 1);
  const seats = [0, 1], cards = seats.map(i => { ownBridge(g, i, ends[i].from); return give(g, i, 'terraformData'); });
  for (let i = 0; i < 4; i++) act(g, i, { type: 'choose_turn', lane: i < 2 ? 'action' : 'buy' });
  const before = seats.map(i => score(g, i));
  // Each played from the position it saw when the set opened.
  act(g, 1, { type: 'terraform', card: cards[1].id, coord: ends[1].space, resource: 'data' });
  act(g, 0, { type: 'terraform', card: cards[0].id, coord: ends[0].space, resource: 'data' });
  assert.deepEqual(seats.map(i => score(g, i)), [before[0], before[1] + 3]);
  assert.equal(g.s.planets[world.center].owner, 1); assert.equal(g.s.planets[ends[0].space].owner, 0);
}

// Whole games. Every faction starts with an Upgrade and two Terraforms in its deck, so they are played.
function check(g, hexes) {
  const { s, e } = g, ids = new Set();
  for (const [coord, p] of Object.entries(s.planets)) {
    assert(near(g, coord).length >= 3 && s.clusters[p.cluster]);
    if (p.terraformed) { if (!hexes.has(coord)) hexes.set(coord, p.owner); assert.equal(p.owner, hexes.get(coord), `${coord} changed hands`); assert(!p.hasColony && !p.special); }
    else if (s.clusters[p.cluster].kind === 'world') assert(s.clusters[p.cluster].coords.includes(coord));
    if (p.improved) assert(p.owner !== null && (p.hasColony || p.upgrade), `${coord}: an upgrade with no building`);
    if (p.hasColony) assert.equal(s.clusters[p.cluster].center, coord);
  }
  for (const coord of hexes.keys()) assert(s.planets[coord]?.terraformed, `${coord} vanished`);
  s.players.forEach((p, seat) => {
    const held = Object.values(s.planets).filter(x => x.owner === seat && x.hasColony);
    assert.equal(e.calculatePrestige(seat), held.length * 3 + held.filter(x => x.improved).length + (p.relicsExcavated || 0) * 2 + (p.combatVictories || 0) + (p.cardPrestige || 0));
    for (const r of RES) assert(p.resources[r] >= 0 && p.resources[r] <= p.resourceLimits[r], `${seat} ${r}`);
    for (const c of [...p.hand, ...p.deck, ...p.discard, ...p.inPlay]) { assert(!ids.has(c.id), `card ${c.id} twice`); ids.add(c.id); }
  });
  return true;
}
function playGame(seed, parallel, random) {
  let g = table({ parallel, seed, victoryTarget: 20 }), dice = seed * 7919 + 1, steps = 0;
  const roll = n => (dice = (Math.imul(dice, 1103515245) + 12345) >>> 0, Math.floor(dice / 2 ** 32 * n));
  for (const p of g.s.players) for (const key of [UPGRADES[roll(3)], TERRAFORMS[roll(3)], TERRAFORMS[roll(3)]]) p.deck.splice(roll(p.deck.length + 1), 0, { id: `${key}-t${++serial}`, key });
  const profiles = ['maxbot', 'expansion', 'economy', 'military'], hexes = new Map(), used = { improve: 0, terraform: 0, reached: 0 };
  let round = 0;
  while (g.a.scores() === null) {
    assert(++steps < 9000, `seed ${seed} is stuck in round ${g.s.round}`);
    const seat = g.a.activeSeat(); assert(seat !== null, `seed ${seed}: nobody to act`);
    const legal = g.a.legalActions(seat); assert(legal.length, `seed ${seed}: no legal action`);
    const was = { colonies: Object.values(g.s.planets).filter(p => p.hasColony).length, hexes: Object.values(g.s.planets).filter(p => p.terraformed).length, improved: Object.values(g.s.planets).filter(p => p.improved).length };
    // A random player tries the new cards, builds and attacks; the bots finish what it leaves.
    const map = legal.filter(a => ['improve', 'terraform'].includes(a.type)), wild = legal.filter(a => ['build', 'second_build', 'colonize', 'move', 'combat_tactic'].includes(a.type));
    if (random && map.length && roll(3)) g.a.applyAction(seat, map[roll(map.length)]);
    else if (random && wild.length && !roll(4)) g.a.applyAction(seat, wild[roll(wild.length)]);
    else g.a.browserStep(seat, profiles[(seat + seed) % 4]);
    const now = Object.values(g.s.planets), added = now.filter(p => p.terraformed).length - was.hexes;
    used.terraform += added; used.improve += Math.max(0, now.filter(p => p.improved).length - was.improved);
    if (added) used.reached += now.filter(p => p.hasColony).length - was.colonies;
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
