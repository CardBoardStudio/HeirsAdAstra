// Exercise the authoritative combat continuation and private transport, not a mock.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8'),plain=v=>JSON.parse(JSON.stringify(v));
const V30='crates/galactic-reach/rules/v30-', V37='crates/galactic-reach/rules/v37-';
// Rule checks below deal both sides an open hand, so a test can play any card; the draw has its own test.
function open(g,cards=3){const b=g.s.pendingCombat;if(b?.pile)for(const side of ['attacker','defender']){const hand={concentratedFire:cards,defensiveScreen:cards,flankingManeuver:cards};for(const c of g.s.players[b[side+'Id']].military)hand[c.key]=(hand[c.key]||0)+1;b.hands[side]=hand;b.drawn[side]={...hand};}}
function fixture({attacker=0,deal=true,a={fleet:1},d={fleet:1},tag=null,card=false,prefix='prototypes/galactic-reach/'}={}) {
  const c=vm.createContext({});vm.runInContext(read(prefix+'adapter.js')+read(prefix+'app.js'),c);
  let e,seed=1729,calls=0;const factory=c.createGalacticAdapter;c.createGalacticAdapter=x=>{e=x;return factory(x);};
  c.createGalacticReach({headless:true,random:()=>{calls++;return((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);}});
  const s=e.state,defender=attacker===0?1:0;
  s.planets={};s.fleets={'0,0':{[attacker]:{settler:0,explorer:0,fleet:0,...a}},'1,0':{[defender]:{settler:0,explorer:0,fleet:0,...d}}};s.activePlayer=attacker;s.phase='operations';s.turnStage='prep';
  for(const p of s.players){p.hand=[];p.resources={matter:0,energy:0,biomass:0,data:0};}
  if(card)s.players[attacker].hand=[{key:'move',id:'battle-move'}];
  return {e,s,attacker,defender,adapter:()=>factory(e),calls:()=>calls,start(){if(card){const adapter=factory(e);adapter.applyAction(attacker,adapter.legalActions(attacker).find(x=>x.type==='move'&&x.destination==='1,0'));}else assert(e.executeMove(attacker,'0,0','1,0',{tag,moveGroup:'all'}));if(deal)open(this);}};
}
function choose(g,action){assert(g.e.applyCombatAction(g.e.combatActor(),action));}
function stays(g){while(g.s.pendingCombat?.stage==='escape')choose(g,{type:'combat_stay'});}
function volley(g,a='concentratedFire',d='concentratedFire'){choose(g,{type:'combat_tactic',tactic:a});choose(g,{type:'combat_tactic',tactic:d});}
function finish(g){let n=0;while(g.s.pendingCombat){assert(n++<20);choose(g,g.e.combatActions(g.e.combatActor())[0]);}}
// Destroyers shield Settlers on both sides, and each card counts once per Destroyer.
{
 const g=fixture({a:{fleet:2,settler:1},d:{fleet:2,settler:1}});g.start();stays(g);volley(g,'concentratedFire','defensiveScreen');
 assert.deepEqual(plain(g.s.pendingCombat.volleys[0].attacker),{tactic:'concentratedFire',count:2,firing:2,hits:6,shields:8,pierce:false,first:false,damage:0});
 assert.deepEqual(plain(g.s.pendingCombat.volleys[0].defender),{tactic:'defensiveScreen',count:2,firing:2,hits:2,shields:0,pierce:false,first:false,damage:2});
 assert.equal(g.s.pendingCombat.attackerPieces.find(p=>p.type==='settler').damage,0);
 const saved=JSON.stringify(g.s),resumed=fixture();Object.assign(resumed.s,JSON.parse(saved));
 volley(resumed,'flankingManeuver','concentratedFire');
 assert(!resumed.s.pendingCombat,'Four hits left on the Destroyers, then one on the Settler');assert(!resumed.s.fleets['1,0'][0]);assert.equal(resumed.s.fleets['1,0'][1].fleet,2);
}
// Every card, from the numbers printed on it: what 2 attackers and 1 defender deal.
for(const [mine,theirs,out,back] of [
 ['concentratedFire','concentratedFire',6,3],['concentratedFire','defensiveScreen',2,1],['concentratedFire','flankingManeuver',6,0],
 ['flankingManeuver','defensiveScreen',12,1],['flankingManeuver','concentratedFire',0,3],['flankingManeuver','deflectorGrid',0,2],
 ['railBattery','defensiveScreen',6,1],['torpedoSpread','deflectorGrid',6,2],['deflectorGrid','novaBarrage',4,0],
 ['flakScreen','concentratedFire',6,0],['hardlightBulwark','torpedoSpread',6,0],['phaseLance','aegisLattice',8,0],
 ['novaBarrage','aegisLattice',6,0],['novaBarrage','concentratedFire',12,0],['novaBarrage','novaBarrage',12,6],['novaBarrage','phaseLance',12,4],
 ['aegisLattice','railBattery',12,0],['victoryDoctrine','flankingManeuver',10,0]]){
 const g=fixture({a:{fleet:2},d:{fleet:1}});
 [mine,theirs].forEach((key,seat)=>{g.s.players[seat].military=[{key,id:'x'+seat}].filter(c=>g.e.MARKET_CARDS[c.key]||c.key==='railBattery');});
 g.start();stays(g);volley(g,mine,theirs);const v=(g.s.pendingCombat||g.s.lastCombat).volleys[0];
 assert.deepEqual([v.attacker.damage,v.defender.damage],[out,back],`${mine} against ${theirs}`);
}
// Strikes first: ships it sinks do not fire, but the rival's block still counts in full.
{
 const g=fixture({a:{fleet:2},d:{fleet:3}});g.s.players[0].military=[{key:'novaBarrage',id:'nova'}];g.start();stays(g);volley(g,'novaBarrage','defensiveScreen');
 assert.deepEqual([g.s.pendingCombat.volleys[0].attacker.damage,g.s.pendingCombat.volleys[0].defender.damage],[0,3]);
 const h=fixture({a:{fleet:2},d:{fleet:5}});h.s.players[0].military=[{key:'novaBarrage',id:'nova'}];h.start();stays(h);volley(h,'novaBarrage','concentratedFire');
 const v=(h.s.pendingCombat||h.s.lastCombat).volleys[0];assert.equal(v.attacker.damage,12);assert.deepEqual([v.defender.count,v.defender.firing,v.defender.damage],[5,1,3]);
}
// The draw at the start is the only randomness; rejected commands and inspection are pure.
for(const attacker of [0,1]){
  const g=fixture({attacker,card:true});g.start();const rng=g.calls(),a=g.adapter();
  assert.equal(g.s.activePlayer,attacker);assert.equal(g.s.players[attacker].inPlay.filter(c=>c.id==='battle-move').length,1);
  assert(g.s.pendingMove);stays(g);
  for(const seat of [attacker,g.defender]){
    const before=JSON.stringify(g.s);a.observe(seat);g.e.combatView(seat);g.e.combatActions(seat);a.legalActions(a.activeSeat());assert.equal(JSON.stringify(g.s),before);
    assert(!g.e.applyCombatAction(seat,{type:'combat_tactic',tactic:'heavyBarrage'}));assert.equal(JSON.stringify(g.s),before);
  }
  choose(g,{type:'combat_tactic',tactic:'concentratedFire'});
  const second=g.e.combatView(g.defender),first=g.e.combatView(attacker);
  assert(second.sides.attacker.committed);assert(!('choice' in second.sides.attacker));assert(!('hand' in second.sides.attacker));assert.equal(second.sides.attacker.remaining,9);assert(!('available' in second.sides.attacker),'A rival never sees which cards you drew');assert.deepEqual(plain(second.sides.attacker.pile),{concentratedFire:2,defensiveScreen:2,flankingManeuver:2});assert.deepEqual(plain(second.sides.attacker.used),[]);
  assert.equal(first.sides.attacker.choice,'concentratedFire');assert.equal(g.s.pendingCombat.hands.attacker.concentratedFire,3,'No public decrement until reveal');
  const before=JSON.stringify(g.s);assert(!g.e.applyCombatAction(attacker,{type:'combat_tactic',tactic:'defensiveScreen'}));assert.equal(JSON.stringify(g.s),before);
  const view=a.observe(g.defender);assert.equal(view.combat.sides.attacker.choice,undefined);assert(!JSON.stringify(view).includes('commitments'));
  const fresh=g.adapter();assert(fresh.legalActions(g.defender).every(x=>x.type==='combat_tactic'));assert.throws(()=>fresh.applyAction(g.defender,{type:'pass'}),/Illegal action/);
  choose(g,{type:'combat_tactic',tactic:'defensiveScreen'});
  assert.deepEqual(plain(g.s.pendingCombat.volleys[0].attacker),{tactic:'concentratedFire',count:1,firing:1,hits:3,shields:4,pierce:false,first:false,damage:0});
  const other=a.privateState(g.defender).pendingCombat;assert.deepEqual(plain(other.hands.attacker),{hidden:8});assert(!other.drawn.attacker);assert(other.hands.defender.defensiveScreen);
  assert(!JSON.stringify(a.privateState(2).pendingCombat.hands).includes('concentratedFire'));
  assert.equal(g.s.pendingCombat.attackerPieces[0].damage,1);assert.equal(g.s.pendingCombat.defenderPieces[0].damage,0);
  assert.equal(g.calls(),rng,'Combat, inspection and rejection draw no random numbers');
  finish(g);assert.equal(g.s.activePlayer,(attacker+1)%4);assert(!g.s.pendingMove);assert.equal(g.s.players[attacker].inPlay.filter(c=>c.id==='battle-move').length,1);
  const after=JSON.stringify(g.s);assert(!g.e.applyCombatAction(g.defender,{type:'combat_tactic',tactic:'concentratedFire'}));assert.equal(JSON.stringify(g.s),after);
}
// Each volley accepts either side first, through the same authority shared tables use.
{
 const g=fixture(),a=g.adapter();g.start();stays(g);
 for(let index=0;index<3;index++){
  const first=index===1?g.attacker:g.defender,second=1-first;
  const firstTactics=a.legalActions(first),secondTactics=a.legalActions(second);
  assert(firstTactics.length&&secondTactics.length);
  assert.deepEqual(plain(a.legalActions(2)),[]);
  const tactic=firstTactics.find(x=>x.tactic===(index===2?'flankingManeuver':'defensiveScreen'));
  a.applyAction(first,tactic);
  assert.equal(g.s.pendingCombat.volleys.length,index);
  assert.deepEqual(plain(a.legalActions(first)),[]);
  assert.equal(a.privateState(second).pendingCombat.commitments[first===g.attacker?'attacker':'defender'],'hidden');
  a.applyAction(second,secondTactics.find(x=>x.tactic===tactic.tactic));
 }
 assert.equal(g.s.lastCombat.volleys.length,3);
}
// Simultaneous damage, and a battle that ends once nobody can deal a hit.
{
 const g=fixture();g.start();stays(g);volley(g);assert(!g.s.fleets['1,0'],'Both sink at once');assert.equal(g.s.lastCombat.volleys.length,1);
 assert.match(g.s.lastCombat.summary[0],/3 hits − 0 blocked = 3 damage/);
}
{
 const g=fixture({a:{explorer:1,settler:1},d:{settler:1}});g.start();assert(!g.s.pendingCombat,'Unarmed ships do not fight');assert.equal(g.s.lastCombat.volleys.length,0);
 assert.match(g.s.lastCombat.outcome,/retreated/);assert.equal(g.s.fleets['0,0'][0].settler,1);assert.equal(g.s.fleets['1,0'][1].settler,1);
}
// Three volleys with damage persisting; defenders hold and survivors repair next fight.
{
 const g=fixture();g.start();stays(g);volley(g,'defensiveScreen','defensiveScreen');volley(g,'flankingManeuver','flankingManeuver');volley(g,'concentratedFire','defensiveScreen');
 assert.equal(g.s.lastCombat.volleys.length,3);assert.equal(g.s.fleets['0,0'][0].fleet,1);assert.equal(g.s.fleets['1,0'][1].fleet,1);assert.match(g.s.lastCombat.outcome,/retreated/);
 g.start();assert.equal(g.s.pendingCombat.attackerPieces[0].damage,0);
}
// #military-deck: four cards from your own shuffled deck, a discard that comes back when it runs short.
{
 const g=fixture({deal:false,d:{fleet:5},a:{fleet:5}}),size=h=>Object.values(h).reduce((n,x)=>n+x,0),deck=['concentratedFire','concentratedFire','defensiveScreen','defensiveScreen','flankingManeuver','flankingManeuver'],seen=new Set();
 assert.deepEqual(plain(g.e.battleDeck(0)),deck);
 for(let n=0;n<40;n++){
  g.s.fleets={'0,0':{0:{settler:0,explorer:0,fleet:5}},'1,0':{1:{settler:0,explorer:0,fleet:5}}};
  const left=g.e.battlePile(0).length,discard=g.s.players[0].battleDiscard.length;assert.equal(left+discard,6);
  g.start();const b=g.s.pendingCombat;assert.equal(size(b.hands.attacker),4);assert.equal(size(b.hands.defender),4);
  assert.equal(size(b.pile.attacker),left<4?6:left,'Fewer than four left: everything is shuffled back in');
  for(const [key,count] of Object.entries(b.hands.attacker))assert(count<=b.pile.attacker[key]);
  seen.add(JSON.stringify(Object.entries(b.hands.attacker).sort()));
  const kept=g.s.players[0].battleDiscard.length;stays(g);finish(g);
  assert.equal(g.s.players[0].battleDiscard.length,kept+g.s.lastCombat.volleys.length,'Only cards you played leave the deck');
 }
 assert(seen.size>4,'Hands differ from battle to battle');
}
// Actual destruction when every retreat is unsafe or full; preferred origin capacity checked.
{
 const g=fixture();g.start();stays(g);for(const coord of ['2,0','2,-1','1,-1','0,1','1,1'])g.s.fleets[coord]={2:{fleet:1}};g.s.fleets['0,0']={2:{fleet:1}};
 volley(g,'defensiveScreen','defensiveScreen');volley(g,'flankingManeuver','flankingManeuver');volley(g,'flankingManeuver','flankingManeuver');assert(!g.s.fleets['1,0'][0]);assert.equal(g.s.fleets['0,0'][2].fleet,1);assert.match(g.s.lastCombat.outcome,/surviving ship was destroyed/);
}
// Civilians have 1 hull on either side and deal nothing.
{
 const g=fixture({a:{settler:1},d:{fleet:1}});g.start();assert.equal(g.s.pendingCombat.attackerPieces[0].hull,1);stays(g);volley(g);assert(!g.s.fleets['1,0'][0]);assert.equal(g.s.lastCombat.volleys[0].attacker.damage,0);
 const f=fixture({d:{settler:1}});f.start();assert.equal(f.s.pendingCombat.defenderPieces[0].hull,1);stays(f);volley(f);assert.equal(f.s.fleets['1,0'][0].fleet,1);assert(!f.s.fleets['1,0'][1]);
}
// Paid escape subsets, mixed units, capacity and legal destination/cost validation.
{
 const g=fixture({a:{fleet:1,explorer:2}});g.s.players[0].resources.energy=1;g.s.fleets['2,0']={0:{fleet:4}};g.start();
 const legal=g.e.combatActions(0);assert(legal.some(x=>x.type==='combat_escape'&&x.destination==='2,0'&&x.amount===1));assert(!legal.some(x=>x.amount===2));
 const before=JSON.stringify(g.s);for(const action of [{type:'combat_escape',destination:'9,9',amount:1},{type:'combat_escape',destination:'2,0',amount:2},{type:'combat_escape',destination:'2,0',amount:1,extra:1}])assert(!g.e.applyCombatAction(0,action));assert.equal(JSON.stringify(g.s),before);
 choose(g,{type:'combat_escape',destination:'2,0',amount:1});assert.equal(g.s.players[0].resources.energy,0);assert.equal(g.s.fleets['2,0'][0].explorer,1);assert.equal(g.s.fleets['1,0'][0].explorer,1);assert.equal(g.s.pendingCombat.attackerPieces.length,2);finish(g);
}
{
 const g=fixture({d:{explorer:2}});g.s.players[1].resources.energy=2;g.start();assert.equal(g.e.combatActor(),1);choose(g,{type:'combat_escape',destination:'2,0',amount:2});assert(!g.s.pendingCombat);assert.equal(g.s.lastCombat.volleys.length,0);assert.match(g.s.lastCombat.outcome,/won the battle/);assert.equal(g.s.fleets['2,0'][1].explorer,2);
}
// No-choice escapes advance in the authoritative engine, including when the other side can escape.
for(const reason of ['fleets','no-energy','blocked']) {
 const g=fixture({a:reason==='fleets'?{fleet:1}:{fleet:1,explorer:1}});
 if(reason==='blocked') {g.s.players[0].resources.energy=1;for(const at of ['2,0','2,-1','1,-1','0,0','0,1','1,1'])g.s.fleets[at]={2:{fleet:1}};g.s.fleets['0,0']={0:{fleet:1,explorer:1},2:{fleet:1}};}
 g.start();assert.equal(g.s.pendingCombat.stage,'tactic',reason);assert(g.e.combatActions(0).every(a=>a.type==='combat_tactic'));
 const before=JSON.stringify(g.s);assert(!g.e.applyCombatAction(0,{type:'combat_stay'}));assert.equal(JSON.stringify(g.s),before);
}
{
 const g=fixture({a:{fleet:1},d:{fleet:1,explorer:1}});g.s.players[1].resources.energy=1;g.start();
 assert.equal(g.s.pendingCombat.stage,'escape');assert.equal(g.e.combatActor(),1);assert(g.s.pendingCombat.escapeDone.attacker);choose(g,{type:'combat_stay'});assert.equal(g.s.pendingCombat.stage,'tactic');
}
// Relic/regular reactions and Fleet-only offensive bonuses are consumed at reveal.
// Targeting Algorithms and Ablative Plating left the market in 31.36; they remain in the 30.35 archive.
for(const [key,bonus,shield,prefix] of [['targetingAlgorithms',2,0,V30],['warSongOfHollowStars',4,0,V37],['aegisOfSilentArchitects',1,4,V37],['ablativePlating',1,2,V30]]){
 const g=fixture({prefix});g.s.players[0].hand=[{key,id:'reaction'}];g.start();stays(g);choose(g,{type:'combat_tactic',tactic:'concentratedFire'});assert(g.s.players[0].hand.length);choose(g,{type:'combat_tactic',tactic:'concentratedFire'});
 assert.equal(g.s.pendingCombat?.volleys[0].attacker.bonus ?? g.s.lastCombat.volleys[0].attacker.bonus,bonus);assert.equal((g.s.pendingCombat||g.s.lastCombat).volleys[0].attacker.shields,shield);assert(g.s.players[0].inPlay.some(c=>c.id==='reaction'));
}
for(const [units,bonus] of [[{settler:1},1],[{fleet:1},3]]){
 const g=fixture({a:units,tag:'alienAssault',prefix:V37});g.s.players[0].hand=[{key:'warSongOfHollowStars',id:'song'}];g.start();stays(g);volley(g);const battle=g.s.pendingCombat||g.s.lastCombat;
 assert.equal(battle.volleys[0].attacker.bonus,bonus+(units.fleet?3:0));assert.equal(g.s.players[0].hand.some(c=>c.id==='song'),!units.fleet);
}
// Salvage caps both sides automatically and completes the original move once.
{
 const g=fixture({card:true,prefix:V30});for(const seat of [0,1]){g.s.players[seat].hand.push({key:'salvageCrews',id:`salvage${seat}`});g.s.players[seat].resources.matter=4;}g.start();stays(g);volley(g);volley(g);
 assert.equal(g.s.activePlayer,1);assert(!g.s.pendingMove);assert.equal(g.adapter().activeSeat(),1);assert.equal(g.s.players[0].resources.matter,4);assert.equal(g.s.players[1].resources.matter,4);assert.equal(g.s.players[0].inPlay.filter(c=>c.id==='battle-move').length,1);
}
// A JSON roundtrip resumes escape, a hidden commitment, and later damaged volleys.
for(const stage of ['escape','committed','later']){
 const g=fixture({card:true,a:{fleet:1,explorer:1}});g.s.players[0].resources.energy=1;g.start();if(stage!=='escape'){stays(g);choose(g,{type:'combat_tactic',tactic:'defensiveScreen'});}if(stage==='later'){choose(g,{type:'combat_tactic',tactic:'defensiveScreen'});volley(g,'concentratedFire','defensiveScreen');}
 const saved=JSON.stringify(g.s),resumed=fixture();Object.assign(resumed.s,JSON.parse(saved));const a=resumed.adapter();assert.equal(a.activeSeat(),g.e.combatActor());assert.deepEqual(plain(a.observe(a.activeSeat())),plain(g.adapter().observe(g.e.combatActor())));finish(resumed);assert.equal(resumed.s.activePlayer,1);assert.equal(resumed.s.players[0].inPlay.filter(c=>c.id==='battle-move').length,1);
}
// Fire beats Flank, Screen beats Fire, Flank beats Screen: no opening card is safe between equals.
{
 const beats={concentratedFire:'flankingManeuver',defensiveScreen:'concentratedFire',flankingManeuver:'defensiveScreen'};
 for(const [winner,loser] of Object.entries(beats)){const g=fixture({a:{fleet:2},d:{fleet:2}});g.start();stays(g);volley(g,winner,loser);const v=(g.s.pendingCombat||g.s.lastCombat).volleys[0];assert(v.attacker.damage>v.defender.damage,`${winner} beats ${loser}`);}
}
// Emergency Jump keeps its explicit condition; Overdrive suppresses early Jump,
// but the compulsory third-volley retreat still applies.
for(const tag of [null,'overdrive']){
 const g=fixture({d:{fleet:2},tag,prefix:V30});g.s.players[0].hand=[{key:'emergencyJump',id:'jump'}];g.start();stays(g);volley(g,'defensiveScreen','defensiveScreen');
 if(tag===null){assert(!g.s.pendingCombat);assert.match(g.s.lastCombat.summary.join(' '),/Emergency Jump/);assert(g.s.players[0].inPlay.some(c=>c.id==='jump'));}
 else{assert(g.s.pendingCombat);assert(g.s.players[0].hand.some(c=>c.id==='jump'));}
}
// Bought military cards join the deck you draw from (rules #military-deck).
{
 const g=fixture({deal:false,a:{fleet:2},d:{fleet:2}});g.s.players[0].military=[{key:'railBattery',id:'rail-1'},{key:'railBattery',id:'rail-2'},{key:'phaseLance',id:'lance',availableRound:g.s.round+1}];g.start();
 assert.deepEqual(plain(g.s.pendingCombat.pile.attacker),{concentratedFire:2,defensiveScreen:2,flankingManeuver:2,railBattery:2},'A card bought this round waits for the next');
 assert(!('railBattery' in g.s.pendingCombat.pile.defender));finish(g);assert.equal(g.s.players[0].military.length,3,'Military cards are reused, never spent');
}
{
 const g=fixture();g.s.players[0].military=[{key:'phaseLance',id:'lance'}];g.start();stays(g);volley(g,'phaseLance','defensiveScreen');
 const v=(g.s.pendingCombat||g.s.lastCombat).volleys[0].attacker;assert.deepEqual(plain(v),{tactic:'phaseLance',count:1,firing:1,hits:4,shields:4,pierce:true,first:true,damage:4},'Phase Lance ignores the Screen');
}
{
 // Victory Doctrine adds 10 Prestige only on a decisive win; surviving tactics grant no resource loot.
 const g=fixture({a:{fleet:2},d:{fleet:1}});g.s.players[0].resourceLimits={matter:10,energy:10,biomass:10,data:10};
 g.s.players[0].military=[{key:'railBattery',id:'marines'},{key:'victoryDoctrine',id:'doctrine'}];g.start();stays(g);
 volley(g,'victoryDoctrine','defensiveScreen');if(g.s.pendingCombat)volley(g,'railBattery','defensiveScreen');finish(g);
 assert.equal(g.s.lastCombat.prestigeWinner,0);assert.equal(g.s.players[0].combatVictories,1);assert.equal(g.s.players[0].cardPrestige,10);
 assert.equal(g.e.calculatePrestige(0),15,'Qualifying combat 5 + Victory Doctrine 10 (the fixture has no Colony)');
}
{
 const g=fixture({d:{fleet:2}});g.s.players[0].military=[{key:'victoryDoctrine',id:'doctrine'}];g.s.players[0].resourceLimits={matter:10,energy:10,biomass:10,data:10};
 g.s.players[0].military.push({key:'railBattery',id:'marines'});g.start();stays(g);volley(g,'victoryDoctrine','concentratedFire');finish(g);
 assert.equal(g.s.players[0].cardPrestige||0,0,'No decisive win, no Victory Doctrine Prestige');assert.equal(g.s.players[0].resources.matter,0);assert.equal(g.s.players[0].resources.data,0,'Military tactics grant no resource loot after a defeat');
}
// Civilian-only victories never score, including with a Shipyard or an unrelated
// enemy Fleet elsewhere. Reloading a committed Doctrine preserves that rule.
for(const unit of ['settler','explorer'])for(const yard of [false,true]){
 const g=fixture({a:{fleet:3},d:{[unit]:1}});
 g.s.fleets['5,0']={1:{fleet:1}};
 if(yard)g.s.planets['1,0']={owner:1,upgrade:'starbase',upgradeLevel:1,cluster:0};
 g.s.players[0].military=[{key:'victoryDoctrine',id:'doctrine'}];
 g.start();stays(g);choose(g,{type:'combat_tactic',tactic:'victoryDoctrine'});
 const restored=fixture();Object.assign(restored.s,plain(g.s));finish(g);finish(restored);
 for(const match of [g,restored]){
  assert.equal(match.s.lastCombat.prestigeWinner,null);
  assert.equal(match.s.players[0].combatVictories,0);
  assert.equal(match.s.players[0].cardPrestige||0,0);
  assert.equal(match.e.calculatePrestige(0),0);
 }
 assert.deepEqual(plain(restored.s.lastCombat),plain(g.s.lastCombat));
}
{
 const g=fixture({a:{fleet:1},d:{fleet:3}});
 g.s.players[1].military=[{key:'victoryDoctrine',id:'defender-doctrine'}];
 g.start();stays(g);volley(g,'concentratedFire','victoryDoctrine');finish(g);
 assert.equal(g.s.lastCombat.prestigeWinner,1);
 assert.equal(g.s.players[1].combatVictories,1);
 assert.equal(g.s.players[1].cardPrestige,10);
 assert.equal(g.e.calculatePrestige(1),15,'Defender earns combat 5 plus Doctrine 10');
}
// A defending structure remains after all Explorers escape, so battle continues.
{
 const g=fixture({d:{explorer:1}});g.s.planets['1,0']={owner:1,upgrade:'starbase',upgradeLevel:1,cluster:0};g.s.players[1].resources.energy=1;g.start();assert.equal(g.e.combatActor(),1);choose(g,{type:'combat_escape',destination:'2,0',amount:1});assert(g.s.pendingCombat);assert.equal(g.s.pendingCombat.defenderPieces[0].type,'starbase');assert.equal(g.s.pendingCombat.stage,'tactic');
}
// Rules #building: enemy ships attack a Shipyard built on their hex at once, and it defends
// with the builder's units there; the Construct completes once the battle is over.
for(const defended of [false,true]){
 const g=fixture({a:{},d:{fleet:1}}),s=g.s;
 s.planets['1,0']={name:'Test',type:'planet',owner:0,hasColony:false,upgrade:null,upgradeLevel:0,cluster:0};
 if(defended)s.fleets['1,0'][0]={settler:0,explorer:0,fleet:1};
 s.players[0].hand=[{key:'construct',id:'yard-construct',starter:true}];s.players[0].resources={matter:2,energy:2,biomass:0,data:1};
 const a=g.adapter();a.applyAction(0,a.legalActions(0).find(x=>x.type==='build'&&x.coord==='1,0'&&x.kind==='starbase'));
 const b=s.pendingCombat;assert(b,'Building the Shipyard starts a battle');
 assert.deepEqual([b.attackerId,b.defenderId,b.origin],[1,0,'1,0'],'The enemy Fleet attacks from the hex');
 assert.deepEqual(plain(b.defenderPieces.map(p=>p.type)),defended?['fleet','starbase']:['starbase']);
 assert.equal(s.pendingBuildOrder?.playerId,0,'The Construct waits for the battle');
 const yard=b.defenderPieces.find(p=>p.type==='starbase');
 assert.deepEqual([yard.power,yard.hull],[1,3],'The stationary Shipyard fights as one Destroyer');open(g);
 stays(g);
 if(defended)volley(g);
 else {
  volley(g,'concentratedFire','defensiveScreen');assert.equal(yard.damage,0);volley(g,'defensiveScreen','defensiveScreen');
  volley(g,'concentratedFire','concentratedFire');
 }
 assert(!s.pendingCombat);assert.equal(s.lastCombat.attackerId,1);
 if(defended){
  assert.equal(s.planets['1,0'].upgrade,'starbase');assert.equal(s.planets['1,0'].owner,0);
  assert(!s.fleets['1,0']?.[1],'Two Fire cards at once destroy the attacking Destroyer');assert.equal(s.lastCombat.prestigeWinner,0);
 } else {
  assert.equal(s.planets['1,0'].upgrade,null,'Three hits destroy the Shipyard');assert.equal(s.planets['1,0'].owner,null);
  assert(!s.fleets['1,0']?.[1],'The final volley also destroys the attacker');assert.equal(s.lastCombat.prestigeWinner,null);
 }
 assert.equal(s.activePlayer,0,'The turn goes on');assert(!s.pendingBuildOrder);
 assert(s.players[0].inPlay.some(c=>c.id==='yard-construct'));
}
// Old14.19 assets are a byte-for-byte archive of the previous release.
const archived14Hashes={"app.js": "3d47c5cfb623a84781790ce8586bfba852eca308f360e0ecce959a5556d6aace", "adapter.js": "711b6584e86520b6c816a37d46df315386a84d09d3bbaf18d2691ad0d7662cd2", "index.html": "6e793ede4cdb28217e6ef8e940591a11c074b1a35e8bf6c8d1b7eafba00e1979", "styles.css": "da5262231b48446f5dc22cb55502ceaed6c764d2095d06a33fd29a88c9fe0004", "rulebook.html": "234c8050203b68327aae8270893bc7938700bc900564e12b8888f70f43df3c8b", "rulebook.css": "c89d7ff15fc902e2dda07d2ef54213e9ec09796a736c596dbc411c12fa5c1e5b", "replay.js": "b7b14140bd6c87aa41d73e2fa26d3f4c43b10168137f66afb7b7935428952c95"};
for(const [asset,hash] of Object.entries(archived14Hashes))assert.equal(require('node:crypto').createHash('sha256').update(read(`crates/galactic-reach/rules/v14-${asset}`)).digest('hex'),hash);
console.log('Tactical combat: fixed hands/no RNG, secret commitments, exhaustion, simultaneous damage, roles, paid escapes, trapped retreat, reactions, overflow, one move completion, reload continuation, Shipyards built beside enemy ships, and14.19 archive passed.');
