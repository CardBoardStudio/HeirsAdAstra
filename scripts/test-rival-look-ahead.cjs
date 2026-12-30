// Rivals that look ahead (rulebook.html#rivals-look-ahead): off unless the table asks for it, fair, repeatable, and silent.
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.join(__dirname,'../prototypes/galactic-reach');
const createGalacticReach=require(path.join(root,'app.js')),createGalacticAdapter=require(path.join(root,'adapter.js'));
globalThis.createGalacticReach=createGalacticReach;
let engine=null;
globalThis.createGalacticAdapter=port=>{engine||=port;return createGalacticAdapter(port);};
const dice=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
const plain=value=>JSON.parse(JSON.stringify(value));
function table(options={},random=dice(1)) {
  engine=null;
  const game=createGalacticReach({headless:true,parallelTurns:true,browserPolicy:true,random,...options});
  return {game,engine};
}
const roles=['warlord','expansionist','archaeologist','terraformer','maxbot'];
function choice(snapshot,seat,options={rivalsLookAhead:true}) {
  const {game}=table({resume:plain(snapshot),...options},()=>{throw new Error('Looking ahead used the dice of the table.');});
  game.legalActions(seat); // listing a seat's actions already writes its empty choices as null
  const before=JSON.stringify(game.snapshotState()),search=game.lookSearch(seat,snapshot.state.players[seat].strategy);
  const standings=[];
  let step=search.next();
  while(!step.done){standings.push(step.value);step=search.next();}
  assert.equal(JSON.stringify(game.snapshotState()),before,'looking ahead leaves the table as it is');
  return {action:step.value,standings};
}
// The same position as `seat` sees it, with everything it cannot see changed.
function disguise(snapshot,seat,random) {
  const copy=plain(snapshot),state=copy.state,known=cluster=>(cluster.scannedBy||[]).includes(seat);
  const shuffle=list=>{for(let i=list.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[list[i],list[j]]=[list[j],list[i]];}return list;};
  state.players.forEach((player,id)=>{
    if(id===seat){shuffle(player.deck);return;}
    const pool=shuffle([...player.hand,...player.deck]),held=player.hand.length;
    player.hand=pool.slice(0,held);player.deck=pool.slice(held);
  });
  Object.values(state.marketDecks).forEach(shuffle);
  shuffle(state.relicDeck);
  let moved=0;
  // Hidden moons swap places, so each is somewhere else and the board stays possible.
  const hidden=state.clusters.filter(cluster=>cluster.kind==='moon'&&cluster.joined===undefined&&!cluster.revealed&&!known(cluster)
    &&!(cluster.revealedTo||cluster.revealedBy||[]).includes(seat)&&state.planets[cluster.center]?.owner===null&&!state.planets[cluster.center].relicClaimed);
  if(hidden.length>1) {
    const places=hidden.map(cluster=>cluster.center),moons=places.map(key=>state.planets[key]);
    places.forEach(key=>{delete state.planets[key];});
    hidden.forEach((cluster,i)=>{
      const at=places[(i+1)%places.length];
      [moons[i].q,moons[i].r]=at.split(',').map(Number);
      state.planets[at]=moons[i];cluster.center=at;cluster.coords=[at];moved++;
    });
  }
  for(const cluster of state.clusters) {
    if(cluster.kind!=='world'||known(cluster))continue;
    const from=cluster.coords.find(key=>state.planets[key].special==='relic');
    if(from===undefined||state.planets[from].relicClaimed)continue;
    const to=cluster.coords[(cluster.coords.indexOf(from)+1)%cluster.coords.length];
    state.planets[from].special=null;state.planets[to].special='relic';moved++;
  }
  return {copy,moved};
}
let looked=0,changed=0,moved=0,early=0;
const [shard,shards]=(process.env.CHECK_SHARD||'1/1').split('/').map(Number);
for(let seed=shard;seed<=3;seed+=shards) {
  const {game,engine:e}=table({},dice(seed*7919)),random=dice(seed);
  const seats=[0,1,2,3].map(i=>roles[(seed+i)%roles.length]);
  e.state.players.forEach((player,id)=>{player.strategy=seats[id];});
  let tested=0;
  for(let steps=0;e.state.winner===null&&steps<3000;steps++) {
    const seat=game.activeSeat(),snapshot=()=>plain(game.snapshotState());
    if(e.state.round<9&&steps%97===5){assert.deepEqual(choice(snapshot(),seat),{action:null,standings:[]},'nobody looks ahead before round 9');early++;}
    if(e.state.round>=9&&steps%9===0&&tested<14) {
      const at=snapshot(),first=choice(at,seat);
      assert.deepEqual(choice(at,seat,{}),{action:null,standings:[]},'a shared table never looks ahead');
      if(seats[seat]==='maxbot')assert.deepEqual(first,{action:null,standings:[]},'MaxBot never looks ahead');
      else if(first.standings.length) {
        for(const level of ['easy','moderate']){const easier=plain(at);easier.state.players[seat].strategy+='-'+level;assert.deepEqual(choice(easier,seat),{action:null,standings:[]},level+' never looks ahead');}
        tested++;looked++;if(first.action)changed++;
        assert.ok(first.standings.length<=9,'the usual step and at most eight others');
        assert.deepEqual(choice(at,seat),first,'the same position gives the same choice');
        const other=disguise(at,seat,random);moved+=other.moved;
        // What it plays out on is the same to the last byte, whatever the hidden cards, relics and moons really are.
        assert.ok(JSON.stringify(game.lookTable(at,seat,dice(steps)))===JSON.stringify(game.lookTable(other.copy,seat,dice(steps))),'its copy of the table shows something it cannot see');
        assert.deepEqual(choice(other.copy,seat),first,`${seats[seat]} chose by something it cannot see (game ${seed}, step ${steps})`);
        if(first.action)assert.ok(game.legalActions(seat).some(action=>JSON.stringify(action)===JSON.stringify(first.action)),'the choice is legal');
      }
    }
    game.browserStep(seat,seats[seat]);
  }
  assert.notEqual(e.state.winner,null,'the game ends');
}
assert.ok(looked&&changed&&moved&&early,'every case came up');
console.log(`Rivals that look ahead: ${looked} positions, ${changed} with a better step than usual; fair, repeatable, silent and off at shared tables passed.`);
