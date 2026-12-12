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
  const ships = Object.entries(save?.fleets || {}).flatMap(([coord, forces]) => Object.entries(forces[0] || {})
    .filter(([, count]) => count > 0).map(([type]) => ({ coord, type })));
  const settlerAtCenter = ships.some(ship => {
    const world = save.clusters[save.planets[ship.coord]?.cluster];
    return ship.type === 'settler' && world?.kind === 'world' && world.center === ship.coord;
  });
  return {
    ships, settlerAtCenter, round: save?.round,
    hand: save?.players[0].hand.map(card => card.key), discard: save?.players[0].discard.map(card => card.key),
    played: save?.players[0].inPlay.map(card => card.key),
    rivalBuildings: Object.values(save?.planets || {}).filter(planet => planet.owner > 0 && planet.upgrade).length, step: progress.step, total: tutorial.steps.length, id: step?.id || 'finished', info: Boolean(step?.info), reviewing: progress.view < progress.step,
    // Buttons the note offers besides navigation and More (which only expands the text).
    nextLabel: coach?.querySelector('[data-coach="next"]')?.textContent || null,
    noteShown: Boolean(coach && !coach.hidden), extra: coach && !coach.hidden ? [...coach.querySelectorAll('[data-coach]:not([hidden])')].map(b => b.dataset.coach).filter(a => !['back', 'exit', 'skip', 'more'].includes(a)) : [], cueOnly: Boolean(target?.classList.contains('gr-coach-card-cue') && coach?.hidden), title: coach?.querySelector('.gr-coach-title')?.textContent || '',
    text: coach?.querySelector('.gr-coach-text')?.textContent || '', dialog: dialog?.id || null,
    scan: Boolean(document.querySelector('#sector-popover')?.matches(':popover-open')),
    target: target ? { tag: target.tagName, id: target.id, card: target.closest('#hand-row') ? target.dataset.cardId : null, coord: target.dataset.coord || null,
      cls: target.className } : null,
    lit: [...document.querySelectorAll('.hex.cf-drop-target, .hex.target')].map(h => h.dataset.coord),
    picker: Boolean(document.querySelector('#sector-popover .move-picker')),
  };
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const q = value => JSON.stringify(value);

const CLOSE = { 'prestige-dialog': '#close-prestige', 'deck-dialog': '#close-deck', 'trash-dialog': '#close-trash', 'upgrade-dialog': '#close-upgrade', 'message-dialog': '#message-continue' };
async function act(s) {
  // Inspect a cued card with real pointer input before using the newly revealed note.
  if (s.cueOnly && s.target?.card) return page.click(`#hand-row .game-card[data-card-id=${q(s.target.card)}]`);
  // A reading step goes on with the note's own Next button.
  if (s.info && !s.dialog) return page.click('#gr-coach [data-coach="next"]');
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
  if (s.dialog === 'trash-dialog') {
    if (s.id === 'finish-buy') return page.click('#close-trash');
    // Pay with a resource you hold 3 of: choose it in the dialog's own selector first.
    const ready = await page.eval(() => {
      const select = document.querySelector('#trash-resource');
      const rows = [...document.querySelectorAll('#resource-grid [data-mat-trade]')].map(b => [b.dataset.matTrade, Number(/: (\d+) of/.exec(b.getAttribute('aria-label'))?.[1] || 0)]);
      const pay = rows.find(([, n]) => n >= 3)?.[0];
      if (select && pay && select.value !== pay) return { select: pay };
      const b = [...document.querySelectorAll('#trash-dialog [data-trash]:not([disabled])')].at(-1);
      document.querySelectorAll('[data-e2e]').forEach(e => e.removeAttribute('data-e2e')); if (b) b.dataset.e2e = 'go';
      return { go: Boolean(b) };
    });
    if (ready.select) return page.fill('#trash-resource', ready.select);
    if (ready.go) return page.click('[data-e2e="go"]');
    return null;
  }
  if (s.dialog === 'storage-allocation-dialog') return page.click('#storage-allocation-confirm');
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
  if (s.id === 'bank-trade') {
    // Tap the Energy Now row, then the Data resource (the mat's no-drag trade).
    const picked = await page.eval(() => document.querySelector('#resource-grid .mat-picked')?.dataset.resource || null);
    if (!picked) return page.click('#resource-grid [data-mat-trade="energy"]');
    return page.click(`#resource-grid [data-mat-trade="${picked === 'energy' ? 'data' : picked}"]`);
  }
  return page.click('.gr-coach-target');
}

await page.open(url);
await page.eval(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('galactic-reach-tutorial-')) localStorage.removeItem(key); });
await page.open(url);
await sleep(1500);
for (const id of ['briefing', 'track', 'rival-colonies', 'round-overview', 'action-turns', 'build-overview', 'first-question', 'mat']) {
  const dialogue = await page.eval(() => {
    const tip = document.querySelector('#gr-coach');
    return { id: galacticReachTutorial.steps[galacticReachTutorial.progress().step]?.id,
      portrait: Boolean(tip?.querySelector('img')), button: tip?.querySelector('[data-coach="next"]')?.textContent };
  });
  if (dialogue.id !== id || dialogue.portrait || dialogue.button !== 'Next') throw new Error(`Opening dialogue regression: ${q(dialogue)}`);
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
let last = -1, lastPosition = '', stuck = 0;
let finished = false, sawFirstColony = false, sawColonizeDraw = false, sawProbeDraw = false;
for (let i = 0; i < 400; i++) {
  const s = await read();
  if (s.id === 'finished') { log(`PASS tutorial finished: ${s.total} steps`); finished = true; break; }
  if (s.id === 'settler' && s.ships.length)
    throw new Error(`The first Settler build opened with ships already on the board: ${q(s.ships)}`);
  if (['settler-briefing', 'settler-center', 'settler-convert', 'colonize'].includes(s.id) &&
      (s.ships.length !== 1 || s.ships[0].type !== 'settler')) throw new Error(`The opening voyage should have just the commissioned Settler: ${q(s.ships)}`);
  if (s.id === 'colonize-draw' && s.discard.includes('colonize') && s.hand.includes('colonize'))
    throw new Error('Colonize appeared in two piles.');
  if (s.id === 'settler-briefing') {
    if (!s.hand.includes('colonize') || s.hand.includes('livingArchives') || s.round !== 3)
      throw new Error(`Colonize did not come from the next round's normal draw: ${q(s)}`);
    if (!s.rivalBuildings) throw new Error('The rivals did not build before the Settler voyage.');
    sawColonizeDraw = true;
  }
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
  // This chrome-devtools-axi build reports "fn is not a function" after a click that landed.
  try { await act(s); } catch (error) { if (!/fn is not a function/.test(error.message)) log(`  (retry ${s.id}: ${error.message})`); }
  await sleep(700);
}
if (!sawColonizeDraw || !sawProbeDraw) throw new Error('The walkthrough missed one of the unit-card draws.');
if (!sawFirstColony) throw new Error('The walkthrough did not complete the Settler route and reach the Colonize lesson.');
if (!finished) throw new Error('Tutorial did not finish within the interaction limit');
