// Canonical rulebook #parallel-queue, #parallel-move, #parallel-buy and #parallel-changed.
const assert = require('node:assert/strict');
const createEngine = require('../prototypes/galactic-reach/app.js');
const createAdapter = require('../prototypes/galactic-reach/adapter.js');

function fixture(resume) {
  let engine;
  global.createGalacticAdapter = port => { engine = port; return createAdapter(port); };
  const game = createEngine({headless:true, parallelTurns:true, browserPolicy:true, random:()=>0.31, resume});
  return {game, engine, state:engine.state};
}
const find = (game, seat, type, matches = () => true) => game.legalActions(seat).find(a => a.type === type && matches(a));
function play(game, seat, type, matches) {
  const action = find(game, seat, type, matches);
  assert(action, `Seat ${seat} has no ${type} action`);
  game.applyAction(seat, action);
}
const choose = (game, lanes) => lanes.forEach((lane, seat) => lane && play(game, seat, 'choose_turn', a => a.lane === lane));
const turns = (game, seat) => game.privateState(seat).parallelTurns;
const rich = player => { player.resources = {matter:4,energy:4,biomass:4,data:4}; };

// A relic site with seat 0's Archaeologist on it, seat 1's Destroyer beside it.
function relicFixture(extra = {}) {
  const table = fixture(), {state, engine} = table;
  const relic = Object.keys(state.planets).find(at => state.planets[at].special === 'relic' && state.clusters[state.planets[at].cluster].kind === 'world');
  const around = engine.boardKeys().filter(at => engine.travelDistance(at, relic) === 1);
  const from = around.find(at => !state.planets[at]) || around[0], elsewhere = around.find(at => at !== from);
  state.clusters[state.planets[relic].cluster].scannedBy = [0];
  state.fleets[relic] = {0:{explorer:1, ...extra}};
  state.fleets[from] = {1:{fleet:1}};
  state.players[0].hand = [{key:'probe',id:'probe-fixture'}];
  state.players[1].hand = [{key:'move',id:'move-a',starter:true}];
  state.players.forEach(rich);
  return {...table, relic, from, elsewhere};
}

// #parallel-changed: the reported case. The Archaeologist excavates and is gone, so no battle:
// the mover keeps its card and goes somewhere else.
{
  const {game,state,relic,from,elsewhere} = relicFixture();
  choose(game, ['action','move','buy','buy']);
  play(game, 1, 'move', a => a.source === from && a.destination === relic);
  assert.equal(turns(game,1).held, true);
  assert.deepEqual(turns(game,1).waitingFor, [0]);
  assert.equal(state.fleets[from][1].fleet, 1, 'nothing moves yet');
  assert(!game.privateState(0).pendingCombat);
  play(game, 0, 'excavate', a => a.coord === relic);
  play(game, 0, 'end_turn');
  assert(!state.fleets[relic]?.[1], 'the move did not run');
  assert.equal(state.players[1].hand.length, 1, 'the Move card stays in hand');
  assert.equal(turns(game,1).status, 'move');
  assert.equal(turns(game,1).planning, false);
  assert.equal(turns(game,1).plan.changed.destination, relic);
  assert.equal(game.hints(1).again.destination, relic, 'the same move can still be confirmed');
  play(game, 1, 'move', a => a.source === from && a.destination === elsewhere);
  assert.equal(state.fleets[elsewhere][1].fleet, 1);
}

// Nothing changed: the move runs by itself and the battle starts.
{
  const {game,state,relic,from} = relicFixture();
  choose(game, ['action','move','buy','buy']);
  play(game, 1, 'move', a => a.source === from && a.destination === relic);
  const {game:restored} = fixture(game.snapshotState());
  play(restored, 0, 'end_turn');
  assert.equal(restored.privateState(1).pendingCombat.coord, relic);
  assert.equal(state.fleets[from][1].fleet, 1);
}

// Any other change on the target asks too: here a Destroyer joins the defender.
{
  const {game,state,relic,from} = relicFixture();
  choose(game, ['action','move','buy','buy']);
  play(game, 1, 'move', a => a.source === from && a.destination === relic);
  state.fleets[relic][0].fleet = 1;
  play(game, 0, 'end_turn');
  assert(!game.privateState(1).pendingCombat);
  assert.equal(turns(game,1).plan.changed.destination, relic);
  game.applyAction(1, game.hints(1).again);
  assert.equal(game.privateState(1).pendingCombat.coord, relic, 'confirming fights');
}

// A change elsewhere on the board asks nothing.
{
  const {game,state,relic,from} = relicFixture();
  choose(game, ['action','move','buy','buy']);
  play(game, 1, 'move', a => a.source === from && a.destination === relic);
  const far = Object.keys(state.planets).find(at => state.planets[at].owner === null && at !== relic && !state.fleets[at]);
  state.planets[far].upgrade = 'harvester'; state.planets[far].owner = 0;
  play(game, 0, 'end_turn');
  assert.equal(game.privateState(1).pendingCombat.coord, relic);
}

// A lined-up move may be taken back, and before the reveal it stays secret.
{
  const {game,state,relic,from,elsewhere} = relicFixture();
  choose(game, [null,'move']);
  const before = JSON.stringify([game.publicState(), game.privateState(2)]);
  assert(game.legalActions(1).every(a => a.plan), 'only plans before the reveal');
  play(game, 1, 'move', a => a.source === from && a.destination === relic);
  assert.equal(JSON.stringify([game.publicState(), game.privateState(2)]), before, 'nobody else can tell');
  assert.deepEqual(game.legalActions(1).map(a => a.type), ['unplan']);
  play(game, 1, 'unplan');
  assert.equal(turns(game,1).planning, true);
  play(game, 1, 'move', a => a.source === from && a.destination === elsewhere);
  choose(game, ['buy',null,'buy','buy']);
  assert.equal(state.fleets[elsewhere][1].fleet, 1, 'with no Action turn it runs at the reveal');
  assert.equal(turns(game,1).held, false);
}

// Two movers: turn order holds, and the second is asked again when the first changed its target.
{
  const {game,engine,state} = fixture();
  const middle = engine.boardKeys().find(at => {
    const ring = engine.boardKeys().filter(key => engine.travelDistance(key, at) === 1);
    return ring.length === 6 && [at, ...ring].every(key => !state.planets[key] && !state.fleets[key]);
  });
  const [a, b] = engine.boardKeys().filter(key => engine.travelDistance(key, middle) === 1);
  state.fleets[a] = {1:{fleet:1}}; state.fleets[b] = {2:{fleet:1}};
  for (const seat of [1,2]) state.players[seat].hand = [{key:'move',id:`move-${seat}`,starter:true}];
  choose(game, ['action','move','move','buy']);
  play(game, 2, 'move', x => x.source === b && x.destination === middle);
  play(game, 0, 'end_turn');
  assert.equal(state.fleets[b][2].fleet, 1, 'seat 1 moves first');
  assert.deepEqual(turns(game,2).waitingFor, [1]);
  assert.deepEqual(game.undoMark().clockSeats, [1,3], 'a lined-up choice stops the clock');
  play(game, 1, 'move', x => x.source === a && x.destination === middle);
  assert.equal(turns(game,2).plan.changed.destination, middle);
  play(game, 2, 'end_turn');
}

const offer = (key, id = key) => ({key, id});
function buyers() {
  const table = fixture(), {game,state} = table;
  state.market = [offer('worldEngine'), offer('procurementHub'), offer('tradeSyndicate')];
  for (const tier of Object.keys(state.marketDecks)) state.marketDecks[tier] = [];
  state.players.forEach(player => { player.hand = []; });
  choose(game, ['action','buy','buy','buy']);
  return table;
}

// #parallel-buy: lined-up cards go through in turn order, and an ended Buy finishes by itself.
{
  const {game,state} = buyers();
  state.players[1].resources = {matter:0,energy:0,biomass:0,data:0};
  state.players[2].resources = {matter:0,energy:4,biomass:1,data:5};
  play(game, 2, 'buy', a => a.key === 'procurementHub');
  assert.equal(state.market.length, 3, 'the card stays on display');
  assert.deepEqual(state.players[2].resources, {matter:0,energy:4,biomass:1,data:5}, 'nothing is paid yet');
  assert(!JSON.stringify([game.publicState(), game.privateState(1), game.privateState(3)]).includes('"buys"'));
  assert(!find(game, 2, 'buy', a => a.key === 'procurementHub'), 'a card is lined up once');
  play(game, 2, 'buy', a => a.key === 'tradeSyndicate');
  assert(!find(game, 2, 'upgrade') && !find(game, 2, 'buy', a => a.source === 'starter'), 'set-aside resources cannot be spent twice');
  play(game, 2, 'finish_buy');
  assert.equal(turns(game,2).held, true);
  const {game:restored,state:after} = fixture(game.snapshotState());
  play(restored, 1, 'finish_buy');
  assert.deepEqual(after.players[2].discard.map(card => card.key).filter(key => /Hub|Syndicate/.test(key)), ['procurementHub','tradeSyndicate']);
  assert.deepEqual(after.players[2].resources, {matter:0,energy:0,biomass:0,data:0});
  assert.equal(turns(restored,3).planning, false, 'seat 2 has finished, so seat 3 shops');
}

// A card someone ahead bought is skipped at no cost; the others go through and the turn stays open.
{
  const {game,state} = buyers();
  state.players[1].resources = {matter:0,energy:0,biomass:1,data:4};
  state.players[2].resources = {matter:0,energy:4,biomass:1,data:5};
  play(game, 2, 'buy', a => a.key === 'procurementHub');
  play(game, 2, 'buy', a => a.key === 'tradeSyndicate');
  play(game, 2, 'finish_buy');
  play(game, 1, 'buy', a => a.key === 'procurementHub');
  play(game, 1, 'finish_buy');
  assert.deepEqual(turns(game,2).plan.missed, ['procurementHub']);
  assert(state.players[2].discard.some(card => card.key === 'tradeSyndicate'));
  assert.deepEqual(state.players[2].resources, {matter:0,energy:0,biomass:1,data:4});
  assert.equal(turns(game,2).status, 'buy');
  assert.equal(turns(game,2).planning, false);
  play(game, 2, 'finish_buy');
  assert.equal(turns(game,3).planning, false);
}

// What touches only your own things happens at once, and a card can leave the line.
{
  const {game,state} = buyers();
  state.players[2].resources = {matter:4,energy:4,biomass:0,data:1};
  play(game, 2, 'buy', a => a.source === 'starter' && a.key === 'move');
  assert.equal(state.players[2].resources.energy, 2);
  play(game, 2, 'buy', a => a.source === 'starter' && a.key === 'construct');
  state.players[2].resources = {matter:0,energy:4,biomass:0,data:1};
  play(game, 2, 'buy', a => a.key === 'tradeSyndicate');
  play(game, 2, 'unplan', a => a.item === 0);
  assert.deepEqual(turns(game,2).plan.buys, []);
  // With nothing lined up, ending a waiting Buy finishes it at once.
  play(game, 2, 'finish_buy');
  assert.equal(turns(game,2).planning, false);
  assert.equal(turns(game,2).status, null);
  assert.equal(turns(game,1).status, 'buy');
}

// Resources set aside still take up room, so a conversion never loses any.
{
  const {game,state} = buyers(), player = state.players[2], limit = game.publicState().players[2].limits.energy;
  player.hand = [{key:'move',id:'full',starter:true}];
  player.resources = {matter:0,energy:limit,biomass:0,data:1};
  if (limit >= 4) {
    play(game, 2, 'buy', a => a.key === 'tradeSyndicate');
    assert(!find(game, 2, 'resource', a => a.card === 'full'));
  }
}

// Keepers' Archive lines up a purchase with its discount.
{
  const {game,state} = buyers(), player = state.players[2];
  player.hand = [{key:'keepersArchive',id:'keepers'}];
  player.resources = {matter:2,energy:1,biomass:1,data:0};
  play(game, 2, 'relic', a => a.key === 'worldEngine' && a.discount.matter === 3);
  assert.equal(player.hand.length, 1, 'the relic is still in hand');
  assert(!find(game, 2, 'relic'), 'it is used once');
  play(game, 1, 'finish_buy');
  assert(player.discard.some(card => card.key === 'worldEngine'));
  assert.deepEqual(player.resources, {matter:0,energy:0,biomass:0,data:0});
}

// Before the reveal a buyer lines up cards; the first buyer's go through at the reveal.
{
  const {game,state} = fixture();
  state.market = [offer('tradeSyndicate')];
  state.players.forEach(player => { player.hand = []; });
  state.players[1].resources = {matter:0,energy:4,biomass:0,data:1};
  choose(game, [null,'buy']);
  assert(!find(game, 1, 'upgrade') && !find(game, 1, 'buy', a => a.source === 'starter'), 'nothing visible before the reveal');
  play(game, 1, 'buy', a => a.key === 'tradeSyndicate');
  play(game, 1, 'finish_buy');
  assert(!state.players[1].passed);
  choose(game, ['action',null,'buy','buy']);
  assert(state.players[1].discard.some(card => card.key === 'tradeSyndicate'));
  assert.equal(turns(game,2).planning, false);
}

// Gravity Scepter waits like any Move, and asks again when the ships it pulls changed.
{
  const {game,state,engine} = fixture();
  const source = engine.boardKeys().find(at => !state.planets[at] && !state.fleets[at] && engine.boardKeys().filter(key => engine.travelDistance(key, at) === 1).length === 6);
  state.fleets[source] = {0:{fleet:2}};
  state.players[1].hand = [{key:'gravityScepter',id:'scepter'}];
  choose(game, ['action','move','buy','buy']);
  play(game, 1, 'relic', a => a.ability === 'gravity' && a.source === source && a.units.fleet === 2);
  assert.equal(state.fleets[source][0].fleet, 2);
  state.fleets[source][0].fleet = 1;
  play(game, 0, 'end_turn');
  assert.equal(state.fleets[source][0].fleet, 1);
  assert.equal(turns(game,1).plan.changed.ability, 'gravity');
  assert.equal(game.hints(1).again, undefined, 'two ships are no longer there to pull');
  assert.equal(state.players[1].hand.length, 1);
}

// Games already under way: a table saved before queued turns goes on, waits included.
{
  const {game,relic,from} = relicFixture();
  choose(game, ['action','move','buy','buy']);
  const saved = game.snapshotState(), old = saved.state.parallelTurns, move = find(game, 1, 'move', a => a.source === from && a.destination === relic);
  delete old.plans;
  const {plan, ...action} = move;
  old.waits[1] = {owner:0, action, at:0};
  delete old.contexts[3].started;
  const {game:restored} = fixture(saved);
  assert.deepEqual(restored.legalActions(1).filter(a => a.type === 'move'), []);
  play(restored, 0, 'end_turn');
  assert.equal(restored.privateState(1).pendingCombat.coord, relic);
}

// Rivals never line anything up: they choose when their turn comes, from the table as it then is.
// Looking ahead never sees what someone else lined up.
{
  const {game,state,relic,from} = relicFixture();
  state.players[3].controller = 'ai';
  choose(game, ['action','move','buy','move']);
  play(game, 1, 'move', a => a.source === from && a.destination === relic);
  assert.notEqual(game.activeSeat(), 3, 'a rival mover waits for the Action turns');
  const seen = game.lookTable(game.snapshotState(), 3, () => .5);
  assert.deepEqual(seen.state.parallelTurns.plans, {});
}

// Whole games of rivals still finish.
{
  const {game} = fixture();
  let steps = 0;
  while (game.publicState().winner === null && game.publicState().round < 12 && steps++ < 6000) {
    const seat = game.activeSeat();
    assert.notEqual(seat, null, 'somebody can always act');
    game.browserStep(seat, ['maxbot','warlord','terraformer','expansionist'][seat]);
  }
  assert(steps < 6000);
}

console.log('Queued turns: moves after Action turns, lined-up purchases, changed choices, privacy, reload, older saves and rivals passed.');
