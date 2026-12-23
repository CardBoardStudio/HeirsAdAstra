/* Report an issue (rulebook #report-issue). The game menu's entry takes a screenshot of the
   table as the player sees it, then lets them add a short note and send it, with the game
   state, rules version, round, window size and time, to this server (POST /api/reports).
   Nothing goes to any other site: the screenshot is drawn in the browser by the vendored
   modern-screenshot (vendor/README.md). Administrators read reports on the home page's
   Reports page (docs/issue-reports.md). */
(function (host) {
  'use strict';
  // The server's limits (crates/server/src/issue_reports.rs); it refuses anything over them.
  const LIMITS = { image: 2 * 1024 * 1024, state: 4 * 1024 * 1024, note: 2000 };
  // The query parameters that name what the page is playing; any others (a Nido return, a
  // delegation) stay out of the report.
  const PAGE_PARAMS = ['shared', 'tabletop', 'table', 'tutorial', 'as', 'replay'];

  function pagePath(href) {
    try {
      const url = new URL(href);
      const kept = new URLSearchParams();
      for (const key of PAGE_PARAMS) if (url.searchParams.has(key)) kept.set(key, url.searchParams.get(key));
      const query = kept.toString();
      return (url.pathname + (query ? `?${query}` : '')).slice(0, 300);
    } catch (_) { return ''; }
  }
  // `galactic-reach/<save>.<revision>` from a save's state, a shared view or the page badge.
  function rulesVersion({ view, state, channel, badge }) {
    if (typeof view?.rules_version === 'string') return view.rules_version;
    if (typeof channel?.rules === 'string') return channel.rules;
    if (Number.isInteger(state?.version) && Number.isInteger(state?.rulesRevision)) return `galactic-reach/${state.version}.${state.rulesRevision}`;
    const number = /(\d+\.\d+)/.exec(badge || '')?.[1];
    return number ? `galactic-reach/${number}` : 'galactic-reach/unknown';
  }
  function roundOf(state, text) {
    if (Number.isInteger(state?.round) && state.round >= 0) return state.round;
    const n = Number.parseInt(String(text || '').trim(), 10);
    return Number.isInteger(n) && n >= 0 ? n : null;
  }
  // The decoded size of a base64 data URL.
  function dataUrlBytes(dataUrl) {
    const base64 = String(dataUrl).split(',')[1] || '';
    return Math.floor(base64.length * 3 / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
  }
  // The game state, made to fit the server's limit: a long game's history goes first, then
  // everything but the position itself. Says what it left out.
  function fitState(report, limit = LIMITS.state) {
    const size = value => new TextEncoder().encode(JSON.stringify(value)).length;
    if (size(report) <= limit) return report;
    const trimmed = JSON.parse(JSON.stringify(report));
    if (trimmed.save?.gameHistory) { trimmed.save.gameHistory = null; trimmed.omitted = 'gameHistory'; }
    if (size(trimmed) <= limit) return trimmed;
    const position = trimmed.save?.state ?? trimmed.view?.state ?? null;
    const bare = { kind: report.kind, table: report.table, omitted: 'everything but the position', position };
    return size(bare) <= limit ? bare : { kind: report.kind, table: report.table, omitted: `the state was over ${limit} bytes` };
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { LIMITS, pagePath, rulesVersion, roundOf, dataUrlBytes, fitState }; return; }

  const doc = host.document;
  if (!doc || doc.getElementById('report-issue-root')) return;
  const LIBRARY = '/galactic-reach/vendor/modern-screenshot.js';
  const el = (tag, attrs = {}, text) => {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text, fn, attrs = {}) => { const b = el('button', { type: 'button', ...attrs }, text); b.addEventListener('click', fn); return b; };

  const root = el('div', { id: 'report-issue-root' });
  const working = el('p', { class: 'report-issue-working', role: 'status', 'aria-live': 'polite' }); working.hidden = true;
  const dialog = el('dialog', { class: 'report-issue-dialog', 'aria-labelledby': 'report-issue-title' });
  const heading = el('div', { class: 'report-issue-heading' });
  const title = el('div');
  title.append(el('div', { class: 'eyebrow default-only' }, 'PLAYTEST'), el('h2', { id: 'report-issue-title' }, 'Report an issue'));
  heading.append(title, button('Cancel', () => dialog.close(), { class: 'button button-ghost' }));
  const body = el('div', { class: 'report-issue-body' });
  const figure = el('figure', { class: 'report-issue-shot' });
  const preview = el('img', { alt: 'Screenshot of the table as you see it now' });
  const caption = el('figcaption');
  figure.append(preview, caption);
  const form = el('div', { class: 'report-issue-form' });
  const label = el('label', { for: 'report-issue-note' }, 'What happened? What did you expect?');
  const note = el('textarea', { id: 'report-issue-note', rows: '4', maxlength: String(LIMITS.note), placeholder: 'A short note helps.' });
  const details = el('p', { class: 'report-issue-details' });
  const privacy = el('p', { class: 'report-issue-details' }, 'Sent to this server only, with your name and this game’s state. Administrators read reports.');
  const status = el('p', { class: 'report-issue-status', role: 'status', 'aria-live': 'polite' });
  const actions = el('div', { class: 'report-issue-actions' });
  const send = button('Send report', submit, { class: 'button button-primary' });
  actions.append(send);
  form.append(label, note, details, privacy, status, actions);
  body.append(figure, form);
  dialog.append(heading, body);
  root.append(working, dialog);
  doc.body.append(root);

  const launcher = button('Report an issue', open, { id: 'report-issue-button', class: 'button button-ghost', 'aria-haspopup': 'dialog' });
  (doc.querySelector('.header-actions') || root).append(launcher);

  let library = null, report = null, busy = false;
  function loadLibrary() {
    if (host.modernScreenshot) return Promise.resolve(host.modernScreenshot);
    library ||= new Promise((resolve, reject) => {
      const script = el('script', { src: LIBRARY });
      script.onload = () => host.modernScreenshot ? resolve(host.modernScreenshot) : reject(new Error('The screenshot tool did not start.'));
      script.onerror = () => { library = null; reject(new Error('The screenshot tool did not download.')); };
      doc.head.append(script);
    });
    return library;
  }
  const frames = n => new Promise(resolve => { const step = () => (n-- > 0 ? host.requestAnimationFrame(step) : resolve()); step(); });
  // The window as the player sees it: the page at its scroll position, the size of the window.
  async function capture() {
    const shot = await loadLibrary();
    const width = host.innerWidth, height = host.innerHeight;
    const background = host.getComputedStyle(doc.body).backgroundColor;
    // Only what can be seen: closed dialogs, hidden panels and the report itself are left out,
    // which keeps a table of some 11,000 elements to a few thousand. The timeout bounds the wait
    // for lazy card art in hidden panels, which never loads; what shows is already loaded.
    const shown = node => !(node instanceof host.Element) || (node !== root && node.tagName !== 'SCRIPT' && host.getComputedStyle(node).display !== 'none');
    const options = quality => scale => ({
      width, height, scale, quality, type: 'image/jpeg', backgroundColor: background || '#060911', font: false, timeout: 1500,
      features: { restoreScrollPosition: true },
      fetch: { requestInit: { cache: 'force-cache', credentials: 'same-origin' } },
      style: { transform: `translate(${-host.scrollX}px, ${-host.scrollY}px)` },
      filter: shown
    });
    // Sharp enough to read a phone's cards, and small enough to send: at most 2560 px wide.
    let scale = Math.min(host.devicePixelRatio || 1, 2, 2560 / Math.max(width, 1));
    for (const quality of [0.85, 0.7, 0.55]) {
      const image = await shot.domToJpeg(doc.body, options(quality)(scale));
      if (dataUrlBytes(image) <= LIMITS.image) return image;
      scale = Math.max(0.5, scale * 0.75);
    }
    throw new Error('The screenshot was too large to send.');
  }
  function gameState() {
    let state = null;
    try {
      const provided = host.galacticReachReportState?.();
      if (provided) return provided;
      // A game kept in this browser: the guest game, or the Learn to play lesson.
      const keys = host.createGalacticReach?.({ storageKeys: true, tutorial: host.galacticReachTutorial?.active === true });
      if (!keys) return { kind: 'unknown' };
      const read = key => JSON.parse(host.localStorage.getItem(key) || 'null');
      state = { kind: host.galacticReachTutorial?.active ? 'Learn to play' : 'game in this browser', save: { state: read(keys.save), turnHistory: read(keys.turnHistory), gameHistory: read(keys.history) } };
    } catch (error) { state = { kind: 'unavailable', error: String(error?.message || error) }; }
    return state;
  }
  function context(state) {
    const position = state?.save?.state || state?.view?.state || null;
    const rules = rulesVersion({ view: state?.view, state: position, channel: host.galacticReachChannel, badge: doc.querySelector('.rules-badge')?.textContent });
    return {
      rules_version: rules,
      round: roundOf(position, doc.getElementById('round-value')?.textContent),
      viewport: { width: host.innerWidth, height: host.innerHeight, scale: host.devicePixelRatio || 1 },
      page: pagePath(host.location.href),
      interface: doc.body.classList.contains('background-stars') ? 'Max’s UI' : 'Willem’s UI'
    };
  }
  async function open() {
    if (busy) return;
    busy = true;
    // Close the game menu first, so the screenshot shows the table, not the menu.
    if (doc.body.classList.contains('menu-open')) doc.getElementById('table-menu-button')?.click();
    working.textContent = 'Taking a screenshot…'; working.hidden = false;
    await frames(2);
    const state = fitState(gameState());
    let image = '', problem = '';
    try { image = await capture(); } catch (error) { problem = error?.message || 'The screenshot could not be taken.'; }
    working.hidden = true; busy = false;
    report = { image, state, ...context(state) };
    preview.hidden = !image;
    if (image) preview.src = image; else preview.removeAttribute('src');
    caption.textContent = image ? 'This screenshot is sent with your note.' : `${problem} You can still send your note.`;
    details.textContent = [`Rules ${report.rules_version.split('/').pop()}`, report.round !== null && `round ${report.round}`, `${report.viewport.width}×${report.viewport.height}`, report.interface].filter(Boolean).join(' · ');
    status.textContent = '';
    send.disabled = false;
    if (!dialog.open) dialog.showModal();
    note.focus();
  }
  function signInLink() {
    const back = pagePath(host.location.href) || '/galactic-reach/';
    const link = el('a', { href: `/?return_to=${encodeURIComponent(back)}#account`, target: '_blank', rel: 'noopener' }, 'Sign in');
    status.replaceChildren(link, ' in another tab, then send again. Your note stays here.');
  }
  async function submit() {
    if (!report || send.disabled) return;
    send.disabled = true;
    status.textContent = 'Sending…';
    try {
      const response = await host.fetch('/api/reports', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-drawing-board': '1' },
        body: JSON.stringify({ ...report, note: note.value.trim().slice(0, LIMITS.note) })
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) { signInLink(); send.disabled = false; return; }
      if (response.status === 413) throw new Error('This report is too large to send. Shorten the note or try again on a smaller window.');
      if (!response.ok) throw new Error(data.error || 'The server did not take the report. Try again.');
      status.textContent = 'Report sent. Thank you.';
      note.value = '';
      report = null;
      host.setTimeout(() => { if (dialog.open && !report) dialog.close(); }, 1600);
    } catch (error) {
      status.textContent = error?.message || 'The report could not be sent. Check the connection and try again.';
      send.disabled = false;
    }
  }
  note.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit(); });
  dialog.addEventListener('close', () => { if (!report) status.textContent = ''; launcher.focus({ preventScroll: true }); });
})(globalThis);
