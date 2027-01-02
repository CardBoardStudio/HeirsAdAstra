// #dormant-engine: a new-game option. The holder of the center world gains 1 Prestige as each round ends.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8'),plain=x=>JSON.parse(JSON.stringify(x));
const source=read('prototypes/galactic-reach/adapter.js')+read('prototypes/galactic-reach/app.js').replace('      clone, deckContents,','      finishRound, maxBot, clone, deckContents,');
function game(options={}){
 const c=vm.createContext({});vm.runInContext(source,c);
 let e,seed=1729;const factory=c.createGalacticAdapter;c.createGalacticAdapter=x=>{e=x;return factory(x);};
 const a=c.createGalacticReach({headless:true,random:()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32),...options});
 return {a,get e(){return e;},get s(){return e.state;}};
}
const CENTER='0,0';
const hold=(g,seat)=>{const planet=g.s.planets[CENTER];planet.owner=seat;planet.hasColony=seat!==null;};
const endRound=g=>{g.s.phase='buy';g.e.finishRound();};
const engine=(g,seat)=>g.e.prestigeBreakdown(seat).engine;

// Off unless chosen: for an engine, for a browser's settings, and for a game saved before the option existed.
{
 assert.equal(game().s.dormantEngine,undefined);assert.equal(game({dormantEngine:true}).s.dormantEngine,true);
 assert.equal(game({newGameSettings:{dormantEngine:true}}).s.dormantEngine,true);
 const off=game();hold(off,2);const before=off.e.calculatePrestige(2);endRound(off);
 assert.equal(engine(off,2),undefined);assert.equal(off.e.calculatePrestige(2),before);assert(!off.s.log.some(x=>x.includes('Dormant Engine')));
 const old=game({dormantEngine:true}).a.snapshotState();delete old.state.dormantEngine;old.state.players.forEach(p=>delete p.enginePrestige);
 const resumed=game({resume:plain(old)});hold(resumed,1);endRound(resumed);assert.equal(engine(resumed,1),undefined,'An older save plays on without it');
}
// On: 1 each round for the holder only, kept after the world is lost, and nothing while nobody holds it.
{
 const g=game({dormantEngine:true});endRound(g);assert.deepEqual([0,1,2,3].map(id=>engine(g,id)),[0,0,0,0]);
 hold(g,1);const colony=g.e.calculatePrestige(1);endRound(g);endRound(g);
 assert.equal(engine(g,1),2);assert.equal(g.e.calculatePrestige(1),colony+2);assert(g.s.log.some(x=>x.includes('held the Dormant Engine: 1 Prestige.')));
 hold(g,3);endRound(g);assert.deepEqual([0,1,2,3].map(id=>engine(g,id)),[0,2,0,1],'The old holder keeps its points');
 // Save and resume keep the option and the points.
 const again=game({resume:plain(g.a.snapshotState())});assert.equal(again.s.dormantEngine,true);assert.deepEqual([0,1,2,3].map(id=>engine(again,id)),[0,2,0,1]);
 endRound(again);assert.equal(engine(again,3),2);
 // Every seat sees the option and the points.
 for(let seat=0;seat<4;seat++){const v=g.a.observe(seat);assert.equal(v.dormantEngine,true);assert.equal(v.players[1].enginePrestige,2);}
 assert.equal(g.a.privateState(0).dormantEngine,true);assert.equal(g.a.publicState().dormantEngine,true);
}
// The point counts before victory is checked, so it can win the game in the same round.
{
 for(const dormantEngine of [true,false]) {
  const g=game({dormantEngine});hold(g,2);g.s.players[2].cardPrestige=0;
  const short=g.e.victoryTarget()-1-g.e.calculatePrestige(2);g.s.players[2].cardPrestige=short;
  assert.equal(g.e.calculatePrestige(2),29);endRound(g);
  assert.equal(g.s.winner,dormantEngine?2:null);
 }
}
// Bots change only with the option on, and an easier level still plays below Hard.
{
 const habits=(dormantEngine,strategy,owner=null)=>{const g=game({dormantEngine});hold(g,owner);g.s.players[1].strategy=strategy;return plain(g.e.maxBot(1));};
 assert.equal(habits(false,'warlord').center,0);assert.equal(habits(true,'warlord').center,90);assert.equal(habits(true,'expansionist').center,0);
 assert.deepEqual(habits(true,'archaeologist'),habits(false,'archaeologist'));
 assert.equal(habits(true,'warlord').explorers,1);assert.equal(habits(true,'warlord',1).explorers,2,'With the center held it goes for relics');
 assert.equal(habits(false,'warlord',1).explorers,habits(false,'warlord').explorers);
 const easy=habits(true,'warlord-easy');assert.equal(easy.look,null);assert.equal(easy.harvesterTarget,3);assert.equal(easy.upgradeRound,9);assert.equal(easy.center,90);
}
console.log('Dormant Engine: option, scoring, same-round victory, saves and bots verified.');
