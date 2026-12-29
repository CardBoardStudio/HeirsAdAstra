const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'../prototypes/galactic-reach',f),'utf8');
function game(){const c=vm.createContext({});let e,n=73;vm.runInContext(read('adapter.js')+read('app.js').replace('      clone, deckContents,','      chooseAiTerraform, maxBotUpgradeValue, maxBotTerraformValue, maxBotLate, maxBotWarehouse, maxBotDrawsDue, maxBotWantsDraw, maxBotOpeningCard, maxBotBankOverflow, aiBuyInvestment, aiWastedProduction, aiWantsRoom, runAiBuy, aiModuleAllocation, aiImmediateProtection, aiTargetCard, purchaseCost, aiIncome, resourceLimits, runAiOperation, chooseAiBuild, aiCardUtility, clone, deckContents,'),c);const real=c.createGalacticAdapter;c.createGalacticAdapter=p=>{e=p;return real(p);};const a=c.createGalacticReach({headless:true,maxbot:true,random:()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/2**32)});return {c,e,a,s:e.state};}
{
 const {e,a,s}=game(),p=s.players[2];assert.equal(p.name,'MaxBot');assert.equal(p.strategy,'maxbot');assert.equal(s.players.filter(p=>p.strategy==='maxbot').length,1);
 const restored=game().c.createGalacticReach({headless:true,resume:a.snapshotState()}).snapshotState().state;assert.equal(restored.players[2].name,'MaxBot');assert.equal(restored.players[2].strategy,'maxbot');
 assert(!e.maxBotLate(2));s.round=10;assert(e.maxBotLate(2));assert(!e.maxBotLate(1));s.round=1;s.players[1].cardPrestige=60;assert(e.maxBotLate(2));
}
{
 const {e,s}=game(),p=s.players[2];s.activePlayer=2;s.phase='operations';s.fleets={};s.players.forEach(p=>{p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];});
 p.resources={matter:20,energy:20,biomass:20,data:20};p.resourceLimits={matter:12,energy:12,biomass:12,data:12};
 const value=e.aiCardUtility(2,'foldedWarehouse');p.discard=[{id:'warehouse',key:'foldedWarehouse'}];assert(e.maxBotWarehouse(2));assert(value>e.aiCardUtility(2,'foldedWarehouse')+50,'Seek the first reusable warehouse, not duplicates');
 p.discard=[];p.hand=[{id:'warehouse',key:'foldedWarehouse'}];const before={...p.resourceLimits};e.runAiOperation();for(const r of e.RESOURCES)assert.equal(p.resourceLimits[r],before[r]+1);assert(p.inPlay.some(c=>c.id==='warehouse'));
}
{
 const {e,s}=game(),p=s.players[2];s.activePlayer=2;s.phase='operations';p.resources={matter:20,energy:20,biomass:20,data:20};p.resourceLimits={matter:12,energy:12,biomass:12,data:12};p.hand=[{id:'build',key:'construct',starter:true}];
 const home=s.clusters[2],yard=home.coords.find(c=>c!==home.center);Object.assign(s.planets[yard],{owner:2,upgrade:'starbase'});
 const colony=s.clusters[4];Object.assign(s.planets[colony.center],{owner:2,hasColony:true});s.fleets={};
 const build=e.chooseAiBuild(2);assert.equal(build.kind,'starbase');assert.equal(s.planets[build.coord].cluster,s.planets[colony.center].cluster,'Provide local defence production on the newly held world');
}
{
 // #maxbot: draw cards follow a schedule, and only once Data is produced.
 const {e,s}=game(),p=s.players[2];s.phase='buy';s.activePlayer=2;s.players.forEach(p=>{p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];});
 for(const planet of Object.values(s.planets))if(planet.owner===2){planet.harvester=false;planet.upgrade=null;}
 s.round=12;assert(e.maxBotDrawsDue(2)>=1);
 if(e.aiIncome(2).data<2)assert(!e.maxBotWantsDraw(2),'No draw card before Data is produced');
 assert(!e.maxBotOpeningCard(1,'ascendancyCodex'),'Other profiles keep their opening');
 assert(e.maxBotOpeningCard(2,'ascendancyCodex'),'A card that scores on every use needs no Shipyard first');
}
{
 // #maxbot: excess that production would waste is exchanged, never past a resource limit.
 const {e,s}=game(),p=s.players[2];s.phase='buy';s.activePlayer=2;const limits=e.resourceLimits(2);
 for(const r of e.RESOURCES)p.resources[r]=0;p.resources.matter=limits.matter;
 e.maxBotBankOverflow(2);assert.equal(p.resources.matter,limits.matter,'One wasted Matter is not worth an exchange');
 for(const planet of Object.values(s.planets).filter(x=>x.type==='matter'&&x.owner!==2).slice(0,3))planet.owner=2;assert(e.aiIncome(2).matter>=3);s.market=[];
 e.maxBotBankOverflow(2);assert(p.resources.matter<limits.matter,'Exchange Matter that would overflow');
 for(const r of e.RESOURCES)assert(p.resources[r]>=0&&p.resources[r]<=limits[r]);
}
{
 // #maxbot: a card with permanent Prestige keeps its whole price, even when a ship reserve no longer fits beside it.
 const {e,s}=game(),p=s.players[2];s.phase='operations';s.activePlayer=2;s.round=12;s.fleets={};s.players.forEach(p=>{p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];});
 const home=s.clusters[2];home.coords.forEach((c,i)=>Object.assign(s.planets[c],{owner:2,upgrade:i===1?'starbase':'harvester'}));
 p.resourceLimits={matter:4,energy:8,biomass:4,data:8};p.resources={matter:4,energy:8,biomass:4,data:8};
 for(const tier of Object.keys(s.marketDecks))s.marketDecks[tier]=[];s.market=[{id:'dyson',key:'dysonLattice'}];
 const world=s.clusters.find(c=>c.kind==='world'&&s.planets[c.center].owner===null);Object.assign(s.planets[world.center],{owner:2,originalFounder:2,hasColony:true});s.fleets[world.coords[1]]={0:{settler:0,explorer:0,fleet:2}};
 assert(e.aiImmediateProtection(2).energy>=2,'A ship reserve competes with the card');
 assert.equal(e.aiTargetCard(2).key,'dysonLattice');
 const cost=e.purchaseCost(p,'dysonLattice');let plan=e.aiBuyInvestment(2);assert.equal(plan.key,'dysonLattice');assert(!plan.saving);for(const r of e.RESOURCES)assert.equal(plan.cost[r]||0,cost[r]||0);
 // Two productions short: keep what is held toward it instead of spending it on routine builds.
 p.resources.energy=1;const income=e.aiIncome(2).energy;assert(income>0&&(cost.energy-1)/income<=3);
 plan=e.aiBuyInvestment(2);assert.equal(plan.key,'dysonLattice');assert(plan.saving);assert.equal(plan.cost.matter,4);assert.equal(plan.cost.energy,1);
}
{
 // #maxbot: buy a Capacity Module before production outgrows the limits, one unplayed module at a time.
 const {e,s}=game(),p=s.players[2];s.activePlayer=2;s.round=8;s.fleets={};s.market=[];for(const tier of Object.keys(s.marketDecks))s.marketDecks[tier]=[];
 s.players.forEach(p=>{p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];});p.resourceLimits={matter:4,energy:4,biomass:4,data:4};p.resources={matter:2,energy:2,biomass:2,data:2};
 s.clusters[2].coords.forEach((c,i)=>Object.assign(s.planets[c],{owner:2,upgrade:i===1?'starbase':null}));
 assert.equal(e.aiWastedProduction(2),0);assert(!e.aiWantsRoom(2),'No module while the limits hold production');
 const matter=Object.values(s.planets).filter(x=>x.type==='matter'&&x.owner!==2).slice(0,3);for(const planet of matter)Object.assign(planet,{owner:2,upgrade:'harvester'});
 assert(e.aiIncome(2).matter>=6);assert(e.aiWastedProduction(2)>=2);assert(e.aiWantsRoom(2));
 s.phase='operations';assert.equal(e.aiBuyInvestment(2).key,'capacityModule','Builds leave the module payment');
 s.phase='buy';const supply=s.capacitySupply;e.runAiBuy();assert.equal(s.capacitySupply,supply-1);assert(p.discard.some(c=>c.key==='capacityModule'));
 assert(!e.aiWantsRoom(2),'Play the first module before buying another');
}
{
 // #rival-cards: with no target price to reach, every rival splits a Capacity Module toward the largest shortfalls, not all on one resource.
 const {e,s}=game(),p=s.players[2];s.market=[];s.fleets={};
 for(const planet of Object.values(s.planets))if(planet.owner===2)planet.owner=null;
 for(const r of e.RESOURCES)for(const planet of Object.values(s.planets).filter(x=>x.type===r&&x.owner===null).slice(0,2))Object.assign(planet,{owner:2,upgrade:'harvester'});
 const income=e.aiIncome(2);for(const r of e.RESOURCES)assert.equal(income[r],income.matter);
 for(const strategy of ['maxbot','economy','expansion','militaryFocused']) {
  p.strategy=strategy;p.resources={matter:4,energy:4,biomass:4,data:4};p.resourceLimits={matter:4,energy:4,biomass:4,data:4};
  let a=e.aiModuleAllocation(2);for(const r of e.RESOURCES)assert.equal(a[r],1,`${strategy} splits evenly between equal shortfalls`);
  p.resourceLimits.data=16;a=e.aiModuleAllocation(2);assert.equal(a.data,0,`${strategy} adds no room where there is plenty`);assert(Math.max(...e.RESOURCES.map(r=>a[r]))<=2);
 }
}
{
 // #maxbot: with a Shipyard, Upgrade is bought before the starter upgrades; other profiles keep their order.
 const {e,s}=game(),p=s.players[2];s.phase='operations';s.activePlayer=2;s.round=5;s.fleets={};s.players.forEach(p=>{p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];});
 for(const tier of Object.keys(s.marketDecks))s.marketDecks[tier]=[];s.market=[{id:'up',key:'upgradeData'}];
 p.resourceLimits={matter:8,energy:8,biomass:8,data:8};p.resources={matter:8,energy:8,biomass:8,data:8};
 assert(!e.maxBotOpeningCard(2,'upgradeData'),'No Shipyard yet');
 s.clusters[2].coords.forEach((c,i)=>Object.assign(s.planets[c],{owner:2,upgrade:i===1?'starbase':s.planets[c].hasColony?null:'harvester'}));
 assert(e.maxBotOpeningCard(2,'upgradeData'));assert(!e.maxBotOpeningCard(1,'upgradeData'));
 assert.equal(e.aiBuyInvestment(2).key,'upgradeData');
 const first=e.maxBotUpgradeValue(2);p.discard=[{id:'held',key:'upgradeMatter'}];assert(e.maxBotUpgradeValue(2)<first,'A second copy gets what the first leaves');
 s.round=16;assert(e.maxBotUpgradeValue(2)<0,'Too late to play it');
}
{
 // #maxbot: a Terraform in hand is always played, and builds the ring around the home world until it is full.
 const {e,s}=game(),p=s.players[2];s.phase='operations';s.activePlayer=2;s.round=5;s.fleets={};s.players.forEach(p=>{p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];});
 const home=s.clusters[2],center=home.center.split(',').map(Number),far=key=>{const [q,r]=key.split(',').map(Number),x=q-center[0],y=r-center[1];return Math.max(Math.abs(x),Math.abs(y),Math.abs(x+y));};
 const early=e.maxBotTerraformValue(2);assert(early>0,'Building around home is worth a card early');
 let hexes=0;const rings=e.fullRings(2);
 while(e.fullRings(2)===rings) {
  assert(++hexes<=12);p.operations=0;s.activePlayer=2;p.hand=[{id:`terra${hexes}`,key:'terraformData'}];const site=e.chooseAiTerraform(2);assert(site);assert.equal(far(site.coord),2,'Beside the home world');
  assert(e.terraform(2,site.coord,site.resource,`terra${hexes}`));
 }
 p.hand=[];assert.equal(far(e.chooseAiTerraform(2).coord),3,'Then the ring after it');
 s.round=16;assert(e.maxBotTerraformValue(2)<0,'Too late to play it');
}
console.log('MaxBot: optional name/profile, saved identity, late scoring switch, reusable storage valuation/play, scheduled draw cards, overflow exchange, saving for permanent Prestige, storage before waste, even module splits, early Upgrades, Terraform around home and per-colony Shipyards passed.');
