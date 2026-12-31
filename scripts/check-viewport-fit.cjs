// Heirs Ad Astra screens must fit the viewport at 1280x720 and larger: no scrolling may be
// required to view or play (AGENTS.md). This drives a headless Chrome over the DevTools
// protocol (Node built-ins only) through the key play states and fails when the document
// scrolls, a game panel or card clips its content, a control leaves the viewport, or a
// map tool covers a hex. Reference content (game log, playtest notes, rulebook) may scroll.
//
//   node scripts/check-viewport-fit.cjs              # 1280x720, 1440x900 and 1920x1080
// Pointer cases move a real mouse: pointing at a hand card must show its inspect view beside
// the map (never over a hex or the hand), dragging a card onto a legal hex must play it, and
// dragging one onto your reserves must convert it, from anywhere on the card (its buttons
// too), while a still click on a button stays a click; every drop target says what a drop does.
//   CHROME_PATH=/path/to/chrome node scripts/check-viewport-fit.cjs
//   SHOTS=dir node scripts/check-viewport-fit.cjs    # also save a screenshot per state
//   CHECK_ENGINE_APP=/path/to/kept-app.js CHECK_ENGINE_ADAPTER=/path/to/kept-adapter.js
//     # exercise a retained engine against the current shared markup and styles
//   CHECK_ORIGIN=https://preview CHECK_ONLY='1280x720 (operations|buy)' node scripts/check-viewport-fit.cjs
//     # run the save-based cases against a deployed origin (cases needing mocked APIs are skipped)
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { FACE_PROBLEMS } = require('./lib/card-face-check.cjs');

const ROOT = path.resolve(__dirname, '..');
const GAME_DIR = path.join(ROOT, 'prototypes/galactic-reach');
const LAB_DIR = path.join(ROOT, 'prototypes/lab');
// The three reference sizes, plus common laptop and desktop sizes for the Buy states.
const VIEWPORTS = [[1280, 720], [1440, 900], [1920, 1080]];
const EXTRA_VIEWPORTS = [[1366, 768], [1680, 1050], [2000, 1075], [2000, 1118], [2560, 1440]];
// Desktop windows taller than 16:9 (nearly square, and taller than wide): every case runs there.
const TALL_VIEWPORTS = [[1440, 1200], [1600, 1600], [1800, 2000]];
// A 1440x900 window at browser zoom 67%, 125%, 150% and 200%: the page sees a smaller or larger
// CSS viewport at a matching device scale. At 200% it is phone-sized and gets the phone layout.
const ZOOM_VIEWPORTS = [0.67, 1.25, 1.5, 2].map(zoom => [Math.round(1440 / zoom), Math.round(900 / zoom), zoom, `1440x900@${Math.round(zoom * 100)}%`]);
const viewportName = viewport => viewport[3] || `${viewport[0]}x${viewport[1]}`;
// Touch devices (mobile emulation with touch on): iPads in landscape and portrait must fit with no
// page scroll, like the desktop; phones may scroll inside drawers but never sideways. Phones are
// played sideways (rulebook #shared-board): a small, a common and a large phone held sideways. Held
// upright, a phone shows only the prompt to turn it (the 'phone held upright' case).
const TABLET_VIEWPORTS = [[1024, 768], [1180, 820], [1366, 1024], [768, 1024], [820, 1180], [1024, 1366]];
const PHONE_VIEWPORTS = [[844, 390], [932, 430], [667, 375]];
const UPRIGHT_PHONE = [390, 844];
const isPhone = ([width, height]) => Math.min(width, height) < 600;
const TABLE_ID = 'a'.repeat(32);
const SHOTS = process.env.SHOTS;

function findChrome() {
  const candidates = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  const playwright = path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
  try {
    for (const dir of fs.readdirSync(playwright).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse())
      for (const sub of fs.readdirSync(path.join(playwright, dir))) candidates.push(path.join(playwright, dir, sub, 'chrome-headless-shell'));
  } catch { /* no Playwright browsers installed */ }
  return candidates.find(file => file && fs.existsSync(file));
}

// ---- Fixtures: real engine states, built headless exactly like the dialog suite does. ----
const source = fs.readFileSync(process.env.CHECK_ENGINE_APP || path.join(GAME_DIR, 'app.js'), 'utf8');
const adapterSource = fs.readFileSync(process.env.CHECK_ENGINE_ADAPTER || path.join(GAME_DIR, 'adapter.js'), 'utf8');
const FORMAT = source.match(/const SAVE_FORMAT_VERSION = (\d+);/)[1];
const SAVE_KEY = `galactic-reach-save-v${FORMAT}`;
const RULES = `galactic-reach/${FORMAT}.${source.match(/const RULES_REVISION = (\d+);/)[1]}`;
// Market cards ranked by how much text they print, so every market state is a worst case.
const MARKET = [...source.matchAll(/^ {4}(\w+): \{ code: '([NM]\d\d)', name: '([^']+)'.*?text: '((?:[^'\\]|\\.)*)'/gm)]
  .map(([, key, code, name, text]) => ({ key, code, name, weight: text.length + name.length * 2 }))
  .sort((a, b) => b.weight - a.weight);

function seeded(seed) { let v = seed >>> 0; return () => { v = (v * 1664525 + 1013904223) >>> 0; return v / 0x100000000; }; }
function freshEngine(seed = 1729, options = {}) {
  const context = vm.createContext({});
  vm.runInContext(adapterSource + source, context);
  let engine; const factory = context.createGalacticAdapter;
  context.createGalacticAdapter = e => { engine = e; return factory(e); };
  const adapter = context.createGalacticReach({ headless: true, random: seeded(seed), ...options });
  return { adapter, engine, state: engine.state };
}
const clone = value => JSON.parse(JSON.stringify(value));
let serial = 0;
const card = (key, extra = {}) => ({ key, id: `fit-${serial++}`, ...extra });

function operationsState(handKeys) {
  const { state } = freshEngine();
  Object.assign(state, { phase: 'operations', activePlayer: 0, turnStage: 'action', actionMode: null, actionCardId: null, pendingCombat: null });
  state.players[0].hand = handKeys.map(key => card(key, { starter: key === 'move' || key === 'construct' }));
  state.players[0].resources = { matter: 3, energy: 2, biomass: 4, data: 1 };
  return state;
}
// Your home world with two Fleets and an Explorer on it, so Move has units to choose.
function withFleet(state) {
  const [home] = Object.entries(state.planets).find(([, planet]) => planet.owner === 0 && planet.hasColony);
  state.fleets[home] = { ...(state.fleets[home] || {}), 0: { fleet: 2, explorer: 1, settler: 0 } };
  return state;
}
function openTradeState() {
  const state = operationsState(['move']);
  state.tradeOffers = [{
    id: 1, from: 1, round: state.round, status: 'open',
    giveType: 'matter', giveAmount: 1, getType: 'energy', getAmount: 1,
    responses: state.players.map(player => player.id === 1 ? 'author' : 'pending')
  }];
  state.nextTradeOfferId = 2;
  return state;
}
function buyState(marketKeys, resources = { matter: 4, energy: 4, biomass: 2, data: 1 }) {
  const state = operationsState([]);
  const me = state.players[0];
  Object.assign(state, { phase: 'buy', turnStage: 'buy' });
  me.passed = true; me.bought = 0;
  me.resources = { ...resources };
  me.resourceLimits = Object.fromEntries(Object.entries(me.resourceLimits).map(([r, v]) => [r, Math.max(v, me.resources[r])]));
  me.hand = [card('move', { starter: true })];
  me.discard = [card('construct', { starter: true }), card('move', { starter: true }), card('construct', { starter: true }), card('colonize')];
  me.inPlay = [card('move', { starter: true }), card('construct', { starter: true })];
  me.buyStartDiscardIds = me.discard.map(c => c.id); me.buyStartInPlayIds = me.inPlay.map(c => c.id);
  state.market = marketKeys.map(key => card(key));
  return state;
}
// Mid-game: thick piles with a face-up top card, and a comms feed with every kind of event.
function midGameState() {
  const state = operationsState(['move', 'construct', 'probe', 'construct', 'move']);
  const me = state.players[0];
  const pile = n => Array.from({ length: n }, (_, i) => card(MARKET[i % MARKET.length].key));
  me.deck = pile(14); me.discard = [...pile(9), card('construct', { starter: true, upgraded: true })]; me.inPlay = [card('colonize'), card('move', { starter: true })];
  const [a, b] = [state.players[0].name, state.players[1].name];
  state.round = 4;
  state.log = [`R4 · ${a} moved 2 Fleets to 3,-5.`, `R4 · ${b} built a Shipyard at 1,2.`, `R4 · ${a} converted Move for 1 Energy.`, `R4 · ${b} colonized 4,-2 and gained 3 Prestige.`,
    `R4 · ${a} attacked ${b} at 2,2; the battle destroyed 2 Fleets.`, `R4 · Controlled planets produced normally.`, `R3 · ${a} bought Prefab Yards for 5 Matter.`, `R3 · ${b} upgraded Move to level II.`,
    `R3 · ${a} traded 2 Biomass for 1 Data.`, `R3 · ${b} excavated a relic and gained 2 Prestige.`, `R3 · ${a} trashed a Construct.`, `R3 · ${b} passed.`, `R3 · All factions drew five cards.`, `R2 · Your neighbor this game is ${b}.`];
  return state;
}
// Pieces on every terrain: harvesters, shipyards and ship stacks of each faction on all four
// resource colours and on grey hexes, so bare owner-coloured glyphs can be checked for legibility.
function piecesState() {
  const state = midGameState();
  const byType = {};
  for (const [coord, planet] of Object.entries(state.planets)) if (['matter', 'energy', 'biomass', 'data'].includes(planet.type) && planet.owner == null && !planet.hasColony) (byType[planet.type] ||= []).push(coord);
  let seat = 0;
  for (const coords of Object.values(byType)) coords.slice(0, 4).forEach((coord, i) => {
    Object.assign(state.planets[coord], { owner: seat % 4, upgrade: i % 2 ? 'starbase' : 'harvester' });
    state.fleets[coord] = { [seat % 4]: { fleet: 2 + (i % 3), explorer: i % 2, settler: 1 } };
    seat++;
  });
  return state;
}
// Squarer windows where the scoreboard's taller column costs the board some size or place (see
// expect 'scoreboard'): their left column is narrower than the map key and comms card at the
// board's corner. 1440x1200 loses 5% (986 to 936 px), 1024x768 loses 1.3% (637 to 629 px), and at
// 1366x1024 the board keeps its size but lies 23 px lower.
const SCOREBOARD_BOARD_EXCEPTIONS = ['1440x1200', '1024x768', '1366x1024'];
// The scoreboard at its fullest (rules #shared-board): four factions with long names, points
// scored all along the race (one near the goal), two-digit counts and running clocks.
function scoreboardState() {
  const state = piecesState();
  const names = ['You', 'Extraordinarily Distant Directorate', 'Violet Assembly of Wandering Suns', 'Heliospheric Compact'];
  state.players.forEach((p, id) => {
    Object.assign(p, { name: names[id], cardPrestige: [5, 12, 17, 22][id], relicsExcavated: [0, 1, 2, 3][id], combatVictories: [0, 1, 0, 2][id], cardsPurchased: [11, 12, 9, 10][id] });
  });
  state.turnClock = { elapsedMs: [65000, 1325000, 0, 3601000], activeSeat: 0, startedAt: Date.now() };
  return state;
}
// Rules #military-deck: four military cards owned (two of one design), so the pile is thick.
function militaryState() {
  const state = piecesState();
  state.players[0].military = ['obeliskOfAnnihilation', 'aegisOfSilentArchitects', 'aegisOfSilentArchitects', 'cinderDrive'].map(key => card(key));
  state.players[0].cardsPurchased = 6;
  return state;
}
// Bank trades on the mat: 5 Matter to give and room for Data.
function matTradeState() {
  const state = operationsState(['move', 'construct']);
  state.players[0].resources = { matter: 5, energy: 2, biomass: 3, data: 1 };
  return state;
}
// The resource card's states (rulebook #player-mat): Energy at zero, Data mid-way with a gain, Life at
// its limit, and Matter one short of its limit with a Harvester's gain that the limit cuts off.
function cardState() {
  const state = operationsState(['move', 'construct', 'move', 'construct', 'move']);
  const me = state.players[0], [home] = Object.entries(state.planets).find(([, p]) => p.owner === 0 && p.hasColony);
  for (const type of ['matter', 'data']) {
    const site = Object.keys(state.planets).find(k => state.planets[k].cluster === state.planets[home].cluster && k !== home && state.planets[k].type === type && !state.planets[k].upgrade);
    Object.assign(state.planets[site], { owner: 0, upgrade: 'harvester', upgradeLevel: 1 });
  }
  me.resources = { matter: 3, energy: 0, biomass: 4, data: 3 };
  me.resourceLimits = { matter: 4, energy: 4, biomass: 4, data: 8 };
  return state;
}
function relicPurchaseState(kind) {
  const state = operationsState([kind]);
  state.players[0].hand[0].id = 'relic-purchase-test';
  state.players[0].resources = { matter: 4, energy: 1, biomass: 1, data: 0 };
  if (kind === 'keepersArchive') state.market = [
    card('worldEngine', { id: 'can-discount' }), card('phaseLance', { id: 'cannot-discount' }),
  ];
  return state;
}
// A Move turn with only one kind of Move card. Tapping the source opens the count picker.
function splitMoveState() {
  const { adapter, state } = freshEngine(1729, { parallelTurns: true, controllers: ['human', 'human', 'human', 'human'] });
  state.fleets['0,0'] = { 0: { settler: 0, explorer: 2, fleet: 0 } };
  // Everyone else has finished Buy, so this Move immediately opens the next set.
  for (const player of state.players.slice(1)) player.passed = true;
  const checkpoint = clone(adapter.snapshotState());
  const action = { type: 'choose_turn', lane: 'move' };
  adapter.applyAction(0, action);
  const { turnSerial, cardSerial } = adapter.snapshotState();
  const events = [{ serial: turnSerial, seat: 0, action }];
  return { ...state, parallelLocal: { turnSerial, cardSerial, seed: 1729, checkpoint, checkpointSeed: 1729, events } };
}
function parallelBuyState(empty = false) {
  const {adapter,engine,state}=freshEngine(1729,{parallelTurns:true,controllers:['human','human','human','human']});
  const holder=state.players[0];
  holder.hand=empty?[]:[card('keepersArchive',{id:'relic-purchase-test'})];
  holder.resources=empty?{matter:0,energy:0,biomass:0,data:0}:{matter:3,energy:1,biomass:1,data:0};
  const candidates=new Set(state.market.keys());
  for(const [key,id] of [['worldEngine','can-discount'],['phaseLance','cannot-discount']]) {
    const index=[...candidates].find(index=>engine.marketTier(state.market[index].key)===engine.marketTier(key));
    candidates.delete(index);
    state.market[index]=card(key,{id});
  }
  const checkpoint=clone(adapter.snapshotState());
  ['buy','action','action','action'].forEach((lane,seat)=>adapter.applyAction(seat,{type:'choose_turn',lane}));
  const {turnSerial,cardSerial}=adapter.snapshotState();
  return {...state,parallelLocal:{turnSerial,cardSerial,seed:1729,checkpoint,checkpointSeed:1729,events:[]}};
}
function relicChoiceState() {
  const state = operationsState(['excavate', 'construct']);
  const [site, planet] = Object.entries(state.planets).find(([, p]) => p.special === 'relic');
  state.clusters[planet.cluster].revealedBy = [0, 1, 2, 3];
  state.clusters[planet.cluster].scannedBy = [0];
  state.actionMode = 'excavate';
  state.actionCardId = state.players[0].hand[0].id;
  state.selected = site;
  state.fleets[site] = { 0: { explorer: 1 } };
  state.players[0].resources = { matter: 0, energy: 1, biomass: 0, data: 3 };
  return state;
}
// Deals these battle cards to a side, in place of the ones it drew.
function dealBattle(s, side, keys) {
  const hand = {}; for (const key of keys) hand[key] = (hand[key] || 0) + 1;
  s.pendingCombat.hands[side] = hand; s.pendingCombat.drawn[side] = { ...hand };
}
function combatState(stage, military = false) {
  const { adapter, engine, state } = freshEngine();
  state.activePlayer = 0; state.phase = 'operations'; state.turnStage = 'action';
  state.fleets = { '10,-10': { 0: { fleet: 3, explorer: 0, settler: 1 } }, '9,-10': { 1: { fleet: 2, explorer: 1, settler: 0 } } };
  state.players.forEach((p, id) => { p.hand = id === 0 ? [card('move', { starter: true })] : []; p.resources = { matter: 0, energy: 0, biomass: 0, data: 0 }; });
  if (military) for (const player of state.players.slice(0, 2)) player.military = Object.keys(engine.MILITARY_CARDS)
    .filter(key => !['concentratedFire', 'defensiveScreen', 'flankingManeuver'].includes(key)).flatMap(key => [card(key), card(key)]);
  const move = adapter.legalActions(0).find(x => x.type === 'move' && x.source === '10,-10' && x.destination === '9,-10');
  adapter.applyAction(0, move);
  for (const side of ['attacker', 'defender']) dealBattle(state, side, military ? ['railBattery', 'deflectorGrid', 'hardlightBulwark', 'victoryDoctrine'] : ['concentratedFire', 'concentratedFire', 'defensiveScreen', 'flankingManeuver']);
  if (stage !== 'escape') { engine.applyCombatAction(0, { type: 'combat_stay' }); engine.applyCombatAction(1, { type: 'combat_stay' }); }
  if (stage === 'damaged') { engine.applyCombatAction(0, { type: 'combat_tactic', tactic: 'concentratedFire' }); engine.applyCombatAction(1, { type: 'combat_tactic', tactic: 'defensiveScreen' }); }
  return state;
}
// Eclipse Regalia gave you a fifth card and Crown of the Usurper took a Destroyer: both lines and every tile show.
function combatTakenState() {
  const state = combatState('tactic', true), battle = state.pendingCombat;
  dealBattle(state, 'attacker', ['railBattery', 'deflectorGrid', 'deflectorGrid', 'victoryDoctrine', 'novaBarrage']);
  dealBattle(state, 'defender', ['railBattery', 'hardlightBulwark', 'phaseLance']);
  battle.taken = { attacker: { novaBarrage: 1 }, defender: { novaBarrage: -1 } }; battle.seen.attacker = true; battle.crown = 'defender';
  return state;
}
function combatEscapeState() {
  const state = combatState('escape');
  state.pendingCombat.stage = 'escape'; state.pendingCombat.escapeDone = {attacker:false,defender:true};
  state.players[0].resources.energy = 3;
  state.fleets['9,-10'][0].explorer = 3;
  state.pendingCombat.attackerPieces.push(...Array.from({length:3}, () => ({type:'explorer', hull:1, power:0, damage:0})));
  return state;
}

// A shared table mid-game: two people, two rivals, two-digit standings and a seat bar.
function sharedView(state) {
  state.round = 13;
  state.players.forEach((p, id) => { p.cardsPurchased = [11, 12, 9, 10][id]; });
  return { id: TABLE_ID, name: 'for all mankind', seat: 0, active: 0, seq: 476, rules_version: RULES, client_path: '/galactic-reach/',
    status: 'active', authority: 'server', ai_error: null, hints: {}, undo: { available: false },
    seats: [{ seat: 0, name: 'Stacked Pilot', you: true, human: true }, { seat: 1, name: 'Pilot 5J3FGA', human: true },
      { seat: 2, name: 'Violet Assembly' }, { seat: 3, name: 'Helios Compact' }], state };
}

// A hand of any size, mixing starters (with their conversion corner) and bought cards.
const LONG_NAMES = ['aegisOfSilentArchitects', 'warSongOfHollowStars', 'firstDawnEchoes', 'obeliskOfAnnihilation', 'monumentOfAccord', 'hyperspaceVaults', 'slipstreamCharts', 'tacticalBriefing', 'starfarersCompass', 'exchangeProtocol'];
const fanHand = size => Array.from({ length: size }, (_, i) => ['move', 'construct', ...MARKET.filter(c => c.code.startsWith('N')).map(c => c.key)][i % 12]);
const longHand = ['move', 'construct', ...MARKET.filter(c => c.code.startsWith('N')).slice(0, 6).map(c => c.key)];
// Every card design, starters first, in hands of five (a usual hand).
const EVERY_CARD = ['move', 'construct', 'probe', ...MARKET.map(c => c.key)];
const RAISED_NAME_HANDS = Array.from({ length: Math.ceil(EVERY_CARD.length / 5) }, (_, i) => EVERY_CARD.slice(i * 5, i * 5 + 5));
// Tall upright desktop windows keep a raised card clear of the mat, the comms and the turn's buttons.
const RAISED_NAME_SIZES = ['1280x720', '1440x900', '1600x1600', '1800x2000', '1180x820', '820x1180', '844x390', '667x375'];
// A real market is three cards from each price row (rulebook #market-tiers). Four pages cycle every
// design through its row, heaviest text first, so page 1 is each row's worst case.
const { MARKET_TIERS, marketTier } = vm.runInContext(source + ';createGalacticReach({catalog:true})', vm.createContext({}));
const byTier = MARKET_TIERS.map(tier => MARKET.filter(c => marketTier(c.key) === tier.id));
const chunks = [0, 1, 2, 3].map(page => byTier.flatMap(row => [0, 1, 2].map(n => row[(page * 3 + n) % row.length].key)));
// The three longest names in each price row: the market whose names are hardest to keep whole.
const longNames = byTier.flatMap(row => [...row].sort((a, b) => b.name.length - a.name.length).slice(0, 3).map(c => c.key));

// Each case: a save to load, then optional page actions before measuring.
const CASES = [
  ...(source.includes('function startParallelSet()')?[
    { name: 'parallel, choose a turn', save: null, expect:'parallelChoice', guidanceOff:true, devices:'tablet' },
    { name: 'parallel, unaffordable market', save:parallelBuyState(true), expect:'emptyBuyMarket', guidanceOff:true, devices:'tablet', sizes:['1280x720','1180x820','820x1180'] },
    { name: 'parallel, Keeper opens Buy market', save:parallelBuyState(), click:['[data-order-card="relic-purchase-test"]'], expect:'keeperMarket', guidanceOff:true, devices:'tablet' },
  ]:[]),
  { name: 'operations, cumulative player clocks', save: {...operationsState(['move','construct','move','construct']),turnClock:{elapsedMs:[65000,125000,0,3601000],activeSeat:0,startedAt:Date.now()}}, expect:'turnClocks', devices:true },
  { name: 'operations, expandable Symbol legend', save: operationsState(['move']), guidanceOff: true, expect: 'symbolDisclosure', sizes: ['1280x720', '1440x900', '1920x1080'] },
  { name: 'operations, Pass and Buy converts starters', save: operationsState(['move', 'construct', 'procurementHub']), click: ['#pass-button'], expect: 'passConvert', sizes: ['1280x720'] },
  { name: 'operations, later action controls', save: {...operationsState(['move', 'construct', 'probe']),operationsTurn:{playerId:0,used:1,limit:null,serial:1}}, devices:true },
  { name: 'operations, 5-card hand', save: operationsState(['move', 'construct', 'move', 'construct', 'move']), devices: true },
  { name: 'operations, hand effect cues and Capacity Module art', save: operationsState(['capacityModule', 'procurementHub', 'exchangeProtocol', 'gravityScepter', 'probe', 'logisticsBriefing']), guidanceOff: true, expect: 'handCues', sizes: ['1280x720'] },
  { name: 'operations, 8-card hand', save: operationsState(longHand) },
  // The hand is a fan (rules #card-corners): every card shows both upper corners, for the smallest,
  // a typical and the largest hands, on desktop, tablet and phone.
  ...[1, 5, 10, 12].map(size => ({ name: `operations, fan of ${size}`, save: operationsState(fanHand(size)), expect: 'fan', devices: true })),
  // The longest names, half of them on cards with no corner symbols: no resting text ends in an
  // ellipsis, and each card shows its symbols, a whole rules line, its name or its picture.
  ...[5, 10].map(size => ({ name: `operations, ${size} long-named cards`, save: operationsState(LONG_NAMES.slice(0, size)), expect: 'fan', devices: true })),
  // Every card raised in turn, with reduced motion on and off: its name is whole and never under a
  // corner tab (rules #card-corners), on desktop, tablet and a phone held sideways. Guidance is off:
  // it keeps its step's card in the fan.
  ...RAISED_NAME_HANDS.flatMap((hand, index) => ['reduce', 'no-preference'].map(motion => ({ name: `operations, every name raised ${index + 1}/${RAISED_NAME_HANDS.length} (${motion === 'reduce' ? 'reduced' : 'full'} motion)`,
    save: operationsState(hand), motion, guidanceOff: true, expect: 'raisedNames', devices: true, sizes: RAISED_NAME_SIZES }))),
  { name: 'operations, raised hand card (long text)', save: operationsState(['move', 'construct', 'probe', 'construct', 'move']), focus: '#hand-row .game-card[data-order="probe"] button' },
  { name: 'operations, 8-card hand raised', save: operationsState(longHand), focus: '#hand-row .game-card:nth-child(5) button' },
  // A chosen order shows a toast; it must not cover the hand or any control.
  { name: 'operations, order chosen (toast)', save: operationsState(['move', 'construct', 'probe', 'construct', 'move']), click: ['#hand-row .game-card:nth-child(5) [data-order-card]'] },
  { name: 'operations, Probe chosen, raised', save: operationsState(['move', 'construct', 'construct', 'move', 'probe']), click: ['#hand-row .game-card[data-order="probe"] [data-order-mode="probe"]'], focus: '#hand-row .game-card[data-order="probe"] [data-order-mode="excavate"]' },
  { name: 'operations, Excavate chosen, raised', save: operationsState(['move', 'probe', 'construct', 'construct', 'move']), click: ['#hand-row .game-card[data-order="probe"] [data-order-mode="excavate"]'], focus: '#hand-row .game-card[data-order="probe"] [data-order-mode="excavate"]' },
  { name: 'operations, 8-card hand, Probe raised', save: operationsState([...longHand.slice(0, 7), 'probe']), focus: '#hand-row .game-card[data-order="probe"] [data-order-mode="excavate"]' },
  { name: 'operations, mid-game piles and comms', save: midGameState(), devices: true },
  { name: 'standings overview (keyboard focus)', save: midGameState(), focus: '#prestige-track [data-score-player="1"]' },
  // The comms log is a small card until it is opened; open, it shows the whole log in place.
  { name: 'comms log opened', save: midGameState(), click: ['#open-comms'], expect: 'comms', devices: 'tablet' },
  // Phones: the Table drawer is the Prestige track (elsewhere the drawer button does nothing).
  { name: 'standings track (Table drawer on phones)', save: midGameState(), click: ['.phone-drawers [data-drawer="table"]'], devices: true },
  // The bank lies open at the table; choosing both sides fills its preview line.
  { name: 'bank panel, exchange chosen', save: midGameState(), click: ['#bank-give-biomass', '#bank-get-data'] },
  // The first and last hand cards raised: they rise over the map, clear of the bank and the piles.
  { name: 'operations, first hand card raised (bank open)', save: midGameState(), focus: '#hand-row .game-card:first-child button' },
  { name: 'operations, last hand card raised', save: midGameState(), focus: '#hand-row .game-card:last-child button' },
  { name: 'operations, pointed-at hand card opens whole', save: operationsState(['move', 'construct', 'probe', 'construct', 'move']), hover: '#hand-row .game-card:nth-child(3)', expect: 'inspect' },
  // Rules #piece-info: pointing at a unit on the map shows its information beside its hex; choosing
  // it in its hex's Sector Scan (a tap on touch) keeps it beside the scan until it is closed.
  { name: 'a pointed-at Fleet shows its information beside its hex', save: withFleet(operationsState(['move', 'construct', 'probe', 'construct', 'move'])), hover: '.hex-pieces [data-piece="fleet"][data-owner="0"]', expect: 'pieceHover', guidanceOff: true },
  { name: 'an Explorer chosen in the Sector Scan shows its information until closed', save: withFleet(operationsState(['move', 'construct', 'probe', 'construct', 'move'])), expect: 'piecePinned', guidanceOff: true, devices: true },
  { name: 'operations, the hand keeps its size when redrawn under a pointed-at first card', save: operationsState(['move', 'construct', 'probe', 'construct', 'move']), hover: '#hand-row .game-card:first-child', expect: 'handKeepsSize' },
  { name: 'operations, pointed-at last of 8 cards opens whole', save: operationsState(longHand), hover: '#hand-row .game-card:last-child', expect: 'inspect' },
  { name: 'operations, drag Move onto your units', save: withFleet(operationsState(['move', 'construct', 'move'])), drag: '#hand-row .game-card[data-order="move"]', expect: 'dragged', devices: 'tablet' },
  { name: 'operations, move one of two Archaeologists', expect: 'splitMove', devices: true, guidanceOff: true, save: splitMoveState() },
  { name: 'operations, drag Construct onto a hex', save: operationsState(['construct', 'move']), drag: '#hand-row .game-card[data-order="construct"]', expect: 'built' },
  { name: 'operations, drag a card onto your reserves', save: operationsState(['construct', 'move']), drag: '#hand-row .game-card[data-order="construct"]', dropOn: '.resource-box.cf-drop-yield', expect: 'converted', devices: 'tablet' },
  // A raised card is mostly its name and buttons: picking it up by a button must work too.
  { name: 'operations, drag a card by its Convert button onto your reserves', save: operationsState(['construct', 'move']), drag: '#hand-row .game-card[data-order="construct"]', grab: '[data-resource-card]', dropOn: '.resource-box.cf-drop-yield', expect: 'converted' },
  { name: 'operations, drag Construct by its Use order button onto a hex', save: operationsState(['construct', 'move']), drag: '#hand-row .game-card[data-order="construct"]', grab: '[data-order-card]', expect: 'built' },
  // Use order aims the card exactly as starting a drag does; clicking a lit hex plays it there.
  // The reverse: pointing at a hex raises the hand card that can start an order there.
  { name: 'operations, pointing at a hex raises its playable card', save: operationsState(['construct', 'move']), playsHere: 'construct', devices: 'tablet' },
  { name: 'operations, Use order aims like a drag', save: operationsState(['construct', 'move']), click: ['#hand-row .game-card[data-order="construct"] [data-order-card]'], expect: 'aimed', motion: 'no-preference', devices: 'tablet' },
  // A corner tab acts only on a raised card (rules #card-corners): a pointer raises the card as it
  // arrives; on a touch screen the first tap on a resting card's tab raises it, the next press acts.
  { name: 'operations, a resting card\'s tab raises it first', save: operationsState(['move', 'construct', 'move']), tabRule: '#hand-row .game-card[data-order="construct"] .card-symbols[data-order-card]', devices: 'tablet' },
  { name: 'operations, click Convert with the mouse', save: operationsState(['construct', 'move']), tap: '#hand-row .game-card[data-order="construct"] [data-resource-card]', expect: 'converted' },
  { name: 'map pieces on every terrain', save: piecesState() },
  // Trading with the bank on the mat: drag (mouse, and touch on iPads), and tap then tap.
  { name: 'mat: drag Matter onto Data trades 4 for 1', save: matTradeState(), matTrade: { from: 'matter', to: 'data', how: 'drag', expect: { matter: -4, data: 1 } }, devices: 'tablet' },
  { name: 'mat: tap Matter, then Data', save: matTradeState(), matTrade: { from: 'matter', to: 'data', how: 'tap', expect: { matter: -4, data: 1 } }, devices: true },
  // The resource card at every size: each face's hexes against its values, the gold limit and its
  // glow, no red anywhere, and each face a whole trade target (on a narrow phone, in the Mat drawer).
  { name: 'resource card: zero, mid, at its limit and a gain cut at the limit', save: cardState(), cardStates: true, guidanceOff: true, devices: true },
  // The market drawer (rulebook #shared-board): closed by default, the map taking its room; the
  // Market handle opens the whole cards over the map and the Relics handle the relics' card (each
  // its own Supply drawer handle on phones); your Buy turn shows the whole cards too.
  { name: 'market closed (operations)', save: operationsState(['move', 'construct', 'move', 'construct', 'move']), marketView: 'closed', extraSizes: true, devices: true },
  { name: 'market whole cards (operations)', save: operationsState(['move', 'construct', 'move', 'construct', 'move']), click: ['#market-handle', '.phone-drawers [data-supply="market"]'], marketView: 'full', extraSizes: true, devices: true },
  { name: 'Keeper opens the face-up market', save: relicPurchaseState('keepersArchive'), click: ['[data-order-card="relic-purchase-test"]'], expect: 'keeperMarket', guidanceOff: true, sizes: ['1280x720'] },
  { name: 'Oracle shows the illustrated market tiers', save: relicPurchaseState('oracleOfTheUnmade'), click: ['[data-order-card="relic-purchase-test"]'], expect: 'oracleMarket', guidanceOff: true, sizes: ['1280x720'] },
  { name: 'relics card (operations)', save: operationsState(['move', 'construct', 'move', 'construct', 'move']), click: ['#relics-handle', '.phone-drawers [data-supply="relics"]'], marketView: 'relics', extraSizes: true, devices: true },
  { name: 'excavate, relics enlarge to choose', save: relicChoiceState(), expect: 'relicChoice', guidanceOff: true, devices: true },
  { name: 'buy, whole-card market', save: buyState(chunks[0], { matter: 8, energy: 8, biomass: 8, data: 8 }), marketView: 'full', buyVisible: true, wholeCards: true, extraSizes: true, devices: true },
  { name: 'buy, whole-card market, long names and a long hand', save: (() => { const s = buyState(longNames, { matter: 8, energy: 8, biomass: 8, data: 8 }); s.players[0].hand = fanHand(10).map(key => card(key, { starter: key === 'move' || key === 'construct' })); return s; })(), marketView: 'full', buyVisible: true, wholeCards: true, extraSizes: true, devices: true },
  { name: 'operations, market panel (shaded)', save: operationsState(['move', 'construct']), click: ['#market-tab', '#market-handle'] },
  ...chunks.map((keys, i) => ({ name: `buy, market ${i + 1}/4 with upgrades`, save: buyState(keys), click: ['#market-tab'], buyVisible: true, extraSizes: i === 0 })),
  // Buy with an empty hand (everything converted or played): the market and Finish Buy must show.
  { name: 'buy, held 2:1 exchange card', save: (() => { const s=buyState(chunks[0]); s.players[0].hand=[card('exchangeProtocol')]; return s; })(), focus: '[data-order-card]' },
  { name: 'buy, 2:1 exchange resource dialog', save: (() => { const s=buyState(chunks[0]); s.players[0].hand=[card('clearingHouse')]; return s; })(), click: ['[data-order-card]'] },
  { name: 'buy, empty hand', save: (() => { const state = buyState(chunks[0]); state.players[0].hand = []; return state; })(), buyVisible: true, extraSizes: true, devices: true },
  // The real way there: convert the whole hand during Operations, and the table passes you to Buy.
  { name: 'buy, after converting the whole hand', save: operationsState(['move', 'construct', 'move', 'construct', 'move']), click: ['#convert-all-button'], buyVisible: true, extraSizes: true },
  { name: 'buy, upgrade chooser', save: buyState(chunks[0]), click: ['#market-tab', '[data-upgrade-offer="move"]'] },
  // A pointed-at upgrade rises over the market beside it, its pay chips still in reach.
  { name: 'buy, pointed-at upgrade', save: buyState(chunks[0]), hover: '#upgrade-market > [data-upgrade-offer="move"][data-upgrade-level="2"]' },
  { name: 'buy, wrapped affordability tooltip', save: buyState(['clearingHouse'], { matter: 4, energy: 0, biomass: 4, data: 0 }), hover: '#market-row button:has([data-art=clearingHouse])', expect: 'wrappedCardTooltip', guidanceOff: true, sizes: ['1280x720'] },
  { name: 'buy, raised Trash pile', save: buyState(chunks[0]), hover: '[data-trash-pile]', expect: 'raisedTrash', guidanceOff: true, sizes: ['1280x720'] },
  { name: 'buy, trash dialog at the four card minimum', save: (() => { const state = buyState(chunks[0]); state.players[0].military = []; state.players[0].trashedBattleCards = ['battle-concentratedFire-1', 'battle-flankingManeuver-1']; return state; })(), click: ['#market-tab', '#open-trash'], expect: 'trashCards', devices: true },
  { name: 'buy, trash dialog', save: buyState(chunks[0]), click: ['#market-tab', '#open-trash'], expect: 'trashCards', devices: true },
  { name: 'buy, raised market card (bottom row)', save: buyState(chunks[2], { matter: 8, energy: 8, biomass: 8, data: 8 }), focus: '#market-row .game-card:not(:disabled)', focusLast: true },
  // Trade pulls out from the left edge; open, it may lie over the map's edge, like an opened comms card.
  { name: 'open trade offer leaves the Log accessible', save: openTradeState(), click: ['#open-comms'], expect: 'tradeComms', devices: 'tablet' },
  ...['no-preference', 'reduce'].map(motion => ({ name: 'turn sun, ' + motion, save: operationsState(['move']), motion, expect: 'turnSun', sizes: ['1280x720'] })),
  { name: 'turn sun, waiting for another player', save: (() => {
    const state = operationsState(['move']);
    state.activePlayer = 1;
    state.players[1].controller = 'human';
    return state;
  })(), expect: 'steadySun', sizes: ['1280x720'] },
  { name: 'trade panel', save: operationsState(['move']), click: ['#open-trade'], devices: true },
  { name: 'game menu', save: operationsState(['move']), click: ['#table-menu-button'], devices: true },
  { name: 'game menu, playtest changes', save: operationsState(['move']), click: ['#table-menu-button', '#playtest-changes summary'] },
  // Rules #military-deck: the military deck is a pile beside In play; it opens like the others.
  { name: 'military deck pile', save: militaryState(), click: ['#military-button'], devices: 'tablet' },
  // Phones: the Table drawer holds the race and the standings table.
  { name: 'standings with units and worlds (Table drawer on phones)', save: piecesState(), click: ['.phone-drawers [data-drawer="table"]'], devices: true },
  // The scoreboard at its fullest: four long-named factions, scores along the race, two-digit counts.
  { name: 'scoreboard, four long-named factions', save: scoreboardState(), expect: 'scoreboard', devices: 'tablet' },
  { name: 'scoreboard, four long-named factions (Table drawer on phones)', save: scoreboardState(), click: ['.phone-drawers [data-drawer="table"]'], expect: 'scoreboard', devices: 'phone' },
  { name: 'relics tab', save: operationsState(['move']), click: ['#relics-tab'] },
  { name: 'battle: escape choice', save: combatState('escape'), devices: true },
  { name: 'battle: paid Explorer escapes', save: combatEscapeState(), devices: true },
  { name: 'battle: tactic choice', save: combatState('tactic'), devices: true },
  { name: 'battle: selected tactic', save: combatState('tactic'), click: ['[data-combat-tactic="concentratedFire"]'], devices: true },
  { name: 'battle: damaged ships', save: combatState('damaged'), devices: true },
  { name: 'battle: relics took a card and a Destroyer', save: combatTakenState(), devices: true },
  { name: 'battle: full public military decks', save: combatState('tactic', true), devices: true },
  { name: 'saved table bar', save: operationsState(['move', 'construct', 'move', 'construct', 'move']), table: true },
  { name: 'shared table, hand', shared: sharedView(operationsState(['move', 'construct', 'probe', 'construct', 'move'])), devices: true },
  { name: 'shared table, market', shared: sharedView(buyState(chunks[1])), click: ['#market-tab'] },
  { name: 'waiting room', lobby: true },
  // Phones held sideways (rulebook #shared-board): the drawers open from the left edge as sheets,
  // a tapped hand card opens whole over the map, Learn to play's note has its own column, and the
  // map has most of the screen while the market is closed.
  { name: 'mat drawer (phones)', save: midGameState(), click: ['.phone-drawers [data-drawer="mat"]'], devices: 'phone' },
  { name: 'comms drawer (phones)', save: midGameState(), click: ['.phone-drawers [data-drawer="comms"]'], devices: 'phone' },
  { name: 'tapped hand card opens whole (phones)', save: operationsState(['move', 'construct', 'probe', 'construct', 'move']), phoneTap: '#hand-row .game-card:nth-child(3)', devices: 'phone' },
  // Learn to play keeps the step's card in the fan (its lit corner does the step), so neither the
  // opened card nor the label lies over the mat row the step lights.
  { name: 'Learn to play, first step (phones)', tutorial: true, cueTap: true, devices: 'phone' },
  // A phone joined to a shared table as "my hand" or as "the whole game" (rulebook #phone-pairing):
  // held sideways both show the map and the hand's fan, with no drawer over them.
  ...['hand', 'game'].map(view => ({ name: `shared table, this device: ${view === 'hand' ? 'my hand' : 'the whole game'} (phones)`, shared: sharedView(operationsState(['move', 'construct', 'probe', 'construct', 'move'])), storage: { [`heirs-device:${TABLE_ID}`]: view }, deviceView: view, devices: 'phone' })),
  { name: 'map share, market closed, guidance off (phones)', save: operationsState(['move', 'construct', 'move', 'construct', 'move']), mapShare: 0.6, guidanceOff: true, devices: 'phone' },
];
// Held upright, a phone shows only the prompt to turn it; turning it removes the prompt at once with
// the game as it was. A narrow desktop window and the waiting room never show it.
const UPRIGHT_CASES = [
  { name: 'phone held upright: turn it sideways', save: operationsState(['move', 'construct', 'probe', 'construct', 'move']), upright: true, device: true },
  { name: 'narrow desktop window, upright (no turn prompt)', save: operationsState(['move', 'construct', 'move', 'construct', 'move']) },
  { name: 'waiting room on a phone held upright', lobby: true, device: true },
];

// ---- A tiny static server with just enough API for the table bar and waiting room. ----
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const LAB_API = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/viewport-lab-api.json'), 'utf8'));
let tableSave = null, sharedTable = null, lastSlack = { px: 99 };
function serve(request, response) {
  const url = new URL(request.url, 'http://local');
  const json = (body, status = 200) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
  if (url.pathname === `/api/tables/${TABLE_ID}`) return json({ id: TABLE_ID, name: 'Fit check table', owner_id: 'fit', revision: 1, rules_version: RULES, save: tableSave, lobby: null, settings: {}, shared_url: null });
  if (url.pathname.startsWith('/api/tables/') && url.pathname.endsWith('/lobby')) return json(LAB_API.lobby);
  if (url.pathname === `/api/shared/${TABLE_ID}`) return json(sharedTable);
  if (url.pathname === `/api/shared/${TABLE_ID}/stream`) { response.writeHead(200, { 'content-type': 'text/event-stream' }); return response.write(': open\n\n'); }
  if (url.pathname.startsWith('/api/')) return Object.hasOwn(LAB_API, url.pathname) ? json(LAB_API[url.pathname]) : json({ error: 'not in fixture' }, 404);
  const [dir, rel] = url.pathname.startsWith('/galactic-reach/') ? [GAME_DIR, url.pathname.slice('/galactic-reach/'.length) || 'index.html']
    : [LAB_DIR, url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/(lab\/)?/, '')];
  const file = path.join(dir, rel);
  if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404); return response.end(); }
  response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  if (file === path.join(GAME_DIR, 'app.js')) return response.end(source);
  if (file === path.join(GAME_DIR, 'adapter.js')) return response.end(adapterSource);
  fs.createReadStream(file).pipe(response);
}

// ---- Chrome DevTools protocol over Node's WebSocket. ----
async function launch(chrome) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gr-fit-'));
  const proc = spawn(chrome, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  // A run that is stopped early must not leave its browser drawing in the background.
  const stop = () => { proc.kill(); };
  const interrupted = () => process.exit(1);
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  process.on('exit', stop); signals.forEach(name => process.on(name, interrupted));
  proc.on('exit', () => { process.off('exit', stop); signals.forEach(name => process.off(name, interrupted)); });
  // A CI runner's first Chrome start reads the browser from a cold disk and can take well over
  // 15 s (later starts take 0.2 s), so wait while Chrome is starting rather than for a fixed
  // guess; stop as soon as it exits, or after a minute, and say what it printed.
  let stderr = '', exited = null, port;
  proc.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
  proc.on('exit', (code, signal) => { exited = signal || `code ${code}`; });
  for (const deadline = Date.now() + 60000; !port && !exited && Date.now() < deadline;) {
    await new Promise(r => setTimeout(r, 100));
    try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* starting */ }
  }
  if (!port) {
    proc.kill();
    throw new Error(`Chrome did not start: ${exited ? `it exited (${exited})` : 'no DevTools port after 60 s'}\n${stderr}`);
  }
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
  let id = 0; const pending = new Map(); const events = [];
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); } else events.forEach(listener => listener(message));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, m => m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const errors = [];
  events.push(m => { if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  await send('Page.enable'); await send('Runtime.enable');
  const navigate = async url => {
    const loaded = new Promise(resolve => { const l = m => { if (m.method === 'Page.loadEventFired') { events.splice(events.indexOf(l), 1); resolve(); } }; events.push(l); });
    await send('Page.navigate', { url }); await loaded;
  };
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  return { send, navigate, evaluate, errors, close: () => { ws.close(); proc.kill(); proc.stderr.destroy(); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}

// Runs in the page: everything a player needs must be inside the viewport and unclipped.
const MEASURE = `(() => {
  const W = innerWidth, H = innerHeight, problems = [];
  const label = e => (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).join('.') : e.tagName.toLowerCase()) + (e.textContent.trim() ? ' "' + e.textContent.trim().replace(/\\s+/g, ' ').slice(0, 40) + '"' : '');
  const shown = e => e.checkVisibility({ visibilityProperty: true, opacityProperty: false });
  const doc = document.scrollingElement;
  const phone = window.__fitMode === 'phone';
  // A phone held sideways (rulebook #shared-board) is one screen like the desktop: only its drawers
  // and the map scroll, and every control is on screen.
  const sideways = phone && W > H;
  if (((!phone || sideways) && doc.scrollHeight > H + 1) || doc.scrollWidth > W + 1) problems.push('page scrolls: ' + doc.scrollWidth + 'x' + doc.scrollHeight);
  // Only a phone held upright shows the prompt to turn it (phone.js): never a tablet or a desktop window.
  if (document.querySelector('#rotate-prompt')?.checkVisibility()) problems.push('the turn-sideways prompt shows');
  if (!phone && matchMedia('(orientation: landscape)').matches && !document.documentElement.classList.contains('market-full')) {
    const bounds = selector => document.querySelector(selector).getBoundingClientRect();
    const deck = bounds('#deck-button'), played = bounds('#in-play-button'), military = bounds('#military-button');
    const hand = bounds('#hand-row'), discard = bounds('#discard-button');
    const actions = [...document.querySelectorAll('#hand-panel .hand-tools .button:not([hidden])')].filter(shown);
    if (hand.width && deck.width && !(deck.right <= played.left && played.right <= military.left &&
        military.right < hand.left && hand.right < discard.left &&
        actions.every(button => discard.right < button.getBoundingClientRect().left))) {
      problems.push('card piles and turn buttons do not leave a clear middle for the hand');
    }
  }
  if (!phone && matchMedia('(orientation: landscape)').matches) {
    const primary = document.querySelector('#board-primary'), convert = document.querySelector('#convert-all-button');
    const mat = document.querySelector('#resource-grid.resource-card'), discard = document.querySelector('#discard-button');
    const tools = primary.parentElement;
    if ([mat, discard, primary, convert].every(shown) && [...tools.querySelectorAll('.button')].filter(shown).length === 2) {
      const m = mat.getBoundingClientRect(), d = discard.getBoundingClientRect();
      const top = primary.getBoundingClientRect(), bottom = convert.getBoundingClientRect();
      if (Math.abs(m.left - d.left) > 1 || Math.abs(m.right - top.right) > 1 || Math.abs(top.right - bottom.right) > 1 ||
        Math.abs(d.top - top.top) > 1 || Math.abs(d.bottom - bottom.bottom) > 1 || top.bottom >= bottom.top) {
        problems.push('Discard and the turn buttons are not flush under the resource tracker');
      }
      const words = convert.firstElementChild.getBoundingClientRect(), symbols = convert.querySelector('.conversion-symbols').getBoundingClientRect();
      if (!symbols.height || symbols.top < words.bottom - 1) problems.push('Convert all needs its resource symbols below the label');
    }
  }
  // Containers allowed to scroll their own reference content. Phone combat mats are a
  // scrollable drawer; check-combat-mats.cjs checks its bounds and taps offscreen controls.
  const scrollers = '#game-log, .card-choice-row, .playtest-changes, .combat-history, .discard-scroll, .pile-dialog, #trash-dialog, #rules-dialog, #map-key-dialog, #relic-catalog-dialog, .sector-popover, .chain-details, .board-stage.map-zoomed .board-map-region'
    + (sideways ? ', .board-map-region, #market-panel, #relics-panel, .resource-panel, .board-shared, .prestige-track, .trade-panel, .phase-stepper, body.menu-open .topbar, .phone-card-sheet .game-card, .card-table-battle .combat-card-row, .combat-dialog.combat-mats'
      : phone ? ', .board-map-region, .console, .resource-panel, .board-shared, .phase-stepper, #hand-panel .hand-tools, .trade-panel' : '');
  if (sideways) {
    // Finger-sized controls: the rail, the map tools, the turn's buttons, an opened card's corners,
    // the supply's tabs and a battle's buttons are at least 44 px each way; each hand card shows a
    // strip at least that wide.
    for (const e of document.querySelectorAll('.phone-drawers button, #open-trade, #table-menu-button, .map-tools .button, #hand-panel .hand-tools .button, .phone-card-close, .phone-card-sheet .corner-button, body[data-drawer="supply"] .console-tab, .combat-options .button')) {
      if (!shown(e)) continue;
      const r = e.getBoundingClientRect();
      if (r.width > 1 && (r.width < 43.5 || r.height < 43.5)) problems.push('tap target under 44 px: ' + label(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
    // The turn's buttons are narrow ("Pass &" over "buy") and no taller than the hand's band; an open
    // mat's pile counts end above the hand.
    const band = document.querySelector('#hand-row')?.getBoundingClientRect();
    for (const e of document.querySelectorAll('#hand-panel .hand-tools .button')) if (shown(e) && band && e.getBoundingClientRect().height > band.height + 0.5) problems.push('turn button taller than the hand: ' + label(e));
    const primary = document.querySelector('#board-primary');
    if (shown(primary) && primary.getBoundingClientRect().width > 80) problems.push('main turn button not stacked narrow: ' + Math.round(primary.getBoundingClientRect().width) + ' px');
    if (document.body.dataset.drawer === 'mat') for (const count of document.querySelectorAll('.pile-stats > button[id] strong')) if (band && count.getBoundingClientRect().bottom > band.top + 0.5) problems.push('mat pile count under the hand: ' + label(count.closest('button')));
    // (A hand too big for that scrolls sideways: the cards in view are judged.)
    const strip = document.querySelector('#hand-row')?.getBoundingClientRect();
    const hand = [...document.querySelectorAll('#hand-row > .game-card')].filter(card => { const r = card.getBoundingClientRect(); return shown(card) && r.left >= strip.left - 1 && r.left < strip.right - 2; });
    hand.forEach((card, i) => { const r = card.getBoundingClientRect(), next = hand[i + 1]?.getBoundingClientRect(); const strip = next && next.left > r.left ? Math.min(r.width, next.left - r.left) : r.width;
      if (strip < 43.5 || r.height < 43.5) problems.push('hand card under 44 px: ' + label(card).slice(0, 40) + ' ' + Math.round(strip) + 'x' + Math.round(r.height)); });
    // A note has one place, the column at the right edge: never over the map or an opened card.
    const note = document.querySelector('#gr-coach:popover-open:not(.in-dialog)');
    if (note && getComputedStyle(note).visibility !== 'hidden') {
      const n = note.getBoundingClientRect(), overlaps = r => r.width > 1 && r.left < n.right - 1 && r.right > n.left + 1 && r.top < n.bottom - 1 && r.bottom > n.top + 1;
      if (n.right > W + 1 || n.bottom > H + 1 || n.top < -1) problems.push('guidance note outside viewport: ' + [n.left, n.top, n.right, n.bottom].map(Math.round));
      if (overlaps(document.querySelector('.board-map-region').getBoundingClientRect())) problems.push('guidance note lies over the map');
      const sheet = document.querySelector('.phone-card-sheet:not([hidden]) .game-card');
      if (sheet && overlaps(sheet.getBoundingClientRect())) problems.push('guidance note lies over the opened card');
      for (const e of document.querySelectorAll('#hand-panel .hand-tools .button, .map-tools .button')) if (shown(e) && overlaps(e.getBoundingClientRect())) { problems.push('guidance note covers ' + label(e)); break; }
    }
  }
  const modal = document.querySelector('dialog[open], body.menu-open');
  const scope = modal || document;
  // Hand cards are held as card tops that clip on purpose; a raised (pointed-at or focused)
  // card is checked like any other. Each top must still show its name and gain/cost row.
  const FOLDED = ':is(#hand-row, .market-cards, .relic-row) .game-card:not(:hover):not(:focus):not(:focus-within)';
  // A phone held sideways shows only card tops in its hand (a tap opens a card whole in its own sheet).
  const folded = e => e.closest(FOLDED) || (sideways && e.closest('#hand-row'));
  // Card tops exist in the table layout; a phone shows whole cards in its drawers.
  for (const top of phone ? [] : document.querySelectorAll(FOLDED)) {
    if (!shown(top)) continue;
    const t = top.getBoundingClientRect();
    if (t.top < -1 || t.bottom > H + 1 || t.left < -1 || t.right > W + 1) problems.push('card top outside viewport: ' + label(top));
    // A top shows its one-line headline, its effect in icons, or its effect, whichever it shows.
    // A card's summary: its corner symbols where it has them (rules #card-corners), else its one-line effect.
    // A resting hand card never shows text cut with an ellipsis: a rules line that does not fit whole
    // and a name that does not fit are visually hidden, and a card with neither symbols nor name
    // shows its picture (or emblem) instead.
    const inHand = Boolean(top.closest('#hand-row'));
    const seen = e => e && e.getClientRects().length && !(inHand && getComputedStyle(e).clipPath.includes('inset(50%)'));
    // A card drawn as its printed face (rules #card-face): in the market and relic rows the face is the
    // card; a resting hand card shows only its corner symbols, or its picture where it has none, and
    // never its name or text.
    const face = top.matches('.face-card') && top.querySelector(':scope > .card-face');
    const picture = face && seen(face) && [...face.querySelectorAll('.cf-art:not([hidden]), .cf-backdrop')].some(seen);
    if (face && inHand && seen(face) && getComputedStyle(face.querySelector('.cf-shade')).display !== 'none') problems.push('resting hand card shows its name and text: ' + label(top));
    const summary = face ? (inHand ? [top.querySelector(':scope > .card-symbols')].find(seen) || null : face.querySelector('.cf-sheet'))
      : [top.querySelector('.card-symbols'), top.querySelector('.card-headline'), top.querySelector('.card-icons'), top.querySelector('.card-effect')].find(seen)
      || (inHand ? null : top.querySelector('.card-symbols') || top.querySelector('.card-headline') || top.querySelector('.card-effect'));
    if (inHand) for (const e of top.querySelectorAll(':scope > :is(.card-name, .card-headline, .card-effect)')) {
      if (seen(e) && getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) problems.push('hand text cut with an ellipsis: ' + label(e) + ' in ' + label(top));
    }
    // Overlapping tops must leave each card's gain badge visible, not under its neighbour.
    // An open Sector Scan (a popover over the map) or Trade panel may cover card tops while it is open.
    if (!document.querySelector(':is(dialog[open], body.menu-open, .sector-popover:popover-open, .trade-drawer.open, :is(#hand-row, .market-cards) .game-card:is(:hover, :focus, :focus-within))')) for (const chip of top.querySelectorAll('.card-footer .resource-chip')) {
      const c = chip.getBoundingClientRect(), hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
      if (!hit || !top.contains(hit)) { problems.push('gain badge covered in ' + label(top)); break; }
    }
    // A resting hand card shows only its symbols (rules #card-corners): its name is for screen readers then.
    const symbols = top.querySelector(':scope > .card-symbols'), nameEl = top.querySelector('.card-name');
    const nameShown = face ? false : inHand ? Boolean(seen(nameEl)) : !(symbols && symbols.getClientRects().length && nameEl && getComputedStyle(nameEl).clipPath.includes('inset(50%)'));
    // A resting hand card is always identifiable: by its symbols, a rules line, its name or its picture.
    if (inHand && !summary && !nameShown && !picture && !seen(top.querySelector(':scope > .card-art'))) problems.push('card top shows nothing: ' + label(top));
    // Only level I starters print a gain badge; an empty footer has nothing to show.
    const footer = top.querySelector('.card-footer');
    // In the hand, a top's text and badges must end before its right-hand neighbour begins.
    const next = top.closest('#hand-row') && top.nextElementSibling;
    if (next && !document.querySelector('#hand-row .game-card:is(:hover, :focus, :focus-within)')) {
      const limit = next.getBoundingClientRect().left;
      const parts = [nameShown ? top.querySelector('.card-name') : null, summary, ...top.querySelectorAll('.card-footer .resource-chip, .card-footer .level-badge')].filter(Boolean);
      // The hand is a fan of turned cards (rules #card-corners): test what lies on top of each part,
      // not bounding boxes, which a turned card overstates.
      const under = parts.find(part => { const t = part.getBoundingClientRect(); if (!(t.width > 0)) return false;
        return [t.left + 2, t.left + t.width / 2, t.right - 2].some(x => { const hit = document.elementFromPoint(x, t.top + t.height / 2)?.closest('#hand-row > .game-card'); return hit && hit !== top; }); });
      if (under) problems.push('hand text under the next card: ' + label(under) + ' in ' + label(top));
    }
    for (const part of [nameShown ? top.querySelector('.card-name') : null, footer?.textContent.trim() || footer?.querySelector('.resource-chip') ? footer : null, summary].filter(Boolean)) {
      const p = part.getBoundingClientRect();
      if (p.height < 4 || p.top < t.top - 1 || p.bottom > t.bottom + 1) { problems.push('card top hides ' + label(part) + ' in ' + label(top)); break; }
    }
  }
  for (const e of scope.querySelectorAll('*')) {
    if (!shown(e) || e.closest(scrollers) || folded(e) || e.closest('.cf-ghost, .cf-floater')) continue;
    const r = e.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1) continue; // empty or visually hidden (sr-only)
    const clips = /(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowY + getComputedStyle(e).overflowX);
    // Visually hidden text (clip-path: inset(50%)) is read by screen readers, not shown.
    // A phone truncates its one-line turn strip on purpose (the full text is in the menu).
    const phoneBattleScroll = phone && e.matches('.combat-dialog.card-table-battle');
    if (clips && !(phone && getComputedStyle(e).textOverflow === 'ellipsis') && ((!phoneBattleScroll && e.scrollHeight > e.clientHeight + 2) || e.scrollWidth > e.clientWidth + 2) && !getComputedStyle(e).clipPath.includes('inset(50%)') && !e.matches('.board-map-region, .galaxy-board, .score-name, .card-type, .card-art, input, textarea') && !e.closest('[aria-hidden="true"]'))
      problems.push('clipped content: ' + label(e) + ' ' + e.scrollWidth + 'x' + e.scrollHeight + ' in ' + e.clientWidth + 'x' + e.clientHeight);
    if (e.matches('button, a[href], select, input, textarea, .game-card, .score-card, .resource-box, .hex, dialog[open], .lobby-seat') && !e.closest('.sr-only, .skip-link, .skip')) {
      if (r.left < -1 || r.right > W + 1 || ((!phone || sideways) && (r.top < -1 || r.bottom > H + 1))) problems.push('outside viewport: ' + label(e) + ' [' + [r.left, r.top, r.right, r.bottom].map(Math.round) + ']');
    }
    // Cards may not clip their own text (buttons hide overflow inside their box).
    // (A face card is its sheet, checked with the faces below: a raised one grows past its slot.)
    if (e.matches('.game-card, .military-card, .combat-tactic, .trade-offer, .score-card, .resource-box, .combat-options .button') && !e.matches('.score-card:is(:hover, :focus-within), .face-card') && e.scrollHeight > e.clientHeight + 2)
      problems.push('card text cut: ' + label(e) + ' ' + e.scrollHeight + ' > ' + e.clientHeight);
    // Overflow above a box (centred button content) is not counted by scrollHeight.
    if (e.matches('.game-card:not(.face-card), .score-card, .resource-box')) for (const child of e.children) {
      const c = child.getBoundingClientRect();
      if (child.textContent.trim() && shown(child) && child.getAttribute('aria-hidden') !== 'true' && !getComputedStyle(child).clipPath.includes('inset(50%)') && c.height < 4) { problems.push('card line squeezed: ' + label(e) + ' (' + label(child) + ')'); break; }
      if (c.height && !child.matches('.score-overview, .pile-place:is(:hover, :focus-visible) > .po-face') && (c.top < r.top - 1 || c.bottom > r.bottom + 1)) { problems.push('card content escapes: ' + label(e) + ' (' + label(child) + ')'); break; }
    }
  }
  // Every face shown keeps its parts in place, whole (rules #card-face), and a raised face stays in the window.
  problems.push(...${FACE_PROBLEMS(':root')});
  for (const sheet of document.querySelectorAll(':is(#hand-row, .market-cards, .relic-row) .face-card:is(:hover, :focus, :focus-within) .cf-sheet')) {
    const r = sheet.getBoundingClientRect();
    if (shown(sheet) && !modal && !sideways && (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1)) problems.push('raised card face outside viewport: ' + label(sheet.closest('.game-card')));
    // A raised face lies over its neighbours, never under another card or panel.
    const top = shown(sheet) && !modal && !sideways && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (top && !sheet.closest('.game-card').contains(top)) problems.push('raised card face under ' + label(top) + ': ' + label(sheet.closest('.game-card')));
  }
  // A raised upgrade's pay chips stay in reach.
  for (const chip of document.querySelectorAll('#upgrade-market > .face-offer:is(:hover, :focus-visible) .pay-chip')) {
    if (!shown(chip) || modal) continue;
    const c = chip.getBoundingClientRect(), hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    if (!hit || !chip.contains(hit)) problems.push('raised upgrade covers its pay chip: ' + label(chip.closest('.game-card')));
  }
  // Every button on a raised card must be reachable: nothing may lie over its centre.
  // (A phone opens a tapped card whole in its own sheet instead: its hand cards do not rise.)
  for (const button of document.querySelectorAll(':is(#hand-row, .market-cards) .game-card:is(:hover, :focus, :focus-within) :is(.card-buttons .button, .corner-button)')) {
    if (!shown(button) || modal || sideways) continue;
    const b = button.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    if (!hit || !button.contains(hit)) problems.push('raised card button covered: ' + label(button) + ' by ' + (hit ? label(hit) : 'nothing'));
  }
  // A raised card may lie over the map and over cards in its own hand or supply, never over
  // another control (the bank, the piles, the turn's buttons, standings or menus).
  for (const raised of document.querySelectorAll(':is(#hand-row, .market-cards, .relic-row) .game-card:is(:hover, :focus, :focus-within)')) {
    if (modal || sideways) break;
    const home = raised.closest('#hand-row, #market-panel, #relics-panel'), own = raised.closest('#market-panel, #relics-panel') ? '#market-panel, #relics-panel' : '#hand-row';
    const r = raised.getBoundingClientRect();
    const under = [...document.querySelectorAll('button, a[href], select, input, textarea, summary, .game-card, .score-card, .resource-box')]
      .find(e => !raised.contains(e) && !e.closest(own) && !e.closest('.hex') && home && shown(e) && (() => { const c = e.getBoundingClientRect(); return c.width > 1 && c.height > 1 && c.left < r.right - 1 && c.right > r.left + 1 && c.top < r.bottom - 1 && c.bottom > r.top + 1; })());
    if (under) problems.push('raised card ' + label(raised).slice(0, 60) + ' overlaps ' + label(under));
  }
  // A guidance note (guide.js) may lie over the map, beside what it describes: it must be wholly
  // on screen, never cover the element it points at, and point at it with its arrow.
  for (const note of document.querySelectorAll('#gr-coach')) {
    const style = getComputedStyle(note);
    if (note.hidden || style.display === 'none' || style.visibility === 'hidden' || note.closest('dialog')) continue;
    const n = note.getBoundingClientRect();
    if (!phone && (n.left < -1 || n.top < -1 || n.right > W + 1 || n.bottom > H + 1)) problems.push('guidance note outside viewport: ' + [n.left, n.top, n.right, n.bottom].map(Math.round));
    const target = document.querySelector('.gr-coach-target');
    if (target && !phone) {
      const t = target.getBoundingClientRect();
      const overlap = Math.max(0, Math.min(n.right, t.right) - Math.max(n.left, t.left)) * Math.max(0, Math.min(n.bottom, t.bottom) - Math.max(n.top, t.top));
      if (overlap > 0.15 * t.width * t.height) problems.push('guidance note covers its own target: ' + label(target));
      const pointer = document.querySelector('.gr-coach-pointer:not([hidden])');
      const textual = [...document.querySelectorAll('.game-card, .panel, #fleet-glance, .log-panel, .relic-row, .resource-box, #prestige-track, .phase-stepper, .pile-stats > button, #map-legend-corner, .board-heading, .console-tab, #board-primary, #open-trade, #convert-all-button')]
        .filter(e => shown(e) && !e.contains(target) && !target.contains(e) && !e.closest('#gr-coach'))
        .find(e => { const r = e.getBoundingClientRect(); return Math.max(0, Math.min(n.right, r.right) - Math.max(n.left, r.left)) * Math.max(0, Math.min(n.bottom, r.bottom) - Math.max(n.top, r.top)) > 0.08 * n.width * n.height; });
      // While a card is being dragged, or a Sector Scan offers its choices, the table is crowded with
      // lit hexes and that panel: the note stays beside its target and may overlap other text briefly.
      const transient = document.body.classList.contains('cf-drag-active') || document.querySelector('#sector-popover:popover-open');
      if (textual && !transient) problems.push('guidance note lies over other text: ' + label(textual));
      if (!['top', 'bottom', 'left', 'right'].includes(note.dataset.side) && !pointer) problems.push('guidance note does not point at its target: ' + label(target));
    }
  }
  // A guidance note, on the table or in a window, prints one step
  // larger than the table's small print (guide.css --note-step), its symbols 1.3 times its text's
  // height. The resource card (rulebook #player-mat) shows four clock faces, in one line or in rows
  // of two; each face's symbol is at least as tall as a hex drawn on the board (measured; a zoomed
  // map is a magnifier and is not compared) and shows the ghost rendering exactly where it is 24 px
  // or more on screen (icons.js). The card lies over none of your hand, the comms, the turn's
  // buttons, the piles or the map tools; on a phone held sideways it also stays clear of the map's
  // region and the guidance note's column (in the Mat drawer it lies in the sheet above your hand).
  {
    for (const note of document.querySelectorAll('#gr-coach')) {
      if (note.hidden || !note.getClientRects().length || getComputedStyle(note).display === 'none') continue;
      const text = note.querySelector('.gr-coach-text'), size = text ? parseFloat(getComputedStyle(text).fontSize) : 0;
      if (text && shown(text) && size < 13.5) problems.push('guidance note text under 13.5 px: ' + size + ' px');
      for (const glyph of note.querySelectorAll('.hx-glyph')) {
        const g = getComputedStyle(glyph);
        if (shown(glyph) && parseFloat(g.height) < 1.25 * parseFloat(g.fontSize)) problems.push('guidance note symbol under 1.25 times its text: ' + glyph.getAttribute('aria-label'));
      }
    }
    const card = document.querySelector('#resource-grid.resource-card');
    const faces = card && shown(card) ? [...card.querySelectorAll(':scope > .resource-face')].filter(shown) : [];
    if (card && shown(card) && faces.length !== 4) problems.push('the resource card shows ' + faces.length + ' faces, not 4');
    if (faces.length === 4) {
      const hex = document.querySelector('#galaxy-board .hex')?.getBoundingClientRect(), zoomed = document.querySelector('.board-stage.map-zoomed');
      const rows = [...new Set(faces.map(f => Math.round(f.getBoundingClientRect().top)))], lefts = [...new Set(faces.map(f => Math.round(f.getBoundingClientRect().left)))];
      // A landscape table stands the faces in one column at the right (rulebook #player-mat); a phone
      // keeps them in one line along its top edge or two by two in its Mat drawer, an upright table in one line.
      const column = rows.length === 4 && lefts.length === 1;
      if (!phone && innerWidth > innerHeight && !column) problems.push('the card’s faces do not stand in one column on a landscape table');
      if (!(column || rows.length === 1 || (rows.length === 2 && faces.filter(f => Math.abs(f.getBoundingClientRect().top - rows[0]) < 1).length === 2))) problems.push('the card’s faces are neither in one column, in one line nor in rows of two');
      for (const face of faces) {
        const symbol = face.querySelector(':scope > .resource-symbol'), svg = symbol?.querySelector('svg'), ghost = symbol?.querySelector('.hx-r-ghost');
        if (!svg) { problems.push('a card face has no symbol: ' + face.dataset.resource); continue; }
        const onScreen = svg.getBoundingClientRect();
        if (hex?.height && !zoomed && Math.min(onScreen.width, onScreen.height) < hex.height - 0.5) problems.push('card symbol smaller than a board hex: ' + face.dataset.resource + ' ' + onScreen.height.toFixed(1) + ' px, hex ' + hex.height.toFixed(1) + ' px');
        if (!ghost) problems.push('card symbol carries no ghost rendering: ' + face.dataset.resource);
        else if (Math.abs(onScreen.width - 24) > 0.5 && (getComputedStyle(ghost).display !== 'none') !== onScreen.width > 24) problems.push('card symbol shows the wrong rendering at ' + onScreen.width.toFixed(1) + ' px: ' + face.dataset.resource);
      }
      // (On a phone another drawer's sheet lies over the card while it is open.)
      const c = card.getBoundingClientRect(), inDrawer = !!card.closest('body[data-drawer="mat"]') && phone, covered = phone && !!document.querySelector('body:is([data-drawer="comms"], [data-drawer="table"], [data-drawer="supply"])');
      const overlaps = r => r.width > 1 && r.height > 1 && c.left < r.right - 1 && c.right > r.left + 1 && c.top < r.bottom - 1 && c.bottom > r.top + 1;
      const clear = '#hand-row, #hand-row > .game-card:not(:hover, :focus-within, .gr-card-stays), .log-panel:not(.open), #hand-panel .hand-tools > :not([hidden]), .pile-stats > button[id], .map-tools > :not([hidden]), .table-menu-button, .phone-drawers'
        + (sideways && !inDrawer ? ', #gr-coach:popover-open:not(.in-dialog)' : '');
      const under = [...document.querySelectorAll(clear)].filter(e => shown(e) && !card.contains(e) && !e.contains(card) && !(inDrawer && e.closest('.resource-panel'))).find(e => overlaps(e.getBoundingClientRect()));
      if (under && !covered) problems.push('the resource card lies over ' + label(under));
      const region = document.querySelector('.board-map-region')?.getBoundingClientRect();
      if (sideways && !inDrawer && region && overlaps(region)) problems.push('the resource card lies over the map’s region');
      if (!phone && matchMedia('(orientation: landscape)').matches) {
        const controls = ['#relics-handle', '#market-handle'].map(s => document.querySelector(s));
        if (controls.some(e => !shown(e))) problems.push('Relics and Market should show at the upper right');
        else {
          const [relics, market] = controls.map(e => e.getBoundingClientRect());
          if (!(Math.abs(relics.top - market.top) <= 1 && relics.right < market.left && market.top < innerHeight / 4 && market.left > innerWidth / 2))
            problems.push('Relics and Market should share a row in the upper-right corner');
          if (document.body.classList.contains('parallel-play')) {
            const entries = [...card.querySelectorAll('.dial-legend > span')].map(e => e.getBoundingClientRect());
            if (entries.length !== 4 || entries.some((r, i) => i && (r.top < entries[i - 1].bottom - 1 || Math.abs(r.left - entries[0].left) > 1))) problems.push('the resource key does not stand its four entries one above another');
            if (market.top < 0 || market.bottom > c.top + 1) problems.push('Relics and Market do not stand on screen above the resource tracker');
          }
        }
      }
    }
  }
  // A toast may lie over reference text, never over a card, a control or the map.
  for (const toast of document.querySelectorAll('.toast')) {
    const t = toast.getBoundingClientRect();
    const under = [...document.querySelectorAll('button, a[href], select, .game-card, .resource-box, .score-card, .hex')]
      .find(e => !toast.contains(e) && shown(e) && (() => { const r = e.getBoundingClientRect(); return r.width > 1 && r.left < t.right - 1 && r.right > t.left + 1 && r.top < t.bottom - 1 && r.bottom > t.top + 1; })());
    if (under) problems.push('toast covers ' + label(under));
  }
  if (!phone && !modal && !document.querySelector(':is(#hand-row, .market-cards, .relic-row) .game-card:is(:hover, :focus, :focus-within)')) for (const hex of document.querySelectorAll('.hex')) {
    // The centre and both side edges of every hex must be clickable.
    const r = hex.getBoundingClientRect(), y = r.top + r.height / 2;
    const blocked = [0.06, 0.5, 0.94].map(f => [r.left + r.width * f, y]).find(([x]) => { const hit = document.elementFromPoint(x, y); return !hit || !hex.contains(hit) && !hit.closest('.sector-popover, .piece-popover.pinned, .log-panel.open, .trade-drawer.open, #gr-coach, .gr-coach-pointer, .gr-stage, .market-full :is(.market-sheet, #market-panel, #upgrade-group), .market-relics #relics-panel'); });
    if (blocked) { const hit = document.elementFromPoint(...blocked); problems.push('hex covered at ' + Math.round(blocked[0]) + ',' + Math.round(y) + ' by ' + (hit ? label(hit) : 'nothing')); break; }
  }
  if (!phone) {
    const legend = document.querySelector('#map-legend-corner'), round = document.querySelector('.phase-stepper');
    if (shown(legend) && shown(round)) {
      const a = legend.getBoundingClientRect(), b = round.getBoundingClientRect();
      if (Math.abs(a.left - b.left) > 1 || Math.abs(a.width - b.width) > 1 || b.bottom > a.top + 1) problems.push('the round tracker should sit above and align with the build legend');
    }
  }
  // The map fills the space left to it. On a landscape table it reaches between the left-hand
  // panels, so it must be snug: some hex lies within a few pixels of a panel or of its region's
  // edge (a map that could still grow fails). Elsewhere it fills at least 85% of its region.
  const region = document.querySelector('.board-map-region'), board = document.querySelector('#galaxy-board');
  if (!phone && region && board && shown(board) && !document.querySelector('.board-stage.map-zoomed')) {
    const r = region.getBoundingClientRect(), b = board.getBoundingClientRect(), limit = Math.min(r.width, r.height * 1.0543);
    // An open comms log lies over the map, which keeps the size it has beside the closed card, so
    // that state is not measured.
    if (matchMedia('(orientation: landscape)').matches) {
      if (!document.querySelector('.log-panel.open')) {
        const hexes = [...board.querySelectorAll('.hex')].map(hex => hex.getBoundingClientRect());
        const panels = [...document.querySelectorAll('#prestige-track, .standings-stats, .phase-stepper, .log-panel, .map-tools, #map-legend-corner, #hand-row, .pile-stats > button[id], #resource-grid, #hand-panel .hand-tools > :not([hidden]), .table-menu-button, #market-handles')].filter(shown);
        const apart = (h, o) => Math.max(o.left - h.right, h.left - o.right, o.top - h.bottom, h.top - o.bottom, 0);
        const gaps = [['region left', Math.min(...hexes.map(h => h.left)) - r.left], ['region top', Math.min(...hexes.map(h => h.top)) - r.top], ['region bottom', r.bottom - Math.max(...hexes.map(h => h.bottom))],
          ...panels.map(e => { const o = e.getBoundingClientRect(); return [label(e).slice(0, 40), Math.min(...hexes.map(h => apart(h, o)))]; })];
        // The fit leaves space around the table's default map after searching for a clear fit.
        // Allow that margin, the 6-unit gap, two search steps and a few pixels.
        const zoomNow = Number(document.documentElement.style.getPropertyValue('--table-zoom')) || 1;
        const mapScale = Number(getComputedStyle(document.body).getPropertyValue('--map-fit-scale')) || 1;
        const margin = (1 / mapScale - 1) * b.width / 2;
        const [near, snug] = gaps.reduce((a, g) => g[1] < a[1] ? g : a), slack = margin + 6 * zoomNow + 0.02 * b.width + 6;
        if (!(snug <= slack)) problems.push('map not snug: ' + Math.round(snug) + 'px from the nearest panel or edge, ' + near + ' (allowed ' + Math.round(slack) + 'px)' + ' ' + JSON.stringify(gaps.map(g => [g[0].slice(0, 18), Math.round(g[1])])) + ' region ' + [r.left, r.top, r.width, r.height].map(Math.round) + ' board ' + [b.left, b.top, b.width, b.height].map(Math.round));
      }
    } else if (b.width < 0.85 * limit) problems.push('map too small: ' + Math.round(b.width) + 'px of a ' + Math.round(limit) + 'px space');
  }
  // No wasted felt on a wide desktop table: the largest rectangle of table not covered by any piece
  // or hex stays under 4% of the window (measured on an 8px grid).
  // Only the table during a game is measured (not a waiting room, nor a shared table's top bar).
  // With the market drawer closed (rulebook #shared-board) the map is limited by the window's
  // height, so the closed market's room shows as felt beside the centred map: that state alone is
  // not measured (at 1920x1080 an empty 568x736 area, 20% of the window). Nor are the market's or
  // the relics' cards over it: the map keeps that same place under them, and they cover only their cards.
  const tableArea = document.querySelector('.app-shell')?.getBoundingClientRect();
  const drawerClass = name => document.documentElement.classList.contains('market-drawer') && document.documentElement.classList.contains(name);
  const marketClosed = drawerClass('market-closed') || ((drawerClass('market-full') || drawerClass('market-relics')) && drawerClass('market-no-column'));
  if (!phone && !modal && !marketClosed && tableArea?.height && document.querySelector('#galaxy-board .hex') && [1920, 2000].includes(innerWidth) && [1080, 1075].includes(innerHeight) && !document.querySelector('.game-card:is(:hover, :focus, :focus-within), .log-panel.open, .board-stage.map-zoomed')) {
    const pieces = [...document.querySelectorAll('.hex, #hand-row, #prestige-track, .standings-stats, .phase-stepper, .log-panel, #map-legend-corner, .map-tools > :not([hidden]), .relic-row > *, #relics-panel > .section-intro, #market-row > .game-card, #upgrade-market > .game-card, #resource-grid, #hand-row > .game-card, .pile-stats > button, #hand-panel .hand-tools > :not([hidden]), .table-menu-button, .toast, .market-full .market-sheet')].filter(shown).map(e => e.getBoundingClientRect()).filter(r => r.width > 1 && r.height > 1);
    const cell = 8, cols = Math.ceil(innerWidth / cell), rows = Math.ceil(innerHeight / cell), heights = new Array(cols).fill(0);
    const covered = new Uint8Array(cols * rows);
    // Everything outside the table area counts as covered.
    pieces.push(...[[0, 0, innerWidth, tableArea.top], [0, tableArea.bottom, innerWidth, innerHeight], [0, 0, tableArea.left, innerHeight], [tableArea.right, 0, innerWidth, innerHeight]].map(([left, top, right, bottom]) => ({ left, top, right, bottom })));
    for (const r of pieces) for (let y = Math.max(0, Math.floor(r.top / cell)); y < Math.min(rows, Math.ceil(r.bottom / cell)); y++) for (let x = Math.max(0, Math.floor(r.left / cell)); x < Math.min(cols, Math.ceil(r.right / cell)); x++) covered[y * cols + x] = 1;
    let best = 0, at = null;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) heights[x] = covered[y * cols + x] ? 0 : heights[x] + 1;
      const stack = [];
      for (let x = 0; x <= cols; x++) {
        const h = x < cols ? heights[x] : 0;
        while (stack.length && heights[stack.at(-1)] >= h) {
          const top = stack.pop(), width = stack.length ? x - stack.at(-1) - 1 : x, area = heights[top] * width;
          if (area > best) { best = area; at = [(stack.length ? stack.at(-1) + 1 : 0) * cell, (y - heights[top] + 1) * cell, width * cell, heights[top] * cell]; }
        }
        stack.push(x);
      }
    }
    const share = best * cell * cell / (innerWidth * innerHeight);
    if (share > 0.04) problems.push('wasted felt: an empty ' + at[2] + 'x' + at[3] + ' rectangle at ' + at[0] + ',' + at[1] + ' (' + (share * 100).toFixed(1) + '% of the window)');
  }
  // Supply pieces never lie on one another (a raised or open piece may).
  if (!phone && !modal && !document.querySelector('.game-card:is(:hover, :focus, :focus-within)')) {
    const pieces = [...document.querySelectorAll('#upgrade-market, #open-trash, #market-row > .game-card, #relics-panel > .section-intro, .relic-row, .phase-stepper, .board-toolbar, .console-nav, #hand-panel .hand-tools, .resource-grid, .map-legend-corner, .prestige-track, .log-panel')].filter(shown);
    const box = e => e.getBoundingClientRect();
    outer: for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
      const a = pieces[i], c = pieces[j];
      if (a.contains(c) || c.contains(a) || a.matches('.log-panel.open') || c.matches('.log-panel.open')) continue;
      const p = box(a), q = box(c);
      if (p.width > 1 && q.width > 1 && p.left < q.right - 2 && p.right > q.left + 2 && p.top < q.bottom - 2 && p.bottom > q.top + 2) { problems.push('pieces overlap: ' + label(a) + ' and ' + label(c)); break outer; }
    }
  }
  // Spare height in the tightest card: how far wider fonts can push before text is cut.
  const natural = document.createElement('style');
  natural.textContent = '.game-card > * { flex-grow: 0 !important; margin-bottom: 0 !important; }';
  document.head.append(natural);
  let slack = { px: 99, card: '' };
  for (const card of [...scope.querySelectorAll('.game-card')].filter(card => shown(card) && !folded(card))) {
    // A face's spare room is the picture above its shade: how far its words can grow before they leave the card.
    const sheet = card.querySelector(':scope > .card-face .cf-sheet'), shade = sheet?.querySelector('.cf-shade');
    if (sheet && shown(shade)) { const px = Math.round(shade.getBoundingClientRect().top - sheet.getBoundingClientRect().top); if (px < slack.px) slack = { px, card: card.querySelector('.card-name')?.textContent || '' }; continue; }
    const last = [...card.children].filter(shown).at(-1);
    const pad = parseFloat(getComputedStyle(card).paddingBottom) + parseFloat(getComputedStyle(card).borderBottomWidth);
    const px = last ? Math.round(card.getBoundingClientRect().bottom - pad - last.getBoundingClientRect().bottom) : 99;
    if (px < slack.px) slack = { px, card: card.querySelector('.card-name')?.textContent || '' };
  }
  natural.remove();
  return { problems: problems.slice(0, 12), slack };
})()`;

async function runCase(browser, origin, testCase, viewport) {
  const [width, height, scale = 1] = viewport;
  const touch = testCase.device || false;
  // The screen is the window's size: a phone's screen is phone-sized, a tablet's is not (phone.js).
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: touch, screenWidth: width, screenHeight: height });
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
  // Measure a still table: your hand's turn pulse (and other motion) rests under reduced motion.
  // A case may ask for full motion ('no-preference') instead.
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: testCase.motion || 'reduce' }] });
  if (testCase.lobby) {
    await browser.navigate(`${origin}/?game=galactic-reach#lobby/${TABLE_ID}`);
  } else {
    await browser.navigate(`${origin}/galactic-reach/rulebook.html`);
    await browser.evaluate(`localStorage.clear(); ${testCase.guidanceOff ? "localStorage.setItem('galactic-reach-guide-v1', JSON.stringify({ enabled: false, seen: {} }));" : ''} ${Object.entries(testCase.storage || {}).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(' ')} ${testCase.table || testCase.tutorial ? '' : `localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(JSON.stringify(testCase.save))});`} true`);
    tableSave = testCase.table ? { state: clone(testCase.save), turnHistory: { pending: null, undo: null } } : null;
    sharedTable = testCase.shared || null;
    await browser.navigate(`${origin}/galactic-reach/${testCase.table ? `?table=${TABLE_ID}` : testCase.shared ? `?shared=${TABLE_ID}` : testCase.tutorial ? '?tutorial=1' : ''}`);
  }
  // A shared or saved table loads its seats after the page, then fits again: let it settle.
  await browser.evaluate(`new Promise(r => setTimeout(r, ${testCase.shared || testCase.table ? 900 : testCase.tutorial ? 1500 : 400}))`);
  // Web fonts change the panels' sizes, and the table re-fits when they are ready: measure it after.
  await browser.evaluate('(document.fonts ? document.fonts.ready : Promise.resolve()).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))');
  const landscapeMarket = width === 1280 && height === 720 && testCase.name === 'market whole cards (operations)';
  const handBounds = `(() => { const r = document.querySelector('#hand-row').getBoundingClientRect(); return [r.left, r.top, r.width]; })()`;
  const closedHand = landscapeMarket ? await browser.evaluate(handBounds) : null;
  for (const selector of testCase.click || []) {
    const ok = await browser.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e || e.disabled) return false; e.click(); return true; })()`);
    if (!ok) { lastSlack = { px: 99 }; return [`could not click ${selector}`]; }
    await browser.evaluate('new Promise(r => setTimeout(r, 150))');
  }
  if (testCase.focus) {
    const ok = await browser.evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(testCase.focus)})].at(${testCase.focusLast ? -1 : 0}); if (!e) return false; e.focus(); return document.activeElement === e; })()`);
    if (!ok) return [`could not focus ${testCase.focus}`];
    await browser.evaluate('new Promise(r => setTimeout(r, 250))');
  }
  // On a touch device every press, move and release is a real touch sequence (there is no hover).
  let touching = false;
  const mouse = (type, x, y) => {
    if (!testCase.device) return browser.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
    if (type === 'mousePressed') { touching = true; return browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); }
    if (type === 'mouseReleased') { touching = false; return browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    // Touch moves are delivered with the next animation frame; wait for it, as a finger would.
    return touching ? browser.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }).then(() => browser.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')) : Promise.resolve();
  };
  const centre = selector => browser.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 30) }; })()`);
  const tap = async selector => {
    const at = await centre(selector);
    if (!at) return false;
    await mouse('mouseMoved', at.x, at.y);
    await mouse('mousePressed', at.x, at.y);
    await mouse('mouseReleased', at.x, at.y);
    await browser.evaluate('new Promise(r => setTimeout(r, 350))');
    return true;
  };
  const steps = [];
  if (testCase.hover) {
    const at = await centre(testCase.hover);
    if (!at) return [`could not point at ${testCase.hover}`];
    await mouse('mouseMoved', at.x, at.y);
    await browser.evaluate('new Promise(r => setTimeout(r, 450))');
  }
  const problems0 = [];
  if (testCase.expect === 'splitMove') {
    // The map pans on small screens. Bring the units into view before tapping.
    await browser.evaluate(`document.querySelector('.hex[data-coord="0,0"]').scrollIntoView({block:'center', inline:'center', behavior:'instant'})`);
    if (!await tap('.hex[data-coord="0,0"]')) problems0.push('could not choose the source hex');
  }
  // The board teaches what to play: pointing at a hex where a hand card's order can start raises
  // that card (as Use order does); a hex where nothing can start raises nothing. Choosing the hex
  // (a tap on touch) opens the Sector Scan beside it, never over it, with the card's picture.
  if (testCase.playsHere) {
    // The map refits as the table settles: wait until the hexes stand still.
    await browser.evaluate(`new Promise(done => { let last = '', calm = 0; const look = () => { const r = document.querySelector('.hex')?.getBoundingClientRect(), now = r ? [r.left, r.top, r.width].map(Math.round).join() : ''; calm = now === last ? calm + 1 : 0; last = now; if (calm >= 5) done(); else requestAnimationFrame(look); }; look(); setTimeout(done, 2000); })`);
    const hexes = await browser.evaluate(`(() => {
      const c = globalThis.galacticReachGuide.context(), card = c.playable.find(p => p.def.order === ${JSON.stringify(testCase.playsHere)});
      const live = new Set(c.playable.flatMap(p => p.targets)), box = h => { const r = h.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
      const inside = h => { const r = h.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; };
      const hit = h => inside(h) && document.elementFromPoint(box(h).x, box(h).y)?.closest('.hex') === h;
      const valid = card && [...document.querySelectorAll('.hex')].find(h => card.targets.includes(h.dataset.coord) && hit(h));
      const idle = [...document.querySelectorAll('.hex')].find(h => !live.has(h.dataset.coord) && hit(h));
      return valid && idle ? { card: card.card.id, coord: valid.dataset.coord, valid: box(valid), idle: box(idle) } : null;
    })()`);
    if (!hexes) return [`no visible hex where ${testCase.playsHere} can start`];
    const raised = () => browser.evaluate('[...document.querySelectorAll("#hand-row > .game-card.cf-plays-here")].map(e => e.dataset.cardId)');
    if (!testCase.device) {
      await mouse('mouseMoved', hexes.valid.x, hexes.valid.y);
      await browser.evaluate('new Promise(r => setTimeout(r, 200))');
      const lit = await raised();
      if (!lit.includes(hexes.card)) problems0.push('pointing at a valid hex did not raise its card');
      if (!(await browser.evaluate(`getComputedStyle(document.querySelector('#hand-row [data-card-id="${hexes.card}"]')).getPropertyValue('--cf-lift').trim() === '-14px'`))) problems0.push('the raised card does not lift like an aimed card');
      await mouse('mouseMoved', hexes.idle.x, hexes.idle.y);
      await browser.evaluate('new Promise(r => setTimeout(r, 200))');
      if ((await raised()).length) problems0.push('pointing at a hex where nothing can start raised a card');
      await mouse('mouseMoved', hexes.valid.x, hexes.valid.y);
    }
    await mouse('mousePressed', hexes.valid.x, hexes.valid.y); await mouse('mouseReleased', hexes.valid.x, hexes.valid.y);
    // Move the pointer off the map, as a player reaching for the scan does: the choice keeps the card raised.
    if (!testCase.device) await mouse('mouseMoved', 4, 4);
    await browser.evaluate('new Promise(r => setTimeout(r, 450))');
    steps.playsHere = hexes;
  }
  // A phone held upright shows only the prompt to turn it, and nothing under it takes a touch;
  // turning the phone removes the prompt at once, with the same game (no reload).
  if (testCase.upright) {
    problems0.push(...await browser.evaluate(`(() => {
      const problems = [], prompt = document.querySelector('#rotate-prompt');
      if (!prompt || !prompt.checkVisibility()) return ['the turn-sideways prompt does not show'];
      const r = prompt.getBoundingClientRect();
      if (r.left > 0 || r.top > 0 || r.right < innerWidth || r.bottom < innerHeight) problems.push('the prompt does not cover the screen');
      if (!prompt.contains(document.elementFromPoint(innerWidth / 2, innerHeight * 0.85))) problems.push('the table takes touches under the prompt');
      if (!document.querySelector('.app-shell').inert) problems.push('the table is not inert under the prompt');
      if (!/sideways/i.test(prompt.textContent)) problems.push('the prompt does not say to turn the phone');
      if (!(prompt.querySelector('img')?.naturalWidth > 0)) problems.push('the prompt shows no emblem');
      window.__sameGame = document.querySelectorAll('#hand-row > .game-card').length;
      return problems;
    })()`));
    await browser.send('Emulation.setDeviceMetricsOverride', { width: height, height: width, deviceScaleFactor: scale, mobile: true, screenWidth: height, screenHeight: width, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
    await browser.evaluate('new Promise(r => setTimeout(r, 400))');
    problems0.push(...await browser.evaluate(`(() => {
      const problems = [];
      if (document.querySelector('#rotate-prompt')?.checkVisibility()) problems.push('the prompt stays after turning the phone');
      if (document.querySelector('.app-shell').inert) problems.push('the table stays inert after turning the phone');
      if (!window.__sameGame || window.__sameGame !== document.querySelectorAll('#hand-row > .game-card').length) problems.push('turning the phone reloaded or changed the game');
      return problems;
    })()`));
  }
  // Phones: a tap on a hand card's visible strip opens the whole card over the map, wholly on
  // screen without scrolling.
  if (testCase.phoneTap) {
    const at = await browser.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(testCase.phoneTap)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 22), y: r.top + Math.min(r.height / 2, 22) }; })()`);
    if (!at) return [`could not find ${testCase.phoneTap}`];
    await mouse('mousePressed', at.x, at.y); await mouse('mouseReleased', at.x, at.y);
    await browser.evaluate('new Promise(r => setTimeout(r, 400))');
    problems0.push(...await browser.evaluate(`(() => {
      const card = document.querySelector('.phone-card-sheet:not([hidden]) .game-card');
      if (!card) return ['tapping a hand card did not open it whole'];
      const r = card.getBoundingClientRect(), problems = [];
      if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) problems.push('the opened card is not wholly on screen');
      if (card.scrollHeight > card.clientHeight + 2) problems.push('the opened card scrolls: ' + card.scrollHeight + ' > ' + card.clientHeight);
      return problems;
    })()`));
  }
  // A phone can tap through the opening notes. The first cued card stays in the fan, its lit
  // corner converts it, and the step's mat row, hand and note stay clear of each other.
  if (testCase.cueTap) {
    for (const id of ['briefing', 'rival-colonies', 'action-turns', 'opening-cards', 'opening-build', 'opening-market', 'turn-sun', 'overview-complete', 'mat']) {
      const opening = await browser.evaluate(`(() => {
        const note = document.querySelector('#gr-coach:popover-open');
        const next = note?.querySelector('[data-coach="next"]');
        const edge = note?.getBoundingClientRect();
        const button = next?.getBoundingClientRect();
        const hit = button && document.elementFromPoint(button.left + button.width / 2, button.top + button.height / 2);
        return {
          id: galacticReachTutorial.steps[galacticReachTutorial.progress().step]?.id,
          fits: Boolean(edge && edge.left >= 0 && edge.top >= 0 && edge.right <= innerWidth && edge.bottom <= innerHeight),
          next: Boolean(next?.contains(hit)),
        };
      })()`);
      if (opening.id !== id || !opening.fits || !opening.next)
        return [`the briefing does not fit with Next: ${JSON.stringify(opening)}`];
      const next = await centre('#gr-coach [data-coach="next"]');
      await mouse('mousePressed', next.x, next.y); await mouse('mouseReleased', next.x, next.y);
      await browser.evaluate('new Promise(r => setTimeout(r, 500))');
    }
    const start=await browser.evaluate(`({energy:(b => +(b?.dataset.now ?? b?.querySelector('.resource-amount')?.textContent))(document.querySelector('#resource-grid .resource-box[data-resource="energy"]')),id:document.querySelector('#hand-row .game-card.gr-coach-card-cue')?.dataset.cardId})`);
    const cancelAt=await centre('#hand-row .gr-card-stays .gr-coach-corner');
    if(cancelAt){
      await mouse('mousePressed',cancelAt.x,cancelAt.y);
      await browser.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});touching=false;
      await browser.evaluate('new Promise(r=>setTimeout(r,150))');
      if(await browser.evaluate('(b => +(b?.dataset.now ?? b?.querySelector(\'.resource-amount\')?.textContent))(document.querySelector(\'#resource-grid .resource-box[data-resource="energy"]\'))')!==start.energy)return ['a cancelled tutorial touch converted a card'];
    }
    // (Tap the card's visible strip at its foot, below its corners: a lit corner acts on the first tap.)
    const at = await browser.evaluate(`(() => { const e = document.querySelector('#hand-row .game-card[data-card-id="${start.id}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 20), y: Math.min(innerHeight - 3, r.bottom - 6) }; })()`);
    if (!at) return ['no cued card in Learn to play'];
    await mouse('mousePressed', at.x, at.y); await mouse('mouseReleased', at.x, at.y);
    await browser.evaluate('new Promise(r => setTimeout(r, 600))');
    // On the shortest hand band the corner's enlarged touch area reaches this strip.
    // A tap there may correctly finish the step at once; do not then test the next lesson as step 1.
    if(await browser.evaluate('(b => +(b?.dataset.now ?? b?.querySelector(\'.resource-amount\')?.textContent))(document.querySelector(\'#resource-grid .resource-box[data-resource="energy"]\'))')===start.energy+1) {
      const left=await browser.evaluate(`!!document.querySelector('#hand-row [data-card-id="${start.id}"]')`);
      return left?['the tutorial converted a different card']:[];
    }
    const seen = await browser.evaluate(`(() => {
      const problems = [], over = (a, b) => a && b && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
      if (document.querySelector('.phone-card-sheet:not([hidden])')) problems.push('the step opened the card whole over the table');
      const corner = document.querySelector('#hand-row .gr-card-stays .gr-coach-corner');
      if (!corner) return [...problems, 'the step does not light the card corner that does it'];
      const c = corner.getBoundingClientRect();
      if (!corner.contains(document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2))) problems.push('the lit corner is covered');
      const row = document.querySelector('.resource-panel .resource-box.energy, #resource-grid .resource-box[data-resource="energy"]')?.getBoundingClientRect();
      if (!row || !row.width) problems.push('the step does not show the mat row');
      const note = document.querySelector('#gr-coach:popover-open')?.getBoundingClientRect();
      for (const label of document.querySelectorAll('.gr-stage-label')) { const l = label.getBoundingClientRect(); if ([...document.querySelectorAll('#hand-row > .game-card')].some(card => over(l, card.getBoundingClientRect()))) problems.push('a callout label lies over your hand'); }
      if (over(note, row)) problems.push('the note lies over the mat row');
      window.__energy = (b => +(b?.dataset.now ?? b?.querySelector('.resource-amount')?.textContent))(document.querySelector('#resource-grid .resource-box[data-resource="energy"]'));
      return { problems, x: c.left + c.width / 2, y: c.top + c.height / 2 };
    })()`);
    if (Array.isArray(seen)) return seen;
    problems0.push(...seen.problems);
    await mouse('mousePressed', seen.x, seen.y); await mouse('mouseReleased', seen.x, seen.y);
    await browser.evaluate('new Promise(r => setTimeout(r, 500))');
    if (!(await browser.evaluate('(b => +(b?.dataset.now ?? b?.querySelector(\'.resource-amount\')?.textContent))(document.querySelector(\'#resource-grid .resource-box[data-resource="energy"]\')) === window.__energy + 1'))) problems0.push('pressing the lit corner did not convert exactly one card');
  }
  // A real click on a raised card's button (press and release without moving) is still a click.
  if (testCase.tap) {
    // Point at the card's visible strip first (a held hand fans its cards), so it lifts.
    const card = await browser.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(testCase.tap.split(' [')[0])}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 36), y: r.top + Math.min(r.height / 2, 30) }; })()`);
    if (!card) return [`could not find ${testCase.tap}`];
    await mouse('mouseMoved', card.x, card.y);
    await browser.evaluate('new Promise(r => setTimeout(r, 300))');
    steps.before = await browser.evaluate('({ hand: document.querySelectorAll("#hand-row > .game-card").length, stock: [...document.querySelectorAll("#resource-grid .resource-box")].map(b => +(b.dataset.now ?? b.querySelector(".resource-amount")?.textContent)) })');
    const at = await centre(testCase.tap);
    if (!at) return [`could not find ${testCase.tap}`];
    await mouse('mouseMoved', at.x, at.y); await mouse('mousePressed', at.x, at.y); await mouse('mouseReleased', at.x, at.y);
    await mouse('mouseMoved', 4, 4);
    await browser.evaluate('new Promise(r => setTimeout(r, 300))');
    steps.push({ arrow: true, zone: true, gain: '+1' });
  }
  if (testCase.tabRule) {
    const state = () => browser.evaluate(`(() => { const tab = document.querySelector(${JSON.stringify(testCase.tabRule)}), card = tab?.closest('.game-card');
      return { raised: !!card?.matches(':hover, :focus-within'), used: !!document.querySelector('#hand-row .game-card.order-selected') }; })()`);
    const press = async () => { const at = await centre(testCase.tabRule); if (!at) return false; await mouse('mouseMoved', at.x, at.y); await mouse('mousePressed', at.x, at.y); await mouse('mouseReleased', at.x, at.y); await browser.evaluate('new Promise(r => setTimeout(r, 300))'); return true; };
    if (touch) {
      if (!(await press())) return [`could not find ${testCase.tabRule}`];
      const first = await state();
      if (!first.raised) problems0.push('the first tap on a resting card\'s tab did not raise the card');
      if (first.used) problems0.push('the first tap on a resting card\'s tab used its order');
      // A second tap soon after the first at the same spot would be a double tap.
      await browser.evaluate('new Promise(r => setTimeout(r, 700))');
    } else {
      const at = await centre(testCase.tabRule);
      if (!at) return [`could not find ${testCase.tabRule}`];
      await mouse('mouseMoved', at.x, at.y); await browser.evaluate('new Promise(r => setTimeout(r, 300))');
      if (!(await state()).raised) problems0.push('pointing at a resting card\'s tab did not raise the card');
    }
    await press();
    if (!(await state()).used) problems0.push('pressing the raised card\'s tab did not use its order');
  }
  if (testCase.drag) {
    // Point at the card first, as a player does; it lifts. Then press where the case says:
    // anywhere on the card, its buttons included, must pick it up.
    // A held hand fans its cards, so point at the strip each card shows along its left edge.
    const card = await browser.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(testCase.drag)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 36), y: r.top + Math.min(r.height / 2, 30) }; })()`);
    if (!card) return [`could not find ${testCase.drag}`];
    await mouse('mouseMoved', card.x, card.y);
    await browser.evaluate('new Promise(r => setTimeout(r, 300))');
    // Touch has no hover to lift the card, so press on its visible strip too.
    const from = testCase.grab ? await centre(`${testCase.drag} ${testCase.grab}`) : testCase.device ? card : await centre(testCase.drag);
    if (!from) return [`could not find ${testCase.grab} on ${testCase.drag}`];
    await mouse('mouseMoved', from.x, from.y); await mouse('mousePressed', from.x, from.y);
    for (let i = 1; i <= 3; i++) await mouse('mouseMoved', from.x, from.y - 6 * i);
    if (!(await browser.evaluate('!!document.querySelector(".cf-held") && document.body.classList.contains("cf-drag-active")'))) problems0.push('pressing and moving did not pick the card up');
    const dropOn = testCase.dropOn || '.hex.cf-drop-target';
    const target = await centre(dropOn);
    if (!target) { await mouse('mouseReleased', from.x, from.y - 18); return [`drag showed no ${testCase.dropOn ? 'marked ' + dropOn : 'legal hex'}`]; }
    steps.before = await browser.evaluate('({ hand: document.querySelectorAll("#hand-row > .game-card").length, stock: [...document.querySelectorAll("#resource-grid .resource-box")].map(b => +(b.dataset.now ?? b.querySelector(".resource-amount")?.textContent)) })');
    for (let i = 1; i <= 6; i++) await mouse('mouseMoved', from.x + (target.x - from.x) * i / 6, from.y - 18 + (target.y - from.y + 18) * i / 6);
    steps.push(await browser.evaluate('({ arrow: !!document.querySelector(".cf-drag-arrow.cf-on-target"), hover: !!document.querySelector(".hex.cf-drop-target.cf-drop-hover"), zone: (() => { const z = document.querySelector(".cf-drop-zone.cf-drop-hover"); return !!z && z.getClientRects().length > 0 && !!z.querySelector(".resource-box"); })(), gain: document.querySelector(".resource-box.cf-drop-yield")?.dataset.cfGain || "", label: document.querySelector(".cf-drop-label:not([hidden])")?.textContent || "" })'));
    // Every drop target says what letting go there will do.
    if (!steps[0].label) problems0.push('no drop label under the pointer');
    await mouse('mouseReleased', target.x, target.y);
    await mouse('mouseMoved', 4, 4);
    await browser.evaluate('new Promise(r => setTimeout(r, 300))');
  }
  // A narrow phone keeps the resource card in the Mat drawer (phone.css .card-in-drawer).
  if ((testCase.matTrade || testCase.cardStates) && !(await browser.evaluate('!!document.querySelector("#resource-grid .resource-box")?.checkVisibility()'))) {
    await browser.evaluate('document.querySelector(\'.phone-drawers [data-drawer="mat"]\')?.click()');
    await browser.evaluate('new Promise(r => setTimeout(r, 200))');
  }
  if (testCase.cardStates) problems0.push(...await browser.evaluate(`(() => {
    const problems = [], faces = [...document.querySelectorAll('#resource-grid.resource-card > .resource-face')];
    if (faces.length !== 4) return ['the resource card is not shown: ' + faces.length + ' faces'];
    const colour = value => { const i = document.createElement('i'); i.style.color = value; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c; };
    const red = colour('var(--red)'), gold = colour('var(--gold)');
    const key = document.querySelector('#resource-grid > .dial-legend');
    if (key?.querySelectorAll('.dial-swatch polygon').length !== 4 || key.getBoundingClientRect().bottom > Math.min(...faces.map(face => face.getBoundingClientRect().top)) + .5) problems.push('the four-item clock key must sit above the dials in the resource card');
    if (!key?.querySelector('.dial-swatch .dial-overflow-cross')) problems.push('the clock key is missing the crossed-out overflow hex');
    if (key && [...key.children].some(item => item.getBoundingClientRect().right > key.getBoundingClientRect().right + 1)) problems.push('the larger clock key must fit inside the card');
    const expect = { energy: 'zero', data: 'mid', biomass: 'at its limit', matter: 'gain cut at the limit' };
    for (const face of faces) {
      const r = face.dataset.resource, now = +face.dataset.now, cap = +face.dataset.limit, rate = +face.dataset.rate, gain = Math.min(cap, now + rate), beyond = Math.min(16, now + rate);
      const hexes = [...face.querySelectorAll('.resource-dial polygon')], track = face.querySelector('.dial-track');
      // Hexes 1 to 16 follow an unnumbered circle. The top hex is 1. Past the
      // limit no hex is drawn, except production that would pass it, dimmed.
      const drawn = Math.max(now, cap, beyond);
      if (hexes.length !== drawn || !track || face.querySelector('.resource-dial text')) { problems.push(r + ': expected ' + drawn + ' hexes and an unnumbered circle'); continue; }
      const first = hexes[0].getBBox(), crosshair = face.querySelector('.dial-crosshair');
      if (Math.abs(first.x + first.width / 2 - track.cx.baseVal.value) > .1 || first.y >= track.cy.baseVal.value) problems.push(r + ': the first hex is not centered at the top');
      if (!crosshair || getComputedStyle(crosshair).strokeDasharray === 'none' || crosshair.parentNode !== track.parentNode || !track.parentNode.hasAttribute('mask')) problems.push(r + ': the dashed crosshair and circle must share the hex mask');
      hexes.forEach((hex, i) => { const v = i + 1, want = v <= now ? 'now' : v <= gain ? 'gain' : v <= cap ? 'room' : 'beyond'; if (!hex.classList.contains('dial-' + want)) problems.push(r + ': hex ' + v + ' is not ' + want); });
      if (hexes.some(hex => hex.classList.contains('dial-beyond') && +getComputedStyle(hex).opacity >= 1)) problems.push(r + ': production past the limit is not dimmed');
      const name = face.querySelector('.dial-name'), dial = face.querySelector('.resource-dial');
      if (!name?.textContent || getComputedStyle(name).writingMode !== 'vertical-rl' || name.getBoundingClientRect().right > dial.getBoundingClientRect().left + 1) problems.push(r + ': the name must run vertically to the left of the dial');
      const dialRect = dial.getBoundingClientRect(), glyphRect = face.querySelector('.resource-symbol svg').getBoundingClientRect();
      if (Math.hypot(dialRect.left + dialRect.width / 2 - glyphRect.left - glyphRect.width / 2,
        dialRect.top + dialRect.height / 2 - glyphRect.top - glyphRect.height / 2) > .5) problems.push(r + ': the constellation is off the crosshair center');
      const style = hex => getComputedStyle(hex);
      const maskedHexes = face.querySelector('mask path')?.getAttribute('d') || '';
      for (const hex of hexes) {
        const overflow = hex.classList.contains('dial-beyond');
        if (maskedHexes.includes('M' + hex.getAttribute('points') + 'Z') === overflow) problems.push(r + ': the guides must show through overflow only');
        if (overflow && (style(hex).fill !== 'none' || style(hex).strokeDasharray !== 'none' ||
          !hex.nextElementSibling?.classList.contains('dial-overflow-cross'))) problems.push(r + ': each overflow hex needs a visible X and a solid outline');
      }
      // No golden pip: the limit is where the room ends, with no edge or glow of its own.
      if (hexes.some(hex => [style(hex).fill, style(hex).stroke].includes(gold) || style(hex).filter !== 'none')) problems.push(r + ': a hex is marked in gold');
      if (hexes[cap - 1]?.dataset.dial?.split(' ').includes('limit') !== true) problems.push(r + ': guidance cannot find the limit hex');
      if (hexes.some((hex, i) => i + 1 <= now && style(hex).fill !== colour('var(--' + r + ')'))) problems.push(r + ': a stock hex is not filled in its colour');
      if (hexes.some((hex, i) => i + 1 > now && i + 1 <= gain && (style(hex).fill !== 'rgba(121, 148, 189, 0.4)' || style(hex).stroke === 'none'))) problems.push(r + ': a gained hex lacks grey fill or a coloured border');
      for (const el of [...hexes, track]) { const c = style(el); if ([c.fill, c.stroke].includes(red)) { problems.push(r + ': something is drawn in red'); break; } }
      const fits = { zero: now === 0 && !hexes.some(h => h.classList.contains('dial-now')), mid: now > 0 && gain > now && gain < cap, 'at its limit': now === cap, 'gain cut at the limit': now < cap && now + rate > cap }[expect[r]];
      if (!fits) problems.push(r + ': the fixture is not ' + expect[r] + ' (' + now + ' of ' + cap + ', +' + rate + ')');
      // The face is the trade target: its whole dial, finger-sized on a touch screen.
      const button = face.querySelector(':scope > [data-mat-trade]'), f = face.getBoundingClientRect();
      if (!button || !/Trade \\d+ /.test(button.getAttribute('aria-label') || '')) { problems.push(r + ': no labelled trade button'); continue; }
      const b = button.getBoundingClientRect();
      if (Math.abs(b.width - f.width) > 1 || Math.abs(b.height - f.height) > 1) problems.push(r + ': the trade button does not cover the face');
      if (matchMedia('(pointer: coarse)').matches && Math.min(f.width, f.height) < 44) problems.push(r + ': the face is under 44 px');
      for (const [x, y] of [[0.5, 0.5], [0.5, 0.1], [0.9, 0.5]]) { const hit = document.elementFromPoint(f.left + f.width * x, f.top + f.height * y); if (!button.contains(hit)) { problems.push(r + ': the face is covered at ' + x + ',' + y + ' by ' + (hit?.id || hit?.className || hit?.tagName)); break; } }
    }
    return problems;
  })()`));
  if (testCase.matTrade) {
    const { from, to, how, expect } = testCase.matTrade;
    const stock = () => browser.evaluate('Object.fromEntries([...document.querySelectorAll("#resource-grid .resource-box")].map(b => [b.dataset.resource, +(b.dataset.now ?? b.querySelector(".resource-amount")?.textContent)]))');
    const before = await stock();
    const a = await centre(`#resource-grid .resource-box[data-resource="${from}"] [data-mat-trade]`);
    const b = await centre(`#resource-grid .resource-box[data-resource="${to}"]`);
    if (!a || !b) return ['mat trade: could not find the rows'];
    if (how === 'drag') {
      await mouse('mouseMoved', a.x, a.y); await mouse('mousePressed', a.x, a.y);
      for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8);
      const label = await browser.evaluate('document.querySelector(".mat-trade-label")?.textContent || ""');
      if (!label) problems0.push('mat trade: no note while dragging over the target');
      await mouse('mouseReleased', b.x, b.y);
    } else {
      for (const at of [a, b]) { await mouse('mouseMoved', at.x, at.y); await mouse('mousePressed', at.x, at.y); await mouse('mouseReleased', at.x, at.y); await browser.evaluate('new Promise(r => setTimeout(r, 120))'); }
    }
    await browser.evaluate('new Promise(r => setTimeout(r, 300))');
    const after = await stock();
    for (const [resource, change] of Object.entries(expect)) if (after[resource] - before[resource] !== change) problems0.push(`mat trade: ${resource} changed by ${after[resource] - before[resource]}, expected ${change}`);
  }
  // The waiting room is a page, not the game table: in a short window (or at a high browser
  // zoom) it may scroll vertically, like a phone.
  await browser.evaluate(`window.__fitMode = ${JSON.stringify(isPhone([width, height]) || (testCase.lobby && height < 700) ? 'phone' : 'fit')}; true`);
  const { problems, slack } = await browser.evaluate(MEASURE);
  // Held sideways with the market closed, the map has most of the screen: the share of points
  // where a tap lands on the map rather than on a panel, button or your hand.
  if (testCase.mapShare) {
    // (Where the resource card stands along the top edge, the share is of the screen below it:
    // the card's band is the card's by design, rulebook #player-mat.)
    const share = await browser.evaluate(`(() => { let map = 0, all = 0; const card = document.querySelector('#resource-grid.resource-card'), band = card?.checkVisibility() && getComputedStyle(card).position === 'fixed' ? card.getBoundingClientRect().bottom : 0; for (let y = 3; y < innerHeight; y += 6) for (let x = 3; x < innerWidth; x += 6) { if (y < band) continue; all++; const hit = document.elementFromPoint(x, y); if (hit?.closest('.board-map-region') && !hit.closest('.map-tools')) map++; } return map / all; })()`);
    if (share < testCase.mapShare) problems.push(`the map has ${Math.round(share * 100)}% of the screen below any top-edge card (at least ${Math.round(testCase.mapShare * 100)}% expected)`);
  }
  // The market drawer's state: the table's view (closed, full or relics; an upright table lays the
  // open one as a band over the map), or on a phone whether the Supply drawer is open.
  if (testCase.marketView) {
    const got = await browser.evaluate(`(() => { const c = document.documentElement.classList; if (c.contains('market-drawer')) return ['closed', 'full', 'relics'].find(v => c.contains('market-' + v)); if (matchMedia('(max-width: 599px), (max-height: 599px)').matches) return document.body.dataset.drawer === 'supply' ? 'open' : 'closed'; return 'band'; })()`);
    const want = isPhone([width, height]) ? (testCase.marketView === 'closed' ? 'closed' : 'open') : testCase.marketView;
    if (got !== want) problems.push(`market drawer: ${got}, expected ${want}`);
    problems.push(...await browser.evaluate(`[...document.querySelectorAll('.market-handles > * > span, .market-tier-labels > span')]
      .filter(label => label.checkVisibility())
      .filter(label => {
        const { writingMode, rotate } = getComputedStyle(label);
        return rotate !== (writingMode === 'vertical-rl' ? '180deg' : 'none');
      })
      .map(label => 'wrong reading direction: ' + label.textContent)`));
  }
  if (landscapeMarket) {
    const openHand = await browser.evaluate(handBounds);
    if (openHand.some((value, i) => Math.abs(value - closedHand[i]) > 1)) problems.push('opening the market shifted the hand');
    if (!await browser.evaluate(`document.querySelector('#market-row .cf-sheet').getBoundingClientRect().width >= 120`)) problems.push('the open market cards did not get larger');
  }
  if (testCase.expect === 'trashCards') problems.push(...await browser.evaluate(`(() => {
    const dialog = document.querySelector('#trash-dialog');
    const cards = [...dialog.querySelectorAll('[data-trash]')];
    if (!dialog.open || !cards.length) return ['the trash picker did not open with cards'];
    if (dialog.scrollWidth > dialog.clientWidth + 1) return ['the trash picker scrolls sideways'];
    const bounds = dialog.getBoundingClientRect();
    const scrollTop = dialog.scrollTop;
    const problems = cards.flatMap(card => {
      card.scrollIntoView({block:'nearest', behavior:'instant'});
      const box = card.querySelector('.cf-sheet')?.getBoundingClientRect();
      return box && box.width >= 120 && Math.abs(box.height - box.width * 88 / 63) < 1 &&
        box.top >= bounds.top && box.bottom <= bounds.bottom && box.left >= bounds.left && box.right <= bounds.right
        ? [] : ['the trash picker crops or shrinks a card: ' + card.dataset.trash];
    });
    dialog.scrollTop = scrollTop;
    return problems;
  })()`));
  if (testCase.expect === 'parallelChoice') problems.push(...await browser.evaluate(`(() => {
    const dialog=document.querySelector('#parallel-turn-dialog');
    const buttons=[...dialog.querySelectorAll('[data-parallel-choice]')];
    if(!dialog.open||buttons.length!==3) return ['secret turn picker did not open'];
    if(!dialog.contains(document.activeElement)) return ['keyboard focus did not enter the turn picker'];
    {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const tracker = box('#resource-grid'), relics = box('#relics-handle'), market = box('#market-handle');
      if (Math.abs(relics.left - tracker.left) > 1 || Math.abs(market.right - tracker.right) > 1 ||
          Math.abs((market.left - relics.right) - (tracker.top - market.bottom)) > 1)
        return ['the Market and Relics buttons do not match the tracker width and spacing: ' +
          JSON.stringify({tracker: tracker.toJSON(), relics: relics.toJSON(), market: market.toJSON()})];
    }
    if(buttons.some(button=>{
      const rect=button.getBoundingClientRect();
      return rect.x<0||rect.y<0||rect.right>innerWidth||rect.bottom>innerHeight;
    }))return ['a turn choice is outside the viewport'];
    return [];
  })()`));
  if (testCase.expect === 'parallelChoice') {
    const picker='#parallel-turn-dialog';
    const reopen='#reopen-turn-choice';
    if (testCase.device) {
      if (!await tap('#close-turn-choice')) problems.push('could not tap Close turn choices');
    } else {
      await browser.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await browser.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    }
    if (!await browser.evaluate(`!document.querySelector('${picker}').open && !document.querySelector('${reopen}').hidden`))
      problems.push('closing the chooser did not let the player inspect the table');
    problems.push(...await browser.evaluate(`(() => {
      const button = document.querySelector('${reopen}').getBoundingClientRect();
      const overlaps = rect => button.left < rect.right && button.right > rect.left &&
        button.top < rect.bottom && button.bottom > rect.top;
      if (button.width < 229 || button.height < 84) return ['reopen button is too small ' + JSON.stringify(button)];
      if (button.left < 0 || button.right > innerWidth || button.top < 0 || button.bottom > innerHeight)
        return ['reopen button falls outside the viewport'];
      return [...document.querySelectorAll('#galaxy-board .hex, #resource-grid, #market-handles')]
        .some(element => overlaps(element.getBoundingClientRect())) ? ['reopen button overlaps the table: ' + JSON.stringify(button)] : [];
    })()`));
    if (testCase.device) {
      if (!await tap(reopen)) problems.push('could not tap Choose your turn');
    } else {
      await browser.evaluate(`document.querySelector('${reopen}').click()`);
    }
    if (!await browser.evaluate(`document.querySelector('${picker}').open && document.querySelector('#parallel-turn-help').textContent==='Round 1, Turn 1'`))
      problems.push('reopening the turn picker did not show the current round and turn');
    if (testCase.device) {
      if (!await tap('[data-parallel-choice="0"]')) problems.push('could not tap an Action choice');
    } else {
      await browser.evaluate(`document.querySelector('[data-parallel-choice="0"]').focus()`);
      await browser.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});
      await browser.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
      await browser.evaluate('new Promise(resolve=>setTimeout(resolve,150))');
    }
    if (!await browser.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_KEY)})).parallelTurns.choices[0]==='action'`)) {
      problems.push('the Action choice did not commit');
    }
  }
  if (testCase.expect === 'emptyBuyMarket') problems.push(...await browser.evaluate(`(() => {
    const row=document.querySelector('#market-row'), notice=document.querySelector('#market-empty-notice');
    return !notice.hidden && notice.getBoundingClientRect().width && row.getBoundingClientRect().width &&
      row.classList.contains('no-affordable-market') && row.querySelector('.game-card') &&
      getComputedStyle(row).filter.includes('grayscale')
      ? [] : ['the unaffordable Buy turn must keep its muted market and notice visible'];
  })()`));
  if (testCase.expect === 'keeperMarket') problems.push(...await browser.evaluate(`(() => {
    const market=document.querySelector('#market-panel'), help=document.querySelector('#keeper-market-help');
    const eligible=market.querySelector('[data-card-id="can-discount"]'), ineligible=market.querySelector('[data-card-id="cannot-discount"]');
    return market.getBoundingClientRect().width && !help.hidden && !eligible.disabled && ineligible.disabled && !document.querySelector('#relic-card-dialog').open
      ? [] : ['Keepers’ Archive should highlight affordable discounts in the face-up market'];
  })()`));
  if (testCase.expect === 'oracleMarket') problems.push(...await browser.evaluate(`(() => {
    const dialog=document.querySelector('#relic-card-dialog');
    const sheets=[...dialog.querySelectorAll('.card-choice-row .cf-sheet')];
    return dialog.open && dialog.querySelectorAll('.card-choice-tier').length===3 &&
      sheets.length>0 && sheets.every(sheet=>sheet.getBoundingClientRect().width>40)
      ? [] : ['Oracle should show three browsable rows of illustrated market cards'];
  })()`));
  if (testCase.expect === 'relicChoice') problems.push(...await browser.evaluate(`(() => {
    const choices = [...document.querySelectorAll('#relic-row > [data-excavate-relic]')];
    if (choices.length !== 3) return ['expected three relics to choose from'];
    return choices.some(choice => choice.querySelector('button')) ? ['a relic has no button of its own: the card is the choice'] : [];
  })()`));
  if (testCase.expect === 'relicChoice' && !testCase.device) {
    const width = pos => browser.evaluate(`document.querySelector('#relic-row > div:${pos} .cf-sheet').getBoundingClientRect().width`);
    for (const pos of ['first-child', 'last-child']) {
      await mouse('mouseMoved',1,1);
      await new Promise(resolve => setTimeout(resolve, 300));
      const resting = await width(pos);
      const at = await centre(`#relic-row > div:${pos}`);
      await mouse('mouseMoved',at.x,at.y);
      await new Promise(resolve => setTimeout(resolve, 300));
      if (await width(pos) <= resting) problems.push('pointing at a relic does not enlarge it');
      if (!await browser.evaluate(`document.querySelector('#relic-row > div:${pos}').contains(document.elementFromPoint(${at.x},${at.y}))`))
        problems.push('the enlarged relic is covered');
    }
    await mouse('mouseMoved',1,1);
  }
  if (testCase.expect === 'symbolDisclosure') {
    const selector = '#map-legend-corner .legend-disclosure > summary';
    const readDisclosure = () => browser.evaluate(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      if (!button) return null;
      return {
        label: button.textContent,
        open: button.parentElement.open,
        height: button.closest('#map-legend-corner').getBoundingClientRect().height
      };
    })()`);
    const clickDisclosure = async () => {
      const { x, y } = await centre(selector);
      await mouse('mousePressed', x, y);
      await mouse('mouseReleased', x, y);
      await browser.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      return readDisclosure();
    };
    const collapsed = await readDisclosure();
    if (!collapsed || collapsed.label !== 'Symbol legend' || collapsed.open) {
      problems.push('the Symbol legend button must start collapsed inside the building legend');
    } else {
      const expanded = await clickDisclosure();
      if (!expanded.open || expanded.height < collapsed.height + 10) {
        problems.push('clicking the Symbol legend did not expand the building legend');
      } else {
        const closed = await clickDisclosure();
        if (closed.open || Math.abs(closed.height - collapsed.height) >= 1) {
          problems.push('clicking the open Symbol legend did not restore the compact building legend');
        }
      }
    }
  }
  if (testCase.expect === 'passConvert') problems.push(...await browser.evaluate(`(() => {
    const state = JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_KEY)}));
    const player = state?.players[0];
    return state?.phase === 'buy' && player.resources.energy === 3 && player.resources.matter === 4 &&
      player.hand.map(card => card.key).join() === 'procurementHub' &&
      ['move', 'construct'].every(key => player.inPlay.some(card => card.key === key))
      ? [] : ['End round & buy did not convert both starters before opening Buy'];
  })()`));
  if (testCase.expect === 'wrappedCardTooltip') problems.push(...await browser.evaluate(`(() => {
    const card = document.querySelector('#market-row button:has([data-art=clearingHouse])');
    const face = card.querySelector('.cf-sheet').getBoundingClientRect(), note = card.querySelector('.card-limit-note');
    const text = note.getBoundingClientRect(), style = getComputedStyle(note);
    const short = [...card.querySelectorAll('.cf-disc.short')];
    if (!short.length || short.some(chip => getComputedStyle(chip).outlineStyle !== 'solid' || getComputedStyle(chip.querySelector('svg')).opacity !== '1')) return ['short resources need a solid outline and full-colour symbols'];
    const faceSheet = card.querySelector('.cf-sheet');
    const disabledMark = getComputedStyle(faceSheet, '::before').backgroundImage;
    const print = card.querySelector('.cf-name');
    const nameBefore = getComputedStyle(print).color;
    const priceBefore = short.map(chip => getComputedStyle(chip).backgroundColor);
    card.classList.remove('unavailable');
    const enabledMark = getComputedStyle(faceSheet, '::before').backgroundImage;
    const nameAfter = getComputedStyle(print).color;
    const priceAfter = short.map(chip => getComputedStyle(chip).backgroundColor);
    card.classList.add('unavailable');
    const unavailableOffer = document.querySelector('#upgrade-market .face-offer.unavailable .cf-sheet');
    if (!unavailableOffer || !getComputedStyle(unavailableOffer, '::before').backgroundImage.includes('stroke-dasharray'))
      return ['unavailable upgrade and supply cards also need a dashed X'];
    if (!disabledMark.includes('stroke-dasharray') || enabledMark !== 'none') return ['only unavailable market cards need a dashed X'];
    if (nameBefore === nameAfter || priceBefore.join() !== priceAfter.join()) return ['unavailable cards need muted text and unchanged price colors'];
    return text.width && text.left >= face.left && text.right <= face.right &&
      style.whiteSpace === 'normal' && note.clientHeight >= 2 * parseFloat(style.lineHeight) &&
      note.scrollWidth <= note.clientWidth && !card.title ? [] : ['the affordability tooltip overflows the face'];
  })()`));
  if (testCase.expect === 'raisedTrash' && !await browser.evaluate(`(() => {
    const slot = document.querySelector('[data-trash-pile]');
    const face = slot.querySelector('.po-face'), rect = face.getBoundingClientRect();
    return rect.width > slot.getBoundingClientRect().width * 1.2 &&
      rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
      face.scrollHeight <= face.clientHeight + 1;
  })()`)) problems.push('the Trash pile does not enlarge on hover');
  if (testCase.expect === 'tradeComms') problems.push(...await browser.evaluate(`(() => {
    const trade = document.querySelector('#open-trade'), comms = document.querySelector('#open-comms');
    return trade.textContent.includes('1 open') && comms.getBoundingClientRect().top > trade.getBoundingClientRect().bottom &&
      comms.getAttribute('aria-expanded') === 'true' ? [] : ['the open Trade offer covers the Log'];
  })()`));
  if (testCase.expect === 'steadySun' && !await browser.evaluate(`!document.body.classList.contains('my-turn') &&
    document.querySelector('.turn-star').checkVisibility({opacityProperty:true, visibilityProperty:true}) &&
    getComputedStyle(document.querySelector('.turn-star')).animationName === 'none'`)) problems.push('the sun should stay visible and steady on another player’s turn');
  if (testCase.expect === 'turnSun') {
    const alert = await browser.evaluate(`[document.body.classList.contains('turn-sun-pulse'), getComputedStyle(document.querySelector('.turn-star')).animationName]`);
    if (!alert[0] || alert[1] !== (testCase.motion === 'reduce' ? 'none' : 'turn-sun-pulse')) problems.push('the turn sun alert uses the wrong motion');
    if (testCase.motion !== 'reduce' && !await browser.evaluate(`(() => {
      const sun = document.querySelector('.turn-star');
      const pulse = sun.getAnimations().find(animation => animation.animationName === 'turn-sun-pulse');
      if (!pulse) return false;
      pulse.pause();
      const widths = [0, pulse.effect.getTiming().duration / 2, pulse.effect.getTiming().duration].map(time => {
        pulse.currentTime = time;
        return sun.getBoundingClientRect().width;
      });
      return widths[0] > 0 && Math.abs(widths[1] - 2 * widths[0]) < 1 && Math.abs(widths[2] - widths[0]) < 1;
    })()`)) problems.push('the turn sun should double in size and shrink back');
    await mouse('mousePressed', width - 2, 2);
    await mouse('mouseReleased', width - 2, 2);
    if (!await browser.evaluate(`!document.body.classList.contains('turn-sun-pulse') && document.querySelector('.turn-star').checkVisibility({opacityProperty:true, visibilityProperty:true})`)) problems.push('clicking must stop the pulse and leave the sun visible');
  }
  if (testCase.expect === 'comms' && !await browser.evaluate(`document.querySelector('#comms-panel').checkVisibility() && document.querySelector('#open-comms').getAttribute('aria-expanded') === 'true'`)) problems.push('Comms tab did not open the feed');
  if (testCase.buyVisible) {
    const seen = await browser.evaluate(`(() => { const shown = e => e && e.checkVisibility() && e.getBoundingClientRect().height > 8;
      return { market: [...document.querySelectorAll('#market-row .game-card')].filter(shown).length, finish: shown([...document.querySelectorAll('#board-primary, #hand-finish-buy-button, #finish-buy-button')].find(shown)) }; })()`);
    if (seen.market < 5) problems.push('market cards not visible in Buy: ' + seen.market);
    if (!seen.finish) problems.push('Finish Buy not visible in Buy');
  }
  // The Buy turn's market (rules #card-corners, #shared-board): every name whole, wrapping only
  // between words; on the whole-card sheet every card and its text inside the sheet and the card,
  // and no empty band wider than a card at either side of the sheet.
  if (testCase.wholeCards) problems.push(...await browser.evaluate(`(() => {
    const problems = [], shown = e => e?.checkVisibility() && e.getBoundingClientRect().width > 1;
    const cards = [...document.querySelectorAll('#market-row > .game-card, #upgrade-market > .game-card')].filter(shown);
    const title = card => card.querySelector(':scope > .card-name')?.textContent.trim() || card.className;
    const whole = e => e.getClientRects().length && getComputedStyle(e).clipPath === 'none';
    for (const card of cards) {
      const name = card.querySelector(':scope > .card-face .cf-name') || card.querySelector(':scope > .card-name');
      if (!name || !whole(name)) continue;
      const walker = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
      for (let text; (text = walker.nextNode());) for (const word of text.data.matchAll(/\\S+/g)) {
        const range = document.createRange(); range.setStart(text, word.index); range.setEnd(text, word.index + word[0].length);
        if (new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.top))).size > 1) problems.push('market card name breaks inside a word: ' + title(card));
      }
      if (name.scrollWidth > name.clientWidth + 1 || name.scrollHeight > name.clientHeight + 1) problems.push('market card name cut off: ' + title(card));
    }
    const sheet = document.querySelector('.market-sheet');
    if (!shown(sheet) || !cards.length) return problems;
    // A face card is measured by its printed sheet, which fits inside its slot.
    const s = sheet.getBoundingClientRect(), boxes = cards.map(card => (card.querySelector(':scope > .card-face .cf-sheet') || card).getBoundingClientRect());
    cards.forEach((card, i) => {
      const r = boxes[i];
      if (r.left < s.left - 1 || r.right > s.right + 1 || r.top < s.top - 1 || r.bottom > s.bottom + 1 || r.right > innerWidth + 1) problems.push('market card clipped by the sheet: ' + title(card));
      for (const text of card.querySelectorAll(':scope > :is(.card-name, .card-icons, .card-effect, .card-headline)')) {
        if (!whole(text)) continue;
        const t = text.getBoundingClientRect();
        if (text.scrollWidth > text.clientWidth + 1 || text.scrollHeight > text.clientHeight + 1 || t.right > r.right + 1 || t.bottom > r.bottom + 1) problems.push('market card text cut off: ' + title(card) + ' ' + text.className);
      }
    });
    const width = Math.min(...boxes.map(r => r.width)), left = Math.min(...boxes.map(r => r.left)) - s.left, right = s.right - Math.max(...boxes.map(r => r.right));
    if (left > width) problems.push('the whole cards leave ' + Math.round(left) + 'px of the sheet empty on the left');
    if (right > width) problems.push('the whole cards leave ' + Math.round(right) + 'px of the sheet empty on the right');
    return problems;
  })()`));
  problems.push(...problems0);
  if (!touch && !isPhone([width, height]) && !testCase.hover && !testCase.tap && !testCase.drag && /^(1280x720|1440x900)$/.test(`${width}x${height}`) && scale === 1) {
    const noteShown = 'getComputedStyle(document.querySelector("#gr-coach") || document.body).display !== "none" && !document.querySelector("#gr-coach")?.hidden && getComputedStyle(document.querySelector("#gr-coach") || document.body).visibility !== "hidden" && !document.querySelector("#gr-coach")?.closest("dialog")';
    if (await browser.evaluate(`(() => !!document.querySelector('#gr-coach') && (${noteShown}))()`)) {
      const cards = await browser.evaluate(`[...document.querySelectorAll('#hand-row > .game-card')].slice(0, 3).concat([...document.querySelectorAll('[data-buy-market]')].slice(0, 2)).map(e => { const r = e.getBoundingClientRect(), next = e.nextElementSibling?.getBoundingClientRect(); const right = e.closest('#hand-row') && next && next.left > r.left ? Math.min(r.right, next.left) : r.right; return { x: (r.left + right) / 2, y: r.top + Math.min(24, r.height / 2) }; })`);
      for (const card of cards) {
        await mouse('mouseMoved', card.x, card.y);
        await browser.evaluate('new Promise(r => setTimeout(r, 200))');
        const ok = await browser.evaluate(`(() => { if (!(${noteShown})) return 'the guidance note vanished'; const n = document.querySelector('#gr-coach').getBoundingClientRect(); const card = document.querySelector(':is(#hand-row, .market-cards) .game-card:is(:hover, :focus-within)'); if (!card) return ''; const r = card.getBoundingClientRect(); const overlap = Math.max(0, Math.min(n.right, r.right) - Math.max(n.left, r.left)) * Math.max(0, Math.min(n.bottom, r.bottom) - Math.max(n.top, r.top)); return overlap > 0.04 * r.width * r.height ? 'the guidance note lies over the raised card' : ''; })()`);
        if (ok) { problems.push(`${ok} while pointing at a card at ${Math.round(card.x)},${Math.round(card.y)}`); break; }
      }
      await mouse('mouseMoved', 4, 4);
    }
  }
  if (testCase.expect === 'converted') {
    if (!steps[0]?.arrow || !steps[0]?.zone || !/^\+\d/.test(steps[0]?.gain)) problems.push('drag did not light your reserves and the gain');
    const after = await browser.evaluate('({ hand: document.querySelectorAll("#hand-row > .game-card").length, stock: [...document.querySelectorAll("#resource-grid .resource-box")].map(b => +(b.dataset.now ?? b.querySelector(".resource-amount")?.textContent)) })');
    if (after.hand !== steps.before.hand - 1 || !after.stock.some((n, i) => n > steps.before.stock[i])) problems.push('dropping a card on your reserves did not convert it');
  }
  // Pointing at a hand card raises that card itself into the whole card, in place above the hand:
  // its effect shows at reading size and whole, inside the window; no copy opens beside the map.
  if (testCase.expect === 'fan') problems.push(...await browser.evaluate(`(() => {
    // Both upper corners of every resting card are on top at their own place in the hand.
    // On a phone the hand is a scrolling row: judge the cards in view.
    const problems = [], view = document.querySelector('#hand-row').getBoundingClientRect();
    const cards = [...document.querySelectorAll('#hand-row > .game-card')].filter(card => { const r = card.getBoundingClientRect(); return r.left >= view.left - 1 && r.right <= Math.min(innerWidth, view.right) + 1; });
    for (const card of cards) {
      const parts = [card.querySelector(':scope > .card-symbols'), card.querySelector(':scope > .card-footer')].filter(e => e && e.getClientRects().length);
      // A card with no symbols shows its picture across its strip: the strip itself must be on top.
      if (!parts.length) parts.push(card.matches('.face-card') ? card : card.querySelector('.card-name'));
      for (const part of parts) {
        const r = part.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y)?.closest('#hand-row > .game-card');
        if (hit !== card) problems.push('fan hides ' + (part.className.split(' ')[0] || 'part') + ' of ' + (card.querySelector('.card-name')?.textContent || 'a card') + (hit ? ' under ' + hit.querySelector('.card-name')?.textContent : ''));
        if (x < 0 || x > innerWidth || y < 0 || y > innerHeight) problems.push('fan corner outside the window: ' + card.querySelector('.card-name')?.textContent);
      }
    }
    return problems.slice(0, 6);
  })()`));
  if (testCase.expect === 'raisedNames') {
    // The fan settles over a few frames after the table draws, and after a card is lowered (with
    // full motion it eases back): wait until the hand stands still.
    const handStill = () => browser.evaluate(`new Promise(done => { let last = '', calm = 0; const look = () => { const now = [...document.querySelectorAll('#hand-row > .game-card')].map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width].map(Math.round).join(); }).join(';');
      calm = now === last ? calm + 1 : 0; last = now; if (calm >= 10) done(); else requestAnimationFrame(look); }; look(); setTimeout(done, 4000); })`);
    await handStill();
    const count = await browser.evaluate('document.querySelectorAll("#hand-row > .game-card").length');
    for (let index = 0; index < count; index++) {
      // Raise the card as a player does, from the middle of the strip it shows in the fan, just
      // below its top. A raise that misses (a tap that Chrome's touch emulation hit-tests to the
      // hand behind a turned card) is tried again lower on the strip, as a finger would.
      let at = null, raised = false;
      for (const height of [0.6, 0.3, 0.85]) {
        // Rest the hand: close an opened card and point (or tap) at a spot with nothing to press.
        const calm = await browser.evaluate(`(() => { document.querySelector('.phone-card-sheet:not([hidden]) .phone-card-close')?.click(); document.activeElement?.blur?.();
          return [[4, 4], [innerWidth / 2, 4], [innerWidth - 4, innerHeight / 2], [4, innerHeight / 2]].map(([x, y]) => ({ x, y }))
            .find(({ x, y }) => { const e = document.elementFromPoint(x, y); return e && !e.closest('button, a, input, select, label, summary, [tabindex], .hex, .game-card'); }) || null; })()`);
        if (!calm) return ['no spot without a control to rest the hand from'];
        await mouse('mouseMoved', calm.x, calm.y);
        if (touch) { await mouse('mousePressed', calm.x, calm.y); await mouse('mouseReleased', calm.x, calm.y); }
        await handStill();
        at = await browser.evaluate(`(() => { const card = document.querySelectorAll('#hand-row > .game-card')[${index}]; card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          const r = card.getBoundingClientRect(), y = r.top + Math.min(r.height * ${height}, ${height === 0.6 ? 40 : 999}), points = [];
          // The middle of the first stretch the card shows on top at that height.
          const own = x => document.elementFromPoint(x, y)?.closest('#hand-row > .game-card') === card;
          for (let x = r.left; x < r.right; x += 2) if (own(x)) points.push(x); else if (points.length) break;
          const point = points.length && { x: points[Math.floor(points.length / 2)], y };
          return point && { ...point, name: card.querySelector('.card-name')?.textContent.trim() }; })()`);
        if (!at) continue;
        // The pointer arrives and stays still: no later pointer event measures the card again.
        await mouse('mouseMoved', at.x, at.y);
        if (touch) { await mouse('mousePressed', at.x, at.y); await mouse('mouseReleased', at.x, at.y); }
        await browser.evaluate(`new Promise(r => setTimeout(r, ${testCase.motion === 'no-preference' ? 400 : 200})).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))`);
        // A phone held sideways opens the tapped card whole; elsewhere the card itself rises.
        raised = await browser.evaluate(`(() => { const card = document.querySelector('.phone-card-sheet:not([hidden]) .game-card') || document.querySelector('#hand-row > .game-card:is(:hover, :focus-within)');
          return card?.querySelector(':scope > .card-name')?.textContent.trim() === ${JSON.stringify(at.name)}; })()`);
        if (raised) break;
      }
      if (!at) { problems.push(`hand card ${index + 1} shows no point to raise it from`); continue; }
      if (!raised) { problems.push(`could not raise ${at.name}`); continue; }
      problems.push(...await browser.evaluate(`(() => {
        const card = document.querySelector('.phone-card-sheet:not([hidden]) .game-card') || document.querySelector('#hand-row > .game-card:is(:hover, :focus-within)');
        const name = card.querySelector(':scope > .card-face .cf-name') || card.querySelector(':scope > .card-name'), wanted = card.querySelector(':scope > .card-name').textContent.trim();
        const text = document.createRange(); text.selectNodeContents(name);
        const tabs = [...card.querySelectorAll(':scope > :is(.corner-button, .card-symbols, .card-footer)')].filter(t => t.getClientRects().length).map(t => t.getBoundingClientRect());
        const under = [...text.getClientRects()].some(a => tabs.some(t => a.left < t.right - 1 && a.right > t.left + 1 && a.top < t.bottom - 1 && a.bottom > t.top + 1));
        const problems = [];
        if (under) problems.push('raised name under a corner tab: ' + wanted);
        if (name.scrollWidth > name.clientWidth + 1) problems.push('raised name cut: ' + wanted + ' ' + name.scrollWidth + ' > ' + name.clientWidth);
        // A card raised in the hand may lie over the map, never over the mat, the comms or a control.
        // (An upright window under 1500px tall, a tablet, has no map height to spare for that room:
        // card-face.css keeps its layout, and a raised card there may still cover them. A PR decision.)
        if (card.closest('#hand-row') && !(innerHeight >= innerWidth && innerHeight < 1500)) {
          const r = card.getBoundingClientRect();
          const over = [...document.querySelectorAll('#resource-grid, .log-panel, button, a[href], select, input, summary, .score-card')]
            .find(e => !card.contains(e) && !e.closest('#hand-row, .hex') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && (() => { const c = e.getBoundingClientRect(); return c.width > 1 && c.height > 1 && c.left < r.right - 1 && c.right > r.left + 1 && c.top < r.bottom - 1 && c.bottom > r.top + 1; })());
          if (over) problems.push('raised ' + wanted + ' covers ' + (over.id ? '#' + over.id : over.className ? '.' + String(over.className).split(' ')[0] : over.tagName.toLowerCase()) + (over.textContent.trim() ? ' (' + over.textContent.trim().slice(0, 30) + ')' : ''));
        }
        return problems;
      })()`));
    }
  }
  if (testCase.expect === 'inspect') problems.push(...await browser.evaluate(`(() => {
    const card = document.querySelector('#hand-row > .game-card:hover'), problems = [];
    if (document.querySelector('#card-inspect, .card-inspect')) problems.push('a separate inspect copy opened');
    if (!card) return [...problems, 'the pointed-at card did not raise'];
    const r = card.getBoundingClientRect(), effect = card.querySelector('.card-face .cf-small, .card-face .cf-headline, .card-effect');
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) problems.push('raised card outside viewport');
    if (!effect || !effect.getClientRects().length || getComputedStyle(effect).clipPath.includes('inset(50%)')) problems.push('raised card does not show its effect');
    else if (parseFloat(getComputedStyle(effect).fontSize) * (Number(document.documentElement.style.getPropertyValue('--table-zoom')) || 1) < 10) problems.push('raised card effect below reading size');
    if (!card.matches('.face-card') && card.scrollHeight > card.clientHeight + 2) problems.push('raised card text cut');
    const strip = document.querySelector('#hand-row').getBoundingClientRect();
    if (Math.abs(r.bottom - strip.bottom) > 24) problems.push('raised card does not rise from the hand');
    return problems;
  })()`));
  if (testCase.expect === 'handKeepsSize') problems.push(...await browser.evaluate(`(async () => {
    const resting = () => [...document.querySelectorAll('#hand-row > .game-card:not(:hover, :focus-within)')].map(card => card.offsetHeight);
    if (!document.querySelector('#hand-row > .game-card:first-child:hover')) return ['the pointed-at card did not raise'];
    const before = resting();
    dispatchEvent(new Event('gr-market-settled')); // Lays the hand out again, as every redraw does.
    await new Promise(r => setTimeout(r, 400));
    const after = resting();
    return after.length === before.length && after.every((height, i) => Math.abs(height - before[i]) <= 1) ? [] : ['resting cards changed height from ' + before + ' to ' + after];
  })()`));
  if (steps.playsHere) problems.push(...await browser.evaluate(`(() => {
    const problems = [], { card, coord } = ${JSON.stringify(steps.playsHere)};
    const scan = document.querySelector('#sector-popover'), hex = document.querySelector('.hex[data-coord="' + coord + '"]');
    if (!scan.matches(':popover-open')) return ['choosing a valid hex did not open the Sector Scan'];
    if (!document.querySelector('#hand-row [data-card-id="' + card + '"].cf-plays-here')) problems.push('the chosen hex does not keep its card raised');
    const s = scan.getBoundingClientRect(), h = hex.getBoundingClientRect();
    if (s.left < h.right - 2 && s.right > h.left + 2 && s.top < h.bottom - 2 && s.bottom > h.top + 2) problems.push('the Sector Scan covers the hex it describes');
    const raisedCard = document.querySelector('#hand-row [data-card-id="' + card + '"]').getBoundingClientRect();
    if (s.left < raisedCard.right && s.right > raisedCard.left && s.top < raisedCard.bottom && s.bottom > raisedCard.top) problems.push('the Sector Scan covers the raised card');
    const arrow = scan.querySelector('.gr-coach-arrow');
    if (innerWidth >= 600 && innerHeight >= 500 && (!['top', 'bottom', 'left', 'right'].includes(scan.dataset.side) || getComputedStyle(arrow).display === 'none')) problems.push('the Sector Scan has no arrow at its hex');
    // Where Construct is all you could do, the scan opens straight to its buttons (rules #reading-the-map).
    const constructs = [...scan.querySelectorAll('button:not([disabled])')].filter(button => button.checkVisibility() && /^Construct (Harvester|Shipyard)/.test(button.textContent.trim()));
    if (constructs.length) {
      if (document.querySelector('#hand-row .order-selected')) problems.push('opening the hex started the order before anything was constructed');
      return problems;
    }
    const order = scan.querySelector('.scan-order[data-scan-order-card="' + card + '"]');
    if (!order || !order.querySelector('.scan-order-art .card-art')) return [...problems, 'the Sector Scan does not list the card with its picture'];
    order.click();
    if (!document.querySelector('#hand-row [data-card-id="' + card + '"].order-selected')) problems.push('choosing the order in the Sector Scan did not start it');
    return problems;
  })()`));
  if (testCase.expect === 'turnClocks') problems.push(...await browser.evaluate(`(async()=>{
    const problems=[],table=document.querySelector('.phone-drawers [data-drawer="table"]');
    if(table?.checkVisibility()){table.click();await new Promise(r=>setTimeout(r,200));}
    const clocks=id=>[...document.querySelectorAll('[data-turn-clock="'+id+'"]')].filter(e=>e.checkVisibility()&&e.parentElement.getBoundingClientRect().width>4);
    for(let id=0;id<4;id++)if(!clocks(id).length)problems.push('player '+id+' has no visible cumulative timer');
    if(problems.length)return problems;
    for(let id=0;id<4;id++)for(const node of clocks(id)){
      const r=node.getBoundingClientRect(),p=node.parentElement.getBoundingClientRect();
      if(r.left<p.left-1||r.right>p.right+1)problems.push('player '+id+' timer is clipped by its label');
      if(table?.checkVisibility()&&r.bottom>document.querySelector('#prestige-track').getBoundingClientRect().bottom+1)problems.push('player '+id+' timer is below the phone drawer');
    }
    if(clocks(1)[0].textContent!=='2:05'||clocks(3)[0].textContent!=='1:00:01')problems.push('inactive clocks show their recorded totals');
    const before=localStorage.getItem(${JSON.stringify(SAVE_KEY)}),first=clocks(0)[0].textContent;
    await new Promise(r=>setTimeout(r,1200));
    if(clocks(0)[0].textContent===first)problems.push('active clock did not tick');
    if(clocks(1)[0].textContent!=='2:05')problems.push('off-turn clock changed');
    if(localStorage.getItem(${JSON.stringify(SAVE_KEY)})!==before)problems.push('ticking wrote a new save');
    return problems;
  })()`));
  // The scoreboard reads at table size (rules #shared-board): the goal and source icons have distinct sizes,
  // every name and clock is
  // whole, and on the table its cards lie clear of every hex and cost the board nothing: the board
  // has the same size and place with each card reduced to a hidden sliver of its height (so the
  // left column keeps its stack), except on SCOREBOARD_BOARD_EXCEPTIONS.
  if (testCase.expect === 'scoreboard') problems.push(...await browser.evaluate(`(async () => {
    const boardKept = !${JSON.stringify(SCOREBOARD_BOARD_EXCEPTIONS)}.includes(innerWidth + 'x' + innerHeight);
    const problems = [], track = document.querySelector('#prestige-track');
    const seen = e => e && e.checkVisibility() && e.getBoundingClientRect().width > 1;
    if (!seen(track)) return ['the scoreboard is not shown'];
    const race = track.querySelector('.prestige-race'), line = race.querySelector('.prestige-line');
    const clocks = [...track.querySelectorAll('.prestige-lane-name .turn-clock')];
    const arrows = clocks.map(clock => getComputedStyle(clock, '::before'));
    if (arrows.filter(arrow => arrow.visibility === 'visible').length !== 1 ||
        arrows.some(arrow => arrow.content !== '"▶"' || arrow.flexBasis !== arrows[0].flexBasis)) problems.push('each row needs the same slot for the right-pointing turn arrow');
    if (window.__fitMode === 'phone') {
      const rows = [...track.querySelectorAll('.prestige-lane, .standings-cell')].map(row => row.getBoundingClientRect());
      const bottom = document.querySelector('#hand-row').getBoundingClientRect().top;
      if (rows.some(row => row.bottom > Math.min(bottom, track.getBoundingClientRect().bottom) - 1)) problems.push('the hand obscures a scoreboard row');
    }
    const goal = race.querySelector('.prestige-track-goal');
    if (line.querySelector('.prestige-tick')) problems.push('the race shows score ticks');
    if ([...track.querySelectorAll('.score-sources .standings-faction')].some(header => getComputedStyle(header).clipPath === 'none')) problems.push('the source breakdown shows redundant faction markers');
    if (getComputedStyle(line, '::after').content !== 'none') problems.push('the final score mark uses a separate bar');
    const legend = document.querySelector('#map-legend-corner'), sources = track.querySelector('.score-sources');
    if (race.contains(sources)) {
      const goalBox = goal.getBoundingClientRect(), firstHead = sources.querySelector('.standings-head').getBoundingClientRect();
      const left = Math.min(line.getBoundingClientRect().left, race.querySelector('.prestige-names').getBoundingClientRect().left);
      const right = line.getBoundingClientRect().right;
      if (Math.abs((left + right) / 2 - (goalBox.left + goalBox.right) / 2) > 2) problems.push('the goal is not centred over the left side of the tracker');
      if (Math.abs((goalBox.top + goalBox.bottom) / 2 - (firstHead.top + firstHead.bottom) / 2) > 2) problems.push('the goal and source symbols should share a header row');
    }
    // A sources' table inside the race's card (one-card layouts) is not a panel of its own.
    const panels = [race, ...(sources && !race.contains(sources) ? [sources] : [])];
    if (seen(legend) && panels.some(panel => Math.abs(panel.getBoundingClientRect().left - legend.getBoundingClientRect().left) > 1)) problems.push('the scoreboard panels are not aligned with the build legend');
    const symbols = [...track.querySelectorAll('.standings-head > *, .prestige-track-goal > *')].filter(seen);
    if (symbols.length < 5) problems.push('the scoreboard shows ' + symbols.length + ' symbols, not its 4 Prestige sources and the goal');
    for (const symbol of symbols) {
      const r = symbol.getBoundingClientRect(), slot = symbol.parentElement.getBoundingClientRect();
      const fraction = symbol.closest('.standings-head') ? .72 * .7 : .72;
      if (Math.abs(Math.min(r.width, r.height) - fraction * slot.height) > 1) problems.push('incorrect scoreboard symbol size: ' + (symbol.closest('[data-col]')?.dataset.col || 'goal'));
    }
    for (const part of track.querySelectorAll('.turn-clock-name, .turn-clock, .standings-cell, .prestige-marker b')) {
      if (!seen(part)) continue;
      if (part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflow !== 'visible') problems.push('scoreboard text cut short: ' + part.textContent);
    }
    // The breakdown is to the right of the race, inside the same panel.
    if (!race.contains(sources)) problems.push('the source breakdown must share the race panel');
    if (race.querySelector('.standings-stats')) {
      const names = [...race.querySelectorAll('.prestige-lane-name')], lanes = [...race.querySelectorAll('.prestige-lane')];
      [...race.querySelectorAll('.standings-row:not(.standings-header)')].forEach((row, i) => {
        const cells = [...row.querySelectorAll('.standings-cell')].filter(seen).map(c => c.getBoundingClientRect()), lane = lanes[i]?.getBoundingClientRect(), name = names[i]?.getBoundingClientRect();
        if (!cells.length || !lane || !name) { problems.push('faction ' + i + ' has no sources, name or lane on the score card'); return; }
        if (cells.some(c => c.left < lane.right + 4)) problems.push('faction ' + i + ': the source breakdown needs a gap after the lane');
        if (cells.some(c => Math.abs((c.top + c.bottom) / 2 - (lane.top + lane.bottom) / 2) > 1)) problems.push('faction ' + i + ': its sources are not level with its lane');
        if (cells.some(c => c.left < name.left - 1 || (c.top + c.bottom) / 2 < name.top)) problems.push('faction ' + i + ': a source lies before its name');
      });
    }
    if (window.__fitMode === 'phone' || document.querySelector('.board-stage.map-zoomed')) return problems;
    const parts = [...track.querySelectorAll('.prestige-race, .standings-stats')].filter(seen).map(e => e.getBoundingClientRect());
    const hexes = [...document.querySelectorAll('#galaxy-board .hex')].map(h => h.getBoundingClientRect());
    const over = hexes.find(h => parts.some(p => h.left < p.right && h.right > p.left && h.top < p.bottom && h.bottom > p.top));
    if (over) problems.push('the scoreboard lies over a hex at ' + Math.round(over.left) + ',' + Math.round(over.top));
    const outside = parts.find(p => p.left < -1 || p.top < -1 || p.right > innerWidth + 1 || p.bottom > innerHeight + 1);
    if (outside) problems.push('the scoreboard leaves the window: ' + [outside.left, outside.top, outside.right, outside.bottom].map(Math.round));
    const settle = () => new Promise(r => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 250));
    const board = () => { const b = document.querySelector('#galaxy-board').getBoundingClientRect(); return [b.left, b.top, b.width].map(Math.round).join(); };
    if (!boardKept) return problems;
    const withPanel = board(), sliver = document.createElement('style');
    sliver.textContent = ':root body #prestige-track#prestige-track :is(.prestige-race, .standings-stats) { width: 1px !important; min-width: 0 !important; overflow: hidden !important; visibility: hidden !important; }';
    document.head.append(sliver); dispatchEvent(new Event('resize')); await settle();
    const without = board();
    sliver.remove(); dispatchEvent(new Event('resize')); await settle();
    if (without !== withPanel) problems.push('the scoreboard moves or shrinks the board: left,top,width ' + withPanel + ' with it, ' + without + ' with its cards reduced to slivers');
    return problems;
  })()`));
  // A piece's information: beside what it describes, never over it, the key beside the map or your
  // resources; its symbol and its price's symbols at least as large as a board hex.
  const pieceProblems = (anchor, pinned) => browser.evaluate(`(() => {
    const problems = [], box = document.querySelector('#piece-popover'), anchor = document.querySelector(${JSON.stringify(anchor)});
    if (!box?.matches(':popover-open')) return ['no information shows for the piece'];
    if (box.classList.contains('pinned') !== ${pinned}) problems.push(${pinned} ? 'the information is not kept until closed' : 'pointing at a piece kept its information');
    const b = box.getBoundingClientRect(), meets = r => r.width > 1 && b.left < r.right - 1 && b.right > r.left + 1 && b.top < r.bottom - 1 && b.bottom > r.top + 1;
    if (b.left < 0 || b.top < 0 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1) problems.push('the information runs out of the window');
    // Only a window too small for it beside what it describes may lay it over that (a phone's Sector
    // Scan), or over your resources when the room beside it runs into them (a 150% zoomed window).
    const a = anchor?.getBoundingClientRect(), card = document.querySelector('#resource-grid')?.getBoundingClientRect();
    const roomBeside = a && innerWidth >= a.width + b.width + 40;
    const roomClear = a && (a.left >= b.width + 24 || (card?.width ? card.left : innerWidth) - a.right >= b.width + 24 || a.top >= b.height + 24 || innerHeight - a.bottom >= b.height + 24);
    for (const e of [roomBeside ? anchor : null, document.querySelector('#map-legend-corner'), roomClear ? document.querySelector('#resource-grid') : null, document.querySelector('#market-handles')]) if (e?.checkVisibility() && meets(e.getBoundingClientRect())) problems.push('the information lies over ' + (e.id || e.className));
    const hex = document.querySelector('#galaxy-board .hex').getBoundingClientRect().height;
    for (const s of box.querySelectorAll('#piece-symbol svg, .piece-price .resource-symbol')) { const r = s.getBoundingClientRect(); if (Math.min(r.width, r.height) < hex - 0.5) problems.push('a symbol in the information is smaller than a board hex: ' + r.height.toFixed(1) + ' < ' + hex.toFixed(1)); }
    if (!box.querySelector('.piece-price .cost-clusters')) problems.push('the information shows no price');
    return problems;
  })()`);
  if (testCase.expect === 'pieceHover') {
    // The table may still settle just after it loads: point again once if nothing shows.
    if (!(await browser.evaluate('document.querySelector("#piece-popover").matches(":popover-open")'))) {
      const at = await centre(testCase.hover);
      if (at) { await mouse('mouseMoved', at.x + 1, at.y); await browser.evaluate('new Promise(r => setTimeout(r, 450))'); }
    }
    problems.push(...await pieceProblems(`.hex:has(${testCase.hover})`, false));
  }
  if (testCase.expect === 'piecePinned') {
    const home = await browser.evaluate(`(() => { const hex = document.querySelector('.hex:has(.hex-pieces [data-piece="explorer"][data-owner="0"])'); hex?.scrollIntoView({ block: 'center', inline: 'center' }); return hex?.dataset.coord; })()`);
    if (!home || !await tap(`.hex[data-coord="${home}"]`)) problems.push('no hex with your Explorer to choose');
    else if (!await tap('#sector-popover .scan-piece[data-piece="explorer"]')) problems.push('the Sector Scan offers no Explorer to choose');
    else {
      problems.push(...await pieceProblems('#sector-popover', true));
      if (!(await browser.evaluate('!!document.querySelector("#piece-popover [data-price=excavate] .cost-clusters")'))) problems.push('the Explorer’s information does not give Excavate’s price');
      await tap('#close-piece-info');
      if (await browser.evaluate('document.querySelector("#piece-popover").matches(":popover-open")')) problems.push('Close did not close the information');
      if (!(await browser.evaluate('document.querySelector("#sector-popover").matches(":popover-open")'))) problems.push('closing the information closed the Sector Scan too');
    }
  }
  if (testCase.expect === 'handCues') problems.push(...await browser.evaluate(`(async () => {
    const cards = [...document.querySelectorAll('#hand-row > .game-card')], issues = [];
    const resting = cards.filter(card => !card.matches(':hover, :focus-within'));
    if (resting.some(card => {
      const name = card.querySelector('.hand-card-name');
      return !name?.getBoundingClientRect().height || !card.querySelector('.card-name').textContent.startsWith(name.textContent);
    })) issues.push('a resting card does not show its printed name');
    if (cards.some(card => !card.querySelector('.card-symbols')?.getBoundingClientRect().width)) issues.push('a resting card has no effect cue');
    const centreX = element => { const r = element.getBoundingClientRect(); return r.left + r.width / 2; };
    const probe = document.querySelector('#hand-row .probe-card');
    const unit = probe?.querySelector('.unit-name');
    if (!unit?.textContent.includes('Archaeologist') || unit.scrollWidth > unit.clientWidth + 1) issues.push('the Archaeologist tag is cut off');
    const left = probe?.querySelector('.card-footer.order-corner'), right = probe?.querySelector('.card-symbols.order-corner');
    if (!left?.offsetWidth || !right?.offsetWidth || !(centreX(left) < centreX(probe.querySelector('.unit-name')) && centreX(probe.querySelector('.unit-name')) < centreX(right))) issues.push('Probe, Archaeologist and Excavate must appear from left to right');
    const module = document.querySelector('#hand-row [data-art=capacityModule] img');
    try { await module.decode(); } catch { issues.push('Capacity Module art is missing from the hand'); }
    if (!module?.getBoundingClientRect().width) issues.push('Capacity Module art is hidden in the hand');
    return issues;
  })()`));
  if (testCase.expect === 'aimed') problems.push(...await browser.evaluate(`(() => {
    const problems = [], lit = document.querySelectorAll('.hex.cf-drop-target');
    if (!lit.length) problems.push('Use order lit no hexes');
    const borders = [...document.querySelectorAll('.territory-line.cf-build-world')];
    if (!borders.length || borders.some(edge => getComputedStyle(edge).animationName !== 'build-perimeter')) problems.push('Construct did not pulse the outer world borders');
    if ([...lit].some(hex => getComputedStyle(hex).animationName !== 'none' || getComputedStyle(hex, '::before').animationName !== 'none')) problems.push('Construct pulsed a hex instead of its world border');
    if (!document.querySelector('#hand-row .game-card.cf-aiming.order-selected')) problems.push('the chosen card is not marked as in play');
    lit[0]?.click();
    if (!document.querySelector('#sector-popover')?.matches(':popover-open')) problems.push('clicking a lit hex did not open its build choices');
    if (document.querySelector('.hex.cf-drop-target, .hex.cf-build-world, .cf-aiming')) problems.push('the aim stayed after choosing a hex');
    return problems;
  })()`));
  if (testCase.expect === 'built') {
    if (!steps[0]?.arrow || !steps[0]?.hover) problems.push('drag did not mark the hex under the pointer');
    if (!(await browser.evaluate('document.querySelector("#sector-popover").matches(":popover-open") && !!document.querySelector("#hand-row .game-card.order-selected")')))
      problems.push('dropping Construct on a hex did not open its build choices');
  }
  if (testCase.expect === 'dragged') {
    if (!steps[0]?.arrow || !steps[0]?.hover) problems.push('drag did not mark the hex under the pointer');
    if (!(await browser.evaluate('!!document.querySelector(".hex.source") && !!document.querySelector("#hand-row .game-card.order-selected") && !document.querySelector(".cf-drag-arrow, .cf-drop-target")')))
      problems.push('dropping Move on your units did not choose them as the move source');
  }
  if (testCase.expect === 'splitMove') {
    const one = '[data-move-count="explorer"][value="1"]';
    if (!await browser.evaluate(`document.querySelector('[data-move-count="explorer"]:checked')?.value === '2'`))
      problems.push('both Archaeologists should start selected');
    if (!await tap(one)) problems.push('no Move 1 option');
    else problems.push(...await browser.evaluate(`(() => {
      const choice = document.querySelector('${one}'), box = document.querySelector('#sector-popover');
      if (!choice?.checked || box.querySelector('.move-left')?.textContent !== '1 stays here')
        return ['choosing Move 1 did not leave one Archaeologist behind in Sector Scan'];
      const panel = box.getBoundingClientRect();
      for (const hex of document.querySelectorAll('.hex.target')) {
        const r = hex.getBoundingClientRect();
        if (panel.left < r.right - 1 && panel.right > r.left + 1 && panel.top < r.bottom - 1 && panel.bottom > r.top + 1)
          return ['the move picker covers highlighted hex ' + hex.dataset.coord];
      }
      return [];
    })()`));
    if (!await tap('.hex.target[data-coord="2,0"]')) problems.push('the split team lost its destination');
    else {
      const fleets = await browser.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_KEY)})).fleets`);
      if (fleets['0,0']?.[0]?.explorer !== 1 || fleets['2,0']?.[0]?.explorer !== 1)
        problems.push('one Archaeologist should arrive and one should remain at the source');
      if (!await browser.evaluate(`(() => {
        const dialog = document.querySelector('#parallel-turn-dialog'), undo = document.querySelector('#undo-last-set');
        return dialog.open && dialog.scrollHeight <= dialog.clientHeight + 1 &&
          undo.checkVisibility() && !undo.disabled && undo.getBoundingClientRect().bottom <= innerHeight;
      })()`)) problems.push('Undo last turn is not accessible on the next turn chooser without scrolling');
      else {
        await tap('#undo-last-set');
        const restored = await browser.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_KEY)})).fleets`);
        if (restored['0,0']?.[0]?.explorer !== 2 || restored['2,0']?.[0]?.explorer)
          problems.push('Undo last turn did not bring the Archaeologist back');
      }
    }
  }
  lastSlack = slack;
  if (testCase.lobby && !(await browser.evaluate('!!document.querySelector(".lobby-seats")'))) problems.push('waiting room did not render');
  if (testCase.shared && !(await browser.evaluate('!!document.querySelector("#shared-seats li") && !document.querySelector(".app-shell").inert'))) problems.push('shared table did not open');
  if (testCase.deviceView) problems.push(...await browser.evaluate(`(() => {
    const problems = [], view = ${JSON.stringify(testCase.deviceView)}, shown = e => e && e.checkVisibility() && e.getBoundingClientRect().height > 8;
    if (document.body.dataset.deviceView !== view) problems.push('this device is ' + document.body.dataset.deviceView + ', not ' + view);
    if (!/my hand|the whole game/.test(document.querySelector('#device-view-button')?.textContent || '')) problems.push('the menu has no This device switch');
    if (!shown(document.querySelector('#hand-row > .game-card'))) problems.push('the hand is not on the table');
    if (!shown(document.querySelector('.board-map-region .hex'))) problems.push('the map is not on the table');
    const drawerOpen = () => document.querySelector('body:is([data-drawer="mat"], [data-drawer="comms"], [data-drawer="table"], [data-drawer="supply"])');
    if (drawerOpen()) problems.push('a drawer is open over the table: ' + document.body.dataset.drawer);
    // The game menu's switch changes the view at once, still with no drawer over the table.
    document.querySelector('#device-view-button')?.click();
    if (document.body.dataset.deviceView === view) problems.push('the This device switch did not change the view');
    if (drawerOpen() || !shown(document.querySelector('#hand-row > .game-card'))) problems.push('switching the view covered the table or hid the hand');
    return problems;
  })()`));
  if (!testCase.lobby && testCase.save?.pendingCombat && !(await browser.evaluate('document.querySelector("#combat-dialog").open'))) problems.push('battle dialog did not open');
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    const shot = await browser.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${viewportName(viewport).replace('%', 'pct')}-${testCase.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`), Buffer.from(shot.data, 'base64'));
  }
  if (landscapeMarket) {
    // The Market button stays in its row while the market is open, and closes it from there.
    const close = await centre('#market-handle');
    if (!close || !await browser.evaluate(`document.elementFromPoint(${close.x}, ${close.y})?.closest('#market-handle') !== null`)) {
      problems.push('the Market toggle is covered while the market is open');
    } else {
      await mouse('mousePressed', close.x, close.y);
      await mouse('mouseReleased', close.x, close.y);
      if (!await browser.evaluate("document.documentElement.classList.contains('market-closed')")) problems.push('the Market toggle did not close the market');
    }
  }
  if (['built', 'dragged'].includes(testCase.expect)) {
    const before = await browser.evaluate(`(() => {
      const scan = document.querySelector('#sector-popover');
      return {
        oldButton: [...scan.querySelectorAll('button')].some(button => button.textContent.includes('Choose another order')),
        id: document.querySelector('#hand-row .order-selected')?.dataset.cardId,
        player: JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_KEY)})).players[0]
      };
    })()`);
    if (before.oldButton) problems.push('an active order still shows “Choose another order”');
    if (!before.id || !await tap('#close-sector-scan')) problems.push('could not close the uncommitted order');
    else {
      const after = await browser.evaluate(`(() => {
        const scan = document.querySelector('#sector-popover');
        const save = JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_KEY)}));
        return {open:scan.matches(':popover-open'), order:save.actionMode, source:save.moveSource, player:save.players[0]};
      })()`);
      if (after.open || after.order || after.source) problems.push('closing Sector Scan left the order active');
      if (!after.player.hand.some(card => card.id === before.id) || JSON.stringify(after.player.resources) !== JSON.stringify(before.player.resources))
        problems.push('canceling the order spent a card or resources');
    }
  }
  return problems;
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    const message = 'check-viewport-fit: no Chrome found; set CHROME_PATH.';
    if (process.env.CI) { console.error(message); process.exit(1); }
    console.log(`${message} Skipped.`); return;
  }
  const server = http.createServer(serve);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = process.env.CHECK_ORIGIN || `http://127.0.0.1:${server.address().port}`;
  const only = process.env.CHECK_ONLY ? new RegExp(process.env.CHECK_ONLY) : null;
  const browser = await launch(chrome);
  let failures = 0, checks = 0;
  try {
    // CHECK_SIZES=WxH,WxH runs every case at just those desktop sizes (for sweeping window shapes).
    const sizes = process.env.CHECK_SIZES?.split(',').map(size => size.split('x').map(Number));
    const desk = CASES.filter(testCase => testCase.devices !== 'phone');
    const runs = sizes ? sizes.flatMap(viewport => desk.map(testCase => [viewport, testCase])) : [...[...VIEWPORTS, ...TALL_VIEWPORTS].flatMap(viewport => desk.map(testCase => [viewport, testCase])),
      ...EXTRA_VIEWPORTS.flatMap(viewport => desk.filter(testCase => testCase.extraSizes).map(testCase => [viewport, testCase])),
      ...ZOOM_VIEWPORTS.flatMap(viewport => desk.filter(testCase => !isPhone(viewport) || testCase.devices === true).map(testCase => [viewport, testCase])),
      ...[...TABLET_VIEWPORTS, ...PHONE_VIEWPORTS].flatMap(viewport => CASES.filter(testCase => testCase.devices === true || (testCase.devices === 'tablet' && !isPhone(viewport)) || (testCase.devices === 'phone' && isPhone(viewport))).map(testCase => [viewport, { ...testCase, device: true, name: `${testCase.name} (touch)` }])),
      ...UPRIGHT_CASES.map(testCase => [UPRIGHT_PHONE, testCase.device ? { ...testCase, name: `${testCase.name} (touch)` } : testCase])];
    for (const [viewport, testCase] of runs) {
      if (only && !only.test(`${viewportName(viewport)} ${testCase.name}`)) continue;
      if (process.env.CHECK_ORIGIN && (testCase.lobby || testCase.table || testCase.shared)) continue;
      if (testCase.sizes && !testCase.sizes.includes(viewportName(viewport))) continue;
      checks++;
      browser.errors.length = 0;
      const problems = await runCase(browser, origin, testCase, viewport);
      problems.push(...(await browser.evaluate('window.galacticReachRenderErrors || []')).map(e => `table failed to draw ${e}`));
      problems.push(...browser.errors.filter(e => !/seat\.js|zk\/|Failed to fetch dynamically imported module/.test(e)).map(e => `page error: ${e.split('\n')[0]}`));
      if (problems.length) { failures++; console.log(`not ok - ${viewportName(viewport)} ${testCase.name}\n  ${problems.join('\n  ')}`); }
      else console.log(`ok - ${viewportName(viewport)} ${testCase.name}${lastSlack.px < 99 ? ` (tightest card: ${lastSlack.card}, ${lastSlack.px}px spare)` : ''}`);
    }
  } finally { browser.close(); server.close(); }
  console.log(`${checks - failures}/${checks} viewport-fit checks passed.`);
  if (failures) process.exit(1);
}
if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
module.exports = { findChrome, launch, freshEngine, operationsState, buyState };
