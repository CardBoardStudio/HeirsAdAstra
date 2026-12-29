const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),plain=x=>JSON.parse(JSON.stringify(x));
function game(strategy='economy') {
  const c=vm.createContext({});let e,seed=83,calls=0;
  const source=fs.readFileSync(process.env.GR_BOT_POLICY_SOURCE||path.join(root,'prototypes/galactic-reach/app.js'),'utf8')
    .replace('      clone, deckContents,','      aiBuyInvestment, chooseAiBuild, aiImmediateProtection, aiManageStorage, clone, deckContents,');
  vm.runInContext(fs.readFileSync(path.join(root,'prototypes/galactic-reach/adapter.js'),'utf8')+source,c);
  const factory=c.createGalacticAdapter;c.createGalacticAdapter=port=>{e=port;return factory(port);};
  c.createGalacticReach({headless:true,browserPolicy:true,random:()=>{calls++;return ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);}});
  const s=e.state,p=s.players[1],home=s.clusters[1],yard=home.coords.find(at=>s.planets[at].type==='energy');
  s.round=9;s.activePlayer=1;s.phase='operations';s.fleets={};
  s.players.forEach(p=>{p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];});p.strategy=strategy;
  for(const at of home.coords.slice(1))Object.assign(s.planets[at],{owner:1,upgrade:at===yard?'starbase':'harvester'});
  const extraEnergy=Object.values(s.planets).find(tile=>tile.owner===null&&tile.type==='energy');
  Object.assign(extraEnergy,{owner:1,upgrade:'harvester'});
  p.resources={matter:2,energy:4,biomass:3,data:2};p.resourceLimits={matter:4,energy:8,biomass:4,data:4};
  p.hand=[{id:'construct',key:'construct',starter:true,upgraded:true,level:2}];
  p.deck=[{id:'move',key:'move',starter:true},{id:'another',key:'construct',starter:true}];
  s.market=[{id:'dyson',key:'dysonLattice'}];
  return {e,s,p,home,yard,calls:()=>calls};
}
test('Partial Dyson payment survives routine builds, upgrades and storage, then buys at the real price',()=>{
  const g=game(),plan=g.e.aiBuyInvestment(1);
  assert.equal(plan?.key,'dysonLattice');assert.equal(plan.saving,true);
  assert.deepEqual(plain(plan.cost),{matter:2,energy:4,biomass:0,data:2});
  assert.equal(g.e.chooseAiBuild(1),null,'Routine commissions must leave held payment intact');
  g.s.phase='buy';assert.equal(g.e.aiManageStorage(1),false,'Optional modules cannot spend partial savings');
  g.e.runAiBuy();assert(g.p.resources.matter>=2&&g.p.resources.energy>=4&&g.p.resources.data>=2);
  assert(!g.p.discard.some(c=>c.id==='dyson'),'Forecast production cannot buy early');
  g.s.phase='buy';g.s.activePlayer=1;g.p.resources={matter:4,energy:8,biomass:0,data:2};g.e.runAiBuy();
  assert.equal(g.p.cardPrestige,15);assert(g.p.discard.some(c=>c.id==='dyson'));
  assert.deepEqual(plain(g.p.resources),{matter:0,energy:0,biomass:0,data:0});
});
test('Savings expire with the offer, insufficient income, missing capacity, empty stock or closing horizon',()=>{
  for(const kind of ['offer','income','capacity','stock','horizon']) {
    const g=game();
    if(kind==='offer')g.s.market=[];
    if(kind==='income')for(const [at,tile] of Object.entries(g.s.planets))if(at!==g.yard&&tile.upgrade==='harvester')Object.assign(tile,{owner:null,upgrade:null});
    if(kind==='capacity'){g.p.resourceLimits.energy=4;g.s.capacitySupply=0;}
    if(kind==='stock')g.p.resources={matter:0,energy:0,biomass:0,data:0};
    if(kind==='horizon')g.s.players[0].cardPrestige=90;
    assert.equal(g.e.aiBuyInvestment(1),null,kind);
  }
});
test('A delayed draw needs more time than an immediate purchase reward',()=>{
  const g=game();g.s.players[0].cardPrestige=77;
  g.s.market=[{id:'nexus',key:'commandNexus'}];g.p.resources={matter:0,energy:2,biomass:0,data:5};g.p.resourceLimits.data=8;
  assert.equal(g.e.aiBuyInvestment(1),null,'No room to draw a new discard-pile purchase before the forecast finish');
});
test('Free builds and real urgent defence take precedence without inventing payment',()=>{
  const g=game();g.p.hand=[{id:'world',key:'worldEngine'}];g.p.deck.push({id:'established',key:'construct',starter:true,upgraded:true,level:2});
  assert.equal(g.e.chooseAiBuild(1)?.discount,'free');
  g.p.hand=[{id:'construct',key:'construct',starter:true,upgraded:true,level:2}];
  // A home world cannot be captured (rules #home-worlds), so the threatened Colony is another.
  const world=g.s.clusters.find(w=>w.kind==='world'&&g.s.planets[w.center].owner===null);
  Object.assign(g.s.planets[world.center],{owner:1,originalFounder:1,hasColony:true});
  Object.assign(g.s.planets[world.coords[6]],{owner:1,upgrade:'starbase'});
  g.s.fleets[world.coords[1]]={0:{fleet:2}};
  const defence=g.e.chooseAiBuild(1);assert.equal(defence?.kind,'fleet');assert(defence.urgent);
});
test('Ready Colony still uses its real payment ahead of savings',()=>{
  const g=game(),world=g.s.clusters.find(w=>w.kind==='world'&&g.s.planets[w.center].owner===null);
  g.p.hand.push({id:'colony',key:'colonize'});g.s.fleets[world.center]={1:{settler:1}};
  g.e.runAiOperation();assert.equal(g.s.planets[world.center].owner,1);assert.equal(g.p.resources.biomass,0);
});
test('Trade goals cannot spend held savings on lesser market cards or routine construction',()=>{
  const g=game();g.s.market.push({id:'extra-exchange',key:'exchangeProtocol'});
  for(let n=0;n<3;n++)g.p.deck.push({id:'owned-exchange-'+n,key:'exchangeProtocol'});
  g.p.resources.energy=6;
  const before=JSON.stringify(g.s),calls=g.calls(),plan=g.e.aiBuyInvestment(1);assert(plan.saving);
  for(const goal of g.e.aiTradeGoals(1).filter(x=>x.kind==='build'||x.kind==='market'&&x.key!=='dysonLattice'))assert(goal.keep.energy>=6);
  assert.equal(JSON.stringify(g.s),before);assert.equal(g.calls(),calls);
});
test('Savings ignore enemy private cards and order within owned piles',()=>{
  const g=game(),plan=plain(g.e.aiBuyInvestment(1)),build=plain(g.e.chooseAiBuild(1));
  g.p.deck.reverse();g.s.players[0].hand=[{id:'secret',key:'ascendancyCodex'}];g.s.players[0].deck.reverse();
  assert.deepEqual(plain(g.e.aiBuyInvestment(1)),plan);assert.deepEqual(plain(g.e.chooseAiBuild(1)),build);
});
test('Military Focused keeps its opening and does not save for unrelated Prestige',()=>{
  const g=game('militaryFocused');assert.equal(g.e.aiBuyInvestment(1),null);
  const forward=g.s.clusters.find(w=>w.kind==='world'&&g.s.planets[w.center].owner===null);
  Object.assign(g.s.planets[forward.center],{owner:1,originalFounder:1,hasColony:true});
  assert.equal(g.e.aiBuyInvestment(1),null);
});
