// Heirs Ad Astra guidance: presentation only. On every one of your turns it says what you can
// do right now, beside the piece of the table it is about, and the first time a mechanic
// matters it explains that mechanic once, with a link to its rulebook section. Learn to play
// (tutorial.js) drives the same coach mark through fixed lessons. app.js calls rendered() after
// each render with a read-only port (guidePort); nothing here changes cards, resources or turns.
(() => {
  'use strict';
  const STORE = 'galactic-reach-guide-v1';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const shown = element => Boolean(element?.isConnected && element.getClientRects().length) && getComputedStyle(element).visibility !== 'hidden';
  const RESOURCE_NAMES = { matter: 'Matter', energy: 'Energy', biomass: 'Life', data: 'Data' };
  const esc = text => String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  // Notes write Prestige and relics as ★ and ◈ (the rules' shorthand); they show as the game's
  // symbols (icons.js). An element keeps its words in data-raw, so shortening a note and
  // comparing notes work on the words, never on the drawn symbols. A symbol never wraps away from
  // the word or number it belongs to ("3" and its Prestige symbol stay on one line).
  const glued = html => html.replace(/\S*[★◈]\S*/g, word => `<span class="gr-coach-word">${word}</span>`);
  const rich = text => esc(text).split(/\*\*([^*\n]+)\*\*/g).map((part, index) => {
    const markup = globalThis.heirsIcons ? globalThis.heirsIcons.glyphs(glued(part)) : part;
    return index % 2 ? `<strong>${markup}</strong>` : markup;
  }).join('');
  const setText = (el, text) => { el.dataset.raw = text; el.innerHTML = rich(text); };
  const rawText = el => el.dataset.raw ?? el.textContent;
  // Where each resource comes from, in the words of the rulebook's #resources and #trade.
  const SOURCES = {
    matter: 'Matter: convert a Construct card, or own Matter hexes.',
    energy: 'Energy: convert a Move card, or own Energy hexes.',
    biomass: 'Life: own Life hexes, or trade 4 of another resource for 1 at the bank on your mat.',
    data: 'Data: own Data hexes, or trade 4 of another resource for 1 at the bank on your mat.',
  };
  // Ordinary hex distance between two "q,r" keys.
  const hexDistance = (a, b) => { const [q1, r1] = a.split(',').map(Number), [q2, r2] = b.split(',').map(Number); return (Math.abs(q1 - q2) + Math.abs(r1 - r2) + Math.abs(q1 + r1 - q2 - r2)) / 2; };
  // A game kept on an engine from before Excavate was free still has its cost.
  const digCost = () => port.excavationCost ? `${costText(port.excavationCost)}, ` : '';
  const costText = cost => Object.entries(cost || {}).filter(([, n]) => n > 0).map(([r, n]) => `${n} ${RESOURCE_NAMES[r]}`).join(', ');
  const colonyLife = (card, capture = false) => port.colonyTerms?.(port.cards[card.key].tag, capture)?.biomass
    ?? port.cards[card.key].colonyCost ?? (capture ? 1 : port.colonyCost ?? 2);

  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (saved && typeof saved === 'object') return { enabled: saved.enabled !== false, seen: saved.seen && typeof saved.seen === 'object' ? saved.seen : {} };
    } catch { /* storage blocked: guidance still works for this page */ }
    return { enabled: true, seen: {} };
  }
  const prefs = loadPrefs();
  function savePrefs() { try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch { /* not saved */ } }

  const shownAt = {};
  let port = null, frame = 0, coach = null, targeted = [], lastKey = '', lastAnnounced = '', raisedOver = null, currentAnchor = null, currentAvoid = [];

  // ---- Reading the table: what the player can do right now. ----
  function context() {
    const state = port.state, me = port.me, player = state.players[me];
    const myTurn = state.activePlayer === me && state.winner === null;
    const ops = myTurn && state.phase === 'operations', buy = myTurn && state.phase === 'buy';
    const coords = [...new Set([...Object.keys(state.planets), ...Object.keys(state.fleets || {})])];
    const fleetAt = coord => state.fleets?.[coord]?.[me] || null;
    const myUnits = { settler: [], explorer: [], fleet: [] };
    for (const [coord, byPlayer] of Object.entries(state.fleets || {})) {
      const fleet = byPlayer?.[me];
      if (!fleet) continue;
      for (const type of Object.keys(myUnits)) if (fleet[type] > 0) myUnits[type].push(coord);
    }
    const shipyards = Object.entries(state.planets).filter(([, p]) => p.owner === me && p.upgrade === 'starbase').map(([c]) => c);
    const harvesters = Object.entries(state.planets).filter(([, p]) => p.owner === me && p.upgrade === 'harvester').map(([c]) => c);
    const colonies = Object.entries(state.planets).filter(([, p]) => p.owner === me && p.hasColony).map(([c]) => c);
    // Each hand card's legal starting hexes, exactly as drag-to-play and the Sector Scan offer them.
    const playable = [];
    if (ops && ['prep', 'action'].includes(state.turnStage) && !state.pendingConstruct && !state.pendingColonyBuild) {
      for (const card of player.hand) {
        const def = port.cards[card.key];
        if (!def?.order || def.reaction || def.buyEffect) continue;
        if (def.order === 'special') {
          const movement=['compass','horizon','gravity'].includes(def.relicAbility);
          if(state.parallelTurns&&(def.relicAbility==='keepers'||def.relicAbility==='hourglass'
            ||movement!==(state.parallelTurns.status==='move')))continue;
          playable.push({ card, def, targets: [], kind: 'special' }); continue; }
        const targets = coords.filter(coord => port.ordersAt(coord, card.id).length);
        if (targets.length) playable.push({ card, def, targets, kind: port.ordersAt(targets[0], card.id)[0].type });
      }
    }
    const convertible = player.hand.filter(card => port.canConvertCard(card)) ;
    const canConvert = convertible.length > 0 && port.canConvertCards();
    const marketBuys = buy ? state.market.filter(card => port.canAfford(port.purchaseCost(card.key))) : [];
    const upgrades = buy ? [...player.hand, ...player.discard, ...player.inPlay].filter(card => card.starter && port.starterLevel(card) < 3 && port.resources.some(r => player.resources[r] >= port.upgradePrice(card))) : [];
    return { state, me, player, myTurn, ops, buy, playable, convertible, canConvert, marketBuys, upgrades, myUnits, shipyards, harvesters, colonies, fleetAt };
  }

  // ---- Anchors: the real table elements a tip points at. ----
  const handCard = id => $(`#hand-row .game-card[data-card-id="${CSS.escape(id)}"]`);
  const hex = coord => $(`.hex[data-coord="${CSS.escape(coord)}"]`);
  // The turn's main button: on the desktop table it is the board's own End round & buy / Finish Buy.
  const turnButton = () => firstShown('#board-primary:not([hidden])', '#pass-button:not([hidden])', '#hand-finish-buy-button:not([hidden])', '#finish-buy-button:not([hidden])');
  const firstShown = (...selectors) => selectors.flatMap(s => typeof s === 'string' ? $$(s) : [s]).find(shown) || null;

  // ---- First-time explanations: each shown once, remembered in this browser. ----
  // One short line each, shown at the moment the thing happens and anchored to what it is about.
  const anyHand = c => c.player.hand.find(card => port.cards[card.key].order === 'colonize');
  const EXPLAINERS = [
    { id: 'welcome', when: c => c.ops && c.state.round === 1 && c.state.turnStage === 'prep', title: 'Welcome, commander', rule: 'start',
      text: c => `Race to ${port.victoryTarget()}★. ${c.state.parallelTurns?'Choose Action, Move, or End round & buy before each set of turns.':"Each turn, play one card’s order or pass."}`,
      anchor: () => firstShown('[data-score-player="0"]'), show: () => ({ callouts: [{ el: firstShown('[data-score-player="0"]'), label: 'You: 3★ from your Colony', side: 'right' }] }),
      buttons: [{ action: 'learn', label: walkthroughInProgress() ? "Resume Max's tutorial" : "Max's tutorial", primary: true }] },
    { id: 'hand-lifetime', when: c => c.ops && prefs.seen.welcome, title: 'This round’s hand', rule: 'cleanup-draw',
      text: () => 'Cards you don’t use this round are discarded at its end; resources stay.',
      anchor: () => firstShown('#hand-row'), show: () => ({ callouts: [{ el: firstShown('#hand-row'), label: 'Use or convert these this round' }] }) },
    // Cleanup & draw, the moment a new round's hand has been dealt.
    { id: 'cleanup', when: c => c.ops && c.state.round >= 2, title: 'A new hand', rule: 'cleanup-draw',
      text: () => 'Last round’s cards went to your discard pile; you drew five new ones.',
      anchor: () => firstShown('#discard-button'), show: () => ({ ghost: { from: firstShown('#hand-row'), to: firstShown('#discard-button') }, callouts: [{ el: firstShown('#discard-button'), label: 'Last round’s cards', side: 'left' }, { el: firstShown('#hand-row'), label: 'Five new cards' }] }) },
    // Production, the moment the mat's pieces have moved: the hexes that paid flash.
    { id: 'production', when: c => c.ops && c.state.round >= 2 && prefs.seen.cleanup, title: 'Production', rule: 'resources',
      text: () => document.body.classList.contains('background-stars') ? 'Each hex you own paid out: the pieces on your mat moved up.' : 'Each hex you own paid out: the dials on your mat filled up.',
      anchor: () => firstShown('#resource-grid'), show: c => ({ callouts: [{ el: firstShown('#resource-grid'), label: 'New resources', side: 'left' }, ...producers(c).slice(0, 3).map(coord => ({ el: hex(coord), label: `+${RESOURCE_NAMES[c.state.planets[coord].type]}` }))] }) },
    // Reshuffle, only when the deck has actually run out and the discard was shuffled in.
    { id: 'reshuffle', when: c => c.ops && reshuffled, title: 'Reshuffle', rule: 'round',
      text: () => 'Your deck ran out, so your discard pile was shuffled into a new deck.',
      anchor: () => firstShown('#deck-button'), show: () => ({ ghost: { from: firstShown('#discard-button'), to: firstShown('#deck-button') }, callouts: [{ el: firstShown('#deck-button'), label: 'New deck' }] }) },
    { id: 'buy-turn', when: c => c.buy, title: 'Your Buy turn', rule: 'buy',
      text: () => 'Cards with a gold outline are ones you can afford now.',
      anchor: () => firstShown('[data-buy-market]:not([disabled])', '#market-row'), show: () => ({ callouts: [{ el: firstShown('[data-buy-market]:not([disabled])'), label: 'Gold outline = you can afford it' }] }) },
    { id: 'upgrade-offer', when: c => c.buy && c.upgrades.length > 0, title: 'Upgrades', rule: 'buy',
      text: () => 'Pay 2 of one resource to make a Move or Construct card stronger.',
      anchor: () => firstShown('[data-upgrade-offer]:not([disabled])'), show: () => ({ callouts: [{ el: firstShown('[data-upgrade-offer]:not([disabled])'), label: 'Stronger order' }] }) },
    { id: 'capacity-offer', when: c => c.buy && port.canBuyCapacity(), title: 'Capacity Module', rule: 'capacity-module',
      text: () => 'A Capacity Module card raises your resource limits once you play it.',
      anchor: () => firstShown('[data-capacity-offer]:not([disabled])'), show: () => ({ callouts: [{ el: firstShown('#resource-grid .mat-pips.now i.cap, #resource-grid [data-dial~="limit"]'), label: 'Your limit', side: 'left' }] }) },
    { id: 'shipyard', when: c => c.ops && c.shipyards.length > 0, title: 'Your Shipyard', rule: 'building',
      text: () => 'Use a Construct card’s order here to construct ships.',
      anchor: c => hex(c.shipyards[0]), show: c => ({ callouts: [{ el: hex(c.shipyards[0]), label: 'Your Shipyard' }] }) },
    { id: 'settler', when: c => c.ops && c.myUnits.settler.length > 0, title: 'Your Settler', rule: 'orders',
      text: c => { const g = nearestFreeWorld(c, c.myUnits.settler); return g ? `It founds a Colony on a world’s center: ${g.name} is nearest, ${g.distance} hexes away.` : 'It founds a Colony on the center hex of a world nobody holds.'; },
      anchor: c => hex(c.myUnits.settler[0]), marks: c => { const g = nearestFreeWorld(c, c.myUnits.settler); return g ? [hex(g.center)] : []; },
      show: c => { const g = nearestFreeWorld(c, c.myUnits.settler); return { callouts: [{ el: hex(c.myUnits.settler[0]), label: 'Your Settler' }, ...(g ? [{ el: hex(g.center), label: `${g.name}’s center` }] : [])] }; } },
    { id: 'colonize-card', when: c => c.ops && Boolean(anyHand(c)), title: 'Colonize card', rule: 'orders',
      text: c => `Play it on a Settler standing on a world’s center: ${colonyLife(anyHand(c))} Life, +3★.`,
      anchor: c => handCard(anyHand(c).id) },
    { id: 'probe-card', when: c => c.ops && c.player.hand.some(card => card.key === 'probe'), title: 'Probe / Excavate card', rule: 'movement',
      text: () => 'From your Archaeologist, Probe finds the nearest hidden relic (◈).',
      anchor: c => handCard(c.player.hand.find(card => card.key === 'probe').id) },
    { id: 'relic-located', when: c => Object.values(c.state.planets).some(p => p.special === 'relic' && !p.relicClaimed && port.relicKnown(c.state.clusters[p.cluster])), title: 'Relic located', rule: 'excavation',
      text: () => `On the ◈, the same card excavates it: ${digCost()}+2★.`,
      anchor: c => { const [coord] = Object.entries(c.state.planets).find(([, p]) => p.special === 'relic' && !p.relicClaimed && port.relicKnown(c.state.clusters[p.cluster])) || []; return coord && hex(coord); } },
    { id: 'capacity-full', when: c => c.myTurn && port.resources.some(r => c.player.resources[r] >= port.limits()[r]), title: 'A full resource', rule: 'resources',
      text: () => { const r = port.resources.find(x => port.state.players[port.me].resources[x] >= port.limits()[x]); return `Your ${RESOURCE_NAMES[r]} is at its limit: any more is lost.`; },
      anchor: () => { const r = port.resources.find(x => port.state.players[port.me].resources[x] >= port.limits()[x]); return firstShown(`#resource-grid .resource-box[data-resource="${r}"]`); },
      show: () => { const r = port.resources.find(x => port.state.players[port.me].resources[x] >= port.limits()[x]); return { callouts: [{ el: firstShown(`#resource-grid .resource-box[data-resource="${r}"] :is(i.cap, [data-dial~="limit"])`), label: 'Limit', side: 'left' }] }; } },
    // A table kept on an engine from before the limit of 20 has no maxLimit: its limit was 15.
    { id: 'capacity-module', when: c => c.ops && c.player.hand.some(card => card.key === 'capacityModule'), title: 'Capacity Module card', rule: 'storage-allocation',
      text: () => `Play it to split up to 4 points among your limits, for good. Each resource can reach at most ${port.maxLimit ?? 15}.`,
      anchor: c => handCard(c.player.hand.find(card => card.key === 'capacityModule').id) },
    { id: 'combat', when: c => Boolean(c.state.pendingCombat), inDialog: '#combat-dialog', title: 'Battle', rule: 'combat',
      text: () => 'You drew four cards. Play one each volley: it counts once for each of your Destroyers.' },
    { id: 'halfway', when: c => port.prestige(c.me) >= port.victoryTarget() / 2, title: 'Halfway there', rule: 'victory',
      text: () => `You have ${port.prestige(port.me)}★; the goal is ${port.victoryTarget()}★ at a round’s end.`,
      anchor: () => firstShown('[data-score-player="0"]') },
  ];

  // Your hexes that produce, for the Production moment.
  function producers(c) {
    return Object.entries(c.state.planets).filter(([, p]) => p.owner === c.me && port.resources.includes(p.type) && (p.hasColony || p.upgrade)).map(([k]) => k);
  }

  // ---- The per-turn hint: the one most useful next step. ----
  function hint(c) {
    const s = c.state;
    if (s.winner !== null || port.overflow() >= 0) return null;
    if (s.pendingCombat) return null;
    if (c.ops) {
      if (s.pendingConstruct) return { title: 'Construct again?', text: 'You may pay for a second Construct now: choose a lit hex. Or stop after one.', anchor: firstShown('#finish-construct') };
      if (s.actionMode && ['move', 'construct', 'colonize'].includes(s.actionMode)) {
        const target = firstShown('.hex.cf-drop-target', '.hex.target');
        return { title: 'Choose a lit hex', text: !target ? 'No hex can take this order now: choose Cancel order on the card.' : s.moveSource ? 'Choose a lit hex to move there (your own hex just stays put).' : 'Choose a lit hex for this order.', anchor: target };
      }
      if (s.actionMode === 'excavate') return { title: 'Choose your relic', text: `Choose one of the three relic cards. You ${port.excavationCost ? 'pay the excavation cost and ' : ''}gain 2★.`, anchor: firstShown('#relic-row .game-card') };
      const card = kind => c.playable.find(p => p.kind === kind || p.def.order === kind);
      // The opening: first a Data Harvester (2 Data a round pays for Archaeologists and
      // upgrades), then a Shipyard. Each says what to do with this turn's cards.
      const goals = [];
      const dataHex = c.colonies.flatMap(col => Object.keys(s.planets).filter(k => s.planets[k].cluster === s.planets[col].cluster && hexDistance(k, col) === 1 && s.planets[k].type === 'data' && !s.planets[k].upgrade))[0];
      const yardSite = c.colonies.flatMap(col => Object.keys(s.planets).filter(k => s.planets[k].cluster === s.planets[col].cluster && hexDistance(k, col) === 1 && !s.planets[k].upgrade && s.planets[k].type !== 'data'))[0] || null;
      if (!c.harvesters.length && dataHex) goals.push({ kind: 'harvester', name: 'Data Harvester', button: 'Construct Harvester', cost: port.structures.harvester.cost, site: dataHex, why: '+2 Data every round' });
      if (!c.shipyards.length) goals.push({ kind: 'starbase', name: 'Shipyard', button: 'Construct Shipyard', cost: port.structures.starbase.cost, site: yardSite, why: 'Shipyard: constructs ships' });
      const goal = goals[0];
      const matRow = r => firstShown(`#resource-grid .resource-box[data-resource="${r}"]`);
      if (goal) {
        const construct = card('construct');
        const siteHex = goal.site ? hex(goal.site) : null;
        const show = target => ({ ghost: target, callouts: siteHex ? [{ el: siteHex, label: goal.why }] : [] });
        if (construct && port.canAfford(goal.cost))
          return { title: `Construct a ${goal.name}`, text: `Drag this Construct card onto the ringed hex, then choose ${goal.button}.`,
            anchor: handCard(construct.card.id), marks: siteHex ? [siteHex] : [], avoid: siteHex ? [siteHex] : [], show: show(siteHex ? { from: handCard(construct.card.id), to: siteHex } : null) };
        const short = Object.entries(goal.cost).filter(([r, n]) => c.player.resources[r] < n).map(([r]) => r);
        // Only suggest converting when it really pays for the build this turn (keeping a Construct card to build with).
        const spare = [...c.convertible]; const keep = spare.findIndex(x => x.key === 'construct'); if (keep >= 0) spare.splice(keep, 1);
        const gains = {}; for (const x of (c.canConvert ? spare : [])) for (const [r, n] of Object.entries(port.cards[x.key].resource || {})) gains[r] = (gains[r] || 0) + n;
        const reachable = Object.entries(goal.cost).every(([r, n]) => c.player.resources[r] + (gains[r] || 0) >= n);
        const convert = reachable && construct && spare.find(x => short.some(r => (port.cards[x.key].resource || {})[r]));
        if (convert) {
          const gets = Object.keys(port.cards[convert.key].resource)[0];
          return { title: `First goal: a ${goal.name}`, text: `Short of ${short.map(r => RESOURCE_NAMES[r]).join(' and ')}: drag this ${port.cards[convert.key].name} card onto your mat for ${costText(port.cards[convert.key].resource)}.`,
            anchor: handCard(convert.id), marks: siteHex ? [siteHex] : [], avoid: siteHex ? [siteHex] : [], show: show({ from: handCard(convert.id), to: matRow(gets) }) };
        }
        if (!reachable && convertFirst(c) && !c.playable.length) return convertFirst(c);
        if (!reachable) return { title: `Next: a ${goal.name}`, text: `Not affordable this round. Use your other cards, or End round & buy.`,
          anchor: turnButton(), marks: siteHex ? [siteHex] : [], show: { callouts: [...short.map(r => ({ el: matRow(r), label: `Need more ${RESOURCE_NAMES[r]}`, side: 'left' })), ...(siteHex ? [{ el: siteHex, label: `${goal.name} here` }] : [])] } };
      }
      const colonize = card('colonize');
      if (colonize) {
        const coord = colonize.targets[0], capture = c.state.planets[coord]?.owner != null;
        const price = colonyLife(colonize.card, capture), short = c.player.resources.biomass < price;
        const target = coord && hex(coord), verb = capture ? 'Capture' : 'Found';
        return short
          ? { title: `${verb} a Colony`, text: `Your Settler is on a world center. This Colony costs ${price} Life; you have ${c.player.resources.biomass}. ${SOURCES.biomass}`, anchor: matRow('biomass'), show: { callouts: [{ el: matRow('biomass'), label: `Need ${price} Life`, side: 'left' }] } }
          : { title: `${verb} a Colony`, text: `Drag this Colonize card onto your Settler and choose ${verb} Colony (${price} Life, +3★).`, anchor: handCard(colonize.card.id), show: { ghost: target ? { from: handCard(colonize.card.id), to: target } : null, callouts: target ? [{ el: target, label: 'Your Settler' }] : [] } };
      }
      const excavate = c.playable.find(p => p.kind === 'excavate');
      if (excavate) { const at = hex(excavate.targets[0]); return { title: 'Excavate the relic', text: `Drag this Probe / Excavate card onto your Archaeologist and choose Excavate (${digCost()}+2★).`, anchor: handCard(excavate.card.id), show: { ghost: { from: handCard(excavate.card.id), to: at }, callouts: [{ el: at, label: 'Archaeologist on the ◈' }] } }; }
      const special = c.playable.find(p => p.kind === 'special');
      if (special) return { title: `Play ${special.def.name}`, text: `This card needs no hex: point at it and ${orderHow(special.card.id)}.`, anchor: handCard(special.card.id) };
      const construct = card('construct');
      const yardHex = c.shipyards[0] && hex(c.shipyards[0]);
      if (construct && c.shipyards.length && !c.myUnits.settler.length) {
        const settler = port.canAfford(port.ships.settler.cost), explorer = !c.myUnits.explorer.length && port.relicsRemain() && port.canAfford(port.ships.explorer.cost);
        if (settler || explorer) return { title: settler ? 'Construct a Settler' : 'Construct an Archaeologist', text: `Drag this Construct card onto your Shipyard and choose ${settler ? 'Settler: it founds Colonies (3★ each)' : 'Archaeologist: it finds relics (2★ each)'}.`,
          anchor: handCard(construct.card.id), show: { ghost: { from: handCard(construct.card.id), to: yardHex }, callouts: [{ el: yardHex, label: 'Your Shipyard' }] } };
        const short = Object.entries(port.ships.settler.cost).filter(([r, n]) => c.player.resources[r] < n).map(([r]) => r);
        const conv = c.canConvert ? c.convertible.find(card => short.some(r => (port.cards[card.key].resource || {})[r])) : null;
        return { title: 'Next: a Settler', text: `A Settler needs ${short.map(r => RESOURCE_NAMES[r]).join(' and ')} you lack. ${SOURCES[short[0]]}`,
          anchor: (conv ? handCard(conv.id) : null) || matRow(short[0]), show: { ghost: conv ? { from: handCard(conv.id), to: matRow(Object.keys(port.cards[conv.key].resource)[0]) } : null, callouts: short.map(r => ({ el: matRow(r), label: `Need ${RESOURCE_NAMES[r]}`, side: 'left' })) } };
      }
      // A Settler waiting on a free world's center, but its Colonize card has not come round yet.
      const waiting = c.myUnits.settler.find(coord => port.ordersAt(coord).length === 0 && c.state.planets[coord] && c.state.clusters[c.state.planets[coord].cluster]?.center === coord && c.state.clusters[c.state.planets[coord].cluster].joined === undefined && c.state.planets[coord].owner === null);
      if (waiting && !c.player.hand.some(card => port.cards[card.key].order === 'colonize'))
        return { title: 'Waiting for Colonize', text: 'Your Settler is on a free world center. Its Colonize card comes back in a later hand; leave the Settler there and use your other cards.', anchor: hex(waiting), show: { callouts: [{ el: hex(waiting), label: 'Settler: waiting here' }, { el: firstShown('#discard-button'), label: 'Colonize card: in here', side: 'left' }] } };
      // A relic already located: fly there rather than Probe again.
      const relicCoord = Object.keys(c.state.planets).find(k => { const p = c.state.planets[k]; return p.special === 'relic' && !p.relicClaimed && port.relicKnown(c.state.clusters[p.cluster]); });
      const move = card('move');
      if (relicCoord && c.myUnits.explorer.length && move && !c.myUnits.explorer.includes(relicCoord)) {
        const from = hex(c.myUnits.explorer[0]);
        return { title: 'Fly to the relic', text: 'Drag this Move card onto your Archaeologist and fly toward the ◈ (3 hexes per card).', anchor: handCard(move.card.id), marks: [hex(relicCoord)], show: { ghost: { from: handCard(move.card.id), to: from }, callouts: [{ el: hex(relicCoord), label: '◈ the relic' }, { el: from, label: 'Your Archaeologist' }] } };
      }
      const probe = c.playable.find(p => p.kind === 'probe');
      if (probe && !relicCoord) { const at = hex(probe.targets[0]); return { title: 'Probe for a relic', text: 'Drag this Probe / Excavate card onto your Archaeologist and choose Probe: it finds the nearest relic.', anchor: handCard(probe.card.id), show: { ghost: { from: handCard(probe.card.id), to: at }, callouts: [{ el: at, label: 'Your Archaeologist' }] } }; }
      if (move && c.myUnits.settler.length) {
        // Name the goal: the nearest free world center, and how far it is.
        const goal = nearestFreeWorld(c, c.myUnits.settler);
        const from = hex(c.myUnits.settler[0]);
        return { title: 'Move your Settler', text: `Drag this Move card onto your Settler and step toward ${goal ? `${goal.name}’s center (${goal.distance} hex${goal.distance === 1 ? '' : 'es'} away, dashed ring)` : 'a world nobody holds'}. Settlers move 1 hex per card, so this takes a few rounds.`,
          anchor: handCard(move.card.id), avoid: goal ? [hex(goal.center)] : [], marks: goal ? [hex(goal.center)] : [], show: { ghost: { from: handCard(move.card.id), to: from }, callouts: [{ el: from, label: 'Your Settler' }, ...(goal ? [{ el: hex(goal.center), label: `${goal.name}: found a Colony here` }] : [])] } };
      }
      if (c.playable.length) {
        const first = c.playable[0];
        return { title: 'Your turn', text: `This card has an order you can use now (cards with a gold outline do). Drag it onto a lit hex, or point at it and ${orderHow(first.card.id)}.${fullWarning(c)}`, anchor: handCard(first.card.id) };
      }
      const first = convertFirst(c);
      if (first) return first;
      if(c.state.parallelTurns)return { title:'Nothing left to play',text:'End this turn, then choose again with the table.',anchor:turnButton() };
      return { title: 'Nothing left to play', text: 'No order can be used now: choose End round & buy.', anchor: turnButton(), show: { callouts: [{ el: turnButton(), label: 'Ends your turns this round', side: 'left' }] } };
    }
    if (c.buy) {
      const market = c.marketBuys[0];
      if (market) return { title: 'Buy cards', text: 'You can afford this card (gold outline). Choose it to buy it. It goes to your discard pile. Finish Buy when you are done.', anchor: firstShown(`[data-buy-market][data-card-id="${CSS.escape(market.id)}"]`) };
      if (port.canBuyCapacity()) return { title: 'Raise your limits', text: `A Capacity Module costs ${port.capacityCost()} of each resource. It lets you hold enough to buy bigger cards later. Or choose Finish Buy.`, anchor: firstShown('[data-capacity-offer]:not([disabled])') };
      if (c.upgrades.length && port.resources.some(r => c.player.resources[r] >= 3)) return { title: 'Upgrade a starter', text: 'Upgrade a Move or Construct card for a stronger order: pay 2 of your most plentiful resource. Or choose Finish Buy.', anchor: firstShown('#upgrade-market .game-card:not([disabled])') };
      const exchange=c.player.hand.find(card=>port.cards[card.key].effect?.bankRate);
      if(exchange) return {title:'Use a 2:1 exchange card',text:'You may play this held card during Buy. Choose the resource to give at 2:1, then trade on your mat and keep buying. The rate ends when you finish Buy.',anchor:handCard(exchange.id)};
      return { title: 'Finish Buy', text: 'Nothing here is affordable yet. Choose Finish Buy. Your resources carry over to the next round.', anchor: turnButton() };
    }
    if (!c.myTurn && s.winner === null && ['operations', 'buy'].includes(s.phase)) return { title: 'Rivals are acting', text: `${s.players[s.activePlayer].name} is taking its turn.`, anchor: firstShown(`[data-score-player="${s.activePlayer}"]`), quiet: true };
    return null;
  }

  // The nearest world center nobody holds, by ordinary hex distance from any of the given hexes.
  function nearestFreeWorld(c, from) {
    const distance = hexDistance;
    let best = null;
    for (const cluster of c.state.clusters) {
      const center = c.state.planets[cluster.center];
      if (cluster.kind !== 'world' || cluster.joined !== undefined || !center || center.owner !== null || center.hasColony) continue;
      for (const coord of from) {
        const d = distance(coord, cluster.center);
        if (!best || d < best.distance) best = { name: cluster.name, center: cluster.center, distance: d };
      }
    }
    return best;
  }

  // A Learn to play walkthrough saved part-way: offer to continue it.
  function walkthroughInProgress() {
    return Boolean(globalThis.galacticReachTutorial?.inProgress?.());
  }

  // Converting into a full resource wastes it: say so before the player does it.
  // Before any "End round & buy": leftover level I starters are discarded at round end, so convert them
  // first, unless every resource they would give is already full (then say so and pass).
  function convertFirst(c) {
    if (!c.canConvert || !c.convertible.length) return null;
    const limits = port.limits();
    const useful = c.convertible.filter(card => Object.keys(port.cards[card.key].resource || {}).some(r => c.player.resources[r] < limits[r]));
    const button = firstShown('#convert-all-button:not([hidden])');
    if (!useful.length) return { title: 'End round & buy', text: 'Your leftover cards would only give resources you are full of. Choose End round & buy.', anchor: turnButton(), show: { callouts: [{ el: turnButton(), label: 'Converting now would be wasted', side: 'left' }] } };
    const card = useful[0], gets = Object.keys(port.cards[card.key].resource)[0];
    return { title: 'Convert first', text: 'Unused cards are discarded at round end: convert them to resources first.',
      anchor: button || handCard(card.id), show: { ghost: { from: handCard(card.id), to: firstShown(`#resource-grid .resource-box[data-resource="${gets}"]`) }, callouts: [{ el: firstShown('#hand-row'), label: 'Discarded at round end if unused' }] } };
  }

  function fullWarning(c) {
    const limits = port.limits();
    const wasted = [...new Set(c.convertible.flatMap(card => Object.keys(port.cards[card.key].resource || {}).filter(r => c.player.resources[r] >= limits[r])))];
    return wasted.length ? ` Careful: your ${wasted.map(r => RESOURCE_NAMES[r]).join(' and ')} ${wasted.length > 1 ? 'are' : 'is'} full, so converting a card into ${wasted.length > 1 ? 'them' : 'it'} now would waste it.` : '';
  }

  // ---- The coach mark itself. ----
  function ensureCoach() {
    if (coach) return coach;
    coach = document.createElement('aside');
    coach.id = 'gr-coach';
    coach.className = 'gr-coach';
    coach.setAttribute('role', 'note');
    coach.setAttribute('aria-live', 'polite');
    coach.hidden = true;
    document.body.appendChild(coach);
    coach.addEventListener('click', event => {
      const button = event.target.closest('[data-coach]');
      if (!button) return;
      const action = button.dataset.coach;
      if (action === 'got-it') { prefs.seen[button.dataset.id] = true; savePrefs(); }
      if (action === 'hide') setEnabled(false);
      if (action === 'dismiss') { dismissed = `${port.turnSerial()}|${(coach.querySelector('.gr-coach-title') ? rawText(coach.querySelector('.gr-coach-title')) : '')}`; hide(); return; }
      if (action === 'learn') { prefs.seen.welcome = true; savePrefs(); location.href = `${location.pathname}?tutorial=1`; return; }
      if (action === 'more') { coach.dataset.expanded = String(coach.dataset.expanded !== 'true'); schedule(); return; }
      globalThis.galacticReachTutorial?.coachAction?.(action, button.dataset);
      schedule();
    });
    return coach;
  }

  function clearTargets() { targeted.forEach(element => element.classList.remove('gr-coach-target', 'gr-coach-goal', 'gr-coach-card-cue')); targeted = []; }

  // Where to aim at an element: a fanned hand card shows only a strip before the next card
  // covers it, so aim at the middle of that strip (the pointer and a note's tail agree).
  function aimX(anchor) {
    const r = anchor.getBoundingClientRect();
    let right = r.right;
    const next = anchor.closest('#hand-row') && anchor.nextElementSibling?.matches?.('.game-card') ? anchor.nextElementSibling.getBoundingClientRect() : null;
    if (next && next.left > r.left && next.left < right) right = next.left;
    return (r.left + right) / 2;
  }

  // A small arrow above the one element the note means (below it near the window's top edge).
  let pointer = null;
  function placePointer(anchor) {
    if (!pointer) {
      pointer = document.createElement('div');
      pointer.className = 'gr-coach-pointer';
      pointer.setAttribute('aria-hidden', 'true');
      pointer.setAttribute('popover', 'manual');
      pointer.innerHTML = '<svg viewBox="0 0 28 30"><path d="M14 29 3 15h7V1h8v14h7z" fill="currentColor" stroke="#062026" stroke-width="1.5" stroke-linejoin="round"/></svg>';
      document.body.appendChild(pointer);
    }
    // A whole row or panel (your hand, the mat, the score track) gets the ring but no arrow:
    // an arrow at its middle would seem to single out one card in it.
    const single = anchor && !anchor.matches('#hand-row, #resource-grid, #prestige-track, #phase-stepper, #relic-row, #sector-popover');
    // A note laid beside its anchor already points at it with its own arrow.
    const ownArrow = coach && ['top', 'bottom', 'left', 'right'].includes(coach.dataset.side) && !coach.classList.contains('docked');
    const visible = single && !ownArrow && shown(anchor) && coach && !coach.hidden && getComputedStyle(coach).display !== 'none' && getComputedStyle(coach).visibility !== 'hidden';
    if (!visible) { if (pointer.matches(':popover-open')) pointer.hidePopover(); pointer.hidden = true; return; }
    const r = anchor.getBoundingClientRect(), below = r.top < 40;
    pointer.classList.toggle('below', below);
    pointer.style.left = `${Math.round(Math.max(2, Math.min(innerWidth - 30, aimX(anchor) - 14)))}px`;
    pointer.style.top = `${Math.round(below ? r.bottom + 4 : r.top - 34)}px`;
    pointer.hidden = false;
    if (!pointer.matches(':popover-open')) pointer.showPopover();
  }


  function place(tip) {
    const box = ensureCoach();
    const dialog = $$('dialog[open]').find(d => d.matches(':modal'));
    const host = tip.inDialog && dialog?.matches(tip.inDialog) ? dialog : dialog ? null : document.body;
    if (!host) { hide(); return; }
    // While the Trade panel is pulled out, table notes wait, as they do for a dialog.
    if (host === document.body && $$('.trade-drawer.open').length) { hide(); return; }
    // On the table the note is a manual popover, so it stays above the Sector Scan popover;
    // inside a modal dialog (a battle, a choice) it sits at the top of that dialog instead.
    if (box.parentElement !== host) {
      if (box.matches(':popover-open')) box.hidePopover();
      const heading = host === document.body ? null : host.querySelector('.dialog-heading');
      if (host === document.body) host.appendChild(box); else if (heading) heading.after(box); else host.prepend(box);
      raisedOver = null;
    }
    box.classList.toggle('in-dialog', host !== document.body);
    if (host === document.body) box.setAttribute('popover', 'manual'); else box.removeAttribute('popover');
    box.toggleAttribute('data-turn-controls', Boolean(tip.showTurnControls));
    box.classList.toggle('quiet', Boolean(tip.quiet));
    const key = JSON.stringify([tip.id, tip.title, tip.text, tip.step, tip.aside || '']);
    if (key !== lastKey) {
      lastKey = key;
      box.dataset.expanded = 'false';
      delete box.dataset.full;
      const buttons = [...(tip.buttons || []), { action: 'more', label: 'More' }];
      const bar = tip.progress ? `<ol class="gr-coach-progress" aria-hidden="true">${Array.from({ length: tip.progress.lessons }, (_, i) => `<li class="${i < tip.progress.finishedLessons ? 'done' : ''}${i === tip.progress.current ? ' current' : ''}"></li>`).join('')}</ol>` : '';
      const heading = `<div class="gr-coach-eyebrow">${esc(tip.eyebrow || 'Guide')}</div><strong class="gr-coach-title" data-raw="${esc(tip.title)}">${rich(tip.title)}</strong>`;
      box.innerHTML = `${bar}${heading}<p class="gr-coach-text" data-raw="${esc(tip.text)}">${rich(tip.text)}</p>${tip.aside ? `<p class="gr-coach-aside">${rich(tip.aside)}</p>` : ''}${tip.rule ? `<a class="gr-coach-rule" href="rulebook.html#${esc(tip.rule)}" target="_blank" rel="noopener">Rules ↗</a>` : ''}<div class="gr-coach-actions">${buttons.map(b => `<button type="button" class="button ${b.primary ? 'button-primary' : 'button-ghost'}${b.quiet ? ' gr-coach-quiet' : ''}${b.link ? ' gr-coach-link' : ''}"${b.title ? ` title="${esc(b.title)}"` : ''} data-coach="${esc(b.action)}"${b.id ? ` data-id="${esc(b.id)}"` : ''}${b.aria ? ` aria-label="${esc(b.aria)}"` : ''}${b.action === 'more' ? ' hidden' : ''}${b.disabled ? ' disabled' : ''}>${esc(b.label)}</button>`).join('')}</div><span class="gr-coach-arrow" aria-hidden="true"></span>`;
      if (!tip.quiet && tip.text !== lastAnnounced) lastAnnounced = tip.text;
    }
    box.hidden = false;
    if (host === document.body) {
      // Raise above any popover opened since (the Sector Scan): showing again puts it on top.
      const others = $$(':popover-open').filter(el => el !== box && el !== pointer).map(el => el.id).join(',');
      if (!box.matches(':popover-open') || others !== raisedOver) {
        if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); raisedOver = others;
        if (pointer?.matches(':popover-open')) pointer.hidePopover();
      }
    }
    clearTargets();
    // What the note lights lies where the note is: on the table, or inside its window (a battle's
    // tactics, a window's button), never on the table behind a window.
    const here = el => Boolean(el && (host === document.body || host.contains(el)) && shown(el));
    const anchor = here(tip.anchor) ? tip.anchor : null;
    // A choice between equals (two tactics) lights each of them alike.
    if (anchor && !tip.noPulse) for (const el of [anchor, ...(tip.lit || []).filter(here)]) { el.classList.add('gr-coach-target'); targeted.push(el); }
    currentAnchor = anchor;
    currentAvoid = [...(tip.avoid || []), ...(tip.show?.callouts || []).map(c => c?.el), ...(tip.show?.spotlight || []), tip.show?.ghost?.to].filter(el => el && el !== anchor && !el.contains?.(anchor));
    pendingShow = host === document.body ? tip.show || null : null;
    // A destination the note names (a world to reach, a window's settings) gets a quieter dashed ring of its own.
    for (const mark of (tip.marks || []).filter(here)) { mark.classList.add('gr-coach-goal'); targeted.push(mark); }
    box.classList.toggle('free', Boolean(tip.free || tip.dock || tip.dockCorner));
    if (host !== document.body) {
      box.style.left = box.style.top = box.style.width = ''; box.dataset.side = 'inline'; box.classList.remove('docked'); placePointer(null);
      // A note must not push the window's own buttons (a battle's tactics) off screen: shorten it.
      const text = box.querySelector('.gr-coach-text');
      const over = Math.max(host.getBoundingClientRect().bottom - innerHeight + 8, host.scrollHeight - host.clientHeight);
      const more = box.querySelector('[data-coach="more"]');
      if (box.dataset.expanded === 'true') { if (text && box.dataset.full) setText(text, box.dataset.full); if (more) { more.hidden = false; more.textContent = 'Less'; } }
      else {
        // With a lit control the window scrolls to it instead, so the one line naming it stays whole.
        const cut = text && over > 0 && !anchor && !box.dataset.full ? fitText(box, text, Math.max(60, box.offsetHeight - over)) : Boolean(box.dataset.full && text && rawText(text) !== box.dataset.full);
        if (more) { more.hidden = !cut; more.textContent = 'More'; }
      }
      // The lit control is on screen: a window that scrolls moves once, as the note appears, and only
      // as far as needed, so the control shows below the note (which stays at the window's top).
      if (anchor && box.dataset.revealed !== lastKey) {
        box.dataset.revealed = lastKey;
        const r = anchor.getBoundingClientRect(), floor = Math.min(host.getBoundingClientRect().bottom, innerHeight) - 8, ceiling = box.getBoundingClientRect().bottom + 8;
        if (r.bottom > floor) host.scrollTop += Math.max(0, Math.min(r.bottom - floor, r.top - ceiling)); else if (r.top < ceiling) host.scrollTop -= ceiling - r.top;
      }
      return;
    }
    const roomForCorner = matchMedia('(min-width: 600px) and (min-height: 600px)').matches;
    currentDock = roomForCorner && tip.dockCorner || tip.dock;
    currentHold = Boolean(tip.hold);
    box.classList.toggle('docked', Boolean(currentDock && (currentDock === 'right' || noteHome())));
    position(box, anchor);
  }

  // Keep desktop dialogue centered above the map and clear of the side panels.
  function noteHome() {
    if (matchMedia('(max-width: 899px), (max-height: 599px)').matches) return null;
    const mid = innerWidth / 2, top = 10;
    let halfWidth = Math.min(290, mid - 10);
    for (const el of $$('#prestige-track, #resource-grid, .map-tools, #market-gallery:not([hidden]), #table-menu-button').filter(shown)) {
      const bounds = el.getBoundingClientRect();
      if (bounds.bottom <= top || bounds.top >= top + 205) continue;
      if (bounds.right <= mid) halfWidth = Math.min(halfWidth, mid - bounds.right - 10);
      if (bounds.left >= mid) halfWidth = Math.min(halfWidth, bounds.left - mid - 10);
    }
    if (halfWidth < 150) return null;
    return { left: mid - halfWidth, top, width: 2 * halfWidth };
  }
  // Learn to play's notes live at home and name every part they light at once.
  const atHome = tip => tip && { ...tip, dock: true, show: tip.show && { ...tip.show, together: true } };

  // A long docked note shows its first whole sentences until you choose More, so nothing is cut.
  function fitText(box, text, room) {
    const full = box.dataset.full || rawText(text);
    box.dataset.full = full;
    setText(text, full);
    if (box.offsetHeight <= room) return false;
    const sentences = full.split(/(?<=[.!?])\s+/);
    for (let count = sentences.length - 1; count >= 1; count--) {
      setText(text, `${sentences.slice(0, count).join(' ')} …`);
      if (box.offsetHeight <= room) return true;
    }
    const words = sentences[0].split(/\s+/);
    for (let count = words.length - 1; count >= 4; count--) {
      setText(text, `${words.slice(0, count).join(' ')} …`);
      if (box.offsetHeight <= room) return true;
    }
    return true;
  }

  // Beside the anchor, never over it and never off screen (the table does not scroll).
  // ---- Show, don't tell: a spotlight, labelled callouts and a ghost drag, drawn over the real
  // table (never intercepting a click). A step names the parts it talks about; the stage lights
  // them, labels them (Learn to play all at once, your own games one at a time), and shows the drag
  // it asks for. Reduced motion: all still. ----
  let pendingShow = null, currentDock = false, currentHold = false;
  let dismissed = '';
  let stage = null, currentShow = null, showKey = '', activeCallout = 0, ghostAnimation = null, ghostKey = '';
  const reducedMotion = () => Boolean(matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const SVG = 'http://www.w3.org/2000/svg';
  // Parts of the table that carry text: a note avoids lying over them, preferring empty felt or the map.
  const TEXTY = '.game-card, .panel, #fleet-glance, .log-panel, .relic-row, .resource-box, #prestige-track, .phase-stepper, .pile-stats > button, #map-legend-corner, .map-tools, .board-heading, .console-tab, #board-primary, #open-trade, #market-handle, #relics-handle, #market-gallery:not([hidden]), #convert-all-button';
  function ensureStage() {
    if (stage) return stage;
    stage = document.createElement('div');
    stage.className = 'gr-stage';
    stage.setAttribute('aria-hidden', 'true');
    stage.setAttribute('popover', 'manual');
    stage.innerHTML = `<svg class="gr-stage-svg" xmlns="${SVG}"><defs><mask id="gr-stage-mask" maskUnits="userSpaceOnUse"><rect class="gr-stage-all" x="0" y="0" fill="white"></rect><g class="gr-stage-holes"></g></mask><marker id="gr-stage-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#6ff3ff"></path></marker></defs><rect class="gr-stage-dim" x="0" y="0" mask="url(#gr-stage-mask)"></rect><g class="gr-stage-rings"></g><path class="gr-stage-path" marker-end="url(#gr-stage-head)"></path></svg><div class="gr-stage-labels"></div><div class="gr-stage-ghost"><span>↓</span></div>`;
    document.body.appendChild(stage);
    // Your own games' notes label one callout at a time, in the order the note names them. (A still
    // change, not an animation: it also runs under reduced motion.) Learn to play labels them all
    // at once (together), so nothing on its table changes while you read.
    setInterval(() => { if (currentShow?.callouts?.length > 1 && !currentShow.together) { activeCallout = (activeCallout + 1) % currentShow.callouts.length; drawStage(); } }, 2400);
    return stage;
  }
  function setShow(show) {
    const callouts = (show?.callouts || []).filter(c => c?.el && shown(c.el));
    const spotlight = (show?.spotlight || []).filter(el => el && shown(el));
    const ghost = show?.ghost?.from && show.ghost.to && shown(show.ghost.from) && shown(show.ghost.to) ? show.ghost : null;
    currentShow = callouts.length || spotlight.length || ghost ? { callouts, spotlight, ghost, together: Boolean(show?.together) } : null;
    const key = currentShow ? JSON.stringify([callouts.map(c => c.label), spotlight.length, Boolean(ghost)]) : '';
    if (key !== showKey) { showKey = key; activeCallout = 0; }
    drawStage();
  }
  function hideStage() {
    if (!stage) return;
    if (stage.matches(':popover-open')) stage.hidePopover();
    ghostAnimation?.cancel(); ghostAnimation = null; ghostKey = '';
  }
  const pad = (r, n) => ({ left: r.left - n, top: r.top - n, right: r.right + n, bottom: r.bottom + n, width: r.width + 2 * n, height: r.height + 2 * n });
  function spotlightBounds(element) {
    const bounds = element.getBoundingClientRect();
    if (!element.matches('body.gr-sun-demo-pulse .turn-star') || reducedMotion()) return bounds;
    // The sun grows from the top-right corner. Leave room for its whole pulse between renders.
    const scale = Number(getComputedStyle(element).getPropertyValue('--turn-sun-pulse-scale')) || 1;
    const width = element.offsetWidth * scale, height = element.offsetHeight * scale;
    const { right, top } = bounds;
    return { left: right - width, top, right, bottom: top + height, width, height };
  }
  // A callout's label, on the given side of its part (a raised label, 'top' lifted by `lift` px, sits
  // above a crowded row).
  const labelStyle = (r, side, W, lift = 0) => side === 'left' ? `right:${Math.round(W - r.left + 6)}px;top:${Math.round(r.top + r.height / 2)}px;transform:translateY(-50%)`
    : side === 'right' ? `left:${Math.round(r.right + 6)}px;top:${Math.round(r.top + r.height / 2)}px;transform:translateY(-50%)`
    : side === 'bottom' ? `left:${Math.round(r.left + r.width / 2)}px;top:${Math.round(r.bottom + 6)}px;transform:translateX(-50%)`
    : `left:${Math.round(r.left + r.width / 2)}px;top:${Math.round(r.top - 6 - lift)}px;transform:translate(-50%,-100%)`;
  function drawStage() {
    const visibleNote = coach && !coach.hidden && !coach.classList.contains('in-dialog') && getComputedStyle(coach).display !== 'none' && getComputedStyle(coach).visibility !== 'hidden';
    if (!currentShow || !visibleNote) { hideStage(); return; }
    ensureStage();
    if (!stage.matches(':popover-open')) {
      stage.showPopover();
      // The note and its arrow stay above the stage.
      if (coach.matches(':popover-open')) { coach.hidePopover(); coach.showPopover(); }
      if (pointer?.matches(':popover-open')) { pointer.hidePopover(); pointer.showPopover(); }
    }
    const W = innerWidth, H = innerHeight, svg = stage.querySelector('svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    for (const r of stage.querySelectorAll('.gr-stage-all, .gr-stage-dim')) { r.setAttribute('width', W); r.setAttribute('height', H); }
    // Spotlight: dim everything except the named parts, the note and what it points at.
    const lit = currentShow.spotlight.length ? [...currentShow.spotlight, ...currentShow.callouts.map(c => c.el), coach, currentAnchor].filter(el => el && shown(el)) : [];
    stage.classList.toggle('dimmed', lit.length > 0);
    stage.querySelector('.gr-stage-holes').innerHTML = lit.map(el => { const r = pad(spotlightBounds(el), 6); return `<rect x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" rx="10" fill="black"></rect>`; }).join('');
    // Callouts: a ring around each part and a short label. Your own games label one part at a time
    // (the current one is lit; every part keeps its ring). Learn to play labels every part at once.
    const rings = [], labels = [];
    const willem = !document.body.classList.contains('background-stars');
    currentShow.callouts.forEach((c, i) => {
      const r = pad(c.el.getBoundingClientRect(), 3), active = currentShow.together || i === activeCallout % currentShow.callouts.length;
      rings.push(`<rect class="gr-stage-ring${active ? ' active' : ''}" x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" rx="8"></rect>`);
      if (active) labels.push({ r, market: willem ? c.el.closest('#market-row, #upgrade-market, .relic-row') : null, side: c.side || (r.top < 34 ? 'bottom' : 'top'), label: c.label });
    });
    stage.querySelector('.gr-stage-rings').innerHTML = rings.join('');
    const layer = stage.querySelector('.gr-stage-labels');
    const handCards = willem ? $$('#hand-row > .game-card').filter(shown).map(card => card.getBoundingClientRect()) : [];
    layer.innerHTML = labels.map(l => `<span class="gr-stage-label active" style="${labelStyle(l.r, l.side, W)}">${rich(l.label)}</span>`).join('');
    // Keep a label out of the note and the card faces it points to. If adjacent
    // cards fill the space near the target, look around the whole market row.
    const taken = [coach, pointer?.hidden ? null : pointer].filter(Boolean).map(el => el.getBoundingClientRect());
    const over = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    [...layer.children].forEach((span, i) => {
      const { r, side, market } = labels[i];
      const row = market?.getBoundingClientRect();
      const protectedPanels = market ? $$('#prestige-track, #resource-grid, #phase-stepper, #map-legend-corner').filter(shown) : [];
      const blocked = [...taken, ...handCards];
      if (market) blocked.push(...[...market.querySelectorAll('.game-card'), ...protectedPanels]
        .filter(shown).map(element => element.getBoundingClientRect()));
      const fits = ([anchor, place, lift = 0]) => {
        span.style.cssText = labelStyle(anchor, place, W, lift);
        const b = span.getBoundingClientRect();
        return b.left >= 0 && b.right <= W && b.top >= 0 && b.bottom <= H && !blocked.some(t => over(b, t));
      };
      const sides = [side, ...['top', 'bottom', 'right', 'left'].filter(other => other !== side)];
      const tall = span.offsetHeight + 4;
      const places = sides.map(place => [r, place]);
      if (row) places.push(...sides.map(place => [row, place]));
      if (currentShow.together || willem) places.push(...[1, 2, 3, 4].map(k => [r, 'top', k * tall]));
      if ((willem || currentShow.together) && !places.some(fits)) span.style.cssText = labelStyle(r, side, W);
      taken.push(span.getBoundingClientRect());
    });
    // Ghost drag: a dashed arrow from the card to where it goes, and a card gliding along it.
    const path = stage.querySelector('.gr-stage-path'), ghostEl = stage.querySelector('.gr-stage-ghost');
    const g = currentShow.ghost;
    if (!g) { path.setAttribute('d', ''); ghostEl.hidden = true; ghostAnimation?.cancel(); ghostAnimation = null; ghostKey = ''; return; }
    const a = g.from.getBoundingClientRect(), b = g.to.getBoundingClientRect();
    const x1 = aimX(g.from), y1 = a.top + Math.min(30, a.height / 2), x2 = b.left + b.width / 2, y2 = b.top + b.height / 2;
    const cx = (x1 + x2) / 2, cy = Math.min(y1, y2) - Math.max(40, Math.abs(x2 - x1) * 0.18);
    path.setAttribute('d', `M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2}`);
    ghostEl.hidden = reducedMotion();
    const key = [x1, y1, x2, y2].map(Math.round).join(',');
    if (!reducedMotion() && key !== ghostKey) {
      ghostKey = key; ghostAnimation?.cancel();
      const at = t => { const u = 1 - t; return [u * u * x1 + 2 * u * t * cx + t * t * x2, u * u * y1 + 2 * u * t * cy + t * t * y2]; };
      const frames = [0, .25, .5, .75, 1].map(t => { const [x, y] = at(t); return { transform: `translate(${x - 22}px, ${y - 30}px)`, opacity: t === 0 ? 0 : t === 1 ? .2 : .9 }; });
      ghostAnimation = ghostEl.animate(frames, { duration: 1700, iterations: Infinity, easing: 'ease-in-out', endDelay: 500 });
    }
  }

  // The market drawer (app.js showMarket) slides on the table's right edge. While it moves, notes,
  // the arrow and the rings keep their places (a note never rides along with the panel); a note
  // that has not been placed yet waits. They are placed once when it has settled.
  const supplyMoving = () => document.documentElement.classList.contains('market-moving');
  function position(box, anchor) {
    if (supplyMoving()) { if (box.dataset.placed !== lastKey) box.style.visibility = 'hidden'; return; }
    box.style.visibility = ''; box.dataset.placed = lastKey;
    // Recheck the desktop dialogue space as the table settles.
    if (box.classList.contains('free') && !box.classList.contains('in-dialog')) box.classList.toggle('docked', Boolean(currentDock && (currentDock === 'right' || noteHome())));
    // A note that holds its place (a walkthrough step seen again with Back) stays where it was,
    // kept on screen, and points at nothing. A note at home is already in its place.
    if (currentHold && box.style.top && !box.classList.contains('docked')) {
      const r = box.getBoundingClientRect(), margin = 10;
      box.style.left = `${Math.round(Math.max(margin, Math.min(innerWidth - r.width - margin, r.left)))}px`;
      box.style.top = `${Math.round(Math.max(margin, Math.min(innerHeight - r.height - margin, r.top)))}px`;
      box.dataset.side = 'none';
    } else positionBox(box, anchor);
    placePointer(anchor); drawStage();
  }
  // The map's open stretches: with the market's whole cards up (app.js showMarket), the strip of map
  // between the left-hand panels and the sheet, and on a tall table the band of map under the sheet.
  function openMaps() {
    const r = $('.board-map-region')?.getBoundingClientRect(), sheet = $('.market-sheet');
    if (!r || !shown(sheet)) return r ? [r] : [];
    const panels = ['#prestige-track', '.phase-stepper', '.log-panel:not(.open)', '#map-legend-corner'].map(sel => $(sel)?.getBoundingClientRect()).filter(p => p?.width);
    const left = Math.max(r.left, ...panels.map(p => p.right)) + 10, s = sheet.getBoundingClientRect();
    return [new DOMRect(left, r.top, Math.max(0, s.left - 8 - left), r.height),
      new DOMRect(Math.max(left, s.left), s.bottom + 8, Math.max(0, s.right - Math.max(left, s.left)), Math.max(0, r.bottom - s.bottom - 8))];
  }
  function positionBox(box, anchor, extraAvoid = currentAvoid, { besideOnly = false } = {}) {
    const margin = 10, gap = 14, vw = innerWidth, vh = innerHeight;
    if (box.classList.contains('docked') && currentDock === 'right') {
      const inset = Math.max(24, Math.round(vw * .06));
      const width = Math.min(340, vw - 2 * inset);
      box.style.width = `${width}px`;
      box.querySelector('[data-coach="more"]').hidden = true;
      const height = box.offsetHeight;
      const handTop = $('#hand-row')?.getBoundingClientRect().top || vh;
      const left = vw - width - inset;
      let top = Math.max(margin, Math.min(handTop, vh - inset) - height - gap);
      const marked = extraAvoid.map(el => el.getBoundingClientRect());
      for (const rect of marked.sort((a, b) => b.top - a.top)) {
        if (rect.right > left && rect.left < left + width && rect.bottom > top && rect.top < top + height) {
          top = Math.max(margin, rect.top - height - gap);
        }
      }
      box.style.left = `${left}px`;
      box.style.top = `${Math.round(top)}px`;
      box.dataset.side = 'none';
      return;
    }
    const dock = box.classList.contains('docked') ? noteHome() : null;
    if (dock) {
      box.style.width = `${Math.round(dock.width)}px`;
      box.querySelector('[data-coach="more"]').hidden = true;
      box.style.left = `${Math.round(dock.left)}px`;
      box.style.top = `${Math.round(dock.top)}px`;
      box.dataset.side = 'none';
      return;
    }
    box.style.width = '';
    const width = box.offsetWidth, height = box.offsetHeight;
    if (!anchor) {
      const map = $('.board-map-region')?.getBoundingClientRect();
      const left = map && map.width > width ? map.left + (map.width - width) / 2 : (vw - width) / 2;
      box.style.left = `${Math.max(margin, Math.min(vw - width - margin, left))}px`;
      box.style.top = `${Math.max(margin, (map?.top ?? 0) + margin)}px`;
      box.dataset.side = 'none';
      return;
    }
    // A choice inside the Sector Scan: lay the note beside the whole scan, not over it.
    const around = anchor.closest('#sector-popover') || anchor;
    const a = around.getBoundingClientRect();
    const sides = around === anchor ? ['top', 'bottom', 'right', 'left'] : ['right', 'left', 'top', 'bottom'];
    // Level with the anchor itself, even when the note lies beside the whole Sector Scan.
    const levelY = (b => b.top + b.height / 2)(anchor.getBoundingClientRect());
    const clampX = x => Math.max(margin, Math.min(vw - width - margin, x));
    const clampY = y => Math.max(margin, Math.min(vh - height - margin, y));
    // Each side, slid along it at a few offsets, so the note can find empty felt beside its target
    // (the arrow still aims at the target from wherever the note lands on that side).
    const ax = aimX(anchor), slides = [0, -0.35, 0.35, -0.7, 0.7];
    const options = [];
    for (const k of slides) {
      options.push(
        { side: 'top', left: clampX(ax - width / 2 + k * width), top: a.top - gap - height, fits: a.top - gap - height >= margin, slide: Math.abs(k) },
        { side: 'bottom', left: clampX(ax - width / 2 + k * width), top: a.bottom + gap, fits: a.bottom + gap + height <= vh - margin, slide: Math.abs(k) },
        { side: 'right', left: a.right + gap, top: clampY(levelY - height / 2 + k * height), fits: a.right + gap + width <= vw - margin, slide: Math.abs(k) },
        { side: 'left', left: a.left - gap - width, top: clampY(levelY - height / 2 + k * height), fits: a.left - gap - width >= margin, slide: Math.abs(k) });
    }
    // A crowded corner (the discard pile, the turn button): the nearest open stretch of the map,
    // with the separate arrow on the target. Chosen only when every side would cover text.
    // A bubble with no separate arrow (the Sector Scan) stays beside its target so its own arrow can aim.
    for (const map of besideOnly ? [] : openMaps()) if (map.width > width && map.height > height) {
      options.push({ side: 'none', left: Math.max(map.left, Math.min(map.right - width, ax - width / 2)), top: Math.max(map.top, Math.min(map.bottom - height, a.top - gap - height)), fits: true, slide: 1.5 });
      // While a raised card fills part of the map, any open stretch of it (nearer is better).
      for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) {
        const left = map.left + (map.width - width) * fx, top = map.top + (map.height - height) * fy;
        options.push({ side: 'none', left, top, fits: true, slide: 2 + Math.hypot(left + width / 2 - ax, top + height / 2 - (a.top + a.height / 2)) / 150 });
      }
    }
    // The wider Market can meet the standings near the top while still leaving
    // a clear strip to the left of its lower rows.
    const market = !besideOnly && $('.market-full .market-sheet');
    if (shown(market)) {
      const sheet = market.getBoundingClientRect(), left = sheet.left - width - gap;
      const standings = $('#prestige-track')?.getBoundingClientRect();
      for (const top of [clampY(levelY - height / 2), clampY((standings?.bottom || 0) + gap)]) {
        options.push({ side: 'none', left, top, fits: left >= margin, slide: 2 });
      }
    }
    // Of the sides that fit, prefer the one that hides least of what you may need next: the lit
    // hexes of an aimed order and an open Sector Scan.
    const avoid = [around, ...$$('.hex.cf-drop-target, .hex.target'), ...$$('#sector-popover:popover-open'), ...extraAvoid, ...$$('#hand-row .game-card, .pile-stats > button, #board-primary:not([hidden]), #resource-grid, #open-trade, #market-handle, #relics-handle, #market-gallery:not([hidden]), #convert-all-button:not([hidden]), #prestige-track, [data-guide-switch]')].filter((el, i) => el && el !== box && (i === 0 || (el !== around && !around.contains(el)))).map(el => el.getBoundingClientRect());
    const covered = o => avoid.reduce((sum, r) => sum + Math.max(0, Math.min(o.left + width, r.right) - Math.max(o.left, r.left)) * Math.max(0, Math.min(o.top + height, r.bottom) - Math.max(o.top, r.top)), 0);
    const raised = $$(':is(#hand-row, .market-cards, .relic-row) .game-card:is(:hover, :focus-within), .toast').map(el => el.getBoundingClientRect());
    const texty = $$(TEXTY).filter(el => el !== around && !el.contains(around) && !around.contains(el) && shown(el)).map(el => el.getBoundingClientRect());
    const area = (o, r) => Math.max(0, Math.min(o.left + width, r.right) - Math.max(o.left, r.left)) * Math.max(0, Math.min(o.top + height, r.bottom) - Math.max(o.top, r.top));
    const hexRects = $$('.hex').map(h => h.getBoundingClientRect());
    const overHexes = o => hexRects.reduce((n, r) => n + (r.right > o.left && r.left < o.left + width && r.bottom > o.top && r.top < o.top + height ? 1 : 0), 0);
    // The Sector Scan never lies on a hex you may choose next (a Move's reachable hexes, an order's
    // sites): where no place beside its hex is clear of them all, it takes the nearest clear place on
    // the table instead, without its arrow (rules #movement).
    if (besideOnly) {
      const lit = $$('.hex.target, .hex.cf-drop-target').map(h => h.getBoundingClientRect());
      const blocks = o => lit.some(r => area(o, r) > 0);
      if (lit.length && options.every(o => !o.fits || blocks(o))) {
        const own = anchor.getBoundingClientRect(), kept = extraAvoid.map(el => el.getBoundingClientRect()), step = 16, clear = [];
        for (let left = margin; left + width <= vw - margin; left += step) for (let top = margin; top + height <= vh - margin; top += step) {
          const o = { side: 'none', left, top, fits: true, slide: 0 };
          if (blocks(o) || area(o, own) > 0) continue;
          o.away = Math.hypot(left + width / 2 - (own.left + own.width / 2), top + height / 2 - (own.top + own.height / 2)) + (kept.some(r => area(o, r) > 0) ? vw + vh : 0);
          clear.push(o);
        }
        clear.sort((x, y) => x.away - y.away);
        if (clear.length) { options.length = 0; options.push(clear[0]); }
      } else if (lit.length) options.forEach(o => { if (blocks(o)) o.fits = false; });
    }
    options.forEach(o => { o.cost = Math.round(covered(o) / 100) * 10 + raised.reduce((n, r) => n + area(o, r), 0) / 10 + texty.reduce((n, r) => n + area(o, r), 0) / 15 + overHexes(o); });
    options.sort((x, y) => (x.cost + x.slide * 3) - (y.cost + y.slide * 3) || sides.indexOf(x.side) - sides.indexOf(y.side));
    // The note keeps its place while that place is about as good as the best: an invited card breathes
    // (it scales a little), and weighing each tick afresh would hop the note between two near-equal places.
    // Discard sits beside the wider hand in Willem’s layout. Keep its note above
    // the hand’s inspection area, so focusing a card leaves room to read it.
    const besideHand = anchor.id === 'discard-button' && !document.body.classList.contains('background-stars') &&
      matchMedia('(min-width: 600px) and (min-height: 600px) and (orientation: landscape)').matches;
    const upper = besideHand && options.some(o => o.fits && o.top + height <= vh / 2);
    const fits = o => o.fits && (!upper || o.top + height <= vh / 2);
    const best = options.find(fits), score = o => o.cost + o.slide * 3;
    const held = box.style.left && options.find(o => fits(o) && o.side === box.dataset.side && Math.abs(o.left - parseFloat(box.style.left)) <= 8 && Math.abs(o.top - parseFloat(box.style.top)) <= 8);
    const choice = (held && best && score(held) <= score(best) + 200 ? held : best) || { side: 'none', left: clampX(a.left), top: clampY(a.top - height - gap) };
    box.style.left = `${Math.round(choice.left)}px`;
    box.style.top = `${Math.round(choice.top)}px`;
    box.dataset.side = choice.side;
    const arrow = box.querySelector('.gr-coach-arrow');
    if (arrow) {
      const b = anchor.getBoundingClientRect();
      const along = choice.side === 'top' || choice.side === 'bottom'
        ? Math.max(14, Math.min(width - 14, aimX(anchor) - choice.left))
        : Math.max(14, Math.min(height - 14, b.top + b.height / 2 - choice.top));
      arrow.style.setProperty('--along', `${Math.round(along)}px`);
    }
  }

  // A walkthrough step brings what it lights into view once, as the step starts: a hand card past
  // the edge of a narrow screen's scrolling hand. Only the scrolling row that holds it moves (at
  // once, before the note is placed), never the table, so the note does not chase a scroll.
  let broughtKey = '';
  function bringIntoView(element) {
    for (let box = element.parentElement; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box);
      const across = /auto|scroll/.test(style.overflowX) && box.scrollWidth > box.clientWidth;
      const down = /auto|scroll/.test(style.overflowY) && box.scrollHeight > box.clientHeight;
      if (!across && !down) continue;
      const b = box.getBoundingClientRect(), r = element.getBoundingClientRect();
      const left = across && (r.left < b.left || r.right > b.right) ? box.scrollLeft + (r.left + r.right - b.left - b.right) / 2 : box.scrollLeft;
      const top = down && (r.top < b.top || r.bottom > b.bottom) ? box.scrollTop + (r.top + r.bottom - b.top - b.bottom) / 2 : box.scrollTop;
      if (left !== box.scrollLeft || top !== box.scrollTop) box.scrollTo({ left, top, behavior: 'instant' });
    }
  }

  // Point to the order controls on the active hand presentation (rules #player-mat).
  function orderHow(id) {
    return document.querySelector(`#hand-row .game-card[data-card-id="${CSS.escape(String(id))}"] .card-symbols.corner-button`) ? 'press the symbols in its order tab' : 'choose Use order';
  }
  function hide() { if (coach) { if (coach.matches(':popover-open')) coach.hidePopover(); coach.hidden = true; } clearTargets(); lastKey = ''; raisedOver = null; currentAnchor = null; placePointer(null); currentShow = null; hideStage(); }

  // A reshuffle happened when, between two looks, the deck grew and the discard pile emptied.
  let lastPiles = null, reshuffled = false;
  function watchPiles() {
    const p = port.state.players[port.me], now = { deck: p.deck.length, discard: p.discard.length };
    if (lastPiles && now.deck > lastPiles.deck && lastPiles.discard > 0 && now.discard < lastPiles.discard && !prefs.seen.reshuffle) reshuffled = true;
    lastPiles = now;
  }

  function setSunDemo(active) {
    const classes = document.body.classList;
    // Entering the lesson re-arms the cue. Rerenders during the lesson leave it alone.
    if (classes.contains('gr-sun-demo') === active) return;
    classes.toggle('gr-sun-demo', active);
    classes.toggle('gr-sun-demo-pulse', active);
  }

  function update() {
    frame = 0;
    if (!port) return;
    let tip = null;
    const tutorial = globalThis.galacticReachTutorial;
    try {
      if (tutorial?.active) tip = atHome(tutorial.tip(port, api));
      else if (prefs.enabled && port.state.winner === null) {
        watchPiles();
        const c = context();
        let explainer = EXPLAINERS.find(e => !prefs.seen[e.id] && e.when(c));
        // Shown for the turn it became relevant: once that turn has passed it is remembered as read,
        // so the next turn's hint takes its place even if Got it was never chosen.
        if (explainer && !c.state.pendingCombat) {
          const turn = port.turnSerial();
          if (!(explainer.id in shownAt)) shownAt[explainer.id] = turn;
          else if (shownAt[explainer.id] !== turn) { prefs.seen[explainer.id] = true; savePrefs(); explainer = EXPLAINERS.find(e => !prefs.seen[e.id] && e.when(c)); if (explainer) shownAt[explainer.id] = turn; }
        }
        if (explainer) tip = { free: true, id: explainer.id, eyebrow: 'New to you', title: explainer.title, text: explainer.text(c), rule: explainer.rule, inDialog: explainer.inDialog,
          anchor: explainer.anchor?.(c) || null, marks: explainer.marks?.(c) || [], show: explainer.show?.(c) || null, buttons: [...(explainer.buttons || []), { action: 'got-it', id: explainer.id, label: 'Got it', primary: !explainer.buttons }] };
        else {
          tip = hint(c);
          if (tip && dismissed === `${port.turnSerial()}|${tip.title}`) tip = null;
          if (tip) tip = { ...tip, free: true, eyebrow: tip.quiet ? 'Guide' : 'You can', buttons: tip.quiet ? [] : [{ action: 'dismiss', label: 'Got it' }] };
        }
      }
    } catch (error) { console.error('Guidance could not read the table.', error); tip = null; }
    setSunDemo(Boolean(tutorial?.active && tip?.demonstrateSun));
    tip = drawerTip(tip);
    keepCardInHand(tip);
    const stepKey = tip?.bringIntoView ? JSON.stringify([tip.id, tip.step]) : '';
    const lit = tip?.anchor;
    const cardCue = Boolean(tutorial?.active && !tip?.noPulse && lit?.matches('#hand-row > .game-card'));
    document.body.classList.toggle('gr-card-guidance', cardCue);
    if (stepKey && stepKey !== broughtKey && lit && shown(lit)) { broughtKey = stepKey; bringIntoView(lit); }
    if (tip) {
      tip = supplyTip(tip); pendingShow = null; place(tip);
      if (cardCue && targeted.includes(lit)) lit.classList.add('gr-coach-card-cue');
      setShow(pendingShow); settle(); revealOnMap(tip);
    } else hide();
    if (!tip) supplyTip(null);
    syncMenu();
  }

  // Lay the note against the table as it is now (a note inside a window keeps its place there).
  function replace() { if (coach && !coach.hidden && coach.dataset.side !== 'inline') position(coach, currentAnchor && shown(currentAnchor) ? currentAnchor : null); }
  let replaceFrame = 0;
  function replaceSoon() { if (!replaceFrame) replaceFrame = requestAnimationFrame(() => { replaceFrame = 0; replace(); }); }

  // The table refits the map just after a render (it may move without resizing) and cards glide
  // between piles: follow it for about half a second, and on while a card is still gliding, so the
  // note never rests on a hex while the map settles. The note is placed again only in a frame where
  // something it is laid against has moved, or when a glide has just ended. The anchor counts by its
  // place in the layout, not its endless animations (the lit target's bounce, a hand's breathing),
  // which would otherwise move the note with their beat.
  let settling = 0, settledAt = '', wasGliding = false;
  const rectKey = el => { const r = el?.isConnected && el.getBoundingClientRect(); return r ? [r.left, r.top, r.width, r.height].map(Math.round).join(',') : ''; };
  const layoutBox = el => el instanceof HTMLElement && el.isConnected ? [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight, rectKey(el.offsetParent)].join(',') : rectKey(el);
  const layoutKey = () => [innerWidth, innerHeight, supplyMoving(), coach.offsetWidth, coach.offsetHeight, layoutBox(currentAnchor), rectKey($('#galaxy-board')), rectKey($('.board-map-region')), rectKey($('#hand-row')), $$('.toast').length].join('|');
  // A card's glide (card-feel.js) or a panel's slide still under way; never the endless ones.
  const gliding = () => document.getAnimations?.().some(a => a.playState === 'running' && a.effect?.getComputedTiming?.().endTime !== Infinity) || false;
  function settle() {
    const already = settling > 0;
    settling = 30;
    if (coach && !coach.hidden) settledAt = layoutKey();
    if (already) return;
    let extra = 90;
    const step = () => {
      const moving = gliding();
      if (settling === 1 && extra > 0 && moving) { extra--; settling++; }
      if (coach && !coach.hidden && coach.dataset.side !== 'inline') {
        const key = layoutKey();
        if (key !== settledAt || (wasGliding && !moving)) { settledAt = key; replace(); }
      }
      wasGliding = moving;
      if (--settling > 0) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function schedule() { if (!frame) frame = requestAnimationFrame(update); }

  // The market drawer may hold the supply closed. A note about a supply card (a relic, a market
  // card, an Upgrade) opens it when the note first appears; if you close it again, the note points
  // at the Market handle instead. No note points at a hidden card.
  // On a phone held sideways (phone.css) the mat (with the piles and the Upgrades), the score
  // track and the comms log are drawers on the left edge. A Learn to play note opens the drawer that
  // holds what it points at or where its card should go, when the note first appears (app.js puts back the drawer
  // you had once it is over); a part it only mentions opens a drawer too, unless the note is about
  // the map, which a drawer would cover. A part left in a closed drawer is shown by that drawer's
  // handle instead, lit and labelled with where it is.
  const DRAWERS = [['.resource-panel', 'mat', 'Mat'], ['#prestige-track', 'table', 'Table'], ['.board-shared', 'comms', 'Comms'], ['#relics-panel', 'supply', 'Relics', 'relics'], ['#market-panel', 'supply', 'Market', 'market']];
  const sideways = () => matchMedia('(max-height: 599px) and (orientation: landscape)').matches;
  // The resource card lies along the top edge in Willem's UI (phone.css), in no drawer, unless the
  // phone is too narrow for it (.card-in-drawer) and it stays in the Mat drawer.
  const onTopEdge = el => el?.closest?.('#resource-grid.resource-card') && !document.documentElement.classList.contains('card-in-drawer');
  const drawerOf = el => onTopEdge(el) ? undefined : DRAWERS.find(([sel]) => el?.closest?.(sel));
  // The shared interface's rail has a handle for each supply panel (data-supply); Max's UI has one.
  const drawerHandle = drawer => drawer ? [drawer[3] && $(`.phone-drawers [data-supply="${drawer[3]}"]`), $(`.phone-drawers [data-drawer="${drawer[1]}"]`)].find(handle => handle && shown(handle)) || null : null;
  // The handle's own name, as it reads on the rail (Max's UI calls the market's Supply).
  const drawerName = drawer => drawerHandle(drawer)?.innerText?.trim() || drawer[2];
  let drawerKey = '';
  function drawerTip(tip) {
    const need = globalThis.galacticReachMarket?.drawer;
    const key = tip && sideways() ? JSON.stringify([tip.id, tip.title, tip.step]) : '';
    if (key !== drawerKey) {
      drawerKey = key;
      // Only Learn to play opens drawers; in your own games a note lights the handle instead. (A drawer
      // is asked for even when it is already open: the drawer the step before opened stays.)
      const teaching = key && globalThis.galacticReachTutorial?.active;
      const present = el => el?.isConnected, opens = el => drawerOf(el)?.[1] !== 'supply' && drawerOf(el)?.[1];
      const primary = teaching ? [tip.anchor, tip.show?.ghost?.to] : [];
      const onMap = teaching && [tip.anchor, tip.show?.ghost?.to, ...(tip.marks || [])].some(el => el?.closest?.('.board-map-region'));
      const mentioned = teaching && !onMap ? (tip.show?.callouts || []).map(c => c?.el) : [];
      need?.('guide', [...primary, ...mentioned].filter(present).map(opens).find(Boolean) || null);
    }
    if (!key) return tip;
    let next = tip;
    if (tip.anchor && !shown(tip.anchor) && drawerHandle(drawerOf(tip.anchor))) {
      const drawer = drawerOf(tip.anchor);
      next = { ...next, anchor: drawerHandle(drawer), text: `${tip.text} Open ${drawerName(drawer)} on the left edge to see it.` };
    }
    const callouts = tip.show?.callouts;
    if (callouts?.some(c => c?.el && !shown(c.el) && drawerHandle(drawerOf(c.el)))) {
      next = { ...next, show: { ...tip.show, callouts: callouts.map(c => c?.el && !shown(c.el) && drawerHandle(drawerOf(c.el)) ? { el: drawerHandle(drawerOf(c.el)), label: `${c.label} (${drawerName(drawerOf(c.el))})`, side: 'right' } : c) } };
    }
    return next;
  }
  // A Learn to play step that shows a card's path from your hand keeps that card in the fan on a
  // phone held sideways: a tap does not open it whole over the map (where it would lie over the
  // mat row, the hex or the path), and the corner that does the step is lit and pressable: the
  // conversion corner when the path ends on your mat, the effect (Use order) corner when it ends on
  // the map. app.js and phone.css read the marks.
  let stayingCard = null, litCorner = null;
  function keepCardInHand(tip) {
    const ghost = tip?.show?.ghost;
    const cue = ghost?.to ? ghost.from : tip?.orderCorner ? tip.anchor : null;
    const card = sideways() && globalThis.galacticReachTutorial?.active ? cue?.closest?.('#hand-row > .game-card') || null : null;
    const corner = card && card.querySelector(tip.orderCorner ? `:scope > ${tip.orderCorner}`
      : ghost.to.closest?.('#resource-grid') || drawerOf(ghost.to) ? ':scope > .card-footer.corner-button' : ':scope > .card-symbols.corner-button');
    if (stayingCard !== card) { stayingCard?.classList.remove('gr-card-stays'); card?.classList.add('gr-card-stays'); stayingCard = card; }
    if (litCorner !== corner) { litCorner?.classList.remove('gr-coach-corner'); corner?.classList.add('gr-coach-corner'); litCorner = corner; }
    // A render replaces the hand's cards: mark the new ones.
    if (card && !card.classList.contains('gr-card-stays')) card.classList.add('gr-card-stays');
    if (corner && !corner.classList.contains('gr-coach-corner')) corner.classList.add('gr-coach-corner');
  }
  // The map scrolls under the note's column: the hex a step names is brought into the open map once per step.
  let revealedKey = '';
  function revealOnMap(tip) {
    if (!sideways()) return;
    const hex = [tip.anchor, ...(tip.marks || [])].find(el => el?.closest?.('.board-map-region'));
    const key = hex ? JSON.stringify([tip.id, tip.step, hex.dataset?.coord]) : '';
    if (!hex || key === revealedKey) return;
    revealedKey = key;
    if (!globalThis.galacticReachTutorial?.active) {
      requestAnimationFrame(() => bringIntoView(hex));
      return;
    }
    // The dialogue's column refits the map before aiming at the newly revealed hex.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (revealedKey !== key) return;
      if (!hex.isConnected) { revealedKey = ''; return; }
      bringIntoView(hex);
      const map = hex.closest('.board-map-region');
      if (!map) return;
      const rect = hex.getBoundingClientRect();
      const x = (rect.left + rect.right) / 2, y = (rect.top + rect.bottom) / 2;
      if (hex.contains(document.elementFromPoint(x, y))) return;

      // The phone's drawer rail and dialogue can cover hexes that fit inside the scrolling map.
      const view = map.getBoundingClientRect();
      const rail = $('.phone-drawers')?.getBoundingClientRect();
      const note = coach?.getBoundingClientRect();
      const left = Math.max(0, view.left, rail?.right || 0);
      const right = Math.min(innerWidth, view.right, note?.left > left ? note.left : innerWidth);
      if (right > left) map.scrollBy({ left: x - (left + right) / 2, behavior: 'instant' });
    }));
  }
  const SUPPLY = '#relics-panel, #market-panel, #upgrade-group';
  let supplyKey = '';
  function supplyTip(tip) {
    const drawer = globalThis.galacticReachMarket;
    // On a phone the Upgrades lie on the mat, which drawerTip opens instead.
    const phone = matchMedia('(max-width: 599px), (max-height: 599px)').matches;
    const parts = tip ? [tip.anchor, ...(tip.show?.callouts || []).map(c => c?.el), ...(tip.show?.spotlight || [])].filter(el => el?.closest?.(SUPPLY) && !(phone && el.closest('.resource-panel'))) : [];
    const key = tip ? JSON.stringify([tip.id, tip.title, tip.step]) : '';
    if (key !== supplyKey) {
      supplyKey = key;
      drawer?.need('guide', null);
      if (parts.some(el => !shown(el))) drawer?.need('guide', parts.some(el => el.closest('#relics-panel')) ? 'relics' : 'market');
    }
    if (!tip?.anchor?.closest?.(SUPPLY) || shown(tip.anchor) || supplyMoving()) return tip;
    const handle = tip.anchor.closest('#relics-panel') ? $('#relics-handle') : $('#market-handle');
    return shown(handle) ? { ...tip, anchor: handle } : tip;
  }

  function setEnabled(enabled) {
    prefs.enabled = enabled; savePrefs();
    if (!enabled) hide();
    syncMenu();
    schedule();
  }

  // The menu entry and the switch on the table ([data-guide-switch]: beside the map tools, or at
  // the start of a phone's turn buttons) all show prefs.enabled; Learn to play hides them all.
  function syncMenu() {
    const toggle = $('#guide-toggle'), tutorial = Boolean(globalThis.galacticReachTutorial?.active);
    if (toggle) {
      toggle.setAttribute('aria-pressed', String(prefs.enabled));
      toggle.textContent = prefs.enabled ? 'Guidance: on' : 'Guidance: off';
      toggle.hidden = tutorial;
    }
    for (const button of $$('[data-guide-switch]')) {
      button.setAttribute('aria-pressed', String(prefs.enabled));
      button.hidden = tutorial;
    }
  }

  function init() {
    for (const button of $$('#guide-toggle, [data-guide-switch]')) button.addEventListener('click', () => setEnabled(!prefs.enabled));
    $('#guide-reset')?.addEventListener('click', () => { prefs.seen = {}; prefs.enabled = true; savePrefs(); schedule(); });
    // A click can open a dialog or popover without a render: look again afterwards.
    // Touch's compatibility mouse events can move a fanned card before click, retargeting
    // that click to the hand. Activate the exact lit corner on a stationary touch release.
    let cornerTouch = null, swallowCornerClick = false;
    document.addEventListener('pointerdown', event => {
      swallowCornerClick = false;
      const corner = event.target.closest?.('.gr-coach-corner');
      cornerTouch = event.pointerType === 'touch' && corner && corner === litCorner && !corner.disabled
        ? {corner, id:event.pointerId, x:event.clientX, y:event.clientY, moved:false} : null;
    }, true);
    document.addEventListener('pointermove', event => {
      if(cornerTouch?.id===event.pointerId && Math.hypot(event.clientX-cornerTouch.x,event.clientY-cornerTouch.y)>6)cornerTouch.moved=true;
    }, true);
    document.addEventListener('pointercancel', () => {cornerTouch=null;}, true);
    document.addEventListener('pointerup', event => {
      const touch=cornerTouch;cornerTouch=null;
      if(!touch||touch.id!==event.pointerId||touch.moved||Math.hypot(event.clientX-touch.x,event.clientY-touch.y)>6
        ||touch.corner!==litCorner||!touch.corner.isConnected||touch.corner.disabled)return;
      swallowCornerClick=true;
      touch.corner.click();
    }, true);
    document.addEventListener('click', event => {
      if (event.isTrusted) document.body.classList.remove('gr-sun-demo-pulse');
      if(swallowCornerClick&&event.detail!==0){swallowCornerClick=false;event.preventDefault();event.stopImmediatePropagation();return;}
      setTimeout(schedule, 0);
    }, true);
    document.addEventListener('keydown', () => setTimeout(schedule, 0), true);
    document.addEventListener('pointerup', () => setTimeout(schedule, 0), true);
    // A raised card moves, and settles when its transition ends: follow it.
    for (const type of ['pointerover', 'pointerout', 'focusin', 'transitionend']) document.addEventListener(type, event => {
      if (coach && !coach.hidden && event.target.closest?.('.game-card')) replaceSoon();
    }, true);
    for (const dialog of $$('dialog')) dialog.addEventListener('close', () => setTimeout(schedule, 0));
    addEventListener('resize', schedule);
    addEventListener('gr-market-settled', () => { schedule(); replace(); });
    // Nothing is looked at on a timer: the note is placed again only when something it depends on
    // changes. A window or popover the table opens without a render (a dialog's open, a popover's
    // toggle) asks for the note again; a toast coming or going, or a row or the map scrolling, moves it.
    document.addEventListener('toggle', event => { if (![coach, pointer, stage].includes(event.target)) schedule(); }, true);
    document.addEventListener('scroll', () => { if (coach && !coach.hidden) replaceSoon(); }, { capture: true, passive: true });
    if (globalThis.MutationObserver) {
      new MutationObserver(schedule).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
      new MutationObserver(records => { if (records.some(r => [...r.addedNodes, ...r.removedNodes].some(n => n.classList?.contains('toast')))) replaceSoon(); }).observe(document.body, { childList: true });
    }
    // Fonts arriving or the table refitting change the note's and the map key's sizes: place it again
    // before the next paint, so it never rests on a hex.
    if (globalThis.ResizeObserver) {
      const watch = new ResizeObserver(replaceSoon);
      for (const el of [$('#map-legend-corner'), $('#galaxy-board'), document.documentElement]) if (el) watch.observe(el);
      ensureCoach(); watch.observe(coach);
    }
    document.fonts?.ready?.then(() => { lastKey = ''; schedule(); });
    syncMenu();
  }

  // The same bubble for any table pop-up (the Sector Scan uses it): laid beside its anchor with its
  // arrow (.gr-coach-arrow) aimed at it, never over it, and clear of lit hexes and of `avoid`.
  const anchorBubble = (box, anchor, avoid = []) => positionBox(box, anchor, avoid, { besideOnly: true });
  const api = { rendered(next) { port = next; schedule(); }, refresh: schedule, prefs, setEnabled, place, hide, handCard, hex, firstShown, shown, turnButton, costText, anchorBubble, context: () => context() };
  globalThis.galacticReachGuide = api;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
