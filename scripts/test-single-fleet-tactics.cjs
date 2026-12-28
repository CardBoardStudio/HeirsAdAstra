// Rules #volley: every pair of battle cards, at several fleet sizes, against arithmetic written
// out here from the printed numbers instead of taken from the engine.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../prototypes/galactic-reach'),ctx=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root,'adapter.js'),'utf8')+fs.readFileSync(path.join(root,'app.js'),'utf8'),ctx);
let e;const create=ctx.createGalacticAdapter;ctx.createGalacticAdapter=p=>{e=p;return create(p);};
ctx.createGalacticReach({headless:true,random:()=>.3});
// attack, shield, hits only against Defensive Screen (and past it), ignores shields, strikes first
const CARDS={concentratedFire:[3,0],defensiveScreen:[1,4],flankingManeuver:[6,0,true],railBattery:[5,0],torpedoSpread:[6,0],deflectorGrid:[2,6],
 flakScreen:[3,3],hardlightBulwark:[3,5],phaseLance:[4,0,false,true,true],novaBarrage:[6,0,false,false,true],aegisLattice:[6,6],victoryDoctrine:[5,0]};
assert.deepEqual(Object.keys(e.MILITARY_CARDS).sort(),Object.keys(CARDS).sort());
function dealt(key,rival,firing,defending){
 const [attack,,only,pierce]=CARDS[key];if(only&&rival!=='defensiveScreen')return 0;
 return Math.max(0,attack*firing-(only||pierce?0:CARDS[rival][1]*defending));
}
let checked=0;
for(const [a,d] of [[1,1],[2,1],[2,3],[5,4]])for(const x of Object.keys(CARDS))for(const y of Object.keys(CARDS)){
 const s=e.state;s.pendingCombat=null;s.pendingMove=null;s.pendingCombatReport=false;s.planets={};s.fleets={'0,0':{0:{settler:0,explorer:0,fleet:a}},'1,0':{1:{settler:0,explorer:0,fleet:d}}};s.activePlayer=0;s.phase='operations';s.turnStage='action';
 for(const p of s.players){p.hand=[];p.military=[];p.battleDiscard=[];p.resources={matter:0,energy:0,biomass:0,data:0};}
 assert(e.executeMove(0,'0,0','1,0',{moveGroup:'all'}));
 while(s.pendingCombat.stage==='escape')assert(e.applyCombatAction(e.combatActor(),{type:'combat_stay'}));
 s.pendingCombat.hands={attacker:{[x]:4},defender:{[y]:4}};
 assert(e.applyCombatAction(0,{type:'combat_tactic',tactic:x}));assert(e.applyCombatAction(1,{type:'combat_tactic',tactic:y}));
 const volley=(s.pendingCombat||s.lastCombat).volleys[0],firstX=!!CARDS[x][4],firstY=!!CARDS[y][4];
 let out,back;
 if(firstX&&!firstY){out=dealt(x,y,a,d);back=dealt(y,x,Math.max(0,d-Math.floor(out/3)),a);}
 else if(firstY&&!firstX){back=dealt(y,x,d,a);out=dealt(x,y,Math.max(0,a-Math.floor(back/3)),d);}
 else{out=dealt(x,y,a,d);back=dealt(y,x,d,a);}
 assert.deepEqual([volley.attacker.damage,volley.defender.damage],[out,back],`${a} ${x} against ${d} ${y}`);checked++;
}
console.log(`${checked} pairs of battle cards deal the damage printed on them.`);
