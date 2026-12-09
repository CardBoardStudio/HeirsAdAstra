// Private solo tables keep the existing browser rules and guest save intact.
(() => {
  // Each released or archived rules version and the page that plays it.
  const VERSIONS={'galactic-reach/4.9':{format:4,path:'/galactic-reach/rules/4.9/'},'galactic-reach/5.10':{format:5,path:'/galactic-reach/rules/5.10/'},'galactic-reach/6.11':{format:6,path:'/galactic-reach/rules/6.11/'},'galactic-reach/7.12':{format:7,path:'/galactic-reach/rules/7.12/'},'galactic-reach/8.13':{format:8,path:'/galactic-reach/rules/8.13/'},'galactic-reach/9.14':{format:9,path:'/galactic-reach/rules/9.14/'},'galactic-reach/10.15':{format:10,path:'/galactic-reach/rules/10.15/'},'galactic-reach/11.16':{format:11,path:'/galactic-reach/rules/11.16/'},'galactic-reach/12.17':{format:12,path:'/galactic-reach/rules/12.17/'},'galactic-reach/13.18':{format:13,path:'/galactic-reach/rules/13.18/'},'galactic-reach/14.19':{format:14,path:'/galactic-reach/rules/14.19/'},'galactic-reach/15.20':{format:15,path:'/galactic-reach/rules/15.20/'},'galactic-reach/16.21':{format:16,path:'/galactic-reach/rules/16.21/'},'galactic-reach/17.22':{format:17,path:'/galactic-reach/rules/17.22/'},'galactic-reach/18.23':{format:18,path:'/galactic-reach/rules/18.23/'},'galactic-reach/19.24':{format:19,path:'/galactic-reach/rules/19.24/'},'galactic-reach/20.25':{format:20,path:'/galactic-reach/rules/20.25/'},'galactic-reach/21.26':{format:21,path:'/galactic-reach/rules/21.26/'},'galactic-reach/22.27':{format:22,path:'/galactic-reach/rules/22.27/'},'galactic-reach/23.28':{format:23,path:'/galactic-reach/rules/23.28/'},'galactic-reach/24.29':{format:24,path:'/galactic-reach/rules/24.29/'},'galactic-reach/25.30':{format:25,path:'/galactic-reach/rules/25.30/'},'galactic-reach/26.31':{format:26,path:'/galactic-reach/rules/26.31/'},'galactic-reach/27.32':{format:27,path:'/galactic-reach/rules/27.32/'},'galactic-reach/28.33':{format:28,path:'/galactic-reach/rules/28.33/'},'galactic-reach/29.34':{format:29,path:'/galactic-reach/rules/29.34/'},'galactic-reach/30.35':{format:30,path:'/galactic-reach/rules/30.35/'},'galactic-reach/31.36':{format:31,path:'/galactic-reach/rules/31.36/'},'galactic-reach/32.37':{format:32,path:'/galactic-reach/rules/32.37/'},'galactic-reach/33.38':{format:33,path:'/galactic-reach/rules/33.38/'},'galactic-reach/34.39':{format:34,path:'/galactic-reach/rules/34.39/'},'galactic-reach/35.40':{format:35,path:'/galactic-reach/rules/35.40/'},'galactic-reach/36.41':{format:36,path:'/galactic-reach/rules/36.41/'},'galactic-reach/37.42':{format:37,path:'/galactic-reach/rules/37.42/'},'galactic-reach/38.43':{format:38,path:'/galactic-reach/rules/38.43/'},'galactic-reach/39.44':{format:39,path:'/galactic-reach/'}};
  // The keys the page's engine reads its save from. An engine older than
  // createGalacticReach.storageKeys (an archived release, or a dev revision kept from
  // before it) derives them exactly this way: the save format, plus `-<revision>` on a
  // dev page (app.js, docs/release.md#dev-channel).
  function engineKeys(engine, channel, format) {
    if (typeof engine?.storageKeys === 'function') return engine.storageKeys();
    const suffix = channel?.channel === 'dev' ? `-${channel.rules.split('/').pop()}` : '';
    return {save:`galactic-reach-save-v${format}${suffix}`,turnHistory:`galactic-reach-turn-history-v${format}${suffix}`,history:`galactic-reach-history-v${format}${suffix}`};
  }
  // Engine storage is in memory, seeded with the table's save, so the guest's own
  // localStorage save is never read or replaced. takeSave() returns the save the engine has
  // just written, as JSON text, when it rewrote all three keys since the last call (the
  // current engine's saveGame does, right before onSave), so the table does not serialise
  // the whole save a second time; otherwise null.
  function seededStorage(keys, save) {
    const memory = new Map(), written = new Set();
    if (save) {
      memory.set(keys.save,JSON.stringify(save.state));
      memory.set(keys.turnHistory,JSON.stringify(save.turnHistory || {pending:null,undo:null}));
      if (save.gameHistory) memory.set(keys.history,JSON.stringify(save.gameHistory));
    }
    return {getItem:k=>memory.get(k) ?? null,setItem:(k,v)=>{memory.set(k,v);written.add(k);},removeItem:k=>{memory.delete(k);written.delete(k);},
      takeSave() {
        const whole = [keys.save,keys.turnHistory,keys.history].every(k=>written.has(k));
        written.clear();
        return whole ? `{"state":${memory.get(keys.save)},"turnHistory":${memory.get(keys.turnHistory)},"gameHistory":${memory.get(keys.history)}}` : null;
      }};
  }
  // How long a change that did not end a turn waits for a quiet moment before it is uploaded.
  const IDLE_UPLOAD_MS = 3000;
  // A private table's account copy. Each upload carries the whole save, so the engine's changes
  // are uploaded when the player's own turn or phase ends, when a round or the game ends, after
  // IDLE_UPLOAD_MS without a change, and on flush() (page hidden or left, back online, Retry).
  // A rival's moves alone wait for the next of these: each player starts Buy as they pass
  // Operations (rulebook #round), so the phase flips with every rival pass.
  // One upload runs at a time and at most one waits behind it, always the latest save.
  // keep() runs once per task after any change, so this browser's copy never trails by more
  // than the action in progress.
  function accountSaves({send, keep, saved, failed, blocked=()=>false, timers=globalThis, defer=fn=>queueMicrotask(fn), idle=IDLE_UPLOAD_MS}) {
    let pending = null, due = false, sending = false, timer = null, deferred = false, turn = null;
    const waiters = [];
    const turnOf = state => ({round:state?.round,phase:state?.phase,winner:state?.winner ?? null,yours:state?.activePlayer === 0});
    const ended = (before, after) => !!before && (before.round !== after.round || before.winner !== after.winner || (before.yours && (!after.yours || before.phase !== after.phase)));
    function settle() {
      if (sending || (due && pending && !blocked())) return;
      waiters.splice(0).forEach(resolve=>resolve());
    }
    function start() {
      if (sending || !due || !pending || blocked()) return settle();
      due = false; timers.clearTimeout(timer); timer = null;
      const text = pending;
      sending = true;
      send(text).then(() => {
        sending = false;
        if (pending === text) pending = null;
        keep(); saved(); start();
      }, error => { sending = false; failed(error); settle(); });
    }
    return {
      get pending() { return pending; },
      // The engine saved: text is the whole save as JSON, state the engine's live state.
      change(text, state) {
        pending = text;
        const now = turnOf(state);
        if (ended(turn, now)) due = true;
        turn = now;
        timers.clearTimeout(timer);
        timer = timers.setTimeout(() => { timer = null; due = true; start(); }, idle);
        if (deferred) return;
        deferred = true;
        defer(() => { deferred = false; keep(); start(); });
      },
      // Upload the latest save now, or as soon as the upload in flight returns. Resolves once
      // no upload is running (pending is then null unless it failed or changed meanwhile).
      flush() {
        due = true;
        const done = new Promise(resolve=>waiters.push(resolve));
        start();
        return done;
      },
      // Adopt a save without uploading it yet (the browser copy found on opening), or drop it.
      hold(text) { pending = text; }
    };
  }
  // Where a table opens: {path} to go to (null: stay on this page), its save format and its
  // rules label. A save dealt on the dev channel names its revision (state.devRules) and
  // plays only on that revision's engine: this page when it plays those rules, otherwise
  // the kept engine the server names (dev_client). Nothing here changes the save.
  function tablePage(table, channel) {
    const dealt = table.save?.state?.devRules;
    if (dealt) {
      const label = dealt.split('/').pop();
      if (dealt === channel?.rules) return {path:null,format:table.save.state.version,label};
      if (table.dev_client) return {path:table.dev_client,format:table.save.state.version,label};
      throw new Error(`This table was dealt on dev rules ${label}, which this host no longer keeps. Your server save is preserved.`);
    }
    const version = VERSIONS[table.rules_version];
    if (!version) throw new Error(`Rules ${table.rules_version || 'unknown'} are not available on this host. Your table is preserved.`);
    return {path:version.path,format:version.format,label:table.rules_version.split('/')[1]};
  }
  // Two saves hold the same game whatever order their keys were written in.
  function sameSave(a, b) {
    const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
    return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
  }
  // The plain dev URL resumes a browser-only save on its dealt revision.
  // The archived page uses current styles and the exact old engine and save keys.
  function savedDevGuestPath(storage, channel) {
    if (channel?.channel !== 'dev') return null;
    const current = channel.rules.split('/').pop();
    const currentFormat = current.split('.')[0];
    if (storage.getItem(engineKeys(null, channel, currentFormat).save)) return null;
    const candidates = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      const match = /^galactic-reach-save-v(\d+)-((\d+)\.(\d+)\+dev\.(\d+))$/.exec(key);
      if (match && match[1] === match[3]) {
        const [, , revision, format, rules, series] = match;
        candidates.push({key, revision, format: Number(format), rules: Number(rules), series: Number(series)});
      }
    }
    // The dev counter restarts at a release, so compare the full revision first.
    candidates.sort((a, b) => b.format - a.format || b.rules - a.rules || b.series - a.series);
    for (const {key, revision} of candidates) {
      try {
        const save = JSON.parse(storage.getItem(key));
        if (save?.devRules === 'galactic-reach/' + revision) return '/galactic-reach/dev/' + revision + '/';
      } catch { /* Skip a malformed guest save without editing it. */ }
    }
    return null;
  }
  globalThis.galacticReachTable = {engineKeys,seededStorage,tablePage,accountSaves,sameSave,savedDevGuestPath};
  // Play alone without an account (home page, ?new=1): once the game in this browser
  // has loaded, offer the engine's own New game choices (Prestige target, rivals).
  const query = new URLSearchParams(location.search);
  if (query.has('new') && !query.has('table') && !query.has('shared') && !query.has('tabletop') && !query.has('tutorial'))
    addEventListener('load', () => { history.replaceState(null, '', location.pathname); document.querySelector('#new-game-button')?.click(); });
  if (!location.search && location.pathname === '/galactic-reach/') {
    let path;
    try { path = savedDevGuestPath(localStorage, globalThis.galacticReachChannel); } catch { /* Storage is unavailable. */ }
    if (path) {
      globalThis.drawingBoardTableBoot = true;
      fetch(path, {method:'HEAD'}).then(response => {
        if (response.ok) {
          location.replace(path + location.hash);
        } else if (response.status === 404) {
          globalThis.galacticReachLoading?.fail(`This browser’s dev game is preserved, but the host no longer serves its rules (${path.split('/').at(-2)}).`);
          const actions = document.querySelector('.table-loading-actions');
          if (actions) actions.append(Object.assign(document.createElement('a'), {href:'/galactic-reach/?new=1', textContent:'Start a new game'}));
        } else {
          globalThis.galacticReachLoading?.fail('The saved dev game could not be opened. Check the connection and retry.');
        }
      }).catch(() => globalThis.galacticReachLoading?.fail('The saved dev game could not be opened. Check the connection and retry.'));
    }
  }
  const id = new URLSearchParams(location.search).get('table');
  if (id === null) return;
  globalThis.drawingBoardTableBoot = true;
  document.addEventListener('DOMContentLoaded', async () => {
    document.body.classList.add('has-saved-table');
    const shell = document.querySelector('.app-shell');
    shell.inert = true;
    const bar = document.createElement('section');
    bar.className = 'table-save-bar';
    bar.innerHTML = '<a class="button button-ghost" href="/?game=galactic-reach#tables">← Your tables</a><strong id="saved-table-name">Opening table…</strong><span id="table-rules" class="rules-badge"></span><span id="table-sync" role="status">Connecting…</span><button class="button button-ghost" id="table-retry" hidden>Retry save</button><button class="button button-ghost" id="table-reload" hidden>Load latest saved table</button><button class="button button-ghost" id="table-download" hidden>Download local copy</button>';
    shell.before(bar);
    const status = bar.querySelector('#table-sync');
    const retry = bar.querySelector('#table-retry');
    const reload = bar.querySelector('#table-reload');
    const download = bar.querySelector('#table-download');
    let revision = 0, cacheKey, conflict = false;
    const say = text => { if (status.textContent !== text) status.textContent = text; };
    // The save waiting for the account is kept as JSON text: written to this browser after
    // every change and sent as is, never cloned or serialised again.
    const saves = accountSaves({
      send: text => { say('Saving to your account…'); return api(`/api/tables/${id}/save`,`{"revision":${revision},"save":${text}}`).then(result => { revision = result.revision; }); },
      keep: () => { backup(); if (saves.pending) say('Saving to your account…'); },
      saved: () => { say(saves.pending ? 'Saving to your account…' : 'Saved to your account'); retry.hidden = true; download.hidden = true; },
      failed,
      blocked: () => conflict
    });
    function backup() {
      if (!cacheKey) return;
      try {
        if (saves.pending) localStorage.setItem(cacheKey, `{"revision":${revision},"save":${saves.pending}}`);
        else localStorage.removeItem(cacheKey);
      } catch { status.textContent = 'Local backup unavailable. Keep this page open until saved.'; }
    }
    // body, when given, is the request's JSON text.
    async function api(path, body) {
      const response = await fetch(path, {method:body === undefined ? 'GET':'POST',credentials:'same-origin',headers:body === undefined ? {} : {'Content-Type':'application/json','x-drawing-board':'1'},...(body === undefined ? {}:{body})});
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.error || 'Unable to save this table.'),{status:response.status});
      return data;
    }
    function failed(error) {
      status.textContent = error.message || 'Connection lost. Your changes are backed up in this browser.';
      conflict = [401,403,404,409].includes(error.status);
      if (conflict) { shell.inert = true; document.querySelectorAll('dialog[open]').forEach(d=>d.close()); }
      retry.hidden = conflict || !saves.pending;
      reload.hidden = !conflict;
      download.hidden = !saves.pending;
    }
    retry.addEventListener('click',()=>saves.flush());
    reload.addEventListener('click',()=>{
      if (saves.pending && !confirm('Load the server’s latest save and discard these local changes? Download a local copy first if you want to keep it.')) return;
      saves.hold(null); backup(); location.reload();
    });
    download.addEventListener('click',()=>{
      if (!saves.pending) return;
      const url = URL.createObjectURL(new Blob([saves.pending],{type:'application/json'}));
      const a=document.createElement('a'); a.href=url; a.download=`galactic-reach-${id}.json`; a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    // Upload what is waiting whenever the page may be about to go away, or the network returns.
    // An upload this size cannot outlive the page (keepalive allows 64 KB), so the browser copy
    // written after every change is what survives a closed tab; it is sent on the next opening.
    window.addEventListener('beforeunload',event=>{if(saves.pending){backup();saves.flush();event.preventDefault();event.returnValue='';}});
    window.addEventListener('pagehide',()=>saves.flush());
    window.addEventListener('online',()=>saves.flush());
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')saves.flush();});
    async function leave() {
      await saves.flush();
      if (saves.pending && !confirm('This table has unsynced changes saved in this browser. Leave anyway?')) return;
      location.assign('/?game=galactic-reach#tables');
    }
    bar.querySelector('a').addEventListener('click',e=>{e.preventDefault();leave();});
    try {
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid table link. Return to Your tables.');
      const table = await api(`/api/tables/${id}`);
      // A table created with a waiting room opens only after the host presses Start.
      if (table.lobby === 'waiting' && !table.save) { location.replace(table.lobby_url); return; }
      // A waiting room that started with friends seated became a shared table.
      if (table.shared_url && !table.save) { location.replace(table.shared_url); return; }
      const page=tablePage(table,globalThis.galacticReachChannel);
      if(page.path && location.pathname!==page.path) {location.replace(`${page.path}?table=${id}`);return;}
      bar.querySelector('#table-rules').textContent=`Rules ${page.label} · pinned`;
      revision = table.revision;
      cacheKey = `drawing-board-table:${table.owner_id}:${id}`;
      bar.querySelector('#saved-table-name').textContent = table.name;
      document.title = `${table.name} · Heirs Ad Astra`;
      let save = table.save;
      let local = null;
      try { local = JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch { /* Account save remains available without browser storage. */ }
      // A browser copy one revision behind may be the very save the account took as the tab
      // closed (its reply never arrived). The server stores keys sorted, so compare content.
      if (local && local.revision !== revision && !sameSave(local.save, save)) {
        saves.hold(JSON.stringify(local.save));
        throw Object.assign(new Error('Another tab or device saved a newer version. Download your local copy or load the latest table.'),{status:409});
      }
      if (local && local.revision === revision) { save=local.save; saves.hold(JSON.stringify(save)); }
      const keys = engineKeys(globalThis.createGalacticReach,globalThis.galacticReachChannel,page.format);
      const storage = seededStorage(keys,save);
      // Report an issue (report-issue.js) attaches this table's save as the page holds it.
      const held = key => JSON.parse(storage.getItem(key) ?? 'null');
      globalThis.galacticReachReportState = () => ({kind:'account table',table:id,revision,save:{state:held(keys.save),turnHistory:held(keys.turnHistory),gameHistory:held(keys.history)}});
      // A new game uses the table's waiting-room settings (rules #victory: Prestige target).
      const newGameSettings = table.settings?.victory_target ? {victoryTarget:table.settings.victory_target} : {};
      if(table.settings?.bot_profiles)newGameSettings.botProfiles=table.settings.bot_profiles;
      globalThis.createGalacticReach({storage,requireSave:!!save,newTable:leave,newGameSettings,paused:()=>conflict,onSave:value=>{
        if (conflict) return;
        saves.change(storage.takeSave() ?? JSON.stringify(value),value.state);
      }});
      shell.inert=false;
      globalThis.galacticReachLoading?.ready();
      document.querySelector('#new-game-button').textContent='New table';
      const library = document.querySelector('.header-actions a');
      library.textContent='Your tables'; library.href='/?game=galactic-reach#tables';
      library.addEventListener('click',e=>{e.preventDefault();leave();});
      if (saves.pending) await saves.flush(); else status.textContent='Saved to your account';
    } catch(error) {
      failed(error);
      globalThis.galacticReachLoading?.fail(error.message);
      if(error.status===401) {
        const link=document.createElement('a'); link.className='button button-ghost'; link.textContent='Sign in to open this table';
        link.href=`/?return_to=${encodeURIComponent('/galactic-reach/?table='+id)}#account`; bar.append(link);
      }
    }
  });
})();
