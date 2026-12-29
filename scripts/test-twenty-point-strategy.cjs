const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8'),plain=x=>JSON.parse(JSON.stringify(x));
function game(){
 const c=vm.createContext({});let e,seed=1729,calls=0;
 let source=read('prototypes/galactic-reach/app.js').replace('      clone, deckContents,','      prestigeBreakdown, aiThreat, aiBattleEstimate, chooseAiMove, chooseAiBuild, aiManageStorage, clone, deckContents,');
 vm.runInContext(read('prototypes/galactic-reach/adapter.js')+source,c);const factory=c.createGalacticAdapter;c.createGalacticAdapter=x=>{e=x;return factory(x);};
 const a=c.createGalacticReach({headless:true,random:()=>{calls++;return ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);}});
 return {e,a,s:e.state,calls:()=>calls,fresh:()=>factory(e)};
}
{
 const {e,s}=game(),p=s.players[0];assert.equal(e.calculatePrestige(0),10);
 for(const c of s.clusters.slice(4,9))Object.assign(s.planets[c.center],{owner:0,hasColony:true});
 assert.equal(e.calculatePrestige(0),60);p.relicsExcavated=1;assert.equal(e.calculatePrestige(0),67);
 assert.deepEqual(plain(e.prestigeBreakdown(0)),{colonies:60,founded:6,joined:0,rings:0,upgrades:0,expansionBonus:0,relics:7,combat:0,cards:0,total:67});
 Object.assign(s.planets[s.clusters[4].center],{owner:1});assert.equal(e.calculatePrestige(0),57);
 p.combatVictories=3;assert.equal(e.calculatePrestige(0),72,'A qualifying decisive win scores 5');p.cardsPurchased=100;assert.equal(e.calculatePrestige(0),72);p.cardPrestige=6;assert.equal(e.calculatePrestige(0),78,'31.36 card Prestige counts; purchases alone still score nothing');p.cardPrestige=0;
}
{
 // Rules #capacity-module: a module always costs 1 of each; buying one raises nothing until it is played and stored.
 const {e,s,a}=game(),p=s.players[0];p.storageUpgrades=3;p.resourceLimits={matter:8,energy:8,biomass:8,data:8};
 for(let tier=1;tier<=3;tier++){
  s.phase='buy';s.activePlayer=0;
  p.resources=Object.fromEntries(e.RESOURCES.map(r=>[r,1]));
  assert.deepEqual(plain(e.storageUpgradeCost(0)),p.resources);
  assert(e.buyCapacity(0));assert.equal(p.storagePurchases,tier);assert.equal(e.playerCapacity(0),32+4*(tier-1));
  assert.deepEqual(plain(p.resources),{matter:0,energy:0,biomass:0,data:0});
  assert.equal(e.storageUpgradeCost(0).matter,1,'Neither bought nor stored modules raise the price');
  const module=p.discard.find(c=>c.key==='capacityModule');p.discard.splice(p.discard.indexOf(module),1);p.hand.push(module);
  s.phase='operations';s.activePlayer=0;assert(e.resolveHumanSpecial(module,e.ALL_CARDS.capacityModule,0,{matter:1,energy:1,biomass:1,data:1}));
  assert.equal(p.storage.length,tier);assert.equal(p.storage.at(-1).id,module.id);assert.deepEqual(plain(p.storage.at(-1).allocation),{matter:1,energy:1,biomass:1,data:1});
  assert.equal(e.playerCapacity(0),32+4*tier);
 }
 s.phase='buy';s.activePlayer=0;
 assert.deepEqual(plain(a.observe(0).players[0].storageUpgradeCost),{matter:1,energy:1,biomass:1,data:1});
 assert.equal(a.observe(0).players[0].storagePurchases,3);
 assert.equal(e.storageUpgradeCost(1).biomass,1,'Every faction pays 1 of each');
 p.resources={matter:1,energy:1,biomass:0,data:1};const before=JSON.stringify(s);assert(!e.buyCapacity(0));assert.equal(JSON.stringify(s),before);s.phase='operations';
 // The actual free relic effect, rather than a synthetic count increment.
 p.hand=[{id:'cradle',key:'foldedWarehouse'}];p.resources={matter:0,energy:0,biomass:0,data:0};
 const paid=p.storagePurchases,capacity=e.playerCapacity(0);e.resolveHumanSpecial(p.hand[0],e.ALL_CARDS.foldedWarehouse,0);
 assert.equal(p.storagePurchases,paid);assert.equal(e.playerCapacity(0),capacity+4);assert.equal(e.storageUpgradeCost(0).matter,1);
}
{
 const g=game(),{e,s}=g,p=s.players[1];p.strategy='military';p.hand=[{id:'move',key:'move',upgraded:true}];s.activePlayer=1;
 // Uploaded report: a lone Settler moved from -6,-1 next to two human Fleets at -8,0.
 s.fleets={'-6,-1':{1:{settler:1}},'-8,0':{0:{fleet:2}}};
 assert.equal(e.aiThreat(1,{settler:1},'-7,-1','-6,-1'),1);
 const before=JSON.stringify(s),calls=g.calls(),move=e.chooseAiMove(1,p.hand[0]);
 assert(move);assert.notEqual(move.destination,'-7,-1');assert(e.aiThreat(1,{settler:1},move.destination,move.source)<1);
 assert(g.fresh().legalActions(1).some(a=>a.type==='move'&&a.source===move.source&&a.destination===move.destination));
 assert.equal(JSON.stringify(s),before);assert.equal(g.calls(),calls,'Planning is deterministic and consumes no RNG');
 s.players[0].hand=[{id:'secret',key:'obeliskOfAnnihilation'}];s.players[0].deck.reverse();
 assert.deepEqual(plain(e.chooseAiMove(1,p.hand[0])),plain(move),'Enemy private cards do not affect planning');
}
{
 const {e,s}=game();s.players[1].strategy='military';s.fleets={'0,0':{1:{fleet:1}},'5,0':{1:{fleet:1}},'9,0':{0:{fleet:2}}};
 const m=e.chooseAiMove(1,{key:'move'});assert(m);assert(m.goal==='0,0'||m.goal==='5,0','Fleets rally or retreat toward allies');
 assert.equal(e.aiBattleEstimate({fleet:4},{fleet:2}).win,1);assert(e.aiBattleEstimate({fleet:2},{fleet:1}).win>.7);assert.equal(e.aiBattleEstimate({settler:1},{fleet:2}).win,0);
}
{
 const {e,s}=game(),p=s.players[1];p.strategy='maxbot';p.hand=[{id:'build',key:'construct'}];p.resources={matter:2,energy:1,biomass:1,data:1};
 const build=e.chooseAiBuild(1);assert.equal(build.kind,'harvester');assert.equal(s.planets[build.coord].type,'data','Opening invests in missing Data production');
}
const hashes=JSON.parse(read('scripts/twenty-point-strategy-archive-hashes.json'));
for(const [file,expected] of Object.entries(hashes)){
 let contents=read(file);if(file.endsWith('.rs'))contents=contents.slice(contents.indexOf('#[derive(Clone, Copy, Debug)]')).trim();
 assert.equal(crypto.createHash('sha256').update(contents).digest('hex'),expected,'Preserved '+file);
}
assert(read('prototypes/galactic-reach/table.js').includes("'galactic-reach/22.27':{format:22,path:'/galactic-reach/rules/22.27/'}"));
assert(!read('prototypes/galactic-reach/index.html').includes('extra point per pair'),'Point dialog help must follow the new scoring');
console.log('Twenty Point Strategy: weighted scoring, repeated fixed-price storage, free relic isolation, per-player prices, atomic rejection, report threat regression, private information, rallying, Data opening and frozen22.27/policy18 passed.');
