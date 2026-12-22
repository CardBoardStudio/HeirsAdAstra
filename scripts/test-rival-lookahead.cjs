// Rivals' endgame look-ahead (rulebook.html#rival-endgame): it is deterministic, it never
// draws from the table's own dice, and `rivalLookahead:false` plays the earlier policy.
const assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ROOT=path.resolve(__dirname,'..'),source=name=>fs.readFileSync(path.join(ROOT,'prototypes/galactic-reach',name),'utf8');
const context=vm.createContext({console});
vm.runInContext(source('adapter.js')+'\n'+source('app.js')+'\n;globalThis.createGalacticReach=createGalacticReach;',context);
const PROFILES=['economy','military','expansion','economy'];
function table(seed,rivalLookahead){
 let dice=seed>>>0,draws=0;
 const adapter=context.createGalacticReach({headless:true,browserPolicy:true,victoryTarget:20,rivalLookahead,random:()=>{draws++;return (dice=(Math.imul(dice,1664525)+1013904223)>>>0)/2**32;}});
 return {adapter,draws:()=>draws};
}
const step=game=>{const seat=game.adapter.activeSeat();game.adapter.browserStep(seat,PROFILES[seat]);};
const over=game=>game.adapter.lookaheadStatus().winner!==null;
const picture=game=>JSON.stringify(game.adapter.snapshotState());
let departures=0;
for(const seed of [2026122101,2026122106]){
 // The same table with and without look-ahead stays identical, dice included, until a rival departs from its usual step.
 const on=table(seed,[1,3]),off=table(seed,false),again=table(seed,[1,3]);
 let steps=0,together=true;
 while(!over(on)&&steps<20000){
  step(on);step(again);steps++;
  if(together){
   step(off);
   if(picture(on)!==picture(off)){together=false;departures++;}
   else assert.equal(on.draws(),off.draws(),'look-ahead drew from the table\'s dice');
  }
 }
 assert(over(on),'a table with look-ahead finishes');
 assert.equal(picture(on),picture(again),'look-ahead is deterministic');
 assert.equal(on.draws(),again.draws(),'look-ahead is deterministic in its dice');
}
assert(departures>0,'no rival departed from its usual step on these tables');
console.log(`Rival look-ahead: deterministic, off the table's dice, ${departures} of 2 tables saw a departure.`);
