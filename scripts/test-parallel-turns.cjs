// Canonical rulebook #parallel-turns-experiment and its timing subsections.
const assert = require('node:assert/strict');
const createEngine = require('../prototypes/galactic-reach/app.js');
const createAdapter = require('../prototypes/galactic-reach/adapter.js');

function fixture(resume) {
  let engine;
  global.createGalacticAdapter = port => {
    engine = port;
    return createAdapter(port);
  };
  const game = createEngine({headless:true, parallelTurns:true, browserPolicy:true, random:()=>0.31, resume});
  return {game, engine, state:engine.state};
}

function play(game, seat, type, matches = () => true) {
  const action = game.legalActions(seat).find(action => action.type === type && matches(action));
  assert(action, `Seat ${seat} has no ${type} action`);
  game.applyAction(seat, action);
}

function choose(game, lanes) {
  lanes.forEach((lane, seat) => {
    if (lane) play(game, seat, 'choose_turn', action => action.lane === lane);
  });
}

function readyForBattle(game, seat) {
  const battle = game.privateState(seat).pendingCombat;
  assert(battle);
  return battle;
}

function finishBattle(game, attacker, defender) {
  const coord=readyForBattle(game,attacker).coord;
  for (let i=0;i<16&&game.privateState(attacker).pendingCombat?.coord===coord;i++) {
    for (const seat of [attacker,defender]) {
      if(game.privateState(seat).pendingCombat?.coord!==coord)continue;
      const legal=game.legalActions(seat);
      const action=legal.find(a=>a.type==='combat_tactic'&&a.tactic==='concentratedFire')
        ||legal.find(a=>['combat_tactic','combat_continue','combat_stay'].includes(a.type));
      if(action)game.applyAction(seat,action);
    }
  }
  assert.notEqual(game.privateState(attacker).pendingCombat?.coord,coord);
}

{
  const {game,state}=fixture();
  play(game,1,'choose_turn',a=>a.lane==='buy');
  assert.deepEqual(game.privateState(0).parallelTurns.choices,{});
  assert.equal(game.privateState(1).parallelTurns.choices[1],'buy');
  assert(!JSON.stringify(game.publicState()).includes('choose_turn'));
  assert(game.legalActions(1).every(a=>a.plan),'before the reveal a buyer can only line up');
  assert.throws(()=>game.applyAction(1,{type:'choose_turn',lane:'move'}),/Illegal/);
  play(game,3,'choose_turn',a=>a.lane==='buy');
  play(game,2,'choose_turn',a=>a.lane==='move');
  play(game,0,'choose_turn',a=>a.lane==='action');
  assert.equal(game.privateState(0).parallelTurns.status,'action');
  // Seat 2's Move waits for the Action turn and seat 3 for the first buyer; both may line up a choice.
  assert.equal(game.privateState(2).parallelTurns.status,'move');
  assert.equal(game.privateState(2).parallelTurns.planning,true);
  assert.deepEqual(game.privateState(2).parallelTurns.waitingFor,[0]);
  assert.equal(game.privateState(1).parallelTurns.status,'buy');
  assert.equal(game.privateState(1).parallelTurns.planning,false);
  assert.equal(game.privateState(3).parallelTurns.planning,true);
  assert.deepEqual(game.privateState(3).parallelTurns.waitingFor,[1]);
  assert(!game.legalActions(0).some(a=>a.type==='pass'||a.type==='move'));
  assert(!game.legalActions(2).some(a=>a.type==='build'));
  play(game,1,'finish_buy');
  assert.equal(game.privateState(3).parallelTurns.planning,false);
  play(game,2,'end_turn');
  play(game,0,'end_turn');
  play(game,3,'finish_buy');
  assert.equal(state.round,1);
  assert.equal(game.privateState(0).phase,'choose');
  assert(!game.legalActions(1).length);
  choose(game,['buy',null,'buy']);
  play(game,0,'finish_buy');
  play(game,2,'finish_buy');
  assert.equal(state.round,2);
  assert.equal(game.privateState(3).phase,'choose');
}

{
  const {game,engine,state}=fixture();
  const cluster=state.clusters.find(c=>state.planets[c.center].owner===2);
  const destination=cluster.coords.find(at=>at!==cluster.center);
  const [q,r]=destination.split(",").map(Number);
  const source=[[1,0],[-1,0],[0,1],[0,-1],[1,-1],[-1,1]].map(([dq,dr])=>[q+dq,r+dr].join(",")).find(at=>!cluster.coords.includes(at)&&engine.travelDistance(at,destination)===1);
  state.fleets[source]={0:{fleet:1}};
  choose(game,['move','move','action','action']);
  play(game,0,'move',a=>a.source===source&&a.destination===destination);
  assert.deepEqual(game.privateState(0).parallelTurns.waitingFor,[2,3]);
  assert.equal(game.privateState(0).parallelTurns.held,true);
  assert.equal(game.privateState(1).parallelTurns.status,'move');
  assert.equal(state.fleets[source][0].fleet,1);
  play(game,1,'end_turn');
  const restored=fixture(game.snapshotState());
  play(restored.game,2,'end_turn');
  assert.equal(restored.game.privateState(0).parallelTurns.status,null);
  assert.equal(restored.game.privateState(3).parallelTurns.status,'action');
  assert.equal(restored.state.fleets[source][0].fleet,1,'one Action turn is still open');
  play(restored.game,3,'end_turn');
  assert.equal(restored.state.fleets[destination][0].fleet,1);
}

{
  const {game,state}=fixture();
  const home0=state.clusters.find(c=>state.planets[c.center].owner===0);
  const home2=state.clusters.find(c=>state.planets[c.center].owner===2);
  const at=home0.coords.find(key=>key!==home0.center);
  const other=home2.coords.find(key=>key!==home2.center);
  for(const seat of [0,2]) {
    state.players[seat].resources={matter:4,energy:4,biomass:4,data:4};
    state.players[seat].hand=[{key:'construct',id:`battle-${seat}`,starter:true}];
  }
  state.fleets[at]={1:{fleet:1}};
  state.fleets[other]={3:{fleet:1}};
  choose(game,['action','buy','action','action']);
  play(game,0,'build',a=>a.coord===at&&a.kind==='starbase');
  play(game,2,'build',a=>a.coord===other&&a.kind==='starbase');
  assert.equal(readyForBattle(game,0).coord,at);
  assert.equal(readyForBattle(game,2).coord,other);
  const restored=fixture(game.snapshotState());
  finishBattle(restored.game,3,2);
  assert.equal(readyForBattle(restored.game,0).coord,at);
  finishBattle(restored.game,1,0);
  assert.equal(restored.game.privateState(1).parallelTurns.status,'buy');
}

{
  const {game,state}=fixture();
  const home0=state.clusters.find(c=>state.planets[c.center].owner===0);
  const home2=state.clusters.find(c=>state.planets[c.center].owner===2);
  const first=home0.coords.find(at=>at!==home0.center);
  const second=home2.coords.find(at=>at!==home2.center);
  state.players[0].resources={matter:4,energy:4,biomass:4,data:4};
  state.players[2].resources={matter:4,energy:4,biomass:4,data:4};
  state.players[2].hand=[{key:'construct',id:'held-build',starter:true}];
  state.fleets[first]={1:{fleet:1}};
  state.fleets[second]={1:{fleet:1}};
  choose(game,['action','buy','action','action']);
  play(game,0,'build',a=>a.coord===first&&a.kind==='starbase');
  const handSize=state.players[2].hand.length;
  play(game,2,'build',a=>a.coord===second&&a.kind==='starbase');
  assert.equal(game.privateState(2).parallelTurns.status,null);
  assert.equal(state.players[2].hand.length,handSize);
  finishBattle(game,1,0);
  assert.equal(readyForBattle(game,2).coord,second);
  assert.equal(state.players[2].hand.length,handSize-1);
  finishBattle(game,1,2);
}

{
  const {game,engine,state}=fixture();
  const pick=state.relicRow[0].id;
  const fallback=state.relicRow[1].id;
  const sites=Object.keys(state.planets).filter(at=>state.planets[at].special==='relic').slice(0,2);
  for (const [i,at] of sites.entries()) {
    const p=state.players[i];
    p.hand.push({key:'probe',id:`probe-fixture-${i}`});
    p.resources={matter:0,energy:2,biomass:0,data:4};
    state.fleets[at]={[i]:{explorer:1}};
    state.clusters[state.planets[at].cluster].scannedBy=[i];
  }
  choose(game,['action','action','buy','buy']);
  play(game,1,'excavate',a=>a.relic===pick);
  play(game,0,'excavate',a=>a.relic===pick);
  assert.equal(state.relicRow[0].id,pick);
  assert.deepEqual([0,1,2].map(seat=>game.privateState(seat).parallelTurns.relicPicks),[[pick],[pick],[]]);
  assert.equal(engine.excavatedRelicCount(0),1);
  assert(!state.players[1].discard.some(c=>c.id===pick));
  play(game,0,'end_turn');
  play(game,1,'end_turn');
  assert(state.players[0].discard.some(c=>c.id===pick));
  assert.equal(game.privateState(1).parallelTurns.status,'relic');
  // Only the player who lost the relic is told which one it was.
  assert.equal(game.privateState(1).parallelTurns.takenRelic,state.players[0].discard.find(c=>c.id===pick).key);
  assert.equal(game.privateState(0).parallelTurns.takenRelic,undefined);
  // #parallel-relics: the slot refills before the player whose pick has gone chooses again.
  assert.equal(state.relicRow.length,3);
  assert.equal(game.legalActions(1).filter(a=>a.type==='pick_relic').length,3);
  assert.equal(state.relicRow.length+state.relicDeck.length,14);
  play(game,1,'pick_relic',a=>a.relic===fallback);
  assert(state.players[1].discard.some(c=>c.id===fallback));
  assert.equal(state.relicRow.length,3);
}

// #parallel-close: each player's last turn type stays known until that player chooses again, and a
// new choice stays secret until the reveal.
{
  const {game,state}=fixture();
  choose(game,['action','action','buy','buy']);
  play(game,0,'end_turn');play(game,1,'end_turn');
  play(game,2,'finish_buy');play(game,3,'finish_buy');
  let turns=game.privateState(0).parallelTurns;
  assert.deepEqual({...turns.lastChoices},{0:'action',1:'action',2:'buy',3:'buy'});
  assert.deepEqual({...turns.choices},{});
  play(game,1,'choose_turn',a=>a.lane==='move');
  turns=game.privateState(0).parallelTurns;
  assert.deepEqual({...turns.choices},{},'the new choice is still secret');
  assert.equal(turns.ready[1],true);
  assert.equal(turns.lastChoices[1],'action');
  assert(state.players[2].passed);
}

// #last-archaeologist: no Archaeologist is for sale once the map holds no relic.
{
  const {game,state}=fixture();
  const home=state.clusters.find(c=>state.planets[c.center].owner===0),yard=home.coords.find(at=>at!==home.center);
  Object.assign(state.planets[yard],{owner:0,upgrade:'starbase',upgradeLevel:1});
  state.players[0].hand=[{key:'construct',id:'construct-fixture',starter:true}];
  state.players[0].resources={matter:4,energy:4,biomass:4,data:4};
  choose(game,['action','action','action','action']);
  const ships=()=>game.legalActions(0).filter(a=>a.type==='build'&&a.coord===yard).map(a=>a.kind).filter(kind=>['settler','explorer','fleet'].includes(kind));
  const sites=Object.values(state.planets).filter(p=>p.special==='relic');
  for(const site of sites.slice(1))Object.assign(site,{special:null,relicClaimed:true});
  assert.deepEqual(ships(),['settler','explorer','fleet'],'one relic is left');
  Object.assign(sites[0],{special:null,relicClaimed:true});
  assert.deepEqual(ships(),['settler','fleet']);
  assert.equal(game.privateState(0).probeStatus,'none_remaining');
}

// Founding unlocks regular Construct immediately, including through Worldseed.
for(const key of ['colonize','worldseed']) {
  const {game,state}=fixture();
  const world=state.clusters.find(c=>c.kind==='world'&&state.planets[c.center].owner===null);
  if(key==='colonize')state.fleets[world.center]={0:{settler:1}};
  state.players[0].hand.push({key,id:'founding-fixture'});
  state.players[0].resources={matter:4,energy:4,biomass:5,data:4};
  state.players[0].resourceLimits.biomass=5;
  choose(game,['action','action','buy','buy']);
  play(game,0,key==='colonize'?'colonize':'relic',a=>(a.coord??a.destination)===world.center);
  play(game,0,'build',a=>world.coords.includes(a.coord)&&a.kind==='harvester');
}

{
  const {game,state}=fixture();
  const buyer=state.players[0];
  const starter={key:'move',id:'market-starter',starter:true};
  buyer.hand=[starter];
  buyer.discard=[];
  buyer.inPlay=[];
  buyer.resources={matter:0,energy:0,biomass:0,data:0};
  state.market=[];
  choose(game,['buy','action','action','action']);
  // The Move I in hand converted into 1 Energy as Buy began, which would buy another.
  buyer.resources.energy=0;
  assert.equal(game.hints(0).marketAvailable,false);
  buyer.resources.matter=2;
  assert(game.legalActions(0).some(a=>a.type==='upgrade'));
  assert.equal(game.hints(0).marketAvailable,true,'a starter upgrade counts');
  starter.level=3;
  starter.upgraded=true;
  buyer.resources={matter:0,energy:0,biomass:3,data:0};
  assert(!game.legalActions(0).some(a=>a.type==='upgrade'||a.type==='buy'));
  assert(game.legalActions(0).some(a=>a.type==='decommission'));
  assert.equal(game.hints(0).marketAvailable,true,'trashing counts on its own');
}

// #end-turn-countdown: a Buy turn counts down with nothing left to buy, play, convert or trade.
{
  const {game,state}=fixture();
  const buyer=state.players[0];
  buyer.hand=[];buyer.discard=[];buyer.inPlay=[];
  buyer.resources={matter:0,energy:1,biomass:0,data:0};
  choose(game,['buy','action','action','action']);
  assert.equal(game.hints(0).idle,false,'1 Energy buys a Move I');
  buyer.resources={matter:0,energy:0,biomass:1,data:0};
  assert.equal(game.hints(0).idle,true,'1 Life buys nothing');
  buyer.resources.biomass=0;
  assert.equal(game.hints(0).idle,true,'no resources');
  buyer.resources={matter:0,energy:0,biomass:1,data:1};
  assert.equal(game.hints(0).marketAvailable,false);
  assert.equal(game.hints(0).idle,true,'two resources that buy nothing do not hold the turn');
  // The reported table, with Life for its Matter (1 Matter now buys a Construct I): 1 Life and 1 Data, 2:1 on both, Genesis Charter in hand.
  buyer.hand=[{key:'genesisCharter',id:'charter'}];
  buyer.bankExchangeResources=['biomass','data'];
  buyer.resources={matter:0,energy:0,biomass:1,data:1};
  assert.equal(game.hints(0).idle,true,'1 Life and 1 Data trade for nothing, even at 2:1');
  buyer.resources={matter:0,energy:0,biomass:1,data:2};
  assert(game.legalActions(0).some(a=>a.type==='bank_trade'));
  assert.equal(game.hints(0).idle,false,'2 Data still trade at 2:1');
  buyer.resources={matter:0,energy:0,biomass:1,data:1};
  buyer.hand=[];state.market=[];
  buyer.bankExchangeResources=[];
  // A 2:1 card without a pair to trade does not hold the count; with a pair it does.
  buyer.hand=[{key:'exchangeProtocol',id:'exchange'}];
  assert(game.legalActions(0).some(a=>a.type==='special'));
  assert.equal(game.hints(0).idle,true,'a 2:1 card has no pair to trade');
  buyer.hand.push({key:'procurementHub',id:'hub'});
  assert.equal(game.hints(0).idle,false,'another Buy card still holds the turn');
  buyer.hand.pop();
  buyer.resources={matter:0,energy:0,biomass:2,data:0};
  assert.equal(game.hints(0).idle,false,'a pair can be traded 2:1');
  buyer.resources={matter:0,energy:0,biomass:1,data:0};
  buyer.hand=[{key:'move',id:'convertible',starter:true}];
  assert.equal(game.hints(0).idle,false,'a Move I can still be converted');
  buyer.hand=[{key:'procurementHub',id:'buy-card'}];
  assert.equal(game.hints(0).idle,false,'Procurement Hub can still be played');
  buyer.hand=[{key:'signalRelay',id:'operations-card'}];
  assert.equal(game.hints(0).idle,true,'a card with no use in Buy does not hold the turn');
  play(game,0,'finish_buy');
  assert.equal(game.hints(0).idle,false);
}

{
  const {game,state}=fixture();
  // Home worlds cannot be captured (#home-worlds): use a Colony seat 0 founded.
  const home=state.clusters.find(c=>c.kind==='world'&&state.planets[c.center].owner===null);
  Object.assign(state.planets[home.center],{owner:0,originalFounder:0,hasColony:true,conquest:false});home.revealedBy=[0,1,2,3];state.parallelTurns.colonyOwners[home.id]=0;
  const empty=home.coords.filter(at=>at!==home.center);
  state.fleets[home.center]={1:{fleet:1,settler:1}};
  state.players[1].hand.push({key:'colonize',id:'capture-fixture'});
  for(const p of state.players.slice(0,2))p.resources={matter:4,energy:4,biomass:4,data:4};
  choose(game,['action','action','buy','buy']);
  play(game,1,'colonize',a=>a.coord===home.center);
  assert.equal(state.planets[home.center].owner,1);
  assert(!game.legalActions(1).some(a=>a.type==='build'&&empty.includes(a.coord)));
  play(game,0,'build',a=>a.coord===empty[0]&&a.kind==='harvester');
  assert.equal(state.planets[empty[0]].owner,0);
  for(const seat of [0,1])play(game,seat,'end_turn');
  for(const seat of [2,3])play(game,seat,'finish_buy');
  choose(game,['action','action']);
  assert(game.legalActions(1).some(a=>a.type==='build'&&a.coord===empty[1]));
}

{
  const {game,engine,state}=fixture();
  assert.equal(state.relicRow.length+state.relicDeck.length,15);
  assert(![...state.relicRow,...state.relicDeck].some(card=>card.key==='hourglassOfTwoSuns'));
  state.players[0].hand=[{key:'keepersArchive',id:'keepers-fixture'}];
  state.players[0].resources={matter:2,energy:1,biomass:1,data:0};
  state.market=[{key:'worldEngine',id:'keepers-offer'}];
  choose(game,['buy','action','action','action']);
  play(game,0,'relic',a=>a.ability==='keepers'&&a.discount.matter===3);
  assert.equal(game.privateState(0).parallelTurns.status,'buy');
  assert.equal(state.players[0].resources.matter,0);
  assert(state.players[0].discard.some(c=>c.id==='keepers-offer'));

  state.players[0].resources.matter=4;
  state.players[0].resourceLimits.matter=5;
  state.players[0].resources.matter=5;
  state.market=[{key:'railBattery',id:'tactic-fixture'}];
  play(game,0,'buy');
  assert.equal(state.players[0].military[0].availableRound,state.round+1);
  assert(!engine.battleDeck(0).includes('railBattery'));
  const restored=fixture(game.snapshotState());
  restored.state.round++;
  assert(restored.engine.battleDeck(0).includes('railBattery'));
}

{
  // A military card Oracle buys waits only for the next turn.
  const {game,state,engine}=fixture();
  const buyer=state.players[0];
  buyer.hand.push({key:'oracleOfTheUnmade',id:'oracle-fixture'});
  for(const r of Object.keys(buyer.resources)){buyer.resources[r]=20;buyer.resourceLimits[r]=20;}
  choose(game,['action','action','action','action']);
  const number=state.parallelTurns.number;
  play(game,0,'relic',a=>a.ability==='oracle'&&engine.ALL_CARDS[a.key].military);
  const bought=buyer.military.at(-1);
  assert.deepEqual([bought.availableRound,bought.availableTurn],[state.round,number+1]);
  assert(!engine.battleDeck(0).includes(bought.key),'not in the turn that bought it');
  assert.equal(game.privateState(1).players[0].military.at(-1).availableTurn,number+1,'every seat sees when it joins');
  const later=fixture(game.snapshotState());
  later.state.parallelTurns.number++;
  assert(later.engine.battleDeck(0).includes(bought.key),'in the deck from the next turn');
  later.state.round++;later.state.parallelTurns.number=1;
  assert(later.engine.battleDeck(0).includes(bought.key),'and still there next round');
}

// #parallel-early-action: an Action turn starts before the others have chosen; nothing else does.
{
  const {game,engine,state}=fixture();
  const home=state.clusters.find(c=>state.planets[c.center].owner===0);
  const [open,contested]=home.coords.filter(at=>at!==home.center);
  state.players[0].resources={matter:4,energy:4,biomass:4,data:4};
  state.players[0].hand=['a','b'].map(id=>({key:'construct',id:`early-${id}`,starter:true}));
  state.fleets[contested]={1:{fleet:1}};
  choose(game,['action']);
  assert.equal(state.parallelTurns.revealed,undefined);
  assert.equal(game.privateState(0).parallelTurns.status,'action');
  assert.equal(game.privateState(0).phase,'operations');
  assert(!game.legalActions(0).some(a=>a.type==='move'||a.type==='pass'));
  play(game,0,'build',a=>a.coord===open&&a.kind==='harvester');
  assert.equal(state.planets[open].upgrade,'harvester');
  // The others still choose, and see the board but not the choice.
  assert.equal(game.privateState(1).phase,'choose');
  assert.equal(game.privateState(1).planets[open].upgrade,'harvester');
  assert.deepEqual(game.privateState(1).parallelTurns.choices,{});
  assert.deepEqual(game.legalActions(1).map(a=>a.type),['choose_turn','choose_turn','choose_turn']);
  // Movers and buyers wait for the reveal.
  play(game,2,'choose_turn',a=>a.lane==='move');
  play(game,3,'choose_turn',a=>a.lane==='buy');
  for(const seat of [2,3])assert(game.legalActions(seat).every(a=>a.plan),'only lined-up choices before the reveal');
  // A build that would start a battle is held, unpaid, until everyone has chosen.
  const before=JSON.stringify([state.players[0].resources,state.players[0].hand]);
  play(game,0,'build',a=>a.coord===contested&&a.kind==='starbase');
  assert.equal(JSON.stringify([state.players[0].resources,state.players[0].hand]),before);
  assert.equal(game.privateState(0).parallelTurns.revealWait,true);
  assert.deepEqual(game.legalActions(0),[]);
  const restored=fixture(game.snapshotState());
  play(restored.game,1,'choose_turn',a=>a.lane==='buy');
  assert(restored.state.parallelTurns.revealed);
  assert.equal(readyForBattle(restored.game,0).coord,contested);
  finishBattle(restored.game,1,0);
  assert.equal(restored.state.parallelTurns.contexts[0].operationsTurn.used,2,'the early build still counts');
}

// Finishing early stops that clock, keeps the set open and settles rewards only after the reveal.
{
  const {game,state}=fixture();
  const pick=state.relicRow[0].id;
  const at=Object.keys(state.planets).find(key=>state.planets[key].special==='relic');
  state.players[0].hand.push({key:'probe',id:'early-probe'});
  state.players[0].resources={matter:0,energy:2,biomass:0,data:4};
  state.fleets[at]={0:{explorer:1}};
  state.clusters[state.planets[at].cluster].scannedBy=[0];
  choose(game,['action']);
  play(game,0,'excavate',a=>a.relic===pick);
  play(game,0,'end_turn');
  assert.deepEqual(game.undoMark().clockSeats,[1,2,3]);
  assert.deepEqual(game.legalActions(0),[]);
  assert(!state.players[0].discard.some(card=>card.id===pick));
  choose(game,[null,'buy','buy','buy']);
  assert(state.players[0].discard.some(card=>card.id===pick));
  assert.deepEqual(game.privateState(0).parallelTurns.relicPicks,[]);
  for(const seat of [1,2,3])play(game,seat,'finish_buy');
  assert.equal(game.privateState(0).parallelTurns.status,'choose');
}

// Computer rivals hold their Action turns until the reveal.
{
  const {game,state}=fixture();
  state.players[1].controller='ai';
  choose(game,[null,'action']);
  assert.notEqual(game.activeSeat(),1);
  choose(game,['action',null,'buy','buy']);
  assert.equal(game.activeSeat(),1);
}

console.log('Parallel turns: early Action turns, secret choices, ordered queues, owner-specific wait, simultaneous battles, reload, relic priority, and capture building rights passed.');
