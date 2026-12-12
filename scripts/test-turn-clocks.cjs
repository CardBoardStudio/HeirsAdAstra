// #turn-timers: wall time is informational, cumulative and outside simulation policy.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8'),plain=x=>JSON.parse(JSON.stringify(x));
let now=1000;
function game(resume){const c=vm.createContext({});vm.runInContext(read('prototypes/galactic-reach/adapter.js')+read('prototypes/galactic-reach/app.js'),c);let e,n=17,calls=0;const factory=c.createGalacticAdapter;c.createGalacticAdapter=p=>{e=p;return factory(p);};const a=c.createGalacticReach({headless:true,clockNow:()=>now,random:()=>{calls++;return((n=(Math.imul(n,1664525)+1013904223)>>>0)/2**32)},...(resume?{resume}:{})});return{e,a:()=>factory(e),s:e.state,p:e.state.players[0],calls:()=>calls};}
function act(g,type,predicate=()=>true){const a=g.a(),seat=a.activeSeat(),choice=a.legalActions(seat).find(a=>a.type===type&&predicate(a));assert(choice,`Expected ${type}`);a.applyAction(seat,choice);g.e.advanceTurnClock();}
{
 const g=game();g.p.hand=[{id:'one',key:'construct'},{id:'two',key:'construct'}];g.p.resourceLimits={matter:20,energy:20,biomass:20,data:20};g.p.resources={matter:10,energy:10,biomass:10,data:10};
 now=6000;act(g,'build',a=>a.kind==='harvester');assert.equal(g.s.activePlayer,0);assert.equal(g.e.turnTimeMs(0),5000);
 now=11000;act(g,'build',a=>a.kind==='harvester');assert.equal(g.s.activePlayer,0);assert.equal(g.e.turnTimeMs(0),10000);act(g,'end_turn');assert.equal(g.s.activePlayer,1);
 now=16000;act(g,'pass');assert.equal(g.s.phase,'buy');assert.equal(g.s.turnClock.activeSeat,1);
 now=21000;act(g,'finish_buy');assert.equal(g.e.turnTimeMs(1),10000);assert.equal(g.s.turnClock.activeSeat,2);
 const resumed=game(g.a().snapshotState());now=31000;assert.equal(resumed.e.turnTimeMs(2),10000,'Reload includes the wait while away');
 const before=plain(resumed.a().snapshotState()),calls=resumed.calls();resumed.e.advanceTurnClock();const after=plain(resumed.a().snapshotState());delete before.state.turnClock;delete after.state.turnClock;assert.deepEqual(after,before);assert.equal(resumed.calls(),calls,'Clocks never consume randomness');
 assert.equal(resumed.e.formatTurnTime(3723000),'1:02:03');assert.equal(resumed.e.formatTurnTime(59000),'0:59');assert.equal(resumed.e.formatTurnTime(60000),'1:00');
}
{
 now=1000;const g=game(),at=g.s.clusters[4].center;g.s.players.forEach(p=>p.hand=[]);g.s.fleets={[at]:{0:{fleet:1,settler:0,explorer:0},1:{fleet:1,settler:0,explorer:0}}};g.e.executeMove(0,at,at,{units:{fleet:1,settler:0,explorer:0},moveGroup:'ships'});
 while(g.s.pendingCombat.stage!=='tactic')act(g,'combat_stay');g.e.advanceTurnClock();assert.equal(g.s.turnClock.activeSeat,0);
 now=5000;act(g,'combat_tactic');assert.equal(g.s.turnClock.activeSeat,1,'The defender gets time while choosing its tactic');
 now=9000;g.e.advanceTurnClock();assert.equal(g.e.turnTimeMs(0),4000);assert.equal(g.e.turnTimeMs(1),4000);
 g.s.winner=0;g.e.advanceTurnClock();now=99000;assert.equal(g.e.turnTimeMs(1),4000,'A finished game stops every clock');
}
console.log('Turn clocks: cumulative multi-action/Buy time, combat actor, reload, finished game, formatting and RNG isolation passed.');
