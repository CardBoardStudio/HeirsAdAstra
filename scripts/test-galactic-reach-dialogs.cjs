// Runs the unmodified Heirs Ad Astra app.js against a minimal fake DOM, so the real startup,
// save-migration, and round-end dialog paths execute exactly as they do in the browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CURRENT_ENGINE = '../prototypes/galactic-reach/';
// Cards removed from the 31.36 market (Trade Consortium, Salvage Crews) keep their dialogs in
// the exact 30.35 archive; archived(...) runs a test body against those archived assets.
const ARCHIVED_30 = '../crates/galactic-reach/rules/v30-';
let sourcePath, adapterSource, source, indexHtml, formatVersion, SAVE_KEY, TURN_HISTORY_KEY, HISTORY_KEY, CURRENT_RULES_REVISION;
function useEngine(prefix) {
  sourcePath = path.resolve(__dirname, `${prefix}app.js`);
  adapterSource = fs.readFileSync(path.resolve(__dirname, `${prefix}adapter.js`), 'utf8');
  source = fs.readFileSync(sourcePath, 'utf8');
  indexHtml = fs.readFileSync(path.resolve(__dirname, `${prefix}index.html`), 'utf8');
  formatVersion = Number(source.match(/const SAVE_FORMAT_VERSION = (\d+);/)[1]);
  SAVE_KEY = `galactic-reach-save-v${formatVersion}`;
  TURN_HISTORY_KEY = `galactic-reach-turn-history-v${formatVersion}`;
  HISTORY_KEY = `galactic-reach-history-v${formatVersion}`;
  CURRENT_RULES_REVISION = Number(source.match(/const RULES_REVISION = (\d+);/)[1]);
}
useEngine(CURRENT_ENGINE);
const iconsSource = fs.readFileSync(path.resolve(__dirname, '../prototypes/galactic-reach/icons.js'), 'utf8');
// The rules crate's prices and limits for the interface (crates/heirs-rules writes this file).
const rulesDataSource = fs.readFileSync(path.resolve(__dirname, '../prototypes/galactic-reach/rules-data.js'), 'utf8');
function archived(body) {
  return () => { useEngine(ARCHIVED_30); try { body(); } finally { useEngine(CURRENT_ENGINE); } };
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function createStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    snapshot: () => Object.fromEntries(values)
  };
}

function createTimers() {
  let queue = [];
  let serial = 0;
  let now = 0;
  return {
    setTimeout(fn, delay = 0) {
      serial += 1;
      queue.push({ id: serial, at: now + delay, fn });
      return serial;
    },
    clearTimeout(id) {
      queue = queue.filter(timer => timer.id !== id);
    },
    run(limit = 5000) {
      for (let count = 0; queue.length; count += 1) {
        assert.ok(count < limit, 'timers kept rescheduling; the game never waited for the human');
        queue.sort((a, b) => a.at - b.at || a.id - b.id);
        const timer = queue.shift();
        now = timer.at;
        timer.fn();
      }
    }
  };
}

function fire(target, type, { cancelable = false, key } = {}) {
  const event = {
    type, key, target, currentTarget: target, cancelable, defaultPrevented: false,
    preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  };
  (target.listeners[type] || []).forEach(listener => listener(event));
  return event;
}

function createDom(timers) {
  const byId = new Map();
  const queried = new Map();
  const created = [];

  class FakeElement {
    constructor(tag = 'div', id = '') {
      this.tagName = tag.toUpperCase();
      this.id = id;
      this.listeners = {};
      this.style = { setProperty() {} };
      this.dataset = {};
      this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
      this.innerHTML = '';
      this.textContent = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.options = [];
      this.open = false;
      this.elements = new Proxy({}, { get: (fields, name) => (fields[name] ??= new FakeElement('input')) });
    }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
    querySelector(selector) { return (this.childQueries ||= new Map()).get(selector) || (this.childQueries.set(selector,new FakeElement()),this.childQueries.get(selector)); }
    querySelectorAll() { return []; }
    appendChild(child) { return child; }
    append(...children) { children.forEach(child => this.appendChild(child)); }
    insertAdjacentHTML(_, html) { this.innerHTML += html; }
    setAttribute(key,value) { (this.attributes ||= {})[key]=String(value); }
    getAttribute(key) { return this.attributes?.[key] ?? null; }
    matches() { return false; }
    contains() { return false; }
    showPopover() {}
    hidePopover() {}
    remove() {}
    focus() {this.focused=true;}
    scrollIntoView() {this.scrolledIntoView=true;}
    click() { if(!this.disabled)fire(this, 'click'); }
    // Dialog semantics: showModal on an open dialog throws, and close fires asynchronously.
    showModal() {
      if (this.open) throw new Error(`${this.id} is already open`);
      this.open = true;
    }
    close() {
      if (!this.open) return;
      this.open = false;
      timers.setTimeout(() => fire(this, 'close'), 0);
    }
  }

  function element(id) {
    if (!byId.has(id)) byId.set(id, new FakeElement(id.endsWith('-dialog') ? 'dialog' : 'div', id));
    return byId.get(id);
  }

  // Buttons rendered through innerHTML (directive choices, market cards) are found by data attribute.
  function byDataAttribute(selector) {
    const attribute = selector.slice(1, -1);
    const key = attribute.slice('data-'.length).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    const pattern = new RegExp(`${attribute}="([^"]*)"`, 'g');
    const found = [...byId.values()].flatMap(parent => [...parent.innerHTML.matchAll(pattern)].map(match => {
      const button = new FakeElement('button');
      button.dataset[key] = match[1];
      const tag=parent.innerHTML.slice(parent.innerHTML.lastIndexOf('<',match.index),parent.innerHTML.indexOf('>',match.index)+1);
      for(const [,name,value] of tag.matchAll(/data-([a-z-]+)="([^"]*)"/g))button.dataset[name.replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=value;
      button.disabled=/\sdisabled(?:\s|>|=)|\saria-disabled="true"/.test(tag);
      return button;
    }));
    queried.set(selector, found);
    return found;
  }

  const controls=(pattern,dataName)=>[...indexHtml.matchAll(pattern)].map(match=>{
    const tag=match[0],id=tag.match(/\bid="([^"]+)"/)[1],node=element(id);
    if(!node.dataset[dataName]) {
      node.dataset[dataName]=match[1];node.hidden=/\shidden(?:\s|>)/.test(tag);
      for(const attr of ['role','aria-selected','aria-controls','aria-labelledby']) {const value=tag.match(new RegExp(attr+'="([^"]+)"'));if(value)node.setAttribute(attr,value[1]);}
      node.tabIndex=Number(tag.match(/tabindex="([^"]+)"/)?.[1] || 0);
    }
    return node;
  });
  const tabs=controls(/<button[^>]*data-tab="([^"]+)"[^>]*>/g,'tab');
  const panels=controls(/<div[^>]*data-panel="([^"]+)"[^>]*>/g,'panel');

  const document = {
    body: new FakeElement('body'),
    documentElement: { clientWidth: 1280 },
    addEventListener() {},
    createElement: tag => {const e=new FakeElement(tag);created.push(e);return e;},
    querySelector: selector => (selector.startsWith('#') ? element(selector.slice(1)) : selector.startsWith('.hex[data-coord=') ? created.find(e=>e.dataset.coord===selector.match(/"([^"]+)"/)[1]) : null),
    querySelectorAll: selector => (selector==='.console-tab'||selector==='.console-tab[data-tab]'?tabs:selector==='.tab-panel'?panels:selector==='.hex'?created.filter(e=>e.dataset.coord):/^\[data-[a-z-]+\]$/.test(selector) ? byDataAttribute(selector) : [])
  };
  return { document, element, tabs, panels, toasts:()=>created.filter(e=>e.className==='toast').map(e=>e.textContent), contextButton:label=>created.filter(e=>e.tagName==='BUTTON'&&(e.textContent===label||e.getAttribute?.('aria-label')===label||e.getAttribute?.('aria-label')?.startsWith(`${label}: `)||e.innerHTML===label||e.innerHTML.startsWith(`<span>${label}</span>`))).at(-1), hex:key=>created.find(e=>e.dataset.coord===key), lastQuery: selector => queried.get(selector) || [] };
}

// The console warnings of the most recent boot (loadGame logs why it rejected a save).
let bootWarnings = [];
function boot(storage, seed = 20261013, location = {hostname:'localhost',search:''}, engineOptions = {}, globals = {}) {
  const timers = createTimers();
  const dom = createDom(timers);
  const errors = [];
  const downloads = [];
  let randomCalls = 0;
  const math = Object.create(Math);
  const nextRandom = seededRandom(seed);
  math.random = () => {randomCalls++;return nextRandom();};
  const context = vm.createContext({
    Math: math, URLSearchParams, location, drawingBoardTableBoot:true,
    Blob:class {constructor(parts){this.text=parts.join('');}},
    URL:{createObjectURL:blob=>{downloads.push(JSON.parse(blob.text));return 'blob:test-report';},revokeObjectURL(){}},
    document: dom.document,
    window: { innerHeight: 900, addEventListener() {} },
    localStorage: storage,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    confirm: () => true,
    console: { log() {}, warn: (...args) => bootWarnings.push(args.join(' ')), error: (...args) => errors.push(args) },
    ...globals
  });
  bootWarnings = [];
  // The page loads icons.js (the symbol set) before app.js.
  vm.runInContext(iconsSource, context);
  // And the rules crate's data, unless a test gives its own (globals.heirsRules).
  if (!('heirsRules' in globals)) vm.runInContext(rulesDataSource, context);
  vm.runInContext(`${adapterSource}\n${source}`, context, { filename: sourcePath });
  const client=context.createGalacticReach(engineOptions);
  const game = {
    dom, downloads, randomCalls:()=>randomCalls, sync:view=>client.sync(view),
    dialog: name => dom.element(`${name}-dialog`),
    saved: () => JSON.parse(storage.getItem(SAVE_KEY)),
    // Every timer the game queues is drained, so AI turns run until the human must act.
    settle() {
      timers.run();
      assert.deepEqual(errors, [], 'the game logged an error');
      return game;
    },
    click(id) { dom.element(id).click(); return game.settle(); },
    // Escape fires a cancelable cancel event and closes the dialog only if nothing prevents it.
    pressEscape(name) {
      const dialog = game.dialog(name);
      if (!fire(dialog, 'cancel', { cancelable: true }).defaultPrevented) dialog.close();
      return game.settle();
    }
  };
  return game.settle();
}

function writeSave(storage, state) {
  storage.setItem(SAVE_KEY, JSON.stringify(state));
}

function combatStorage(attacker=0,stage='escape') {
  const c=vm.createContext({});vm.runInContext(adapterSource+source,c);
  let engine;const factory=c.createGalacticAdapter;c.createGalacticAdapter=e=>{engine=e;return factory(e);};
  const a=c.createGalacticReach({headless:true,random:seededRandom(1729)}),state=engine.state,defender=attacker===0?1:0;
  state.activePlayer=attacker;state.phase='operations';state.turnStage=attacker===0?'action':'ai';
  state.fleets={'10,-10':{[attacker]:{fleet:1,explorer:0,settler:0}},'9,-10':{[defender]:{fleet:1,explorer:0,settler:0}}};
  state.players.forEach((p,id)=>{p.hand=id===attacker?[{key:'move',id:'dialog-combat-move'}]:[];p.resources={matter:0,energy:0,biomass:0,data:0};});
  a.applyAction(attacker,a.legalActions(attacker).find(x=>x.type==='move'&&x.source==='10,-10'&&x.destination==='9,-10'));
  if(stage!=='escape') {
    engine.applyCombatAction(attacker,{type:'combat_stay'});engine.applyCombatAction(defender,{type:'combat_stay'});
    // Open hands, so the test can name any card; the draw has its own test.
    for(const side of ['attacker','defender'])state.pendingCombat.hands[side]={concentratedFire:2,defensiveScreen:2,...(state.pendingCombat[side+'Id']===0?{flankingManeuver:2}:{})};
    if(stage==='committed')engine.applyCombatAction(attacker,{type:'combat_tactic',tactic:'defensiveScreen'});
    if(stage==='later') {engine.applyCombatAction(attacker,{type:'combat_tactic',tactic:'defensiveScreen'});engine.applyCombatAction(defender,{type:'combat_tactic',tactic:'defensiveScreen'});}
  }
  const storage=createStorage();writeSave(storage,state);return storage;
}

function continueCombat(game) {
  // Current UI previews a tactic before committing it. Archived engines commit
  // directly, so the same continuation helper also exercises their old controls.
  const tactic=game.dom.lastQuery('[data-combat-tactic]').find(button=>!button.disabled);
  if(tactic)tactic.click();
  const action=game.dom.lastQuery('[data-combat-action]').find(button=>!button.disabled);
  assert(action,'Must offer the human a legal continuation');action.click();game.settle();
}

// A stock that leaves Buy no choice (no starter upgrade or two-resource exchange card is
// affordable), so a turn that passes into Buy finishes it at once. Tests of what follows a turn pin it.
const NO_BUY_CHOICE = { matter: 0, energy: 0, biomass: 1, data: 1 };
const tests = [];
function test(name, body) {
 if(name.startsWith('Seed Ark ')||name.startsWith('Shared-table Seed Ark')){
  const original=body;body=()=>{const saved=source,{oldText,newText}=require('./compare-seed-ark-choice.cjs');source=source.replace('colonyCost: 1, text:','colonyCost: 1, fallbackDraw: 2, text:').replace(oldText,newText);try{original();}finally{source=saved;}};name+=' (isolated experimental fixture)';
 }
 tests.push({ name, body });
}

// Private (server-saved) tables on the dev channel: table.js seeds the save into the engine's
// in-memory storage and picks the page whose engine dealt it (docs/release.md#dev-channel).
const tableSource = fs.readFileSync(path.resolve(__dirname, '../prototypes/galactic-reach/table.js'), 'utf8');
const RELEASED_RULES = () => `galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`;
const devChannel = n => ({channel:'dev',rules:`${RELEASED_RULES()}+dev.${n}`,commit:`c${n}`,label:`dev · ${formatVersion}.${CURRENT_RULES_REVISION}+dev.${n} · c${n}`});
// table.js's own functions, as the page defines them.
function tablePageCode() {
  const context = vm.createContext({location:{search:'',pathname:'/galactic-reach/'},URLSearchParams});
  vm.runInContext(tableSource, context);
  return context.galacticReachTable;
}
// The engine factory a page with this channel loads; `kept` strips storageKeys, as in a
// dev revision kept from before the engine exposed its keys.
function pageEngine(channel, {kept=false}={}) {
  const app = kept ? source.replace(/\ncreateGalacticReach\.storageKeys = [^\n]+/, '') : source;
  if (kept) assert.notEqual(app, source, 'the kept stand-in drops storageKeys');
  const context = vm.createContext({galacticReachChannel:channel,setTimeout,clearTimeout});
  vm.runInContext(`${adapterSource}\n${app}`, context);
  return {create:context.createGalacticReach,app};
}
// Deals a fresh private table on a page with this channel and returns what onSave sent the server.
function dealPrivateTable(channel) {
  const saves = [];
  boot(createStorage(), 20261118, undefined, {storage:createStorage(),onSave:value=>saves.push(JSON.parse(JSON.stringify(value)))}, {galacticReachChannel:channel});
  assert(saves.length, 'dealing a table saves it');
  return saves.at(-1);
}
// Reopens a server save exactly as table.js does on a page with this channel.
function reopenPrivateTable(save, channel, {kept=false}={}) {
  const table = tablePageCode(), engine = pageEngine(channel, {kept});
  const page = table.tablePage({rules_version:RELEASED_RULES(),save,dev_client:null}, channel);
  const storage = table.seededStorage(table.engineKeys(engine.create, channel, page.format), save);
  const saved = () => JSON.parse(storage.getItem(table.engineKeys(engine.create, channel, page.format).save));
  const savedSource = source;
  source = engine.app;
  try { boot(storage, 20261118, undefined, {storage,requireSave:true}, {galacticReachChannel:channel}); }
  finally { source = savedSource; }
  return {page, saved};
}

test('A private dev table reopens from the keys table.js seeds', () => {
  const channel = devChannel(6), save = dealPrivateTable(channel);
  assert.equal(save.state.devRules, channel.rules);
  const reopened = reopenPrivateTable(save, channel);
  assert.equal(reopened.page.path, null, 'a table dealt on this page stays on it');
  assert.deepEqual(bootWarnings, []);
  assert.equal(reopened.saved().round, save.state.round);
  assert.deepEqual(reopened.saved().homeOrder, save.state.homeOrder, 'the same game resumed');
  // The unsuffixed keys table.js seeded before are not where a dev engine looks.
  const storage = createStorage({[SAVE_KEY]:JSON.stringify(save.state)});
  assert.throws(() => boot(storage, 1, undefined, {storage,requireSave:true}, {galacticReachChannel:channel}), /could not be loaded. Your server save has been preserved/);
  assert.match(bootWarnings.join('\n'), /did not load the save at galactic-reach-save-v\d+-\d+\.\d+\+dev\.6: no save under this key/);
  assert.equal(storage.getItem(SAVE_KEY), JSON.stringify(save.state), 'a failed load writes nothing');
});

test('table.js derives the same keys as the engine it seeds', () => {
  const {engineKeys} = tablePageCode();
  for (const channel of [devChannel(3), {channel:'stable',rules:RELEASED_RULES()}, {channel:'archived',rules:'galactic-reach/37.42'}, undefined]) {
    const exposed = engineKeys(pageEngine(channel).create, channel, formatVersion);
    assert.equal(typeof pageEngine(channel).create.storageKeys, 'function');
    assert.deepEqual({...engineKeys(pageEngine(channel, {kept:true}).create, channel, formatVersion)}, {...exposed}, `fallback keys for ${channel?.channel}`);
  }
  assert.equal(engineKeys(pageEngine(devChannel(3)).create, devChannel(3), formatVersion).save, `galactic-reach-save-v${formatVersion}-${formatVersion}.${CURRENT_RULES_REVISION}+dev.3`);
});

test('A private table dealt on an earlier dev revision opens on its kept engine', () => {
  const dealtOn = devChannel(5), current = devChannel(6), save = dealPrivateTable(dealtOn);
  const {tablePage} = tablePageCode();
  const keptPath = `/galactic-reach/dev/${formatVersion}.${CURRENT_RULES_REVISION}+dev.5/`;
  const table = {rules_version:RELEASED_RULES(),save,dev_rules:dealtOn.rules,dev_client:keptPath};
  assert.equal(tablePage(table, current).path, keptPath, 'the current page sends it to the kept engine');
  assert.equal(tablePage(table, dealtOn).path, null, 'the kept page keeps it (no redirect loop)');
  // The current engine still refuses it, and says why.
  const storage = createStorage();
  const {seededStorage, engineKeys} = tablePageCode();
  const seeded = seededStorage(engineKeys(pageEngine(current).create, current, formatVersion), save);
  assert.throws(() => boot(storage, 1, undefined, {storage:seeded,requireSave:true}, {galacticReachChannel:current}), /could not be loaded/);
  assert.match(bootWarnings.join('\n'), /dealt with dev rules .*\+dev\.5, not .*\+dev\.6/);
  // The kept engine predates storageKeys; table.js's derived keys still reach it.
  const reopened = reopenPrivateTable(save, dealtOn, {kept:true});
  assert.equal(reopened.saved().devRules, dealtOn.rules, 'the save keeps its dealt rules');
  assert.equal(reopened.saved().round, save.state.round);
});

test('The regular dev page keeps a guest game across UI updates and starts fresh across rules revisions', () => {
  const {engineKeys} = tablePageCode();
  const dealt = devChannel(5), cosmetic = {...dealt, commit:'new-ui'}, breaking = devChannel(6);
  const originalKey = engineKeys(null, dealt, formatVersion).save;
  const save = dealPrivateTable(dealt).state;
  save.round = 7;
  const original = JSON.stringify(save);
  const storage = createStorage({[originalKey]: original});
  const location = {hostname:'localhost', search:'', pathname:'/galactic-reach/'};

  function reload(channel) {
    const context = vm.createContext({
      location, URLSearchParams, localStorage:storage, galacticReachChannel:channel,
      fetch: () => assert.fail('the regular URL does not request a retained engine')
    });
    vm.runInContext(tableSource, context);
    assert.equal(context.drawingBoardTableBoot, undefined, 'the current game boots normally');
    boot(storage, 20261118, location, {}, {galacticReachChannel:channel});
    return JSON.parse(storage.getItem(engineKeys(null, channel, formatVersion).save));
  }

  assert.equal(reload(cosmetic).round, 7, 'a new build on the same rules keeps its progress');
  const oldSave = storage.getItem(originalKey);
  const fresh = reload(breaking);
  assert.equal(fresh.devRules, breaking.rules);
  assert.equal(fresh.round, 1, 'a new rules revision starts a new game');
  assert.equal(storage.getItem(originalKey), oldSave, 'starting the new revision preserves the old save');
});

test('A dev table whose engine is no longer kept says its save is preserved', () => {
  const {tablePage} = tablePageCode(), save = dealPrivateTable(devChannel(2));
  assert.throws(() => tablePage({rules_version:RELEASED_RULES(),save,dev_rules:save.state.devRules,dev_client:null}, devChannel(6)),
    /dealt on dev rules \d+\.\d+\+dev\.2, which this host no longer keeps. Your server save is preserved./);
});

// A private table's account saves (table.js accountSaves): a clock that can stop at a time,
// so a test sees what has been uploaded a moment after a change.
function createClock() {
  let queue = [], serial = 0, now = 0;
  return {
    setTimeout(fn, delay = 0) { serial += 1; queue.push({id:serial, at:now + delay, fn}); return serial; },
    clearTimeout(id) { queue = queue.filter(timer => timer.id !== id); },
    // Runs every timer due within `ms` from now (all of them by default).
    run(ms = Infinity) {
      const until = now + ms;
      for (let count = 0; queue.length; count += 1) {
        assert.ok(count < 20000, 'timers kept rescheduling');
        queue.sort((a, b) => a.at - b.at || a.id - b.id);
        if (queue[0].at > until) break;
        const timer = queue.shift();
        now = timer.at;
        timer.fn();
      }
      if (Number.isFinite(until)) now = Math.max(now, until);
    }
  };
}
// A private table on the current engine, played as table.js plays it: the engine's in-memory
// storage, its onSave, and the account copy, all on one clock. Uploads settle at once.
function privateTable() {
  const table = tablePageCode(), clock = createClock(), sent = [], kept = [], changes = [];
  const storage = table.seededStorage({save:SAVE_KEY,turnHistory:TURN_HISTORY_KEY,history:HISTORY_KEY}, null);
  const saves = table.accountSaves({send:text => { sent.push(text); return {then:ok => ok()}; }, keep:() => kept.push(saves.pending), saved() {},
    failed:error => { throw error; }, timers:clock, defer:fn => clock.setTimeout(fn, 0)});
  const game = boot(createStorage(), 20261129, undefined, {storage, onSave:value => {
    const text = storage.takeSave();
    changes.push({text, expected:JSON.stringify(value)});
    saves.change(text ?? JSON.stringify(value), value.state);
  }}, {setTimeout:clock.setTimeout, clearTimeout:clock.clearTimeout});
  const state = () => JSON.parse(storage.getItem(SAVE_KEY));
  // The human seat's plainest move: pass Operations, finish Buy, answer what interrupts.
  const decline = () => {
    const now = state();
    if (now.pendingCombatReport) game.click('message-continue');
    else if (now.pendingCombat) continueCombat(game);
    else if (game.dialog('overflow').open) {
      for (const resource of ['matter','energy','biomass','data']) game.dom.element('overflow-'+resource).value = String(Math.max(0, now.players[0].resources[resource]-now.players[0].resourceLimits[resource]));
      fire(game.dom.element('overflow-form'), 'submit', {cancelable:true}); game.settle();
    } else game.click(now.phase === 'buy' ? 'finish-buy-button' : 'pass-button');
  };
  return {game, clock, saves, sent, kept, changes, state, decline};
}

test('A private table sends the save the engine just wrote, without serialising it again', () => {
  const {clock, changes, decline, state} = privateTable();
  clock.run();
  for (let turn = 0; state().round < 3; turn += 1) { assert(turn < 60, 'the game reaches round 3'); decline(); clock.run(); }
  assert(changes.length > 20);
  changes.forEach(({text, expected}, n) => assert.equal(text, expected, `save ${n + 1} is the engine's own text`));
  // An engine that writes only some keys before onSave (archived releases) is serialised as before.
  const {seededStorage} = tablePageCode(), keys = {save:'s',turnHistory:'t',history:'h'}, partial = seededStorage(keys, null);
  partial.setItem('s', '{}');
  assert.equal(partial.takeSave(), null);
  ['s','t','h'].forEach(key => partial.setItem(key, '1'));
  assert.equal(partial.takeSave(), '{"state":1,"turnHistory":1,"gameHistory":1}');
  assert.equal(partial.takeSave(), null, 'each save is handed over once');
});

test('A private table reopens without a false conflict when the account took its last save', () => {
  // The tab closed while its last upload was answered: the browser copy keeps the old revision,
  // and the account returns the same save with its keys sorted (serde_json).
  const {sameSave} = tablePageCode(), save = dealPrivateTable(undefined);
  const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;
  const fromServer = sorted(save);
  assert.notEqual(JSON.stringify(fromServer), JSON.stringify(save), 'the account copy differs in key order');
  assert(sameSave(save, fromServer));
  const moved = JSON.parse(JSON.stringify(save)); moved.state.players[0].resources.matter += 1;
  assert(!sameSave(moved, fromServer), 'a different game is still a conflict');
});

test('A private table uploads when a turn or phase ends or after a quiet moment, not after every change', () => {
  const {game, clock, saves, sent, kept, changes, state, decline} = privateTable();
  clock.run();
  assert.equal(state().activePlayer, 0, 'the rivals wait for the human');
  assert.equal(sent.at(-1), changes.at(-1).text, 'the position the human faces is on the account');
  // A change inside the human's turn is kept in this browser at once and uploaded after a pause.
  const before = sent.length;
  const convert = game.dom.lastQuery('[data-resource-card]').find(button => !button.disabled);
  assert(convert, 'a card the human can convert');
  convert.click(); game.settle();
  assert(state().players[0].hand.length > 0 && !state().players[0].passed, 'converting one card does not end the turn');
  clock.run(2999);
  assert.equal(sent.length, before, 'no upload while the human may still act');
  assert.equal(kept.at(-1), changes.at(-1).text, 'the browser copy is current');
  clock.run(2);
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1), changes.at(-1).text);
  // Ending the turn uploads at once.
  game.click('pass-button');
  clock.run(1);
  assert.equal(sent.length, before + 2, 'passing uploads straight away');
  assert.equal(state().players[0].passed, true);
  assert.equal(JSON.parse(sent.at(-1)).state.players[0].passed, true, 'the upload carries the finished turn');
  // A whole game's worth of rounds: far fewer uploads than changes, the latest always last.
  for (let turn = 0; state().round < 6 && state().winner === null; turn += 1) { assert(turn < 120, 'the game reaches round 6'); decline(); clock.run(); }
  assert(sent.length * 4 < changes.length, `${sent.length} uploads for ${changes.length} changes`);
  assert(kept.length < changes.length, 'the browser copy is written once per task, not per save');
  assert.equal(saves.pending, null, 'nothing is left unsent while the game waits');
  assert.equal(sent.at(-1), changes.at(-1).text);
});

test('A private table keeps one upload in flight and only the latest save behind it', () => {
  const clock = createClock(), sent = [], failures = [];
  let settle;
  const saves = tablePageCode().accountSaves({send:text => { sent.push(text); return {then:(ok, fail) => { settle = {ok, fail}; }}; },
    keep() {}, saved() {}, failed:error => failures.push(error), timers:clock, defer:fn => clock.setTimeout(fn, 0)});
  const turn = (activePlayer, phase = 'operations') => ({round:1, phase, activePlayer, winner:null});
  saves.change('a', turn(0)); saves.flush();
  assert.deepEqual(sent, ['a']);
  for (const text of ['b','c','d']) { saves.change(text, turn(1)); saves.flush(); }
  clock.run();
  assert.deepEqual(sent, ['a'], 'nothing else goes while an upload is running');
  settle.ok();
  assert.deepEqual(sent, ['a','d'], 'the latest save follows, the ones between are skipped');
  // An upload that fails (offline) keeps the save; the next flush (back online) sends it.
  settle.fail(new Error('offline'));
  assert.equal(failures.length, 1);
  assert.equal(saves.pending, 'd');
  saves.flush();
  assert.deepEqual(sent, ['a','d','d']);
  settle.ok();
  assert.equal(saves.pending, null);
  // A rival's moves alone wait for the quiet moment; the human's turn ending does not.
  saves.change('e', turn(1)); saves.change('f', turn(2)); clock.run(10);
  assert.deepEqual(sent.slice(3), []);
  saves.change('g', turn(0)); saves.change('h', turn(1)); clock.run(0);
  assert.deepEqual(sent.slice(3), ['h']);
  settle.ok();
  // Each faction starts Buy as it passes (rulebook #round): a rival's pass is not a phase end.
  saves.change('i', turn(1, 'buy')); saves.change('j', turn(2)); clock.run(0);
  assert.deepEqual(sent.slice(3), ['h']);
  saves.change('k', turn(0)); saves.change('l', turn(0, 'buy')); clock.run(0);
  assert.deepEqual(sent.slice(3), ['h','l'], 'the human passing into Buy uploads at once');
  settle.ok();
  saves.change('m', {round:2, phase:'operations', activePlayer:1, winner:null}); clock.run(0);
  assert.deepEqual(sent.slice(3), ['h','l','m'], 'a new round uploads at once');
});

test('Released and archived private tables keep their pages', () => {
  const {tablePage} = tablePageCode();
  assert.deepEqual({...tablePage({rules_version:RELEASED_RULES(),save:null}, devChannel(6))}, {path:'/galactic-reach/',format:formatVersion,label:`${formatVersion}.${CURRENT_RULES_REVISION}`});
  assert.equal(tablePage({rules_version:'galactic-reach/37.42',save:{state:{version:37}}}, {channel:'stable',rules:RELEASED_RULES()}).path, '/galactic-reach/rules/37.42/');
  assert.throws(() => tablePage({rules_version:'galactic-reach/1.1',save:null}, undefined), /not available on this host/);
});

// Plays the fresh game's first round: the human leads Operations and Buy in round 1.
function playFirstRound() {
  const storage = createStorage();
  // A fresh game opens with 1 Matter, 2 Life and 2 Data (#setup), so a starter upgrade
  // is on offer and Buy waits for the player.
  const game = boot(storage);
  let state = game.saved();
  assert.equal(state.round, 1);
  assert.equal(state.phase, 'operations');
  assert.equal(state.activePlayer, 0);
  game.click('pass-button');
  state = game.saved();
  assert.equal(state.phase, 'buy');
  assert.equal(state.activePlayer, 0);
  game.click('finish-buy-button');
  return { storage, game };
}

for(const attacker of [0,1]) for(const stage of ['escape','tactic','committed','later']) test(`combat choice reload stays mandatory: human ${attacker===0?'attacker':'defender'}, ${stage}`,()=>{
  const storage=combatStorage(attacker,stage),game=boot(storage);
  assert(game.saved().pendingCombat);assert(game.dialog('combat').open);
  const before=JSON.stringify(game.saved());
  game.pressEscape('combat');assert(game.dialog('combat').open);assert.equal(JSON.stringify(game.saved()),before);
  game.dialog('combat').close();game.settle();assert(game.dialog('combat').open);
  assert(game.dom.element('undo-turn-button').disabled);
  game.click('convert-all-button');game.click('pass-button');game.click('finish-buy-button');assert.equal(JSON.stringify(game.saved()),before,'Normal turn controls cannot act during combat');
  const reload=boot(storage);assert(reload.dialog('combat').open);
  assert.doesNotMatch(reload.dom.element('combat-forces').innerHTML,/choice|commitments/,'No unrevealed opponent tactic rendered');
  let choices=0;
  while(reload.saved().pendingCombat){assert(choices++<8);continueCombat(reload);}
  assert(!reload.dialog('combat').open);assert(!reload.saved().pendingMove);
  assert.equal(reload.saved().players[attacker].inPlay.filter(c=>c.id==='dialog-combat-move').length,1);
  assert.equal(reload.saved().log.filter(line=>/ moved .+ from /.test(line)).length,1,'Movement completes once despite reload and repeated close');
  assert(reload.saved().lastCombat.volleys.length>0);
  assert(reload.dialog('message').open,'Final report opens automatically');
  const final=reload.saved().lastCombat;
  assert(reload.dom.element('message-body').textContent.includes(final.summary.at(-1)));
  assert(reload.dom.element('message-body').textContent.includes(final.outcome));
  assert.doesNotMatch(final.outcome,/You has/);
  const beforeReport=JSON.stringify(reload.saved());
  const reportReload=boot(storage);assert(reportReload.dialog('message').open,'Unacknowledged report survives reload');assert.equal(JSON.stringify(reportReload.saved()),beforeReport,'AI waits while the final report is open');
  reportReload.click('message-continue');assert(!reportReload.saved().pendingCombatReport);
});

test('battle table previews and enemy inspection spend nothing; only Commit locks a tactic',()=>{
  const game=boot(combatStorage(0,'tactic')),before=JSON.stringify(game.saved()),rng=game.randomCalls();
  assert(game.dom.lastQuery('[data-combat-action]')[0].disabled,'Commit needs a selected tactic');
  assert(!game.dom.lastQuery('[data-combat-inspect]').length,'The enemy hand is face down');
  game.dom.lastQuery('[data-combat-possible]')[0].click();
  game.dom.lastQuery('[data-combat-inspect]').find(button=>button.dataset.combatInspect==='defensiveScreen').click();
  assert.match(game.dom.element('combat-help').textContent,/Defensive Screen: Per Destroyer: block 4, deal 1/);
  game.dom.lastQuery('[data-combat-tactic]').find(button=>button.dataset.combatTactic==='concentratedFire').click();
  assert.match(game.dom.element('combat-options').innerHTML,/Commit Concentrated Fire/);
  assert.equal(JSON.stringify(game.saved()),before,'Reading and selecting cards do not change the saved position');
  assert.equal(game.randomCalls(),rng,'Presentation never consumes randomness');
  const commit=game.dom.lastQuery('[data-combat-action]')[0];assert(!commit.disabled);
  commit.click();game.settle();
  const after=JSON.stringify(game.saved());assert.notEqual(after,before);
  commit.click();game.settle();assert.equal(JSON.stringify(game.saved()),after,'An old Commit button cannot submit twice');
  assert.equal((game.saved().pendingCombat||game.saved().lastCombat).volleys[0].attacker.tactic,'concentratedFire');
});

test('battle table shows public purchased tactics and usage without leaking the enemy commitment or regular hand',()=>{
  const storage=combatStorage(1,'committed'),state=JSON.parse(storage.getItem(SAVE_KEY));
  state.players[1].military=[{key:'railBattery',id:'rail-a'},{key:'railBattery',id:'rail-b'},{key:'phaseLance',id:'lance'}];
  state.players[1].hand=[{key:'warSongOfHollowStars',id:'private-reaction'}];
  Object.assign(state.pendingCombat.hands.attacker,{railBattery:1,phaseLance:1});
  Object.assign(state.pendingCombat.pile.attacker,{railBattery:2,phaseLance:1});state.pendingCombat.used.attacker=['railBattery'];
  writeSave(storage,state);const first=boot(storage),html=first.dom.element('combat-forces').innerHTML;
  assert(html.indexOf('combat-enemy')<html.indexOf('combat-own'),'Enemy is above you even when you defend');
  assert.match(html,/Rail Battery: Played/);assert.doesNotMatch(html,/Phase Lance|Up to/);
  assert.equal((html.match(/combat-card-back/g)||[]).length,Object.values(state.pendingCombat.hands.attacker).reduce((sum,n)=>sum+n,0),'one face-down card for each card in hand');
  assert.doesNotMatch(html,/War-Song|private-reaction/);
  const other=JSON.parse(JSON.stringify(state));other.pendingCombat.commitments.attacker='phaseLance';
  const otherStorage=createStorage();writeSave(otherStorage,other);
  const second=boot(otherStorage);first.dom.lastQuery('[data-combat-possible]')[0].click();const possible=first.dom.element('combat-forces').innerHTML;
  assert.match(possible,/Rail Battery: Up to 1 in hand/);assert.match(possible,/Phase Lance: Up to 1 in hand/);assert.doesNotMatch(possible,/War-Song|private-reaction/);
  assert.equal(second.dom.element('combat-forces').innerHTML,html,'Different hidden choices produce exactly the same battle table');
  assert.match(second.dom.element('combat-options').innerHTML,/Choose one of your cards/,'Human defender may choose after a committed opponent');
});

test('the battle window shows each copy as its own tile, and names what a relic took',()=>{
  const storage=combatStorage(0,'tactic'),state=JSON.parse(storage.getItem(SAVE_KEY)),b=state.pendingCombat;
  b.hands.attacker={defensiveScreen:2,victoryDoctrine:1};b.drawn.attacker={defensiveScreen:2,victoryDoctrine:1,novaBarrage:1};
  b.taken={attacker:{novaBarrage:-1},defender:{novaBarrage:1}};b.crown='attacker';writeSave(storage,state);
  const game=boot(storage),rival=state.players[1].name,html=()=>game.dom.element('combat-forces').innerHTML;
  assert(html().includes(`${rival} took your Nova Barrage with Eclipse Regalia`));
  assert(html().includes(`You took one of ${rival}’s Destroyers with Crown of the Usurper`));
  assert.equal((html().match(/data-combat-tactic="defensiveScreen"/g)||[]).length,2);assert.doesNotMatch(html(),/2 in hand/);
  game.dom.lastQuery('[data-combat-tactic]').filter(button=>button.dataset.combatTactic==='defensiveScreen')[1].click();
  assert.equal((html().match(/aria-pressed="true"/g)||[]).length,1,'only the chosen copy is selected');
  assert.match(html(),/data-combat-copy="1" aria-pressed="true"/);
});

test('The battle table shows every ship individually without changing combat',()=>{
  const storage=combatStorage(1,'committed'),state=JSON.parse(storage.getItem(SAVE_KEY)),piece=state.pendingCombat.attackerPieces[0];
  state.pendingCombat.attackerPieces=Array.from({length:5},(_,i)=>({...piece,damage:i===0?2:0}));state.fleets['9,-10'][1].fleet=5;writeSave(storage,state);
  const game=boot(storage),before=game.saved();
  game.dom.lastQuery('[data-combat-possible]')[0].click();game.dom.lastQuery('[data-combat-inspect]')[0].click();
  const html=game.dom.element('combat-forces').innerHTML;
  assert.equal((html.match(/<figure class="combat-unit/g)||[]).length,6,'Five enemy Destroyers and one own Destroyer are separate pieces');
  assert.doesNotMatch(html,/×5|5 × Destroyer/);assert.match(html,/Destroyer: 1\/3 hull/);assert.equal((html.match(/Destroyer: 3\/3 hull/g)||[]).length,5);assert.match(html,/Back to their hand/);
  assert.deepEqual(game.saved(),before,'The view never changes pieces, commitments or damage');
});

test('a shared battle at seat two selects locally and sends one explicit commit',()=>{
  const state=JSON.parse(combatStorage(0,'tactic').getItem(SAVE_KEY)),sent=[];
  state.activePlayer=2;state.pendingCombat.attackerId=2;
  const network={seat:2,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state},busy:()=>false,act:commands=>{sent.push(JSON.parse(JSON.stringify(commands)));return true;}};
  const game=boot(createStorage(),20261013,{hostname:'localhost',search:''},{network});
  assert.match(game.dom.element('combat-status').textContent,/Choose a card/);
  game.dom.lastQuery('[data-combat-tactic]').find(button=>button.dataset.combatTactic==='defensiveScreen').click();
  assert.deepEqual(sent,[],'A preview is not a network command');
  game.dom.lastQuery('[data-combat-action]')[0].click();
  assert.equal(sent.length,1);assert.equal(sent[0][0].type,'combat_tactic');assert.equal(sent[0][0].tactic,'defensiveScreen');
});
for(const attacker of [0,1])test(`shared Phoenix selects a map hex before sending recovery (human ${attacker===0?'attacker':'defender'})`,()=>{
 const state=JSON.parse(combatStorage(attacker,'tactic').getItem(SAVE_KEY)),b=state.pendingCombat,side=attacker===0?'attacker':'defender',other=attacker===0?'defender':'attacker';
 b.stage='aftermath';b.resolved=true;b.aftermathDone={[side]:false,[other]:true};b.outcome='The battle finished.';b.prestigeWinner=null;
 b[side+'Pieces'].forEach(piece=>piece.damage=piece.hull);delete state.fleets[b.coord][0];
 const yard=state.clusters.find(c=>state.planets[c.center].owner===0).coords[1];Object.assign(state.planets[yard],{owner:0,upgrade:'starbase'});
 state.players[0].hand=[{id:'phoenix',key:'phoenixCrucible'}];const sent=[];
 const network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state},busy:()=>false,act:commands=>{sent.push(JSON.parse(JSON.stringify(commands)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});
 assert(!game.dialog('combat').open);assert.match(game.dom.element('relic-map-controls').innerHTML,/Pick a glowing friendly Shipyard/);
 game.dom.hex(yard).click();assert.deepEqual(sent,[],'Map selection sends no command');
 assert.match(game.dom.element('relic-map-controls').innerHTML,/1 Destroyer/);game.dom.element('relic-map-confirm').onclick();
 assert.deepEqual(sent,[[{type:'combat_relic',card:'phoenix',ability:'phoenix',destination:yard,units:{settler:0,explorer:0,fleet:1}}]]);
 const context=vm.createContext({});vm.runInContext(adapterSource+source,context);let engine;
 const create=context.createGalacticAdapter;context.createGalacticAdapter=e=>{engine=e;return create(e);};
 const authority=context.createGalacticReach({headless:true});Object.assign(engine.state,JSON.parse(JSON.stringify(state)));
 authority.applyAction(0,sent[0][0]);assert.equal(engine.state.fleets[yard][0].fleet,1);assert(!engine.state.pendingCombat);assert(!engine.state.pendingMove);
 assert.equal(engine.state.log.filter(l=>/ moved .+ from /.test(l)).length,1,'The suspended Move finishes once');
});

test('paid Archaeologist escape stays a preview until its explicit confirmation',()=>{
  const storage=combatStorage(0,'escape'),state=JSON.parse(storage.getItem(SAVE_KEY));state.pendingCombat.stage='escape';state.pendingCombat.escapeDone={attacker:false,defender:true};
  state.players[0].resources.energy=2;state.fleets['9,-10'][0].explorer=2;
  state.pendingCombat.attackerPieces.push({type:'explorer',hull:1,power:1,damage:0},{type:'explorer',hull:1,power:1,damage:0});
  writeSave(storage,state);const game=boot(storage),before=JSON.stringify(game.saved());
  const picker=game.dom.element('combat-escape-option');picker.value='1';fire(picker,'change');
  assert.match(game.dom.element('combat-options').innerHTML,/Confirm escape/);
  assert.equal(JSON.stringify(game.saved()),before,'Choosing an escape spends neither Energy nor an Archaeologist');
  game.dom.lastQuery('[data-combat-action]')[0].click();game.settle();
  assert.equal(game.saved().players[0].resources.energy,1);
  assert.equal(game.saved().pendingCombat.attackerPieces.filter(piece=>piece.type==='explorer').length,1);
  assert.equal(game.saved().pendingCombat.stage,'tactic');
});

test('30.35 archive: salvage caps automatically before the saved final report',archived(()=>{
 const storage=combatStorage(0,'tactic'),state=JSON.parse(storage.getItem(SAVE_KEY));
 for(const seat of [0,1]){state.players[seat].resources.matter=4;state.players[seat].hand.push({key:'naniteOssuary',id:`salvage-${seat}`});}
 writeSave(storage,state);const game=boot(storage);let choices=0;
 while(game.saved().pendingCombat){assert(choices++<8);continueCombat(game);}
 assert(game.dialog('message').open);assert(!game.dialog('overflow').open);assert.equal(game.saved().players[0].resources.matter,4);assert(game.saved().log.some(l=>l.includes('automatically discarded')));
 const reload=boot(storage);assert(reload.dialog('message').open);assert.equal(reload.saved().players[0].resources.matter,4);reload.click('message-continue');assert(!reload.saved().pendingCombatReport);
}));

test('pass opens Buy before any rival acts, and a Buy reload can finish', () => {
  const storage = createStorage();
  const game = boot(storage);
  game.click('convert-all-button');
  const converted = game.saved();
  assert(converted.players[0].inPlay.length > 0);
  assert.equal(converted.activePlayer, 0);
  game.click('pass-button');
  const state = game.saved();
  assert.equal(state.phase, 'buy');
  assert.equal(state.activePlayer, 0);
  assert(state.players.slice(1).every(p => !p.passed && p.hand.length === 5));
  const reloaded = boot(storage);
  assert.equal(JSON.stringify(reloaded.saved()), JSON.stringify(state));
  reloaded.click('finish-buy-button');
  assert.equal(reloaded.saved().phase, 'operations');
  assert.equal(reloaded.saved().round, 2);
});

test('End round & buy converts only level I starters before Buy, and preserves old games', () => {
  for (const autoConvert of [true, false]) {
    const storage = createStorage(), state = boot(storage).saved();
    const player = state.players[0];
    if (!autoConvert) delete state.convertOnBuyPass;
    player.hand = [
      {id:'pass-convert',key:'move',starter:true},
      {id:'keep-upgraded',key:'construct',starter:true,upgraded:true},
      {id:'keep-buy-card',key:'procurementHub'},
    ];
    Object.assign(player.resources, {matter:3, energy:1, biomass:1, data:1});
    writeSave(storage,state);
    const game = boot(storage);
    game.click('pass-button');
    const saved = game.saved(), after = saved.players[0];
    assert.equal(saved.phase,'buy');
    assert.equal(after.resources.energy,autoConvert ? 2 : 1);
    assert.equal(after.hand.some(card => card.id === 'pass-convert'),!autoConvert);
    assert.equal(after.inPlay.some(card => card.id === 'pass-convert'),autoConvert);
    assert(after.hand.some(card => card.id === 'keep-upgraded'));
    assert(after.hand.some(card => card.id === 'keep-buy-card'));
    assert.equal(JSON.stringify(boot(storage).saved()),JSON.stringify(saved),'Buy reload does not convert again');
  }
});

test('a completed first round advances directly into round two', () => {
  const { game } = playFirstRound();
  assert.equal(game.saved().phase, 'operations');
  assert.equal(game.saved().round, 2);
  assert(!('awards' in game.saved()));
  assert(!game.dialog('directive').open);
  assert.equal(game.saved().players[0].hand.length + game.saved().players[0].inPlay.length > 0, true, 'round two opens with the hand drawn at cleanup');
});

test('The round tracker highlights only the phases players act in', () => {
  const storage = createStorage(), state = boot(storage).saved();
  const phases = { production: 'Production', operations: 'Operations', buy: 'Buy', cleanup: 'Cleanup & draw' };
  const playerPhases = ['Operations', 'Buy'];
  state.activePlayer = 0;
  state.turnStage = 'prep';
  for (const [phase, label] of Object.entries(phases)) {
    writeSave(storage, { ...state, phase });
    const game = boot(storage, undefined, undefined, { paused: () => true });
    const html = game.dom.element('phase-stepper-steps').innerHTML;
    const steps = [...html.matchAll(/<li([^>]*)>([^<]*)<\/li>/g)];
    assert.deepEqual(steps.map(([, , text]) => text), playerPhases);
    assert.deepEqual(steps.filter(([, attrs]) => attrs.includes('aria-current="step"')).map(([, , text]) => text),
      playerPhases.includes(label) ? [label] : []);
  }
});

function overflowStorage() {
  const storage = createStorage();
  const state = boot(storage).saved();
  state.players[0].resourceLimits.matter=5;state.players[0].resources = { matter: 8, energy: 2, biomass: 0, data: 3 };
  state.activePlayer = 1;
  state.turnStage = 'ai';
  writeSave(storage,state);
  return storage;
}

test('Hand types group the display while saving and reloading the original card order',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
 const hand=[{id:'draw-four',key:'commandNexus'},{id:'construct-II',key:'construct',starter:true,upgraded:true,level:2},
  {id:'draw-two-a',key:'livingArchives'},{id:'move-III',key:'move',starter:true,upgraded:true,level:3},
  {id:'move-I',key:'move',starter:true},{id:'construct-I',key:'construct',starter:true},
  {id:'draw-two-b',key:'logisticsBriefing'},{id:'exchange',key:'barterNetwork'}];
 state.players[0].hand=hand;writeSave(storage,state);
 const expected=['move-I','move-III','construct-I','construct-II','draw-two-a','draw-two-b','draw-four','exchange'];
 for(const game of [boot(storage),boot(storage)]) {
  const shown=[...game.dom.element('hand-row').innerHTML.matchAll(/<article[^>]*data-card-id="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(shown,expected);assert.deepEqual(game.saved().players[0].hand,hand);
  const draws=game.dom.element('hand-row').innerHTML.match(/<article[^>]*--card-accent:var\(--data\)[^>]*data-card-id="draw-two-[ab]"/g)||[];
  assert.equal(draws.length,2,'Draw 2 prices never determine their card accent');
 }
});

test('Only level I starters show conversion controls; bulk conversion preserves other cards',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
 state.players[0].hand=[{id:'level-I',key:'move',starter:true},
  {id:'level-II',key:'construct',starter:true,upgraded:true,level:2},
  {id:'level-III',key:'move',starter:true,upgraded:true,level:3},
  {id:'unit',key:'probe'},{id:'market',key:'signalRelay'},
  {id:'wonder',key:'dysonLattice'},{id:'relic',key:'firstDawnEchoes'}];
 state.players[0].resources={matter:0,energy:0,biomass:0,data:0};writeSave(storage,state);
 const game=boot(storage),before=game.saved();
 assert.deepEqual(game.dom.lastQuery('[data-resource-card]').map(b=>b.dataset.resourceCard),['level-I']);
 assert.equal(game.dom.element('convert-all-button').disabled,false);
 assert.equal(game.dom.element('convert-all-button').hidden,false,'Convert all is shown while the hand holds a level I starter');
 game.click('convert-all-button');const after=game.saved();
 assert.deepEqual(after.players[0].hand.map(c=>c.id),before.players[0].hand.filter(c=>c.id!=='level-I').map(c=>c.id));
 assert.equal(after.players[0].resources.energy,1);assert.equal(after.phase,'operations');assert.equal(after.activePlayer,0);
 assert.equal(game.dom.element('convert-all-button').disabled,true);
 // It keys off the hand alone: level I starters left in the deck or discard do not bring it back.
 assert(after.players[0].deck.concat(after.players[0].discard).some(c=>c.starter&&!c.upgraded),'Starters remain outside the hand');
 assert.equal(game.dom.element('convert-all-button').hidden,true,'Absent once the hand holds none');
 assert.equal(game.dom.lastQuery('[data-resource-card]').length,0);
 const reload=boot(storage);assert.equal(reload.dom.lastQuery('[data-resource-card]').length,0);
});
test('Construct III offers a separate draw-only control and keeps its used card in play',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
 state.players[0].hand=[{id:'iii',key:'construct',starter:true,upgraded:true,level:3},{id:'ii',key:'construct',starter:true,upgraded:true,level:2}];
 state.players[0].deck=[{id:'new-card',key:'signalRelay'}];state.players[0].discard=[];
 state.players[0].resources={matter:0,energy:0,biomass:0,data:0};writeSave(storage,state);
 const game=boot(storage),buttons=game.dom.lastQuery('[data-construct-draw]');assert.equal(buttons.length,1);assert.equal(buttons[0].dataset.constructDraw,'iii');
 assert(game.dom.element('hand-row').innerHTML.includes('Play Construct III to draw one card without constructing'));
 buttons[0].click();game.settle();const after=game.saved();
 assert(after.players[0].inPlay.some(c=>c.id==='iii'));assert(after.players[0].hand.some(c=>c.id==='new-card'));assert.equal(after.pendingConstruct,null);
 assert.deepEqual(after.players[0].resources,state.players[0].resources);
 assert.equal(boot(storage).dom.lastQuery('[data-construct-draw]').length,0);
});
test('Undo restores an unlimited turn before and after End turn, including after reload',()=>{
 for(const count of [1,2,4]){
  let clockNow=1000;
  const storage=createStorage(),state=boot(storage).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
  const hand=['first','second','third','fourth'].map(id=>({id,key:'construct',starter:true,upgraded:true,level:3}));state.players[0].hand=hand;state.players[0].deck=Array.from({length:4},(_,i)=>({id:`inert${i}`,key:'dysonLattice'}));state.players[0].discard=[];state.players[0].inPlay=[];state.turnClock={elapsedMs:[0,0,0,0],activeSeat:0,startedAt:clockNow};writeSave(storage,state);
  storage.setItem(TURN_HISTORY_KEY,JSON.stringify({pending:{state,cardSerial:1000,label:'Operations turn',historyCursor:0},undo:null}));
  let game=boot(storage,1729,undefined,{paused:()=>true,clockNow:()=>clockNow});const before=game.saved();
  for(let i=0;i<count;i++){clockNow+=1000;game.dom.lastQuery('[data-construct-draw]').find(b=>b.dataset.constructDraw===hand[i].id).click();game.settle();}
  const after=game.saved();assert.equal(after.activePlayer,0);assert.equal(after.operationsTurn.used,count);if(count===4){game.click('end-turn-button');game.settle();assert.equal(game.saved().activePlayer,1);}
  game=boot(storage,1729,undefined,{paused:()=>true,clockNow:()=>clockNow});game.click('undo-turn-button');const restored=game.saved();assert.deepEqual(restored.players[0],before.players[0]);assert.equal(restored.operationsTurn.used,0);assert.equal(restored.activePlayer,0);assert.equal(restored.turnClock.elapsedMs[0],count*1000,'Undo keeps the elapsed time of all actions');
 }
});
test('The last non-movement action automatically ends the turn while keeping a convertible Move',()=>{
 const storage=createStorage(),state=boot(storage).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep',operationsTurn:{playerId:0,used:0,limit:null,serial:1}});
 state.players[0].hand=[{id:'last-draw',key:'construct',starter:true,upgraded:true,level:3},{id:'keep-move',key:'move',starter:true}];state.players[0].deck=[{id:'inert',key:'dysonLattice'}];state.players[0].discard=[];state.players[0].inPlay=[];
 const at=state.clusters[0].center;state.fleets={[at]:{0:{explorer:1,fleet:0,settler:0}}};writeSave(storage,state);
 const game=boot(storage);game.dom.lastQuery('[data-construct-draw]')[0].click();const after=game.saved();game.settle();
 assert.equal(after.activePlayer,1);assert.equal(after.players[0].passed,false);assert(after.players[0].hand.some(c=>c.id==='keep-move'));assert(game.dom.toasts().some(t=>t.includes('Movement waits')));
});
test('Shared-table Construct III draw-only control sends the authoritative choice',()=>{
 const state=boot(createStorage()).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
 state.players[0].hand=[{id:'iii',key:'construct',starter:true,upgraded:true,level:3}];
 const sent=[],network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state},busy:()=>false,act:commands=>{sent.push(JSON.parse(JSON.stringify(commands)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});const button=game.dom.lastQuery('[data-construct-draw]')[0];assert(button);button.click();game.settle();
 assert.deepEqual(sent,[[{type:'construct_draw',card:'iii',key:'construct'}]]);
});
test('Seed Ark offers a separate draw-two choice and commits before the draw',()=>{
 const storage=createStorage(),state=boot(storage).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
 state.players[0].hand=[{id:'seed-choice',key:'seedArk'},{id:'pods',key:'colonyPods'}];state.players[0].deck=[];state.players[0].discard=[{id:'draw-one',key:'signalRelay'},{id:'draw-two',key:'move',starter:true}];state.players[0].resources={matter:0,energy:0,biomass:0,data:0};writeSave(storage,state);
 const game=boot(storage),buttons=game.dom.lastQuery('[data-order-draw]');assert.equal(buttons.length,1);assert.equal(buttons[0].dataset.orderDraw,'seed-choice');assert(game.dom.element('hand-row').innerHTML.includes('Play Seed Ark to draw two cards instead of colonizing'));
 buttons[0].click();game.settle();const after=game.saved();assert(after.players[0].inPlay.some(c=>c.id==='seed-choice'));assert(!after.players[0].hand.some(c=>c.id==='seed-choice'));assert(after.players[0].hand.some(c=>c.id==='draw-one'));assert(after.players[0].hand.some(c=>c.id==='draw-two'));assert.deepEqual(after.players[0].resources,state.players[0].resources);assert.equal(boot(storage).dom.lastQuery('[data-order-draw]').length,0);
});
test('Shared-table Seed Ark draw choice sends the authoritative command',()=>{
 const state=boot(createStorage()).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});state.players[0].hand=[{id:'shared-seed',key:'seedArk'}];
 const sent=[],network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state},busy:()=>false,act:commands=>{sent.push(JSON.parse(JSON.stringify(commands)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});const button=game.dom.lastQuery('[data-order-draw]')[0];assert(button);button.click();game.settle();assert.deepEqual(sent,[[{type:'order_draw',card:'shared-seed',key:'seedArk'}]]);
});
test('Wonders in hand have no order or conversion and remain until cleanup or later trash',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 state.players[0].resources={matter:4,energy:4,biomass:4,data:4};state.players[0].hand=[{key:'monumentOfAccord',id:'monument'},{key:'dysonLattice',id:'dyson'}];writeSave(storage,state);
 const game=boot(storage);assert.equal(game.dom.lastQuery('[data-resource-card]').length,0);
 assert.equal(game.dom.lastQuery('[data-order-card]').length,0);assert(game.dom.element('convert-all-button').disabled);
 game.click('convert-all-button');assert.equal(game.saved().players[0].hand.length,2);
 assert.equal(game.saved().phase,'buy','Unplayable wonders pass to Buy automatically');
});
test('Shared-table bulk conversion sends only eligible starters and no empty request',()=>{
 const state=boot(createStorage()).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
 state.players[0].hand=[{id:'valid',key:'construct',starter:true},{id:'III',key:'move',starter:true,upgraded:true,level:3},{id:'wonder',key:'dysonLattice'}];
 const sent=[],network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state},busy:()=>false,act:intents=>{sent.push(JSON.parse(JSON.stringify(intents)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});game.click('convert-all-button');
 assert.deepEqual(sent,[[{type:'resource',card:'valid'}]]);
 const next=JSON.parse(JSON.stringify(state));next.players[0].hand=next.players[0].hand.filter(c=>c.id!=='valid');
 game.sync({seq:2,state:next});assert(game.dom.element('convert-all-button').disabled);
 game.click('convert-all-button');assert.equal(sent.length,1);
});
test('a card whose resource is full stays in hand, and nothing is lost',()=>{
 const storage=createStorage(),state=boot(storage).saved();state.players[0].resources={matter:4,energy:0,biomass:0,data:0};state.players[0].hand=[{id:'auto-cap',key:'construct',starter:true}];writeSave(storage,state);
 const game=boot(storage);game.click('convert-all-button');assert.equal(game.saved().players[0].resources.matter,4);assert(!game.dialog('overflow').open);assert.equal(game.saved().players[0].inPlay.length,0);assert.deepEqual(game.saved().players[0].hand.map(c=>c.id),['auto-cap']);assert(game.dom.element('convert-all-button').hidden,'Convert all shows only while a card fits');
});

test('full resources keep both starters across reload without a pending choice',()=>{
 const storage=createStorage(),state=boot(storage).saved();state.players[0].resources={matter:4,energy:4,biomass:0,data:0};state.players[0].hand=[{id:'m',key:'construct',starter:true},{id:'e',key:'move',starter:true}];writeSave(storage,state);
 const game=boot(storage);game.click('convert-all-button');const saved=game.saved();assert.equal(saved.players[0].hand.length,2);assert.deepEqual(saved.players[0].resources,{matter:4,energy:4,biomass:0,data:0});const reload=boot(storage);assert.deepEqual(reload.saved(),saved);assert(!reload.dialog('overflow').open);
});

test('current markup has no overflow-choice dialog',()=>{assert(!indexHtml.includes('id="overflow-dialog"'));});

test('round three skips the council and proceeds to round four', () => {
  const { storage } = playFirstRound();
  const state = JSON.parse(storage.getItem(SAVE_KEY));
  Object.assign(state,{round:3,phase:'buy',firstPlayer:0,activePlayer:3,turnStage:'ai-buy'});
  state.players.forEach(player=>{player.passed=true;player.resources={matter:0,energy:0,biomass:0,data:0};});
  writeSave(storage,state);
  storage.removeItem(TURN_HISTORY_KEY);
  const game = boot(storage);
  assert.equal(game.saved().round,4);
  assert.equal(game.saved().phase,'operations');
  assert(!game.dialog('directive').open);
});

test('a current save loads without being rewritten', () => {
  const { storage } = playFirstRound();
  const before = storage.getItem(SAVE_KEY);
  const history = storage.getItem(TURN_HISTORY_KEY);
  const state = JSON.parse(before);
  Object.assign(state, { phase: 'operations', activePlayer: 0, turnStage: 'prep' });
  writeSave(storage, state);
  const expected = storage.getItem(SAVE_KEY);
  boot(storage);
  assert.equal(storage.getItem(SAVE_KEY), expected);
  assert.equal(storage.getItem(TURN_HISTORY_KEY), history);
});

test('a save from an older format version is replaced by a new game', () => {
  const { storage } = playFirstRound();
  const stale = JSON.parse(storage.getItem(SAVE_KEY));
  stale.version = formatVersion - 1;
  writeSave(storage, stale);
  const game = boot(storage);
  const state = game.saved();
  assert.equal(state.version, formatVersion);
  assert.equal(state.round, 1);
  assert.equal(state.rulesRevision, CURRENT_RULES_REVISION);
});

test('a save from an incompatible rules revision is replaced by a current game', () => {
  const { storage } = playFirstRound();
  const legacy = JSON.parse(storage.getItem(SAVE_KEY));
  legacy.rulesRevision = CURRENT_RULES_REVISION - 1;
  writeSave(storage, legacy);

  const game = boot(storage);
  const state = game.saved();
  assert.equal(state.rulesRevision, CURRENT_RULES_REVISION);
  assert.equal(state.version, formatVersion);
  assert.equal(state.visibilityRevision, 4);
  assert.equal(state.round, 1);
  assert.equal(state.phase, 'operations');
  const history = JSON.parse(storage.getItem(TURN_HISTORY_KEY));
  assert.equal(history.undo, null, 'the reset clears the previous undo snapshot');
  assert.ok(history.pending, 'the new Operations turn records its own pending snapshot');
});

function consortiumSave() {
  const storage=createStorage(),game=boot(storage),state=game.saved();
  Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'consortium',pendingConsortium:{playerId:0,cardId:'choice-card',trades:0}});
  state.players[0].hand=[{id:'choice-card',key:'tradeConsortium'}];
  state.players[0].resourceLimits.matter=6;state.players[0].resources={matter:6,energy:0,biomass:0,data:0};
  writeSave(storage,state);return storage;
}
test('30.35 archive: Trade Consortium waits, preserves an exchange across reload, and finishes once',archived(()=>{
  const storage=consortiumSave(),game=boot(storage);
  assert(game.dialog('consortium').open);assert.equal(game.saved().players[0].resources.matter,6);
  game.pressEscape('consortium');assert(game.dialog('consortium').open);
  game.dom.element('consortium-give').value='matter';game.dom.element('consortium-get').value='energy';
  fire(game.dom.element('consortium-form'),'submit');game.settle();
  assert.equal(game.saved().pendingConsortium.trades,1);
  assert.equal(game.saved().players[0].resources.energy,1);
  const reloaded=boot(storage);assert(reloaded.dialog('consortium').open);
  assert.equal(reloaded.saved().pendingConsortium.trades,1);assert.equal(reloaded.saved().players[0].resources.matter,4);
  assert(reloaded.dom.element('consortium-cancel').hidden);
  reloaded.click('consortium-finish');assert(!reloaded.dialog('consortium').open);
  assert.equal(reloaded.saved().players[0].inPlay.filter(c=>c.id==='choice-card').length,1);
}));
test('30.35 archive: Trade Consortium gain and cancellation buttons resolve explicitly',archived(()=>{
  const storage=consortiumSave(),game=boot(storage);game.click('consortium-cancel');
  assert(!game.saved().pendingConsortium);assert.equal(game.saved().players[0].hand.length,1);
  const gainGame=boot(consortiumSave());
  gainGame.dom.lastQuery('[data-consortium-gain]').find(b=>b.dataset.consortiumGain==='biomass').click();gainGame.settle();
  assert(!gainGame.saved().pendingConsortium);assert.equal(gainGame.saved().players[0].resources.biomass,1);
}));


// Rules #storage-allocation: the Upgrades tray sells Capacity Modules; buying one changes no limit.
test('Capacity Module pile buys a card into discard during Buy and survives reload', () => {
  const { storage } = playFirstRound();
  const state = JSON.parse(storage.getItem(SAVE_KEY));
  Object.assign(state, { phase: 'buy', activePlayer: 0, turnStage: 'human-buy' });
  state.players[0].resources = { matter: 1, energy: 1, biomass: 1, data: 1 };
  state.players[0].storageUpgrades = 0;
  writeSave(storage, state);
  const game = boot(storage), before = game.saved();
  const offer = game.dom.lastQuery('[data-capacity-offer]');
  assert.equal(offer.length, 1, 'The Upgrades tray shows one Capacity Module pile');
  assert(!offer[0].disabled, 'The first module costs 1 of each resource');
  offer[0].click(); game.settle();
  const after = game.saved();
  assert.equal(after.players[0].storagePurchases, 1);
  assert.equal(after.capacitySupply, before.capacitySupply - 1);
  assert.equal(after.players[0].discard.filter(c => c.key === 'capacityModule').length, 1, 'The module enters discard');
  assert.deepEqual(after.players[0].resourceLimits, before.players[0].resourceLimits, 'Buying a module raises no limit until it is played');
  assert.deepEqual(after.players[0].resources, { matter: 0, energy: 0, biomass: 0, data: 0 });
  assert.equal(after.phase, 'buy');
  assert.deepEqual(after.planets, before.planets);
  assert(!game.dialog('storage-allocation').open, 'Buying opens no allocation');
  assert(game.dom.lastQuery('[data-capacity-offer]')[0].disabled, 'The next module still costs 1 of each, but the first purchase spent the remaining resources');
  const reloaded = boot(storage);
  assert.equal(reloaded.saved().players[0].storagePurchases, 1);
  assert.equal(reloaded.saved().capacitySupply, before.capacitySupply - 1);
});

test('convert-all skips a full resource and converts the rest',()=>{
 const storage=createStorage(),state=boot(storage).saved();state.players[0].resources={matter:4,energy:0,biomass:0,data:1};state.players[0].hand=[{id:'full',key:'construct',starter:true},{id:'next',key:'move',starter:true}];writeSave(storage,state);
 const game=boot(storage);game.click('convert-all-button');assert(!game.dialog('overflow').open);assert.equal(game.saved().players[0].resources.matter,4);assert.equal(game.saved().players[0].resources.energy,1);assert.deepEqual(game.saved().players[0].hand.map(c=>c.id),['full']);
});

test('Buy automatically finishes after its last payment and Undo restores that Buy payment',()=>{
 const storage=createStorage(),state=boot(storage).saved();Object.assign(state,{phase:'buy',activePlayer:0,turnStage:'buy',market:[],capacitySupply:0});
 Object.assign(state.players[0],{hand:[],inPlay:[],discard:[{id:'last-trash',key:'move',starter:true}],resources:{matter:0,energy:3,biomass:0,data:0},buyStartDiscardIds:['last-trash'],buyStartHandIds:[],buyStartInPlayIds:[],passed:true});writeSave(storage,state);storage.setItem(TURN_HISTORY_KEY,JSON.stringify({pending:{state,cardSerial:1000,label:'Buy turn',historyCursor:0},undo:null}));
 const game=boot(storage);game.dom.element('trash-resource').value='energy';fire(game.dom.element('trash-resource'),'change');game.dom.lastQuery('[data-trash]').find(b=>b.dataset.trash==='last-trash').click();game.settle();
 assert(game.dom.toasts().some(t=>t.includes('Buy finished automatically')));game.click('undo-turn-button');const restored=game.saved();assert.equal(restored.phase,'buy');assert.equal(restored.activePlayer,0);assert.equal(restored.players[0].resources.energy,3);assert(restored.players[0].discard.some(c=>c.id==='last-trash'));
});
test('trashing uses three of the selected resource type in the live Buy UI', () => {
  const storage=createStorage(),state=boot(storage).saved();
  Object.assign(state,{phase:'buy',activePlayer:0,turnStage:'human-buy'});
  state.players[0].resources={matter:3,energy:3,biomass:0,data:0};
  state.players[0].hand=[{id:'hold-buy-choice',key:'procurementHub'}];
  state.players[0].discard=[{id:'selected-trash',key:'move',starter:true}];
  state.players[0].buyStartDiscardIds=['selected-trash'];
  writeSave(storage,state);
  const game=boot(storage);
  game.dom.element('trash-resource').value='energy';
  fire(game.dom.element('trash-resource'),'change');
  game.dom.lastQuery('[data-trash]').find(button=>button.dataset.trash==='selected-trash').click();
  game.settle();
  assert.equal(game.saved().players[0].resources.matter,3);
  assert.equal(game.saved().players[0].resources.energy,0);
  assert.equal(game.saved().players[0].discard.length,0);
});


function excavationStorage({selected=true,affordable=false}={}) {
  const storage=createStorage(),state=boot(storage).saved(),coord=Object.keys(state.planets).find(k=>state.planets[k].special==='relic');
  state.clusters[state.planets[coord].cluster].revealedBy=[0,1,2,3];state.clusters[state.planets[coord].cluster].scannedBy=[0];state.selected=selected?coord:null;
  state.players[0].hand=[{key:'excavate',id:'tab-dig'},{key:'construct',id:'tab-matter',starter:true},{key:'move',id:'tab-energy',starter:true},{key:'construct',id:'tab-extra',starter:true}];
  state.players[0].resources=affordable?{matter:1,energy:1,biomass:0,data:3}:{matter:0,energy:0,biomass:0,data:0};state.fleets[coord]={0:{explorer:1,fleet:1}};
  writeSave(storage,state);return {storage,coord};
}
function assertTab(game,name){
  for(const tab of game.dom.tabs){const active=tab.dataset.tab===name;assert.equal(tab.getAttribute('aria-selected'),String(active));assert.equal(tab.tabIndex,active?0:-1);}
  for(const panel of game.dom.panels)assert.equal(panel.hidden,panel.dataset.panel!==name);
}
test('Relics tab browses read-only and participates in keyboard tab navigation',()=>{
  const {storage}=excavationStorage(),game=boot(storage);assert.deepEqual(game.dom.tabs.map(t=>t.dataset.tab),['market','relics']);
  const before=JSON.stringify(game.saved());game.click('relics-tab');assertTab(game,'relics');assert.equal(JSON.stringify(game.saved()),before);
  const relics=game.dom.element('relics-tab');assert.equal(relics.getAttribute('role'),'tab');assert.equal(relics.getAttribute('aria-controls'),'relics-panel');assert.equal(game.dom.element('relics-panel').getAttribute('aria-labelledby'),'relics-tab');
  fire(relics,'keydown',{key:'ArrowRight',cancelable:true});assertTab(game,'market');fire(game.dom.element('market-tab'),'keydown',{key:'End',cancelable:true});assertTab(game,'relics');fire(relics,'keydown',{key:'Home',cancelable:true});assertTab(game,'market');
  game.dom.hex(game.saved().clusters[0].center).click();assertTab(game,'market');assert.equal(game.saved().actionMode,null,'Ordinary map inspection does not start excavation');
});
// Rules #shared-board and #military-deck: the score card shows where each faction's
// Prestige comes from; the military deck is a pile with its own inspect view.
test('The score card shows Prestige by source and the military deck is a pile of its own',()=>{
  const storage=createStorage(),state=boot(storage).saved();
  const coord=Object.keys(state.planets).find(k=>state.planets[k].owner===null&&!state.planets[k].hasColony);
  Object.assign(state.planets[coord],{owner:1,upgrade:'harvester'});state.fleets[coord]={1:{settler:1,explorer:2,fleet:3}};
  state.players[1].cardsPurchased=4;state.players[1].relicsExcavated=1;state.players[1].combatVictories=2;state.players[1].cardPrestige=1;
  state.players[0].military=[{key:'aegisOfSilentArchitects',id:'m1'},{key:'aegisOfSilentArchitects',id:'m2'},{key:'cinderDrive',id:'m3'}];
  writeSave(storage,state);
  // Prestige by source only, no counts.
  const game=boot(storage),shared=game.dom.element('prestige-track').innerHTML;
  assert(shared.includes('role="table"')&&shared.includes('aria-label="Prestige by source'),'The score card is a table of Prestige by source');
  for(const tooltip of ['Prestige from worlds · 3 per Colony, 5 per full ring and 1 per upgraded Colony','Prestige from relics · 2 per relic you excavate','Prestige from battles · 3 per decisive victory','Prestige from cards · amount shown on each card']){
    assert(shared.includes(`aria-label="${tooltip}"`),`${tooltip} column`);
    assert(shared.includes(`data-tooltip="${tooltip}"`),`${tooltip} tooltip`);
  }
  for(const label of ['Settlers','Archaeologists','Destroyers','Harvesters','Shipyards','Cards bought'])assert(!shared.includes(`aria-label="${label}"`),`No ${label} count on the score card`);
  const sharedRow=shared.split('role="row"').find(part=>part.includes(`<span class="sr-only">${state.players[1].name}</span>`));
  for(const [label,value] of [['Prestige from relics',2],['Prestige from battles',6]])
    assert(sharedRow.includes(`: ${value} ${label}"`),`${label} is ${value}`);
  // Rules #scoring: the points from worlds and from cards list what they are made of.
  assert(sharedRow.includes(': 3 Prestige from worlds. 1 World 3"'),'Prestige from worlds is 3, by source');
  assert(sharedRow.includes(': 1 Prestige from cards. Earlier card awards (not recorded) 1"')&&sharedRow.includes('class="card-points-box"'),'Prestige from cards is 1, by named card');
  assert.equal(String(game.dom.element('military-count').textContent),'9');
  assert(game.dom.element('military-row').innerHTML.includes('2×'),'Two copies group');
  assert(game.dom.element('military-row').innerHTML.includes('Concentrated Fire'));
  assert.equal(game.dom.element('military-dialog-count').textContent,9,'Six starting cards plus three bought');
  assert(!/id="(fleet-panel|fleet-tab|fleet-glance)"/.test(fs.readFileSync(path.join(__dirname,'../prototypes/galactic-reach/index.html'),'utf8')),'The Destroyer panel is gone');
});
function productionNumbers(game) {
 const html=game.dom.element('resource-grid').innerHTML;
 return Object.fromEntries(['matter','energy','biomass','data'].map(resource=>{
  const article=html.match(new RegExp('<article class="resource-box '+resource+'[^"]*"[\\s\\S]*?</article>'))?.[0];assert(article);
  const amount=Number(article.match(/aria-label="[^"]*: \d+ of \d+, \+(\d+) per round/)?.[1]);assert(Number.isInteger(amount),'Accessible name explains production');
  return [resource,amount];
 }));
}
// Rules #player-mat: one clock face per resource. Hex v (1-16) on the ring counts v,
// like a clock's hours: the top hex is 16, the most a limit may reach. Each hex's part: now (filled),
// gain (outlined, next round up to the limit), room (faint, up to the limit) or beyond (dimmed:
// production past the limit, which will not arrive). Past the limit nothing else is drawn. No red and
// no gold. A thin circle marks the path and the resource's name runs beside it.
function dialOf(html,resource){
 const article=html.match(new RegExp('<article class="resource-box '+resource+'[^"]*"[\\s\\S]*?</article>'))?.[0];assert(article,resource);
 const hexes=[...article.matchAll(/<polygon class="([^"]*)"(?: data-dial="([^"]*)")?/g)].map(m=>({classes:m[1].split(/\s+/),names:(m[2]||'').split(/\s+/).filter(Boolean)}));
 const part=v=>hexes[v-1]?.classes.find(c=>/^dial-(now|gain|room|beyond)$/.test(c)).slice(5);
 return {article,hexes,part,parts:hexes.map((_,i)=>part(i+1)),limit:hexes.flatMap((h,i)=>h.names.includes('limit')?[i+1]:[]),label:article.match(/aria-label="([^"]*)"/)[1]};
}
// The map legend shows the rules crate's prices and limits (rules-data.js, written from
// crates/heirs-rules/src/rules.rs; #220), and the engine plays with the same ones.
function rulesData(edit = data => data) {
  const context = vm.createContext({});
  vm.runInContext(rulesDataSource, context);
  return edit(JSON.parse(JSON.stringify(context.heirsRules)));
}
const legendRow = (html, kind) => html.match(new RegExp(`data-cost-kind="${kind}"[\\s\\S]*?</div>`))?.[0] || '';
test('Map legend: its prices and limits are the rules crate\'s', () => {
  const shown = boot(createStorage()), rules = rulesData();
  const priceLabel = cost => Object.entries({ matter: 'Matter', energy: 'Energy', biomass: 'Life', data: 'Data' }).filter(([r]) => cost[r]).map(([r, name]) => `${cost[r]} ${name}`).join(', ');
  assert.match(legendRow(shown.dom.element('map-legend-corner').innerHTML, 'fleet'), new RegExp(`aria-label="${priceLabel(rules.orders.CommissionFleet.cost)}"`));
  assert.match(shown.dom.element('symbol-legend').innerHTML, new RegExp(`At most ${rules.numbers.fleets_per_hex} per hex`));
  assert.match(shown.dom.element('symbol-legend').innerHTML, new RegExp(`<li>Produces ${rules.numbers.harvester_yield} of its hex’s resource each round</li>`));
  // A changed price or limit in the crate's data reaches the legend, with nothing else edited.
  const changed = rulesData(data => {
    data.orders.CommissionFleet.cost = { matter: 3, energy: 2 };
    data.numbers.fleets_per_hex = 4;
    return data;
  });
  const standard = boot(createStorage(), undefined, undefined, {}, { heirsRules: changed });
  assert.match(legendRow(standard.dom.element('map-legend-corner').innerHTML, 'fleet'), /aria-label="3 Matter, 2 Energy"/);
  assert.match(standard.dom.element('symbol-legend').innerHTML, /At most 4 per hex/);
});
test('Rules data: the engine plays with the rules crate\'s prices and limits', () => {
  const data = rulesData(), start = source.indexOf('\n  if (headless) {\n    state = newState();');
  assert(start > 0, 'the headless start of app.js');
  const context = vm.createContext({});
  vm.runInContext(`${adapterSource}\n${source.slice(0, start)}\nreturn { SHIP_STATS, STRUCTURES, colonyTerms, COLONY_LIFE_COST, WORLDSEED_LIFE_COST, MAX_FLEETS_PER_GROUP, HARVESTER_YIELD, MAX_RESOURCE_LIMIT, STARTER_PRICES, canPlaceShip, newState, set state(next) { state = next; } };\n}`, context);
  const engine = context.createGalacticReach({ headless: true, random: seededRandom(1) }), plain = value => JSON.parse(JSON.stringify(value));
  const prices = {
    Colonize: { biomass: engine.colonyTerms(null, false).biomass }, Capture: { biomass: engine.colonyTerms(null, true).biomass },
    BuildHarvester: engine.STRUCTURES.harvester.cost, BuildShipyard: engine.STRUCTURES.starbase.cost,
    CommissionSettler: engine.SHIP_STATS.settler.cost, CommissionExplorer: engine.SHIP_STATS.explorer.cost, CommissionFleet: engine.SHIP_STATS.fleet.cost,
    // Playing a Move, Probe or Excavate costs nothing: movement is paid in steps.
    Move: {}, Probe: {}, Excavate: {}, Worldseed: { biomass: engine.WORLDSEED_LIFE_COST },
    // Upgrade and Terraform cards cost nothing to play.
    UpgradeBuilding: {}, Terraform: {}
  };
  assert.deepEqual(Object.keys(prices).sort(), Object.keys(data.orders).sort(), 'every order the crate prices');
  // A change to one side alone fails here: change crates/heirs-rules/src/rules.rs with app.js,
  // then run `cargo run -p heirs-rules -- --interface`.
  for (const [order, cost] of Object.entries(prices)) assert.deepEqual(plain(cost), plain(data.orders[order].cost), `${order}: app.js and rules-data.js disagree`);
  assert.equal(engine.MAX_FLEETS_PER_GROUP, data.numbers.fleets_per_hex, 'fleets_per_hex');
  assert.equal(engine.HARVESTER_YIELD, data.numbers.harvester_yield, 'harvester_yield');
  assert.equal(engine.MAX_RESOURCE_LIMIT, data.numbers.max_limit, 'max_limit');
  assert.deepEqual(plain(engine.STARTER_PRICES), { move: { energy: data.numbers.move_price }, construct: { matter: data.numbers.construct_price } }, 'starter prices');
  // A faction may place a unit one below its limit, and none at it.
  const state = engine.newState();
  engine.state = state;
  for (const [type, limit] of [['settler', data.numbers.settler_limit], ['explorer', data.numbers.explorer_limit]]) {
    state.fleets = { '0,0': { 0: { [type]: limit - 1 } } };
    assert(engine.canPlaceShip(0, type), `${type}: one below the limit`);
    state.fleets['0,0'][0][type] = limit;
    assert(!engine.canPlaceShip(0, type), `${type}: at the limit`);
  }
  state.fleets = { '0,0': { 0: { fleet: 40 } } };
  assert(engine.canPlaceShip(0, 'fleet'), 'Destroyers have no faction limit');
});
test('Resource card: a clock face per resource reads stock, next round up to the limit, and the limit',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 // Matter at zero (+1 from the Colony), Energy part full, Life full, Data above its limit.
 state.players[0].resources={matter:0,energy:2,biomass:4,data:6};writeSave(storage,state);
 const game=boot(storage),html=game.dom.element('resource-grid').innerHTML;
 assert.deepEqual(productionNumbers(game),{matter:1,energy:0,biomass:0,data:0});
 assert(!/mat-pips|mat-head|resource-amount|resource-production/.test(html),'No track, legend or printed count');
 const runs=(dial,from,to,part)=>{for(let v=from;v<=to;v++)assert.equal(dial.part(v),part,`hex ${v} is ${part}`);};
 for(const resource of ['matter','energy','biomass','data']){
  const dial=dialOf(html,resource);
  assert.match(dial.article,new RegExp(`<span class="dial-name"[^>]*>${({matter:'Matter',energy:'Energy',biomass:'Life',data:'Data'})[resource]}</span>`),'The dial names its resource');
  assert.match(dial.article, /<circle class="dial-track" cx="([\d.]+)" cy="\1" r="[\d.]+"/, 'One centered circle guides the hexes');
  assert.doesNotMatch(dial.article, /<text\b/, 'The dial has no printed numerals');
  assert.deepEqual(dial.limit,[4],'Guidance finds the limit at hex 4');
  assert(!/dial-limit|dial-reached/.test(dial.article),'No gold mark on the limit: the room ends there');
  assert.doesNotMatch(dial.article, /dial-beyond|dial-overflow-cross/, 'No overflow is shown without excess production');
  assert.match(dial.article,/<button type="button" class="resource-face-trade" data-mat-trade="/,'The face is the bank trade\'s target');
 }
 const matter=dialOf(html,'matter');
 assert.equal(matter.parts.filter(p=>p==='now').length,0,'At zero no hex is filled');
 assert.equal(matter.part(1),'gain','Next round\'s +1 is outlined');runs(matter,2,4,'room');
 assert.match(matter.label,/^Matter: 0 of 4, \+1 per round$/);
 const energy=dialOf(html,'energy');runs(energy,1,2,'now');runs(energy,3,4,'room');
 const life=dialOf(html,'biomass');runs(life,1,4,'now');assert.equal(life.hexes.length,4,'A full resource has no hexes past its limit');assert.match(life.label,/4 of 4, \+0 per round, full$/);
 for(const dial of [matter,energy])assert.equal(dial.hexes.length,4,'Nothing is drawn past the limit');
 const data=dialOf(html,'data');runs(data,1,6,'now');assert.equal(data.hexes.length,6,'Stock above the limit fills past it, and no further');assert.deepEqual(data.limit,[4],'Stock above the limit fills past it, with no red');assert.match(data.label,/6 of 4, \+0 per round, above the limit$/);
});
test('Resource card: overflow production uses crossed-out hexes',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 const [home]=Object.entries(state.planets).find(([,p])=>p.owner===0&&p.hasColony);
 const site=Object.keys(state.planets).find(k=>state.planets[k].cluster===state.planets[home].cluster&&k!==home&&state.planets[k].type==='matter');
 Object.assign(state.planets[site],{owner:0,upgrade:'harvester',upgradeLevel:1});
 state.players[0].resources={matter:3,energy:3,biomass:0,data:0};writeSave(storage,state);
 const game=boot(storage),html=game.dom.element('resource-grid').innerHTML,rate=productionNumbers(game).matter;
 assert(rate>=2,'Matter makes at least 2 a round');
 const matter=dialOf(html,'matter');
 assert.deepEqual(matter.parts,['now','now','now','gain',...Array(3+rate-4).fill('beyond')],'Next round fills up to the limit and shows overflow beyond it');
 assert.equal([...matter.article.matchAll(/class="dial-overflow-cross"/g)].length, 3+rate-4, 'Every overflow hex has one X');
 assert.deepEqual(matter.limit,[4]);
 assert.match(matter.label,new RegExp(`Matter: 3 of 4, \\+${rate} per round, next round would pass the limit$`));
 const energy=dialOf(html,'energy');assert.deepEqual(energy.parts,['now','now','now','room'],'Without production the room is left faint, and nothing lies past the limit');
});
test('Production readout includes Harvesters, never ships, and reacts to control changes',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 for(const p of Object.values(state.planets))Object.assign(p,{owner:null,hasColony:false,upgrade:null,upgradeLevel:0,occupiedBy:null});
 const coords=resource=>Object.entries(state.planets).filter(([,p])=>p.type===resource).map(([k])=>k);
 const [matter,occupiedMatter]=coords('matter'),[energy]=coords('energy'),[biomass]=coords('biomass'),[data]=coords('data');
 const moon=state.clusters.find(c=>c.kind==='moon').center;
 Object.assign(state.planets[matter],{owner:0,upgrade:'harvester',upgradeLevel:2});
 Object.assign(state.planets[occupiedMatter],{owner:0,occupiedBy:1});
 Object.assign(state.planets[energy],{owner:0});Object.assign(state.planets[biomass],{owner:1});Object.assign(state.planets[data],{owner:0,occupiedBy:1});
 state.fleets={[energy]:{0:{fleet:3}},[biomass]:{0:{settler:3}},[data]:{1:{fleet:1}},[occupiedMatter]:{1:{fleet:1}},[moon]:{0:{fleet:1}}};
 // Ships earn nothing, on your own hexes, a rival's or nobody's.
 const explorerData=coords('data').find(k=>k!==data);state.fleets[explorerData]={0:{explorer:1}};
 state.players[0].resources={matter:10,energy:0,biomass:0,data:0};
 writeSave(storage,state);const game=boot(storage);
 // 32.37: the Harvester hex yields 2 Matter; the other owned Matter hex yields 1.
 assert.deepEqual(productionNumbers(game),{matter:3,energy:1,biomass:0,data:1});
 assert.deepEqual(game.saved().players[0].resources,state.players[0].resources,'Forecast never collects resources or caps the gross gain');
 const updated=game.saved();updated.planets[occupiedMatter].occupiedBy=null;delete updated.fleets[occupiedMatter];updated.planets[energy].owner=null;updated.fleets[biomass][0]={explorer:1};writeSave(storage,updated);
 assert.deepEqual(productionNumbers(boot(storage)),{matter:3,energy:0,biomass:0,data:1});
});

test('Probe resolves from empty space without selecting or reaching a world',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 state.phase='operations';state.activePlayer=0;state.turnStage='prep';state.selected=null;
 state.fleets={'2,2':{0:{explorer:1,settler:0,fleet:0}}};state.players[0].hand=[{id:'remote-probe',key:'probe'}];state.players[0].resources={...NO_BUY_CHOICE};
 writeSave(storage,state);const game=boot(storage),before=game.saved(),calls=game.randomCalls();
 game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='remote-probe').click();
 const after=game.saved();assert(![...after.players[0].hand,...after.players[0].deck,...after.players[0].discard].some(c=>c.id==='remote-probe'));assert.equal(after.activePlayer,1);
 assert.equal(after.fleets['2,2'][0].explorer,1);assert.deepEqual(after.players[0].resources,before.players[0].resources);assert.equal(game.randomCalls(),calls);
 assert.equal(after.clusters.filter(c=>c.scannedBy.includes(0)).length,before.clusters.filter(c=>c.scannedBy.includes(0)).length+1);
 assert.deepEqual(after.clusters.map(c=>c.revealedBy),before.clusters.map(c=>c.revealedBy));
 game.click('export-game-report');const report=game.downloads.at(-1);assert(report.save.gameHistory.events.some(e=>e.text.includes('closest undiscovered relic')));const p=report.save.state.players[0];assert(![...p.hand,...p.deck,...p.discard].some(c=>c.id==='remote-probe'));assert(p.inPlay.some(c=>c.id==='remote-probe'),'Probe keeps the combined card in play');assert(!p.discard.some(c=>c.key==='excavate'));
});
test('Multiple Archaeologists let the player choose the Probe origin',()=>{
 const storage=createStorage(),state=boot(storage).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep',selected:null});
 state.fleets={'2,2':{0:{explorer:1}},'-2,2':{0:{explorer:1}}};state.players[0].hand=[{id:'choose-probe',key:'probe'}];state.players[0].resources={...NO_BUY_CHOICE};writeSave(storage,state);
 const game=boot(storage);game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='choose-probe').click();assert.equal(game.saved().activePlayer,0);assert(game.saved().players[0].hand.some(c=>c.id==='choose-probe'));
 game.dom.hex('-2,2').click();assert(![...game.saved().players[0].hand,...game.saved().players[0].deck,...game.saved().players[0].discard].some(c=>c.id==='choose-probe'));assert.equal(game.saved().activePlayer,1);
});
test('Probe warns that all remaining sites are known, for one or multiple Archaeologists, without spending',()=>{
 for(const multiple of [false,true]) {
  const storage=createStorage(),state=boot(storage).saved();
  Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep',selected:null});
  state.clusters.forEach(c=>{c.scannedBy=[0];});
  state.fleets={'2,2':{0:{explorer:1}}};if(multiple)state.fleets['-2,2']={0:{explorer:1}};
  state.players[0].hand=[{id:'known-probe',key:'probe'}];state.players[0].resources={...NO_BUY_CHOICE};writeSave(storage,state);
  const game=boot(storage),before=game.saved(),calls=game.randomCalls();
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='known-probe'&&b.dataset.orderMode==='probe').click();
  assert.equal(game.dom.toasts().at(-1),'You have already discovered all remaining relics. Your card and action are kept.');
  game.click('export-game-report');const after=game.downloads.at(-1).save.state;
  assert.deepEqual(after.players,before.players);assert.deepEqual(after.fleets,before.fleets);
  assert.deepEqual(after.clusters,before.clusters);assert.equal(after.activePlayer,0);assert.equal(after.actionMode,null);
  assert.equal(game.randomCalls(),calls);
 }
});
test('Probe distinguishes all excavated sites from all discovered sites and announces the final discovery',()=>{
 for(const noneRemaining of [false,true]) {
  const storage=createStorage(),state=boot(storage).saved();
  Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep',selected:null});
  state.fleets={'2,2':{0:{explorer:1}}};state.players[0].hand=[{id:'last-probe',key:'probe'}];state.players[0].resources={...NO_BUY_CHOICE};
  const moon=state.clusters.find(c=>c.kind==='moon');
  state.clusters.forEach(c=>{c.scannedBy=c===moon?[]:[0];});
  if(noneRemaining)Object.values(state.planets).filter(p=>p.special==='relic').forEach(p=>{p.relicClaimed=true;});
  writeSave(storage,state);const game=boot(storage);
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='last-probe'&&b.dataset.orderMode==='probe').click();
  if(noneRemaining) {
   assert.equal(game.dom.toasts().at(-1),'No relics remain. Your card and action are kept.');
   assert(game.saved().players[0].hand.some(c=>c.id==='last-probe'));assert.equal(game.saved().activePlayer,0);
  } else {
   assert.match(game.dom.toasts().at(-1),/^Relic signal located at .*You have now discovered all remaining relics\.$/);
   assert(game.saved().clusters[moon.id].scannedBy.includes(0));
   assert(game.saved().players[0].inPlay.some(c=>c.id==='last-probe'));assert.equal(game.saved().activePlayer,1);
  }
 }
});
test('Market permits repeated affordable purchases and reloads with no purchase cap',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 Object.assign(state,{phase:'buy',activePlayer:0,turnStage:'buy'});
 Object.assign(state.players[0],{passed:true,hand:[],deck:[],discard:[],inPlay:[],buyStartDiscardIds:[],buyStartInPlayIds:[],buyLimit:1,resources:{matter:3,energy:6,biomass:0,data:0},resourceLimits:{matter:4,energy:10,biomass:4,data:10}});
 state.market=[{id:'purchase-1',key:'signalRelay'},{id:'purchase-2',key:'signalRelay'}];state.marketDecks={expensive:[],medium:[],cheap:[{id:'refill-3',key:'signalRelay'}]};
 writeSave(storage,state);let game=boot(storage);
 assert.match(game.dom.element('market-help').textContent,/as many cards as you can afford/);
 for(let n=1;n<=3;n++) {
  const button=game.dom.lastQuery('[data-buy-market]').find(b=>!b.disabled);assert(button,`Purchase ${n} remains enabled`);button.click();
  assert.equal(game.saved().players[0].bought,n);assert.equal(game.saved().phase,'buy');
  if(n===1)game=boot(storage);
 }
 assert.equal(game.saved().players[0].discard.length,3);assert.equal(game.saved().market.length,0);
 assert.equal(game.saved().players[0].resources.energy,0);assert.equal(game.saved().players[0].resources.data,0);
});
test('Shared-table Probe uses private server availability and warns after the final signal',()=>{
 const c=vm.createContext({});vm.runInContext(adapterSource+source,c);
 let engine;const factory=c.createGalacticAdapter;c.createGalacticAdapter=e=>{engine=e;return factory(e);};
 const adapter=c.createGalacticReach({headless:true,random:seededRandom(1729)}),state=engine.state;
 Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep',selected:null});
 state.fleets={'2,2':{0:{explorer:1}},'-2,2':{0:{explorer:1}}};
 state.players[0].hand=[{id:'network-probe',key:'probe'}];
 const moon=state.clusters.find(c=>c.kind==='moon');state.clusters.forEach(c=>{c.scannedBy=c===moon?[]:[0];});
 let seq=0;const view=()=>JSON.parse(JSON.stringify({seq:++seq,state:adapter.privateState(0),hints:adapter.hints(0)}));
 const sent=[],network={rules:adapter.rulesVersion,seat:0,busy:()=>false,initial:view(),act:intents=>{sent.push(intents);return true;}};
 assert.equal(network.initial.state.probeStatus,'available');assert.equal(network.initial.state.planets[moon.center],undefined,'Unknown moon is redacted');
 const game=boot(createStorage(),1729,undefined,{network});
 game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='network-probe'&&b.dataset.orderMode==='probe').click();
 game.dom.hex('2,2').click();assert.equal(sent.length,1);assert.equal(sent[0][0].type,'probe');
 const command=sent[0][0],legal=adapter.legalActions(0).find(a=>a.type===command.type&&a.card===command.card&&a.coord===command.coord);
 assert(legal);adapter.applyAction(0,legal);game.sync(view());
 assert.match(game.dom.hex(moon.center).className,/\bprobe-reveal\b/);
 assert.equal(game.dom.toasts().at(-1),'You have now discovered all remaining relics.');
 state.activePlayer=0;state.players[0].hand.push(state.players[0].inPlay.pop());game.sync(view());
 game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='network-probe'&&b.dataset.orderMode==='probe').click();
 assert.equal(sent.filter(batch=>batch[0].type==='probe').length,1,'All-known Probe sends no Probe command; automatic Pass is allowed');
 assert.equal(game.dom.toasts().at(-1),'You have already discovered all remaining relics. Your card and action are kept.');
 assert(state.players[0].hand.some(c=>c.id==='network-probe'));assert.equal(state.activePlayer,0);
 Object.values(state.planets).filter(p=>p.special==='relic').forEach(p=>{p.relicClaimed=true;});game.sync(view());
 game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='network-probe'&&b.dataset.orderMode==='probe').click();
 assert.equal(game.dom.toasts().at(-1),'No relics remain. Your card and action are kept.');assert.equal(sent.filter(batch=>batch[0].type==='probe').length,1);
});
test('Shared-table discounted builds need only their discounted price', () => {
  for (const [key, resources] of [['worldEngine', {matter:0, energy:0, biomass:0, data:0}], ['prefabYards', {matter:1, energy:1, biomass:0, data:0}]]) {
    const context = vm.createContext({});
    vm.runInContext(adapterSource + source, context);
    let engine;
    const createAdapter = context.createGalacticAdapter;
    context.createGalacticAdapter = port => { engine = port; return createAdapter(port); };
    const adapter = context.createGalacticReach({headless:true, random:seededRandom(1729)});
    const state = engine.state;
    const world = state.clusters.find(cluster => cluster.kind === 'world' && state.planets[cluster.center].owner === null);
    world.scannedBy = [0,1,2,3];
    Object.assign(state.planets[world.center], {owner:0, hasColony:true});
    Object.assign(state, {phase:'operations', activePlayer:0, turnStage:'prep', selected:null});
    state.players[0].hand = [{id:'discounted', key}, {id:'keep-turn', key:'construct'}];
    state.players[0].resources = {...resources};
    const site = world.coords.find(coord => coord !== world.center && state.planets[coord].owner === null);
    const sent = [];
    const network = {seat:0, rules:adapter.rulesVersion, busy:()=>false, act:intents=>{sent.push(JSON.parse(JSON.stringify(intents))); return true;},
      initial:JSON.parse(JSON.stringify({seq:1, state:adapter.privateState(0), hints:adapter.hints(0)}))};
    const game = boot(createStorage(), 1729, undefined, {network});
    game.dom.lastQuery('[data-order-card]').find(button => button.dataset.orderCard === 'discounted').click();
    game.dom.hex(site).click();
    const button = game.dom.contextButton('Construct Shipyard');
    assert(button && !button.disabled, `${key} offers the Shipyard`);
    button.click();
    const command = sent.flat().find(action => action.type === 'build');
    assert.deepEqual(command, {type:'build', card:'discounted', coord:site, kind:'starbase'}, `${key} sends the build it offers`);
    const legal = adapter.legalActions(0).filter(action => Object.entries(command).every(([field, value]) => action[field] === value));
    assert.equal(legal.length, 1);
    adapter.applyAction(0, legal[0]);
    assert.equal(state.planets[site].upgrade, 'starbase');
    assert.deepEqual({...state.players[0].resources}, {matter:0, energy:0, biomass:0, data:0});
  }
});
test('Shared excavation keeps a pressed reward through another seat’s update', () => {
  const context = vm.createContext({});
  vm.runInContext(adapterSource + source, context);
  let engine;
  const createAdapter = context.createGalacticAdapter;
  context.createGalacticAdapter = port => { engine = port; return createAdapter(port); };
  const adapter = context.createGalacticReach({headless:true, random:seededRandom(1729)});
  const state = engine.state, seat = 1;
  const coord = Object.keys(state.planets).find(key => state.planets[key].special === 'relic');
  const cluster = state.clusters[state.planets[coord].cluster];
  cluster.scannedBy = [seat];
  state.fleets[coord] = {[seat]:{settler:0, explorer:1, fleet:0}};
  Object.assign(state, {phase:'operations', activePlayer:seat, turnStage:'prep', selected:null});
  state.players[seat].hand = [{id:'shared-dig', key:'probe'}, {id:'keep-turn', key:'construct'}];
  state.players[seat].resources = {matter:0, energy:1, biomass:0, data:3};
  let seq = 0;
  const view = () => JSON.parse(JSON.stringify({seq:++seq, state:adapter.privateState(seat), hints:adapter.hints(seat)}));
  const sent = [];
  const network = {seat, rules:adapter.rulesVersion, busy:()=>false, initial:view(), act:intents=>{sent.push(JSON.parse(JSON.stringify(intents))); return true;}};
  const game = boot(createStorage(), 1729, undefined, {network});
  game.dom.lastQuery('[data-order-card]').find(b => b.dataset.orderCard === 'shared-dig' && b.dataset.orderMode === 'excavate').click();
  game.dom.hex(coord).click();
  const reward = game.dom.lastQuery('[data-excavate-relic]').find(button => !button.disabled);
  assert(reward, 'The non-host seat can choose a reward from its private view');
  state.players[2].resources.matter += 1;
  game.sync(view());
  assert.equal(game.dom.lastQuery('[data-excavate-relic]').find(button => button.dataset.excavateRelic === reward.dataset.excavateRelic), reward,
    'An unrelated update preserves the button between press and release');
  reward.click();
  const command = sent.find(([action]) => action.type === 'excavate')?.[0];
  assert.deepEqual(command, {type:'excavate', card:'shared-dig', coord, relic:reward.dataset.excavateRelic});
  const legal = adapter.legalActions(seat).find(action => action.type === command.type && action.card === command.card && action.coord === command.coord && action.relic === command.relic);
  assert(legal);
  adapter.applyAction(seat, legal);
  game.sync(view());
  assert(state.players[seat].discard.some(card => card.id === command.relic));
  assert.equal(state.planets[coord].relicClaimed, true);
  assert.equal(state.players[seat].resources.data, 3, 'Excavate costs no resources');
});
test('Probe UI locates a relic privately and unlocated excavation never redirects to rewards',()=>{
  const {storage,coord}=excavationStorage({affordable:true}),state=JSON.parse(storage.getItem(SAVE_KEY));
  const cluster=state.planets[coord].cluster;state.clusters[cluster].scannedBy=[];
  state.players[0].hand.push({id:'ui-probe',key:'probe'});writeSave(storage,state);
  const game=boot(storage),before=game.saved();
  assert(!game.dom.hex(coord).getAttribute('aria-label').includes('relic site'));
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='tab-dig').click();assertTab(game,'market');
  assert(game.dom.lastQuery('[data-excavate-relic]').every(b=>b.disabled));
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='tab-dig').click();
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='ui-probe').click();
  game.dom.hex(coord).click();game.settle();
  const after=game.saved();assert.deepEqual(after.clusters[cluster].scannedBy,[0]);
  assert.match(game.dom.hex(coord).className,/\bprobe-reveal\b/);
  assert(![...after.players[0].hand,...after.players[0].deck,...after.players[0].discard].some(c=>c.id==='ui-probe'));assert(after.players[0].hand.some(c=>c.id==='tab-dig'));
  assert.deepEqual(after.players[0].resources,before.players[0].resources);
  assert.equal(after.fleets[coord][0].explorer,1);assert(game.dom.hex(coord).getAttribute('aria-label').includes('relic site'));
  const reload=boot(storage);assert(reload.dom.hex(coord).getAttribute('aria-label').includes('relic site'));assert(![...reload.saved().players[0].hand,...reload.saved().players[0].deck,...reload.saved().players[0].discard].some(c=>c.id==='ui-probe'),'Trashed Probe stays removed across reload');
});

test('Hand Excavate opens Relics ready to choose with no resources, permits conversions, and cancels without spending',()=>{
  const {storage}=excavationStorage(),game=boot(storage),before=game.saved();
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='tab-dig').click();assertTab(game,'relics');assert.equal(game.saved().actionMode,'excavate');
  assert(game.dom.lastQuery('[data-excavate-relic]').every(b=>!b.disabled));assert.match(game.dom.element('relic-row-help').textContent,/Choose|choose/);
  const resumed=boot(storage);assertTab(resumed,'relics');resumed.click('market-tab');
  for(const id of ['tab-matter','tab-energy','tab-extra']){resumed.dom.lastQuery('[data-resource-card]').find(b=>b.dataset.resourceCard===id).click();assertTab(resumed,'market');}
  assert.equal(resumed.saved().actionMode,'excavate');resumed.click('relics-tab');assert(resumed.dom.lastQuery('[data-excavate-relic]').every(b=>!b.disabled));
  const ready=resumed.saved();resumed.click('cancel-excavate');assertTab(resumed,'market');assert.equal(resumed.saved().actionMode,null);assert.deepEqual(resumed.saved().players,ready.players);assert.deepEqual(resumed.saved().fleets,before.fleets);assert.deepEqual(resumed.saved().relicRow,before.relicRow);
});
test('A relic takes one click: the only located site is chosen for you, and a second click does nothing',()=>{
  const {storage,coord}=excavationStorage({affordable:true}),game=boot(storage);
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='tab-dig').click();
  assertTab(game,'relics');assert.equal(game.saved().selected,coord,'the one Archaeologist on a located relic needs no click');
  const [,second]=game.dom.lastQuery('[data-excavate-relic]'),click=(node,detail)=>node.listeners.click.forEach(listener=>listener({detail,preventDefault(){},stopPropagation(){}}));
  assert(!game.saved().planets[coord].relicClaimed);
  click(second,1);game.settle();
  const after=game.saved();assert(after.planets[coord].relicClaimed);
  assert(after.players[0].discard.some(card=>card.id===second.dataset.excavateRelic));
});
test('Buy turn: Move I and Construct I sell for 1 Energy and 1 Matter, in any number',()=>{
  const storage=createStorage(),state=boot(storage).saved();
  Object.assign(state,{phase:'buy',activePlayer:0,market:[]});
  state.players[0].resources={matter:1,energy:2,biomass:0,data:0};writeSave(storage,state);
  const game=boot(storage),before=game.saved().players[0].discard.length;
  const offer=key=>game.dom.lastQuery('[data-starter-offer]').find(b=>b.dataset.starterOffer===key);
  offer('move').click();game.settle();offer('move').click();game.settle();
  assert.equal(game.saved().players[0].resources.energy,0);
  offer('construct').click();game.settle();
  const player=game.saved().players[0],bought=player.discard.slice(before);
  assert.deepEqual(bought.map(card=>card.key).sort(),['construct','move','move']);
  assert(bought.every(card=>card.starter&&!card.upgraded),'bought copies are level I starters');
  assert.equal(player.resources.matter,0);
});
test('Context Excavate and selecting a valid active site open Relics without redirecting other inspection',()=>{
  for(const path of ['context','site']){
    const {storage,coord}=excavationStorage({selected:path==='context',affordable:true}),game=boot(storage);
    if(path==='context'){game.dom.contextButton('Excavate relic · Excavate').click();}
    else{game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='tab-dig').click();assertTab(game,'relics');game.click('market-tab');game.dom.hex(game.saved().clusters[0].center).click();assertTab(game,'market');game.dom.hex(coord).click();}
    assertTab(game,'relics');assert(game.dom.lastQuery('[data-excavate-relic]').every(b=>!b.disabled));assert.equal(game.saved().activePlayer,0);assert.equal(game.saved().players[0].hand.length,4);
  }
});

test('excavation UI chooses a visible reward and survives reload without its spent order', () => {
  const storage=createStorage(), state=boot(storage).saved();
  const coord=Object.keys(state.planets).find(k=>state.planets[k].special==='relic');
  state.clusters[state.planets[coord].cluster].revealedBy=[0,1,2,3];state.clusters[state.planets[coord].cluster].scannedBy=[0];
  state.selected=coord;state.players[0].hand=[{key:'excavate',id:'ui-dig'}];
  state.players[0].resources={matter:0,energy:1,biomass:0,data:3};
  state.fleets[coord]={0:{explorer:1}};
  writeSave(storage,state);
  const game=boot(storage), chosen=state.relicRow[1], replacement=state.relicDeck.at(-1);
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='ui-dig').click();
  const choices=game.dom.lastQuery('[data-excavate-relic]');assert.equal(choices.length,3);
  choices.find(b=>b.dataset.excavateRelic===chosen.id).click();
  const after=game.saved(), p=after.players[0];
  assert.equal(after.planets[coord].special,null);assert(!after.fleets[coord]);
  assert.equal(p.relicsExcavated,1);assert.equal(p.discard.find(c=>c.id===chosen.id).key,chosen.key);assert(!p.hand.some(c=>c.id===chosen.id));
  assert(![...p.hand,...p.discard,...p.deck].some(c=>c.id==='ui-dig'));
  assert.equal(after.relicRow[1].id,replacement.id);
  assert.equal(boot(storage).saved().players[0].relicsExcavated,1);
});

test('units remain visible on hidden moons and ordinary space without revealing terrain', () => {
  const storage=createStorage(),state=boot(storage).saved(),moon=state.clusters.find(c=>c.kind==='moon'),coord=moon.center;
  const empty=['2,0','0,2','-2,0','0,-2'].find(key=>!state.planets[key]);assert(empty);
  state.fleets[coord]={2:{explorer:1,fleet:2}};state.fleets[empty]={3:{settler:1}};
  writeSave(storage,state);const game=boot(storage);
  // 34.39: solo rivals are dealt to seats at random, so read each seat's faction name.
  for(const [key,name] of [[coord,state.players[2].name],[empty,state.players[3].name]]) {
    const hex=game.dom.hex(key);assert(hex.querySelector('.hex-fleets').innerHTML.includes('hex-fleet-group'));
    assert(hex.getAttribute('aria-label').includes(name));hex.click();assert(game.dom.element('inspect-facts').innerHTML.includes(name));
  }
  assert.equal(game.dom.hex(coord).querySelector('.special').textContent,'');
  assert(!game.dom.hex(coord).className.includes('moon'),'Unit markers do not reveal a moon');
  assert(!game.dom.element('inspect-facts').innerHTML.includes('Relic'));
});

// Rules #piece-info: each unit and building on the map names its type, owner and count for its
// information, and the Sector Scan offers each one as a button.
test('units and buildings carry their information on the map and in the Sector Scan', () => {
  const storage=createStorage(),state=boot(storage).saved();
  const [home]=Object.entries(state.planets).find(([,planet])=>planet.owner===0&&planet.hasColony);
  state.fleets[home]={0:{fleet:2,explorer:1,settler:0}};writeSave(storage,state);
  const game=boot(storage),hex=game.dom.hex(home);
  assert.match(hex.querySelector('.hex-fleets').innerHTML,/data-piece="fleet" data-owner="0" data-count="2"/);
  assert.match(hex.querySelector('.hex-fleets').innerHTML,/data-piece="explorer" data-owner="0" data-count="1"/);
  assert.match(hex.querySelector('.hex-buildings').innerHTML,/data-piece="colony" data-owner="0"/);
  hex.click();
  const facts=game.dom.element('inspect-facts').innerHTML;
  for(const [piece,label] of [['fleet','2 Destroyers'],['explorer','Archaeologist'],['colony','Colony']])
    assert.match(facts,new RegExp(`<button type="button" class="[^"]*scan-piece" data-piece="${piece}" data-owner="0"[^>]*aria-label="${label}: price and details"`),`${piece} is a button in the scan`);
  assert.match(facts,/class="scan-symbol scan-fleet" role="group"/,'a fact holding buttons is a group');
  const picture=game.dom.element('inspect-hex').innerHTML;
  assert.match(picture,/data-pieces="3"/);assert.match(picture,/<b data-count="2">/,'the enlarged hex counts the ships');
  assert.match(picture,/class="scan-hex-owner"/,'an owned hex has its owner’s colour all the way around');
  const empty=['2,0','0,2','-2,0','0,-2'].find(key=>!state.planets[key]);game.dom.hex(empty).click();
  assert.doesNotMatch(game.dom.element('inspect-hex').innerHTML,/scan-hex-owner/,'open space has no owner');
});

test('development reveal exposes moons and relics then restores normal public-world visibility', () => {
  const storage=createStorage(),state=boot(storage).saved(),moon=state.clusters.find(c=>c.kind==='moon'),coord=moon.center;
  state.fleets[coord]={2:{fleet:1}};state.selected=coord;writeSave(storage,state);
  const game=boot(storage,20261013,{hostname:'localhost',search:'?dev=1'}),before=storage.getItem(SAVE_KEY);
  assert.equal(game.dom.element('development-tools').hidden,false);
  const toggle=game.dom.element('reveal-entire-map'),hex=game.dom.hex(coord);
  assert(!hex.className.includes('moon'));assert.equal(hex.querySelector('.special').textContent,'');
  toggle.checked=true;fire(toggle,'change');assert(hex.className.includes('moon'));assert.match(hex.querySelector('.special').innerHTML,/data-icon="excavate"/);
  toggle.checked=false;fire(toggle,'change');assert(!hex.className.includes('moon'));assert.equal(hex.querySelector('.special').innerHTML,'');
  assert(hex.querySelector('.hex-fleets').innerHTML);assert.equal(storage.getItem(SAVE_KEY),before);
  assert.equal(boot(storage,20261013,{hostname:'drawing-board-p0g3.onrender.com',search:'?dev=1'}).dom.element('development-tools').hidden,true);
});

test('public worlds show resources and buildings while unlocated relics stay hidden in every panel', () => {
  const storage=createStorage(),state=boot(storage).saved(),world=state.clusters[4];
  const coord=world.coords.find(key=>state.planets[key].special==='relic');
  Object.assign(state.planets[coord],{owner:2,upgrade:'harvester',upgradeLevel:1});state.selected=coord;writeSave(storage,state);
  const game=boot(storage),hex=game.dom.hex(coord);
  assert(hex.className.includes(state.planets[coord].type));assert(hex.querySelector('.hex-buildings').innerHTML);
  assert.equal(hex.querySelector('.special').textContent,'');assert(!game.dom.element('inspect-facts').innerHTML.includes('Relic site'));
  assert(!hex.getAttribute('aria-label').includes('relic'));
  for(const world of state.clusters.filter(c=>c.kind==='world')) for(const key of world.coords) assert(!game.dom.hex(key).className.includes('unknown-world'));
  state.clusters[4].scannedBy=[0];writeSave(storage,state);const located=boot(storage);
  assert.match(located.dom.hex(coord).querySelector('.special').innerHTML,/data-icon="excavate"/);assert(located.dom.element('inspect-facts').innerHTML.includes('Relic site'));
});

test('Deck opens grouped remaining cards without draw order or save changes', () => {
 const storage=createStorage(),state=boot(storage).saved();
 state.players[0].deck=[{key:'move',id:'c2001',starter:true,upgraded:true},{key:'construct',id:'c2002',starter:true},{key:'construct',id:'c2003',starter:true}];
 writeSave(storage,state);const game=boot(storage),before=storage.getItem(SAVE_KEY);
 game.click('deck-button');assert(game.dom.element('deck-dialog').open);
 const content=game.dom.element('deck-row').innerHTML;
 assert(content.includes('2×'));assert(content.includes('Construct'));assert(content.includes('Move II'));
 assert(content.indexOf('Construct')<content.indexOf('Move II'),'Names use alphabetical order');
 assert(!content.includes('c2001')&&!content.includes('c2002'),'Card IDs cannot reveal ordering');
 game.click('close-deck');assert(!game.dom.element('deck-dialog').open);
 assert.equal(storage.getItem(SAVE_KEY),before,'Opening/closing never rewrites the save');
 state.players[0].deck.reverse();writeSave(storage,state);const reversed=boot(storage);reversed.click('deck-button');
 assert.equal(reversed.dom.element('deck-row').innerHTML,content);
});

test('starter upgrade UI pays two of the selected resource and preserves Buy', () => {
 const storage=createStorage(),state=boot(storage).saved();
 state.phase='buy';state.activePlayer=0;state.turnStage='buy';
 state.players[0].hand=[{key:'move',id:'ui-upgrade',starter:true}];state.players[0].discard=[];
 state.players[0].resources={matter:3,energy:3,biomass:0,data:0};writeSave(storage,state);
 const game=boot(storage);
 // The upgrade is offered beside the market like a card; choosing it opens the starter chooser.
 const offer=game.dom.lastQuery('[data-upgrade-offer]').find(b=>b.dataset.upgradeOffer==='move');
 assert(offer&&!offer.disabled,'Move II is offered in the market during Buy');
 offer.click();assert(game.dialog('upgrade').open,'choosing the upgrade card asks which starter to upgrade');
 game.dom.element('upgrade-resource').value='energy';fire(game.dom.element('upgrade-resource'),'change');
 game.dom.lastQuery('[data-upgrade-card]').find(b=>b.dataset.upgradeCard==='ui-upgrade').click();
 assert(!game.dialog('upgrade').open,'the chooser closes after the upgrade');
 const after=game.saved();assert(after.players[0].hand[0].upgraded);assert.equal(after.players[0].resources.energy,1);
 assert.equal(after.players[0].resources.matter,3);assert.equal(after.phase,'buy');assert.equal(after.players[0].bought,0);
 assert(boot(storage).saved().players[0].hand[0].upgraded);
});

test('Buildings have no upgrade actions; Shipyard still offers commissions', () => {
 const storage=createStorage(),state=boot(storage).saved(),coord=state.clusters[0].coords[1];
 Object.assign(state,{selected:coord,actionMode:null,actionCardId:null,actionOptions:{}});
 Object.assign(state.planets[coord],{owner:0,upgrade:'starbase',upgradeLevel:1});
 state.players[0].hand=[{key:'construct',id:'yard-order',starter:true}];
 state.players[0].storageUpgrades=20;state.players[0].resources={matter:10,energy:10,biomass:10,data:10};
 writeSave(storage,state);
 const yard=boot(storage);
 yard.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='yard-order').click();
 assert.equal(yard.dom.contextButton('Upgrade Shipyard to II'),undefined);
 assert(yard.dom.contextButton('Construct Destroyer'));
 assert(yard.dom.contextButton('Construct Archaeologist + Probe / Excavate'));
 assert.equal(yard.dom.contextButton('Choose another order'),undefined);
 assert.equal(yard.dom.element('close-sector-scan').getAttribute('aria-label'),'Cancel order');
 yard.click('close-sector-scan');
 assert.equal(yard.saved().actionMode,null);
 assert.equal(yard.saved().players[0].hand[0].id,'yard-order');
 state.planets[coord].upgrade='harvester';writeSave(storage,state);
 const harvester=boot(storage);
 harvester.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='yard-order').click();
 assert.equal(harvester.dom.contextButton('Upgrade Harvester to II'),undefined);
});

test('a won battle without Prestige says so, and why', () => {
 const storage=combatStorage(0,'tactic'),state=JSON.parse(storage.getItem(SAVE_KEY));
 state.pendingCombat.defenderPieces=[{type:'settler',hull:1,power:0,damage:0}];state.pendingCombat.hands.defender={flankingManeuver:3};
 state.fleets['9,-10'][1]={settler:1,explorer:0,fleet:0};writeSave(storage,state);
 const game=boot(storage);let choices=0;
 while(game.saved().pendingCombat){assert(choices++<8);continueCombat(game);}
 assert.equal(game.saved().lastCombat.prestigeWinner,null);assert.equal(game.saved().players[0].combatVictories,0);
 assert.equal(game.dom.element('message-title').textContent,'You won the battle');
 assert.match(game.dom.element('message-details').innerHTML,/report-result">No Prestige: no enemy Destroyer took part\./);
});
test('decisive combat awards Prestige once and the saved report preserves it', () => {
 const storage=combatStorage(0,'tactic'),state=JSON.parse(storage.getItem(SAVE_KEY));
 state.pendingCombat.defenderPieces=[{type:'fleet',hull:3,power:1,damage:2}];state.pendingCombat.hands.defender={flankingManeuver:3};
 state.fleets['9,-10'][1]={settler:0,explorer:0,fleet:1};writeSave(storage,state);
 const game=boot(storage);let choices=0;
 while(game.saved().pendingCombat){assert(choices++<8);continueCombat(game);}
 assert.equal(game.saved().players[0].combatVictories,1);
 assert.equal(game.saved().lastCombat.prestigeWinner,0);
 assert.match(game.dom.element('message-body').textContent,/gained 3 Prestige/);
 assert(game.dialog('message').open);
 const reloaded=boot(storage);assert(reloaded.dialog('message').open);
 assert.equal(reloaded.saved().players[0].combatVictories,1);
 reloaded.click('message-continue');assert.equal(reloaded.saved().players[0].combatVictories,1);
 assert.equal(boot(storage).saved().players[0].combatVictories,1);
});


test('point buttons show all scoring components and ignore yards and purchases', () => {
 const storage=createStorage(),state=boot(storage).saved();
 const owned=state.clusters[0].coords;
 owned.slice(1,5).forEach(coord=>Object.assign(state.planets[coord],{owner:0,upgrade:'starbase'}));
 for(const cluster of state.clusters.slice(4,6))Object.assign(state.planets[cluster.center],{owner:0,hasColony:true});
 state.players[0].cardsPurchased=80;state.players[0].relicsExcavated=2;state.players[0].combatVictories=1;writeSave(storage,state);
 const game=boot(storage),before=storage.snapshot(),randomBefore=game.randomCalls();
 const button=game.dom.lastQuery('[data-score-player]').find(b=>b.dataset.scorePlayer==='0');
 assert(button);button.click();assert(game.dialog('prestige').open);
 assert.match(game.dom.element('prestige-title').textContent,/16 Prestige/,'A qualifying decisive win scores 3');
 const rows=game.dom.element('prestige-breakdown').innerHTML;
 assert.match(rows,/Worlds, Terraform and Upgrades<\/dt><dd>9<\/dd><\/div><div class="prestige-card-source"><dt>3 Worlds<\/dt><dd>9/);assert(!rows.includes('Expansion bonus'));
 assert.match(rows,/Excavated relics · 2 each<\/dt><dd>4/);assert.match(rows,/Decisive combat victories · 3 each<\/dt><dd>3/);
 assert(!/Shipyard|Purchased/.test(rows));game.click('close-prestige');
 assert.deepEqual(storage.snapshot(),before);assert.equal(game.randomCalls(),randomBefore);
});

test('faction names inspect the assigned rival profile and distinguish human seats without changing the save',()=>{
 const labels={maxbot:'MaxBot',warlord:'Warlord','warlord-easy':'Easy Warlord','terraformer-moderate':'Moderate Terraformer',expansionist:'Expansionist',terraformer:'Terraformer',archaeologist:'Archaeologist',economy:'Economy'};
 for(const [strategy,label] of Object.entries(labels)){
  const storage=createStorage(),state=boot(storage).saved();state.players[1].strategy=strategy;state.players[1].name='Renamed rival';writeSave(storage,state);
  const game=boot(storage),before=storage.snapshot(),rng=game.randomCalls();
  const name=game.dom.lastQuery('[data-faction-player]').find(b=>b.dataset.factionPlayer==='1');assert(name);name.click();assert(game.dialog('prestige').open);
  assert.equal(game.dom.element('faction-profile-name').textContent,label+' bot');assert(game.dom.element('faction-profile-description').textContent.length>40);game.click('close-prestige');
  assert.deepEqual(storage.snapshot(),before);assert.equal(game.randomCalls(),rng);
 }
 const storage=createStorage(),state=boot(storage).saved();state.players[1].controller='human';writeSave(storage,state);const game=boot(storage);game.dom.lastQuery('[data-faction-player]').find(b=>b.dataset.factionPlayer==='1').click();assert.equal(game.dom.element('faction-profile-name').textContent,'Human player');
});

test('export downloads a private read-only report without using RNG or changing the save', () => {
 const storage=createStorage(),snapshots=[];
 const game=boot(storage,20261013,undefined,{onSave:value=>snapshots.push(JSON.parse(JSON.stringify(value)))});
 const before=storage.snapshot(),randomBefore=game.randomCalls();game.click('export-game-report');
 const report=game.downloads[0];assert(report);assert.equal(report.reportFormat,'galactic-reach-game-report/1');
 assert.equal(report.rulesVersion,`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`);
 assert(report.coverage.complete);assert(report.save.gameHistory.initialState);
 assert.deepEqual(report.save.state,game.saved());assert.equal(report.factions.length,4);
 assert.equal(report.factions[1].botProfile.strategy,game.saved().players[1].strategy);assert.deepEqual(report.factions.slice(1).map(f=>f.botProfile.strategy).sort(),['expansionist','terraformer','warlord']);assert.equal(report.factions[0].points.total,3);
 assert(report.logText.includes('planet hexes produced'));assert(report.logText.includes('+1 Matter'));
 // Rules #setup: the private opening hand is dealt at setup, so the report's initial position holds it.
 assert.equal(report.save.gameHistory.initialState.players[0].hand.length,5);assert.equal(report.save.gameHistory.initialState.players[0].deck.length,1);
 assert(snapshots.at(-1).gameHistory.complete,'Account payload includes the full private history');
 assert.deepEqual(storage.snapshot(),before);assert.equal(game.randomCalls(),randomBefore);
 const reloaded=boot(storage);reloaded.click('export-game-report');
 assert.deepEqual(reloaded.downloads[0].save.gameHistory,report.save.gameHistory);
});

test('history is uncapped, persists resource transactions, and marks unavailable history partial', () => {
 const storage=createStorage(),state=boot(storage).saved();
 state.players[0].storageUpgrades=1000;state.players[0].resourceLimits={matter:1000,energy:1000,biomass:1000,data:1000};state.players[0].resources={matter:400,energy:0,biomass:0,data:0};writeSave(storage,state);
 const game=boot(storage),before=game.saved(),calls=game.randomCalls();
 assert(game.dom.element('bank-exchange-button').disabled);
 game.click('bank-give-matter');assert(game.dom.element('bank-exchange-button').disabled);
 game.click('bank-get-matter');assert(game.dom.element('bank-exchange-button').disabled,'Same-type exchange stays unavailable');
 game.click('bank-get-data');assert(!game.dom.element('bank-exchange-button').disabled);
 assert.equal(game.dom.element('bank-get-data').getAttribute('aria-pressed'),'true');
 assert.equal(game.dom.element('bank-get-matter').getAttribute('aria-pressed'),'false');
 assert.deepEqual(game.saved(),before,'Selecting bank buttons spends no resources or cards');assert.equal(game.randomCalls(),calls);
 for(let n=0;n<95;n++)fire(game.dom.element('bank-trade-form'),'submit',{cancelable:true});
 game.click('export-game-report');const report=game.downloads.at(-1);
 assert(!report.coverage.complete);assert(report.save.state.log.length>95,'The log keeps every entry');
 assert(report.coverage.events>95);assert.equal(report.save.gameHistory.events.filter(e=>e.text.includes('exchanged 4 Matter')).length,95);
 const transaction=report.save.gameHistory.events.find(e=>e.text.includes('exchanged 4 Matter'));
 assert.equal(transaction.actor,0);assert(transaction.changes.some(c=>c.path.join('.')==='players.0.resources.matter'&&c.after-c.before===-4));
 assert.match(report.logText,/earlier|unavailable/);assert.match(game.dom.element('history-status').textContent,/Partial/);
 const reload=boot(storage);reload.click('export-game-report');assert.deepEqual(reload.downloads[0].save.gameHistory,report.save.gameHistory);
 reload.click('new-game-button');reload.dialog('new-game').returnValue='start';reload.dialog('new-game').close();reload.settle();
 reload.click('export-game-report');const fresh=reload.downloads.at(-1);
 assert(fresh.coverage.complete);assert(fresh.coverage.events<20);assert(!fresh.logText.includes('exchanged 4 Matter'));
});

// 31.36 #victory: the Prestige target is chosen when a game is created; 30 by default.
test('New game asks for the Prestige target; Cancel keeps the current game', () => {
 const storage=createStorage(),game=boot(storage),before=game.saved();
 assert.equal(before.victoryTarget,30);assert.equal(game.dom.element('victory-target-text').textContent,'30 Prestige');
 game.click('new-game-button');assert(game.dialog('new-game').open);
 assert.match(game.dom.element('new-game-target').innerHTML,/value="30"/);assert.match(game.dom.element('new-game-target').innerHTML,/30 Prestige \(default\)/);
 game.dialog('new-game').returnValue='cancel';game.dialog('new-game').close();game.settle();assert.deepEqual(game.saved(),before,'Cancel changes nothing');
 game.click('new-game-button');game.dom.element('new-game-target').value='40';game.dialog('new-game').returnValue='start';game.dialog('new-game').close();game.settle();
 assert.equal(game.saved().victoryTarget,40);assert.equal(game.saved().round,1);assert.equal(game.dom.element('victory-target-text').textContent,'40 Prestige');
 assert.equal(boot(storage).saved().victoryTarget,40,'The chosen target is saved with the game');
});

// Rules #corner-portals: off by default, chosen for the new game and kept with it.
test('New game offers the corner portal, off by default', () => {
 const storage=createStorage(),game=boot(storage),box=()=>game.dom.element('new-game-portal'),links=()=>Object.keys(game.saved().portalLinks).length;
 assert.equal(links(),0);game.click('new-game-button');assert.equal(game.dom.element('new-game-portal-option').hidden,false);assert.equal(box().checked,false);
 box().checked=true;game.dialog('new-game').returnValue='cancel';game.dialog('new-game').close();game.settle();assert.equal(links(),0,'Cancel changes nothing');
 game.click('new-game-button');assert.equal(box().checked,false);box().checked=true;game.dialog('new-game').returnValue='start';game.dialog('new-game').close();game.settle();
 assert.equal(links(),18);assert.equal(Object.keys(boot(storage).saved().portalLinks).length,18,'The portal stays with the saved game');
 game.click('new-game-button');assert.equal(box().checked,true,'The window starts from the current game');
});

// Rules #dormant-engine: off by default, chosen for the new game and kept with it.
test('New game offers the Dormant Engine, off by default', () => {
 const storage=createStorage(),game=boot(storage),box=()=>game.dom.element('new-game-engine');
 assert.equal(game.saved().dormantEngine,undefined);assert.doesNotMatch(game.dom.element('prestige-track').innerHTML,/Dormant Engine/);
 game.click('new-game-button');assert.equal(game.dom.element('new-game-engine-option').hidden,false);assert.equal(box().checked,false);
 box().checked=true;game.dialog('new-game').returnValue='start';game.dialog('new-game').close();game.settle();
 assert.equal(game.saved().dormantEngine,true);assert.equal(boot(storage).saved().dormantEngine,true,'The option stays with the saved game');
 assert.match(game.dom.element('prestige-track').innerHTML,/Prestige from the Dormant Engine/,'The standings show it as a source');
 game.click('new-game-button');assert.equal(box().checked,true,'The window starts from the current game');
});

// Rules #solo-seating: preview and log follow physical home assignment, which survives reload.
test('New solo games randomize all four starting positions and name the actual neighbor', () => {
 const storage=createStorage(),game=boot(storage),profiles={'Ember Directorate':'warlord','Violet Assembly':'terraformer','Helios Compact':'expansionist'};
 const check=s=>{assert.deepEqual(s.players.slice(1).map(p=>p.name).sort(),Object.keys(profiles).sort());s.players.slice(1).forEach(p=>assert.equal(p.strategy,profiles[p.name]));assert.equal(s.firstPlayer,0);};
 const neighbor=s=>s.players[s.homeOrder.indexOf(s.homeOrder[0]^1)];
 check(game.saved());assert(game.saved().log.some(e=>String(e.text||e).includes(`Your neighbor this game is ${neighbor(game.saved()).name}`)));
 const homes=new Set(),rivals=new Set();
 for(let n=0;n<24;n++){
  const before=game.saved();game.click('new-game-button');game.dialog('new-game').returnValue='cancel';game.dialog('new-game').close();game.settle();assert.deepEqual(game.saved(),before,'Cancel keeps the current map');
  game.click('new-game-button');const shown=game.dom.element('new-game-neighbor').innerHTML;
  game.dialog('new-game').returnValue='start';game.dialog('new-game').close();game.settle();
  const s=game.saved(),near=neighbor(s);check(s);assert(shown.includes(`Your neighbor: ${near.name} (`),'The preview names the actual physical neighbor');
  assert.equal(near.color,{'Ember Directorate':'#ff9f6e','Violet Assembly':'#a58cff','Helios Compact':'#f2cf66'}[near.name]);
  homes.add(s.clusters[0].center);rivals.add(near.name);
 }
 assert.equal(homes.size,4,'Real browser startup reaches every home position');assert.equal(rivals.size,3,'Every rival can be the neighbor');
 const saved=game.saved(),reloaded=boot(storage);assert.deepEqual(reloaded.saved().homeOrder,saved.homeOrder);assert.deepEqual(reloaded.saved().clusters,saved.clusters,'Reload does not reroll positions');
 const named=boot(createStorage(),20261013,undefined,{names:['Pilot','Rival A','Rival B','Rival C']});assert.equal(new Set(named.saved().homeOrder).size,4,'Custom solo names still receive randomized homes');
 named.click('new-game-button');const customPreview=named.dom.element('new-game-neighbor').innerHTML;named.dialog('new-game').returnValue='start';named.dialog('new-game').close();named.settle();assert(customPreview.includes(`Your neighbor: ${neighbor(named.saved()).name} (`),'Custom names also match the actual neighbor');
});

test('Undo retains the audit and records which events it reverses, including across reload', () => {
 const storage=createStorage(),game=boot(storage);game.click('pass-button').click('finish-buy-button');
 const before=JSON.parse(storage.getItem(HISTORY_KEY));assert(before.events.some(e=>e.text.includes('passed')));
 game.click('undo-turn-button').click('export-game-report');const report=game.downloads.at(-1),events=report.save.gameHistory.events;
 const boundary=events.find(e=>e.kind==='undo');assert(boundary);assert.equal(boundary.actor,0);
 assert(boundary.undone.from<=boundary.undone.to);assert(events.length>before.events.length);
 assert(events.some(e=>e.seq===boundary.undone.from));assert.match(report.logText,/rolls back/);
 const reload=boot(storage);reload.click('export-game-report');assert(reload.downloads[0].save.gameHistory.events.some(e=>e.kind==='undo'));
});

test('combat history retains secret choices and volley arithmetic without changing the observer view', () => {
 const storage=combatStorage(0,'tactic'),game=boot(storage);
 continueCombat(game);game.click('export-game-report');
 const events=game.downloads.at(-1).save.gameHistory.events;
 assert(events.some(e=>e.kind==='combat-choice'&&e.actor===0&&e.action.tactic==='concentratedFire'));
 const volley=events.find(e=>e.kind==='combat-volley');assert(volley);assert.equal(volley.results.attacker.hits,3);
 assert(Number.isFinite(volley.results.defender.damage));
});

test('stale history never attaches to a different position and storage failure is visible', () => {
 const storage=createStorage(),state=boot(storage).saved();state.round++;writeSave(storage,state);
 const stale=boot(storage);stale.click('export-game-report');assert(!stale.downloads[0].coverage.complete);
 const failedStorage=createStorage();failedStorage.setItem=()=>{throw new Error('quota');};
 const failed=boot(failedStorage);assert.match(failed.dom.element('history-status').textContent,/Browser save unavailable/);
 failed.click('export-game-report');assert(failed.downloads[0].coverage.complete);
});


test('a complete browser game exports setup through victory and retains its history after reload', () => {
 const storage=createStorage(),game=boot(storage);
 for(let turn=0;game.saved().winner===null;turn++) {
   assert(turn<350,'Browser rivals should finish a game: '+JSON.stringify({round:game.saved().round,phase:game.saved().phase,active:game.saved().activePlayer,pendingConstruct:game.saved().pendingConstruct,pendingBuildOrder:game.saved().pendingBuildOrder,players:game.saved().players.map(p=>({id:p.id,prestige:p.prestige,resources:p.resources,hand:p.hand.map(c=>c.key)})),log:game.saved().log.slice(-10)}));
   const state=game.saved();
   if(state.pendingCombatReport)game.click('message-continue');
   else if(state.pendingCombat)continueCombat(game);
   else if(game.dialog('overflow').open){
     const player=state.players[0];
     for(const resource of ['matter','energy','biomass','data']) game.dom.element('overflow-'+resource).value=String(Math.max(0,player.resources[resource]-player.resourceLimits[resource]));
     fire(game.dom.element('overflow-form'),'submit',{cancelable:true});game.settle();
   } else game.click(state.phase==='buy'?'finish-buy-button':'pass-button');
 }
 game.click('export-game-report');const report=game.downloads.at(-1);
 assert(report.coverage.complete);assert(report.factions[report.winner].points.total>=10);
 assert(report.save.gameHistory.events.some(e=>e.text.includes('won with')));
 assert(report.save.gameHistory.events.some(e=>e.text.includes('converted')&&e.actor>0));
 assert(report.coverage.events>80);assert(report.save.state.log.length>80);assert.match(report.save.state.log.at(-1),/^R1 · /,'The log goes back to the start');
 assert(JSON.stringify(report.save).length<8*1024*1024,'A completed report fits the account save bound');
 const reload=boot(storage);reload.click('export-game-report');assert.deepEqual(reload.downloads[0].save.gameHistory,report.save.gameHistory);
});


test('Undo with missing history never claims an invented earlier event range', () => {
 const storage=createStorage(),game=boot(storage);game.click('pass-button').click('finish-buy-button');
 storage.removeItem(HISTORY_KEY);
 const reload=boot(storage);reload.click('undo-turn-button').click('export-game-report');
 const report=reload.downloads.at(-1),undo=report.save.gameHistory.events.find(e=>e.kind==='undo');
 assert(!report.coverage.complete);assert(undo);assert.equal(undo.undone.from,null);assert.equal(undo.undone.to,null);
 assert.match(report.logText,/earlier event range unavailable/);assert(!report.logText.includes('#null'));
});


test('account JSON field reordering preserves full history, Undo cursors, and subsequent recording', () => {
 const storage=createStorage(),snapshots=[];
 const game=boot(storage,20261013,undefined,{onSave:value=>snapshots.push(JSON.parse(JSON.stringify(value)))});
 game.click('pass-button').click('finish-buy-button');
 const saved=snapshots.at(-1);
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 const server=canonical(saved),account=createStorage({[SAVE_KEY]:JSON.stringify(server.state),[TURN_HISTORY_KEY]:JSON.stringify(server.turnHistory),[HISTORY_KEY]:JSON.stringify(server.gameHistory)});
 assert.notEqual(account.getItem(SAVE_KEY),JSON.stringify(saved.state),'Account fixture actually reorders state fields');
 const reload=boot(account,20261013,undefined,{requireSave:true});reload.click('export-game-report');
 const report=reload.downloads.at(-1);assert(report.coverage.complete);assert.equal(report.save.gameHistory.signatureVersion,2);
 assert.deepEqual(report.save.gameHistory.events,saved.gameHistory.events);
 reload.click('undo-turn-button').click('export-game-report');
 const after=reload.downloads.at(-1);assert(after.coverage.complete);assert(after.save.gameHistory.events.some(e=>e.kind==='undo'&&Number.isInteger(e.undone.from)));
 assert(boot(account,20261013,undefined,{requireSave:true}).dom.element('history-status').textContent.includes('Full history'));
});

test('legacy browser history markers load without loss and array order remains significant', () => {
 const storage=createStorage(),game=boot(storage),history=JSON.parse(storage.getItem(HISTORY_KEY));
 let hash=2166136261;const raw=JSON.stringify(game.saved());
 for(let n=0;n<raw.length;n++)hash=Math.imul(hash^raw.charCodeAt(n),16777619)>>>0;
 delete history.signatureVersion;history.stateSignature=`${raw.length}:${hash.toString(16)}`;storage.setItem(HISTORY_KEY,JSON.stringify(history));
 const reload=boot(storage);reload.click('export-game-report');assert(reload.downloads.at(-1).coverage.complete);
 assert.equal(reload.downloads.at(-1).save.gameHistory.signatureVersion,2,'Export copy uses the canonical marker');
 reload.click('pass-button');assert.equal(JSON.parse(storage.getItem(HISTORY_KEY)).signatureVersion,2,'Next save upgrades the marker');
 const state=reload.saved();assert(state.market.length > 1);state.market.reverse();writeSave(storage,state);
 const changed=boot(storage);changed.click('export-game-report');assert(!changed.downloads.at(-1).coverage.complete,'Canonicalization never hides changes to ordered arrays');
});

test('In play is inspectable, survives reload, and is included in game reports',()=>{
 const storage=createStorage(),game=boot(storage);game.click('convert-all-button');const state=game.saved();assert.equal(state.players[0].inPlay.length,5);assert.equal(state.players[0].discard.length,0);
 const before=storage.snapshot(),rng=game.randomCalls();game.click('in-play-button');assert(game.dialog('in-play').open);assert.equal(Number(game.dom.element('in-play-dialog-count').textContent),5);assert(game.dom.element('in-play-row').innerHTML.includes('game-card'));assert(!game.dom.element('in-play-row').innerHTML.includes('data-order-card'));game.click('close-in-play');assert.deepEqual(storage.snapshot(),before);assert.equal(game.randomCalls(),rng);
 const reload=boot(storage);assert.deepEqual(reload.saved(),state);reload.click('export-game-report');const report=reload.downloads[0];assert.equal(report.factions[0].cards.inPlay,5);assert.deepEqual(report.save.state.players[0].inPlay,state.players[0].inPlay);assert(report.save.gameHistory.events.some(e=>e.changes.some(c=>c.path.join('.')==='players.0.inPlay')));
});
test('Undo returns newly played cards to hand without leaving a second copy in play',()=>{
 const storage=createStorage(),game=boot(storage),initial=game.saved();game.click('convert-all-button');game.click('pass-button');assert.equal(game.saved().players[0].inPlay.length,5);game.click('undo-turn-button');assert.deepEqual(game.saved().players[0].hand,initial.players[0].hand);assert.equal(game.saved().players[0].inPlay.length,0);
});
test('30.35 archive: Trade Consortium commits into play on its first exchange across reload',archived(()=>{
 const storage=consortiumSave(),game=boot(storage);game.dom.element('consortium-give').value='matter';game.dom.element('consortium-get').value='energy';fire(game.dom.element('consortium-form'),'submit');game.settle();assert.equal(game.saved().players[0].hand.length,0);assert.equal(game.saved().players[0].inPlay.filter(c=>c.id==='choice-card').length,1);const reload=boot(storage);assert(reload.dialog('consortium').open);reload.click('consortium-finish');assert.equal(reload.saved().players[0].inPlay.filter(c=>c.id==='choice-card').length,1);
}));


function cardChooserSave(kind='oracle',key='signalRelay') {
 const storage=createStorage(),state=boot(storage).saved(),p=state.players[0];
 Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
 p.hand=[{id:'chooser',key:{oracle:'oracleOfTheUnmade',keepers:'keepersArchive',echoes:'firstDawnEchoes'}[kind]},{id:'keep-moving',key:'move',starter:true}];
 p.resources={matter:4,energy:4,biomass:4,data:4};p.resourceLimits={matter:4,energy:4,biomass:4,data:4};
 if(kind==='oracle'){state.marketDecks={expensive:[],medium:[],cheap:[{id:'oracle-copy',key}]};if(key==='phaseLance'){state.marketDecks.expensive=state.marketDecks.cheap;state.marketDecks.cheap=[];for(const r of ['matter','energy','biomass','data'])p.resources[r]=p.resourceLimits[r]=20;}}
 if(kind==='keepers'){state.market=[{id:'keeper-copy',key:'worldEngine'}];for(const r of ['matter','energy','biomass','data'])p.resources[r]=p.resourceLimits[r]=20;}
 if(kind==='echoes')p.inPlay=[{id:'return-one',key:'construct',starter:true,upgraded:true,level:3},{id:'return-two',key:'foldedWarehouse'},{id:'return-three',key:'move',starter:true}];
 writeSave(storage,state);return storage;
}
function cardChooser(storage){const game=boot(storage);game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='chooser').click();game.settle();assert(game.dialog('relic-card').open);return game;}
test('Oracle hides sold-out designs, retains unaffordable deck designs and purchases the selected real copy',()=>{
 const storage=cardChooserSave(),state=JSON.parse(storage.getItem(SAVE_KEY));
 // Leave the face-up row full, so restoring the fixture does not consume its hidden offer.
 state.marketDecks.expensive=[{id:'unaffordable-copy',key:'worldEngine'}];state.marketDecks.cheap.push({id:'spare-one',key:'barterNetwork'},{id:'spare-two',key:'clearingHouse'},{id:'spare-three',key:'exchangeProtocol'});writeSave(storage,state);
 const game=cardChooser(storage),before=game.saved(),cards=game.dom.lastQuery('[data-relic-card]');
 assert.equal(cards.length,5);assert(!cards.some(b=>b.dataset.relicCard==='dysonLattice'),'A sold-out design is hidden');assert(cards.some(b=>b.disabled));const unavailable=cards.find(b=>b.dataset.relicCard==='worldEngine');assert(unavailable.disabled);unavailable.click();assert.deepEqual(game.saved(),before);
 const offer=cards.find(b=>b.dataset.relicCard==='signalRelay');assert(!offer.disabled);offer.click();assert.deepEqual(game.saved(),before,'Selecting spends nothing');game.click('relic-card-confirm');
 assert(game.saved().players[0].hand.some(c=>c.id==='oracle-copy'));assert(!game.saved().marketDecks.cheap.some(c=>c.id==='oracle-copy'));assert.equal(game.saved().players[0].resources.energy,2);assert.equal(game.saved().players[0].resources.data,4);
});
test('Echoes selects individual used cards, keeps the two-card limit and cancels freely',()=>{
 const storage=cardChooserSave('echoes'),state=JSON.parse(storage.getItem(SAVE_KEY));
 state.players[0].inPlay.reverse();writeSave(storage,state);
 const game=cardChooser(storage),before=game.saved();
 const cards=game.dom.lastQuery('[data-relic-card]');assert.equal(cards.length,3);cards.forEach(b=>b.click());assert.match(game.dom.element('relic-card-status').textContent,/2 of 2/);assert.deepEqual(game.saved(),before);
 game.pressEscape('relic-card');assert.deepEqual(game.saved(),before);
 game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='chooser').click();const again=game.dom.lastQuery('[data-relic-card]');again.find(b=>b.dataset.relicCard==='return-two').click();again.find(b=>b.dataset.relicCard==='return-one').click();game.click('relic-card-confirm');
 const p=game.saved().players[0];assert(p.hand.some(c=>c.id==='return-one'&&c.level===3));assert(p.hand.some(c=>c.id==='return-two'));assert(p.inPlay.some(c=>c.id==='return-three'));assert(p.inPlay.some(c=>c.id==='chooser'));
});
test('Shared Oracle renders private remaining designs with redacted decks and sends only a legal purchase',()=>{
 const context=vm.createContext({});vm.runInContext(adapterSource+source,context);let engine;const factory=context.createGalacticAdapter;context.createGalacticAdapter=e=>{engine=e;return factory(e);};const authority=context.createGalacticReach({headless:true});
 const state=JSON.parse(cardChooserSave('oracle','phaseLance').getItem(SAVE_KEY));state.marketDecks.expensive.push({id:'hidden-world',key:'worldEngine'});state.players[0].resources={matter:0,energy:6,biomass:0,data:2};Object.assign(engine.state,state);
 const sent=[],view={seq:1,state:authority.privateState(0),hints:authority.hints(0)};
 assert.deepEqual(JSON.parse(JSON.stringify(view.state.oracleMarketKeys)),['phaseLance','worldEngine']);assert.equal(authority.privateState(1).oracleMarketKeys.length,0);assert(!('oracleMarketKeys' in authority.publicState()));assert(view.state.marketDecks.expensive.every(c=>c.hidden&&!c.key));const network={seat:0,rules:authority.rulesVersion,initial:view,busy:()=>false,act:commands=>{sent.push(JSON.parse(JSON.stringify(commands)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='chooser').click();
 const cards=game.dom.lastQuery('[data-relic-card]');assert.equal(cards.length,2);assert(cards.find(b=>b.dataset.relicCard==='worldEngine').disabled,'Available but unaffordable designs remain visible');cards.find(b=>b.dataset.relicCard==='phaseLance').click();assert.deepEqual(sent,[]);game.click('relic-card-confirm');assert.equal(sent.length,1);assert.equal(sent[0].length,1);assert.equal(sent[0][0].purchase,'oracle-copy');authority.applyAction(0,sent[0][0]);assert(engine.state.players[0].military.some(c=>c.id==='oracle-copy'));
});

test('Oracle and Echoes are illustrated card pickers',()=>{
 for(const kind of ['oracle','echoes']){
  const game=cardChooser(cardChooserSave(kind));
  assert.match(game.dom.element('relic-card-options').innerHTML,/face-card/);
  assert.match(game.dom.element('relic-card-options').innerHTML,/cf-sheet/);
 }
});

test('Keepers’ Archive opens the face-up market, asks only for ambiguous discounts and consumes one copy',()=>{
 for(const ambiguous of [false,true]){
  const storage=cardChooserSave('keepers'),state=JSON.parse(storage.getItem(SAVE_KEY));
  state.market=[{id:'keeper-copy',key:'worldEngine'},{id:'other-copy',key:'signalRelay'}];
  state.players[0].resources=ambiguous?{matter:5,energy:1,biomass:1,data:0}:{matter:3,energy:1,biomass:1,data:0};
  state.players[0].resourceLimits={matter:6,energy:4,biomass:4,data:4};
  writeSave(storage,state);
  const game=boot(storage),before=game.saved();
  game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='chooser').click();
  assertTab(game,'market');assert(!game.dom.element('keeper-market-help').hidden);
  assert(!game.dialog('relic-card').open);
  const offer=game.dom.lastQuery('[data-buy-market]').find(b=>b.dataset.cardId==='keeper-copy');
  assert(offer&&!offer.disabled);offer.click();
  assert.equal(game.dialog('keeper-payment').open,ambiguous);
  if(ambiguous){
   assert.deepEqual(game.saved(),before);
   game.click('keeper-payment-back');
   assert.deepEqual(game.saved(),before);
   offer.click();game.click('keeper-payment-confirm');
  }
  assert(game.saved().players[0].discard.some(card=>card.id==='keeper-copy'));
  assert(game.saved().players[0].inPlay.some(card=>card.id==='chooser'));
  assert(game.dom.element('keeper-market-help').hidden);
 }
});

function reservoirSave(pending=false) {
 const storage=createStorage(),state=boot(storage).saved(),p=state.players[0];
 Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});
 p.hand=[{id:'reservoir',key:'prismaticReservoir'},{id:'keep-moving',key:'move',starter:true}];
 p.resourceLimits={matter:4,energy:4,biomass:4,data:8};p.resources={matter:0,energy:0,biomass:0,data:5};
 p.storage=[{id:'stored',key:'capacityModule',allocation:{matter:0,energy:0,biomass:0,data:4}}];
 if(pending)state.pendingRelic={playerId:0,card:'reservoir',limits:{matter:5,energy:4,biomass:4,data:7}};
 writeSave(storage,state);return storage;
}
function reservoirInput(game,resource,value) {const input=game.dom.element('storage-points-'+resource);input.value=String(value);fire(input,'input');}
test('Reservoir uses capacity controls and requires a zero-sum legal draft',()=>{
 const storage=reservoirSave(),game=boot(storage),before=game.saved();
 const play=()=>game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='reservoir').click();
 play();game.settle();assert(game.dialog('storage-allocation').open);assert(!game.dialog('relic-action').open);
 for(const r of ['matter','energy','biomass','data'])assert.equal(game.dom.element('storage-points-'+r).value,'0');
 reservoirInput(game,'matter',3);assert(game.dom.element('storage-allocation-confirm').disabled);assert.match(game.dom.element('storage-allocation-status').textContent,/Net change: \+3/);
 fire(game.dom.element('storage-allocation-form'),'submit',{cancelable:true});assert.deepEqual(game.saved(),before);
 reservoirInput(game,'data',-3);assert(!game.dom.element('storage-allocation-confirm').disabled);assert.match(game.dom.element('storage-limit-data').innerHTML.replace(/<[^>]*>/g,''),/Current 8 → 5/);
 reservoirInput(game,'matter',4);reservoirInput(game,'data',-4);assert(game.dom.element('storage-allocation-confirm').disabled,'Held Data forbids reducing its limit to 4');
 reservoirInput(game,'matter',3.5);reservoirInput(game,'data',-3.5);assert(game.dom.element('storage-allocation-confirm').disabled,'Fractional changes cannot confirm');
 game.click('storage-allocation-cancel');assert.deepEqual(game.saved(),before,'Cancel spends no card or action');
 play();reservoirInput(game,'matter',3);reservoirInput(game,'data',-3);fire(game.dom.element('storage-allocation-form'),'submit',{cancelable:true});game.settle();
 const after=game.saved();assert.deepEqual(after.players[0].resourceLimits,{matter:7,energy:4,biomass:4,data:5});assert.deepEqual(after.players[0].resources,before.players[0].resources);assert.deepEqual(after.players[0].storage,before.players[0].storage);assert(!after.pendingRelic);assert(after.players[0].inPlay.some(c=>c.id==='reservoir'));assert(!game.dialog('storage-allocation').open);
});
test('Reservoir restores an existing saved redistribution and Escape cancels it',()=>{
 const storage=reservoirSave(true),game=boot(storage);fire(game.dom.element('relic-choice-filter'),'input');game.settle();
 assert(game.dialog('storage-allocation').open);assert.equal(game.dom.element('storage-points-matter').value,'1');assert.equal(game.dom.element('storage-points-data').value,'-1');
 game.pressEscape('storage-allocation');assert(!game.saved().pendingRelic);assert.deepEqual(game.saved().players[0].resourceLimits,{matter:4,energy:4,biomass:4,data:8});assert(game.saved().players[0].hand.some(c=>c.id==='reservoir'));
});
test('Shared Reservoir sends one batch of existing legal commands only on confirmation',()=>{
 const state=JSON.parse(reservoirSave().getItem(SAVE_KEY)),sent=[];
 const network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state,hints:{relics:[{type:'relic',card:'reservoir',ability:'reservoir'}]}},busy:()=>false,act:commands=>{sent.push(JSON.parse(JSON.stringify(commands)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});
 game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='reservoir').click();reservoirInput(game,'matter',3);assert.deepEqual(sent,[]);reservoirInput(game,'data',-3);assert.deepEqual(sent,[]);
 fire(game.dom.element('storage-allocation-form'),'submit',{cancelable:true});game.settle();assert.deepEqual(sent,[[{type:'relic',card:'reservoir',ability:'reservoir'},{type:'relic_shift',giveType:'data',getType:'matter',amount:3},{type:'relic_confirm'}]]);
 // Run the submitted batch through the unchanged authoritative adapter as well.
 const context=vm.createContext({});vm.runInContext(adapterSource+source,context);let engine;const factory=context.createGalacticAdapter;context.createGalacticAdapter=e=>{engine=e;return factory(e);};
 const authority=context.createGalacticReach({headless:true});Object.assign(engine.state,JSON.parse(JSON.stringify(state)));
 for(const command of sent[0])authority.applyAction(0,command);
 assert.deepEqual(JSON.parse(JSON.stringify(engine.state.players[0].resourceLimits)),{matter:7,energy:4,biomass:4,data:5});assert(!engine.state.pendingRelic);
});
for(const resumed of [false,true])test(`a rival finishes Reservoir without human input (${resumed?'saved draft':'new draft'})`,()=>{
 const storage=createStorage(),state=boot(storage).saved(),p=state.players[1],yard=state.clusters.find(c=>state.planets[c.center].owner===1).coords[1];
 state.activePlayer=1;state.phase='operations';state.turnStage='ai';state.fleets={};
 state.players.forEach((p,id)=>{p.passed=id>1;p.hand=[];p.deck=[];p.discard=[];p.inPlay=[];});
 state.players[0].hand=[{id:'human-move',key:'move',starter:true}];
 Object.assign(state.planets[yard],{owner:1,upgrade:'starbase'});
 p.hand=[{id:'rival-reservoir',key:'prismaticReservoir'}];p.strategy='economy';
 p.resources={matter:0,energy:0,biomass:0,data:5};p.resourceLimits={matter:4,energy:4,biomass:4,data:8};
 state.market=[{id:'engine',key:'worldEngine'}];
 state.marketDecks=Object.fromEntries(Object.keys(state.marketDecks).map(tier=>[tier,[]]));
 state.pendingRelic=resumed?{playerId:1,card:'rival-reservoir',limits:{matter:5,energy:4,biomass:4,data:7}}:null;
 writeSave(storage,state);const game=boot(storage),after=game.saved();
 assert(!after.pendingRelic);assert.equal(after.activePlayer,0);assert.equal(after.round,state.round);
 assert(after.players[1].inPlay.some(c=>c.id==='rival-reservoir'));assert.equal(after.players[1].resourceLimits.matter,5,'World Engine needs 5 Matter');
 assert.deepEqual(after.players[1].resources,p.resources);assert.deepEqual(after.players[0].hand,state.players[0].hand);
 assert.equal(after.log.filter(l=>l.includes('redistributed its capacity')).length,1,'The action completes exactly once');
 assert(!game.dialog('relic-action').open);assert(!game.dialog('storage-allocation').open);
});

// A Capacity Module in hand: choosing its order opens the split; cancelling plays nothing.
const playModule=game=>game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='module').click();
const moduleSave=()=>{const storage=createStorage(),state=boot(storage).saved();state.players[0].resources={matter:2,energy:2,biomass:2,data:2};state.players[0].hand.push({id:'module',key:'capacityModule',starter:false,upgraded:false});writeSave(storage,state);return storage;};
test('storage allocations cancel atomically, survive commitment and undo with the turn',()=>{
 const storage=moduleSave();
 let game=boot(storage),before=game.saved();playModule(game);game.settle();assert(game.dialog('storage-allocation').open);
 for(const r of ['matter','energy','biomass','data'])game.dom.element('storage-points-'+r).value='0';
 game.dom.element('storage-points-data').value='3';fire(game.dom.element('storage-points-data'),'input');assert(game.dom.element('storage-allocation-confirm').disabled);
 fire(game.dom.element('storage-allocation-form'),'submit',{cancelable:true});assert.deepEqual(game.saved(),before);
 game.click('storage-allocation-cancel');assert(!game.dialog('storage-allocation').open);assert.deepEqual(game.saved(),before);
 playModule(game);game.settle();game.dom.element('storage-points-data').value='4';fire(game.dom.element('storage-points-data'),'input');game=boot(storage);assert.deepEqual(game.saved(),before,'Reloading a draft plays nothing');
 playModule(game);game.settle();for(const r of ['matter','energy','biomass','data'])game.dom.element('storage-points-'+r).value='1';fire(game.dom.element('storage-points-data'),'input');
 fire(game.dom.element('storage-allocation-form'),'submit',{cancelable:true});game.settle();assert.deepEqual(game.saved().players[0].resourceLimits,{matter:5,energy:5,biomass:5,data:5});
 const owned=p=>[...p.hand,...p.deck,...p.discard,...p.inPlay];assert(!owned(game.saved().players[0]).some(c=>c.id==='module'),'The played module leaves the deck cycle');assert.deepEqual(game.saved().players[0].storage.map(c=>c.id),['module'],'It is stored');assert.equal(game.dom.element('storage-pile-count').textContent,1,'The Storage pile count shows beside the mat');assert.match(game.dom.element('storage-pile').title,/^Storage pile: \+/,'The pile lists each stored split');
 const cleanup=boot(storage);assert.deepEqual(cleanup.saved().players[0].storage.map(c=>c.id),['module'],'The Storage pile survives reload');
 game.click('export-game-report');const report=game.downloads.at(-1);assert.deepEqual(report.save.state.players[0].resourceLimits,game.saved().players[0].resourceLimits);
 assert(report.save.gameHistory.events.some(e=>e.changes.some(c=>c.path.join('.')==='players.0.resourceLimits.data')));
 const reload=boot(storage);assert.deepEqual(reload.saved(),game.saved());reload.click('undo-turn-button');assert.deepEqual(reload.saved().players[0].resourceLimits,before.players[0].resourceLimits);
});

// Rules #storage-allocation: a module's points stop at the most a limit may reach, 16.
test('storage allocation fills limits up to 16 and no further',()=>{
 const storage=moduleSave(),state=JSON.parse(storage.getItem(SAVE_KEY));state.players[0].resourceLimits={matter:14,energy:16,biomass:15,data:4};writeSave(storage,state);
 const game=boot(storage),set=values=>{for(const [r,v] of Object.entries(values))game.dom.element('storage-points-'+r).value=String(v);fire(game.dom.element('storage-points-data'),'input');};
 playModule(game);game.settle();assert(game.dialog('storage-allocation').open);
 set({matter:3,energy:0,biomass:0,data:1});assert(game.dom.element('storage-allocation-confirm').disabled,'Matter cannot pass 16');
 set({matter:1,energy:1,biomass:1,data:1});assert(game.dom.element('storage-allocation-confirm').disabled,'Energy is already at 16');
 set({matter:2,energy:0,biomass:1,data:1});assert(!game.dom.element('storage-allocation-confirm').disabled);
 fire(game.dom.element('storage-allocation-form'),'submit',{cancelable:true});game.settle();
 assert.deepEqual(game.saved().players[0].resourceLimits,{matter:16,energy:16,biomass:16,data:5});
});

function constructTwoSave(){const storage=createStorage(),state=boot(storage).saved(),coord=state.clusters[0].coords[1];Object.assign(state,{activePlayer:0,phase:'operations',turnStage:'prep',selected:coord});state.players[0].resources={matter:4,energy:4,biomass:3,data:2};state.players[0].hand=[{id:'two-builds',key:'construct',starter:true,upgraded:true},{id:'fund-more',key:'construct'}];writeSave(storage,state);return{storage,coord};}
function startFirstBuild(game){game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='two-builds').click();const button=game.dom.contextButton('Construct Shipyard');assert(button&&!button.disabled);button.click();game.settle();}
test('a rival resumes its optional second build after commissioning into an enemy rival',()=>{
 const storage=createStorage(),c=vm.createContext({});vm.runInContext(adapterSource+source,c);
 let e;const f=c.createGalacticAdapter;c.createGalacticAdapter=x=>(e=x,f(x));
 c.createGalacticReach({headless:true,random:seededRandom(1729)});
 const s=e.state,coord=s.clusters[1].coords[1],card={id:'spawn-second',key:'construct',starter:true,upgraded:true};
 s.phase='operations';s.activePlayer=1;
 s.players.forEach((p,id)=>{p.passed=id>=2;p.hand=id===1?[card]:id===0?[{id:'wait-human',key:'move',starter:true}]:[];p.resourceLimits={matter:30,energy:30,biomass:30,data:30};p.resources={matter:20,energy:20,biomass:20,data:20};});
 assert(e.buildUpgrade(1,coord,'starbase'));s.fleets={[coord]:{2:{settler:0,explorer:0,fleet:1}}};
 assert(e.performConstructOrder(1,coord,'fleet',card));assert(s.pendingCombat);assert(s.pendingConstruct);
 writeSave(storage,JSON.parse(JSON.stringify(s)));const g=boot(storage),after=g.saved();
 assert(!after.pendingCombat);assert(!after.pendingConstruct,'The rival resolves or declines its second build after combat');
 assert(!after.pendingBuildOrder);assert.equal(after.activePlayer,0,'The real browser timers return control to the human');
 assert.equal(after.players[1].inPlay.filter(c=>c.id===card.id).length,1);
});

test('Construct II saves its optional second build and commits only once',()=>{
 const {storage,coord}=constructTwoSave(),game=boot(storage);startFirstBuild(game);let state=game.saved();assert(state.pendingConstruct);assert.equal(state.activePlayer,0);assert.equal(state.players[0].resources.matter,2);assert.equal(state.players[0].inPlay.filter(c=>c.id==='two-builds').length,1);assert(!game.dom.element('finish-construct').hidden);assert(game.dom.element('undo-turn-button').disabled);
 game.click('export-game-report');assert(game.downloads.at(-1).save.state.pendingConstruct);assert(game.downloads.at(-1).save.gameHistory.events.some(e=>e.changes.some(c=>c.path.join('.')==='pendingConstruct')));
 const reload=boot(storage);assert.deepEqual(reload.saved().pendingConstruct,state.pendingConstruct);const fleet=reload.dom.contextButton('Construct Destroyer');assert(fleet&&!fleet.disabled);fleet.click();reload.settle();state=reload.saved();assert(!state.pendingConstruct);assert.equal(state.fleets[coord][0].fleet,1);assert.equal(state.players[0].inPlay.filter(c=>c.id==='two-builds').length,1);assert.equal(state.players[0].resources.matter,0);
 reload.click('undo-turn-button');assert(!reload.saved().pendingConstruct);assert(!reload.saved().planets[coord].upgrade);assert(!reload.saved().fleets[coord]?.[0]);assert.equal(reload.saved().players[0].inPlay.length,0);
});
test('Construct II can finish after one build following a reload',()=>{
 const {storage,coord}=constructTwoSave(),game=boot(storage);startFirstBuild(game);const before=game.saved().players[0].resources;const reload=boot(storage);reload.click('finish-construct');assert(!reload.saved().pendingConstruct);assert.equal(reload.saved().planets[coord].upgrade,'starbase');assert.deepEqual(reload.saved().players[0].resources,before);assert.equal(reload.saved().players[0].inPlay.filter(c=>c.id==='two-builds').length,1);
});
test('capacity allocation defaults to one each and is immediately confirmable',()=>{
 const storage=moduleSave(),game=boot(storage);playModule(game);game.settle();for(const r of ['matter','energy','biomass','data'])assert.equal(game.dom.element('storage-points-'+r).value,'1');assert(!game.dom.element('storage-allocation-confirm').disabled);fire(game.dom.element('storage-allocation-form'),'submit',{cancelable:true});game.settle();assert.deepEqual(game.saved().players[0].resourceLimits,{matter:5,energy:5,biomass:5,data:5});
});

let failed = 0;
// Interface automation for forced turns (feedback 2026-11-14). Rules are unchanged:
// the engine still requires an explicit pass and finish_buy from headless seats.
function forcedTurnStorage({resources={matter:0,energy:0,biomass:0,data:0},discard=[]}={}) {
  const storage=createStorage(),state=boot(storage).saved();
  Object.assign(state,{phase:'operations',activePlayer:3,turnStage:'ai',tradeOffers:[]});
  state.players.forEach((p,id)=>{p.passed=id===1||id===2;});
  Object.assign(state.players[3],{hand:[],resources:{matter:0,energy:0,biomass:0,data:0}});
  Object.assign(state.players[0],{hand:[],discard,resources,passed:false});
  writeSave(storage,state);return storage;
}
test('an empty hand passes to Buy, and a Buy with no possible choice finishes, with a notice and Undo',()=>{
  const game=boot(forcedTurnStorage());game.settle();
  const saved=game.saved(),log=saved.log.join('\n');
  assert.match(log,/no cards left, so the table passed you to Buy/);
  assert.match(log,/nothing to buy, upgrade, trash or fund, so Buy finished automatically/);
  assert(saved.round>=2,'the round finished and play continued');
  const notice=game.dom.element('turn-notice');
  assert.equal(notice.hidden,false);
  assert.equal(notice.textContent,'No cards left: moved to Buy. Nothing affordable: Buy finished automatically.');
  assert.equal(game.dom.element('undo-turn-button').disabled,false,'Undo can restore the Operations turn to post a trade instead');
});
test('an empty hand with something affordable stops at Buy, beside the hand',()=>{
  // 31.36 sells no basic cards; 1 of each resource still affords the first capacity upgrade.
  const game=boot(forcedTurnStorage({resources:{matter:1,energy:1,biomass:1,data:1}}));game.settle();
  const saved=game.saved();
  assert.equal(saved.phase,'buy');assert.equal(saved.activePlayer,0);assert(saved.players[0].passed);
  assert.equal(game.dom.element('market-notice').textContent,'No cards left: moved to Buy.');
  assert.equal(game.dom.element('hand-finish-buy-button').hidden,false);
  game.click('hand-finish-buy-button');game.settle();
  assert.notEqual(game.saved().phase==='buy'&&game.saved().activePlayer===0,true,'Finish Buy beside the hand ends the Buy turn');
});
test('a hand with cards is never passed automatically',()=>{
  const storage=forcedTurnStorage(),state=JSON.parse(storage.getItem(SAVE_KEY));
  state.players[0].hand=[{id:'keep-me',key:'move',starter:true}];writeSave(storage,state);
  const game=boot(storage);game.settle();
  const saved=game.saved();
  assert.equal(saved.phase,'operations');assert.equal(saved.activePlayer,0);assert(!saved.players[0].passed);
  assert.equal(game.dom.element('pass-button').hidden,false,'End round & buy is offered beside the hand');
});
test('Buy upgrades and trashes starters in hand, discard and in play (28.33 #buy amendment)',()=>{
  const storage=createStorage(),state=boot(storage).saved();
  Object.assign(state,{phase:'buy',activePlayer:0,turnStage:'buy'});
  Object.assign(state.players[0],{passed:true,resources:{matter:3,energy:2,biomass:0,data:0},
    hand:[{id:'up-hand',key:'move',starter:true}],discard:[{id:'up-discard',key:'construct',starter:true}],
    inPlay:[{id:'up-play',key:'move',starter:true},{id:'up-play-duplicate',key:'move',starter:true}],buyStartDiscardIds:['up-discard'],buyStartInPlayIds:['up-play'],buyStartHandIds:['up-hand']});
  writeSave(storage,state);
  let game=boot(storage);
  const html=game.dom.element('decommission-area').innerHTML;
  assert.deepEqual([...html.matchAll(/data-trash="([^"]*)"/g)].map(m=>m[1]).filter(id=>!id.startsWith('battle-')).sort(),['up-discard','up-hand','up-play']);
  assert.equal((html.match(/data-trash="battle-/g)||[]).length,6,'the starting battle cards can go too');assert(html.indexOf('Action deck')<html.indexOf('up-discard')&&html.indexOf('up-discard')<html.indexOf('Military deck')&&html.indexOf('Military deck')<html.indexOf('data-trash="battle-'),'the action deck row lies above the military deck row');
  assert.doesNotMatch(html,/Four card minimum/);
  {const down=JSON.parse(JSON.stringify(state)),at=createStorage();down.players[0].trashedBattleCards=['battle-concentratedFire-1','battle-flankingManeuver-1'];writeSave(at,down);
    const low=boot(at).dom.element('decommission-area').innerHTML;
    assert.match(low,/Military deck<\/h3><span>Four card minimum/);assert.equal((low.match(/class="trash-card-choice blocked" data-trash="battle-[^"]*" disabled/g)||[]).length,4,'the last four stay in view, grayed out');}
  assert.equal((html.match(/class="cf-sheet"/g)||[]).length,9,'the Trash dialog shows a whole face for each eligible card');
  assert.match(html,/data-trash="up-discard"[^>]*>[\s\S]*?<span class="cf-name">Construct<\/span>/,'the discarded Construct shows its printed name');
  for(const pile of ['in hand','in discard','in play']) assert(html.includes(`<small>${pile} · starter</small>`),`the Trash dialog labels cards ${pile}`);
  assert.match(game.dom.element('hand-row').innerHTML,/data-trash-hand="up-hand"/,'an eligible hand card offers Trash…');
  const choices=key=>{game.dom.lastQuery('[data-upgrade-offer]').find(b=>b.dataset.upgradeOffer===key).click();
    const ids=[...game.dom.element('upgrade-options').innerHTML.matchAll(/data-upgrade-card="([^"]*)"/g)].map(m=>m[1]).sort();
    game.dom.element('upgrade-dialog').close();game.settle();return ids;};
  assert.deepEqual(choices('move'),['up-hand']);
  assert.deepEqual(choices('construct'),['up-discard']);
  assert.doesNotMatch(game.dom.element('upgrade-market').innerHTML,/All upgraded/);
  game.dom.lastQuery('[data-upgrade-offer]').find(b=>b.dataset.upgradeOffer==='move').click();
  assert.match(game.dom.element('upgrade-pile').innerHTML,/value="in play"/);
  assert.equal((game.dom.element('upgrade-pile').innerHTML.match(/value="in play"/g)||[]).length,1);
  game.dom.element('upgrade-pile').value='in play';fire(game.dom.element('upgrade-pile'),'change');
  game.dom.element('upgrade-resource').value='energy';fire(game.dom.element('upgrade-resource'),'change');
  assert.equal(game.dom.lastQuery('[data-upgrade-card]').length,1);
  game.dom.lastQuery('[data-upgrade-card]').find(b=>b.dataset.upgradeCard==='up-play').click();game.settle();
  assert(!game.saved().players[0].inPlay.find(c=>c.id==='up-play-duplicate').upgraded);
  assert.equal(game.saved().players[0].inPlay.find(c=>c.id==='up-play').upgraded,true);
  game=boot(storage);game.dom.element('trash-resource').value='matter';fire(game.dom.element('trash-resource'),'change');
  game.dom.lastQuery('[data-trash]').find(b=>b.dataset.trash==='up-play').click();game.settle();
  assert(!game.saved().players[0].inPlay.some(c=>c.id==='up-play'),'the in-play card was trashed');
});
test('the last conversion passes into Buy without waiting for a click',()=>{
 const storage=createStorage(),state=boot(storage).saved();
 state.players[0].hand=[{id:'last',key:'construct',starter:true}];state.players[0].resources={matter:3,energy:3,biomass:3,data:3};
 writeSave(storage,state);const game=boot(storage);game.click('convert-all-button');
 const after=game.saved();assert.equal(after.phase,'buy');assert.equal(after.activePlayer,0);assert.equal(after.players[0].hand.length,0);assert(after.players[0].inPlay.some(c=>c.id==='last'));
});
test('the combined card selects Excavate and keeps the choice through reload',()=>{
 const storage=createStorage(),state=boot(storage).saved();state.players[0].hand=[{id:'combined',key:'probe'}];state.players[0].resources={...NO_BUY_CHOICE};writeSave(storage,state);
 let game=boot(storage);const buttons=game.dom.lastQuery('[data-order-card]');
 assert.equal(buttons.filter(b=>b.dataset.orderCard==='combined').length,2);
 buttons.find(b=>b.dataset.orderMode==='excavate').click();assert.equal(game.saved().actionMode,'excavate');
 game=boot(storage);assert.equal(game.saved().actionMode,'excavate');
 game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderMode==='probe').click();
 assert.equal(game.saved().actionMode,'probe');
});
test('Exchange order chooses a give resource,can cancel,and updates the bank rate',()=>{
 const storage=createStorage(),state=boot(storage).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});state.players.forEach((p,id)=>p.passed=id!==0);
 state.players[0].hand=[{id:'exchange-choice',key:'exchangeProtocol'},{id:'keep-turn',key:'move',starter:true}];state.players[0].resources={matter:0,energy:0,biomass:4,data:0};writeSave(storage,state);
 const game=boot(storage);game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='exchange-choice').click();assert(game.dom.element('exchange-resource-dialog').open);
 game.click('exchange-resource-cancel');assert(game.saved().players[0].hand.some(c=>c.id==='exchange-choice'));
 game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='exchange-choice').click();const buttons=game.dom.lastQuery('[data-exchange-resource]');assert.equal(buttons.length,4);buttons.find(b=>b.dataset.exchangeResource==='biomass').click();game.settle();assert(game.saved().players[0].bankExchangeResources.includes('biomass'));assert(game.saved().players[0].inPlay.some(c=>c.id==='exchange-choice'));
 game.click('bank-give-biomass').click('bank-get-data');assert.equal(game.dom.element('bank-give-rate').textContent,'Give 2');fire(game.dom.element('bank-trade-form'),'submit',{cancelable:true});game.settle();assert.equal(game.saved().players[0].resources.biomass,2);assert.equal(game.saved().players[0].resources.data,1);
});
test('Shared exchange order sends its resource choice to the authoritative engine',()=>{
 const state=boot(createStorage()).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});state.players[0].hand=[{id:'shared-exchange',key:'barterNetwork'}];
 const sent=[],network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state},busy:()=>false,act:commands=>{sent.push(JSON.parse(JSON.stringify(commands)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='shared-exchange').click();game.dom.lastQuery('[data-exchange-resource]').find(b=>b.dataset.exchangeResource==='energy').click();game.settle();assert.deepEqual(sent,[[{type:'special',card:'shared-exchange',resource:'energy'}]]);
});
test('Buy exchange stays in Buy, can cancel, trades at 2:1, and keeps the held card on reload',()=>{
 const storage=createStorage(),state=boot(storage).saved();Object.assign(state,{phase:'buy',activePlayer:0,turnStage:'buy'});state.players[0].passed=true;
 state.players[0].hand=[{id:'buy-exchange',key:'clearingHouse'}];state.players[0].resources={matter:0,energy:4,biomass:0,data:0};writeSave(storage,state);
 let game=boot(storage);const button=()=>game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='buy-exchange');assert(button(),'A held exchange has a Buy button');
 button().click();assert(game.dom.element('exchange-resource-dialog').open);game.click('exchange-resource-cancel');assert(game.saved().players[0].hand.some(c=>c.id==='buy-exchange'));
 game=boot(storage);button().click();game.dom.lastQuery('[data-exchange-resource]').find(b=>b.dataset.exchangeResource==='energy').click();game.settle();
 assert.equal(game.saved().phase,'buy');assert.equal(game.saved().activePlayer,0);assert(game.saved().players[0].inPlay.some(c=>c.id==='buy-exchange'));
 game.click('bank-give-energy').click('bank-get-data');assert.equal(game.dom.element('bank-give-rate').textContent,'Give 2');fire(game.dom.element('bank-trade-form'),'submit',{cancelable:true});game.settle();assert.equal(game.saved().players[0].resources.energy,2);assert.equal(game.saved().players[0].resources.data,1);
 assert(game.dom.element('upgrade-market').innerHTML.includes('Trash a card for 3 of one resource'));assert(game.dom.element('upgrade-market').innerHTML.includes('aria-label="Trash pile: pay 3 of one resource per card'));
});
test('A held exchange prevents automatic Buy skipping even with no resources',()=>{
 const storage=createStorage(),state=boot(storage).saved();Object.assign(state,{phase:'buy',activePlayer:0,turnStage:'buy'});state.players[0].passed=true;state.players[0].hand=[{id:'empty-exchange',key:'barterNetwork'}];state.players[0].resources={matter:0,energy:0,biomass:0,data:0};writeSave(storage,state);
 const game=boot(storage);assert.equal(game.saved().phase,'buy');assert(game.dom.lastQuery('[data-order-card]').some(b=>b.dataset.orderCard==='empty-exchange'));
});
test('Shared Buy exchange sends its resource choice without finishing Buy',()=>{
 const state=boot(createStorage()).saved();Object.assign(state,{phase:'buy',activePlayer:0,turnStage:'buy'});state.players[0].passed=true;state.players[0].hand=[{id:'shared-buy-exchange',key:'barterNetwork'}];
 const sent=[],network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state},busy:()=>false,act:commands=>{sent.push(JSON.parse(JSON.stringify(commands)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});game.dom.lastQuery('[data-order-card]').find(b=>b.dataset.orderCard==='shared-buy-exchange').click();game.dom.lastQuery('[data-exchange-resource]').find(b=>b.dataset.exchangeResource==='energy').click();game.settle();assert.deepEqual(sent,[[{type:'special',card:'shared-buy-exchange',resource:'energy'}]]);
});
test('Retained Seed Ark has no unadopted draw alternative',()=>{
 const storage=createStorage(),state=boot(storage).saved();state.players[0].hand=[{id:'retained-seed',key:'seedArk'}];writeSave(storage,state);const game=boot(storage);assert.equal(game.dom.lastQuery('[data-order-draw]').length,0);
});
test('A saved game with MaxBot keeps it, and New game no longer offers it',()=>{
 const storage=createStorage(),state=boot(storage).saved();Object.assign(state.players[2],{strategy:'maxbot',name:'MaxBot'});writeSave(storage,state);
 const game=boot(storage);assert.equal(game.saved().players[2].strategy,'maxbot');game.click('new-game-button');
 for(const faction of [1,2,3])assert(!/maxbot/i.test(game.dom.element(`new-game-rival-${faction}`).innerHTML));
 game.dialog('new-game').returnValue='start';game.dialog('new-game').close();game.settle();assert(!game.saved().players.some(p=>p.strategy==='maxbot'));
});
test('Each rival has a level: Hard by default, previewed, saved with its strategy and restored',()=>{
 const storage=createStorage(),game=boot(storage),level=(g,n)=>g.dom.element(`new-game-level-${n}`),fire=(node,event)=>node.listeners.change.forEach(fn=>fn({type:'change',...event}));
 game.click('new-game-button');
 for(const n of [1,2,3]){assert.match(level(game,n).innerHTML,/value="easy"><span>Easy.*value="moderate"><span>Moderate.*value="hard" checked><span>Hard/);assert(game.dom.element(`new-game-about-${n}`).textContent.length>40);}
 const picked=game.dom.element('new-game-rival-1'),before=game.dom.element('new-game-about-1').textContent;picked.value='archaeologist';fire(picked,{target:picked});
 assert.match(game.dom.element('new-game-about-1').textContent,/Archaeologists/);assert.notEqual(game.dom.element('new-game-about-1').textContent,before);
 for(const n of [1,2,3])fire(level(game,n),{target:{value:'easy'}});assert.match(game.dom.element('new-game-neighbor').textContent,/\(Easy /);
 fire(level(game,3),{target:{value:'moderate'}});
 game.dialog('new-game').returnValue='start';game.dialog('new-game').close();game.settle();
 assert.deepEqual(game.saved().players.slice(1).map(p=>p.strategy).sort(),['archaeologist-easy','expansionist-moderate','terraformer-easy']);
 const again=boot(storage);again.click('new-game-button');
 assert.deepEqual([1,2,3].map(n=>again.dom.element(`new-game-rival-${n}`).value+':'+level(again,n).dataset.level),['archaeologist:easy','terraformer:easy','expansionist:moderate']);
});
test('New game defaults to Warlord and independently selects, previews and restores all rivals',()=>{
 const storage=createStorage(),game=boot(storage);assert(game.saved().players.some(p=>p.strategy==='warlord'));
 game.click('new-game-button');assert.equal(game.dom.element('new-game-rival-1').value,'warlord');
 const before=JSON.stringify(game.saved());
 for(const faction of [1,2,3]){game.dom.element(`new-game-rival-${faction}`).value='terraformer';game.dom.element(`new-game-rival-${faction}`).listeners.change.forEach(fn=>fn({type:'change'}));}
 assert(!game.dom.element('new-game-neighbor').textContent.includes('Warlord'));assert(game.dom.element('new-game-neighbor').textContent.includes('(Terraformer)'));
 game.dialog('new-game').returnValue='cancel';game.dialog('new-game').close();assert.equal(JSON.stringify(game.saved()),before,'Cancel changes neither the save nor its assigned profiles');
 game.click('new-game-button');for(const faction of [1,2,3])game.dom.element(`new-game-rival-${faction}`).value='terraformer';
 game.dialog('new-game').returnValue='start';game.dialog('new-game').close();game.settle();assert.equal(game.saved().players.filter(p=>p.strategy==='terraformer').length,3,'Repeated profiles are allowed');
 const reload=boot(storage);assert.equal(reload.saved().players.filter(p=>p.strategy==='terraformer').length,3);reload.click('new-game-button');
 for(const faction of [1,2,3])assert.equal(reload.dom.element(`new-game-rival-${faction}`).value,'terraformer');
 const profiles=['expansionist','warlord','archaeologist'];profiles.forEach((profile,i)=>{reload.dom.element(`new-game-rival-${i+1}`).value=profile;});
 reload.dialog('new-game').returnValue='start';reload.dialog('new-game').close();reload.settle();
 assert.deepEqual(reload.saved().players.slice(1).map(p=>p.strategy).sort(),[...profiles].sort());
 const again=boot(storage);again.click('new-game-button');profiles.forEach((profile,i)=>assert.equal(again.dom.element(`new-game-rival-${i+1}`).value,profile));
});

test('A saved game with a retired bot keeps it, and New game offers only current bots',()=>{
 const storage=createStorage(),state=boot(storage).saved();state.players[1].strategy='militaryFocused';writeSave(storage,state);
 const game=boot(storage);assert.equal(game.saved().players[1].strategy,'militaryFocused');game.click('new-game-button');
 for(const faction of [1,2,3]){const select=game.dom.element(`new-game-rival-${faction}`);assert.equal((select.innerHTML.match(/<option/g)||[]).length,4);assert(!select.innerHTML.includes('militaryFocused'));assert.notEqual(select.value,'militaryFocused');}
 // The Industrialist became the Terraformer: the same bot, so New game keeps it.
 const renamed=boot(storage).saved();renamed.players[1].strategy='industrialist';const faction=renamed.players[1].color;writeSave(storage,renamed);
 const after=boot(storage);assert.equal(after.saved().players[1].strategy,'industrialist');after.click('new-game-button');
 assert([1,2,3].some(n=>after.dom.element(`new-game-rival-${n}`).value==='terraformer'),'faction '+faction);
});

test('shared timers animate authority totals from receipt time without commands or device clock offsets',()=>{
 const state=boot(createStorage()).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep'});state.turnClock={elapsedMs:[5000,6000,0,0],activeSeat:1,startedAt:999999999};
 let now=1000,tick;const sent=[],network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state},busy:()=>false,act:commands=>{sent.push(commands);return true;}};
 const game=boot(createStorage(),1729,undefined,{network,clockNow:()=>now},{setInterval:fn=>{tick=fn;return 1;}});
 const text=id=>game.dom.lastQuery('[data-turn-clock]').find(e=>e.dataset.turnClock===String(id)).textContent;
 assert.equal(text(0),'0:05');assert.equal(text(1),'0:06');now=4000;tick();assert.equal(text(0),'0:05');assert.equal(text(1),'0:09');
 const next=JSON.parse(JSON.stringify(state));next.turnClock={elapsedMs:[5000,12000,0,0],activeSeat:0,startedAt:42};now=5000;game.sync({seq:2,state:next});now=8000;tick();assert.equal(text(0),'0:08');assert.equal(text(1),'0:12');assert.deepEqual(sent,[],'Clock ticks submit no game commands');
});
test('returning to the same shared table updates the clock without rebuilding the board',()=>{
 const state=boot(createStorage()).saved();
 const view={seq:1,state};
 const copy=()=>JSON.parse(JSON.stringify(view));
 const desktop={innerWidth:1280,innerHeight:720,addEventListener(){},matchMedia:query=>({matches:query==='(min-width: 600px) and (min-height: 600px)'})};
 const network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:copy(),busy:()=>false,act:()=>false};
 const game=boot(createStorage(),1729,undefined,{network},{window:desktop});
 const clock=()=>game.dom.lastQuery('[data-turn-clock]')[0];
 const hand=game.dom.element('hand-row');
 let markup=hand.innerHTML, rebuilds=0;
 Object.defineProperty(hand,'innerHTML',{get:()=>markup,set:value=>{markup=value;rebuilds++;}});
 const refreshed=copy();
 refreshed.state.turnClock={elapsedMs:[15000,0,0,0],activeSeats:[]};
 game.sync(refreshed);
 assert.equal(rebuilds,0,'a clock-only refresh keeps the existing controls');
 assert.equal(clock().textContent,'0:15');
 const changed=copy();
 changed.state.players[0].resources.matter++;
 game.sync(changed);
 assert(rebuilds>0,'a changed position still renders even with the same sequence');
});
test('shared Undo is enabled when the Move reply catches up with the live turn chooser',()=>{
 const state=boot(createStorage()).saved();
 Object.assign(state,{phase:'choose',activePlayer:null,parallelTurns:{serial:2,status:'choose',number:2}});
 const hints={parallel:['action','move','buy'].map(lane=>({type:'choose_turn',lane}))};
 const view=()=>({seq:5,state:JSON.parse(JSON.stringify(state)),hints,undo:{host:true,available:true,previous:true}});
 const desktop={innerWidth:1280,innerHeight:720,addEventListener(){},matchMedia:query=>({matches:query==='(min-width: 600px) and (min-height: 600px)'})};
 let busy=true;
 const network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:view(),busy:()=>busy};
 const game=boot(createStorage(),1729,undefined,{network},{window:desktop});
 const menu=game.dom.element('undo-turn-button'),chooser=game.dom.element('undo-last-set');
 assert(menu.disabled&&chooser.disabled);
 busy=false;
 game.sync(view());
 assert(!menu.disabled&&!chooser.disabled&&!chooser.hidden);
 game.sync({...view(),seq:6,undo:{host:false,available:false}});
 assert(chooser.hidden);
 game.click('close-turn-choice').click('table-menu-button');
 assert(menu.hidden);
});
test('parallel combat report precedes a fresh full turn chooser',()=>{
 const state=boot(createStorage()).saved();
 Object.assign(state,{phase:'choose',activePlayer:null,parallelTurns:{serial:1,status:'choose',number:1}});
 const hints={parallel:['action','move','buy'].map(lane=>({type:'choose_turn',lane}))};
 const network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state,hints},busy:()=>false,act:()=>true};
 const game=boot(createStorage(),1729,undefined,{network});
 assert(game.dialog('parallel-turn').open);
 game.click('close-turn-choice');
 assert(!game.dom.element('reopen-turn-choice').hidden);
 const waiting=JSON.parse(JSON.stringify(state));
 waiting.parallelTurns.status='waiting';
 game.sync({seq:2,state:waiting,hints:{}});
 const next=JSON.parse(JSON.stringify(state));
 next.lastCombat={attackerId:0,defenderId:1,coord:'0,0',outcome:'The enemy retreated.',summary:[]};
 game.sync({seq:3,state:next,hints});
 assert(game.dialog('message').open);
 assert(!game.dialog('parallel-turn').open);
 assert(game.dom.element('reopen-turn-choice').hidden);
 game.click('message-continue');
 assert(game.dialog('parallel-turn').open);
 assert(game.dom.element('reopen-turn-choice').hidden);
});

test('a turn choice closes its menu at once, and reopens it only if the table refuses',()=>{
 const state=boot(createStorage()).saved();
 Object.assign(state,{phase:'choose',activePlayer:0,parallelTurns:{serial:1,status:'choose',number:1,choices:{}}});
 const hints={parallel:['action','move','buy'].map(lane=>({type:'choose_turn',lane}))},sent=[];
 let busy=false;
 const network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state,hints},busy:()=>busy,
  act:intents=>{sent.push(intents[0].lane);busy=true;return true;}};
 const game=boot(createStorage(),1729,undefined,{network}),dialog=game.dialog('parallel-turn');
 const pick=lane=>game.dom.lastQuery('[data-parallel-choice]')[['action','move','buy'].indexOf(lane)].click();
 assert(dialog.open);pick('move');
 assert.deepEqual(sent,['move']);
 assert(!dialog.open,'closed before the table answers');
 game.sync({seq:2,state:JSON.parse(JSON.stringify(state)),hints});
 assert(!dialog.open,'another player choosing meanwhile does not reopen it');
 busy=false;game.sync({seq:2,state:JSON.parse(JSON.stringify(state)),hints});
 assert(dialog.open,'a refused choice can be made again');
 pick('move');busy=false;
 const chosen=JSON.parse(JSON.stringify(state));Object.assign(chosen.parallelTurns,{status:null,choices:{0:'move'}});
 game.sync({seq:3,state:chosen,hints:{}});
 assert(!dialog.open);
 assert.equal(game.dom.element('turn-instruction').textContent,'Move chosen. Waiting for the others to choose.');
});

// Rulebook #view-as: a page viewing another person's seat (shared.js &as=<seat>) reports itself
// always busy, so the engine never tries that seat's automatic Pass; a click still asks, and
// shared.js refuses it (act returns false and sends nothing), leaving the screen as it was.
test('viewing another seat never tries its automatic Pass, and a refused click changes nothing',()=>{
 const state=boot(createStorage()).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep',tradeOffers:[]});
 Object.assign(state.players[0],{hand:[{id:'watched-move',key:'move',starter:true}],discard:[],inPlay:[],passed:false});
 const watching={seat:0,name:'Bo',viewer:1},asked=[];
 const network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state,watching,hints:{auto:{type:'pass'}}},busy:()=>true,act:intents=>{asked.push(JSON.parse(JSON.stringify(intents)));return false;}};
 const game=boot(createStorage(),1729,undefined,{network,paused:()=>true});
 assert.deepEqual(asked,[],'no automatic command while viewing');
 game.click('convert-all-button');assert.deepEqual(asked,[[{type:'resource',card:'watched-move'}]]);
 assert(game.dom.lastQuery('[data-order-card]').some(b=>b.dataset.orderCard==='watched-move'),'the refused conversion leaves the card in hand');
 asked.length=0;const empty=JSON.parse(JSON.stringify(state));empty.players[0].hand=[];
 game.sync({seq:2,state:empty,watching,hints:{auto:{type:'pass'}}});game.settle();
 assert.deepEqual(asked,[],'an empty hand does not pass for the watched player');
 const own=[];boot(createStorage(),1729,undefined,{network:{...network,initial:{seq:1,state:empty,hints:{auto:{type:'pass'}}},busy:()=>false,act:intents=>{own.push(JSON.parse(JSON.stringify(intents)));return true;}}});
 assert.deepEqual(own,[[{type:'pass'}]],'the same position on your own seat still passes automatically');
});
test('paired and ordinary tables automatically pass and finish Buy once per authority revision',()=>{
 const state=boot(createStorage()).saved();Object.assign(state,{phase:'operations',activePlayer:0,turnStage:'prep',tradeOffers:[]});
 Object.assign(state.players[0],{hand:[],discard:[],inPlay:[],resources:{matter:0,energy:0,biomass:0,data:0},passed:false});
 const sent=[],network={committedOnly:true,seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state,hints:{auto:{type:'pass'}}},busy:()=>false,act:intents=>{sent.push(JSON.parse(JSON.stringify(intents)));return true;}};
 const game=boot(createStorage(),1729,undefined,{network});game.settle();
 assert.deepEqual(sent,[[{type:'pass'}]]);game.sync({seq:1,state,hints:{auto:{type:'pass'}}});game.settle();assert.equal(sent.length,1,'Do not duplicate automatic commands for one revision');sent.length=0;
 const next=JSON.parse(JSON.stringify(state));Object.assign(next,{phase:'buy',turnStage:'buy'});next.players[0].passed=true;
 game.sync({seq:2,state:next,hints:{auto:{type:'finish_buy'}}});game.settle();assert.deepEqual(sent,[[{type:'finish_buy'}]]);
 sent.length=0;const exhausted=JSON.parse(JSON.stringify(state));exhausted.operationsTurn={playerId:0,used:4,limit:null,serial:1};exhausted.players[0].hand=[{id:'keep-move',key:'move',starter:true}];game.sync({seq:3,state:exhausted,hints:{auto:{type:'end_turn'}}});game.settle();game.sync({seq:3,state:exhausted,hints:{auto:{type:'end_turn'}}});game.settle();assert.deepEqual(sent,[[{type:'end_turn'}]],'Auto End turn is sent only once and keeps movement for the next turn');
 const ordinary=[];boot(createStorage(),1729,undefined,{network:{...network,committedOnly:false,act:intents=>{ordinary.push(JSON.parse(JSON.stringify(intents)));return true;}}});
 assert.deepEqual(ordinary,[[{type:'pass'}]],'ordinary shared tables retain automatic Pass');
});

// Rules #victory: the authority (the local parallel table or the table service) ends the game, so
// the page must notice the winner in the view it receives.
test('a game that ends in a received view opens the final standings once, after the last battle report',()=>{
 const state=boot(createStorage()).saved();
 Object.assign(state,{phase:'cleanup',activePlayer:null,victoryTarget:30,parallelTurns:{serial:9,status:null}});
 const rules=`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`;
 const open=(initial,extra={})=>boot(createStorage(),1729,undefined,{network:{seat:0,rules,initial:{seq:1,state:initial,hints:{}},busy:()=>false,act:()=>true,...extra}});
 const ended=winner=>{const next=JSON.parse(JSON.stringify(state));next.winner=winner;next.players[winner].cardPrestige=40;return next;};
 const game=open(state);
 assert(!game.dialog('game-end').open,'no standings while the game runs');
 const won=ended(0);won.lastCombat={attackerId:0,defenderId:1,coord:'0,0',outcome:'The enemy retreated.',summary:[]};
 game.sync({seq:2,state:won,hints:{}});
 assert(game.dialog('message').open);assert(!game.dialog('game-end').open,'the battle report is read first');
 game.click('message-continue');
 assert(game.dialog('game-end').open);
 assert.equal(game.dom.element('game-end-title').textContent,'Victory');
 assert.match(game.dom.element('game-end-summary').textContent,/^You reached 43 Prestige, 40 ahead of /);
 assert.equal(game.dom.element('turn-instruction').textContent,'The game is over.');
 game.click('game-end-board');assert(!game.dialog('game-end').open);
 game.sync({seq:3,state:won,hints:{}});assert(!game.dialog('game-end').open,'a later view does not reopen it');
 assert(!game.dom.element('board-primary').hidden);game.click('board-primary');
 assert(game.dialog('game-end').open,'Standings brings it back');
 // Opening a finished table shows the result; the recorded winner leads and the tie is explained.
 const lost=ended(2);lost.players[0].cardPrestige=40;lost.players[2].resources.matter+=1;
 const defeat=open(lost);
 assert(defeat.dialog('game-end').open);
 assert.equal(defeat.dom.element('game-end-title').textContent,'Defeat');
 assert.match(defeat.dom.element('game-end-summary').textContent,/won with 43 Prestige, breaking the tie on stored resources\. You finished second with 43\.$/);
});

test('Parallel solo choices stay private and host Undo restores the set across reload',()=>{
 const storage=createStorage(), options={parallelTurns:true,storage};
 const game=boot(storage,1729,undefined,options);
 assert(game.dialog('parallel-turn').open);
 const before=game.saved().parallelLocal.checkpoint.state;
 const select=game.dom.lastQuery('[data-parallel-choice]');
 assert.equal(select.length,3);
 select[0].click();
 game.settle();
 const played=game.saved();
 assert.equal(played.parallelTurns.serial,before.parallelTurns.serial);
 assert.equal(played.parallelTurns.choices[0],'action');
 assert(!game.dialog('parallel-turn').open);
 const resumed=boot(storage,1729,undefined,options);
 assert(resumed.dom.element('undo-turn-button').hidden);
 resumed.click('table-menu-button');
 assert(!resumed.dom.element('undo-turn-button').hidden);
 resumed.click('undo-turn-button');
 assert(resumed.dialog('parallel-turn').open);
 const after=resumed.saved();
 assert.equal(after.round,before.round);
 assert.deepEqual(after.players[0].resources,before.players[0].resources);
 assert.equal(after.parallelTurns.choices[0],undefined);
});

// #parallel-close: a Move can finish its set before the player gets another chance to open
// the game menu. Let the real rivals choose again before reloading at the next chooser.
function soloAfterMove() {
 const storage=createStorage();
 let now=1000;
 const load=()=>boot(storage,1729,undefined,{parallelTurns:true,storage,clockNow:()=>now});
 const before=load().saved();
 for(const position of [before,before.parallelLocal.checkpoint.state,before.parallelLocal.initial.snapshot.state])
   position.fleets['0,0']={0:{settler:0,explorer:1,fleet:0}};
 writeSave(storage,before);
 const game=load();
 game.dom.lastQuery('[data-parallel-choice]')[1].click();
 game.settle();
 now+=4500;
 game.dom.hex('0,0').click();
 game.dom.hex('1,0').click();
 game.settle();
 const moved=game.saved();
 assert.equal(moved.fleets['1,0'][0].explorer,1);
 assert.equal(moved.players[0].inPlay[0].key,'move');
 assert.equal(moved.parallelTurns.number,before.parallelTurns.number+1);
 assert.equal(moved.parallelTurns.choices[0],undefined);
 assert(Object.keys(moved.parallelTurns.choices).length>0,'rivals have already chosen again');
 return {before,moved,load};
}

for(const button of ['undo-last-set','undo-turn-button']) {
 test(`Solo ${button} restores a completed Move after rival choices and a reload`,()=>{
   const {before,moved,load}=soloAfterMove();
   const game=load();
   assert(game.dialog('parallel-turn').open);
   if(button==='undo-turn-button')game.click('close-turn-choice').click('table-menu-button');
   assert(!game.dom.element(button).hidden && !game.dom.element(button).disabled);
   game.click(button);
   const restored=game.saved();
   assert(game.dialog('parallel-turn').open);
   assert.equal(restored.parallelTurns.serial,before.parallelTurns.serial);
   assert.equal(restored.parallelTurns.choices[0],undefined);
   assert.deepEqual(restored.fleets,before.fleets);
   assert.deepEqual(restored.players,before.players,'the Move card and every faction’s resources return');
   assert.equal(restored.turnClock.elapsedMs[0],4500);
   assert.deepEqual(restored.turnClock.elapsedMs,moved.turnClock.elapsedMs);
   assert.deepEqual(restored.parallelLocal.events,before.parallelLocal.events,'the undone move is absent from replay');
 });
}

test('Solo Undo repeats: first the open set you chose in, then the set before it',()=>{
 const {before,moved,load}=soloAfterMove();
 const game=load();
 game.dom.lastQuery('[data-parallel-choice]')[0].click();
 game.settle();
 assert.equal(game.saved().parallelTurns.choices[0],'action');
 game.click('table-menu-button').click('undo-turn-button');
 const restored=load();
 assert.equal(restored.saved().parallelTurns.serial,moved.parallelTurns.serial);
 assert.equal(restored.saved().parallelTurns.choices[0],undefined);
 assert.deepEqual(restored.saved().fleets,moved.fleets);
 assert.deepEqual(restored.saved().players[0].hand,moved.players[0].hand);
 assert(!restored.dom.element('undo-last-set').hidden);
 restored.click('undo-last-set');
 assert.equal(restored.saved().parallelTurns.serial,before.parallelTurns.serial);
 assert.deepEqual(restored.saved().fleets,before.fleets);
 assert(restored.dom.element('undo-last-set').hidden,'nothing comes before the first turn');
});

test('Solo Undo crosses into earlier rounds and restores each position exactly',()=>{
 const {before,moved,load}=soloAfterMove();
 const game=load(), starts=[before.parallelLocal.checkpoint,moved.parallelLocal.checkpoint];
 for(let round=0;round<3;round++) {
   game.dom.lastQuery('[data-parallel-choice]')[2].click();
   game.settle().click('finish-buy-button').settle();
   assert.equal(game.saved().round,moved.round+round+1);
   starts.push(game.saved().parallelLocal.checkpoint);
 }
 const {past}=game.saved().parallelLocal;
 assert(JSON.stringify(past).length/past.length<JSON.stringify(starts[0]).length/2,'earlier sets are stored compactly');
 starts.pop();
 const again=load();
 while(starts.length) {
   const start=starts.pop();
   assert(again.dialog('parallel-turn').open);
   assert(!again.dom.element('undo-last-set').hidden);
   again.click('undo-last-set');
   const saved=again.saved().parallelLocal;
   // As text: the rules walk some objects in key order.
   assert.equal(JSON.stringify(saved.checkpoint),JSON.stringify(start));
   assert(saved.events.every(event=>event.serial<start.state.parallelTurns.serial||event.seat!==0));
 }
 assert(again.dom.element('undo-last-set').hidden);
});

test('An Undo that brings back an older battle does not report it again',()=>{
 const state=boot(createStorage()).saved();
 const battle=coord=>({attackerId:0,defenderId:1,coord,summary:[],volleys:[],outcome:`Battle at ${coord}`,forces:null});
 const at=(serial,lastCombat)=>({...JSON.parse(JSON.stringify(state)),phase:'choose',activePlayer:null,lastCombat,parallelTurns:{serial,status:'choose',number:serial}});
 const hints={parallel:['action','move','buy'].map(lane=>({type:'choose_turn',lane}))};
 const network={seat:0,rules:`galactic-reach/${formatVersion}.${CURRENT_RULES_REVISION}`,initial:{seq:1,state:at(3,battle('1,0')),hints},busy:()=>false,act:()=>true};
 const game=boot(createStorage(),1729,undefined,{network});
 game.sync({seq:2,state:at(2,battle('0,0')),hints});
 assert(game.dialog('parallel-turn').open,'the chooser is not held back by an old report');
});

for (const { name, body } of tests) {
  try {
    body();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`not ok - ${name}`);
    console.log(error.stack.split('\n').map(line => `  ${line}`).join('\n'));
  }
}
console.log(`${tests.length - failed}/${tests.length} Heirs Ad Astra checks passed.`);
process.exitCode = failed ? 1 : 0;
