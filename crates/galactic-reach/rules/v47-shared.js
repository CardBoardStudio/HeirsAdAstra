// Shared tables (?shared=<id>): the server's table service owns the game. This
// page shows the signed-in seat's private view, sends that seat's commands, and
// follows every other seat live over server-sent events. With &as=<seat> it shows
// another person's seat instead, read-only (rulebook #view-as): it sends nothing,
// and the server would act only for the viewer's own seat anyway.
(() => {
  const params = new URLSearchParams(location.search), tabletop = params.has('tabletop');
  const id = params.get(tabletop ? 'tabletop' : 'shared');
  const watchSeat = /^[0-9]$/.test(params.get('as') || '') ? Number(params.get('as')) : null;
  const endpoint = suffix => tabletop ? `/api/tabletop/${id}/${suffix || 'seat'}` : `/api/shared/${id}${suffix ? '/' + suffix : ''}`;
  // The views this page follows: its own seat's, or the watched seat's.
  const viewing = suffix => endpoint(suffix) + (watchSeat === null ? '' : `?as=${watchSeat}`);
  // The page for a seat at this table: your own (null) or another person's, read-only.
  const seatPage = seat => `${location.pathname}?${tabletop ? 'tabletop' : 'shared'}=${id}${seat === null ? '' : `&as=${seat}`}`;
  if (id === null) return;
  globalThis.drawingBoardTableBoot = true;
  document.addEventListener('DOMContentLoaded', async () => {
    document.body.classList.add('has-saved-table', 'has-shared-table');
    const shell = document.querySelector('.app-shell');
    shell.inert = true;
    const bar = document.createElement('section');
    bar.className = 'table-save-bar shared-table-bar';
    bar.setAttribute('aria-label', 'Shared table');
    bar.innerHTML = '<a class="button button-ghost" href="/?game=galactic-reach#tables">← Your tables</a><strong id="saved-table-name">Opening shared table…</strong><span id="table-rules" class="rules-badge"></span><ol class="shared-seats" id="shared-seats" aria-label="Seats"></ol><span id="table-sync" role="status" aria-live="polite">Connecting…</span><span id="shared-undo-note" class="shared-undo-note" hidden></span>';
    // A tabletop seat keeps its strip: its private planning tools live there.
    let banner = null;
    const home = globalThis.galacticReachTable.tableBar(bar, shell, {banner: () => banner, ...(tabletop ? {menu: null} : {})});
    const boardButton = document.createElement('button');
    boardButton.className = 'button button-ghost'; boardButton.textContent = 'Pair public board';
    const boardLink = document.createElement('a'); boardLink.hidden = true; boardLink.target = '_blank'; boardLink.rel = 'noopener'; boardLink.textContent = 'Open public board';
    const revokeBoard = document.createElement('button'); revokeBoard.className = 'button button-ghost'; revokeBoard.textContent = 'Revoke board links';
    // The host's board tools act for your own table, so a page viewing another seat leaves them out.
    if (!tabletop && watchSeat === null) bar.append(boardButton, boardLink, revokeBoard);
    boardButton.addEventListener('click', async () => {
      try { const result = await api(`/api/tabletop/${id}/board-grant`, {}); boardLink.href = result.url; boardLink.hidden = false;
        say('Open this link on the tablet, or copy it there. It pairs one public board.');
      } catch (error) { warn(error.message); }
    });
    revokeBoard.addEventListener('click', async () => {
      try { await api(`/api/tabletop/${id}/board-revoke`, {}); boardLink.hidden = true; boardLink.removeAttribute('href'); say('Public board access revoked.'); }
      catch (error) { warn(error.message); }
    });
    const status = bar.querySelector('#table-sync');
    // What the table is doing, and what went wrong: only the second leaves the game menu.
    const say = text => { home.trouble(false); status.textContent = text; };
    const warn = text => { home.trouble(true); status.textContent = text; };
    const seatList = bar.querySelector('#shared-seats');
    const undoNote = bar.querySelector('#shared-undo-note');
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    let current = null, game = null, controls = null, busy = false, stream = null;
    async function api(path, body) {
      const response = await fetch(path, {method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
        headers: body === undefined ? {} : {'Content-Type': 'application/json', 'x-drawing-board': '1'},
        ...(body === undefined ? {} : {body: JSON.stringify(body)})});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || 'The table service did not answer.'), {status: response.status});
      return data;
    }
    function describe(view) {
      const active = view.active, watched = view.watching;
      seatList.innerHTML = view.seats.map(seat => `<li class="${seat.seat === active ? 'acting' : ''}${seat.you ? ' you' : ''}${seat.seat === watched?.seat ? ' watched' : ''}" style="--player:${['#55d9f4','#ff9f6e','#a58cff','#f2cf66'][seat.seat]}">${esc(seat.name)}<small>${seat.you ? 'you' : seat.human ? 'player' : 'AI rival'}${seat.seat === watched?.seat ? ' · viewing' : ''}${seat.seat === active ? ' · to move' : ''}</small></li>`).join('');
      watchers.update(view);
      if (watched) {
        say(view.status === 'finished' ? 'Game over.' : active === watched.seat ? `${watched.name} to move.` : `Waiting for ${view.seats[active]?.name || 'the table'}…`);
        document.title = `Viewing as ${watched.name} · ${view.name} · Heirs Ad Astra`;
        undoNote.hidden = true;
        return;
      }
      const turn = view.state.parallelTurns?.status;
      // In parallel turns several seats act at once; a battle's status covers waiting for the enemy too.
      const mine = active === view.seat || !!turn && turn !== 'combat' || pendingVolley(view) !== null;
      if (view.ai_error) warn(`${view.ai_error} Reload to retry; if it persists, tell the host.`);
      else if (view.status === 'finished') say('Game over. Export game report now includes every hidden card.');
      else if (!busy) say(mine ? 'Your move.' : `Waiting for ${view.seats[active]?.name || 'the table'}…`);
      document.title = `${mine && view.status !== 'finished' ? '● Your move · ' : ''}${view.name} · Heirs Ad Astra`;
      // Say why Undo stops short of the start of the turn: a reveal is final.
      const undo = view.undo || {};
      const note = !mine ? '' : undo.available && undo.stop ? `Undo goes back only to just after ${undo.stop}.` : !undo.available && /^Undo stops/.test(undo.reason || '') ? undo.reason : '';
      undoNote.textContent = note; undoNote.hidden = !note;
    }
    function adopt(view) {
      if (current && view.seq < current.seq) return;
      current = view;
      describe(view);
      game?.sync(view);
      controls?.update(view);
    }
    function completeCommand(view) {
      busy = false;
      // A live update can overtake the reply. Refresh Undo and the chooser
      // with the latest position now that the command is no longer pending.
      adopt(view.seq < current.seq ? current : view);
    }
    async function refresh() { adopt(await api(viewing(''))); }
    function readOnly() { warn(`Viewing as ${current?.watching?.name || 'another player'}: read only. Choose Back to your seat to play.`); return false; }
    function pendingVolley(view) {
      const state = view.state, battle = state.pendingCombat;
      if (battle?.stage !== 'tactic') return null;
      const side = battle.attackerId === view.seat ? 'attacker' : battle.defenderId === view.seat ? 'defender' : null;
      if (!side || battle.commitments[side] !== null) return null;
      return JSON.stringify([state.round, state.operationsTurn?.serial, battle.coord, battle.origin, battle.attackerId, battle.defenderId, battle.volley]);
    }

    // Everything this seat can see and do except who has chosen a turn yet. While it is
    // unchanged, a refused command was only beaten to the table by another player's choice.
    function position(view) {
      const {turnClock, ...state} = view.state;
      return JSON.stringify([{...state, parallelTurns: state.parallelTurns && {...state.parallelTurns, ready: null}}, view.hints]);
    }
    // A turn or relic choice still stands while the same choice is open to this seat.
    function openChoice(view, intent) {
      if (!['choose_turn', 'pick_relic'].includes(intent.type)) return null;
      const open = (view.hints?.parallel || []).some(action => action.type === intent.type && action.lane === intent.lane && action.relic === intent.relic);
      return open ? view.state.parallelTurns?.serial : null;
    }

    function send(intents) {
      if (watchSeat !== null) return readOnly();
      if (busy || !current) { warn('Still sending your last choice…'); return false; }
      busy = true;
      say('Sending…');
      const seq = current.seq, before = current.state.parallelTurns ? position(current) : null;
      const choice = intents.length === 1 ? openChoice(current, intents[0]) : null;
      const volley = intents.length === 1 && ['combat_tactic', 'combat_relic'].includes(intents[0].type)
        ? pendingVolley(current) : null;
      const submit = at => api(endpoint('act'), {seq: at, actions: intents});
      // Several players may submit from the same table sequence. Retry only while our volley
      // or choice still awaits this seat, or others have done nothing but choose a turn.
      const stands = () => volley ? pendingVolley(current) === volley
        : choice !== null ? openChoice(current, intents[0]) === choice : before !== null && position(current) === before;
      const attempt = (at, left) => submit(at).catch(async error => {
        if (error.status !== 409 || !left || !volley && before === null) throw error;
        await refresh();
        if (current.seq > at && stands()) return attempt(current.seq, left - 1);
        throw error;
      });
      attempt(seq, 4)
        .then(result => {
          completeCommand(result.view);
          if (result.stopped) warn(`${result.applied} of ${intents.length} applied. ${result.stopped}`);
        })
        .catch(async error => {
          busy = false;
          warn(error.message);
          // A menu that closed on this choice opens again, even when the table cannot be reached.
          try { await refresh(); warn(error.message); } catch { game?.sync(current); }
        });
      return true;
    }
    function undo() {
      if (watchSeat !== null) return readOnly();
      if (busy || !current) return false;
      busy = true;
      say('Undoing…');
      api(endpoint('undo'), {seq: current.seq})
        .then(result => { completeCommand(result.view); say(`Took back ${result.undone} choice${result.undone === 1 ? '' : 's'}.`); })
        .catch(async error => { busy = false; warn(error.message); try { await refresh(); warn(error.message); } catch { /* The live stream resyncs on reconnect. */ } });
      return true;
    }
    async function report() {
      try {
        const data = await api(endpoint('report'));
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}));
        const link = document.createElement('a'); link.href = url; link.download = `galactic-reach-shared-${id}.json`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) { warn(error.message); }
    }
    // Live updates. The server sends `view` after every change and a `ping {seq}`
    // every 10 s when quiet. A proxy can leave a stream open but silent after the
    // server restarts, with no error, so the page watches for silence itself:
    // no message for 25 s, a ping showing a newer seq, a closed stream, the tab
    // becoming visible again, or the network returning all reconnect and resync.
    let lastMessage = Date.now(), retry = 0, retryTimer = null, halted = false;
    // The server says this table cannot continue here (for example, it was dealt
    // with an earlier build of the rules): show why and stop retrying.
    function halt(message) {
      halted = true; stream?.close(); stream = null; clearTimeout(retryTimer);
      warn(message); shell.inert = true;
    }
    function resync() {
      refresh().catch(error => { if (error.status === 409 || error.status === 404 || (tabletop && [401,403].includes(error.status))) halt(error.message); });
    }
    function reconnect(reason) {
      if (halted) return;
      stream?.close(); stream = null; clearTimeout(retryTimer);
      if (reason) warn(reason);
      retryTimer = setTimeout(listen, Math.min(10000, 1000 * 2 ** retry++));
    }
    function listen() {
      if (halted) return;
      stream?.close();
      lastMessage = Date.now();
      stream = new EventSource(viewing(tabletop ? 'player-stream' : 'stream'));
      stream.addEventListener('view', event => {
        lastMessage = Date.now(); retry = 0;
        try { adopt(JSON.parse(event.data)); } catch { /* Ignore a malformed frame; the next one resyncs. */ }
      });
      stream.addEventListener('ping', event => {
        lastMessage = Date.now(); retry = 0;
        try { if (current && JSON.parse(event.data).seq > current.seq) resync(); } catch { /* A ping only nudges a resync. */ }
      });
      stream.addEventListener('open', () => { lastMessage = Date.now(); if (current) describe(current); });
      stream.addEventListener('error', () => {
        // EventSource retries by itself unless the response was an error page (a
        // 502 while the server restarts), which closes it for good.
        if (stream?.readyState === EventSource.CLOSED) { reconnect('Connection lost. Reconnecting…'); resync(); }
        else warn('Connection lost. Reconnecting…');
      });
    }
    setInterval(() => {
      if (stream && Date.now() - lastMessage > 25000) { reconnect('Reconnecting to the table…'); resync(); }
    }, 5000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      resync();
      if (!stream || stream.readyState === EventSource.CLOSED || Date.now() - lastMessage > 15000) reconnect();
    });
    window.addEventListener('online', () => { resync(); reconnect(); });
    // How this device is used (rulebook #phone-pairing), chosen when joining: "my hand"
    // opens a phone on the hand, "the whole game" on the map. The game menu changes it.
    const DEVICE = `heirs-device:${id}`;
    let deviceView = 'game';
    try { deviceView = localStorage.getItem(DEVICE) === 'hand' ? 'hand' : 'game'; } catch { /* the whole game */ }
    const deviceButton = document.createElement('button');
    deviceButton.type = 'button'; deviceButton.className = 'button button-ghost'; deviceButton.id = 'device-view-button';
    function useDevice(view, save) {
      deviceView = view; document.body.dataset.deviceView = view;
      deviceButton.textContent = view === 'hand' ? 'This device: my hand' : 'This device: the whole game';
      deviceButton.title = `Switch to ${view === 'hand' ? 'the whole game' : 'my hand'}`;
      if (save) try { localStorage.setItem(DEVICE, view); } catch { /* applies to this page */ }
      const drawers = document.querySelector('.phone-drawers'), open = document.body.dataset.drawer || '';
      if (!drawers || getComputedStyle(drawers).display === 'none') return;
      if (view === 'hand' && open !== 'hand') drawers.querySelector('[data-drawer="hand"]')?.click();
      if (view === 'game' && open) drawers.querySelector(`[data-drawer="${open}"]`)?.click();
    }
    deviceButton.addEventListener('click', () => useDevice(deviceView === 'hand' ? 'game' : 'hand', true));
    document.querySelector('.header-actions')?.prepend(deviceButton);
    // Viewing another person's screen (rulebook #view-as): the menu's entry opens a list of the
    // other people at the table; on their screen, a banner names them and leads back.
    const watchers = (() => {
      const entry = document.createElement('button');
      entry.type = 'button'; entry.className = 'button button-ghost'; entry.id = 'view-as-button'; entry.hidden = true;
      entry.setAttribute('aria-haspopup', 'dialog');
      entry.textContent = watchSeat === null ? 'View a player’s screen' : 'Back to your seat';
      deviceButton.after(entry);
      const picker = document.createElement('dialog');
      picker.className = 'view-as-dialog'; picker.setAttribute('aria-labelledby', 'view-as-title');
      picker.innerHTML = '<div class="view-as-heading"><div><div class="eyebrow default-only">SHARED TABLE</div><h2 id="view-as-title">View a player’s screen</h2></div><button type="button" class="button button-ghost" data-close>Cancel</button></div><p>See another player’s screen as they see it now, their hand included. It is read only: you cannot play, convert or end a turn for them.</p><ul class="view-as-seats"></ul>';
      picker.querySelector('[data-close]').addEventListener('click', () => picker.close());
      document.body.append(picker);
      // In the table's bar on a desktop or tablet; a fixed strip at the top of a sideways phone.
      banner = document.createElement('div');
      banner.className = 'view-as-banner'; banner.setAttribute('role', 'status'); banner.hidden = true;
      const named = document.createElement('strong'), note = document.createElement('span'), back = document.createElement('a');
      note.textContent = 'read only';
      back.className = 'button button-primary'; back.textContent = 'Back to your seat'; back.href = seatPage(null);
      banner.append(named, note, back);
      bar.append(banner); home.place();
      entry.addEventListener('click', () => {
        if (watchSeat !== null) { location.assign(seatPage(null)); return; }
        const list = picker.querySelector('.view-as-seats');
        list.replaceChildren(...(current?.seats || []).filter(seat => seat.human && !seat.you).map(seat => {
          const item = document.createElement('li'), link = document.createElement('a');
          link.className = 'button'; link.href = seatPage(seat.seat); link.textContent = `View as ${seat.name}`;
          item.append(link); return item;
        }));
        picker.showModal();
      });
      return {
        update(view) {
          entry.hidden = view.can_watch !== true || !(view.seats || []).some(seat => seat.human && !seat.you);
          if (watchSeat === null || !view.watching) return;
          document.body.classList.add('viewing-as');
          named.textContent = `Viewing as ${view.watching.name}`;
          banner.hidden = false;
        }
      };
    })();
    const leave = () => { clearTimeout(retryTimer); stream?.close(); stream = null; location.assign(tabletop ? `/tabletop/phone.html?table=${id}` : '/?game=galactic-reach#tables'); };
    bar.querySelector('a').addEventListener('click', event => { event.preventDefault(); leave(); });
    try {
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid table link. Return to Your tables.');
      const view = await api(viewing(''));
      // A table keeps the rules revision it was dealt with: open that revision's browser.
      if (view.client_path && location.pathname !== view.client_path) { location.replace(`${view.client_path}?${tabletop ? 'tabletop' : 'shared'}=${id}${watchSeat === null ? '' : `&as=${watchSeat}`}`); return; }
      current = view;
      if (view.manage_url) {
        const manage = document.createElement('a'); manage.className='button button-ghost';
        manage.textContent='Manage table'; manage.href=view.manage_url; bar.append(manage);
      }
      bar.querySelector('#saved-table-name').textContent = view.name;
      bar.querySelector('#table-rules').textContent = `Rules ${view.rules_version.split('/')[1]} · shared`;
      describe(view);
      if (tabletop) controls = globalThis.createTabletopControls({bar, status, game:()=>game});
      // Report an issue (report-issue.js) attaches the view this page holds.
      globalThis.galacticReachReportState = () => ({kind: tabletop ? 'tabletop' : 'shared table', table: id, seq: current?.seq, watching: current?.watching || null, view: current});
      // Viewing another person's seat counts as always busy, so nothing is sent automatically.
      game = globalThis.createGalacticReach({
        network: {tabletop, committedOnly:view.committed_only===true, seat: view.seat, rules: view.rules_version, initial: view,
          act: send, undo, busy: () => busy || watchSeat !== null, report},
        paused: () => busy || watchSeat !== null, newTable: leave
      });
      controls?.update(view);
      useDevice(deviceView, false);
      if (tabletop) { bar.querySelector('a').textContent='Device setup'; bar.querySelector('a').href=`/tabletop/phone.html?table=${id}`; }
      const library = document.querySelector('.header-actions a');
      if (library) { library.textContent = tabletop ? 'Device setup' : 'Your tables'; library.href = tabletop ? `/tabletop/phone.html?table=${id}` : '/?game=galactic-reach#tables'; }
      shell.inert = false;
      globalThis.galacticReachLoading?.ready();
      listen();
    } catch (error) {
      warn(error.message);
      globalThis.galacticReachLoading?.fail(error.message);
      if (error.status === 401 && !tabletop) {
        const link = document.createElement('a'); link.className = 'button button-ghost'; link.textContent = 'Sign in to open this table';
        link.href = `/?return_to=${encodeURIComponent('/galactic-reach/?shared=' + id)}#account`; bar.append(link);
      }
    }
  });
})();
