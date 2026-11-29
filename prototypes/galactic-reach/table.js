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
  // localStorage save is never read or replaced.
  function seededStorage(keys, save) {
    const memory = new Map();
    if (save) {
      memory.set(keys.save,JSON.stringify(save.state));
      memory.set(keys.turnHistory,JSON.stringify(save.turnHistory || {pending:null,undo:null}));
      if (save.gameHistory) memory.set(keys.history,JSON.stringify(save.gameHistory));
    }
    return {getItem:k=>memory.get(k) ?? null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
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
  globalThis.galacticReachTable = {engineKeys,seededStorage,tablePage};
  // Play alone without an account (home page, ?new=1): once the game in this browser
  // has loaded, offer the engine's own New game choices (Prestige target, rivals).
  const query = new URLSearchParams(location.search);
  if (query.has('new') && !query.has('table') && !query.has('shared') && !query.has('tabletop') && !query.has('tutorial'))
    addEventListener('load', () => { history.replaceState(null, '', location.pathname); document.querySelector('#new-game-button')?.click(); });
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
    let revision = 0, pending = null, saving = null, cacheKey, conflict = false, timer;
    function backup() {
      if (!cacheKey) return;
      try {
        if (pending) localStorage.setItem(cacheKey, JSON.stringify({revision,save:pending}));
        else localStorage.removeItem(cacheKey);
      } catch { status.textContent = 'Local backup unavailable. Keep this page open until saved.'; }
    }
    async function api(path, body) {
      const response = await fetch(path, {method:body === undefined ? 'GET':'POST',credentials:'same-origin',headers:body === undefined ? {} : {'Content-Type':'application/json','x-drawing-board':'1'},...(body === undefined ? {}:{body:JSON.stringify(body)})});
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.error || 'Unable to save this table.'),{status:response.status});
      return data;
    }
    function failed(error) {
      status.textContent = error.message || 'Connection lost. Your changes are backed up in this browser.';
      conflict = [401,403,404,409].includes(error.status);
      if (conflict) { shell.inert = true; document.querySelectorAll('dialog[open]').forEach(d=>d.close()); }
      retry.hidden = conflict || !pending;
      reload.hidden = !conflict;
      download.hidden = !pending;
    }
    async function flush() {
      if (saving) return saving;
      if (!pending || conflict) return;
      saving = (async () => {
        while (pending && !conflict) {
          const snapshot = pending;
          status.textContent = 'Saving to your account…';
          try {
            const result = await api(`/api/tables/${id}/save`,{revision,save:snapshot});
            revision = result.revision;
            if (pending === snapshot) pending = null;
            backup();
            status.textContent = 'Saved to your account';
            retry.hidden = true; download.hidden = true;
          } catch(error) { failed(error); break; }
        }
      })();
      try { await saving; } finally { saving = null; }
    }
    retry.addEventListener('click',()=>flush());
    reload.addEventListener('click',()=>{
      if (pending && !confirm('Load the server’s latest save and discard these local changes? Download a local copy first if you want to keep it.')) return;
      pending=null; backup(); location.reload();
    });
    download.addEventListener('click',()=>{
      if (!pending) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(pending)],{type:'application/json'}));
      const a=document.createElement('a'); a.href=url; a.download=`galactic-reach-${id}.json`; a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    window.addEventListener('beforeunload',event=>{if(pending){backup();event.preventDefault();event.returnValue='';}});
    async function leave() {
      clearTimeout(timer); await flush();
      if (pending && !confirm('This table has unsynced changes saved in this browser. Leave anyway?')) return;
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
      if (local && local.revision !== revision && JSON.stringify(local.save) !== JSON.stringify(save)) {
        pending=local.save;
        throw Object.assign(new Error('Another tab or device saved a newer version. Download your local copy or load the latest table.'),{status:409});
      }
      if (local && local.revision === revision) { save=local.save; pending=save; }
      const storage = seededStorage(engineKeys(globalThis.createGalacticReach,globalThis.galacticReachChannel,page.format),save);
      // A new game uses the table's waiting-room settings (rules #victory: Prestige target).
      const newGameSettings = table.settings?.victory_target ? {victoryTarget:table.settings.victory_target} : {};
      if(table.settings?.bot_profiles)newGameSettings.botProfiles=table.settings.bot_profiles;
      globalThis.createGalacticReach({storage,requireSave:!!save,newTable:leave,newGameSettings,paused:()=>conflict,onSave:value=>{
        if (conflict) return;
        pending=JSON.parse(JSON.stringify(value)); backup();
        status.textContent='Saving to your account…'; clearTimeout(timer); timer=setTimeout(flush,100);
      }});
      shell.inert=false;
      globalThis.galacticReachLoading?.ready();
      document.querySelector('#new-game-button').textContent='New table';
      const library = document.querySelector('.header-actions a');
      library.textContent='Your tables'; library.href='/?game=galactic-reach#tables';
      library.addEventListener('click',e=>{e.preventDefault();leave();});
      if (pending) await flush(); else status.textContent='Saved to your account';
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
