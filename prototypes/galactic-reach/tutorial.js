// Learn to play (index.html?tutorial=1): a seeded game against scripted rivals, taught
// through the real table one step at a time. Each step points at the real element to use and
// waits for the player's own action, read back from the game state (docs/rules/tutorial.md).
// Between lessons the walkthrough may stage a position (a supply of resources, a card into
// your hand, a unit moved ahead) and says so in the coach mark and the game log. Its game and
// progress use their own storage keys, so a guest save is never touched.
(() => {
  'use strict';
  const params = new URLSearchParams(globalThis.location?.search || '');
  const RULES = 'galactic-reach/43.48';
  const CHECKPOINT = 'galactic-reach-tutorial-checkpoint-';
  const PROGRESS = 'galactic-reach-tutorial-progress-v1';
  if (params.get('tutorial') !== '1') {
    globalThis.galacticReachTutorial = { active: false, inProgress: partWay };
    return;
  }
  const SEED = 20261116;
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const RES = ['matter', 'energy', 'biomass', 'data'];
  const NAMES = { matter: 'Matter', energy: 'Energy', biomass: 'Life', data: 'Data' };
  const costText = cost => RES.filter(r => cost[r]).map(r => `${cost[r]} ${NAMES[r]}`).join(', ');

  function seeded(seed) {
    let value = seed >>> 0;
    return {
      next() {
        value = (value * 1664525 + 1013904223) >>> 0;
        return value / 0x100000000;
      },
      snapshot: () => value,
      restore(saved) { value = saved; }
    };
  }
  // Choosing Max's tutorial resumes only a walkthrough left part-way: past its first step and not
  // finished, which is when the welcome note offers to resume. Otherwise it
  // deals the practice game again, before app.js reads it, so a fresh Lesson 1 never sits on an
  // earlier practice table. A reload or Back/Forward stays in the same walkthrough. Unreadable
  // progress cannot be resumed and counts as not part-way; the guest save is never touched.
  function partWay() {
    const saved = readProgress();
    return Boolean(saved && saved.step > 0 && saved.stepId !== 'finished');
  }
  function entered() {
    try { return (globalThis.performance?.getEntriesByType?.('navigation')[0]?.type || 'navigate') === 'navigate'; } catch { return true; }
  }
  if (entered() && !partWay()) clearTutorial();
  // Another tab restarted the walkthrough or began a new one: follow it here, so this tab never
  // writes the earlier practice game or place back over it.
  globalThis.addEventListener?.('storage', event => { if (event.key === PROGRESS && event.newValue === null) location.reload(); });
  // Reviewing an earlier step (Back) is not a place: a reload returns to the current step.
  function readProgress() {
    try {
      const saved = JSON.parse(localStorage.getItem(PROGRESS) || 'null');
      if (saved?.rules === RULES && Number.isSafeInteger(saved.step) && saved.step >= 0 &&
          saved.staged && typeof saved.staged === 'object' && !Array.isArray(saved.staged))
        return { ...saved, view: saved.step };
    } catch { /* fresh */ }
    return null;
  }
  let progress = readProgress() || { rules: RULES, step: 0, view: 0, base: null, staged: {}, cardFirst: true };
  function saveProgress() { try { localStorage.setItem(PROGRESS, JSON.stringify(progress)); } catch { /* not saved */ } }
  // A guest game already saved in this browser: finishing returns to it rather than dealing a new one.
  function guestGame() { try { return Object.keys(localStorage).some(key => /^galactic-reach-save-v\d+/.test(key)); } catch { return false; } }
  function clearTutorial() {
    try { for (const key of Object.keys(localStorage)) if (key.startsWith('galactic-reach-tutorial-')) localStorage.removeItem(key); } catch { /* nothing to clear */ }
  }

  // ---- Reading positions. ----
  const parse = key => key.split(',').map(Number);
  const distance = (a, b) => { const [q1, r1] = parse(a), [q2, r2] = parse(b); return (Math.abs(q1 - q2) + Math.abs(r1 - r2) + Math.abs(q1 + r1 - q2 - r2)) / 2; };
  const me = state => state.players[0];
  const colony = state => Object.keys(state.planets).find(c => state.planets[c].owner === 0 && state.planets[c].hasColony && state.planets[c].cluster === 0)
    || Object.keys(state.planets).find(c => state.planets[c].owner === 0 && state.planets[c].hasColony);
  const rivalWorldHexes = state => Object.entries(state.planets)
    .filter(([, planet]) => planet.hasColony && planet.owner != null && planet.owner !== 0)
    .flatMap(([coord]) => planetHexes(state, coord));
  const harvester = (state, type = 'data') => Object.keys(state.planets).find(c => state.planets[c].owner === 0 && state.planets[c].upgrade === 'harvester' && state.planets[c].type === type) || null;
  // Find an empty production hex next to your starting Colony.
  const productionSite = (state, type) => { const home = colony(state); return Object.keys(state.planets).find(c => state.planets[c].cluster === state.planets[home]?.cluster && distance(c, home) === 1 && state.planets[c].type === type && !state.planets[c].upgrade) || null; };
  const shipyardSite = state => { const home = colony(state); return Object.keys(state.planets).find(c => state.planets[c].cluster === state.planets[home]?.cluster && distance(c, home) === 1 && !state.planets[c].upgrade && state.planets[c].type !== 'data') || null; };
  // Parts of the mat and the home world a step can light or label. Willem's UI draws each resource
  // as a dial (app.js resourceCard) whose last filled hex, last outlined hex and gold limit hex are
  // named in data-dial; Max's mat has tracks of pieces. A part a dial does not show (nothing held,
  // nothing to gain) is the dial itself.
  const matRow = resource => $(`#resource-grid .resource-box[data-resource="${resource}"]`);
  const matPart = (resource, part) => matRow(resource)?.querySelector(part) || null;
  const MAT_PART = { limit: '.mat-pips.now i.cap, [data-dial~="limit"]' };
  const matStock = resource => matPart(resource, '.mat-pips.now') || matRow(resource);
  const dials = () => !document.body.classList.contains('background-stars');
  const planetHexes = (state, center) => (state.clusters[state.planets[center]?.cluster]?.coords || []).map(hexAt);
  const homeHexes = state => planetHexes(state, colony(state));
  const yard = state => Object.keys(state.planets).find(c => state.planets[c].owner === 0 && state.planets[c].upgrade === 'starbase') || null;
  const unitsAt = (state, type, player = 0) => Object.entries(state.fleets || {}).filter(([, f]) => f?.[player]?.[type] > 0).map(([c]) => c);
  const unitCount = (state, type) => Object.values(state.fleets || {}).reduce((n, f) => n + (f?.[0]?.[type] || 0), 0);
  const allCards = p => [...p.hand, ...p.deck, ...p.discard, ...p.inPlay];
  const handHas = (state, key) => me(state).hand.find(c => c.key === key) || null;
  const coloniesOf = state => Object.values(state.planets).filter(p => p.owner === 0 && p.hasColony).length;
  const knownRelic = (state, port) => Object.keys(state.planets).find(c => { const p = state.planets[c]; return p.special === 'relic' && !p.relicClaimed && port.relicKnown(state.clusters[p.cluster]); }) || null;
  const upgradedCount = p => allCards(p).filter(c => c.starter && c.upgraded).length;
  const modules = p => allCards(p).filter(c => c.key === 'capacityModule').length;
  const myOps = state => state.phase === 'operations' && state.activePlayer === 0 && state.winner === null;
  const myBuy = state => state.phase === 'buy' && state.activePlayer === 0;
  const modalOpen = selector => { const d = $(selector); return Boolean(d?.open && d.matches(':modal')); };
  const scanOpen = () => Boolean($('#sector-popover')?.matches(':popover-open'));
  function targetWorld(state) {
    const home = colony(state);
    return state.clusters.filter(c => c.kind === 'world' && state.planets[c.center].owner === null && !state.planets[c.center].hasColony)
      .sort((a, b) => distance(a.center, home) - distance(b.center, home) || a.id - b.id)[0] || null;
  }

  // ---- Staging: idempotent, explained in the log. Each receives app.js's stage port. ----
  function ensureResources(s, min) {
    const p = me(s.state), limits = s.resourceLimits(0);
    for (const r of RES) if ((min[r] || 0) > p.resources[r]) p.resources[r] = Math.min(limits[r], min[r]);
  }
  function setResources(s, values) { const p = me(s.state), limits = s.resourceLimits(0); for (const r of RES) p.resources[r] = Math.min(limits[r], values[r] || 0); }
  // Bring named cards into the hand from deck or discard, returning spare hand cards to where they came from.
  function ensureHand(s, keys, swap = false) {
    const p = me(s.state);
    const need = {}; for (const k of keys) need[k] = (need[k] || 0) + 1;
    const have = {}; for (const c of p.hand) have[c.key] = (have[c.key] || 0) + 1;
    for (const [key, count] of Object.entries(need)) {
      for (let i = have[key] || 0; i < count; i++) {
        let pile = p.deck, index = p.deck.findIndex(c => c.key === key);
        if (index < 0) { pile = p.discard; index = p.discard.findIndex(c => c.key === key); }
        if (index < 0) continue;
        const [card] = pile.splice(index, 1);
        const spareIndex = p.hand.findIndex(c => { const n = need[c.key] || 0; return p.hand.filter(x => x.key === c.key).length > n; });
        if (swap && p.hand.length >= 5 && spareIndex >= 0) pile.splice(index, 0, p.hand.splice(spareIndex, 1)[0]);
        p.hand.push(card);
      }
    }
  }
  // Make the hand exactly these cards: the rest go back on top of the deck, drawn next round.
  function onlyHand(s, keys) {
    ensureHand(s, keys);
    const p = me(s.state), keep = [...keys], back = [];
    p.hand = p.hand.filter(c => { const i = keep.indexOf(c.key); if (i < 0) { back.push(c); return false; } keep.splice(i, 1); return true; });
    p.deck.push(...back);
    return back.length;
  }
  function ensureShipyard(s) {
    if (yard(s.state)) return yard(s.state);
    const home = colony(s.state), cluster = s.state.clusters[s.state.planets[home].cluster];
    const site = cluster.coords.find(c => c !== home && !s.state.planets[c].upgrade && distance(c, home) === 1);
    Object.assign(s.state.planets[site], { owner: 0, hasColony: false, upgrade: 'starbase', upgradeLevel: 1, conquest: false });
    me(s.state).initialShipyardCoord ||= site;
    return site;
  }
  const hand = key => state => globalThis.galacticReachGuide.handCard(handHas(state, key)?.id || '');
  const lastHand = key => state => { const cards = me(state).hand.filter(c => c.key === key); return globalThis.galacticReachGuide.handCard(cards.at(-1)?.id || ''); };
  // Hand cards that still convert without waste, and the resource each would add.
  const gainOf = (state, port, card) => { const lim = port.limits(); return Object.keys(port.cards[card.key].resource || {}).find(r => me(state).resources[r] < lim[r]) || null; };
  const worthConverting = (state, port) => me(state).hand.filter(c => port.canConvertCard(c) && gainOf(state, port, c));
  // Converting one card at a time: the rightmost such card in the hand (no card covers its corner),
  // its top-right convert corner and the mat row it adds to.
  function nextConvert(state, port) {
    const cards = worthConverting(state, port);
    const el = $$('#hand-row > .game-card').filter(e => cards.some(c => c.id === e.dataset.cardId)).at(-1) || null;
    const card = cards.find(c => c.id === el?.dataset.cardId) || null;
    return { el, corner: el?.querySelector('[data-resource-card]') || el, row: card ? matRow(gainOf(state, port, card)) : null };
  }
  // The table's own word that it passed you to Buy (no cards left): its notice where the table shows
  // one, otherwise the newest such line in the Comms feed.
  const seen = el => Boolean(el && globalThis.galacticReachGuide.shown(el) && el.getBoundingClientRect().width > 40);
  const autoPassNotice = () => [$('#market-notice'), $('#turn-notice'), ...$$('#game-log .log-entry')].find(el => seen(el) && /no cards left/i.test(el.textContent)) || null;
  // Only an open Sector Scan offers a choice (a closed one keeps its last buttons in the page).
  const scanButton = pattern => () => (scanOpen() && $$('#sector-popover button').find(b => !b.disabled && pattern.test(b.textContent.trim()))) || null;
  const passForDraw = state => myBuy(state)
    ? globalThis.galacticReachGuide.turnButton()
    : globalThis.galacticReachGuide.firstShown?.('#board-primary[data-target="pass-button"]:not([hidden])', '#pass-button:not([hidden])', '#pass-rest-button:not([hidden])')
      || globalThis.galacticReachGuide.turnButton();
  const drawNextRound = state => myBuy(state) ? 'Choose Finish Buy to draw a fresh hand.' : 'Choose End round & buy, then finish buying to draw a fresh hand.';
  const scanBuildOrder = () => scanOpen() ? $('#sector-popover [data-scan-order-card][aria-label^="Build"]:not([disabled])') : null;
  const hexAt = coord => coord && globalThis.galacticReachGuide.hex(coord);
  // The battle window's next control for you, in the order you use them: Stay and fight, then a
  // tactic (each one you may pick), then Commit.
  function battleControl() {
    const actions = $$('#combat-dialog #combat-options [data-combat-action]:not(:disabled)');
    const stay = actions.find(b => /^Stay and fight$/.test(b.textContent.trim()));
    if (stay) return { text: 'Choose Stay and fight to begin the volleys.', lit: [stay] };
    const commit = actions.find(b => /^Commit\b/.test(b.textContent.trim()));
    if (commit) return { text: 'Choose Commit to lock your tactic. Both sides reveal together and deal damage at the same time. Check the hull bars and previous volley before choosing again.', lit: [commit] };
    const tactics = $$('#combat-dialog [data-combat-tactic]:not(:disabled)');
    const named = b => `${b.querySelector('strong')?.textContent || 'a tactic'} (${b.querySelector('.combat-tactic-stats')?.textContent || ''})`.replace(' ()', '');
    if (tactics.length) return {
      text: `${$('#combat-history summary') ? 'Open Previous volleys to check the last exchange. ' : ''}Pick a tactic. Concentrated Fire adds 1 hit and Defensive Screen blocks 2. Each copy can be used once in this battle. Available now: ${tactics.map(named).join(', ')}.`,
      lit: tactics,
    };
    return { text: 'Compare the two sides’ attack and hull. Choose a tactic to add hits or prevent damage, then commit it privately.', lit: [] };
  }

  function conversionStep(id, key, resource, text, card = hand(key)) {
    return {
      id, title: `Convert a ${key === 'move' ? 'Move' : 'Construct'}`, rule: 'resources',
      text: () => text,
      show: state => ({
        spotlight: [$('#resource-grid'), card(state)],
        ghost: id === 'first-construct' ? { from: card(state), to: matRow(resource) } : null,
        callouts: [{ el: matStock(resource), label: resource === 'energy' ? '+1 Energy' : '+1 Matter' }],
      }),
      anchor: card,
      start: state => ({ stock: me(state).resources[resource], inPlay: me(state).inPlay.filter(c => c.key === key).length }),
      done: (state, base) => me(state).resources[resource] > base.stock || me(state).inPlay.filter(c => c.key === key).length > base.inPlay ||
        (me(state).hand.length === 0 && !myOps(state)),
      needsEnsure: (state, port) => myOps(state) && (!handHas(state, key) || me(state).resources[resource] >= port.limits()[resource]),
      ensure: s => {
        ensureHand(s, [key]);
        const stock = me(s.state).resources;
        const limit = s.resourceLimits(0)[resource];
        if (stock[resource] >= limit) stock[resource] = limit - 1;
        return 'Set aside a starter and room to practice converting it.';
      },
    };
  }

  function harvesterSteps(type, name, suffix = '', clickHex = false) {
    const site = state => productionSite(state, type);
    const built = state => Boolean(harvester(state, type));
    const build = scanButton(/Harvester/);
    const choosing = () => scanOpen() && Boolean(build());
    return [
      { id: `harvester-aim${suffix}`, title: `Build on ${name}`, rule: 'orders', aimAt: site,
        ensure: s => { ensureHand(s, ['construct']); ensureResources(s, s.STRUCTURES.harvester.cost); return 'Supplied: a Construct card and the price of a Harvester.'; },
        needsEnsure: (state, port) => myOps(state) && !built(state) && (!handHas(state, 'construct') || !port.canAfford(port.structures.harvester.cost)),
        text: () => clickHex ? `Click the ringed ${name} hex to open its build options. You can play Construct directly from this menu.` : `Hover over Construct, then drag it onto the ringed ${name} hex.`,
        show: state => ({ spotlight: [hand('construct')(state), hexAt(site(state)), $('#resource-grid')], ghost: clickHex ? null : { from: hand('construct')(state), to: hexAt(site(state)) }, callouts: [{ el: hexAt(site(state)), label: `+2 ${name} every round` }, { el: $('#resource-grid'), label: 'Costs 1 Matter, 1 Energy, 1 Data', side: 'left' }] }),
        anchor: state => clickHex ? scanBuildOrder() || hexAt(site(state)) : hand('construct')(state), marks: state => [hexAt(site(state))],
        done: state => built(state) || choosing() },
      { id: `harvester-build${suffix}`, title: 'Build a Harvester', rule: 'building',
        fallback: state => !built(state) && !choosing(),
        text: () => `Choose Build Harvester. This hex will produce 2 ${name} at the start of each round.`,
        show: () => ({ callouts: [{ el: build(), label: 'This one' }] }),
        anchor: build, done: built },
    ];
  }

  function commission(id, type, name, count = 1) {
    const button = () => scanOpen()
      ? $(`#sector-popover .commission-unit[aria-label^="Commission ${name}"]:not([disabled])`)
      : null;
    const unit = count === 2 ? `your second ${name}` : type === 'explorer' ? 'an Archaeologist' : `a ${name}`;
    const purpose = type === 'explorer' ? ' Archaeologists find relics, which give you powerful cards to add to your deck. Let’s see how.' : '';
    const done = state => unitCount(state, type) >= count;
    return {
      id, title: `Commission ${unit}`, rule: 'building', aimAt: yard,
      needsEnsure: (state, port) => myOps(state) && (!yard(state) || !port.canAfford(port.ships[type].cost)),
      ensure: s => {
        const suppliedYard = !yard(s.state);
        if (suppliedYard) ensureShipyard(s);
        ensureResources(s, s.SHIP_STATS[type].cost);
        return `Supplied: ${suppliedYard ? 'a Shipyard, ' : ''}the price of ${unit}.`;
      },
      text: state => (!handHas(state, 'construct') ? drawNextRound(state)
        : button() ? `Choose ${name} under Commission.`
        : scanBuildOrder() ? 'Choose Build in the Sector Scan to play a Construct card from your hand.'
        : 'Click the Shipyard hex to open its Sector Scan.') + purpose,
      anchor: state => button() || scanBuildOrder() || (handHas(state, 'construct') ? hexAt(yard(state)) : passForDraw(state)),
      done,
    };
  }

  function settlerDestination(state) {
    const from = unitsAt(state, 'settler')[0], center = targetWorld(state)?.center;
    if (!state.moveSource || !from || !center) return from;
    return $$('.hex.target, .hex.cf-drop-target').map(el => el.dataset.coord)
      .filter(coord => distance(from, coord) === 1 && distance(coord, center) < distance(from, center))
      .sort()[0];
  }

  function showcaseMarketCard(s, key) {
    const { market, marketDecks } = s.state;
    if (market.some(card => card.key === key)) return;
    const tier = s.marketTier(key), deck = marketDecks[tier];
    const index = deck?.findIndex(card => card.key === key) ?? -1;
    const seat = market.findIndex(card => s.marketTier(card.key) === tier);
    if (index >= 0 && seat >= 0) [deck[index], market[seat]] = [market[seat], deck[index]];
  }

  const marketCard = key => state => $(
    `[data-buy-market="${state.market.findIndex(card => card.key === key)}"]:not([disabled])`
  );

  const CODEX = 'ascendancyCodex';
  const ownsCodex = state => allCards(me(state)).some(card => card.key === CODEX);
  const codex = state => globalThis.galacticReachGuide.firstShown(
    `[data-buy-market="${state.market.findIndex(card => card.key === CODEX)}"]`
  );
  const marketHandle = () => globalThis.galacticReachGuide.firstShown('#market-handle', '.console-tab[data-tab="market"]', '[data-drawer="supply"][data-supply="market"]');

  const closeMarket = () => globalThis.galacticReachGuide.firstShown('#market-handle[aria-expanded="true"]');

  const archivesReady = state => {
    const player = me(state);
    return Boolean(handHas(state, 'livingArchives')) && (player.deck.some(card => card.key === 'probe') ||
      player.deck.length < 2 && player.discard.some(card => card.key === 'probe'));
  };

  // Choose a reproducible order within the active draw pile. The engine still exhausts
  // the deck, shuffles discard when necessary, and moves each drawn card into the hand.
  function arrangeDraw(state, player, count, source) {
    let wanted = [], afterDraw = null;
    const step = progress.stepId;
    if (source === 'archives' && step === 'draw-probe') wanted = ['probe', 'move'];
    if (source === 'archives' && step === 'settler-archives') wanted = ['move', 'move'];
    if (source === 'round') {
      if (state.round === 1) wanted = ['livingArchives', 'construct', 'construct', 'move', 'move'];
      else if (['finish-buy', 'codex-market', 'codex-price', 'play-module'].includes(step)) wanted = ['capacityModule', 'construct', 'move'];
      else if (step === 'draw-probe' && allCards(player).some(card => card.key === 'livingArchives')) {
        wanted = ['livingArchives', 'move'];
        afterDraw = 'probe';
      } else {
        wanted = ['colonize', 'probe', 'move', 'move', 'construct', 'construct'];
        if (step === 'colonize-draw') afterDraw = 'livingArchives';
      }
    }
    if (!wanted.length) return;
    const pool = [...player.deck].reverse();
    const delayed = pool.length > count && afterDraw ? pool.findIndex(card => card.key === afterDraw) : -1;
    const next = delayed < 0 ? [] : pool.splice(delayed, 1);
    const inHand = player.hand.map(card => card.key);
    const first = [];
    for (const key of wanted) {
      const already = inHand.indexOf(key);
      if (already >= 0) { inHand.splice(already, 1); continue; }
      const at = pool.findIndex(card => card.key === key);
      if (at >= 0) first.push(...pool.splice(at, 1));
    }
    const ordered = [...first, ...pool];
    ordered.splice(count, 0, ...next);
    player.deck = ordered.reverse();
  }

  const isBasicMove = card => card?.key === 'move' && card.starter && !card.upgraded && card.level !== 3;

  function stagePortalLesson(s) {
    const { state } = s;
    const emptySpace = coord => !state.fleets[coord] && !state.planets[coord];
    for (const [entry, exit] of Object.entries(state.portalLinks)) {
      if (!emptySpace(entry) || !emptySpace(exit)) continue;
      const start = s.reachableFrom(entry, 0, 1, true, { fleet: 1, settler: 0, explorer: 0 })
        .find(coord => !s.portalExit(coord) && emptySpace(coord));
      if (!start) continue;
      state.tutorialPortal = { start, entry, exit };
      s.ensureFleet(start, 0).fleet = 1;
      const hand = me(state).hand;
      const missing = Math.max(0, 2 - hand.filter(isBasicMove).length);
      for (let i = 0; i < missing; i++) hand.push(s.makeCard('move', true));
      const supply = missing === 2 ? ' and two Move cards' : missing === 1 ? ' and a Move card' : '';
      return `Tutorial supply: a Destroyer beside the portal${supply}.`;
    }
  }

  function portalMove(crossing) {
    const source = state => state.tutorialPortal?.[crossing ? 'entry' : 'start'];
    const target = state => state.tutorialPortal?.[crossing ? 'exit' : 'entry'];
    const cue = state => globalThis.galacticReachGuide.handCard(me(state).hand.find(isBasicMove)?.id || '');
    const crossingText = 'Choose the matching exit across the board or use Cross portal in the Sector Scan. Crossing uses both of your Destroyer’s 2 movement and costs no resources.';
    return {
      id: crossing ? 'portal-cross' : 'portal-approach',
      title: crossing ? 'Cross the portal' : 'Move onto a portal entrance',
      rule: 'corner-portals', movement: true, moves: 'fleet', orderCorner: '[data-order-card]',
      portalMove: { source, target },
      aimAt: state => state.moveSource ? target(state) : source(state),
      aimText: state => state.moveSource ? (crossing ? crossingText : 'Choose the ringed portal entrance to move onto it.') : null,
      text: state => crossing
        ? state.moveSource ? crossingText : 'Play another Move on the Destroyer at the entrance. This Move takes you through the portal to the matching exit across the board.'
        : 'The portal links opposite corners of the board. A regular Destroyer can move 2, and crossing costs 2. Play a Move on the practice Destroyer and choose the ringed entrance beside it. You’ll cross on your next turn.',
      anchor: state => cue(state) || passForDraw(state),
      marks: state => [hexAt(state.moveSource ? target(state) : source(state))],
      show: state => ({
        ghost: state.moveSource ? null : { from: cue(state), to: hexAt(source(state)) },
        callouts: [
          { el: hexAt(source(state)), label: crossing ? 'Your Destroyer at the entrance' : 'Your practice Destroyer' },
          { el: hexAt(target(state)), label: crossing ? 'Paired exit' : 'Portal entrance' },
        ],
      }),
      done: state => Boolean(target(state) && state.fleets[target(state)]?.[0]?.fleet),
    };
  }

  const LESSONS = [
    { id: 'briefing', title: 'Game Overview', steps: [
      { id: 'briefing', title: 'Welcome to Heirs Ad Astra', rule: 'victory', info: true,
        prepare: s => {
          onlyHand(s, ['move', 'move', 'construct', 'construct', 'construct']);
          const { deck, discard } = me(s.state);
          const extraMove = deck.findIndex(card => card.key === 'move');
          if (extraMove >= 0 && !discard.some(card => card.key === 'move')) discard.push(...deck.splice(extraMove, 1));
          ensureResources(s, { data: 2, biomass: 2 });
        },
        text: state => {
          const goal = state.victoryTarget || 30;
          return [
            'Your goal is to earn **Prestige (victory points)**. To do that, you’ll harvest resources like in Catan, build your deck like in Dune: Imperium, and gradually explore the solar system as you compete with your opponents.',
            'You can earn Prestige by founding Colonies, excavating relics (we’ll explain what those are later), winning decisive battles with your Destroyers, or getting cards that award Prestige directly. It’s all tracked in the Prestige tracker in the upper left.',
            `Aim for **${goal} Prestige**. At the end of a round, if anyone has reached ${goal}, the highest score wins.`,
          ].join('\n\n');
        },
        show: () => ({ spotlight: [$('#prestige-track')] }) },
      { id: 'rival-colonies', title: 'Your Colony', rule: 'shared-board', info: true, dockCorner: 'right',
        text: () => 'This is your starting Colony. The other three starting Colonies belong to your opponents. From here, you’ll build up your home world and send ships out into the solar system.',
        show: state => ({
          spotlight: [...homeHexes(state), ...rivalWorldHexes(state)],
          callouts: [{ el: hexAt(colony(state)), label: 'Your Colony' }],
        }),
        marks: state => [...homeHexes(state), ...rivalWorldHexes(state)] },
      { id: 'action-turns', title: 'Overall structure of the game', rule: 'round', info: true, showTurnControls: true,
        text: () => [
          'The game is broken down into rounds. Within each round, players take turns in **Operations**. You can play cards on your turn, then choose **End turn** to let the next player go. You keep your unused cards for another turn that round.',
          'When you’re done with Operations for the round, choose **End round & buy** to shop for better cards. Other players can keep taking turns after you finish buying. Once everyone finishes Buy, the round ends.',
        ].join('\n\n'),
        anchor: () => globalThis.galacticReachGuide.firstShown('#board-primary[data-target="pass-button"]', '#pass-button'),
        show: () => ({ spotlight: [
          $('#tutorial-end-turn'),
          globalThis.galacticReachGuide.firstShown('#board-primary[data-target="pass-button"]', '#pass-button'),
        ] }) },
      { id: 'opening-cards', title: 'Your cards and resources', rule: 'player-mat', info: true, noPulse: true,
        text: () => 'You’ll do most things by playing cards from your hand at the bottom of the board. To build something, you’ll play a **Construct** card and pay its resource cost.\n\nThe colors on the planet hexes match the four resources on your tracker (the box on the right). It shows how much **Matter, Energy, Life, and Data** you have. We’ll look at the details of the resource tracker later.',
        anchor: hand('construct'),
        show: state => ({ spotlight: [$('#hand-row'), $('#resource-grid'), ...homeHexes(state)] }) },
      { id: 'opening-build', title: 'What you can build', rule: 'building', info: true,
        text: () => 'The building and unit legend tells you what you can build. **Colonies** give you a foothold on new worlds. **Harvesters** produce more resources. **Shipyards** let you build units.\n\nSend **Settlers** to found new Colonies, **Archaeologists** to find and excavate relics, and **Destroyers** to fight battles.',
        show: () => ({ spotlight: [$('#map-legend-corner')] }) },
      { id: 'opening-market', title: 'Buy new cards', rule: 'buy', info: true, noPulse: true,
        text: () => 'You can also spend your resources to improve your deck. When you draw the cards you bought in later rounds, they give you more ways to build, explore, and earn Prestige.\n\nClick **Market** now if you’d like a look. We’ll explain how it works later.',
        anchor: () => globalThis.galacticReachGuide.firstShown('#max-bank-nav [data-card-bank="market"]') || marketHandle() },
      { id: 'turn-sun', title: 'The bouncing sun', rule: 'shared-board', info: true, demonstrateSun: true,
        text: () => 'The sun in the top-right bounces to get your attention when it’s your turn. We made it extra bouncy for Willem’s ADHD. It settles after your first click or tap.',
        show: () => ({ spotlight: [$('.turn-star')] }) },
      { id: 'overview-complete', title: 'Game overview complete', rule: 'learn-to-play', info: true,
        text: () => 'You’ve seen how the game fits together. The next lessons show you how to play step by step, starting with resources.' },
    ] },
    { id: 'resources', title: 'Resources', steps: [
      { id: 'mat', title: 'Read the resource tracker', rule: 'player-mat', info: true,
        text: state => `On your Matter ${dials() ? 'dial' : 'track'}, you have ${me(state).resources.matter} stored. Filled spaces show what you have. Outlines show next round’s production. Faint spaces show room left. ${dials() ? 'An X marks production that won’t fit.' : 'Production beyond your limit is lost.'} You’ll expand storage later. To trade with the bank, drag or click from the resource you’ll give to the one you want. The rate is 4 for 1.`,
        show: () => ({ spotlight: [$('#resource-grid')] }) },
      conversionStep('first-construct', 'move', 'energy',
        'Convert a starter card to get resources right away. Only level I starter cards can be converted this way. Hover over the marked Move card, then drag it onto your resource tracker for 1 Energy.'),
      conversionStep('convert-second-move', 'move', 'energy',
        'Hover over your second Move card and click Convert in its upper-left corner for 1 more Energy.'),
      conversionStep('convert-construct', 'construct', 'matter',
        'Hover over the marked Construct and convert it for 1 Matter. Keep your other two Constructs to build.', lastHand('construct')),
    ] },
    { id: 'orders', title: 'Building', steps: [
      { id: 'home', title: 'Produce more resources', rule: 'resources', info: true,
        text: () => 'At the start of each round, a Colony or Shipyard produces 1 of its hex’s resource. A Harvester produces 2. You don’t produce Data yet, so build on Data first, then Life.',
        show: state => ({ spotlight: homeHexes(state), callouts: [{ el: hexAt(colony(state)), label: 'Your Colony makes Matter' }] }),
        anchor: state => hexAt(colony(state)) },
      ...harvesterSteps('data', 'Data'),
      ...harvesterSteps('biomass', 'Life', '-life', true),
    ] },
    { id: 'round', title: 'The round', steps: [
      { id: 'convert-rest', title: 'Convert first', rule: 'resources',
        text: () => 'Hover over the marked card and choose Convert. Unused cards go to discard at round end.',
        // One card at a time: its convert corner is lit and the ghost goes to that resource's row.
        show: (state, port) => { const next = nextConvert(state, port); return { ghost: next.el && next.row ? { from: next.el, to: next.row } : null, callouts: [{ el: $('#hand-row'), label: 'Discarded at round end if unused' }] }; },
        anchor: (state, port) => nextConvert(state, port).corner,
        // Done when nothing convertible is left, or when converting would only waste resources at their limit.
        done: (state, base, port) => !worthConverting(state, port).length },
      { id: 'opening-buy', title: 'Your first Buy phase', rule: 'round', buy: true, info: true,
        text: state => me(state).hand.length
          ? 'You’ve built both Harvesters. When you’re done with Operations, choose End round & buy. Any level I starters still in your hand turn into resources you can spend right away.'
          : 'You’ve played or converted every card in your hand. The game switches you from Operations to Buy automatically when you run out of cards. If you pass with level I starters left in your hand, they turn into resources you can spend in Buy.',
        show: () => ({ spotlight: [$('.phase-stepper')] }) },
      { id: 'buy-overview-market', title: 'The market rows', rule: 'market-tiers', buy: true, info: true,
        text: () => 'The market has Breakthroughs, Enhancements, and Utilities rows. Each row has its own deck. The six Utilities either draw two cards or give you a 2:1 bank trade. A bought slot refills from its own row. Ordinary purchases go to discard. Military cards go into your military deck.',
        show: () => ({ spotlight: [$('#market-row'), ...$$('.market-tier-labels > span')] }) },
      { id: 'buy-overview-upgrades', title: 'Starter cards and upgrades', rule: 'buy', buy: true, info: true,
        text: () => 'You can buy another Move I for 2 Energy or Construct I for 2 Matter. The upgrades strengthen the Move and Construct cards you already own. Pay 2 of one resource to upgrade a level I starter to level II, or 3 of one resource to reach level III. Upgraded starters can no longer convert.',
        show: () => ({ spotlight: $$('[data-starter-offer], [data-upgrade-offer]') }) },
      { id: 'buy-overview-capacity', title: 'Capacity Modules', rule: 'capacity-module', buy: true, info: true,
        text: () => 'Buy a Capacity Module for one of each resource. Once you draw and play it, you can split four storage points among your resource limits.',
        show: () => ({ spotlight: [$('[data-capacity-offer]')] }) },
      { id: 'buy-overview-trash', title: 'The Trash pile', rule: 'buy', buy: true, info: true,
        text: () => 'Pay 3 of the same resource to permanently remove an eligible card from your hand, discard, or In play. The card must have been in one of those piles when Buy began. This can help you draw your stronger cards more often.',
        show: () => ({ spotlight: [$('[data-trash-pile]') || $('#open-trash')] }) },
      { id: 'first-archives', title: 'Buy Living Archives', rule: 'buy', buy: true,
        prepare: s => {
          showcaseMarketCard(s, 'livingArchives');
          ensureResources(s, { matter: 1, biomass: 2 });
          return 'Supplied: Living Archives in the market and resources to buy it.';
        },
        text: state => myBuy(state) ? 'Buy Living Archives for 1 Matter and 2 Life. It goes into discard. Once drawn, it lets you draw two more cards.' : 'Choose End round & buy to shop for Living Archives.',
        anchor: state => myBuy(state) ? $(`[data-buy-market="${state.market.findIndex(card => card.key === 'livingArchives')}"]:not([disabled])`) : globalThis.galacticReachGuide.turnButton(),
        start: state => ({ round: state.round }),
        done: (state, base) => allCards(me(state)).some(card => card.key === 'livingArchives') || state.round > base.round },
      // An empty hand passes by itself (the table says so), so this step is usually already in Buy.
      // Cards kept back (their resource full) still need End round & buy.
      { id: 'buy-empty', buy: true, title: 'Finish Buy', rule: 'buy',
        text: state => !myBuy(state) ? 'When you are done, choose End round & buy. Buy finishes automatically when nothing is affordable.'
          : `${me(state).hand.length?'':'No cards left, so the table passed you to Buy. '}Buy cards or upgrades you can afford, or choose Finish Buy. With no purchase or useful funding choice left, Buy finishes automatically.`,
        show: state => !myBuy(state) ? { spotlight: [$('#hand-row'), globalThis.galacticReachGuide.turnButton()], callouts: [{ el: $('#hand-row'), label: 'Left in hand = discarded at round end' }, { el: globalThis.galacticReachGuide.turnButton(), label: 'Ends your turns this round', side: 'left' }] }
          : { callouts: [...(me(state).hand.length ? [] : [{ el: autoPassNotice(), label: 'Passed for you: no cards left', side: autoPassNotice()?.closest('#game-log') ? 'right' : undefined }]), { el: $('#market-row'), label: 'The market: buy cards here', side: 'left' }, { el: globalThis.galacticReachGuide.turnButton(), label: 'Finish Buy', side: 'left' }] },
        anchor: () => globalThis.galacticReachGuide.turnButton(), start: state => ({ round: state.round }), done: (state, base) => state.round > base.round },
      { id: 'deck', title: 'A new round', rule: 'cleanup-draw', info: true, wait: state => !myOps(state),
        text: () => 'After everyone finished Buy, each player discarded unused and played cards and drew five. Your buildings produce at the start of the new round. You keep the resources you already stored.',
        show: state => ({ spotlight: [$('#hand-row'), $('#deck-button'), $('#discard-button'), $('#resource-grid')], callouts: [{ el: $('#hand-row'), label: 'New hand of 5' }, { el: $('#deck-button'), label: 'Cards left to draw' }, { el: $('#discard-button'), label: 'Last round’s cards', side: 'left' }, ...(harvester(state) ? [{ el: matStock('data'), label: '+2 Data from the Harvester', side: 'left' }] : [])] }),
        anchor: () => $('#deck-button') },
    ] },
    { id: 'units', title: 'Ships', steps: [
      { id: 'shipyard-aim', title: 'Build a Shipyard', rule: 'building', orderCorner: '[data-order-card]', aimAt: state => shipyardSite(state), marks: state => [hexAt(shipyardSite(state))],
        prepare: s => {
          const yardCost = s.STRUCTURES.starbase.cost, settlerCost = s.SHIP_STATS.settler.cost;
          ensureResources(s, Object.fromEntries(RES.map(resource => [resource, (yardCost[resource] || 0) + (settlerCost[resource] || 0)])));
          return 'Supplied: resources for a Shipyard and a Settler.';
        },
        ensure: s => { if (yard(s.state)) return false; ensureHand(s, ['construct']); ensureResources(s, s.STRUCTURES.starbase.cost); return 'Supplied: the cards and resources for a Shipyard.'; },
        needsEnsure: (state, port) => !yard(state) && (!handHas(state, 'construct') || !port.canAfford(port.structures.starbase.cost)),
        text: () => 'To play Construct, hover over the card and choose Use order. Then click the ringed hex for your Shipyard.',
        show: state => ({ spotlight: [hand('construct')(state), hexAt(shipyardSite(state))], callouts: [{ el: hexAt(shipyardSite(state)), label: 'Shipyard here' }] }),
        anchor: hand('construct'), done: state => Boolean(yard(state)) || (scanOpen() && Boolean(scanButton(/Shipyard/)())) },
      { id: 'shipyard-build', title: 'Build a Shipyard', rule: 'building',
        // Closed the Sector Scan, or built something else instead: go back to choosing the hex.
        fallback: state => !yard(state) && !(scanOpen() && scanButton(/Shipyard/)()),
        text: () => 'Choose Build Shipyard.',
        show: () => ({ callouts: [{ el: scanButton(/Shipyard/)(), label: 'This one' }] }),
        anchor: scanButton(/Shipyard/), done: state => Boolean(yard(state)) },
      { id: 'settler-site', title: 'Open your Shipyard', rule: 'building', closeScan: true,
        text: () => 'Click your Shipyard hex to open its Sector Scan. You’ll commission a Settler here.',
        anchor: state => hexAt(yard(state)), marks: state => [hexAt(yard(state))],
        done: state => unitCount(state, 'settler') > 0 || !yard(state) || (scanOpen() && state.selected === yard(state)) },
      commission('settler', 'settler', 'Settler'),
    ] },
    { id: 'colonies', title: 'Colonies', steps: [
      commission('colony-settler', 'settler', 'Settler'),
      { id: 'settler-archives', title: 'Draw two more cards', rule: 'gaining-cards', orderCorner: '[data-order-card]',
        text: () => 'Play Living Archives to draw two cards. This practice draw gives you a third Move card for the voyage.',
        anchor: hand('livingArchives'), done: state => !handHas(state, 'livingArchives') },
      { id: 'settler-briefing', title: 'Head for a new world', rule: 'operations-actions', info: true,
        text: () => 'A Colony can only be founded on the center hex of a planet. Start toward the marked center with your three Move cards.\n\nMoving takes the whole turn. Play your Move before playing any other cards or offering a trade. Your turn ends when the move is complete.',
        show: state => ({ spotlight: [hexAt(unitsAt(state, 'settler')[0]), hexAt(targetWorld(state)?.center)] }),
        marks: state => [hexAt(targetWorld(state)?.center)] },
      { id: 'settler-center', title: 'Fly toward the planet center', rule: 'movement', movement: true, moves: 'settler',
        orderCorner: '[data-order-card]', aimAt: settlerDestination,
        text: () => 'Play a Move on your Settler, then choose the marked hex. Use your remaining Move cards to get as close to the planet center as you can.',
        anchor: state => state.moveSource ? hexAt(settlerDestination(state)) : hand('move')(state),
        show: state => ({ ghost: state.moveSource ? null : { from: hand('move')(state), to: hexAt(unitsAt(state, 'settler')[0]) } }),
        marks: state => state.moveSource ? [hexAt(settlerDestination(state))] : [],
        done: state => !state.pendingMove && (!handHas(state, 'move') || unitsAt(state, 'settler').includes(targetWorld(state)?.center)) },
      { id: 'settler-jump', title: 'Fast-forward the voyage', rule: 'movement', info: true, buy: true,
        text: state => unitsAt(state, 'settler').includes(targetWorld(state)?.center)
          ? 'Your Settler has reached the planet center.'
          : 'For this tutorial, choose Next to teleport your Settler to the center. In a regular game, you’d keep playing Moves on consecutive Operations turns to get there.',
        show: state => ({ spotlight: [hexAt(unitsAt(state, 'settler')[0]), hexAt(targetWorld(state)?.center)] }),
        marks: state => [hexAt(targetWorld(state)?.center)] },
      { id: 'colonize-draw', title: 'Draw your Colonize card', rule: 'gaining-cards', buy: true,
        prepare: s => {
          const from = unitsAt(s.state, 'settler')[0], center = targetWorld(s.state)?.center;
          if (!from || !center || from === center) return;
          s.state.fleets[from][0].settler -= 1;
          s.ensureFleet(center, 0).settler += 1;
          return 'Tutorial fast-forward: your Settler is now on the planet center.';
        },
        text: state => `Your Settler is at the center. Commissioning it added Colonize to discard. ${drawNextRound(state)} You’ll draw Colonize and can found the Colony right away.`,
        anchor: passForDraw, done: state => Boolean(handHas(state, 'colonize')) || coloniesOf(state) > 1 },
      { id: 'colonize', title: 'Found a Colony', rule: 'orders', aimAt: state => targetWorld(state)?.center,
        ensure: s => { ensureResources(s, { biomass: s.COLONY_LIFE_COST }); return `Supplied: ${s.COLONY_LIFE_COST} Life for founding a Colony.`; },
        needsEnsure: (state, port) => myOps(state) && me(state).resources.biomass < port.colonyCost,
        start: state => ({ colonies: coloniesOf(state) }),
        text: (state, port) => !handHas(state, 'colonize') ? `Draw your Colonize card before founding a Colony. ${drawNextRound(state)}` : scanButton(/Found Colony/)() ? `Choose Found Colony for ${port.colonyCost} Life. You gain 3 Prestige. Founding uses up the Settler and trashes Colonize.` : `Drag Colonize onto your Settler and choose Found Colony for ${port.colonyCost} Life. Founding uses up the Settler and trashes Colonize.`,
        show: state => ({ ghost: scanOpen() ? null : { from: hand('colonize')(state), to: hexAt(targetWorld(state)?.center) }, callouts: [{ el: scanButton(/Found Colony/)() || hexAt(targetWorld(state)?.center), label: scanOpen() ? 'This one' : 'Your Settler' }] }),
        anchor: state => scanButton(/Found Colony/)() || hand('colonize')(state) || passForDraw(state), done: (state, base) => coloniesOf(state) > base.colonies },
      { id: 'colony-founded', title: 'Your new Colony', rule: 'colonies', info: true, buy: true,
        text: () => 'Now that you’ve founded a Colony, you gained three more Prestige. You can now build on this planet as well.',
        show: state => ({ spotlight: [$('#prestige-track'), ...planetHexes(state, Object.keys(state.planets).find(coord => coord !== colony(state) && state.planets[coord].owner === 0 && state.planets[coord].hasColony))] }) },
    ] },
    { id: 'movement', title: 'Archaeologists', steps: [
      commission('explorer', 'explorer', 'Archaeologist'),
      { id: 'move-explorer', title: 'Archaeologists fly alone', rule: 'movement', movement: true, aimAt: state => state.moveSource ? state.reachable?.find(coord => coord !== state.moveSource) : unitsAt(state, 'explorer')[0], moves: 'explorer',
        start: state => ({ explorers: unitsAt(state, 'explorer').join('|') }),
        text: state => handHas(state, 'move') ? 'Drag a Move card onto the Archaeologist. Archaeologists travel separately and can fly up to 3 hexes.' : drawNextRound(state),
        show: state => ({ ghost: state.moveSource ? null : { from: hand('move')(state), to: hexAt(unitsAt(state, 'explorer')[0]) }, callouts: [{ el: hexAt(unitsAt(state, 'explorer')[0]), label: 'Archaeologist' }] }),
        anchor: state => hand('move')(state) || passForDraw(state), done: (state, base) => unitsAt(state, 'explorer').join('|') !== base.explorers },
    ] },
    { id: 'relics', title: 'Relics', steps: [
      commission('relic-archaeologist', 'explorer', 'Archaeologist'),
      { id: 'draw-probe', title: 'Draw Probe / Excavate', rule: 'gaining-cards', buy: true,
        text: state => archivesReady(state) && myOps(state)
          ? 'Commissioning your Archaeologist added Probe / Excavate to your discard pile. Play Living Archives to draw two cards and look for Probe / Excavate.'
          : `Commissioning your Archaeologist added Probe / Excavate to your discard pile. ${drawNextRound(state)}`,
        orderCorner: '[data-order-card]',
        anchor: state => myOps(state) && archivesReady(state) ? hand('livingArchives')(state) : passForDraw(state),
        done: state => Boolean(handHas(state, 'probe')) || me(state).relicsExcavated > 0 },
      { id: 'probe-drawn', title: 'Your Archaeologist’s card', rule: 'gaining-cards', info: true,
        text: () => 'Commissioning your Archaeologist added Probe / Excavate to your deck. Play this card as Probe to locate the nearest hidden relic.',
        anchor: hand('probe') },
      { id: 'probe', title: 'Probe for a relic', rule: 'movement', orderCorner: '[data-order-mode="probe"]', aimAt: state => unitsAt(state, 'explorer')[0], wait: state => !myOps(state),
        text: state => handHas(state, 'probe') ? 'Drag the Probe / Excavate card onto your Archaeologist and choose Probe. It finds the nearest hidden relic. The card stays in play until cleanup.' : drawNextRound(state),
        show: state => ({ ghost: { from: hand('probe')(state), to: hexAt(unitsAt(state, 'explorer')[0]) }, callouts: [{ el: hexAt(unitsAt(state, 'explorer')[0]), label: 'Archaeologist' }] }),
        anchor: state => hand('probe')(state) || passForDraw(state), done: (state, base, port) => Boolean(knownRelic(state, port)) },
      { id: 'located-relic', title: 'A relic signal', rule: 'excavation', info: true,
        text: () => 'Excavating a relic gives you a powerful card that goes into your discard pile and becomes part of your deck. First, move your Archaeologist to the marked relic hex.',
        show: (state, port) => ({ spotlight: [hexAt(knownRelic(state, port))] }),
        marks: (state, port) => [hexAt(knownRelic(state, port))] },
      { id: 'reach-relic', title: 'Fly to the relic', rule: 'excavation', movement: true, moves: 'explorer', aimAt: (state, port) => {
          if (!state.moveSource) return unitsAt(state, 'explorer')[0];
          const relic = knownRelic(state, port);
          return relic && [...(state.reachable || [])].sort((a, b) => distance(a, relic) - distance(b, relic))[0];
        },
        text: state => handHas(state, 'move') ? 'Fly your Archaeologist onto the ◈ with a Move card. Far away? Get close, then use another.' : drawNextRound(state),
        show: (state, port) => ({ ghost: state.moveSource ? null : { from: hand('move')(state), to: hexAt(unitsAt(state, 'explorer')[0]) }, callouts: [{ el: hexAt(knownRelic(state, port)), label: '◈ the relic' }] }),
        anchor: (state, port) => (myOps(state) ? hand('move')(state) : null) || passForDraw(state),
        done: (state, base, port) => { const site = knownRelic(state, port); return !site || unitsAt(state, 'explorer').includes(site); } },
      { id: 'excavate', title: 'Excavate', rule: 'excavation', aimAt: state => unitsAt(state, 'explorer')[0],
        ensure: s => { ensureResources(s, s.EXCAVATION_COST); return `Supplied: the excavation cost (${costText(s.EXCAVATION_COST)}).`; },
        needsEnsure: (state, port) => myOps(state) && handHas(state, 'probe') && !port.canAfford(port.excavationCost),
        text: (state, port) => !handHas(state, 'probe')
          ? `Probe / Excavate stays in play after you Probe. You need to draw it again to Excavate. ${drawNextRound(state)}`
          : `Drag Probe / Excavate onto your Archaeologist on the ◈ and choose Excavate (${costText(port.excavationCost)}). Excavating uses up the Archaeologist and trashes this card.`,
        show: state => handHas(state, 'probe') ? { ghost: { from: hand('probe')(state), to: hexAt(unitsAt(state, 'explorer')[0]) }, callouts: [{ el: hexAt(unitsAt(state, 'explorer')[0]), label: 'Archaeologist on the ◈' }] } : null,
        anchor: state => scanButton(/Excavate/)() || hand('probe')(state) || passForDraw(state),
        done: state => me(state).relicsExcavated > 0 || state.actionMode === 'excavate' },
      { id: 'choose-relic', title: 'Choose a relic card', rule: 'alien-relics',
        // Cancelled Excavate (or never chose a card): go back and play it again.
        fallback: state => me(state).relicsExcavated === 0 && state.actionMode !== 'excavate',
        text: () => 'Point at a relic to read it. Double-click one to put it in your discard pile and gain 2 Prestige. Finishing uses up your Archaeologist and trashes Probe / Excavate.',
        show: () => ({ callouts: [{ el: $('[data-excavate-relic]:not([aria-disabled="true"])'), label: 'Double-click one' }] }),
        anchor: () => $('[data-excavate-relic]:not([aria-disabled="true"])') || $('#relic-row'), done: state => me(state).relicsExcavated > 0 },
    ] },
    { id: 'buy', title: 'Your Buy turn', steps: [
      { id: 'pass-buy', buy: true, title: 'Start your Buy turn', rule: 'buy',
        prepare: s => { setResources(s, { matter: 4, energy: 4, biomass: 4, data: 4 }); return 'Supplied: 4 of each resource to spend in the market.'; },
        text: () => 'The tutorial filled your mat. Choose End round & buy to shop.',
        show: state => ({ callouts: [{ el: passForDraw(state), label: 'End round & buy', side: 'left' }, { el: $('#resource-grid'), label: '4 of each', side: 'left' }] }),
        anchor: passForDraw, done: state => myBuy(state) },
      { id: 'buy-card', buy: true, title: 'Buy Clearing House', rule: 'exchange-orders',
        prepare: s => showcaseMarketCard(s, 'clearingHouse'),
        ensure: s => ensureResources(s, { energy: 1, data: 2 }),
        needsEnsure: (state, port) => myBuy(state) && !port.canAfford(port.purchaseCost('clearingHouse')),
        start: state => ({ copies: allCards(me(state)).filter(card => card.key === 'clearingHouse').length }),
        text: state => !myBuy(state) ? 'Choose End round & buy to return to the market and buy Clearing House.' : 'Buy Clearing House for 1 Energy and 2 Data. Play it after you draw it and choose a resource. You can give 2 of that resource for 1 of another at the bank until your Buy turn ends. For example, trade 2 Energy for 1 Data each time. The Utilities row has only draw-two cards and 2:1 bank trade cards.',
        show: state => ({ spotlight: [$('#market-row'), ...$$('.market-tier-labels > span')], callouts: [{ el: marketCard('clearingHouse')(state), label: 'Clearing House' }] }),
        anchor: state => myBuy(state) ? marketCard('clearingHouse')(state) : passForDraw(state),
        done: (state, base) => allCards(me(state)).filter(card => card.key === 'clearingHouse').length > base.copies },
      { id: 'upgrade', buy: true, title: 'Upgrade a starter', rule: 'buy',
        ensure: s => { ensureResources(s, { energy: 2 }); return 'Supplied: 2 Energy.'; },
        needsEnsure: state => myBuy(state) && !RES.some(r => me(state).resources[r] >= 2),
        start: state => ({ upgraded: upgradedCount(me(state)) }),
        dialogs: { '#upgrade-dialog': 'Choose the resource to spend. Pick a pile if prompted, then upgrade one card.' },
        text: () => 'Upgrade a starter card: choose Move II and pay 2 of one resource.',
        show: () => ({ callouts: [{ el: $('[data-upgrade-offer]:not([disabled])'), label: 'Stronger card. Can’t be converted.' }] }),
        anchor: () => $('[data-upgrade-offer]:not([disabled])'), done: (state, base) => upgradedCount(me(state)) > base.upgraded },
      { id: 'capacity', title: 'A Capacity Module', buy: true, rule: 'capacity-module',
        ensure: s => { ensureResources(s, { matter: 1, energy: 1, biomass: 1, data: 1 }); return 'Supplied: 1 of each resource.'; },
        needsEnsure: (state, port) => myBuy(state) && !port.canBuyCapacity(),
        start: state => ({ modules: modules(me(state)) }),
        text: () => 'Buy a Capacity Module card. Played later, it raises your limits.',
        show: () => ({ callouts: [{ el: $('[data-capacity-offer]'), label: 'Raises limits by 4' }, { el: matPart('matter', MAT_PART.limit), label: 'Limit', side: 'left' }] }),
        anchor: () => $('[data-capacity-offer]'), done: (state, base) => modules(me(state)) > base.modules },
      { id: 'finish-buy', buy: true, title: 'Finish Buy', rule: 'round',
        start: state => ({ round: state.round }),
        text: () => 'Choose Finish Buy. After everyone finishes buying, unused and played cards go to discard and each player draws five for the next round.',
        show: () => ({ callouts: [{ el: globalThis.galacticReachGuide.turnButton(), label: 'Finish Buy', side: 'left' }] }),
        anchor: () => globalThis.galacticReachGuide.turnButton(), done: (state, base) => state.round > base.round },
    ] },
    { id: 'capacity', title: 'Capacity', steps: [
      { id: 'capacity-recovery', title: 'Buy a Capacity Module', rule: 'capacity-module', buy: true,
        needsEnsure: (state, port) => myBuy(state) && !port.canBuyCapacity(),
        ensure: s => { ensureResources(s, port.capacityCost()); return 'Supplied: the cost of a Capacity Module.'; },
        text: state => myBuy(state) ? 'Buy a Capacity Module. It will enter your deck.' : 'Choose End round & buy to buy a Capacity Module.',
        anchor: state => myBuy(state) ? $('[data-capacity-offer]') : passForDraw(state),
        done: state => modules(me(state)) > 0 || (me(state).storage || []).length > 0 },
      { id: 'codex-market', title: 'Open the Market', rule: 'market-tiers', wait: state => !myOps(state),
        prepare: s => { showcaseMarketCard(s, CODEX); return 'Tutorial setup: Ascendancy Codex is in the Breakthroughs row.'; },
        text: () => 'Open the Market to see which card you’re saving Data for.',
        anchor: marketHandle, done: state => Boolean(codex(state)) },
      { id: 'codex-price', title: 'Save for Ascendancy Codex', rule: 'storage-allocation', info: true,
        text: () => 'Ascendancy Codex is in the Breakthroughs row. Each time you play it, gain 2 permanent Prestige and draw a card. It costs 2 Energy, 4 Life and 8 Data. Raise your Data limit to 8 now so you can store enough Data to buy it later.',
        show: state => ({ spotlight: [codex(state), matRow('data'), $('.market-tier-labels > span:first-child')] }),
        marks: state => [codex(state)] },
      { id: 'play-module', title: 'Raise your limits', rule: 'storage-allocation', orderCorner: '[data-order-card]', wait: state => !myOps(state),
        dialogs: { '#storage-allocation-dialog': { text: 'Put all 4 points into Data to raise its limit from 4 to 8. Then choose Play Capacity Module.',
          anchor: () => $('#storage-allocation-confirm:not([disabled])') || $('#storage-points-data'), marks: () => [$('#storage-points-data')] } },
        text: state => closeMarket() ? 'Close the Market to reach your Capacity Module.'
          : handHas(state, 'capacityModule') ? 'To play your Capacity Module, choose Use order on the card. It will go into your Storage pile after you raise your Data limit.' : drawNextRound(state),
        show: state => closeMarket() ? null : ({ callouts: [{ el: hand('capacityModule')(state), label: 'Capacity Module' }, { el: $('#storage-pile'), label: 'It ends up here', side: 'left' }] }),
        anchor: state => closeMarket() || hand('capacityModule')(state) || passForDraw(state), done: state => (me(state).storage || []).length > 0 },
      { id: 'codex-buy', title: 'Buy Ascendancy Codex', rule: 'buy', buy: true,
        prepare: s => {
          if (ownsCodex(s.state)) return;
          showcaseMarketCard(s, CODEX);
          ensureResources(s, port.purchaseCost(CODEX));
          return 'Tutorial supply: the resources for Ascendancy Codex.';
        },
        wait: state => !myBuy(state) && !ownsCodex(state),
        text: (state, port) => myBuy(state)
          ? `For this tutorial, we’ve topped up your resources so you can buy Ascendancy Codex. Choose it in the Breakthroughs row to pay ${costText(port.purchaseCost(CODEX))} and put it in your discard pile.`
          : 'For this tutorial, we’ll fill up your Data and supply the rest of the price so you can buy Ascendancy Codex. Choose End round & buy.',
        show: state => myBuy(state) ? { spotlight: [codex(state), $('#resource-grid')] } : null,
        anchor: state => myBuy(state) ? marketCard(CODEX)(state) : passForDraw(state),
        done: ownsCodex },
      { id: 'codex-finish-buy', title: 'Finish Buy', rule: 'buy', buy: true,
        text: () => 'Ascendancy Codex is in your discard pile. When you draw it in a future turn, play it to gain 2 Prestige and draw a card. Choose Finish Buy.',
        anchor: () => globalThis.galacticReachGuide.turnButton(),
        done: state => !myBuy(state) },
    ] },
    { id: 'combat', title: 'Combat', steps: [
      commission('combat-fleet', 'fleet', 'Destroyer'),
      commission('combat-second-fleet', 'fleet', 'Destroyer', 2),
      { id: 'enemy-fleet', title: 'An enemy Destroyer nearby', rule: 'combat', info: true,
        prepare: s => {
          const from = unitsAt(s.state, 'fleet')[0];
          const reach = s.reachableFrom(from, 0, 2, false, { fleet: 2, settler: 0, explorer: 0 });
          const open = reach.filter(c => c !== from && !s.state.fleets[c] && !s.state.planets[c]?.upgrade && !s.state.planets[c]?.hasColony);
          const at = open.find(c => distance(c, from) === 2) || open[0];
          if (at) s.ensureFleet(at, 1).fleet = 1;
        },
        text: () => 'Your two Destroyers will attack the marked enemy Destroyer together. You gain 1 Prestige for destroying every unit in an enemy group that contains a Destroyer, without an escape or retreat. Defeating a lone Settler or Archaeologist earns no Prestige. An Archaeologist can pay 1 Energy to escape to a safe adjacent hex before tactics.',
        show: state => ({ spotlight: [hexAt(unitsAt(state, 'fleet', 1)[0]), hexAt(unitsAt(state, 'fleet')[0])] }),
        marks: state => [hexAt(unitsAt(state, 'fleet', 1)[0])] },
      { id: 'attack', title: 'Attack the enemy Destroyer', rule: 'combat', movement: true,
        aimAt: state => state.moveSource ? unitsAt(state, 'fleet', 1)[0] : unitsAt(state, 'fleet')[0],
        start: state => ({ wins: me(state).combatVictories || 0 }),
        text: state => !handHas(state, 'move') ? drawNextRound(state)
          : 'Drag a Move card onto your two Destroyers and fly them together onto the marked enemy Destroyer.',
        show: state => ({ ghost: state.moveSource ? null : { from: hand('move')(state), to: hexAt(unitsAt(state, 'fleet')[0]) }, callouts: [{ el: hexAt(unitsAt(state, 'fleet', 1)[0]), label: 'Enemy Destroyer' }, { el: hexAt(unitsAt(state, 'fleet')[0]), label: 'Your Destroyers' }] }),
        anchor: state => hand('move')(state) || passForDraw(state),
        done: (state, base) => Boolean(state.pendingCombat || state.pendingCombatReport) || (me(state).combatVictories || 0) > base.wins },
      { id: 'combat-forces', title: 'Attack and hull', rule: 'combat', dialog: '#combat-dialog', info: true,
        text: () => 'Each Destroyer contributes 3 attack and starts with 7 hull. Your two Destroyers begin with 6 base attack. The enemy Destroyer has 3. For example, if you add 1 with Concentrated Fire and the enemy blocks 2 with Defensive Screen, you deal 5 damage. Its Destroyer has 2 hull left. Both sides deal damage at the same time.',
        marks: () => $$('#combat-dialog .combat-power, #combat-dialog .combat-unit figcaption') },
      { id: 'combat-deck', title: 'Your military deck', rule: 'military-deck', dialog: '#combat-dialog', info: true,
        text: () => 'You start each battle with your whole military deck available. There is no draw. You have two Concentrated Fire and two Defensive Screen tactics, plus any military cards you bought. Choose any unspent tactic for a volley. Each copy can be spent once in this battle.',
        marks: () => $$('#combat-dialog .combat-own .combat-hand') },
      { id: 'tactics', title: 'Choose tactics', rule: 'combat-tactics', dialog: '#combat-dialog',
        text: () => battleControl().text,
        anchor: () => battleControl().lit[0] || null, lit: () => battleControl().lit.slice(1),
        marks: () => [$('#combat-history summary')],
        done: state => !state.pendingCombat },
      { id: 'report', title: state => state.lastCombat?.prestigeWinner === 0 ? 'You won the battle' : 'Battle result', rule: 'combat', dialog: '#message-dialog',
        start: state => ({ wins: me(state).combatVictories || 0 }),
        text: state => state.lastCombat?.prestigeWinner === 0
          ? 'You destroyed the enemy Destroyer and gained 1 Prestige. Choose Continue.'
          : 'Read the battle report to see how the fight ended. Choose Continue.',
        anchor: () => $('#message-dialog #message-continue'),
        done: state => !state.pendingCombatReport && !modalOpen('#message-dialog') },
    ] },
    { id: 'portals', title: 'Portals', steps: [
      { ...portalMove(false), wait: state => !myOps(state), prepare: stagePortalLesson },
      portalMove(true),
    ] },
    { id: 'victory', title: 'Winning', steps: [
      { id: 'final-track', title: 'How to win', rule: 'victory', info: true,
        text: (state, port) => {
          const score = port.prestigeBreakdown(0);
          const sources = [[score.colonies, 'your Colonies'], [score.relics, 'your relic'], [score.combat, 'your victory'], [score.cards, 'your cards']]
            .filter(([points]) => points).map(([points, source]) => `${points} from ${source}`);
          return `You have ${score.total} Prestige${sources.length ? `: ${new Intl.ListFormat('en').format(sources)}` : ''}. When a round ends with anyone at ${port.victoryTarget()} Prestige or more, the highest score wins.`;
        },
        show: () => ({ spotlight: [$('#prestige-track')] }),
        anchor: () => $('[data-score-player="0"]') },
    ] },
  ];
  const STEPS = LESSONS.flatMap((lesson, lessonIndex) => lesson.steps.map((step, index) => ({ ...step, lesson, lessonIndex, index })));

  // ---- Running the steps. ----
  let port = null, guide = null;
  function stage(change) {
    if (!port?.stage) return false;
    let message = null;
    const ok = port.stage(s => { message = change(s) || null; }, null);
    if (ok && message) port.stage(s => s.logEvent(message), null), toastNote(message);
    return ok;
  }
  let note = '';
  // A Sector Scan left open from the step before is closed as a new step begins; one the player
  // opens during the step (a hex selected to look at it) stays open.
  let scanClosedFor = -1;
  function toastNote(message) { note = message; }

  // Progress names its step, so a later edit to the lesson list resumes at the same step.
  function resolveProgress() {
    // Old opening saves have not built the Harvester yet. Resume them at the new opening;
    // later saved lessons retain their named step. This never touches the guest game's save.
    if (!progress.cardFirst) {
      if (progress.step <= 4) { progress.stepId = 'first-construct'; progress.step = 0; progress.view = 0; progress.base = null; }
      progress.cardFirst = true; saveProgress();
    }
    // Lesson 1's Move conversion is now part of its first step.
    if (progress.stepId === 'convert-move') progress.stepId = 'first-construct';
    // The Pass step is now part of Finish Buy (an empty hand passes by itself).
    if (progress.stepId === 'pass') progress.stepId = 'buy-empty';
    if (progress.stepId === 'round-overview') progress.stepId = 'action-turns';
    if (progress.stepId === 'track') progress.stepId = 'rival-colonies';
    if (progress.stepId === 'build-overview') progress.stepId = 'home';
    if (progress.stepId === 'first-question') progress.stepId = 'mat';
    if (progress.stepId === 'settler-convert') progress.stepId = 'settler-jump';
    if (progress.stepId === 'trash') progress.stepId = 'finish-buy';
    if (progress.stepId === 'bank-trade') progress.stepId = progress.step > 20 ? 'pass-buy' : 'home';
    if (['fleet', 'fleet-briefing', 'fleet-flight', 'fleet-convert', 'settler-flight-1', 'settler-flight-2', 'move-split'].includes(progress.stepId)) {
      progress.stepId = 'settler';
      progress.base = null;
    }
    if (!progress.stepId) return;
    const index = progress.stepId === 'finished' ? STEPS.length : STEPS.findIndex(s => s.id === progress.stepId);
    if (index >= 0 && index !== progress.step) { progress.step = index; progress.view = index; progress.base = null; }
  }
  function enter(index) {
    progress.step = Math.min(index, STEPS.length);
    progress.stepId = STEPS[progress.step]?.id || 'finished';
    progress.view = progress.step;
    progress.base = null;
    note = '';
    saveProgress();
  }

  function advance() {
    // Several steps may already be satisfied (an alternative solution, or a skipped lesson).
    for (let guard = 0; guard < STEPS.length && progress.step < STEPS.length; guard++) {
      const step = STEPS[progress.step];
      const state = port.state;
      if (step.prepare && !progress.staged[step.id]) {
        if (state.pendingCombat || state.pendingCombatReport || (step.wait && step.wait(state))) return;
        progress.staged[step.id] = true; saveProgress();
        stage(step.prepare);
      }
      if (step.closeScan && scanClosedFor !== progress.step) {
        scanClosedFor = progress.step;
        if (scanOpen()) $('#sector-popover')?.hidePopover?.();
      }
      if (!progress.base && step.start) { progress.base = step.start(port.state); saveProgress(); }
      if (!step.info && step.done(port.state, progress.base || {}, port)) { enter(progress.step + 1); continue; }
      // A choice the player abandoned (closed it, cancelled, or did something else) returns to the
      // step that opens it, with that step's top-up if the resources were spent elsewhere.
      if (step.fallback?.(port.state, port) && progress.step > 0) { enter(progress.step - 1); continue; }
      // A missing card or resource (spent elsewhere, or a step reached by Skip) is topped up once per turn.
      if (step.ensure && step.needsEnsure?.(port.state, port)) {
        const key = `${step.id}@${port.turnSerial()}`;
        if (!progress.staged[key]) { progress.staged[key] = true; saveProgress(); stage(step.ensure); }
      }
      return;
    }
  }

  const titleOf = (step, state) => typeof step.title === 'function' ? step.title(state, port) : step.title;
  function tip(nextPort, nextGuide) {
    port = nextPort; guide = nextGuide;
    resolveProgress();
    const state = port.state;
    // A new tutorial game (first visit, or its save was cleared) starts the lessons from the top.
    if (state.tutorialRules !== RULES && !state.pendingCombat) {
      if (progress.step > 0 || Object.keys(progress.staged).length) { progress = { rules: RULES, step: 0, view: 0, base: null, staged: {}, cardFirst: true }; saveProgress(); }
      port.stage(s => { s.state.tutorialRules = RULES; }, null);
    }
    // The current step's action still counts while you review an earlier one: doing it ends the review.
    advance();
    const finished = progress.step >= STEPS.length && progress.view >= STEPS.length;
    if (finished) return {
      id: 'finished', eyebrow: 'Tutorial complete', title: 'Ready for launch',
      text: 'You’re ready to lead your own expedition.',
      rule: 'start', anchor: null,
      buttons: [{ action: 'play', label: guestGame() ? 'Back to your game' : 'Play a real game', primary: true }, { action: 'restart', label: 'Replay tutorial' }, { action: 'back', label: 'Back' }]
    };
    const reviewing = progress.view < progress.step;
    const step = STEPS[reviewing ? progress.view : progress.step];
    if (!reviewing && (state.activePlayer === 0 || state.pendingCombat || state.pendingCombatReport) && port.captureCheckpoint) rememberStep(step.id);
    // A window this step does not use (left open, or opened to look around): say how to go on.
    const stray = !reviewing && !step.dialog && !Object.keys(step.dialogs || {}).some(modalOpen)
      && $$('dialog[open]').find(d => d.matches(':modal') && d.id);
    if (stray) return {
      id: `${step.id}-stray`, eyebrow: `Lesson ${step.lessonIndex + 1} of ${LESSONS.length} · ${step.lesson.title}`, title: titleOf(step, state),
      text: `Close this window (Close, Done or Escape) to continue: ${typeof step.text === 'function' ? step.text(state, port) : step.text}`,
      rule: step.rule, inDialog: `#${stray.id}`, anchor: null, demonstrateSun: step.demonstrateSun,
      buttons: [{ action: 'back', label: 'Back', disabled: progress.view === 0 }, { action: 'exit', label: 'Exit tutorial', quiet: true },
        ...(step.lessonIndex < LESSONS.length - 1 ? [{ action: 'skip', label: 'Skip lesson', link: true }] : [])]
    };
    const openDialog = Object.keys(step.dialogs || {}).find(modalOpen);
    // A window the step works in: its one line, and the control in it to use (with any it names).
    const win = openDialog ? (typeof step.dialogs[openDialog] === 'string' ? { text: step.dialogs[openDialog] } : step.dialogs[openDialog]) : null;
    const lesson = step.lesson;
    const eyebrow = `Lesson ${step.lessonIndex + 1} of ${LESSONS.length} · ${lesson.title} · step ${step.index + 1} of ${lesson.steps.length}${reviewing ? ' · done' : ''}`;
    // A step you have done, seen again with Back: its note only. Nothing on the table is lit,
    // ringed or shown being dragged, since its action is finished, and the note keeps its place.
    if (reviewing) {
      const modal = $$('dialog[open]').find(d => d.matches(':modal') && d.id);
      return {
        id: step.id, step: `${progress.step}:${progress.view}`, dockCorner: step.dockCorner, eyebrow, title: titleOf(step, state), rule: step.rule,
        text: typeof step.text === 'function' ? step.text(state, port) : step.text,
        aside: 'Looking back at a step you have done: nothing to do here.',
        inDialog: modal ? `#${modal.id}` : null, anchor: null, hold: true,
        progress: { lessons: LESSONS.length, current: step.lessonIndex, finishedLessons: STEPS[progress.step]?.lessonIndex ?? LESSONS.length },
        buttons: [
          { action: 'back', label: 'Back', disabled: progress.view === 0 },
          { action: 'next', label: 'Next', primary: true },
          { action: 'resume', label: 'Return to current step', link: true },
          { action: 'exit', label: 'Exit tutorial', quiet: true },
          { action: 'skip', label: 'Skip lesson', link: true },
        ]
      };
    }
    let text = win ? win.text : typeof step.text === 'function' ? step.text(state, port) : step.text;

    const buyDetour = !reviewing && !openDialog && !step.buy && myBuy(state);
    // The engine shows End turn after an order. Movement needs a fresh Operations turn.
    const endTurn = !openDialog && step.movement && myOps(state)
      ? globalThis.galacticReachGuide.firstShown?.('#board-primary[data-target="end-turn-button"]:not([hidden])', '#end-turn-button:not([hidden])')
      : null;
    let anchor = null;
    try { anchor = (win ? win.anchor?.(state, port) : step.anchor?.(state, port)) || null; } catch { anchor = null; }
    // This step needs an Operations turn, but you are in Buy: finish it, then carry on next round.
    // The Sector Scan stays open after a build; when this step's control is elsewhere, close it first.
    const stepBegins = !reviewing && scanClosedFor !== progress.step;
    if (stepBegins) scanClosedFor = progress.step;
    if (stepBegins && !openDialog && scanOpen() && !buyDetour && !(anchor && anchor.closest?.('#sector-popover')) && !['scan-close'].includes(step.id) && !(['move', 'construct', 'colonize', 'excavate'].includes(state.actionMode)))
      $('#sector-popover')?.hidePopover?.();
    if (buyDetour) { anchor = globalThis.galacticReachGuide.turnButton(); if (!/Finish Buy/.test(text)) text = `You are in your Buy turn. Choose Finish Buy; the next round brings a new hand. Then: ${text}`; }
    if (endTurn) {
      anchor = endTurn;
      text = step.id === 'move-explorer'
        ? 'Moving takes a whole turn. Choose End turn, then play a Move on your Archaeologist when your turn comes back.'
        : 'Moving takes a whole turn. Choose End turn to keep your hand. Play a Move when your turn comes back.';
    }
    // A card aimed with Use order waits for its hex: point at the lit hexes, whatever the step.
    const lit = coord => coord && $(`.hex.cf-drop-target[data-coord="${coord}"], .hex.target[data-coord="${coord}"]`);
    const choiceInScan = anchor?.closest?.('#sector-popover') && scanOpen();
    // A step about one unit aims only while that unit is the one moving, never at another unit's hexes.
    const ownUnit = !step.moves || !state.moveSource || state.actionOptions?.units?.[step.moves] > 0;
    const aimed = !reviewing && !openDialog && !endTurn && !state.pendingCombat && !choiceInScan && ownUnit && ['move', 'construct', 'colonize'].includes(state.actionMode)
      && (lit(step.aimAt?.(state, port)) || $('.hex.cf-drop-target, .hex.target'));
    // The step's own instruction (drag the card, choose the unit) is done by now: say what is left.
    if (aimed) {
      const ringed = aimed === lit(step.aimAt?.(state, port));
      anchor = aimed;
      const aimedText = ringed && step.aimText?.(state);
      text = `${aimedText || (ringed ? `Now choose the ringed hex${state.moveSource ? ' to move to' : ''}.` : state.moveSource ? 'Now choose a lit hex to move to.' : 'Now choose one of the lit hexes.')} (Escape cancels.)`;
      if (ringed && state.moveSource && scanOpen()) {
        const bounds = aimed.getBoundingClientRect();
        const covered = document.elementFromPoint((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2)?.closest('#sector-popover');
        // The player’s Close control cancels an uncommitted order. If the tutorial can see its
        // chosen destination is covered, dismiss the popover while keeping the Move active.
        if (covered) covered.hidePopover();
      }
    }
    const rivalsActing = !step.info && state.activePlayer > 0 && !state.pendingCombat;
    return {
      id: step.id, step: `${progress.step}:${progress.view}`, dockCorner: step.dockCorner, eyebrow, title: titleOf(step, state), text, rule: endTurn ? 'round' : step.rule, aside: !reviewing && !openDialog ? note : '',
      orderCorner: step.orderCorner, showTurnControls: step.showTurnControls, noPulse: step.noPulse || step.showTurnControls, demonstrateSun: step.demonstrateSun,
      bringIntoView: !reviewing,
      inDialog: openDialog || step.dialog || null, anchor: rivalsActing ? null : anchor, show: openDialog || step.dialog || endTurn || rivalsActing ? null : (() => { try { return step.show?.(state, port) || null; } catch { return null; } })(), avoid: [hexAt(step.aimAt?.(state, port))], marks: (() => { try { return rivalsActing ? [] : (win ? win.marks?.(state, port) : step.marks?.(state, port)) || []; } catch { return []; } })(),
      lit: (() => { try { return (win ? win.lit?.(state, port) : step.lit?.(state, port)) || []; } catch { return []; } })(), progress: { lessons: LESSONS.length, current: step.lessonIndex, finishedLessons: STEPS[progress.step]?.lessonIndex ?? LESSONS.length },
      buttons: [
        { action: 'back', label: 'Back', disabled: progress.view === 0 },
        // Reading steps go on with Next. A "do it yourself" step has no button that goes on or
        // finds the target for you: the lit card or control is the way forward, and doing it advances.
        ...(reviewing || step.info ? [{ action: 'next', label: 'Next', primary: true }] : []),
        { action: 'exit', label: 'Exit tutorial', quiet: true },
        ...(step.lessonIndex < LESSONS.length - 1 || reviewing ? [{ action: 'skip', label: 'Skip lesson', link: true }] : []),
      ]
    };
  }

  const checkpoints = new Map();
  function rememberStep(id) {
    if (checkpoints.has(id)) return;
    const key = CHECKPOINT + id;
    try { if (localStorage.getItem(key)) return; } catch { /* use memory */ }
    const saved = { table: port.captureCheckpoint(), progress: JSON.parse(JSON.stringify(progress)), note };
    checkpoints.set(id, saved);
    try { localStorage.setItem(key, JSON.stringify(saved)); } catch { /* available in this visit */ }
  }

  function rewind() {
    for (let index = progress.view - 1; port?.restoreCheckpoint && index >= 0; index--) {
      const id = STEPS[index].id;
      let saved = checkpoints.get(id);
      try { saved ||= JSON.parse(localStorage.getItem(CHECKPOINT + id)); } catch { /* no saved checkpoint */ }
      if (!saved?.table?.state || saved.progress?.rules !== RULES) continue;
      for (const step of STEPS.slice(index + 1)) {
        checkpoints.delete(step.id);
        try { localStorage.removeItem(CHECKPOINT + step.id); } catch { /* memory already cleared */ }
      }
      progress = { ...saved.progress, step: index, view: index, stepId: id };
      note = saved.note;
      scanClosedFor = index;
      saveProgress();
      port.restoreCheckpoint(saved.table);
      return;
    }
    // Older sessions can still review steps they played before checkpoints were introduced.
    progress.view = Math.max(0, progress.view - 1);
    saveProgress();
  }

  function coachAction(action) {
    if (action === 'back') rewind();
    else if (action === 'next') {
      if (progress.view < progress.step) progress.view = Math.min(progress.step, progress.view + 1);
      else if (STEPS[progress.step]?.info) enter(progress.step + 1);
      saveProgress();
    }
    else if (action === 'resume') { progress.view = progress.step; saveProgress(); }
    else if (action === 'skip') {
      const current = STEPS[progress.view]?.lessonIndex ?? 0;
      const next = STEPS.findIndex(s => s.lessonIndex > current);
      if (progress.view < progress.step) progress.view = Math.min(progress.step, next < 0 ? progress.step : next);
      else enter(next < 0 ? STEPS.length : next);
      saveProgress();
    } else if (action === 'exit') location.href = location.pathname;
    else if (action === 'play') location.href = location.pathname;
    else if (action === 'restart') { clearTutorial(); location.reload(); }
  }

  // Guard committed actions, so dragging a card and using the Sector Scan follow the same lesson.
  const buildLessons = {
    'harvester-aim': ['harvester', state => productionSite(state, 'data')],
    'harvester-build': ['harvester', state => productionSite(state, 'data')],
    'harvester-aim-life': ['harvester', state => productionSite(state, 'biomass')],
    'harvester-build-life': ['harvester', state => productionSite(state, 'biomass')],
    'shipyard-aim': ['starbase', shipyardSite], 'shipyard-build': ['starbase', shipyardSite],
    settler: ['settler', yard], 'colony-settler': ['settler', yard], explorer: ['explorer', yard],
    'relic-archaeologist': ['explorer', yard], 'combat-fleet': ['fleet', yard], 'combat-second-fleet': ['fleet', yard],
  };
  const buys = { 'codex-buy': CODEX, 'first-archives': 'livingArchives', 'buy-card': 'clearingHouse', capacity: 'capacityModule', 'capacity-recovery': 'capacityModule' };

  function allows(state, type, { card, kind, source, coord, units } = {}) {
    const step = STEPS[progress.step];
    if (!step || step.info || progress.view !== progress.step) return false;
    const { id } = step;
    const build = buildLessons[id];
    const unit = step.moves || (id === 'attack' ? 'fleet' : null);
    const ordered = build ? 'construct' : unit ? 'move' : id === 'colonize' ? 'colonize'
      : ['probe', 'excavate', 'choose-relic'].includes(id) ? 'probe'
      : id === 'settler-archives' || id === 'draw-probe' && archivesReady(state) ? 'livingArchives'
      : id === 'play-module' ? 'capacityModule' : null;
    if (type === 'finish-buy') return !step.buy || ['buy-empty', 'finish-buy', 'codex-finish-buy', 'colonize-draw', 'draw-probe'].includes(id);
    if (type === 'end-turn') return Boolean(unit);
    if (type === 'pass') return ['pass-buy', 'codex-buy', 'colonize-draw'].includes(id) || id === 'draw-probe' && !archivesReady(state)
      || id === 'buy-card' || id === 'capacity-recovery' || Boolean(ordered && !handHas(state, ordered) && !id.startsWith('harvester') && !id.startsWith('shipyard'));
    if (type === 'convert') {
      if (id === 'convert-rest') return Boolean(card && worthConverting(state, port).some(item => item.id === card.id));
      return card?.key === ({ 'first-construct': 'move', 'convert-second-move': 'move', 'convert-construct': 'construct' })[id] && Boolean(card);
    }
    if (type === 'buy') return kind === buys[id];
    if (type === 'upgrade') return id === 'upgrade' && kind === 'move' && (!card || !card.upgraded);
    if (type === 'tactic') return id === 'tactics';
    if (type === 'order' || type === 'special') {
      if (!card || card.key !== ordered || (id === 'play-module' && closeMarket())) return false;
      if (step.portalMove && !isBasicMove(card)) return false;
      if (card.key === 'probe' && (kind === 'excavate') !== (id !== 'probe')) return false;
      if (type === 'special' && card.key === 'capacityModule' && units) {
        const data = Math.min(4, port.maxLimit - port.limits().data);
        return units.data === data;
      }
      return true;
    }
    if (type === 'build') return Boolean(build && kind === build[0] && coord === build[1](state) && card?.key === 'construct');
    if (type === 'colonize') return id === 'colonize' && coord === targetWorld(state)?.center && card?.key === 'colonize';
    if (type === 'probe') return id === 'probe' && unitsAt(state, 'explorer').includes(coord) && card?.key === 'probe';
    if (type === 'excavate') return ['excavate', 'choose-relic'].includes(id) && coord === knownRelic(state, port) && card?.key === 'probe';
    if (type === 'move-source') return Boolean(unit && unitsAt(state, unit).includes(coord) &&
      (!step.portalMove || coord === step.portalMove.source(state)));
    if (type === 'move') {
      if (!unit || !unitsAt(state, unit).includes(source) || source === coord || card?.key !== 'move' || !units?.[unit]) return false;
      if (step.portalMove) return isBasicMove(card) && source === step.portalMove.source(state) && coord === step.portalMove.target(state) &&
        units.fleet === 1 && !units.settler && !units.explorer;
      if (id === 'attack') return units.fleet === 2 && coord === unitsAt(state, 'fleet', 1)[0];
      const target = unit === 'settler' ? targetWorld(state)?.center : id === 'reach-relic' ? knownRelic(state, port) : null;
      return !target || distance(coord, target) < distance(source, target);
    }
    return false;
  }

  function init() {
    document.body.classList.add('tutorial-mode');
    const newGame = $('#new-game-button');
    if (newGame) newGame.hidden = true;
    const learn = $('#learn-to-play');
    if (learn) { learn.textContent = 'Restart tutorial'; learn.addEventListener('click', event => { event.preventDefault(); clearTutorial(); location.reload(); }); }
    document.title = `Max's tutorial · ${document.title}`;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();

  globalThis.galacticReachTutorial = {
    active: true, rules: RULES, lessons: LESSONS, steps: STEPS, inProgress: partWay,
    engineOptions: () => ({
      tutorial: true, tutorialRules: RULES, tutorialRandom: seeded(SEED), tutorialArrangeDraw: arrangeDraw,
      clockNow: () => 0, lineup: [1, 2, 3], victoryTarget: 30
    }),
    tip, coachAction, allows, progress: () => ({ ...progress })
  };
})();
