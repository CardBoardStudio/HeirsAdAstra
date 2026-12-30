// The server's look-ahead helper (crates/server/src/shared/look_ahead.js) chooses what a game alone
// would choose, from the position a shared table sends it, and its time is printed.
// LOOK_AHEAD_COMMAND runs it elsewhere: LOOK_AHEAD_COMMAND='docker exec -i <container> node'.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const root=path.join(__dirname,'../prototypes/galactic-reach'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const createGalacticReach=require(path.join(root,'app.js'));
globalThis.createGalacticAdapter=require(path.join(root,'adapter.js'));
const dice=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
const bots=['warlord','terraformer','expansionist','archaeologist'];
const table={parallelTurns:true,controllers:['human','ai','ai','ai'],names:['Ada','B','C','D'],victoryTarget:30,cornerPortal:false};
const play=(options,random)=>createGalacticReach({headless:true,browserPolicy:true,...table,random,...options});
const [command,...before]=(process.env.LOOK_AHEAD_COMMAND||process.execPath).split(' ');
const script=fs.readFileSync(path.join(__dirname,'../crates/server/src/shared/look_ahead.js'),'utf8');
const helper=spawn(command,[...before,'--max-old-space-size=256','--max-semi-space-size=8','-e',script],{stdio:['pipe','pipe','inherit']});
const waiting=new Map();
let ended=false;
helper.on('error',error=>{throw error;});
helper.on('exit',code=>{if(!ended)throw new Error(`The helper stopped (${code})`);});
require('node:readline').createInterface({input:helper.stdout}).on('line',line=>{const answer=JSON.parse(line);waiting.get(answer.id)(answer);waiting.delete(answer.id);});
const send=message=>helper.stdin.write(JSON.stringify(message)+'\n');
let asked=0;
const ask=(snapshot,seat,budget=60000)=>new Promise(resolve=>{const id=++asked;waiting.set(id,resolve);send({id,rules:'now',seat,profile:bots[seat],budget,snapshot,table});});
const at=(times,share)=>Math.round([...times].sort((a,b)=>a-b)[Math.floor((times.length-1)*share)]);
(async()=>{
  send({rules:'now',app:read('app.js'),adapter:read('adapter.js')});
  const early=[],late=[],rounds={},positions=[];
  let better=0;
  const game=play({},dice(7919));
  for(let seat;(seat=game.activeSeat())!==null;) {
    const snapshot=JSON.stringify(game.snapshotState()),round=JSON.parse(snapshot).state.round,began=performance.now();
    const answer=await ask(snapshot,seat),took=performance.now()-began;
    assert.equal(answer.error,undefined);
    if(round<9){early.push(took);assert.equal(answer.action,null,'nobody looks ahead before round 9');}
    else {
      late.push(took);rounds[`${round}/${seat}`]=(rounds[`${round}/${seat}`]||0)+took;
      if(answer.action)better++;
      if(late.length%25===1) {
        positions.push([snapshot,seat]);
        const alone=play({rivalsLookAhead:true,resume:JSON.parse(snapshot)}),search=alone.lookSearch(seat,bots[seat]);
        let step=search.next();while(!step.done)step=search.next();
        assert.deepEqual(answer.action,step.value&&JSON.parse(JSON.stringify(step.value)),'the helper chooses what a game alone would');
      }
    }
    game.browserStep(seat,bots[seat],answer.action);
  }
  assert.ok(better&&positions.length>2,'every case came up');
  // Several tables at once get the same answers; one that is out of time, or broken, gets none.
  const alone=[];for(const [snapshot,seat] of positions)alone.push((await ask(snapshot,seat)).action);
  assert.deepEqual((await Promise.all(positions.map(([snapshot,seat])=>ask(snapshot,seat)))).map(answer=>answer.action),alone);
  const slow=positions.find((_,index)=>alone[index])||positions[0];
  assert.equal((await ask(...slow,-1)).action,null);
  assert.equal((await ask('{}',0)).action,null);
  const each=Object.values(rounds);
  console.log(`Look-ahead helper: ${late.length} decisions from round 9, ${better} better than the usual step. `
    +`Decision ${at(late,.5)} ms (90%: ${at(late,.9)}, longest ${at(late,1)}); earlier ones ${at(early,.5)} ms. `
    +`A bot's round ${(at(each,.5)/1000).toFixed(1)} s (90%: ${(at(each,.9)/1000).toFixed(1)}, longest ${(at(each,1)/1000).toFixed(1)}).`);
})().finally(()=>{ended=true;helper.stdin.end();});
