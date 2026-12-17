// Max's tutorial, end to end with real input. Run against a served build:
//
//   chrome-devtools-axi open 'http://127.0.0.1:3117/galactic-reach/?tutorial=1'
//   TUTORIAL_URL=... chrome-devtools-axi run < scripts/tutorial-walkthrough.axi.js
//
// It starts a fresh tutorial and, step by step, does what the coach mark asks: Next on a
// reading step, otherwise it clicks the pulsing element (a hand card's own Use order or Convert button, a lit hex, a Sector Scan
// choice, a dialog's control) with real pointer clicks, never by calling the game. It fails
// when a step does not advance, or when a step that waits for an action offers a button (Next,
// Find …) instead of leaving the lit control as the way on, and prints each step it completed.
const url = globalThis.process?.env?.TUTORIAL_URL || 'http://127.0.0.1:3117/galactic-reach/?tutorial=1';
const log = (...parts) => console.log(parts.join(' '));
const read = () => page.eval(() => {
  const coach = document.querySelector('#gr-coach');
  const target = document.querySelector('.gr-coach-target');
  const tutorial = globalThis.galacticReachTutorial;
  const progress = tutorial.progress();
  const step = tutorial.steps[progress.step];
  const dialog = [...document.querySelectorAll('dialog[open]')].find(d => d.matches(':modal'));
  const save = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key => /^galactic-reach-tutorial-save-v/.test(key))));
  const player = save?.players[0];
  const portal = save?.tutorialPortal;
  const isBasicMove = card => card.key === 'move' && card.starter && !card.upgraded && card.level !== 3;
  const fleetCount = (save?.fleets ? Object.values(save.fleets) : []).reduce((count, forces) => count + (forces[0]?.fleet || 0), 0);
  const enemyFleets = (save?.fleets ? Object.values(save.fleets) : []).reduce((count, forces) => count + (forces[1]?.fleet || 0), 0);
  const ships = Object.entries(save?.fleets || {}).flatMap(([coord, forces]) => Object.entries(forces[0] || {})
    .filter(([, count]) => count > 0).map(([type]) => ({ coord, type })));
  const settlerAtCenter = ships.some(ship => {
    const world = save.clusters[save.planets[ship.coord]?.cluster];
    return ship.type === 'settler' && world?.kind === 'world' && world.center === ship.coord;
  });
  return {
    ships, settlerAtCenter, fleetCount, enemyFleets, prestigeWinner: save?.lastCombat?.prestigeWinner, round: save?.round,
    portal, pairedExit: save?.portalLinks?.[portal?.entry],
    portalFleets: Object.fromEntries(Object.values(portal || {}).map(coord => [coord, save.fleets[coord]?.[0]?.fleet || 0])),
    portalCrossings: save?.log.filter(line => line.includes(`${player.name} moved `) && line.includes('via the corner portal (2 movement to cross)')).length,
    basicMoves: player?.hand.filter(isBasicMove).map(card => card.id),
    playedMoves: player?.inPlay.filter(isBasicMove).map(card => card.id),
    selectedMove: document.querySelector('#hand-row .order-selected[data-order="move"]')?.dataset.cardId,
    hand: save?.players[0].hand.map(card => card.key), discard: save?.players[0].discard.map(card => card.key),
    energy: save?.players[0].resources.energy, data: save?.players[0].resources.data, phase: save?.phase, runtime: save?.tutorialRuntime,
    limits: save?.players[0].resourceLimits,
    marketOpen: document.querySelector('#market-handle')?.getAttribute('aria-expanded') === 'true',
    codexTier: document.querySelector(`[data-buy-market="${save?.market.findIndex(card => card.key === 'ascendancyCodex')}"]`)?.dataset.marketTier,
    reportTitle: document.querySelector('#message-title')?.textContent,
    reportBody: document.querySelector('#message-body')?.textContent,
    played: save?.players[0].inPlay.map(card => card.key),
    allCards: ['deck', 'discard', 'hand', 'inPlay'].flatMap(pile => save?.players[0][pile].map(card => card.key) || []),
    combatCoachOnLeft: dialog?.id === 'combat-dialog' && coach?.getBoundingClientRect().right < dialog.getBoundingClientRect().left,
    combatMarks: dialog?.querySelectorAll('.gr-coach-goal').length || 0,
    rivalBuildings: Object.values(save?.planets || {}).filter(planet => planet.owner > 0 && planet.upgrade).length, step: progress.step, total: tutorial.steps.length, id: step?.id || 'finished', info: Boolean(step?.info), reviewing: progress.view < progress.step,
    // Buttons the note offers besides navigation and More (which only expands the text).
    nextLabel: coach?.querySelector('[data-coach="next"]')?.textContent || null,
    noteShown: Boolean(coach && !coach.hidden), extra: coach && !coach.hidden ? [...coach.querySelectorAll('[data-coach]:not([hidden])')].map(b => b.dataset.coach).filter(a => !['back', 'exit', 'skip', 'more'].includes(a)) : [], cueOnly: Boolean(target?.classList.contains('gr-coach-card-cue') && coach?.hidden), title: coach?.querySelector('.gr-coach-title')?.textContent || '',
    text: coach?.querySelector('.gr-coach-text')?.textContent || '', dialog: dialog?.id || null,
    scan: Boolean(document.querySelector('#sector-popover')?.matches(':popover-open')),
    target: target ? { tag: target.tagName, id: target.id, card: target.closest('#hand-row') ? target.dataset.cardId : null, coord: target.dataset.coord || null,
      cls: target.className, crossesPortal: target.tagName === 'BUTTON' && /^Cross portal/.test(target.textContent.trim()) } : null,
    lit: [...document.querySelectorAll('.hex.cf-drop-target, .hex.target')].map(h => h.dataset.coord),
    picker: Boolean(document.querySelector('#sector-popover .move-picker')),
  };
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const q = value => JSON.stringify(value);

const CLOSE = { 'prestige-dialog': '#close-prestige', 'deck-dialog': '#close-deck', 'trash-dialog': '#close-trash', 'upgrade-dialog': '#close-upgrade', 'message-dialog': '#message-continue' };
async function checkRelicChoice() {
  const card = '#relic-row .game-card[data-card-id]';
  const measure = () => page.eval(() => {
    const button = [...document.querySelectorAll('[data-excavate-relic]:not([disabled])')].find(el => /War-Song/.test(el.textContent));
    if (!button) return null;
    const reward = button.parentElement.querySelector('.game-card');
    const rect = button.getBoundingClientRect();
    return { id: reward.dataset.cardId, size: (reward.querySelector('.cf-sheet') || reward).getBoundingClientRect().width,
      clickable: button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) };
  });
  const before = await measure();
  if (!before) throw new Error('The seeded excavation must offer War Song.');
  if (page.hover) await page.hover(`${card}[data-card-id="${before.id}"]`);
  else await page.eval(() => {
    const button = [...document.querySelectorAll('[data-excavate-relic]')].find(el => /War-Song/.test(el.textContent));
    const reward = button.parentElement.querySelector('.game-card');
    reward.tabIndex = -1;
    reward.focus({ preventScroll: true });
  });
  await sleep(150);
  const after = await measure();
  if (Math.abs(after.size - before.size) > 1 || !after.clickable)
    throw new Error(`War Song expanded or covered its Choose button: ${q({ before, after })}`);
  log('PASS War Song stays in its slot and Choose stays clickable');
}
async function act(s) {
  // Inspect a cued card with real pointer input before using the newly revealed note.
  if (s.cueOnly && s.target?.card) return page.click(`#hand-row .game-card[data-card-id=${q(s.target.card)}]`);
  // A reading step goes on with the note's own Next button.
  if (s.info && (!s.dialog || s.dialog === 'combat-dialog')) return page.click('#gr-coach [data-coach="next"]');
  // A window the coach asks you to close first (it says "Close this window").
  if (s.dialog && /^Close this window/.test(s.text)) return CLOSE[s.dialog] ? page.click(CLOSE[s.dialog]) : page.press('Escape');
  // Dialog steps: use the dialog's own controls.
  if (s.dialog === 'prestige-dialog') return page.click('#close-prestige');
  if (s.dialog === 'deck-dialog') return page.click('#close-deck');
  if (s.dialog === 'combat-dialog') {
    const tactic = await page.eval(() => document.querySelector('#combat-dialog [data-combat-tactic="concentratedFire"]:not([disabled])[aria-pressed="false"]') && !document.querySelector('#combat-dialog [data-combat-action]:not([disabled])'));
    if (tactic) return page.click('#combat-dialog [data-combat-tactic="concentratedFire"]');
    const choice = await page.eval(() => { const b = [...document.querySelectorAll('#combat-dialog [data-combat-action]:not([disabled])')].find(x => /Concentrated Fire|Stay and fight/i.test(x.textContent)) || document.querySelector('#combat-dialog [data-combat-action]'); document.querySelectorAll('[data-e2e]').forEach(e => e.removeAttribute('data-e2e')); if (b) b.dataset.e2e = 'go'; return b?.textContent.trim() || null; });
    if (choice) return page.click('#combat-dialog [data-e2e="go"]');
    return;
  }
  if (s.dialog === 'message-dialog') return page.click('#message-continue');
  if (s.dialog === 'upgrade-dialog') {
    await page.eval(() => { const b = [...document.querySelectorAll('[data-upgrade-card]:not([disabled])')][0]; document.querySelectorAll('[data-e2e]').forEach(e => e.removeAttribute('data-e2e')); if (b) b.dataset.e2e = 'go'; });
    return page.click('[data-e2e="go"]');
  }
  if (s.dialog === 'storage-allocation-dialog') {
    await page.eval(() => {
      const assign = (resource, value) => {
        const input = document.querySelector(`#storage-points-${resource}`);
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      assign('matter', 4);
      if (!document.querySelector('#storage-allocation-confirm').disabled)
        throw new Error('The tutorial allowed putting the Capacity Module in Matter.');
      assign('matter', 0);
      assign('data', 4);
    });
    return page.click('#storage-allocation-confirm');
  }
  if (s.dialog) return page.press('Escape');
  if (s.id === 'scan-close') return page.click('#close-sector-scan');
  if (!s.target) return null;
  if (s.target.card) {
    const convert = /^convert-|^first-construct$|^settler-convert$/.test(s.id);
    const selector = convert ? `[data-resource-card="${s.target.card}"]`
      : s.id === 'excavate' ? `[data-order-card="${s.target.card}"][data-order-mode="excavate"]`
      : `[data-order-card="${s.target.card}"]`;
    return page.click(selector);
  }
  if (s.target.coord) return page.click(`.hex[data-coord="${s.target.coord}"]`);
  return page.click('.gr-coach-target');
}

await page.open(url);
await page.eval(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('galactic-reach-tutorial-')) localStorage.removeItem(key); });
await page.open(url);
await sleep(1500);
for (const id of ['briefing', 'rival-colonies', 'action-turns', 'opening-cards', 'opening-build', 'opening-market', 'turn-sun', 'overview-complete', 'mat']) {
  const dialogue = await page.eval(() => {
    const tip = document.querySelector('#gr-coach');
    return { id: galacticReachTutorial.steps[galacticReachTutorial.progress().step]?.id,
      portrait: Boolean(tip?.querySelector('img')), button: tip?.querySelector('[data-coach="next"]')?.textContent,
      text: tip?.querySelector('.gr-coach-text')?.textContent || '' };
  });
  if (dialogue.id !== id || dialogue.portrait || dialogue.button !== 'Next') throw new Error(`Opening dialogue regression: ${q(dialogue)}`);
  if (id === 'briefing' && ![/Catan/i, /Dune: Imperium/i, /\b30\b/, /Prestige \(victory points\)/i].every(fragment => fragment.test(dialogue.text)))
    throw new Error(`The welcome must explain the game’s references and Prestige goal: ${q(dialogue)}`);
  if (id === 'turn-sun' && !/sun.*your turn/i.test(dialogue.text))
    throw new Error(`The sun lesson must explain whose turn it is: ${q(dialogue)}`);
  try { await page.click('#gr-coach [data-coach="next"]'); } catch (error) { if (!/fn is not a function/.test(error.message)) throw error; }
  await sleep(650);
}
log('PASS opening dialogue: direct dialogue advances');
const opening = await page.eval(() => ({
  step: galacticReachTutorial.steps[galacticReachTutorial.progress().step]?.id,
  cue: document.querySelector('#hand-row .gr-coach-card-cue')?.dataset.order,
  count: document.querySelectorAll('#hand-row .gr-coach-target').length,
  hidden: document.querySelector('#gr-coach')?.hidden,
  otherAnimations: [...document.querySelectorAll('#hand-row .game-card:not(.gr-coach-target)')].map(c => getComputedStyle(c).animationName),
}));
if (opening.step !== 'first-construct' || opening.cue !== 'move' || opening.count !== 1 || opening.hidden || opening.otherAnimations.some(a => a !== 'none')) throw new Error(`Opening cue regression: ${q(opening)}`);
log('PASS opening: only the Move to convert is cued; instructions are visible');
const beforeConversion = await read();
await page.eval(() => {
  // Exercise real handlers even when a control is obscured by the coach mark.
  document.querySelector('#pass-button')?.click();
  document.querySelector('#convert-all-button')?.click();
  const construct = document.querySelector('#hand-row [data-order="construct"]');
  construct?.querySelector('[data-resource-card]')?.click();
  construct?.querySelector('[data-order-card]')?.click();
});
const afterWrongActions = await read();
if (q(afterWrongActions.hand) !== q(beforeConversion.hand) || afterWrongActions.energy !== beforeConversion.energy ||
    afterWrongActions.id !== 'first-construct' || await page.eval(() => Boolean(document.querySelector('#hand-row .order-selected'))))
  throw new Error('The first conversion permitted an unprompted action.');
log('PASS tutorial rejects unrelated orders, conversions, and passing');
let rewoundConversion = false, rewoundColony = false, sawCodex = false, checkedRelic = false, sawCodexBuy = false;
let last = -1, lastPosition = '', stuck = 0;
let finished = false, sawFirstColony = false, sawColonizeDraw = false, sawProbeDraw = false;
let openedYard = false, sawVoyageDraw = false, defeatedFleet = false;
let portalMove = null;
const spentPortalMoves = [];
const distance = (from, to) => {
  const [q, r] = from.split(',').map(Number), [x, y] = to.split(',').map(Number);
  return Math.max(Math.abs(q - x), Math.abs(r - y), Math.abs(q + r - x - y));
};
for (let i = 0; i < 400; i++) {
  const s = await read();
  if (portalMove && s.id !== portalMove.step) {
    const { from, to, card, crossings, crossing, turn } = portalMove;
    if (s.portalFleets[from] !== 0 || s.portalFleets[to] !== 1 || !s.playedMoves.includes(card) ||
        s.portalCrossings !== crossings + Number(crossing))
      throw new Error(`The Fleet did not spend its Move on ${portalMove.step}: ${q({ portalMove, state: s })}`);
    spentPortalMoves.push({ card, turn });
    log(`PASS Fleet ${crossing ? 'crossed its paired portal for 2 movement' : 'flew one hex onto the entrance'} using Move ${card}`);
    portalMove = null;
  }
  if (s.id === 'finished') { log(`PASS tutorial finished: ${s.total} steps`); finished = true; break; }
  if (s.id === 'convert-second-move' && !rewoundConversion) {
    await page.click('#gr-coach [data-coach="back"]');
    await sleep(650);
    await page.open(url);
    await sleep(650);
    const restored = await read();
    if (restored.id !== 'first-construct' || restored.energy !== beforeConversion.energy ||
        q(restored.hand) !== q(beforeConversion.hand) || q(restored.runtime) !== q(beforeConversion.runtime))
      throw new Error(`Back did not restore the starting conversion, including after a reload: ${q(restored)}`);
    rewoundConversion = true;
    log('PASS Back restores the hand, Energy and practice RNG, including after reload');
    continue;
  }
  if (s.id === 'settler-site' && !s.scan && s.target?.coord) openedYard = true;
  if (s.id === 'enemy-fleet' && (s.fleetCount !== 2 || s.enemyFleets !== 1))
    throw new Error(`Expected a two-on-one Fleet exercise: ${q(s)}`);
  if (s.id === 'codex-price') {
    if (s.codexTier !== 'expensive' || !s.marketOpen || !s.text.includes('8 Data'))
      throw new Error(`The Market did not show the Codex in Breakthroughs and its price: ${q(s)}`);
    sawCodex = true;
  }
  if (s.id === 'probe-drawn' && !s.text.includes('Play this card as Probe to locate the nearest hidden relic'))
    throw new Error(`Unexpected Probe wording: ${s.text}`);
  if (s.id === 'choose-relic' && s.target && !checkedRelic) {
    await checkRelicChoice();
    checkedRelic = true;
  }
  if (s.id === 'codex-buy' && s.phase === 'buy') {
    if (s.codexTier !== 'expensive' || s.data < 8 || s.allCards.includes('ascendancyCodex'))
      throw new Error(`Ascendancy Codex was not ready for a normal purchase: ${q(s)}`);
    sawCodexBuy = true;
  }
  if (s.id === 'codex-finish-buy' && (!s.discard.includes('ascendancyCodex') || s.data !== 0))
    throw new Error(`Ascendancy Codex did not cost 8 Data and go to discard: ${q(s)}`);
  if (s.id === 'combat-fleet' && !s.allCards.includes('ascendancyCodex'))
    throw new Error('Reached the combat lesson without buying the Codex.');
  if (s.id === 'combat-fleet' && (s.limits.data !== 8 || ['matter', 'energy', 'biomass'].some(key => s.limits[key] !== 4)))
    throw new Error(`Capacity Module did not put all four points into Data: ${q(s.limits)}`);
  if (s.id === 'report' && s.prestigeWinner === 0) {
    if (!/You won the battle.*1 Prestige/.test(s.reportTitle) || !/^You won the battle/.test(s.reportBody))
      throw new Error(`The combat result must lead with the win and award: ${q(s)}`);
    defeatedFleet = true;
  }
  if (s.id === 'final-track' && !/9 Prestige: 6 from your Colonies, 2 from your relic, and 1 from your victory/.test(s.text))
    throw new Error(`Unexpected final Prestige breakdown: ${q(s)}`);
  if (s.id === 'settler' && s.ships.length)
    throw new Error(`The first Settler build opened with ships already on the board: ${q(s.ships)}`);
  if (['settler-briefing', 'settler-center', 'settler-jump', 'colonize'].includes(s.id) &&
      (s.ships.length !== 1 || s.ships[0].type !== 'settler')) throw new Error(`The opening voyage should have just the commissioned Settler: ${q(s.ships)}`);
  if (s.id === 'colonize-draw' && s.discard.includes('colonize') && s.hand.includes('colonize'))
    throw new Error('Colonize appeared in two piles.');
  if (s.id === 'settler-briefing') {
    if (s.hand.filter(key => key === 'move').length !== 3 || !s.played.includes('livingArchives') || s.round !== 2)
      throw new Error(`The opening Archives draw did not leave three Move cards: ${q(s)}`);
    if (!s.rivalBuildings) throw new Error('The rivals did not build before the Settler voyage.');
  }
  if (s.id === 'settler-jump') {
    if (s.played.filter(key => key === 'move').length !== 3 || s.settlerAtCenter)
      throw new Error(`The tutorial should fast-forward after three flights: ${q(s)}`);
    sawVoyageDraw = true;
  }
  if (s.id === 'colonize-draw' && s.settlerAtCenter && !s.hand.includes('colonize') && s.discard.includes('colonize'))
    sawColonizeDraw = true;
  if (s.id === 'colony-founded' && s.allCards.includes('colonize')) throw new Error('Founding did not trash Colonize.');
  if (s.id === 'colony-founded' && !rewoundColony) {
    await page.click('#gr-coach [data-coach="back"]');
    await sleep(650);
    const restored = await read();
    if (restored.id !== 'colonize' || !restored.settlerAtCenter || !restored.hand.includes('colonize'))
      throw new Error(`Back did not restore the Settler and trashed Colonize card: ${q(restored)}`);
    rewoundColony = true;
    log('PASS Back restores the Settler and trashed Colonize card');
    continue;
  }
  if (s.id === 'pass-buy' && s.allCards.includes('probe')) throw new Error('Excavating did not trash Probe / Excavate.');
  if (['combat-forces', 'combat-deck'].includes(s.id) && s.dialog === 'combat-dialog' && (!s.combatCoachOnLeft || !s.combatMarks))
    throw new Error(`Combat explanation must be beside the dialog with highlighted controls: ${q(s)}`);
  if (s.id === 'probe-drawn') {
    if (!s.hand.includes('probe') || !s.played.includes('livingArchives'))
      throw new Error(`Probe / Excavate did not come from playing Living Archives: ${q(s)}`);
    sawProbeDraw = true;
  }
  if (s.id === 'colonize') {
    if (!s.settlerAtCenter) throw new Error('The Colonize lesson started before the Settler reached the center.');
    sawFirstColony = true;
  }
  if (s.step !== last) { log(`step ${s.step + 1}/${s.total} ${s.id}: ${s.title}`); last = s.step; stuck = 0; }
  const position = q([s.round, s.ships, s.rivalBuildings]);
  if (position !== lastPosition) { lastPosition = position; stuck = 0; }
  else if (++stuck > 12) throw new Error(`Stuck at ${s.id}: ${q(s)}`);
  // A step that waits for an action offers no Next, Find or other button that does or finds it:
  // the lit control on the table is the way on, and using it advances the step.
  if (!s.info && !s.reviewing && s.extra.length) throw new Error(`Action step ${s.id} offers ${q(s.extra)}: ${q(s)}`);
  if (s.info && !s.dialog && s.noteShown && (!s.extra.includes('next') || s.nextLabel !== 'Next')) throw new Error(`Reading step ${s.id} needs a plain Next (no Find …): ${q(s)}`);
  if (s.id === 'first-archives' && s.noteShown && !s.dialog) {
    const overlap = await page.eval(() => {
      const sheet = document.querySelector('.market-sheet');
      if (!matchMedia('(min-width: 900px) and (min-height: 600px)').matches ||
          document.documentElement.classList.contains('market-moving') || !sheet?.getClientRects().length) return false;
      const market = sheet.getBoundingClientRect(), note = document.querySelector('#gr-coach').getBoundingClientRect();
      return note.left < market.right && note.right > market.left && note.bottom > market.top;
    });
    if (overlap) throw new Error('The desktop dialogue overlaps the open Buy market.');
  }
  if (s.portal && ['portal-approach', 'portal-cross'].includes(s.id)) {
    const { start, entry, exit } = s.portal;
    const crossing = s.id === 'portal-cross';
    const from = crossing ? entry : start, to = crossing ? exit : entry;
    const aiming = s.target?.coord === to && s.lit.includes(to);
    if (aiming || (crossing && s.target?.crossesPortal)) {
      const card = s.selectedMove, turn = s.runtime.turnSerial;
      if (distance(start, entry) !== 1 || s.pairedExit !== exit || s.portalFleets[from] !== 1 || s.portalFleets[to] !== 0 ||
          !s.basicMoves.includes(card) || spentPortalMoves.some(move => move.card === card || move.turn >= turn) ||
          (!crossing && s.lit.includes(exit)))
        throw new Error(`The highlighted portal route is not ready for a distinct normal Move: ${q(s)}`);
      portalMove = { step: s.id, from, to, card, turn, crossing, crossings: s.portalCrossings };
    }
  }
  // This chrome-devtools-axi build reports "fn is not a function" after a click that landed.
  try { await act(s); } catch (error) { if (!/fn is not a function/.test(error.message)) log(`  (retry ${s.id}: ${error.message})`); }
  await sleep(700);
}
if (!openedYard || !sawVoyageDraw || !defeatedFleet || !sawCodex || !sawCodexBuy || !checkedRelic) throw new Error('The walkthrough missed a required Shipyard, Archives, or Fleet interaction.');
if (!sawColonizeDraw || !sawProbeDraw) throw new Error('The walkthrough missed one of the unit-card draws.');
if (!sawFirstColony) throw new Error('The walkthrough did not complete the Settler route and reach the Colonize lesson.');
if (spentPortalMoves.length !== 2) throw new Error('The walkthrough missed a normal Move onto or across the portal.');
if (!finished) throw new Error('Tutorial did not finish within the interaction limit');
