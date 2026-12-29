const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),plain=x=>JSON.parse(JSON.stringify(x));
function game(strategy){
 const c=vm.createContext({});let e,seed=37,calls=0;
 const source=fs.readFileSync(process.env.GR_BOT_POLICY_SOURCE||path.join(root,'prototypes/galactic-reach/app.js'),'utf8').replace('      clone, deckContents,','      chooseAiMove, clone, deckContents,');
 vm.runInContext(fs.readFileSync(path.join(root,'prototypes/galactic-reach/adapter.js'),'utf8')+source,c);
 const create=c.createGalacticAdapter;c.createGalacticAdapter=port=>{e=port;return create(port);};
 c.createGalacticReach({headless:true,browserPolicy:true,random:()=>{calls++;return ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);}});
 const s=e.state,p=s.players[1],move={id:'move',key:'move',starter:true,level:2,upgraded:true};
 s.round=10;s.phase='operations';s.activePlayer=1;s.fleets={};p.strategy=strategy;
 s.players.forEach(p=>{p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];p.combatVictories=0;});p.hand=[move];
 // Both targets belong to the same nonleading faction; the only difference is combat reward.
 s.players[3].combatVictories=20;
 for(const at of ['0,0','1,0','4,0','6,0'])if(s.planets[at])Object.assign(s.planets[at],{owner:null,hasColony:false,upgrade:null});
 return {c,e,s,p,move,calls:()=>calls};
}
function legal(g,m){assert(g.c.createGalacticAdapter(g.e).legalActions(1).some(a=>a.type==='move'&&a.source===m.source&&a.destination===m.destination&&JSON.stringify(plain(a.units))===JSON.stringify(plain(m.units))));}
test('Military Focused prefers a scoring Fleet battle over a nearer civilian chase',()=>{
 const g=game('militaryFocused');g.s.fleets={'0,0':{1:{fleet:5}},'1,0':{2:{settler:1}},'6,0':{2:{fleet:1}}};
 const m=g.e.chooseAiMove(1,g.move);assert.equal(m.goal,'6,0');legal(g,m);
});
// #victory: a decisive victory scores 2, which outweighs the shorter trip.
for(const strategy of ['economy','expansion','military'])test(`${strategy} prefers a scoring Destroyer battle over a nearer civilian chase`,()=>{
 const g=game(strategy);g.s.fleets={'0,0':{1:{fleet:3}},'1,0':{2:{settler:1}},'4,0':{2:{fleet:1}}};
 const m=g.e.chooseAiMove(1,g.move);assert.equal(m.goal,'4,0');legal(g,m);
});
test('A public scoring reward does not authorize a losing Fleet attack',()=>{
 const g=game('militaryFocused');g.s.fleets={'0,0':{1:{fleet:2}},'1,0':{2:{settler:1}},'4,0':{2:{fleet:5}}};
 const m=g.e.chooseAiMove(1,g.move);assert(m);assert.notEqual(m.goal,'4,0');legal(g,m);
});
test('An immediate useful civilian attack remains available',()=>{
 const g=game('militaryFocused');g.s.fleets={'0,0':{1:{fleet:5}},'1,0':{2:{settler:1}}};
 const m=g.e.chooseAiMove(1,g.move);assert.equal(m.destination,'1,0');legal(g,m);
});
test('Target planning ignores private cards and deck order and consumes no randomness',()=>{
 const g=game('militaryFocused');g.s.fleets={'0,0':{1:{fleet:5}},'1,0':{2:{settler:1}},'6,0':{2:{fleet:1}}};g.p.deck=[{id:'a',key:'construct'},{id:'b',key:'move'}];
 const before=JSON.stringify(g.s),calls=g.calls(),m=plain(g.e.chooseAiMove(1,g.move));assert.equal(JSON.stringify(g.s),before);
 g.p.deck.reverse();g.s.players[2].hand=[{id:'secret',key:'theSilentHour'}];assert.deepEqual(plain(g.e.chooseAiMove(1,g.move)),m);assert.equal(g.calls(),calls);
});
