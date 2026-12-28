// Actual browser controls for the new relic actions; no production APIs are written.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http'),assert=require('node:assert/strict');
const {launch,findChrome}=require('./check-viewport-fit.cjs');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'prototypes/galactic-reach'),app=fs.readFileSync(path.join(dir,'app.js'),'utf8'),adapter=fs.readFileSync(path.join(dir,'adapter.js'),'utf8');
const saveKey=`galactic-reach-save-v${app.match(/const SAVE_FORMAT_VERSION = (\d+)/)[1]}`;
const plain=x=>JSON.parse(JSON.stringify(x));let serial=0;const card=key=>({key,id:`ui-relic-${serial++}`});
function game(){const c=vm.createContext({});vm.runInContext(adapter+app,c);let e,n=4;const create=c.createGalacticAdapter;c.createGalacticAdapter=p=>{e=p;return create(p);};c.createGalacticReach({headless:true,random:()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/2**32)});const s=e.state;s.phase='operations';s.activePlayer=0;s.turnStage='prep';s.pendingCombat=null;s.fleets={};for(const p of s.players){p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];p.passed=false;}return {e,s,p:s.players[0]};}
// Deals these battle cards to a side, in place of the ones it drew.
function dealBattle(s, side, keys) {
  const hand = {}; for (const key of keys) hand[key] = (hand[key] || 0) + 1;
  s.pendingCombat.hands[side] = hand; s.pendingCombat.drawn[side] = { ...hand };
}
function fixture(kind){const g=game(),{s,p,e}=g;
 if(kind==='phoenix-attacker'||kind==='phoenix-defender'){
  const attacker=kind==='phoenix-attacker'?0:1,defender=1-attacker,at=s.clusters[4].center;
  p.hand=[card('phoenixCrucible')];s.activePlayer=attacker;
  const home=s.clusters.find(c=>s.planets[c.center].owner===0),yards=home.coords.slice(1,4);
  for(const yard of yards)Object.assign(s.planets[yard],{owner:0,upgrade:'starbase',hasColony:false});
  s.fleets[yards[1]]={0:{fleet:4,settler:0,explorer:0}};
  s.fleets[yards[2]]={1:{fleet:1,settler:0,explorer:0}};
  s.fleets[at]={0:{fleet:3,settler:1,explorer:0},1:{fleet:5,settler:0,explorer:0}};
  e.executeMove(attacker,at,at,{units:s.fleets[at][attacker],moveGroup:'ships'});
  for(const side of ['attacker','defender'])dealBattle(s,side,['concentratedFire','concentratedFire','defensiveScreen','defensiveScreen']);
  let guard=0;while(s.pendingCombat&&s.pendingCombat.stage!=='aftermath'&&guard++<12){
   const seat=e.combatActor(),actions=e.combatActions(seat);
   e.applyCombatAction(seat,actions.find(a=>a.type==='combat_tactic')||actions.find(a=>a.type==='combat_stay')||actions.find(a=>a.type==='combat_continue'));
  }
  assert.equal(s.pendingCombat?.stage,'aftermath');assert.equal(e.combatActor(),0);
 }
 if(kind==='gravity'){
  p.hand=[card('gravityScepter')];
  for(const at of ['0,0','2,0'])if(s.planets[at])Object.assign(s.planets[at],{owner:null,hasColony:false,upgrade:null});
  s.fleets['0,0']={1:{settler:2,explorer:3,fleet:5}};
 }
 if(kind==='worldseed'){p.hand=[card('worldseed')];p.resources.biomass=3;const blocked=s.clusters.find(c=>c.kind==='world'&&s.planets[c.center].owner===null).center;s.fleets[blocked]={1:{fleet:1,explorer:0,settler:0}};}
 if(kind==='choose-reward'){
  const at=Object.keys(s.planets).find(coord=>s.planets[coord].special==='relic');
  s.clusters[s.planets[at].cluster].scannedBy=[0];
  s.fleets[at]={0:{settler:0,explorer:1,fleet:0}};
  s.relicRow=['firstDawnEchoes','warSongOfHollowStars','oracleOfTheUnmade'].map(card);
  p.hand=[card('excavate')];p.resources={matter:0,energy:1,biomass:0,data:3};
  Object.assign(s,{selected:at,actionMode:'excavate',actionCardId:p.hand[0].id,turnStage:'action'});
 }
 if(kind==='board'){p.hand=[card('move'),card('construct')];}
 if(kind==='echoes'){p.hand=[card('firstDawnEchoes')];p.inPlay=[{...card('construct'),starter:true,upgraded:true,level:3},card('foldedWarehouse')];}
 if(kind==='keepers'){p.hand=[card('keepersArchive')];p.resources={matter:10,energy:10,biomass:10,data:10};p.resourceLimits={matter:20,energy:20,biomass:20,data:20};s.market=[card('worldEngine')];}
 if(kind==='reservoir'||kind==='reservoir-draft'){p.hand=[card('prismaticReservoir')];p.resourceLimits={matter:4,energy:4,biomass:4,data:8};p.resources={matter:0,energy:0,biomass:0,data:5};}
 if(kind==='reservoir-draft')s.pendingRelic={playerId:0,card:p.hand[0].id,limits:{matter:5,energy:4,biomass:4,data:7}};
 if(kind==='oracle'||kind==='oracle-empty'){
  p.hand=[card('oracleOfTheUnmade')];p.resources={matter:4,energy:4,biomass:4,data:4};p.resourceLimits={matter:4,energy:4,biomass:4,data:4};
  s.marketDecks=Object.fromEntries(e.MARKET_TIERS.map(tier=>[tier.id,Object.keys(e.MARKET_CARDS).filter(key=>e.marketTier(key)===tier.id&&(kind!=='oracle-empty'||key!=='signalRelay')).map(card)]));
  s.market=e.MARKET_TIERS.flatMap(tier=>Object.keys(e.MARKET_CARDS).filter(key=>e.marketTier(key)===tier.id).slice(0,3).map(card));
 }
 if(kind==='battle-five'||kind==='battle-many'){
  const at=s.clusters[4].center;s.activePlayer=1;p.hand=[];s.players[1].military=[card('deflectorGrid'),card('phaseLance')];
  const units=kind==='battle-many'?{settler:8,explorer:5,fleet:5}:{settler:0,explorer:0,fleet:5};
  s.fleets[at]={0:kind==='battle-many'?{...units}:{settler:1,explorer:0,fleet:0},1:{...units}};
  assert(e.executeMove(1,at,at,{units:{...units,explorer:0},moveGroup:'ships'}));
  assert(s.pendingCombat,'The battle fixture starts combat');
  for(const seat of [1,0])e.applyCombatAction(seat,{type:'combat_stay'});
  dealBattle(s,'attacker',['concentratedFire','defensiveScreen','deflectorGrid','phaseLance']);
  e.applyCombatAction(1,{type:'combat_tactic',tactic:'concentratedFire'});
 }
 if(kind==='tactics'||kind==='reinforce'){
  const at=s.clusters[4].center,source=s.clusters[0].center;Object.assign(s.planets[at],{owner:null,hasColony:false,upgrade:null});
  if(kind==='tactics'){
   p.hand=[card('warSongOfHollowStars'),card('theSilentHour')];s.fleets[at]={0:{fleet:3,explorer:0,settler:0},1:{fleet:3,explorer:0,settler:0}};
   e.executeMove(0,at,at,{units:{fleet:3,explorer:0,settler:0},moveGroup:'ships'});
   for(const seat of [0,1])e.applyCombatAction(seat,{type:'combat_stay'});
   for(const side of ['attacker','defender'])dealBattle(s,side,['concentratedFire','defensiveScreen','defensiveScreen','flankingManeuver']);
   for(const seat of [0,1])e.applyCombatAction(seat,{type:'combat_tactic',tactic:'defensiveScreen'});
  }else{
   p.hand=[card('horizonSail')];const near=Object.keys(s.planets).find(c=>c!==at&&Math.max(...c.split(',').map(Number).map(Math.abs))<2);
   s.activePlayer=1;s.fleets[at]={0:{fleet:1,explorer:0,settler:0},1:{fleet:3,explorer:0,settler:0}};s.fleets[near]={0:{fleet:2,explorer:0,settler:0}};
   e.executeMove(1,at,at,{units:{fleet:3,explorer:0,settler:0},moveGroup:'ships'});
   assert.equal(e.combatActor(),0);assert.equal(s.pendingCombat.stage,'opening');
  }
 }
 return plain(s);
}
// Every size runs every case. CHECK_SHARD=k/n keeps every nth size from the kth, so CI can run the
// sizes in n parallel jobs that together cover the whole list.
const SIZES=[[1280,720,false],[1440,900,false],[1024,768,true],[768,1024,true],[390,844,false],[844,390,true],[667,375,true]];
function shard(sizes){const [k,n]=(process.env.CHECK_SHARD||'1/1').split('/').map(Number);assert(Number.isInteger(k)&&Number.isInteger(n)&&k>=1&&k<=n,'CHECK_SHARD is k/n with 1 <= k <= n');return sizes.filter((_,i)=>i%n===k-1);}
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.webp':'image/webp','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');
 if(u.pathname.endsWith('/channel.js')){res.setHeader('content-type','text/javascript');res.end('globalThis.galacticReachChannel=null;');return;}
 let relative=u.pathname.replace(/^\/galactic-reach\/?/,'');if(!relative)relative='index.html';
 const file=path.resolve(dir,relative);if(!file.startsWith(dir+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
 res.setHeader('content-type',types[path.extname(file)]||'application/octet-stream');
 if(relative==='index.html'){
  let html=fs.readFileSync(file,'utf8').replace('<script src="channel.js">','<script>globalThis.drawingBoardTableBoot=true;</script><script src="channel.js">');
  html=html.replace('<script>globalThis.galacticReachLoading?.engineRan();</script>','$&<script>createGalacticReach({paused:()=>true});galacticReachLoading.ready();</script>');res.end(html);
 }else fs.createReadStream(file).pipe(res);
});
async function main(){const chrome=findChrome();assert(chrome,'Chrome is required');await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`,b=await launch(chrome);
 const evaluate=x=>b.evaluate(x),wait=x=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const poll=()=>{if(${x})resolve(true);else if(Date.now()-start>6000)reject(new Error('Relic UI did not settle'));else setTimeout(poll,30);};poll();})`);
 const saved=()=>evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(saveKey)}))`);
 const click=selector=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw new Error('Missing control '+${JSON.stringify(selector)});e.click();})()`);
 const pointer=async(selector,touch,clickCount=1)=>{const point=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw new Error('Missing enabled control '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);if(!e.contains(hit))throw new Error('Covered control '+${JSON.stringify(selector)}+' at '+JSON.stringify({x,y,hit:hit?.outerHTML.slice(0,250)}));return {x,y};})()`);
  if(touch){await b.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await b.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
  else{await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount,...point});await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount,...point});}
 };
 const select=(selector,text)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),o=[...e.options].find(o=>o.textContent.includes(${JSON.stringify(text)}));if(!o)throw new Error('Missing choice '+${JSON.stringify(text)});e.value=o.value;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 const fit=async()=>{const r=await evaluate('(()=>{const d=[...document.querySelectorAll("dialog[open]")].at(-1),r=d.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,scroll:d.scrollHeight,client:d.clientHeight,scrollWidth:d.scrollWidth,clientWidth:d.clientWidth,id:d.id,overflow:getComputedStyle(d).overflowY};})()');assert(r.left>=-1&&r.top>=-1&&r.right<=r.width+1&&r.bottom<=r.height+1,JSON.stringify(r));assert(r.scrollWidth<=r.clientWidth+2,'No horizontal dialog overflow');if(r.id==='relic-card-dialog'){const clipped=await evaluate('[...document.querySelectorAll("#relic-card-options .game-card")].filter(e=>e.scrollHeight>e.clientHeight+2).map(e=>e.querySelector(".card-name").textContent)');assert.deepEqual(clipped,[],'Card text stays inside its frame');}if(r.id==='combat-dialog'){const clipped=await evaluate('[...document.querySelectorAll("body.background-stars .combat-unit")].filter(e=>{const unit=e.getBoundingClientRect(),hull=e.querySelector(".combat-hull").getBoundingClientRect();return hull.left<unit.left-1||hull.right>unit.right+1}).length');assert.equal(clipped,0,'Each ship keeps its own hull bar inside its figure');}if(r.id!=='combat-dialog'&&Math.min(r.width,r.height)>=600)assert(r.scroll<=r.client+2,'The relic dialog fits without page/dialog scrolling: '+JSON.stringify(r));else if(r.scroll>r.client+2)assert(['auto','scroll'].includes(r.overflow),'Phone battle content remains scrollable');};
 const load=async (kind,stars=false)=>{await b.navigate(origin+'/galactic-reach/rulebook.html');await evaluate(`localStorage.clear();localStorage.setItem('galactic-reach-background',${JSON.stringify(stars?'stars':'green')});localStorage.setItem('galactic-reach-guide-v1','{"enabled":false}');localStorage.setItem(${JSON.stringify(saveKey)},${JSON.stringify(JSON.stringify(fixture(kind)))});`);await b.navigate(origin+'/galactic-reach/');await wait('document.querySelector(".hex") && !document.querySelector("#setup-dialog")?.open');await evaluate('document.fonts.ready');};
 const shot=async name=>{if(!process.env.SHOTS)return;fs.mkdirSync(process.env.SHOTS,{recursive:true});const r=await b.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(process.env.SHOTS,name+'.png'),Buffer.from(r.data,'base64'));};
 try{
  await b.send('Emulation.setFocusEmulationEnabled',{enabled:true});
  await b.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  for(const [width,height,touch] of (process.env.CHECK_SIZES?process.env.CHECK_SIZES.split(',').map(v=>{const [w,h]=v.split('x').map(Number);return [w,h,w<1200];}):shard(SIZES))){
   await b.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:touch});await b.send('Emulation.setTouchEmulationEnabled',{enabled:touch,maxTouchPoints:1});
   if(touch&&width<600&&height>width){
    for(const stars of [false,true]){
     await load('phoenix-attacker',stars);
     await wait('document.querySelector("#rotate-prompt")?.getAttribute("aria-hidden")==="false"');
     assert.equal(await evaluate('document.querySelector("#rotate-prompt").getAttribute("aria-modal")'),'true');
     assert.equal((await saved()).pendingCombat.stage,'aftermath','Turning the phone does not spend recovery');
    }
    console.log(`ok - phone portrait requires landscape and preserves recovery ${width}×${height}`);continue;
   }
   if(Math.min(width,height)>=600){
    for(const stars of [false,true]){
     await load('board',stars);
     const legend = '#map-legend-corner .legend-piece-help';
     const descriptions = ['colony', 'harvester', 'starbase', 'settler', 'explorer', 'fleet'];
     assert.deepEqual(await evaluate(`[...document.querySelectorAll('${legend}')].map(button=>button.dataset.piece).sort()`), descriptions.sort());
     const shown = await evaluate(`document.querySelector('${legend}')?.checkVisibility()`);
     if (shown) {
      const button = `${legend}[data-piece="colony"]`;
      if (touch) await pointer(button, true);
      else {
       const point = await evaluate(`(() => { const r=document.querySelector('${button}').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
       await b.send('Input.dispatchMouseEvent', {type:'mouseMoved', ...point});
      }
      await wait("document.querySelector('#piece-popover:popover-open') && document.querySelector('#piece-title').textContent === 'Colony'");
      assert.match(await evaluate("document.querySelector('#piece-text').textContent"), /3 Prestige/);
      if (touch) await pointer('#close-piece-info', true);
      else {
       await b.send('Input.dispatchMouseEvent', {type:'mouseMoved', x:width/2, y:8});
       await wait("!document.querySelector('#piece-popover:popover-open')");
       await evaluate(`document.querySelector('${legend}[data-piece="starbase"]').focus()`);
       await wait("document.querySelector('#piece-popover:popover-open') && document.querySelector('#piece-title').textContent === 'Shipyard'");
       assert.match(await evaluate("document.querySelector('#piece-text').textContent"), /defends its hex as one Destroyer, with 3 hull/);
      }
     } else {
      assert.match(await evaluate("document.querySelector('#symbol-legend').textContent"), /Holds a world, for 3 Prestige/);
     }
     await load('choose-reward',stars);
     await wait('document.querySelector("[data-excavate-relic]:not([aria-disabled=true])")?.checkVisibility()');
     const buttons='[data-excavate-relic]:not([aria-disabled=true])';
     const selected=await evaluate(`(() => {
      const choices=[...document.querySelectorAll('${buttons}')];
      if(choices.length!==3) throw new Error('Expected three relics to choose from');
      return choices[0].dataset.excavateRelic;
     })()`);
     if(!touch){
      // Pointing at a relic enlarges it, whole and on top, as a market card does.
      const card=`document.querySelector('[data-excavate-relic="${selected}"]')`;
      const size=()=>evaluate(`(${card}.querySelector('.cf-sheet')||${card}).getBoundingClientRect().width`);
      const resting=await size();
      const cardPoint=await evaluate(`(() => {
       const r=${card}.getBoundingClientRect();
       return {x:r.left+r.width/2,y:r.top+r.height/3};
      })()`);
      await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',...cardPoint});
      await wait(`${card}.matches(':hover')`);
      await new Promise(resolve=>setTimeout(resolve,350));
      if(Math.min(width,height)>=600) {
       assert(await size()>=resting,'Pointing at a relic never shrinks it');
       assert(await evaluate(`${card}.contains(document.elementFromPoint(${cardPoint.x},${cardPoint.y}))`),'The raised relic stays under the pointer');
      }
     }
     await pointer(`[data-excavate-relic="${selected}"]`,touch);
     // One click chooses. The first tap raises the card to read it and the second chooses it.
     if(touch) {
      assert(!(await saved()).players[0].discard.some(card=>card.id===selected),'One tap reads a relic without choosing it');
      await pointer(`[data-excavate-relic="${selected}"]`,touch);
     }
     assert((await saved()).players[0].discard.some(card=>card.id===selected),'The chosen relic goes to discard');
    }
   }
   // The board behind a menu (rulebook #shared-board): opening, closing or resizing the market, the
   // relics, the game menu, Trade, the map key, the comms log or a phone's drawers never moves,
   // scrolls, zooms or resizes the board.
   {
    await load('board');
    const board=()=>evaluate('(()=>{const g=document.querySelector("#galaxy-board").getBoundingClientRect(),r=document.querySelector(".board-map-region");return [g.left,g.top,g.width,g.height,r.scrollLeft,r.scrollTop].map(v=>Math.round(v*10)/10).join()+(document.querySelector(".board-stage.map-zoomed")?" zoomed":"");})()');
    const settle=()=>evaluate('new Promise(r=>{const t=Date.now(),poll=()=>!document.documentElement.classList.contains("market-moving")&&Date.now()-t>250?requestAnimationFrame(()=>requestAnimationFrame(r)):setTimeout(poll,30);poll();})');
    const shown=selector=>evaluate(`!!document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`);
    await settle();const still=await board();let menus=0;
    for(const menu of ['#market-handle','#relics-handle','#table-menu-button','#open-trade','#open-map-key','#log-toggle','.phone-drawers [data-supply="market"]','.phone-drawers [data-supply="relics"]','.phone-drawers [data-drawer="mat"]','.phone-drawers [data-drawer="comms"]','.phone-drawers [data-drawer="table"]']){
     if(!await shown(menu))continue;
     await pointer(menu,touch);await settle();
     assert.equal(await board(),still,`Opening ${menu} leaves the board as it was ${width}×${height}`);
     if(await evaluate('!!document.querySelector("dialog[open]")'))await evaluate('document.querySelectorAll("dialog[open]").forEach(d=>d.close())');
     else await pointer(menu,touch);
     await settle();
     assert.equal(await board(),still,`Closing ${menu} leaves the board as it was ${width}×${height}`);
     menus++;
    }
    // Willem's UI has no Map key (Max's UI keeps it): the market, the relics, the menu, Trade and
    // the comms log on a table, more drawers on a phone.
    assert(menus>=4,`Every menu was tried (${menus}) ${width}×${height}`);
    if(await shown('#relics-handle')){
     await pointer('#relics-handle',touch);await settle();
     assert.equal(await shown('#relic-row .game-card'),true,'The Relics card shows the relics');
     assert.equal(await shown('#market-row .game-card'),false,'The Relics card is not the market');
     assert.equal(await evaluate('[...document.querySelectorAll("#relics-panel :is([data-buy-market], [data-excavate-relic], .relic-payment)")].filter(e=>e.checkVisibility()).length'),0,'Nothing on the Relics card buys, takes or prices a relic');
     await pointer('#relics-handle',touch);await settle();
    }
    console.log(`ok - the board stays still behind ${menus} menus ${width}×${height}`);
   }
   for(const stars of [false,true]){
    await load('worldseed',stars);const before=await saved();await click('[data-order-card]');await wait('document.querySelector("#relic-map-controls") && !document.querySelector("#relic-map-controls").hidden');
    assert.equal(await evaluate('document.querySelector("#relic-action-dialog").open'),false,'Worldseed uses the map, not a list');
    const targets=await evaluate('[...document.querySelectorAll(".hex.target")].map(e=>e.dataset.coord)');assert(targets.length>0);
    assert(targets.every(at=>before.planets[at].owner===null&&!Object.keys(before.fleets[at]||{}).length),'Only unoccupied neutral worlds glow');
    await pointer(`.hex[data-coord="${targets[0]}"]`,touch);await wait('document.querySelector("#relic-map-confirm")');assert.deepEqual(await saved(),before,'Selecting a world spends nothing');
    await shot(`worldseed-${stars?'max':'willem'}-${width}x${height}`);
    const fit=await evaluate('(()=>{const r=document.querySelector("#relic-map-controls").getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;})()');assert(fit,'Worldseed controls fit on screen');
    await pointer('#relic-map-cancel',touch);assert.deepEqual(await saved(),before,'Cancel preserves the card and Life');
    await click('[data-order-card]');await pointer(`.hex[data-coord="${targets[0]}"]`,touch);await pointer('#relic-map-confirm',touch);await wait('document.querySelector("#relic-map-controls").hidden');
    const after=await saved();assert.equal(after.planets[targets[0]].owner,0);assert(after.planets[targets[0]].hasColony);assert.equal(after.players[0].resources.biomass,0);assert(!after.players[0].hand.some(c=>c.key==='worldseed'));assert.equal(after.operationsTurn.used,1);
    console.log(`ok - Worldseed map selection, cancel and colony payment ${stars?'Max':'Willem'} ${width}×${height}`);
   }
   if(process.env.CHECK_WORLDSEED_ONLY)continue;
   for(const stars of [false,true])for(const side of ['attacker','defender']){
    await load('phoenix-'+side,stars);await wait('document.querySelector("#phoenix-skip")');
    assert.equal(await evaluate('document.querySelector("#combat-dialog").open'),false);
    assert.equal(await evaluate('document.querySelector("#relic-action-dialog").open'),false);
    const before=await saved(),targets=await evaluate('[...document.querySelectorAll(".hex.phoenix-target")].map(e=>e.dataset.coord)');
    assert.equal(targets.length,2,'Recovery highlights only enemy-free Shipyards');
    assert(await evaluate('[...document.querySelectorAll(".hex.phoenix-target")].every(e=>getComputedStyle(e).filter.includes("drop-shadow"))'),'Eligible hexes retain a glow with reduced motion');
    const open=targets.find(at=>!before.fleets[at]?.[0]?.fleet),limited=targets.find(at=>before.fleets[at]?.[0]?.fleet===4);assert(open&&limited);
    assert((await evaluate('document.querySelector("#relic-map-controls").textContent')).includes('Pick a glowing friendly Shipyard'));
    const panel=await evaluate('(()=>{const r=document.querySelector("#relic-map-controls").getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,w:innerWidth,h:innerHeight};})()');
    assert(panel.x>=0&&panel.y>=0&&panel.right<=panel.w+1&&panel.bottom<=panel.h+1,JSON.stringify(panel));
    await pointer(`.hex[data-coord="${before.pendingCombat.coord}"]`,touch);
    assert.equal(await evaluate('!!document.querySelector("#relic-map-units")'),false,'An ineligible hex cannot select a recovery destination');
    await pointer(`.hex[data-coord="${open}"]`,touch);await wait('document.querySelector("#relic-map-units")');
    assert.equal(await evaluate('document.querySelector("#relic-map-units").selectedIndex'),0);
    assert.equal(await evaluate('document.querySelector("#relic-map-units").selectedOptions[0].textContent'),'1 Settler, 3 Destroyers','Largest legal recovery is the default');
    assert.deepEqual(await saved(),before,'Choosing a map hex spends nothing');
    // A narrower destination recomputes its maximum without losing the card.
    await pointer(`.hex[data-coord="${limited}"]`,touch);
    assert.equal(await evaluate('document.querySelector("#relic-map-units").selectedOptions[0].textContent'),'1 Settler, 1 Destroyer');
    await b.navigate(origin+'/galactic-reach/');await wait('document.querySelector("#phoenix-skip")');
    assert.equal(await evaluate('document.querySelector("#combat-dialog").open'),false,'Reload returns to map recovery');
    await pointer('#phoenix-skip',touch);let after=await saved();
    assert(!after.pendingCombat);assert(after.players[0].hand.some(c=>c.key==='phoenixCrucible'));
    await load('phoenix-'+side,stars);await wait('document.querySelector("#phoenix-skip")');
    await pointer(`.hex[data-coord="${open}"]`,touch);await shot(`phoenix-${side}-${stars?'max':'willem'}-${width}x${height}`);
    const fewer=stars&&side==='defender';
    if(fewer)await evaluate('(()=>{const s=document.querySelector("#relic-map-units");s.value=[...s.options].find(o=>o.textContent==="1 Destroyer").value;s.dispatchEvent(new Event("change",{bubbles:true}));})()');
    if(touch)await pointer('#relic-map-confirm',true);
    else {
     await evaluate('document.querySelector("#relic-map-confirm").focus()');
     await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
     await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    }
    after=await saved();assert(!after.pendingCombat);
    assert.equal(after.fleets[open][0].fleet,fewer?1:3);assert(after.players[0].inPlay.some(c=>c.key==='phoenixCrucible'));
    assert(!after.players[0].discard.some(c=>['colonize','probe'].includes(c.key)),'Recovery grants no bundled cards');
   }
   if(process.env.CHECK_PHOENIX_ONLY)continue;
   for(const stars of [false,true]){
    await load('gravity',stars);
    // Willem's symbols show a constellation rendering, small or ghost by their size (the resource
    // card's are hex-sized); Max's UI shows its classic shape.
    const shapes=await evaluate(`(()=>{const svg=document.querySelector('#resource-grid .resource-symbol svg[data-max-resource]');return {classic:getComputedStyle(svg.querySelector('.max-resource-shape')).display,modern:[...svg.children].filter(e=>!e.classList.contains('max-resource-shape')&&e.tagName.toLowerCase()!=='style').some(e=>getComputedStyle(e).display!=='none')};})()`);
    assert.equal(shapes.classic!=='none',stars);assert.equal(shapes.modern,!stars);
    // Switching the preference changes these same, already-rendered symbols immediately.
    await evaluate('document.body.classList.toggle("background-stars")');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#resource-grid .max-resource-shape")).display!=="none"'),!stars);
    await evaluate('document.body.classList.toggle("background-stars")');
    const badges=await evaluate(`(()=>{const hex=document.querySelector('.hex[data-coord="0,0"]'),h=hex.getBoundingClientRect();return [...hex.querySelectorAll('.board-icon-count')].map(e=>{const r=e.getBoundingClientRect();return {count:e.dataset.count,clipped:e.scrollWidth>e.clientWidth+1,corners:[[r.left,r.top],[r.right,r.top],[r.left,r.bottom],[r.right,r.bottom]].map(([x,y])=>[(x-h.left)/h.width,(y-h.top)/h.height])};});})()`);
    assert.deepEqual(badges.map(b=>b.count).sort(),['2','3','5']);
    for(const badge of badges){assert(!badge.clipped,'Full mixed ship count fits');for(const [x,y] of badge.corners){const inset=y<.25?.5-2*y:y>.75?2*y-1.5:0;assert(x>=inset-.02&&x<=1-inset+.02&&y>=0&&y<=1,'Mixed ship count stays inside the hex: '+JSON.stringify(badge));}}
    const before=await saved();await click('[data-order-card]');
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".hex.target")].map(e=>e.dataset.coord)'),['0,0'],'Start by highlighting enemy ships only');
    assert((await evaluate('document.querySelector("#relic-map-controls").textContent')).includes('enemy ship hex'));
    await pointer('.hex[data-coord="0,0"]',touch);await wait('document.querySelector("#relic-map-controls").textContent.includes("destination within")');
    assert(await evaluate('document.querySelector(".hex[data-coord=\\"2,0\\"]").classList.contains("target")'));
    assert(!await evaluate('document.querySelector(".hex[data-coord=\\"5,0\\"]").classList.contains("target")'));
    await pointer('.hex[data-coord="2,0"]',touch);await wait('document.querySelector("#relic-map-units")');await select('#relic-map-units','1 Destroyer');
    assert.deepEqual(await saved(),before,'Map and count selection spend nothing');await shot(`gravity-controls-${stars?'max':'willem'}-${width}x${height}`);
    await pointer('#relic-map-reset',touch);await wait('document.querySelectorAll(".hex.target").length===1');assert.deepEqual(await evaluate('[...document.querySelectorAll(".hex.target")].map(e=>e.dataset.coord)'),['0,0']);
    await pointer('#relic-map-cancel',touch);await wait('document.querySelector("#relic-map-controls").hidden');assert.deepEqual(await saved(),before);
    await click('[data-order-card]');await pointer('.hex[data-coord="0,0"]',touch);await wait('document.querySelector("#relic-map-controls").textContent.includes("destination within")');await pointer('.hex[data-coord="2,0"]',touch);await wait('document.querySelector("#relic-map-units")');
    await evaluate('(()=>{const e=document.querySelector("#relic-map-units");e.value=[...e.options].find(o=>o.textContent==="1 Destroyer").value;})()');
    await shot(`gravity-${stars?'max':'willem'}-${width}x${height}`);await pointer('#relic-map-confirm',touch);await wait('document.querySelector("#relic-map-controls").hidden');
    const after=await saved();assert.deepEqual(after.fleets['0,0'][1],{settler:2,explorer:3,fleet:4});assert.deepEqual(after.fleets['2,0'][1],{settler:0,explorer:0,fleet:1});
   }
   await load('echoes');await click('[data-order-card]');await wait('document.querySelector("#relic-card-dialog").open');await fit();
   const willemEchoes=await evaluate('[...document.querySelectorAll("#relic-card-options .face-card[data-relic-card]")].map(e=>e.dataset.relicCard)');
   assert.equal(willemEchoes.length,2);
   assert.deepEqual(await evaluate('[...document.querySelectorAll("#relic-card-options [data-relic-card]")].map(e=>e.getAttribute("aria-pressed"))'),['true','true'],'Two or fewer cards open already picked');
   await pointer('#relic-card-confirm',touch);
   await wait('!document.querySelector("#relic-card-dialog").open');let s=await saved();assert.equal(s.players[0].hand.length,2);assert(s.players[0].inPlay.some(c=>c.key==='firstDawnEchoes'));
   await load('keepers');await click('[data-order-card]');
   await wait('document.querySelector("#keeper-market-help").checkVisibility()');
   const keeperOffer='[data-buy-market]:has([data-art=worldEngine])';
   await pointer(keeperOffer,touch);await wait('document.querySelector("#keeper-payment-dialog").open');await fit();
   await pointer('#keeper-payment-back',touch);await pointer('#keeper-market-cancel',touch);
   s=await saved();assert.equal(s.players[0].resources.matter,10);assert(s.players[0].hand.some(c=>c.key==='keepersArchive'));
   await click('[data-order-card]');await wait('document.querySelector("#keeper-market-help").checkVisibility()');
   await pointer(keeperOffer,touch);
   // World Engine's discount moves between resources with plus and minus; Buy waits until all of it is used.
   for(const r of ['energy','biomass','data'])for(;;){const plus=`[data-keeper-step="1"][data-resource="${r}"]:not(:disabled)`;if(!await evaluate(`!!document.querySelector('${plus}')`))break;await pointer(plus,touch);}
   for(;;){const minus='[data-keeper-step="-1"][data-resource="matter"]:not(:disabled)';if(!await evaluate(`!!document.querySelector('${minus}')`))break;assert(await evaluate('document.querySelector("#keeper-payment-confirm").disabled'));await pointer(minus,touch);}
   assert.equal(await evaluate('document.querySelector("#keeper-payment-left").textContent'),'0 left to take off');
   await pointer('#keeper-payment-confirm',touch);
   s=await saved();assert.equal(s.players[0].resources.matter,7);assert(s.players[0].discard.some(c=>c.key==='worldEngine'));
   // Both table styles use the signed deltas in the same four-row allocation form.
   await load('reservoir');await click('[data-order-card]');await wait('document.querySelector("#storage-allocation-dialog").open');await fit();
   assert.equal(await evaluate('document.querySelector("#relic-action-dialog").open'),false);
   const beforeReservoir=await saved();
   const delta=async (resource,value)=>evaluate(`(()=>{const input=document.querySelector('#storage-points-${resource}');input.value=${JSON.stringify(String(value))};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
   const nativeConfirm=async()=>{const point=await evaluate('(()=>{const e=document.querySelector("#storage-allocation-confirm");if(e.disabled)throw new Error("Allocation is disabled");e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()');
    if(touch){await b.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await b.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
    else{await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});}
   };
   assert.deepEqual(await evaluate('[...document.querySelectorAll("#storage-allocation-options input")].map(e=>e.value)'),['0','0','0','0']);
   // Native number-input arrows: +1 and -1 make a balanced draft.
   for(const [resource,key,code] of [['matter','ArrowUp',38],['data','ArrowDown',40]]){await evaluate(`document.querySelector('#storage-points-${resource}').focus()`);await b.send('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:code});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key});}
   assert.equal(await evaluate('document.querySelector("#storage-points-matter").value'),'1');assert.equal(await evaluate('document.querySelector("#storage-points-data").value'),'-1');
   await delta('matter',3);assert(await evaluate('document.querySelector("#storage-allocation-confirm").disabled'));
   await evaluate('document.querySelector("#storage-allocation-form").dispatchEvent(new Event("submit",{cancelable:true,bubbles:true}))');assert.deepEqual(await saved(),beforeReservoir);
   await delta('data',-3);assert.equal(await evaluate('document.querySelector("#storage-allocation-confirm").disabled'),false);await shot(`reservoir-max-${width}x${height}`);
   await delta('matter',4);await delta('data',-4);assert(await evaluate('document.querySelector("#storage-allocation-confirm").disabled'),'A balanced total still respects held stock');
   await delta('matter',3);await delta('data',-3);await nativeConfirm();await wait('!document.querySelector("#storage-allocation-dialog").open');
   s=await saved();assert.deepEqual(s.players[0].resourceLimits,{matter:7,energy:4,biomass:4,data:5});assert.deepEqual(s.players[0].resources,beforeReservoir.players[0].resources);assert(s.players[0].inPlay.some(c=>c.key==='prismaticReservoir'));
   await load('reservoir-draft',true);await wait('document.querySelector("#storage-allocation-dialog").open');await fit();assert.equal(await evaluate('document.querySelector("#storage-points-matter").value'),'1');assert.equal(await evaluate('document.querySelector("#storage-points-data").value'),'-1');await click('#storage-allocation-cancel');await wait(`!JSON.parse(localStorage.getItem(${JSON.stringify(saveKey)})).pendingRelic`);s=await saved();assert(!s.pendingRelic);assert.equal(s.players[0].resourceLimits.data,8);assert(s.players[0].hand.some(c=>c.key==='prismaticReservoir'));
   await load('oracle',true);await click('[data-order-card]');await wait('document.querySelector("#relic-card-dialog").open');await fit();
   assert.equal(await evaluate('document.querySelectorAll("#relic-card-options .card-choice-tier").length'),3);
   const oracleSupply=Object.values((await saved()).marketDecks).flat();assert.deepEqual(await evaluate('[...document.querySelectorAll("#relic-card-options [data-relic-card]")].map(e=>e.dataset.relicCard).sort()'),[...new Set(oracleSupply.map(c=>c.key))].sort(),'Oracle shows exactly the remaining deck designs, including unaffordable ones');
   assert((await evaluate('document.querySelectorAll("[data-relic-card]:disabled").length'))>0);assert((await evaluate('document.querySelectorAll("[data-relic-card]:not(:disabled)").length'))>0);
   assert(await evaluate('!!document.querySelector("[data-relic-card=worldEngine] .resource-chip.locked")'));
   assert.equal(await evaluate('document.querySelector("[data-relic-card=worldEngine] .resource-dots").outerHTML'),await evaluate('document.querySelector("#market-row .resource-dots").outerHTML'),'Oracle and Market use identical price markers');
   const beforeOracle=await saved();await evaluate('document.querySelector("[data-relic-card=worldEngine]").click()');assert.deepEqual(await saved(),beforeOracle);
   await shot(`oracle-${width}x${height}`);
   await pointer('[data-card-page="1"][data-card-row="expensive"]',touch);await wait('document.querySelector("#relic-cards-expensive").scrollLeft>5');
   await pointer('[data-relic-card=signalRelay]',touch);assert.deepEqual(await saved(),beforeOracle,'Selecting a card spends nothing');await pointer('#relic-card-confirm',touch);await wait('!document.querySelector("#relic-card-dialog").open');
   s=await saved();assert(s.players[0].hand.some(c=>c.key==='signalRelay'));assert(s.players[0].inPlay.some(c=>c.key==='oracleOfTheUnmade'));assert(!s.marketDecks.cheap.some(c=>c.key==='signalRelay'));
   await load('oracle-empty',true);await click('[data-order-card]');await wait('document.querySelector("#relic-card-dialog").open');assert.equal(await evaluate('document.querySelector("[data-relic-card=signalRelay]")'),null,'Oracle hides a design with no remaining deck copy');await click('#relic-card-close');
   await load('keepers',true);await click('[data-order-card]');await wait('document.querySelector("#relic-card-dialog").open');await fit();const beforeKeeper=await saved();await pointer('[data-relic-card=worldEngine]',touch);assert.deepEqual(await saved(),beforeKeeper);assert.equal(await evaluate('document.querySelector("#relic-card-payment-label").hidden'),false);const printed=await evaluate('document.querySelector("[data-relic-card=worldEngine] .card-footer").innerHTML');await select('#relic-card-payment','Pay 3 Matter');assert.equal(await evaluate('document.querySelector("[data-relic-card=worldEngine] .card-footer").innerHTML'),printed);await fit();await shot(`keepers-cards-${width}x${height}`);await pointer('#relic-card-confirm',touch);s=await saved();assert.equal(s.players[0].resources.matter,7);assert(s.players[0].discard.some(c=>c.key==='worldEngine'));
   await load('echoes',true);await click('[data-order-card]');await wait('document.querySelector("#relic-card-dialog").open');await fit();const beforeEchoes=await saved();const ids=await evaluate('[...document.querySelectorAll("[data-relic-card]")].map(e=>e.dataset.relicCard)');assert.equal(ids.length,2);await pointer(`[data-relic-card="${ids[0]}"]`,touch);assert((await evaluate('document.querySelector("#relic-card-status").textContent')).includes('1 of 2'),'A picked card can be unpicked');await pointer(`[data-relic-card="${ids[0]}"]`,touch);assert.deepEqual(await saved(),beforeEchoes);assert((await evaluate('document.querySelector("#relic-card-status").textContent')).includes('2 of 2'));await shot(`echoes-cards-${width}x${height}`);await pointer('#relic-card-confirm',touch);s=await saved();assert.equal(s.players[0].hand.length,2);assert(s.players[0].hand.some(c=>c.key==='construct'&&c.level===3));
   await load('battle-five',true);await wait('document.querySelector("#combat-dialog").open');await fit();assert.equal(await evaluate('document.querySelectorAll(".combat-enemy .combat-unit").length'),5);assert.equal(await evaluate('document.querySelectorAll(".combat-own .combat-unit").length'),1);assert(!(await evaluate('document.querySelector(".combat-enemy .combat-units").textContent')).includes('×'));await shot(`battle-five-${width}x${height}`);
   await load('battle-many',true);await wait('document.querySelector("#combat-dialog").open');await fit();assert.equal(await evaluate('document.querySelectorAll(".combat-enemy .combat-unit").length'),18);assert.equal(await evaluate('document.querySelectorAll(".combat-own .combat-unit").length'),18);await shot(`battle-many-${width}x${height}`);
   await load('tactics');await wait('document.querySelector("#combat-dialog").open');await fit();
   const playBattleRelic=async name=>{
    const action=await evaluate(`[...document.querySelectorAll('.combat-relic-action')].find(e=>e.textContent.includes(${JSON.stringify(name)}))?.dataset.combatAction`);
    assert.notEqual(action,undefined,name);
    await pointer(`.combat-relic-action[data-combat-action="${action}"]`,touch);
   };
   await playBattleRelic('War-Song');s=await saved();assert.equal(s.pendingCombat.hands.attacker.defensiveScreen,2);
   await playBattleRelic('The Silent Hour');s=await saved();assert(s.pendingCombat.silent.attacker);await shot(`battle-relics-${width}x${height}`);
   await load('reinforce');await wait('document.querySelector("#battle-relic-option")');await fit();await select('#battle-relic-option','2 Destroyers');if(touch){const point=await evaluate('(()=>{const e=document.querySelector("#battle-relic-confirm");e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()');await b.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await b.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}else await click('#battle-relic-confirm');s=await saved();assert.equal(s.pendingCombat.defenderPieces.filter(p=>p.type==='fleet').length,3);assert.equal(s.pendingCombat.stage,'tactic');
   console.log(`ok - relic choices, native ${touch?'touch':'keyboard'}, capacity draft/reload, battle plays and defense ${width}×${height}`);
  }
  assert.deepEqual(b.errors,[],'No runtime exceptions');
 }finally{b.close();server.close();}
}
main().catch(e=>{console.error(e);server.close();process.exitCode=1;});
