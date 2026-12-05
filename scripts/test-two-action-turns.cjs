// Canonical rules #operations-actions, #automatic-turns and #relic-chains.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8'),plain=x=>JSON.parse(JSON.stringify(x));
const app=read('prototypes/galactic-reach/app.js').replace('      clone, deckContents,','      chooseAiMove, runAiOperation, clone, deckContents,');
let serial=0;const card=key=>({key,id:`two-action-${serial++}`});
function game(resume){const c=vm.createContext({});vm.runInContext(read('prototypes/galactic-reach/adapter.js')+app,c);let e,n=1729;const factory=c.createGalacticAdapter;c.createGalacticAdapter=p=>{e=p;return factory(p);};c.createGalacticReach({headless:true,random:()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/2**32),...(resume?{resume}:{})});const s=e.state,p=s.players[0];if(!resume){s.fleets={};for(const p of s.players){p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];p.resources={matter:0,energy:0,biomass:0,data:0};p.resourceLimits={matter:20,energy:20,biomass:20,data:20};}}return{e,s,p,a:()=>factory(e)};}
function action(g,type,predicate=()=>true){const a=g.a(),x=a.legalActions(g.s.activePlayer).find(x=>x.type===type&&predicate(x));assert(x,`Missing ${type}`);a.applyAction(g.s.activePlayer,x);return x;}
function build(g,id){return action(g,'build',x=>x.card===id&&x.kind==='harvester');}
function reject(g,x){const before=JSON.stringify(g.a().snapshotState());assert.throws(()=>g.a().applyAction(0,x),/Illegal/);assert.equal(JSON.stringify(g.a().snapshotState()),before);}
function movement(g,key='move'){const c=card(key);g.p.hand.push(c);const source=g.s.clusters[0].center;g.s.fleets[source]={0:{settler:0,explorer:1,fleet:0}};return c;}
{
 const g=game(),c1=card('construct'),c2=card('construct');g.p.hand=[c1,c2];g.p.resources={matter:10,energy:10,biomass:10,data:10};
 const serial=g.e.turnSerial;build(g,c1.id);assert.equal(g.s.activePlayer,0);assert.equal(g.s.operationsTurn.used,1);assert.equal(g.e.turnSerial,serial);assert(g.a().legalActions(0).some(a=>a.type==='end_turn'));
 assert.deepEqual(plain(g.a().publicState().operationsTurn),plain(g.s.operationsTurn));assert.deepEqual(plain(g.a().observe(0).operationsTurn),plain(g.s.operationsTurn));
 const resumed=game(g.a().snapshotState());assert.equal(resumed.s.operationsTurn.used,1);assert.equal(resumed.e.turnSerial,serial);build(resumed,c2.id);assert.equal(resumed.s.activePlayer,1);assert.equal(resumed.s.operationsTurn.used,0);assert.equal(resumed.e.turnSerial,serial+1);
}
{
 const g=game(),c=card('construct');g.p.hand=[c];g.p.resources={matter:10,energy:10,biomass:10,data:10};movement(g);build(g,c.id);
 assert(!g.a().legalActions(0).some(a=>a.type==='move'));assert.equal(g.e.chooseAiMove(0),null,'Bots cannot choose movement as a second action');
 const legal=game();movement(legal);const move=legal.a().legalActions(0).find(a=>a.type==='move');assert(move);reject(g,{...move,card:g.p.hand[0].id});
 action(g,'end_turn');assert.equal(g.s.activePlayer,1);assert.equal(g.p.passed,false);assert(g.p.hand.some(c=>c.key==='move'));
}
{
 const g=game();movement(g);g.p.hand.push(card('construct'));action(g,'move');assert.equal(g.s.activePlayer,1,'Movement immediately ends the turn');assert.equal(g.p.hand.length,1);
}
{
 const g=game(),c={...card('construct'),upgraded:true,starter:true};g.p.hand=[c,card('construct')];g.p.resources={matter:10,energy:10,biomass:10,data:10};build(g,c.id);
 assert(g.s.pendingConstruct);assert.equal(g.s.operationsTurn.used,0);assert.equal(g.a().automaticTurnAction(0),null);reject(g,{type:'end_turn'});
 action(g,'finish_construct');assert.equal(g.s.operationsTurn.used,1);assert.equal(g.s.activePlayer,0);build(g,g.p.hand[0].id);assert.equal(g.s.activePlayer,1);
}
{
 const g=game();g.p.hand=[card('hourglassOfTwoSuns'),card('construct'),card('construct'),card('construct')];g.p.resources={matter:10,energy:10,biomass:10,data:10};action(g,'relic',a=>a.ability==='hourglass');
 assert.equal(g.s.activePlayer,0);assert.equal(g.s.operationsTurn.limit,1);build(g,g.p.hand[0].id);assert.equal(g.s.activePlayer,0);assert.equal(g.s.operationsTurn.limit,1);build(g,g.p.hand[0].id);assert.equal(g.s.activePlayer,1);assert.equal(g.p.hand.length,1,'Hourglass gives exactly two bonus cards');
}
for(const relic of ['gravityScepter','starfarersCompass','horizonSail']){
 const g=game(),c=card('construct');g.p.hand=[c,card(relic)];g.p.resources={matter:10,energy:10,biomass:10,data:10};g.s.fleets['0,0']={1:{fleet:1,explorer:0,settler:0}};const source=g.s.clusters[0].center,host=g.s.clusters[0].coords[1];g.s.fleets[source]={0:{fleet:0,explorer:1,settler:0}};g.s.fleets[host]={0:{fleet:1,explorer:0,settler:0}};g.s.clusters.forEach(c=>c.scannedBy=[0,1,2,3]);const before=g.a().legalActions(0).find(a=>a.type==='relic');assert(before,`Movement relic is legal first: ${relic}`);build(g,c.id);reject(g,before);
 assert(!g.a().legalActions(0).some(a=>a.type==='relic'));assert.equal(g.a().automaticTurnAction(0).type,'end_turn','A blocked relic movement is kept for next turn');
}
{
 const g=game();g.p.hand=[card('phoenixCrucible')];assert.equal(g.a().automaticTurnAction(0).type,'pass','Unusable cards do not hold Operations open');
 g.s.pendingConsortium={playerId:0};assert.equal(g.a().automaticTurnAction(0),null,'Mandatory card choices wait');g.s.pendingConsortium=null;
 g.p.hand=[{...card('move'),starter:true}];assert.equal(g.a().automaticTurnAction(0),null,'A useful conversion remains a choice');
}
{
 const g=game();g.s.phase='buy';g.s.turnStage='buy';g.p.passed=true;g.s.market=[];g.s.marketDecks={};g.s.capacitySupply=0;g.p.hand=[card('phoenixCrucible')];g.p.resources={matter:4,energy:0,biomass:0,data:0};
 assert.equal(g.a().automaticTurnAction(0).type,'finish_buy','A bank exchange alone is not a Buy choice');
 const c={...card('construct'),starter:true};g.p.discard=[c];g.p.resources={matter:0,energy:0,biomass:0,data:0};assert.equal(g.a().automaticTurnAction(0).type,'finish_buy','Unaffordable upgrades finish Buy');
 g.p.resources.matter=2;assert.equal(g.a().automaticTurnAction(0),null,'Affordable upgrades remain available');
}
{
 const g=game();g.p.hand=[card('construct')];g.p.resources.matter=4;const before=JSON.stringify(g.a().snapshotState());
 assert.equal(g.a().automaticTurnAction(0).type,'pass','An exchange that cannot fund any legal order does not hold Operations open');assert.equal(JSON.stringify(g.a().snapshotState()),before,'Funding hints leave resources, state and counters untouched');
 g.p.resources.matter=9;assert.equal(g.a().automaticTurnAction(0),null,'Two bank exchanges can fund a concrete build');
 const h=game();h.p.hand=[card('worldseed')];h.p.resources={matter:8,energy:0,biomass:1,data:0};assert.equal(h.a().automaticTurnAction(0),null,'Worldseed waits for bank funding');
}
console.log('Two-action budgets, movement, continuations, Hourglass, shared/resumed state and automatic decisions passed.');
