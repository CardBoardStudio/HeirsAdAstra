const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto=require('node:crypto');
const {SimulationArchive,instrumentSource}=require('./lib/simulation-archive.cjs');

const RUNNER_SOURCE=fs.readFileSync(__filename,'utf8');
const sourcePath = path.resolve(__dirname, '../prototypes/galactic-reach/app.js');
const original = fs.readFileSync(sourcePath, 'utf8');
const strategies = ['military', 'economy', 'expansion'];

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function replaceOrFail(source, search, replacement, label) {
  if (!source.includes(search)) throw new Error(`Simulator patch not found: ${label}`);
  return source.replace(search, replacement);
}

function makeGame(seed, seatStrategies, fleetProduction, metadata={}) {
  let source = original;
  source = replaceOrFail(
    source,
    "if (state.pendingCombat || state.phase !== 'operations' || state.activePlayer === ME || state.winner !== null) return;",
    "if (state.pendingCombat || state.phase !== 'operations' || state.winner !== null) return;",
    'AI operation guard'
  );


  source = replaceOrFail(
    source,
    "const gains = state.players.map(()=>({ matter: 0, energy: 0, biomass: 0, data: 0 }));",
    "const gains = state.players.map(()=>({ matter: 0, energy: 0, biomass: 0, data: 0 }));\n    const fleetGains = state.players.map(()=>({ matter: 0, energy: 0, biomass: 0, data: 0 }));",
    'fleet-income buckets'
  );
  source = replaceOrFail(
    source,
    "if (RESOURCES.includes(planet.type)) gains[playerId][planet.type] += 1;",
    "if (RESOURCES.includes(planet.type)) { gains[playerId][planet.type] += 1; fleetGains[playerId][planet.type] += 1; }",
    'fleet-income instrumentation'
  );
  if (!fleetProduction) {
    source = replaceOrFail(
      source,
      `    Object.entries(state.planets).forEach(([coord,planet]) => {
      fleetControllersAt(coord).forEach(playerId => {
        if (RESOURCES.includes(planet.type)) { gains[playerId][planet.type] += 1; fleetGains[playerId][planet.type] += 1; }
      });
    });`,
      '',
      'fleet production toggle'
    );
  }
  source = replaceOrFail(
    source,
    "const overflow = state.players.map((player,playerId)=>addResources(player,gains[playerId])).reduce((sum,result)=>sum+result.totalLost,0);",
    `const production = state.players.map((player,playerId)=>addResources(player,gains[playerId]));
    production.forEach((result,playerId) => {
      state.sim.fleetIncome[playerId] += RESOURCES.reduce((sum,resource) => {
        const nonFleetGain = gains[playerId][resource] - fleetGains[playerId][resource];
        return sum + Math.max(0,(result.added[resource] || 0) - nonFleetGain);
      },0);
    });
    const overflow = production.reduce((sum,result)=>sum+result.totalLost,0);`,
    'retained fleet-income instrumentation'
  );
  source = replaceOrFail(
    source,
    "  function resolveCombat(attackerId, coord, origin, options = {}, defenderId = findDefender(coord,attackerId)) {\n",
    "  function resolveCombat(attackerId, coord, origin, options = {}, defenderId = findDefender(coord,attackerId)) {\n    state.sim.combats += 1;\n",
    'combat instrumentation'
  );
  source = replaceOrFail(
    source,
    "    if (capture) {\n      planet.owner = playerId;",
    "    if (capture) {\n      state.sim.conquests[playerId] += 1;\n      planet.owner = playerId;",
    'conquest instrumentation'
  );
  source = source.replace(
    /  function render\(\) \{[\s\S]*?\n  \}\n\n  function switchTab/,
    '  function render() {}\n\n  function switchTab'
  );
  source = source.replace(
    /  function showMessage\(kicker,title,body\) \{[\s\S]*?\n  \}\n\n  function toast/,
    '  function showMessage() {}\n\n  function toast'
  );
  source = source.replace(
    /  function toast\(message, cost = null, suffix = ''\) \{[\s\S]*?\n  \}\n\n  function boardIcon/,
    '  function toast() {}\n\n  function boardIcon'
  );

  const bootstrap = `
  state = newState();
  state.players.forEach((player, index) => { player.strategy = ${JSON.stringify(seatStrategies)}[index]; });
  state.sim = { fleetIncome: [0,0,0,0], combats: 0, conquests: [0,0,0,0] };
  fillMarket();
  beginRound();
  globalThis.__gr = {
    getState: () => state,
    getCounters: () => ({turnSerial,cardSerial}),
    step: () => {
      if (state.winner !== null) return;
      if (state.pendingCombat) { const seat=combatActor(); applyCombatAction(seat,chooseCombatAction(combatView(seat),combatActions(seat))); return; }
      const overflow = overflowPlayer();
      if (overflow >= 0) { trimResourcesToCapacity(overflow); return; }
      if (state.phase === 'operations') runAiOperation();
      else if (state.phase === 'buy') runAiBuy();
      else throw new Error('Unexpected simulation phase: ' + state.phase);
    },
    prestige: id => calculatePrestige(id),
    colonies: id => colonyPlanets(id).length,
    controlled: id => controlledPlanets(id).length,
    fleetPower: id => strongestFleet(id),
    stations: id => excavatedRelicCount(id)
  };
  return globalThis.__gr;
}`;
  source = source.replace(
    /\n  if \(headless\) \{[\s\S]*$/,
    `\n${bootstrap}\nglobalThis.__gr = createGalacticReach({ headless: true });`
  );

  source=instrumentSource(source,'globalThis.__simulationArchiveEvent');
  const archive=new SimulationArchive({metadata:{kind:'balance',seed,seatStrategies,fleetProduction,target:40,maxRound:24,maxSteps:20000,...metadata},sources:{'engine.js':source,'balance-runner.cjs':RUNNER_SOURCE,'original-app.js':original,'adapter.js':fs.readFileSync(path.resolve(__dirname,'../prototypes/galactic-reach/adapter.js'),'utf8')}});
  const math = Object.create(Math);
  math.random = archive.random(seededRandom(seed));
  const context = {
    Math: math,
    __simulationArchiveEvent:event=>archive.event(event),
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  };
  vm.createContext(context);
  try{
    vm.runInContext(source, context, { filename: sourcePath });
    const game=context.__gr;archive.attach(game.getState,{kind:'balance'},game.getCounters);const step=game.step;game.step=()=>archive.invoke({method:'step',actor:game.getState().activePlayer},step);game.archive=archive;return game;
  }catch(error){archive.finish({reason:'error',incomplete:true,error:{message:error.message,stack:error.stack}});throw error;}
}

function seatAssignments() {
  const assignments = [];
  strategies.forEach(duplicate => {
    const base = [duplicate, ...strategies];
    for (let rotation = 0; rotation < 4; rotation += 1) {
      assignments.push(base.map((_, index) => base[(index + rotation) % 4]));
    }
  });
  return assignments;
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function pct(value, total) {
  return total ? Math.round(value * 1000 / total) / 10 : 0;
}

function runBatch(label, fleetProduction, gamesPerAssignment = 40,runId=crypto.randomUUID()) {
  const games = [];
  const assignments = seatAssignments();
  assignments.forEach((assignment, assignmentIndex) => {
    for (let repetition = 0; repetition < gamesPerAssignment; repetition += 1) {
      const seed = 20261011 + assignmentIndex * 100003 + repetition * 7919;
      const game = makeGame(seed, assignment, fleetProduction,{runId,label,assignmentIndex,repetition,gamesPerAssignment,assignmentCount:assignments.length,assignments,seedBase:20261011,assignmentStride:100003,repetitionStride:7919});
      let steps = 0;
      while (game.getState().winner === null && game.getState().round <= 24 && steps < 20000) {
        game.step();
        steps += 1;
      }
      const state = game.getState();
      const result={archive:game.archive.directory,seed,assignmentIndex,repetition,
        winner: state.winner,
        completed: state.winner !== null,
        rounds: state.winner === null ? 24 : state.round,
        players: state.players.map((player, seat) => ({
          seat,
          strategy: player.strategy,
          prestige: game.prestige(seat),
          colonies: game.colonies(seat),
          controlled: game.controlled(seat),
          fleetPower: game.fleetPower(seat),
          stations: game.stations(seat),

          starbases: Object.values(state.planets).filter(planet => planet.owner === seat && planet.upgrade === 'starbase').length,
          awards: 0, // Public awards are removed in 12.17.
          cardsPurchased: player.cardsPurchased || 0,
          fleetIncome: state.sim.fleetIncome[seat],
          conquests: state.sim.conquests[seat]
        })),
        combats: state.sim.combats
      };
      game.archive.finish({reason:result.completed?'victory':'limit',incomplete:!result.completed,summary:result});
      games.push(result);
    }
  });

  const playerRows = games.flatMap(game => game.players.map(player => ({
    ...player,
    won: game.winner === player.seat
  })));
  const completed = games.filter(game => game.completed);
  const summarize = (rows) => ({
    playerGames: rows.length,
    wins: rows.filter(row => row.won).length,
    winRate: pct(rows.filter(row => row.won).length, completed.length),
    meanPrestige: Number(mean(rows.map(row => row.prestige)).toFixed(2)),
    meanColonies: Number(mean(rows.map(row => row.colonies)).toFixed(2)),
    meanControlledHexes: Number(mean(rows.map(row => row.controlled)).toFixed(2)),
    meanFleetPower: Number(mean(rows.map(row => row.fleetPower)).toFixed(2)),
    meanStations: Number(mean(rows.map(row => row.stations)).toFixed(2)),
    meanStarbases: Number(mean(rows.map(row => row.starbases)).toFixed(2)),
    meanAwards: Number(mean(rows.map(row => row.awards)).toFixed(2)),
    meanCardsPurchased: Number(mean(rows.map(row => row.cardsPurchased)).toFixed(2)),
    meanFleetIncome: Number(mean(rows.map(row => row.fleetIncome)).toFixed(2)),
    meanConquests: Number(mean(rows.map(row => row.conquests)).toFixed(2))
  });

  return {
    label,runId,archives:games.map(g=>g.archive),
    games: games.length,
    completed: completed.length,
    completionRate: pct(completed.length, games.length),
    meanFinishRound: completed.length ? Number(mean(completed.map(game => game.rounds)).toFixed(2)) : null,
    meanCombats: Number(mean(games.map(game => game.combats)).toFixed(2)),
    byStrategy: Object.fromEntries(strategies.map(strategy => [strategy, summarize(playerRows.filter(row => row.strategy === strategy))])),
    bySeat: Object.fromEntries([0,1,2,3].map(seat => [`seat${seat + 1}`, summarize(playerRows.filter(row => row.seat === seat))]))
  };
}

if(require.main===module){
const gamesPerAssignment = Number(process.argv[2] || 40);
if(!Number.isInteger(gamesPerAssignment)||gamesPerAssignment<1)throw Error('gamesPerAssignment must be a positive integer');
const runId=crypto.randomUUID();
console.log(JSON.stringify({
  gamesPerAssignment,runId,
  baseline: runBatch('without fleet production', false, gamesPerAssignment,runId),
  current: runBatch('with fleet production', true, gamesPerAssignment,runId)
}, null, 2));

}
module.exports={makeGame,runBatch};
