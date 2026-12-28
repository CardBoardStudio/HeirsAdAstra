// Rules #market-tiers and #cards: what Utilities sells, and buying and playing its draw cards.
const assert=require('node:assert/strict');
const {freshEngine}=require('./check-viewport-fit.cjs');
const {engine:e,state:s}=freshEngine();
const cheap=Object.keys(e.MARKET_CARDS).filter(key=>e.marketTier(key)==='cheap').map(key=>e.MARKET_CARDS[key]);
assert(cheap.every(d=>d.effect?.draw===2||d.effect?.bankRate===2||d.order==='improve'),'Utilities draw, exchange or upgrade');
const supply=[...s.market,...Object.values(s.marketDecks).flat()];for(const key of Object.keys(e.MARKET_CARDS))assert.equal(supply.filter(c=>c.key===key).length,e.marketCopies(key),key);
for(const key of ['logisticsBriefing','livingArchives']){
 assert.equal(e.marketTier(key),'cheap');
 const g=freshEngine(),p=g.state.players[0],def=g.engine.MARKET_CARDS[key];Object.assign(g.state,{phase:'buy',activePlayer:0});p.passed=true;p.resources={matter:0,energy:0,biomass:0,data:0,...def.cost};g.state.market=[{id:'new-purchase',key}];g.state.marketDecks={expensive:[],medium:[],cheap:[]};
 assert(g.engine.buyCard(0,'market',0));assert(p.discard.some(c=>c.id==='new-purchase'));assert(Object.values(p.resources).every(n=>n===0));
 Object.assign(g.state,{phase:'operations',activePlayer:0,turnStage:'action'});p.passed=false;p.hand=[p.discard.pop()];p.deck=[{id:'draw-a',key:'move'},{id:'draw-b',key:'construct'}];p.discard=[];assert(g.engine.resolveHumanSpecial(p.hand[0],def,0));assert.equal(p.hand.length,2);assert(p.inPlay.some(c=>c.id==='new-purchase'));
}
console.log('Resource market: what Utilities sells, copies, normal purchases and Draw 2 resolution passed.');
