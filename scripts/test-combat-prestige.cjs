// Exercise the authoritative battle continuation, score, save, and replay paths.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8'),plain=x=>JSON.parse(JSON.stringify(x));
function fixture({attacker=0,a={fleet:1},d={settler:1},tag=null,prefix='prototypes/galactic-reach/'}={}){
 const c=vm.createContext({});let e,extra,seed=1729;
 const source=read(prefix+'app.js').replace(/    return createGalacticAdapter\((\{|headlessPort\(\)\);)/,call=>'    options.testCapture({finishCombat,finishRound});\n'+call);
 vm.runInContext(read(prefix+'adapter.js')+read('crates/galactic-reach/rules/replay-view.js')+source,c);
 const factory=c.createGalacticAdapter;c.createGalacticAdapter=p=>{e=p;return factory(p);};
 c.createGalacticReach({headless:true,random:()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32),testCapture:p=>extra=p});
 const s=e.state,defender=attacker===0?1:0;
 s.planets={};s.fleets={'0,0':{[attacker]:{settler:0,explorer:0,fleet:0,...a}},'1,0':{[defender]:{settler:0,explorer:0,fleet:0,...d}}};s.activePlayer=attacker;s.phase='operations';s.turnStage='prep';
 for(const p of s.players){p.hand=[];p.resources={matter:0,energy:0,biomass:0,data:0};}
 return {e,s,attacker,defender,...extra,adapter:()=>factory(e),start(){assert(e.executeMove(attacker,'0,0','1,0',{tag,moveGroup:'all'}));const b=s.pendingCombat;if(b?.pile)for(const side of ['attacker','defender']){b.hands[side]={concentratedFire:4,defensiveScreen:4,flankingManeuver:4};b.drawn[side]={...b.hands[side]};}}};
}
function choose(g,action){assert(g.e.applyCombatAction(g.e.combatActor(),action));}
function stays(g){while(g.s.pendingCombat?.stage==='escape')choose(g,{type:'combat_stay'});}
function volley(g,a='concentratedFire',d='concentratedFire'){choose(g,{type:'combat_tactic',tactic:a});choose(g,{type:'combat_tactic',tactic:d});}
function finish(g){let n=0;while(g.s.pendingCombat){assert(n++<20);choose(g,g.e.combatActions(g.e.combatActor())[0]);}}
function awards(g,expected){assert.deepEqual(plain(g.s.players.map(p=>p.combatVictories)),expected);}

// Only a Fleet in the defeated group qualifies, for either attacker identity.
for(const attacker of [0,1])for(const unit of ['settler','explorer','fleet']){
 const g=fixture({attacker,a:{fleet:2},d:{[unit]:1}});g.s.fleets['5,0']={[g.defender]:{fleet:1}};
 g.start();stays(g);finish(g);
 const eligible=unit==='fleet';assert.equal(g.s.players[attacker].combatVictories,eligible?1:0);assert.equal(g.s.players[g.defender].combatVictories,0);
 assert.equal(g.e.calculatePrestige(attacker),eligible?3:0,'#victory: 3 points only against an enemy Fleet');assert.equal(g.s.lastCombat.prestigeWinner,eligible?attacker:null);
 if(eligible)assert.match(g.s.lastCombat.summary.at(-1),/gained 3 Prestige/);else assert(!g.s.lastCombat.summary.some(line=>/gained .*Prestige/.test(line)));
 assert.equal(g.adapter().observe(attacker).players[attacker].combatVictories,eligible?1:0);
 assert.equal(g.adapter().replayView().players[attacker].combatVictories,eligible?1:0);
 const before=JSON.stringify(g.s);g.finishCombat();assert.equal(JSON.stringify(g.s),before,'Finished fight cannot award twice');
 assert(!g.e.applyCombatAction(attacker,{type:'combat_tactic',tactic:'concentratedFire'}));
}
// A defender earns the point; subsequent losses do not erase it.
{
 const g=fixture({a:{fleet:1},d:{fleet:2}});g.start();stays(g);finish(g);awards(g,[0,1,0,0]);
 g.s.fleets={};assert.equal(g.e.calculatePrestige(1),3);
 const restored=fixture();Object.assign(restored.s,plain(g.s));assert.equal(restored.e.calculatePrestige(1),3);
}
// Escaped Archaeologists do not count: no award without a Destroyer, an award when the one that stayed is destroyed.
for(const d of [{explorer:1},{explorer:1,settler:1}]){
 const g=fixture({d});g.s.players[1].resources.energy=1;g.start();assert.equal(g.e.combatActor(),1);choose(g,{type:'combat_escape',destination:'2,0',amount:1});
 if(g.s.pendingCombat){assert.equal(g.s.pendingCombat.escapedUnits.defender,1);finish(g);}
 awards(g,[0,0,0,0]);assert.equal(g.s.lastCombat.prestigeWinner,null);assert.equal(g.s.fleets['2,0'][1].explorer,1);
}
{
 const g=fixture({a:{fleet:2},d:{explorer:1,fleet:1}});g.s.players[1].resources.energy=1;g.start();choose(g,{type:'combat_escape',destination:'2,0',amount:1});
 assert.equal(g.s.pendingCombat.escapedUnits.defender,1);finish(g);awards(g,[1,0,0,0]);assert.equal(g.s.lastCombat.prestigeWinner,0);assert.equal(g.s.fleets['2,0'][1].explorer,1);
}
// A battle without an award says why.
for(const [a,d,why] of [[{fleet:2},{settler:1},'no enemy Destroyer took part'],[{fleet:1},{fleet:1},'both sides were wiped out']]){
 const g=fixture({a,d});g.start();stays(g);while(g.s.pendingCombat)volley(g);
 awards(g,[0,0,0,0]);assert(g.s.lastCombat.summary.includes(`No Prestige: ${why}.`),why);
}
{
 const g=fixture({a:{fleet:1},d:{fleet:1}});g.start();stays(g);while(g.s.pendingCombat)volley(g,'defensiveScreen','defensiveScreen');
 awards(g,[0,0,0,0]);assert(g.s.lastCombat.summary.includes('No Prestige: both sides had survivors.'));
}
{
 const g=fixture({a:{explorer:1,settler:1},d:{fleet:1}});g.s.players[0].resources.energy=1;g.start();choose(g,{type:'combat_escape',destination:'0,0',amount:1});assert.equal(g.s.pendingCombat.stage,'tactic');finish(g);awards(g,[0,0,0,0]);
}
// A legal withdrawal, an Emergency Jump, and mutual destruction award no points.
{
 const g=fixture({d:{fleet:1}});g.start();stays(g);volley(g,'defensiveScreen','defensiveScreen');volley(g,'flankingManeuver','flankingManeuver');volley(g,'flankingManeuver','flankingManeuver');
 assert.match(g.s.lastCombat.outcome,/retreated/);awards(g,[0,0,0,0]);
}
{
 // Emergency Jump left the market in 31.36; its no-award retreat stays in the 30.35 archive.
 const g=fixture({d:{fleet:2},prefix:'crates/galactic-reach/rules/v30-'});g.s.players[0].hand=[{key:'emergencyJump',id:'jump'}];g.start();stays(g);volley(g,'defensiveScreen','defensiveScreen');
 assert.match(g.s.lastCombat.summary.join(' '),/Emergency Jump/);assert.match(g.s.lastCombat.outcome,/retreated/);awards(g,[0,0,0,0]);
}
{
 const g=fixture({d:{fleet:1}});g.start();stays(g);volley(g);assert(!g.s.fleets['1,0']);awards(g,[0,0,0,0]);
}
// Failed retreat destroys the remaining attacker, so the surviving defender qualifies.
{
 const g=fixture({d:{fleet:1}});g.start();stays(g);for(const coord of ['2,0','2,-1','1,-1','0,1','1,1'])g.s.fleets[coord]={2:{fleet:1}};g.s.fleets['0,0']={2:{fleet:1}};
 volley(g,'defensiveScreen','defensiveScreen');volley(g,'flankingManeuver','flankingManeuver');volley(g,'flankingManeuver','flankingManeuver');
 assert.match(g.s.lastCombat.outcome,/surviving ship was destroyed/);awards(g,[0,1,0,0]);
}
// Empty territory and a structure without enemy units cannot be farmed for Prestige.
for(const upgrade of [null,'starbase']){
 const g=fixture({a:{fleet:2},d:{}});g.s.planets['1,0']={owner:1,upgrade,upgradeLevel:1,cluster:0};g.start();finish(g);awards(g,[0,0,0,0]);
}
// A mixed force earns one point for the battle, not one per destroyed unit.
{
 const g=fixture({a:{fleet:3},d:{explorer:2,settler:1,fleet:1}});g.start();stays(g);finish(g);awards(g,[1,0,0,0]);
}
// Serializing after an escape or a secret commitment preserves eligibility exactly.
for(const escaped of [false,true]){
 const g=fixture({a:{fleet:3},d:escaped?{explorer:1,fleet:1}:{fleet:1}});g.s.players[1].resources.energy=1;g.start();
 if(escaped)choose(g,{type:'combat_escape',destination:'2,0',amount:1});choose(g,{type:'combat_tactic',tactic:'concentratedFire'});
 const resumed=fixture();Object.assign(resumed.s,plain(g.s));finish(g);finish(resumed);
 assert.deepEqual(plain(resumed.s.players.map(p=>p.combatVictories)),plain(g.s.players.map(p=>p.combatVictories)));
 assert.equal(resumed.s.players[0].combatVictories,1);assert.deepEqual(plain(resumed.s.lastCombat),plain(g.s.lastCombat));
}
// Existing archived games do not acquire the new scoring field in their replays.
{
 const c=vm.createContext({});vm.runInContext(read('crates/galactic-reach/rules/v16-adapter.js')+read('crates/galactic-reach/rules/replay-view.js')+read('crates/galactic-reach/rules/v16-app.js'),c);
 const archived=c.createGalacticReach({headless:true,random:()=>0});
 assert(archived.replayView().players.every(p=>!('combatVictories' in p)&&p.prestige===1));
}
// Reaching the table's target through combat waits for round end.
{
 const g=fixture({a:{fleet:2},d:{fleet:1}});g.s.victoryTarget=30;g.s.players[0].combatVictories=9;g.start();stays(g);finish(g);assert.equal(g.e.calculatePrestige(0),30);assert.equal(g.s.winner,null);g.finishRound();assert.equal(g.s.winner,0);
}
console.log('Combat Prestige: attacker/defender, Fleet-only scoring, two points per qualifying wipe, escaped Archaeologists, retreats/Jump, mutual loss, trapped destruction, no undefended-structure points, permanent totals, atomic continuation, reload/replay, and round-end victory passed.');
