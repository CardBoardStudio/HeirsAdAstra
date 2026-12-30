// Canonical current-browser study runner. No separate policy, native bridge or binary.
const fs=require('node:fs'),path=require('node:path');
const {factory}=require('./strategic-bot-study.cjs');
const {SimulationArchive,resultDirectory,hash}=require('./lib/simulation-archive.cjs');
const ROOT=path.resolve(__dirname,'..'),PROFILES=['maxbot','warlord','expansionist','terraformer','archaeologist','industrialist',...['warlord','expansionist','terraformer','archaeologist'].flatMap(p=>[p+'-easy',p+'-moderate']),'military','militaryFocused','economy','market','expansion'];
const blank=()=>({matter:0,energy:0,biomass:0,data:0});
function play(task,sources,directory){
 if(task.profiles.length!==4||task.profiles.some(p=>!PROFILES.includes(p)))throw Error('Choose four browser profiles');
 const recorder=new SimulationArchive({directory,metadata:{...task,policyFamily:'browser'},rulebookSource:sources.rulebook,sources:{'browser-study.cjs':fs.readFileSync(__filename,'utf8'),'original-app.js':sources.app,'original-adapter.js':sources.adapter}});
 let seed=task.seed>>>0,steps=0;
 const metrics=Array.from({length:4},()=>({gained:blank(),lost:blank(),spent:blank(),bankGiven:blank(),bankReceived:blank(),ships:{settler:0,explorer:0,fleet:0},draws:0,upgrades:0,colonizations:0,captures:0}));
 // Every bought card with its round, and each seat's Prestige at the start of each round.
 const bought=[[],[],[],[]],worldsLost=[0,0,0,0],held=[1,1,1,1],seen=new Set(),race=[];
 try{
  const {e,a}=factory(sources.app,sources.adapter)({browserPolicy:true,rivalsLookAhead:true,random:()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32),victoryTarget:task.target,simulationArchive:recorder,...(task.maxbotPolicy?{maxbotPolicy:task.maxbotPolicy}:{}),...(task.parallelTurns?{parallelTurns:true}:{}),...(task.seatPolicies?{seatPolicies:task.seatPolicies}:{}),studyMetrics:metrics});
  e.state.players.forEach((p,id)=>p.strategy=task.profiles[id]);
  while(e.state.winner===null&&e.state.round<=task.maxRound&&steps<task.maxSteps){
   const actor=a.activeSeat(),before=JSON.stringify(a.snapshotState());
   a.browserStep(actor,task.profiles[actor]);steps++;
   for(const [i,p] of e.state.players.entries())if((p.cardsPurchased||0)>bought[i].length)for(const c of [...p.discard,...p.hand,...p.deck,...p.inPlay,...p.military])if(!seen.has(c.id)&&e.ALL_CARDS[c.key]?.cost&&!c.starter&&e.MARKET_CARDS[c.key]){seen.add(c.id);bought[i].push([c.key,e.state.round]);}
   e.state.players.forEach((_,i)=>{const n=e.worldsHeld(i);if(n<held[i])worldsLost[i]+=held[i]-n;held[i]=n;});
   if(race.length<e.state.round)race.push(e.state.players.map((_,i)=>e.calculatePrestige(i)));
   if(JSON.stringify(a.snapshotState())===before)throw Error('Browser policy made no progress');
  }
  const result={...task,race,archive:recorder.directory,policyFamily:'browser',completed:e.state.winner!==null,winner:e.state.winner,rounds:e.state.round,steps,players:e.state.players.map((p,id)=>({seat:id,profile:p.strategy,points:e.calculatePrestige(id),colonies:e.colonyPlanets(id).length,relics:p.relicsExcavated,battles:p.combatVictories,cardPrestige:p.cardPrestige,sources:e.prestigeBreakdown(id),bought:bought[id],ships:metrics[id].ships,captures:metrics[id].captures,worldsLost:worldsLost[id],settled:metrics[id].colonizations,lost:metrics[id].lost,gained:metrics[id].gained,purchased:p.cardsPurchased,deck:p.hand.length+p.deck.length+p.discard.length+p.inPlay.length,production:e.aiIncome(id),resources:p.resources,limits:e.resourceLimits(id)}))};
  recorder.finish({reason:result.completed?'victory':'limit',incomplete:!result.completed,summary:result});return result;
 }catch(error){recorder.finish({reason:'error',incomplete:true,steps,error:{message:error.message,stack:error.stack}});throw error;}
}
if(require.main===module){
 const args=process.argv.slice(2),arg=(key,fallback)=>{const at=args.indexOf('--'+key);return at<0?fallback:args[at+1];};
 if(args.includes('--native-bin'))throw Error('Rust bots are archived; this runner uses browser policies only');
 const seeds=Number(arg('seeds',1)),start=Number(arg('seed-start',2026111801)),target=Number(arg('target',100)),maxRound=Number(arg('max-round',100)),maxSteps=Number(arg('max-steps',50000)),profiles=arg('profiles','market,military,economy,expansion').split(',');
 if(!Number.isInteger(seeds)||seeds<1||![20,30,40,50,60,70,100,130,170,200].includes(target)||!Number.isInteger(maxRound)||maxRound<1||!Number.isInteger(maxSteps)||maxSteps<1||profiles.length!==4||profiles.some(p=>!PROFILES.includes(p)))throw Error('Invalid browser study options');
 const sources=Object.fromEntries(['app','adapter','rulebook'].map(k=>[k,fs.readFileSync(path.join(ROOT,'prototypes/galactic-reach',k+(k==='rulebook'?'.html':'.js')),'utf8')]));
 // --maxbot JSON overrides MaxBot's habits (app.js MAXBOT_POLICY) for a study; --parallel plays parallel turns; --shard I/N plays every Nth map.
 const maxbotPolicy=JSON.parse(arg('maxbot','null')),parallelTurns=args.includes('--parallel'),[shard,shards]=arg('shard','0/1').split('/').map(Number);
 const out=resultDirectory(arg('out',process.env.GR_SIMULATION_ARCHIVE_DIR||path.join(ROOT,'output/browser-study'))),tasks=[];
 for(let map=shard;map<seeds;map+=shards)for(let rotation=0;rotation<4;rotation++)tasks.push({id:tasks.length,seed:start+map*7919,rotation,target,maxRound,maxSteps,...(maxbotPolicy?{maxbotPolicy}:{}),...(parallelTurns?{parallelTurns}:{}),profiles:profiles.map((_,i)=>profiles[(i+rotation)%4])});
 // --plan FILE: {bots:{name:{profile,policy}},tasks:[{seed,bots:[four names],...}]}, for lineups of named versions; policy overrides that seat's habits.
 if(args.includes('--plan')){const plan=JSON.parse(fs.readFileSync(arg('plan'),'utf8'));tasks.length=0;plan.tasks.forEach((t,id)=>{if(id%shards===shard)tasks.push({id,target,maxRound,maxSteps,...(parallelTurns?{parallelTurns}:{}),...t,profiles:t.bots.map(b=>plan.bots[b].profile),seatPolicies:Object.fromEntries(t.bots.map((b,seat)=>[seat,plan.bots[b].policy]).filter(([,p])=>p))});});}
 fs.writeFileSync(path.join(out,'protocol.json'),JSON.stringify({policyFamily:'browser',target,tasks,sourceHashes:Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,hash(v)]))},null,2));
 const until=Date.now()+1000*Number(arg('max-seconds',1e6)); // --max-seconds stops between games
 for(const task of tasks){if(Date.now()>until)break;const result=play(task,sources,path.join(out,'games'));fs.appendFileSync(path.join(out,'games.jsonl'),JSON.stringify(result)+'\n');console.log(JSON.stringify({id:task.id,completed:result.completed,winner:result.winner,archive:result.archive}));}
}
module.exports={play};
