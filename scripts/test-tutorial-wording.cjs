// Learn to play's notes say what is true and what is lit (prototypes/galactic-reach/tutorial.js,
// docs/rules/tutorial.md): the winning rule is the real one, a note follows its step's state,
// and a step that rings one card is the only card ringed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../prototypes/galactic-reach/tutorial.js'), 'utf8');
const RULES = /const RULES = '([^']+)'/.exec(source)[1];
const PROGRESS = 'galactic-reach-tutorial-progress-v1';

// The page as far as the walkthrough reads it: `found` answers querySelector by selector text.
// Progress resumes by step id, so any saved index is moved to the named step.
// Once `ids` is known the place is saved at its real index, so Back can then review the step before it.
let ids = null;
function open({ stepId, found = () => null, all = () => [] }) {
  const step = ids ? ids.indexOf(stepId) : 1, view = step;
  const store = { [PROGRESS]: JSON.stringify({ rules: RULES, step, view, stepId, base: null, staged: {}, cardFirst: true }) };
  const localStorage = {
    getItem: key => (Object.hasOwn(store, key) ? store[key] : null),
    setItem: (key, value) => { store[key] = String(value); },
    removeItem: key => { delete store[key]; },
  };
  const element = { classList: { add() {} }, addEventListener() {}, hidden: false, textContent: '' };
  const context = {
    URLSearchParams, JSON, Number, Object, Math, Boolean, String, Array,
    localStorage,
    location: { search: '?tutorial=1', pathname: '/galactic-reach/', reload() {} },
    performance: { getEntriesByType: () => [{ type: 'reload' }] },
    document: { readyState: 'complete', title: 'Heirs Ad Astra', body: element, querySelector: found, querySelectorAll: all, addEventListener() {} },
    addEventListener() {},
  };
  context.globalThis = context;
  context.galacticReachGuide = { handCard: () => null, hex: () => null, turnButton: () => null };
  vm.runInNewContext(source, context);
  const tutorial = context.galacticReachTutorial;
  return { tutorial, step: tutorial.steps.find(s => s.id === stepId) };
}
ids = open({ stepId: 'first-construct' }).tutorial.steps.map(s => s.id);
const player = (extra = {}) => ({ resources: { matter: 1, energy: 1, biomass: 3, data: 1 }, hand: [], deck: [], discard: [], inPlay: [], ...extra });
const table = (extra = {}) => ({ tutorialRules: RULES, pendingCombat: null, phase: 'operations', activePlayer: 0, winner: null, round: 1, players: [player()], planets: {}, clusters: [], fleets: {}, ...extra });
const port = state => ({ state, colonyCost: 3, excavationCost: { energy: 1, data: 3 }, canAfford: () => true, victoryTarget: () => 40, structures: { harvester: { cost: { energy: 1 } } }, turnSerial: () => 1, stage: () => true });

// The opening introduces Prestige, the gameplay loop, and the round-end win condition.
{
  const { step } = open({ stepId: 'briefing' });
  const [welcome, scoring, winning] = step.text({ victoryTarget: 30 }).split('\n\n');
  assert.match(welcome, /^Your goal is to earn \*\*Prestige \(victory points\)\*\*.*Catan.*Dune: Imperium.*explore the solar system/);
  assert.match(scoring, /founding Colonies.*excavating relics \(we’ll explain what those are later\).*decisive battles.*cards that award Prestige/);
  assert.match(scoring, /Prestige tracker in the upper left\.$/);
  assert.match(winning, /30 Prestige.*At the end of a round, if anyone has reached 30, the highest score wins/);
  assert.match(step.text({ victoryTarget: 40 }), /reached 40, the highest score wins/);
  assert.doesNotMatch(open({ stepId: 'rival-colonies' }).step.text(), /\bleft\b|\bright\b/);
  const cards = open({ stepId: 'opening-cards' }).step;
  assert.match(cards.text(), /play a \*\*Construct\*\* card and pay its resource cost/);
  assert.match(cards.text(), /your tracker \(the box on the right\).*We’ll look at the details of the resource tracker later/);
  assert.match(open({ stepId: 'opening-build' }).step.text(), /^The building and unit legend tells you what you can build\./);
  const market = open({ stepId: 'opening-market' }).step;
  assert.match(market.text(), /Click \*\*Market\*\* now if you’d like a look. We’ll explain how it works later/);
  assert.equal(market.show, undefined, 'previewing Market does not request the market drawer');
  const sun = open({ stepId: 'turn-sun' }).step;
  assert.equal(sun.demonstrateSun, true);
  assert.match(sun.text(), /^The sun in the top-right bounces to get your attention.*Willem’s ADHD.*first click or tap/);
  assert.match(open({ stepId: 'overview-complete' }).step.text(), /next lessons show you how to play step by step, starting with resources/);
}

// The round briefing teaches the two controls. The first flight teaches the Move limit.
{
  const { step } = open({ stepId: 'action-turns' });
  assert.equal(step.showTurnControls, true);
  const [round, buy] = step.text().split('\n\n');
  assert.match(round, /Within each round, players take turns in \*\*Operations\*\*.*play cards on your turn.*\*\*End turn\*\*.*unused cards/);
  assert.match(buy, /\*\*End round & buy\*\* to shop for better cards.*Once everyone finishes Buy, the round ends/);
  assert.doesNotMatch(step.text(), /\b(?:Move|actions?|orders?)\b/);
  const flight = open({ stepId: 'settler-briefing' }).step;
  assert.match(flight.text(), /Moving takes the whole turn.*before playing any other cards or offering a trade.*ends when the move is complete/);
}

// Step 1 leads with the card it lights.
{
  const { step } = open({ stepId: 'first-construct' });
  assert.match(step.title, /Move/);
  assert.match(step.text(), /Hover over the marked Move card.*1 Energy/);
}
// The battle lesson explains the Destroyer qualification and the paid escape.
{
  const { step } = open({ stepId: 'enemy-fleet' });
  assert.match(step.text(), /2 Prestige.*contains a Destroyer/);
  assert.match(step.text(), /Defeating a lone Settler or Archaeologist earns no Prestige/);
  assert.match(step.text(), /Archaeologist can pay 1 Energy to escape/);
  const report = open({ stepId: 'report' }).step;
  assert.match(report.text({ lastCombat: { prestigeWinner: 0 } }), /destroyed the enemy Destroyer and gained 2 Prestige/);
  assert.doesNotMatch(report.text({ lastCombat: { prestigeWinner: null } }), /gained 2 Prestige/);
}
// Each market label must be highlighted individually since its parent is zero-height.
{
  const rows = [{ id: 'expensive' }, { id: 'moderate' }, { id: 'cheap' }];
  const { step } = open({ stepId: 'buy-overview-market',
    all: selector => selector === '.market-tier-labels > span' ? rows : [] });
  assert.deepEqual([...step.show().spotlight].slice(1), rows);
  assert.match(step.text(), /Utilities draw two cards, give you a 2:1 bank trade, or upgrade a building/);
  const clearingHouse = open({ stepId: 'buy-card' }).step;
  assert.match(clearingHouse.text(table({ phase: 'buy' })), /1 Energy and 1 Data/);
  assert.match(clearingHouse.text(table({ phase: 'buy' })), /until your Buy turn ends/);
}
// The excavation panel asks for a real draw when its card is still in play.
{
  const { tutorial } = open({ stepId: 'excavate' });
  const probe = { id: 'probe-1', key: 'probe' };
  const tip = tutorial.tip(port(table({ players: [player({ inPlay: [probe] })] })), null);
  assert.equal(tip.title, 'Excavate');
  assert.match(tip.text, /End round & buy.*draw a fresh hand/);
}
// Found a Colony follows its state: with the Sector Scan offering Found Colony, it says to choose it.
{
  const scan = { matches: selector => selector === ':popover-open' };
  const button = { disabled: false, textContent: 'Found ColonyColonize' };
  let open_ = false;
  const { tutorial, step } = open({
    stepId: 'colonize',
    found: selector => (selector === '#sector-popover' && open_ ? scan : null),
    all: selector => (selector === '#sector-popover button' ? [button] : []),
  });
  const state = table({ players: [player({ hand: [{ key: 'colonize' }] })] });
  tutorial.tip(port(state), null);
  assert.match(step.text(state, port(state)), /^Drag Colonize onto your Settler/);
  open_ = true;
  // A unit or building in the scan's list is information, not an order.
  button.dataset = { piece: 'colony' };
  assert.match(step.text(state, port(state)), /^Drag Colonize onto your Settler/);
  delete button.dataset;
  assert.match(step.text(state, port(state)), /3 Life.*3 Prestige.*uses up the Settler.*trashes Colonize/);
}
// An order aimed with its corner button: the note says what is left (choose the ringed hex), not the
// drag it began with.
{
  const ringed = { id: 'data-hex', matches: () => false, closest: () => null };
  const found = selector => (/data-coord="1,0"/.test(selector) || selector === '.hex.cf-drop-target, .hex.target' ? ringed : null);
  const { tutorial } = open({ stepId: 'harvester-aim', found });
  const planets = { '0,0': { owner: 0, hasColony: true, cluster: 0, type: 'matter' }, '1,0': { owner: null, cluster: 0, type: 'data' } };
  const construct = { id: 'construct-1', key: 'construct' };
  const state = table({ planets, actionMode: 'construct', players: [player({ hand: [construct] })] });
  const tip = tutorial.tip(port(state), null);
  assert.equal(tip.anchor, ringed);
  assert.equal(tip.text, 'Now choose the ringed hex. (Escape cancels.)');
  // Moving: the lit destination is not the step's own target, so any lit hex will do.
  const elsewhere = { id: 'other-hex', matches: () => false, closest: () => null };
  const moving = open({ stepId: 'move-explorer', found: selector => (selector === '.hex.cf-drop-target, .hex.target' ? elsewhere : null) });
  const move = { id: 'move-1', key: 'move' };
  const flight = moving.tutorial.tip(port(table({ actionMode: 'move', moveSource: '0,0', actionOptions: { units: { settler: 0, explorer: 1, fleet: 0 } }, players: [player({ hand: [move] })] })), null);
  assert.equal(flight.text, 'Now choose a lit hex to move to. (Escape cancels.)');
}
console.log('tutorial wording: ok');
