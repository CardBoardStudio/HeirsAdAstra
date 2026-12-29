// Exercise the browser's private rule functions without exporting a production debug API.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../prototypes/galactic-reach/app.js'),'utf8')
  .replace('    // Fully validated fallback', '    globalThis.__mapFallbacks=(globalThis.__mapFallbacks||0)+1;\n    // Fully validated fallback')
  .replace('return {worlds,moons};','globalThis.__mapRetries.push(attempt); return {worlds,moons};')
  .replace('attempt<64','attempt<(globalThis.__forceMapFallback?0:64)');
const boot = source.indexOf('\n  if (headless) {\n    state = newState();');
assert(boot > 0, 'Locate the browser bootstrap before instrumenting the rules');
const storage = new Map();
let seed = 1;
const math = Object.create(Math);
math.random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0) / 2**32);
const elements = new Map();
const element = selector => {
  if (!elements.has(selector)) elements.set(selector, {
    open:false,value:0,elements:{},
    querySelectorAll:()=>[], showModal(){this.open=true;}, close(){this.open=false;},
  });
  return elements.get(selector);
};
const context = vm.createContext({
  module:{exports:{}}, Math:math, document:{querySelector:element,querySelectorAll:()=>[]},
  localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  setTimeout:()=>0,clearTimeout:()=>{},console,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../prototypes/galactic-reach/adapter.js'),'utf8')+source.slice(0,boot)+`
  render = () => {}; toast = () => {}; showMessage = () => {}; scheduleAiTurn = () => {};
  return {
    get state(){ return state; }, set state(value){ state=value; },
    newState, generateGalaxy, boardHas, hexDistance, fleetMove, reachableFrom,
    prepareHumanMove, chooseAiMove, calculatePrestige, finishRound, saveGame, loadGame,
    beginRound, passOperations, endOperationsTurn, runAiOperation, combatActor, combatActions, applyCombatAction, runAiBuy, nextBuyPlayer, overflowPlayer, discardOverflow,
    SAVE_KEY, TURN_HISTORY_KEY, DEFAULT_VICTORY_TARGET, BOARD_RADIUS,
    canOfferTrade, offerTrade, respondTrade, cancelTrade, tradeBlockReason, startBuyPhase,
    playOrder, cardMarkup, makeCard,
  };
}
`,context);
const r = context.createGalacticReach({random:()=>math.random()});
const distance = key => r.hexDistance('0,0',key);
function fresh(n) { seed=n; r.state=r.newState(); return r.state; }
function assertGalaxy(s) {
  assert.equal(s.clusters.length,17);
  assert.equal(Object.keys(s.planets).length,95,'Worlds must never overwrite one another');
  for (const world of s.clusters) {
    assert.equal(world.coords.length,world.kind==='moon'?1:7);
    for (const key of world.coords) {
      assert(r.boardHas(key),'Every planet lies inside the expanded map');
      assert.equal(s.planets[key].cluster,world.id);
    }
    for (const other of s.clusters) {
      if (world.id!==other.id) assert(r.hexDistance(world.center,other.center)>=(world.kind==='moon'?0:1)+(other.kind==='moon'?0:1)+2,'Leave an empty hex between every terrain group');
    }
  }
  for (let id=0;id<4;id++) {
    const world=s.clusters[id];
    assert.equal(distance(world.center),9);
    assert(world.coords.some(key=>distance(key)===10),'Each home world touches the outer ring');
    const colony=s.planets[world.center];
    assert.equal(colony.owner,id); assert.equal(colony.hasColony,true);
    assert.equal(Object.values(s.planets).filter(p=>p.owner===id).length,1,'Only the starting Colony is owned');
    assert.equal(Object.values(s.planets).filter(p=>p.upgrade==='starbase').length,0,'No starting Shipyards');
    assert(!Object.values(s.fleets).some(group=>group[id]),'There are no starting units');
  }
  assert.equal(Object.values(s.planets).filter(p=>p.special==='relic').length,13);
  assert.equal(Object.values(s.planets).filter(p=>p.special==='gate').length,0);
  assert(Object.values(s.planets).every(p=>!('rich' in p)&&p.special!=='rich'),'Rich is absent, not just visually hidden');
  const homes=s.clusters.slice(0,4), worlds=s.clusters.filter(c=>c.kind==='world'&&c.id>=4), moons=s.clusters.filter(c=>c.kind==='moon');
  const expected=['9,-9','-9,9','6,-3','3,-6','-3,-3','-6,3','-3,6','3,3','0,0'];
  assert.deepEqual(new Set(Array.from(worlds,w=>w.center)),new Set(expected),'The approved world geometry stays fixed');
  const access=homes.map(h=>Math.min(...moons.map(m=>r.hexDistance(h.center,m.center))));
  assert(access.every(d=>d>=4&&d<=7));assert(Math.max(...access)-Math.min(...access)<=1);
  const nearest=moons.map(m=>Math.min(...moons.filter(other=>other!==m).map(other=>r.hexDistance(m.center,other.center))));
  assert(nearest.every(d=>d>=6));assert(Math.max(...nearest)-Math.min(...nearest)<=2);
  const sums=moons.map(m=>m.center.split(',').map(Number)).reduce((sum,p)=>[sum[0]+p[0],sum[1]+p[1]],[0,0]);
  assert(Math.max(Math.abs(sums[0]),Math.abs(sums[1]),Math.abs(sums[0]+sums[1]))<=8);
  for(let seat=0;seat<4;seat++)assert.equal(moons.filter(m=>{
    const ds=homes.map(h=>r.hexDistance(h.center,m.center)),min=Math.min(...ds);
    return ds[seat]===min&&ds.filter(d=>d===min).length===1;
  }).length,1,'One moon belongs to each nearest-home region');
  const opportunity=homes.map(h=>Array.from(worlds,w=>r.hexDistance(h.center,w.center)).sort((a,b)=>a-b));
  const moonOpportunity=homes.map(h=>Array.from(moons,m=>r.hexDistance(h.center,m.center)).sort((a,b)=>a-b));
  for(let seat=0;seat<4;seat++){
    assert.deepEqual(opportunity[seat],opportunity[0],'Every home has the same complete world-distance profile');
    assert.deepEqual(opportunity[seat].slice(0,2),[6,6]);
  }
  const center=worlds.find(w=>w.center==='0,0');assert(center);
  assert.equal(center.coords.filter(k=>s.planets[k].special==='relic').length,1,'The center world has one relic');
  const terrain=s.clusters.map(c=>[...c.center.split(',').map(Number),c.kind==='moon'?0:1]);
  for(let q=-10;q<=10;q++) for(let y=-10;y<=10;y++) if(Math.max(Math.abs(q),Math.abs(y),Math.abs(q+y))<=10) {
    const nearest=Math.min(...terrain.map(([a,b,radius])=>Math.max(Math.abs(q-a),Math.abs(y-b),Math.abs(q+y-a-b))-radius));
    assert(nearest<=6,'No large underserved region may remain');
  }

}

const layouts=new Set(), moonLayouts=new Set();
for(let n=1;n<=1000;n++) {
  const s=fresh(n); assertGalaxy(s);
  layouts.add(s.clusters.slice(4).map(c=>c.center).join('|'));
  moonLayouts.add(s.clusters.filter(c=>c.kind==='moon').map(c=>c.center).join('|'));
}
assert(layouts.size>900,'Neutral world identities vary across the fixed slots');
assert(moonLayouts.size>500,'Moons vary across hundreds of balanced placements');

console.log(`Central Frontier: ${layouts.size} neutral identity arrangements across 1000 valid fixed-geometry maps.`);
for(const constant of [0,0.5,1-Number.EPSILON]) {
  const saved=math.random; math.random=()=>constant;
  assertGalaxy(r.newState()); math.random=saved;
}

let cells=0;
for(let q=-13;q<=13;q++) for(let y=-13;y<=13;y++) if(r.boardHas(`${q},${y}`)) cells++;
assert.equal(cells,331); assert.equal(r.BOARD_RADIUS,10);
assert.equal(JSON.stringify(fresh(42)),JSON.stringify(fresh(42)),'A seeded fixture remains reproducible');
assert.equal(r.fleetMove({explorer:1}),3);
assert.equal(r.fleetMove({explorer:1,settler:1}),1);
assert.equal(r.fleetMove({explorer:1,fleet:1}),2);
assert.equal(r.fleetMove({settler:1}),1); assert.equal(r.fleetMove({fleet:1}),2);
assert.equal(r.fleetMove({}),0);
fresh(9); r.state.planets={}; r.state.fleets={'0,0':{0:{explorer:1}}};
r.prepareHumanMove('0,0','explorer');
assert.equal(r.state.reachable.length,37);
assert(r.state.reachable.includes('3,0')); assert(!r.state.reachable.includes('4,0'));
r.state.actionOptions={tag:'strikeVector'}; r.prepareHumanMove('0,0','explorer');
assert(r.state.reachable.includes('4,0')); assert(!r.state.reachable.includes('5,0'));
const atEdge=r.reachableFrom('-10,0',0,2,false,{explorer:1});
assert(atEdge.every(key=>distance(key)<=10));
// A real AI choice uses three steps toward a scanned relic, respecting hostile blockers.
r.state.planets={'5,0':{special:'relic',owner:null,upgrade:null,hasColony:false,researchStationOwner:null,relicClaimed:false}};
r.state.clusters=[{id:4,coords:['5,0'],scannedBy:[1]}];
r.state.fleets={'0,0':{1:{explorer:1}}};
let move=r.chooseAiMove(1);
assert.equal(move.moveGroup,'explorer'); assert.equal(move.destination,'3,0');
r.state.fleets['1,0']={2:{fleet:1}};
assert(!r.chooseAiMove(1) || r.chooseAiMove(1).destination!=='3,0','Do not jump through a hostile fleet');
// The end-of-round rule ends at the target or above, and never one point below.
for(const points of [99,100,101]) {
  // New games default to a 100 Prestige target (rules #victory).
  const s=fresh(100); s.players[0].cardPrestige=points-10;
  assert.equal(r.calculatePrestige(0),points);
  r.finishRound();
  assert.equal(s.winner,points>=100?0:null);
  assert.equal(s.round,points>=100?1:2);
}
fresh(99); r.state.phase='operations'; r.state.activePlayer=0; r.state.turnStage='prep';
const order=r.makeCard('move'); r.state.players[0].hand=[order];
assert(r.cardMarkup(order,'hand').includes('Use order'),'Order action is available directly during prep');
r.playOrder(order.id); assert.equal(r.state.actionMode,'move'); assert.equal(r.state.turnStage,'action');
r.playOrder(order.id); assert.equal(r.state.actionMode,null,'Clicking again cancels without spending the card');
assert.equal(r.state.players[0].hand.length,1);
const old='untouched-v4-save'; storage.set('galactic-reach-save-v4',old);
assert.equal(r.SAVE_KEY,'galactic-reach-save-v49');
assert.equal(r.TURN_HISTORY_KEY,'galactic-reach-turn-history-v49');
fresh(123);r.saveGame();const saved=JSON.stringify(r.state);fresh(456);
assert(r.loadGame()); assert.equal(JSON.stringify(r.state),saved,'Reload retains randomized placement');
assert.equal(storage.get('galactic-reach-save-v4'),old);
const incompatible=JSON.parse(saved); incompatible.rulesRevision=9;
storage.set(r.SAVE_KEY,JSON.stringify(incompatible)); assert.equal(r.loadGame(),false);
console.log('Long Reach: 1,000 map layouts, 331 hexes, border starts, movement, 10-point victory, and save isolation passed.');
if(process.env.LONG_REACH_SIMULATE) {
  fresh(1729); r.beginRound();
  let steps=0;
  while(r.state.winner===null && steps++<12000) {
    const s=r.state;
    if(r.overflowPlayer()>=0) {
      const seat=r.overflowPlayer(),player=s.players[seat],resource=Object.keys(player.resources).find(key=>player.resources[key]>0);
      r.discardOverflow(seat,{[resource]:1});
    }
    else if(s.pendingCombat) { const seat=r.combatActor(); r.applyCombatAction(seat,r.combatActions(seat)[0]); }
    else if(s.phase==='operations') s.activePlayer===0?r.passOperations(0):r.runAiOperation();
    else if(s.phase==='buy') s.activePlayer===0?r.nextBuyPlayer():r.runAiBuy();
    else throw Error(`Unexpected phase ${s.phase}`);
  }
  assert.notEqual(r.state.winner,null,'Reference rivals must finish a 10-point game');
  console.log(`Long-game smoke: faction ${r.state.winner} won in round ${r.state.round}, after ${steps} decisions, with ${r.calculatePrestige(r.state.winner)} Prestige.`);
}

// Open offers persist independently of an action and settle against live balances once.
function tradeFixture(){
  fresh(300); r.state.phase='operations'; r.state.turnStage='prep';
  for(const p of r.state.players) p.resources={matter:3,energy:3,biomass:0,data:0};
}
const terms={giveType:'matter',getType:'energy',giveAmount:2,getAmount:1};
tradeFixture();
const balances=JSON.stringify(r.state.players.map(p=>p.resources));
assert(r.offerTrade(0,terms));
assert.equal(JSON.stringify(r.state.players.map(p=>p.resources)),balances,'Publishing does not move resources');
assert.equal(r.state.activePlayer,0);assert.equal(r.state.operationsTurn.used,1); assert.equal(r.state.tradeOffers[0].status,'open');
r.endOperationsTurn(0);r.saveGame(); fresh(1); assert(r.loadGame());
assert.equal(r.state.tradeOffers[0].status,'open','Offer survives save and reload');
assert(!r.respondTrade(2,1,'accept'),'Only the current responder may act');
assert(r.respondTrade(1,1,'reject')); assert.equal(r.state.tradeOffers[0].status,'open');
assert(!r.respondTrade(1,1,'accept'),'A rejected offer cannot be accepted by the same faction');
r.state.activePlayer=2;r.state.players[2].resourceLimits.matter=5;
assert(r.respondTrade(2,1,'accept'));
assert.equal(r.state.players[0].resources.matter,1); assert.equal(r.state.players[0].resources.energy,4);
assert.equal(r.state.players[2].resources.matter,5); assert.equal(r.state.players[2].resources.energy,2);
assert(!('tracks' in r.state.players[0])); assert(!('tracks' in r.state.players[2]));
assert.equal(r.state.players[0].tradesWith[2],1);
r.state.activePlayer=3;
const settled=JSON.stringify(r.state.players);
assert(!r.respondTrade(3,1,'accept')); assert.equal(JSON.stringify(r.state.players),settled);
tradeFixture(); assert(r.offerTrade(0,terms));
r.state.players[0].resources.matter=0;
assert(!r.respondTrade(1,1,'accept'),'Revalidate resources at settlement');
r.state.players[0].resources.matter=3; r.state.players[1].resources.data=4;
assert(!r.respondTrade(1,1,'accept'),'Revalidate storage capacity');
for(let id=1;id<4;id++){r.state.activePlayer=id;assert(r.respondTrade(id,1,'reject'));}
assert.equal(r.state.tradeOffers[0].status,'rejected');
tradeFixture();
for(const invalid of [0,-1,1.5,6,NaN,Infinity]) assert(!r.offerTrade(0,{...terms,giveAmount:invalid}));
assert(!r.offerTrade(0,{...terms,getType:'matter'})); assert(!r.offerTrade(0,{...terms,getType:'unknown'}));
assert(r.offerTrade(0,terms)); r.state.activePlayer=0;
assert(!r.offerTrade(0,terms),'Only one offer per round'); assert(r.cancelTrade(0,1));
assert.equal(r.state.tradeOffers[0].status,'withdrawn');
tradeFixture(); assert(r.offerTrade(0,terms));r.endOperationsTurn(0);
r.passOperations(1);
assert.equal(r.state.tradeOffers[0].status,'open','An early Buy does not expire offers');
r.nextBuyPlayer(); r.passOperations(2); r.nextBuyPlayer(); r.passOperations(3); r.nextBuyPlayer(); r.passOperations(0);
assert.equal(r.state.tradeOffers[0].status,'expired'); assert(!r.respondTrade(1,1,'accept'));
console.log('Open trades: publishing, rejection, atomic acceptance, stale balances, capacity, expiry, reload, and duplicate settlement passed.');
