// Learn to play (index.html?tutorial=1): a seeded game against rivals that hold still, taught
// through the real table one step at a time. Each step points at the real element to use and
// waits for the player's own action, read back from the game state (docs/rules/tutorial.md).
// Between lessons the walkthrough may stage a position (a supply of resources, a card into
// your hand, a unit moved ahead) and says so in the coach mark and the game log. Its game and
// progress use their own storage keys, so a guest save is never touched.
(() => {
  'use strict';
  const params = new URLSearchParams(globalThis.location?.search || '');
  const RULES = 'galactic-reach/39.44';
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
  const MAT_PART = { now: '.mat-pips.now, [data-dial~="now"]', rate: '.mat-pips.rate, [data-dial~="gain"]', limit: '.mat-pips.now i.cap, [data-dial~="limit"]' };
  const matStock = resource => matPart(resource, '.mat-pips.now') || matRow(resource);
  const dials = () => !document.body.classList.contains('background-stars');
  const homeHexes = state => { const home = colony(state); const cluster = state.planets[home]?.cluster; return Object.keys(state.planets).filter(c => state.planets[c].cluster === cluster).map(hexAt); };
  const yard = state => Object.keys(state.planets).find(c => state.planets[c].owner === 0 && state.planets[c].upgrade === 'starbase') || null;
  const unitsAt = (state, type, player = 0) => Object.entries(state.fleets || {}).filter(([, f]) => f?.[player]?.[type] > 0).map(([c]) => c);
  const unitCount = (state, type) => Object.values(state.fleets || {}).reduce((n, f) => n + (f?.[0]?.[type] || 0), 0);
  const allCards = p => [...p.hand, ...p.deck, ...p.discard, ...p.inPlay];
  const handHas = (state, key) => me(state).hand.find(c => c.key === key) || null;
  const coloniesOf = state => Object.values(state.planets).filter(p => p.owner === 0 && p.hasColony).length;
  const knownRelic = (state, port) => Object.keys(state.planets).find(c => { const p = state.planets[c]; return p.special === 'relic' && !p.relicClaimed && port.relicKnown(state.clusters[p.cluster]); }) || null;
  const purchases = p => (p.cardsPurchased || 0) - (p.storagePurchases || 0);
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
  function ensureOwned(s, key) { const p = me(s.state); if (!allCards(p).some(c => c.key === key)) p.discard.push(s.makeCard(key)); }
  function ensureShipyard(s) {
    if (yard(s.state)) return yard(s.state);
    const home = colony(s.state), cluster = s.state.clusters[s.state.planets[home].cluster];
    const site = cluster.coords.find(c => c !== home && !s.state.planets[c].upgrade && distance(c, home) === 1);
    Object.assign(s.state.planets[site], { owner: 0, hasColony: false, upgrade: 'starbase', upgradeLevel: 1, conquest: false });
    me(s.state).initialShipyardCoord ||= site;
    return site;
  }
  function ensureUnits(s, wanted) {
    const at = ensureShipyard(s);
    for (const [type, n] of Object.entries(wanted)) { const missing = n - unitCount(s.state, type); if (missing > 0) s.ensureFleet(at, 0)[type] += missing; }
  }
  function relocate(s, type, from, to) {
    const source = s.state.fleets[from]?.[0];
    if (!source || !source[type]) return;
    source[type] -= 1;
    s.ensureFleet(to, 0)[type] += 1;
  }
  // Leaves your `type` unit alone on its hex: your other units there move to a free neighbouring
  // hex of the same world, the one nearest the next world to settle.
  function standAlone(s, type) {
    const at = unitsAt(s.state, type)[0], others = Object.keys(s.state.fleets[at]?.[0] || {}).filter(t => t !== type && s.state.fleets[at][0][t] > 0);
    if (!at || !others.length) return null;
    const goal = targetWorld(s.state)?.center || at, occupied = c => Object.values(s.state.fleets[c] || {}).some(f => Object.values(f || {}).some(n => n > 0));
    const aside = Object.keys(s.state.planets).filter(c => s.state.planets[c].cluster === s.state.planets[at]?.cluster && distance(c, at) === 1 && !occupied(c))
      .sort((a, b) => distance(a, goal) - distance(b, goal) || a.localeCompare(b))[0];
    if (!aside) return null;
    for (const other of others) while (s.state.fleets[at][0][other] > 0) relocate(s, other, at, aside);
    return `Staged: your ${others.map(t => s.SHIP_STATS[t].name).join(' and ')} stepped 1 hex aside, so your ${s.SHIP_STATS[type].name} has its hex to itself.`;
  }

  // ---- Begin with the opening cards, then explain the table the player has used. ----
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
  const hexAt = coord => coord && globalThis.galacticReachGuide.hex(coord);
  // The battle window's next control for you, in the order you use them: Stay and fight, then a
  // tactic (each one you may pick), then Commit.
  function battleControl() {
    const actions = $$('#combat-dialog #combat-options [data-combat-action]:not(:disabled)');
    const stay = actions.find(b => /^Stay and fight$/.test(b.textContent.trim()));
    if (stay) return { text: 'Choose Stay and fight.', lit: [stay] };
    const commit = actions.find(b => /^Commit\b/.test(b.textContent.trim()));
    if (commit) return { text: 'Choose Commit: both sides reveal their tactics together.', lit: [commit] };
    const tactics = $$('#combat-dialog [data-combat-tactic]:not(:disabled)');
    const named = b => `${b.querySelector('strong')?.textContent || 'a tactic'} (${b.querySelector('.combat-tactic-stats')?.textContent || ''})`.replace(' ()', '');
    if (tactics.length) return { text: `Pick ${tactics.map(named).join(' or ')}.`, lit: tactics };
    // Nothing to use yet (or no window to read): the whole battle in one line.
    return { text: 'Choose Stay and fight. Then pick a tactic and commit it: Concentrated Fire adds 1 hit; Defensive Screen blocks 2.', lit: [] };
  }

  function fundBankTrade(s) {
    ensureResources(s, { energy: 4 });
    const p = me(s.state);
    const limit = s.resourceLimits(0).data;
    if (p.resources.data < limit) return 'Supplied: 4 Energy.';
    p.resources.data = limit - 1;
    return 'Staged: 4 Energy for the bank and room for 1 Data.';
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

  function harvesterSteps(type, name, suffix = '') {
    const site = state => productionSite(state, type);
    const built = state => Boolean(harvester(state, type));
    const build = scanButton(/Harvester/);
    const choosing = () => scanOpen() && Boolean(build());
    return [
      { id: `harvester-aim${suffix}`, title: `Build on ${name}`, rule: 'orders', aimAt: site,
        ensure: s => { ensureHand(s, ['construct']); ensureResources(s, s.STRUCTURES.harvester.cost); return 'Supplied: a Construct card and the price of a Harvester.'; },
        needsEnsure: (state, port) => myOps(state) && !built(state) && (!handHas(state, 'construct') || !port.canAfford(port.structures.harvester.cost)),
        text: () => `Hover over Construct, then drag it onto the ringed ${name} hex.`,
        show: state => ({ spotlight: [hand('construct')(state), hexAt(site(state)), $('#resource-grid')], ghost: { from: hand('construct')(state), to: hexAt(site(state)) }, callouts: [{ el: hexAt(site(state)), label: `+2 ${name} every round` }, { el: $('#resource-grid'), label: 'Costs 1 Matter, 1 Energy, 1 Data', side: 'left' }] }),
        anchor: hand('construct'), marks: state => [hexAt(site(state))],
        done: state => built(state) || choosing() },
      { id: `harvester-build${suffix}`, title: 'Build a Harvester', rule: 'building',
        fallback: state => !built(state) && !choosing(),
        text: () => `Choose Build Harvester. This hex will produce 2 ${name} at the start of each round.`,
        show: () => ({ callouts: [{ el: build(), label: 'This one' }] }),
        anchor: build, done: built },
    ];
  }

  const LESSONS = [
    { id: 'briefing', title: 'First expedition', steps: [
      { id: 'briefing', title: 'Win with Prestige', rule: 'victory', info: true,
        prepare: s => {
          onlyHand(s, ['move', 'move', 'construct', 'construct', 'construct']);
          const { deck, discard } = me(s.state);
          const extraMove = deck.findIndex(card => card.key === 'move');
          if (extraMove >= 0 && !discard.some(card => card.key === 'move')) discard.push(...deck.splice(extraMove, 1));
          ensureResources(s, { data: 2, biomass: 2 });
        },
        text: state => `Welcome to Heirs Ad Astra! Your goal is to reach ${state.victoryTarget || 30} Prestige points. You’ll face three opponents.` },
      { id: 'track', title: 'The score track', rule: 'shared-board', info: true,
        text: () => 'Your starting Colony already gives you 3 Prestige. Each Colony you hold is worth 3, each relic you excavate earns 2, and each decisive Fleet victory earns 1. Some cards also grant Prestige. If anyone reaches the goal at round end, the highest score wins.',
        show: () => ({ spotlight: [$('#prestige-track')], callouts: [{ el: $('[data-score-player="0"]'), label: 'You: 3★', side: 'right' }, { el: $('.prestige-track-goal'), label: 'The goal', side: 'bottom' }] }),
        anchor: () => $('[data-score-player="0"]') },
      { id: 'round-overview', title: 'How a round works', rule: 'round', info: true,
        text: () => 'Each round has two phases where you make decisions: Operations (the action phase) and Buy. In Operations, players take turns playing cards. Your first hand has three Construct cards and two Move cards. We’ll practice both.',
        show: () => ({ spotlight: [$('#hand-row')] }), anchor: () => $('#hand-row') },
      { id: 'action-turns', title: 'Two ways to take a turn', rule: 'operations-actions', info: true,
        text: () => 'For a Move turn, play one Move card to move your units. For a normal turn, play as many non-movement cards as your cards and resources allow. Take as many Operations turns as you like. When you’re done, pass to start your Buy turn. We’ll come back to buying shortly.',
        anchor: () => globalThis.galacticReachGuide.turnButton() },
      { id: 'build-overview', title: 'What you can build', rule: 'building', info: true,
        text: () => 'Build fixed Colonies, Harvesters, and Shipyards. Move Settlers, Archaeologists, and Fleets. Excavate relics with Archaeologists. We’ll practice each of these.',
        show: () => ({ spotlight: [$('#map-legend-corner')] }),
        anchor: () => $('#map-legend-corner') },
      { id: 'first-question', title: 'Pay for what you build', rule: 'resources', info: true, speaker: 'player',
        text: () => 'Building costs resources. We have four kinds: Matter, Energy, Life, and Data. Where do I see how much of each we have?',
        show: () => ({ spotlight: [$('#resource-grid')] }), anchor: () => $('#resource-grid') },
      { id: 'mat', title: 'Your mat', rule: 'player-mat', info: true,
        text: () => dials() ? 'Each resource dial shows your stock, your production next round, and the most you can store. Filled hexes are stock. Outlined hexes show production, and the gold hex marks the limit.' : 'Each resource column shows your stock, your production next round, and the most you can store. Filled circles are stock, rings show production, and dim slots lie past your limit.',
        show: state => ({ spotlight: [$('#resource-grid'), hexAt(colony(state))], callouts: [{ el: matPart('matter', MAT_PART.now) || matRow('matter'), label: 'Now: the Matter you hold' }, { el: matPart('matter', MAT_PART.rate) || matRow('matter'), label: 'Rate: Matter made each round' }, { el: matPart('matter', MAT_PART.limit), label: 'Limit: 4 at most' }, { el: hexAt(colony(state)), label: 'Your Colony makes that +1' }] }),
        anchor: () => $('#resource-grid') },
    ] },
    { id: 'resources', title: 'Resources', steps: [
      conversionStep('first-construct', 'move', 'energy',
        'Convert a starter to get resources right away. Hover over the marked Move card, then drag it onto your resource tracker for 1 Energy. On a phone, tap the card and choose Convert.'),
      conversionStep('convert-second-move', 'move', 'energy',
        'Hover over your second Move card and click Convert in its upper-left corner for 1 more Energy.'),
      conversionStep('convert-construct', 'construct', 'matter',
        'Hover over the marked Construct and convert it for 1 Matter. Keep your other two Constructs to build.', lastHand('construct')),
    ] },
    { id: 'orders', title: 'Orders', steps: [
      { id: 'home', title: 'Produce more resources', rule: 'resources', info: true, speaker: 'player',
        text: () => 'Conversions give us resources once. A Harvester gives us 2 of its hex’s resource every round. We don’t produce Data yet, so I’ll build on Data first, then Life.',
        show: state => ({ spotlight: homeHexes(state), callouts: [{ el: hexAt(colony(state)), label: 'Your Colony makes Matter' }] }),
        anchor: state => hexAt(colony(state)) },
      ...harvesterSteps('data', 'Data'),
      ...harvesterSteps('biomass', 'Life', '-life'),
    ] },
    { id: 'round', title: 'The round', steps: [
      { id: 'convert-rest', title: 'Convert first', rule: 'resources',
        text: () => 'Hover over the marked card (tap on a phone) and choose Convert. Unused cards go to discard at round end.',
        // One card at a time: its convert corner is lit and the ghost goes to that resource's row.
        show: (state, port) => { const next = nextConvert(state, port); return { ghost: next.el && next.row ? { from: next.el, to: next.row } : null, callouts: [{ el: $('#hand-row'), label: 'Discarded at round end if unused' }] }; },
        anchor: (state, port) => nextConvert(state, port).corner,
        // Done when nothing convertible is left, or when converting would only waste resources at their limit.
        done: (state, base, port) => !worthConverting(state, port).length },
      { id: 'first-archives', title: 'Buy Living Archives', rule: 'buy', buy: true,
        prepare: s => {
          const { market, marketDecks } = s.state;
          if (!market.some(card => card.key === 'livingArchives')) {
            const deck = Object.values(marketDecks).find(cards => cards.some(card => card.key === 'livingArchives'));
            const slot = market.findIndex(card => s.marketTier(card.key) === s.marketTier('livingArchives'));
            if (deck && slot >= 0) {
              const index = deck.findIndex(card => card.key === 'livingArchives');
              [deck[index], market[slot]] = [market[slot], deck[index]];
            }
          }
          ensureResources(s, { matter: 1, biomass: 2 });
          return 'Supplied: Living Archives in the market and resources to buy it.';
        },
        text: state => myBuy(state) ? 'Buy Living Archives for 1 Matter and 2 Life. It goes into discard. Once drawn, it lets you draw two more cards.' : 'Choose Pass & buy to shop for Living Archives.',
        anchor: state => myBuy(state) ? $(`[data-buy-market="${state.market.findIndex(card => card.key === 'livingArchives')}"]:not([disabled])`) : globalThis.galacticReachGuide.turnButton(),
        start: state => ({ round: state.round }),
        done: (state, base) => allCards(me(state)).some(card => card.key === 'livingArchives') || state.round > base.round },
      // An empty hand passes by itself (the table says so), so this step is usually already in Buy.
      // Cards kept back (their resource full) still need Pass & buy.
      { id: 'buy-empty', buy: true, title: 'Finish Buy', rule: 'buy',
        text: state => !myBuy(state) ? 'When you are done, choose Pass & buy. Buy finishes automatically when nothing is affordable.'
          : `${me(state).hand.length?'':'No cards left, so the table passed you to Buy. '}Buy cards or upgrades you can afford, or choose Finish Buy. With no purchase or useful funding choice left, Buy finishes automatically.`,
        show: state => !myBuy(state) ? { spotlight: [$('#hand-row'), globalThis.galacticReachGuide.turnButton()], callouts: [{ el: $('#hand-row'), label: 'Left in hand = discarded at round end' }, { el: globalThis.galacticReachGuide.turnButton(), label: 'Ends your turns this round', side: 'left' }] }
          : { callouts: [...(me(state).hand.length ? [] : [{ el: autoPassNotice(), label: 'Passed for you: no cards left', side: autoPassNotice()?.closest('#game-log') ? 'right' : undefined }]), { el: $('#market-row'), label: 'The market: buy cards here', side: 'left' }, { el: globalThis.galacticReachGuide.turnButton(), label: 'Finish Buy', side: 'left' }] },
        anchor: () => globalThis.galacticReachGuide.turnButton(), start: state => ({ round: state.round }), done: (state, base) => state.round > base.round },
      { id: 'deck', title: 'A new round', rule: 'cleanup-draw', info: true, speaker: 'player', wait: state => !myOps(state),
        text: () => 'A fresh hand. Last round’s cards went to discard, and we kept our resources. Can we build ships now?',
        show: state => ({ spotlight: [$('#hand-row'), $('#deck-button'), $('#discard-button'), $('#resource-grid')], callouts: [{ el: $('#hand-row'), label: 'New hand of 5' }, { el: $('#deck-button'), label: 'Cards left to draw' }, { el: $('#discard-button'), label: 'Last round’s cards', side: 'left' }, ...(harvester(state) ? [{ el: matStock('data'), label: '+2 Data from the Harvester', side: 'left' }] : [])] }),
        anchor: () => $('#deck-button') },
    ] },
    { id: 'units', title: 'Ships', steps: [
      { id: 'shipyard-aim', title: 'Build a Shipyard', rule: 'building', orderCorner: '[data-order-card]', aimAt: state => shipyardSite(state), marks: state => [hexAt(shipyardSite(state))],
        prepare: s => { ensureHand(s, ['construct', 'construct', 'construct', 'move', 'move'], true); ensureResources(s, { matter: 3, energy: 3, biomass: 2, data: 3 }); return 'Supplied: resources for a Shipyard, a Settler and an Archaeologist.'; },
        ensure: s => { if (yard(s.state)) return false; ensureHand(s, ['construct']); ensureResources(s, s.STRUCTURES.starbase.cost); return 'Supplied: the cards and resources for a Shipyard.'; },
        needsEnsure: (state, port) => !yard(state) && (!handHas(state, 'construct') || !port.canAfford(port.structures.starbase.cost)),
        text: () => 'Hover over Construct (tap on a phone) and choose Use order. Then click the ringed hex for your Shipyard.',
        show: state => ({ spotlight: [hand('construct')(state), hexAt(shipyardSite(state))], callouts: [{ el: hexAt(shipyardSite(state)), label: 'Shipyard here' }] }),
        anchor: hand('construct'), done: state => Boolean(yard(state)) || (scanOpen() && Boolean(scanButton(/Shipyard/)())) },
      { id: 'shipyard-build', title: 'Build a Shipyard', rule: 'building',
        // Closed the Sector Scan, or built something else instead: go back to choosing the hex.
        fallback: state => !yard(state) && !(scanOpen() && scanButton(/Shipyard/)()),
        text: () => 'Choose Build Shipyard.',
        show: () => ({ callouts: [{ el: scanButton(/Shipyard/)(), label: 'This one' }] }),
        anchor: scanButton(/Shipyard/), done: state => Boolean(yard(state)) },
      { id: 'settler', title: 'Commission a Settler', rule: 'building',
        prepare: s => { if (yard(s.state)) return null; ensureShipyard(s); return 'Supplied: a Shipyard next to your Colony.'; },
        ensure: s => { ensureHand(s, ['construct']); ensureResources(s, s.SHIP_STATS.settler.cost); return 'Supplied: a Construct card and the price of a Settler.'; },
        needsEnsure: (state, port) => myOps(state) && (!handHas(state, 'construct') || !port.canAfford(port.ships.settler.cost)),
        text: () => 'Click the Shipyard hex, then choose Settler under Commission. The table uses a Construct from your hand.',
        show: state => ({ callouts: [{ el: scanButton(/Settler/)() || hexAt(yard(state)), label: scanOpen() ? 'This one' : 'Your Shipyard' }] }),
        anchor: state => scanButton(/Settler/)() || scanButton(/Construct/)() || hexAt(yard(state)), aimAt: state => yard(state), done: state => unitCount(state, 'settler') > 0 },
      ...[1, 2].map(number => ({
        id: `settler-flight-${number}`, title: number === 1 ? 'Send your Settler' : 'Move one hex closer',
        rule: 'movement', movement: true, moves: 'settler',
        aimAt: state => {
          const from = unitsAt(state, 'settler')[0], goal = targetWorld(state)?.center;
          if (!state.moveSource || !from || !goal) return from;
          return $$('.hex.target, .hex.cf-drop-target').map(el => el.dataset.coord)
            .filter(coord => distance(from, coord) === 1 && distance(coord, goal) < distance(from, goal))
            .sort()[0];
        },
        text: () => 'Hover over Move (tap on a phone). Choose Use order, select your Settler, then fly one hex toward the neutral world.',
        orderCorner: '[data-order-card]', anchor: hand('move'),
        start: state => ({ from: unitsAt(state, 'settler')[0] }),
        done: (state, base) => !state.pendingMove && unitsAt(state, 'settler')[0] !== base.from,
        needsEnsure: state => myOps(state) && !handHas(state, 'move'),
        ensure: s => { ensureHand(s, ['move']); return 'Supplied: a Move card for your Settler.'; },
      })),
      { id: 'explorer', title: 'Commission an Archaeologist', rule: 'building', aimAt: state => yard(state),
        ensure: s => { ensureHand(s, ['construct']); ensureResources(s, { energy: 1, data: 2 }); return 'Supplied: a Construct card and the price of an Archaeologist.'; },
        needsEnsure: state => myOps(state) && (!handHas(state, 'construct') || !(me(state).resources.energy >= 1 && me(state).resources.data >= 2)),
        text: () => 'Use your remaining Construct at the Shipyard to commission an Archaeologist. It can locate and excavate relics.',
        show: state => ({ ghost: scanOpen() ? null : { from: hand('construct')(state), to: hexAt(yard(state)) }, callouts: [{ el: scanButton(/Archaeologist/)() || $('#discard-button'), label: scanOpen() ? 'This one' : 'Colonize card: drawn later', side: 'left' }] }),
        anchor: state => scanButton(/Archaeologist/)() || hand('construct')(state), done: state => unitCount(state, 'explorer') > 0 },
    ] },
    { id: 'movement', title: 'Movement', steps: [
      { id: 'move-split', title: 'Split a move', rule: 'split-moves', movement: true, aimAt: state => state.moveSource ? null : yard(state),
        prepare: s => { const fleet = unitCount(s.state, 'fleet') === 0; ensureUnits(s, { settler: 1, explorer: 1, fleet: 1 }); const at = yard(s.state), from = unitsAt(s.state, 'settler')[0]; if (from !== at) relocate(s, 'settler', from, at); return fleet || from !== at ? 'Staged: a Fleet and a Settler share the Shipyard for split-move practice.' : null; },
        ensure: s => { ensureHand(s, ['move']); return 'Supplied: a Move card.'; },
        needsEnsure: state => myOps(state) && !handHas(state, 'move'),
        start: state => ({ fleets: unitsAt(state, 'fleet').join('|') }),
        text: () => 'Drag a Move card onto your Shipyard. Untick the slow Settler, then fly the Fleet 2 hexes.',
        show: state => ({ ghost: state.moveSource || scanOpen() ? null : { from: hand('move')(state), to: hexAt(yard(state)) }, callouts: [{ el: $('#sector-popover [data-move-unit="settler"]')?.closest('label') || hexAt(yard(state)), label: scanOpen() ? 'Untick: Settlers move 1' : 'Fleet + Settler here' }] }),
        anchor: state => scanOpen() && $('#sector-popover [data-move-unit="settler"]')?.checked ? $('#sector-popover [data-move-unit="settler"]').closest('label') : hand('move')(state),
        done: (state, base) => unitsAt(state, 'fleet').join('|') !== base.fleets && !state.pendingMove },
      { id: 'move-explorer', title: 'Archaeologists fly alone', rule: 'movement', movement: true, aimAt: state => state.moveSource ? null : unitsAt(state, 'explorer')[0], moves: 'explorer',
        // A Move dropped on a hex shared with a Settler or Fleet chooses those, not the Archaeologist
        // (rules #split-moves): they step aside first, so the Move dropped here flies the Archaeologist.
        prepare: s => standAlone(s, 'explorer'),
        ensure: s => { ensureHand(s, ['move']); return 'Supplied: a Move card.'; },
        needsEnsure: state => myOps(state) && !handHas(state, 'move'),
        start: state => ({ explorers: unitsAt(state, 'explorer').join('|') }),
        text: () => 'Drag your other Move card onto the Archaeologist. Archaeologists fly 3 hexes on their own.',
        show: state => ({ ghost: state.moveSource ? null : { from: hand('move')(state), to: hexAt(unitsAt(state, 'explorer')[0]) }, callouts: [{ el: hexAt(unitsAt(state, 'explorer')[0]), label: 'Archaeologist' }] }),
        anchor: hand('move'), done: (state, base) => unitsAt(state, 'explorer').join('|') !== base.explorers },
    ] },
    { id: 'relics', title: 'Relics', steps: [
      { id: 'probe', title: 'Probe for a relic', rule: 'movement', orderCorner: '[data-order-mode="probe"]', aimAt: state => unitsAt(state, 'explorer')[0], wait: state => !myOps(state),
        // The Probe / Excavate card stays in play until the round ends, so this round's hand is only it
        // and a Move: reaching the ◈ empties the hand, the round moves on, and nothing is thrown away.
        prepare: s => { ensureUnits(s, { explorer: 1 }); ensureOwned(s, 'probe'); return onlyHand(s, ['probe', 'move']) ? 'Staged: this round’s hand is your Probe / Excavate card and a Move; your other cards went back on your deck.' : null; },
        ensure: s => { ensureOwned(s, 'probe'); ensureHand(s, ['probe']); return 'Supplied: your Probe / Excavate card.'; },
        needsEnsure: state => myOps(state) && !handHas(state, 'probe') && !me(state).inPlay.some(c => c.key === 'probe'),
        text: () => 'Drag the Probe / Excavate card onto your Archaeologist and choose Probe: it finds the nearest hidden relic.',
        show: state => ({ ghost: { from: hand('probe')(state), to: hexAt(unitsAt(state, 'explorer')[0]) }, callouts: [{ el: hexAt(unitsAt(state, 'explorer')[0]), label: 'Archaeologist' }] }),
        anchor: hand('probe'), done: (state, base, port) => Boolean(knownRelic(state, port)) },
      { id: 'reach-relic', title: 'Fly to the relic', rule: 'excavation', movement: true, aimAt: (state, port) => state.moveSource ? knownRelic(state, port) : unitsAt(state, 'explorer')[0],
        ensure: s => { ensureHand(s, ['move']); return 'Supplied: a Move card.'; },
        needsEnsure: state => myOps(state) && !handHas(state, 'move'),
        text: () => 'Fly your Archaeologist onto the ◈ with a Move card. Far away? Get close, then use another.',
        show: (state, port) => ({ ghost: state.moveSource ? null : { from: hand('move')(state), to: hexAt(unitsAt(state, 'explorer')[0]) }, callouts: [{ el: hexAt(knownRelic(state, port)), label: '◈ the relic' }] }),
        anchor: (state, port) => (myOps(state) ? hand('move')(state) : null) || hexAt(knownRelic(state, port)),
        done: (state, base, port) => { const site = knownRelic(state, port); return !site || unitsAt(state, 'explorer').includes(site); } },
      { id: 'excavate', title: state => me(state).inPlay.some(c => c.key === 'probe') && !handHas(state, 'probe') ? 'Finish the round' : 'Excavate', rule: 'excavation', aimAt: state => unitsAt(state, 'explorer')[0],
        ensure: s => { ensureOwned(s, 'probe'); ensureHand(s, ['probe']); ensureResources(s, s.EXCAVATION_COST); return `Supplied: your Probe / Excavate card and the excavation cost (${costText(s.EXCAVATION_COST)}).`; },
        needsEnsure: (state, port) => myOps(state) && !me(state).inPlay.some(c => c.key === 'probe') && (!handHas(state, 'probe') || !port.canAfford(port.excavationCost)),
        text: state => me(state).inPlay.some(c => c.key === 'probe') && !handHas(state, 'probe') ? `Your Probe / Excavate card is in play until this round ends, so you excavate next round. ${myBuy(state) ? 'Choose Finish Buy.' : me(state).hand.length ? 'Use or convert your other cards first.' : 'Choose Pass & buy, then Finish Buy.'}` : `Drag Probe / Excavate onto your Archaeologist on the ◈ and choose Excavate (${costText(port.excavationCost)}).`,
        show: state => handHas(state, 'probe') ? { ghost: { from: hand('probe')(state), to: hexAt(unitsAt(state, 'explorer')[0]) }, callouts: [{ el: hexAt(unitsAt(state, 'explorer')[0]), label: 'Archaeologist on the ◈' }] } : { callouts: [{ el: $('#in-play-button'), label: 'Probe / Excavate: in play' }] },
        anchor: state => me(state).inPlay.some(c => c.key === 'probe') && !handHas(state, 'probe') ? (me(state).hand.length && !myBuy(state) ? $('#hand-row') : globalThis.galacticReachGuide.turnButton()) : (scanButton(/Excavate/)() || hand('probe')(state)),
        done: state => me(state).relicsExcavated > 0 || state.actionMode === 'excavate' },
      { id: 'choose-relic', title: 'Choose a relic card', rule: 'alien-relics',
        // Cancelled Excavate (or never chose a card): go back and play it again.
        fallback: state => me(state).relicsExcavated === 0 && state.actionMode !== 'excavate',
        text: () => 'Pick a relic card: +2★. It goes to your discard pile.',
        show: () => ({ callouts: [{ el: $('[data-excavate-relic]:not([disabled])'), label: 'Pick one' }] }),
        anchor: () => $('[data-excavate-relic]:not([disabled])') || $('#relic-row'), done: state => me(state).relicsExcavated > 0 },
    ] },
    { id: 'colonies', title: 'Colonies', steps: [
      { id: 'settler-center', title: 'Reach a world', rule: 'orders', movement: true, aimAt: state => state.moveSource ? targetWorld(state)?.center : unitsAt(state, 'settler')[0],
        prepare: s => {
          ensureUnits(s, { settler: 1 });
          const world = targetWorld(s.state); if (!world) return null;
          const home = colony(s.state);
          const edge = world.coords.filter(c => c !== world.center).sort((a, b) => distance(a, home) - distance(b, home))[0];
          const from = unitsAt(s.state, 'settler')[0];
          if (from && from !== edge) relocate(s, 'settler', from, edge);
          ensureOwned(s, 'colonize'); ensureHand(s, ['move', 'colonize']); ensureResources(s, { biomass: s.COLONY_LIFE_COST });
          return `Fast-forward: your Settler reached ${world.name} (usually a few rounds).`;
        },
        ensure: s => { ensureHand(s, ['move']); return 'Supplied: a Move card.'; },
        needsEnsure: state => myOps(state) && !handHas(state, 'move'),
        text: state => `Move your Settler 1 hex onto the ringed center of ${targetWorld(state)?.name || 'the world'}.`,
        show: state => ({ ghost: state.moveSource ? null : { from: hand('move')(state), to: hexAt(unitsAt(state, 'settler')[0]) }, callouts: [{ el: hexAt(targetWorld(state)?.center), label: 'World center' }] }),
        anchor: state => (myOps(state) ? hand('move')(state) : null) || hexAt(targetWorld(state)?.center),
        done: state => { const w = targetWorld(state); return !w || unitsAt(state, 'settler').includes(w.center); } },
      { id: 'colonize', title: 'Found a Colony', rule: 'orders', aimAt: state => targetWorld(state)?.center,
        ensure: s => { ensureOwned(s, 'colonize'); ensureHand(s, ['colonize']); ensureResources(s, { biomass: s.COLONY_LIFE_COST }); return `Supplied: a Colonize card and ${s.COLONY_LIFE_COST} Life.`; },
        needsEnsure: (state, port) => myOps(state) && (!handHas(state, 'colonize') || me(state).resources.biomass < port.colonyCost),
        start: state => ({ colonies: coloniesOf(state) }),
        text: () => scanButton(/Found Colony/)() ? `Choose Found Colony: ${port.colonyCost} Life, +3★.` : `Drag the Colonize card onto your Settler and choose Found Colony: ${port.colonyCost} Life, +3★.`,
        show: state => ({ ghost: scanOpen() ? null : { from: hand('colonize')(state), to: hexAt(targetWorld(state)?.center) }, callouts: [{ el: scanButton(/Found Colony/)() || hexAt(targetWorld(state)?.center), label: scanOpen() ? 'This one' : 'Your Settler' }] }),
        anchor: state => scanButton(/Found Colony/)() || hand('colonize')(state), done: (state, base) => coloniesOf(state) > base.colonies },
    ] },
    { id: 'bank', title: 'The bank', steps: [
      { id: 'bank-trade', buy: true, title: 'Trade 4 for 1', rule: 'trade',
        prepare: fundBankTrade,
        ensure: fundBankTrade,
        needsEnsure: state => (myOps(state) || myBuy(state)) && me(state).resources.energy < 4,
        start: state => ({ data: me(state).resources.data }),
        text: () => `Trade at the bank: drag from your Energy ${dials() ? 'dial' : 'row'} onto your Data ${dials() ? 'dial' : 'row'}. 4 Energy become 1 Data.`,
        show: () => ({ spotlight: [$('#resource-grid')], ghost: { from: matStock('energy'), to: matStock('data') }, callouts: [{ el: matStock('energy'), label: 'Give 4', side: 'left' }, { el: matStock('data'), label: 'Get 1', side: 'left' }] }),
        anchor: () => $('#resource-grid'), done: (state, base) => me(state).resources.data > base.data },
    ] },
    { id: 'buy', title: 'Your Buy turn', steps: [
      { id: 'pass-buy', buy: true, title: 'Start your Buy turn', rule: 'buy',
        prepare: s => { setResources(s, { matter: 4, energy: 4, biomass: 4, data: 4 }); return 'Supplied: 4 of each resource to spend in the market.'; },
        text: () => 'The tutorial filled your mat. Choose Pass & buy to shop.',
        show: () => ({ callouts: [{ el: globalThis.galacticReachGuide.turnButton(), label: 'Pass & buy', side: 'left' }, { el: $('#resource-grid'), label: '4 of each', side: 'left' }] }),
        anchor: () => globalThis.galacticReachGuide.turnButton(), done: state => myBuy(state) },
      { id: 'buy-card', buy: true, title: 'Buy a card', rule: 'market-tiers',
        ensure: s => { setResources(s, { matter: 4, energy: 4, biomass: 4, data: 4 }); return 'Supplied: 4 of each resource.'; },
        needsEnsure: (state, port) => myBuy(state) && !state.market.some(c => port.canAfford(port.purchaseCost(c.key))),
        start: state => ({ bought: purchases(me(state)) }),
        text: () => 'Buy the ringed card: like every card with a gold outline, you can afford it. It goes to your discard pile.',
        show: () => ({ spotlight: [$('#market-row')], callouts: [{ el: $('[data-buy-market]:not([disabled])'), label: 'You can afford this' }] }),
        anchor: (state, port) => $(`[data-buy-market]:not([disabled])`), done: (state, base) => purchases(me(state)) > base.bought },
      { id: 'upgrade', buy: true, title: 'Upgrade a starter', rule: 'buy',
        ensure: s => { ensureResources(s, { energy: 2 }); return 'Supplied: 2 Energy.'; },
        needsEnsure: state => myBuy(state) && !RES.some(r => me(state).resources[r] >= 2),
        start: state => ({ upgraded: upgradedCount(me(state)) }),
        dialogs: { '#upgrade-dialog': 'Choose the resource to spend. Pick a pile if prompted, then upgrade one card.' },
        text: () => 'Upgrade a starter card: choose Move II and pay 2 of one resource.',
        show: () => ({ callouts: [{ el: $('[data-upgrade-offer]:not([disabled])'), label: 'Stronger order, no converting' }] }),
        anchor: () => $('[data-upgrade-offer]:not([disabled])'), done: (state, base) => upgradedCount(me(state)) > base.upgraded },
      { id: 'capacity', title: 'A Capacity Module', buy: true, rule: 'capacity-module',
        ensure: s => { ensureResources(s, { matter: 1, energy: 1, biomass: 1, data: 1 }); return 'Supplied: 1 of each resource.'; },
        needsEnsure: (state, port) => myBuy(state) && !port.canBuyCapacity(),
        start: state => ({ modules: modules(me(state)) }),
        text: () => 'Buy a Capacity Module card. Played later, it raises your limits.',
        show: () => ({ callouts: [{ el: $('[data-capacity-offer]'), label: 'Raises limits by 4' }, { el: matPart('matter', MAT_PART.limit), label: 'Limit', side: 'left' }] }),
        anchor: () => $('[data-capacity-offer]'), done: (state, base) => modules(me(state)) > base.modules },
      { id: 'trash', buy: true, title: 'Trash a card', rule: 'buy',
        ensure: s => { ensureResources(s, { biomass: 3 }); return 'Supplied: 3 Life.'; },
        needsEnsure: state => myBuy(state) && !RES.some(r => me(state).resources[r] >= 3),
        start: state => ({ cards: allCards(me(state)).length }),
        dialogs: { '#trash-dialog': 'Pick the resource that pays 3, then the card to remove for good.' },
        text: () => 'Remove a card for good: choose the Trash pile.',
        show: () => ({ callouts: [{ el: $('[data-trash-pile]:not([disabled])') || $('#open-trash'), label: '3 of one resource per card' }] }),
        anchor: () => $('[data-trash-pile]:not([disabled])') || $('#open-trash'), done: (state, base) => allCards(me(state)).length < base.cards },
      { id: 'finish-buy', buy: true, title: 'Finish Buy', rule: 'round', speaker: 'player',
        start: state => ({ round: state.round }),
        // The card is gone and the Trash window is still open: its Done closes it.
        dialogs: { '#trash-dialog': { text: 'Card removed. Choose Done to close this window.', anchor: () => $('#close-trash') } },
        text: () => 'Our purchases are in discard. I’ll choose Finish Buy so we can draw a new hand for the next round.',
        show: () => ({ callouts: [{ el: globalThis.galacticReachGuide.turnButton(), label: 'Finish Buy', side: 'left' }] }),
        anchor: () => globalThis.galacticReachGuide.turnButton(), done: (state, base) => state.round > base.round },
    ] },
    { id: 'capacity', title: 'Capacity', steps: [
      { id: 'play-module', title: 'Raise your limits', rule: 'storage-allocation', orderCorner: '[data-order-card]', wait: state => !myOps(state),
        prepare: s => { ensureOwned(s, 'capacityModule'); ensureHand(s, ['capacityModule']); },
        ensure: s => { ensureOwned(s, 'capacityModule'); ensureHand(s, ['capacityModule']); return 'Supplied: your Capacity Module card.'; },
        needsEnsure: state => myOps(state) && !handHas(state, 'capacityModule') && !(me(state).storage || []).length,
        dialogs: { '#storage-allocation-dialog': { text: 'Split 4 points among your resource limits. If fewer points fit, assign what you can. Then choose Play Capacity Module.',
          anchor: () => $('#storage-allocation-confirm'), marks: () => [$('#storage-allocation-options')] } },
        text: () => 'Choose Use order on your Capacity Module. The card will go into your Storage pile.',
        show: state => ({ callouts: [{ el: hand('capacityModule')(state), label: 'Capacity Module' }, { el: $('#storage-pile'), label: 'It ends up here', side: 'left' }] }),
        anchor: hand('capacityModule'), done: state => (me(state).storage || []).length > 0 },
    ] },
    { id: 'combat', title: 'Combat', steps: [
      { id: 'attack', title: 'Attack', rule: 'combat', movement: true, aimAt: state => state.moveSource ? unitsAt(state, 'explorer', 1)[0] : unitsAt(state, 'fleet')[0], wait: state => !myOps(state) && !state.pendingCombat,
        prepare: s => {
          ensureUnits(s, { fleet: 1 });
          const from = unitsAt(s.state, 'fleet')[0];
          const reach = s.reachableFrom(from, 0, 2, false, { fleet: 1, settler: 0, explorer: 0 }).filter(c => distance(c, from) === 2 && !s.state.fleets[c] && !s.state.planets[c]?.upgrade && !s.state.planets[c]?.hasColony);
          const at = reach[0];
          if (at) { s.ensureFleet(at, 1).explorer += 1; s.state.players[1].resources.energy = 0; }
          ensureHand(s, ['move', 'move']);
          return `Staged: an enemy Archaeologist near your Fleet.`;
        },
        ensure: s => { ensureHand(s, ['move']); return 'Supplied: a Move card.'; },
        needsEnsure: state => myOps(state) && !handHas(state, 'move'),
        start: state => ({ wins: me(state).combatVictories || 0 }),
        text: state => `Drag a Move card onto your Fleet and fly onto the enemy Archaeologist.`,
        show: state => ({ ghost: state.moveSource ? null : { from: hand('move')(state), to: hexAt(unitsAt(state, 'fleet')[0]) }, callouts: [{ el: hexAt(unitsAt(state, 'explorer', 1)[0]), label: 'Enemy Archaeologist' }, { el: hexAt(unitsAt(state, 'fleet')[0]), label: 'Your Fleet' }] }),
        anchor: state => { const enemy = unitsAt(state, 'explorer', 1)[0]; return (myOps(state) ? hand('move')(state) : null) || hexAt(enemy); },
        done: (state, base) => Boolean(state.pendingCombat) || (me(state).combatVictories || 0) > base.wins },
      { id: 'tactics', title: 'Choose tactics', rule: 'combat-tactics', dialog: '#combat-dialog',
        text: () => battleControl().text,
        anchor: () => battleControl().lit[0] || null, lit: () => battleControl().lit.slice(1),
        done: state => !state.pendingCombat },
      { id: 'report', title: 'Victory', rule: 'combat', dialog: '#message-dialog',
        start: state => ({ wins: me(state).combatVictories || 0 }),
        text: () => 'You defeated the Archaeologist. Civilian-only victories grant no Prestige. Choose Continue.',
        anchor: () => $('#message-dialog #message-continue'),
        done: state => !state.pendingCombatReport && !modalOpen('#message-dialog') },
    ] },
    { id: 'victory', title: 'Winning', steps: [
      { id: 'final-track', title: 'How to win', rule: 'victory', info: true,
        text: (state, port) => `You have ${port.prestige(0)}★. When a round ends with anyone at ${port.victoryTarget()}★ or more, the highest score wins.`,
        show: () => ({ spotlight: [$('#prestige-track')], callouts: [{ el: $('[data-score-player="0"]'), label: 'Your score', side: 'right' }, { el: $('.prestige-track-goal'), label: 'The goal', side: 'bottom' }] }),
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
      id: 'finished', eyebrow: 'Tutorial complete', title: 'Ready for launch', speaker: 'player',
      text: 'I can take it from here, Sen. Next time the rivals will be making moves of their own.',
      rule: 'start', anchor: null,
      buttons: [{ action: 'play', label: guestGame() ? 'Back to your game' : 'Play a real game', primary: true }, { action: 'restart', label: 'Replay tutorial' }, { action: 'back', label: 'Back' }]
    };
    const reviewing = progress.view < progress.step;
    const step = STEPS[reviewing ? progress.view : progress.step];
    // A window this step does not use (left open, or opened to look around): say how to go on.
    const stray = !reviewing && !step.dialog && !Object.keys(step.dialogs || {}).some(modalOpen)
      && $$('dialog[open]').find(d => d.matches(':modal') && d.id);
    if (stray) return {
      id: `${step.id}-stray`, speaker: 'guide', eyebrow: `Lesson ${step.lessonIndex + 1} of ${LESSONS.length} · ${step.lesson.title}`, title: titleOf(step, state),
      text: `Close this window (Close, Done or Escape) to continue: ${typeof step.text === 'function' ? step.text(state, port) : step.text}`,
      rule: step.rule, inDialog: `#${stray.id}`, anchor: null,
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
        id: step.id, step: `${progress.step}:${progress.view}`, speaker: step.speaker, eyebrow, title: titleOf(step, state), rule: step.rule,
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
      text = 'Movement must be the only action on your turn. Choose End turn, then move on your next Operations turn.';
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
      text = `${ringed ? `Now choose the ringed hex${state.moveSource ? ' to move to' : ''}.` : state.moveSource ? 'Now choose a lit hex to move to.' : 'Now choose one of the lit hexes.'} (Escape cancels.)`;
      if (ringed && state.moveSource && scanOpen()) {
        const bounds = aimed.getBoundingClientRect();
        const covered = document.elementFromPoint((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2)?.closest('#sector-popover');
        // The player’s Close control cancels an uncommitted order. If the tutorial can see its
        // chosen destination is covered, dismiss the popover while keeping the Move active.
        if (covered) covered.hidePopover();
      }
    }
    return {
      id: step.id, step: `${progress.step}:${progress.view}`, speaker: step.speaker, eyebrow, title: titleOf(step, state), text, rule: endTurn ? 'round' : step.rule, aside: !reviewing && !openDialog ? note : '',
      orderCorner: step.orderCorner,
      bringIntoView: !reviewing,
      inDialog: openDialog || step.dialog || null, anchor, show: openDialog || step.dialog || endTurn ? null : (() => { try { return step.show?.(state, port) || null; } catch { return null; } })(), avoid: [hexAt(step.aimAt?.(state, port))], marks: (() => { try { return (win ? win.marks?.(state, port) : step.marks?.(state, port)) || []; } catch { return []; } })(),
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

  function coachAction(action) {
    if (action === 'back') { progress.view = Math.max(0, progress.view - 1); saveProgress(); }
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
      tutorial: true, tutorialRules: RULES, tutorialRandom: seeded(SEED),
      clockNow: () => 0, lineup: [1, 2, 3], victoryTarget: 30
    }),
    tip, coachAction, progress: () => ({ ...progress })
  };
})();
