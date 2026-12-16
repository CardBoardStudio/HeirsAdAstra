// The Testnet seat (zk/web/seat.mjs) and its prover libraries, about 470 KB compressed, load only
// in a browser that has a seat: one kept from an earlier visit, or a return from Nido. A game in
// this browser, Learn to play, an account game played alone and a shared table request none of
// those files and leave no seat database behind; a browser with a seat loads it, and a seat that
// did not download says so and offers to try again, which reloads the page. Against an isolated local DEV_AUTH server with
// the built site (./scripts/build-web.sh); check-tabletop-roles.cjs runs it in CI.
// TABLETOP_ORIGIN=http://127.0.0.1:PORT node scripts/check-testnet-seat-loading.cjs
const assert = require('node:assert/strict');
const {findChrome, launch} = require('./check-viewport-fit.cjs');
const origin = process.env.TABLETOP_ORIGIN;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin || ''), 'Use an isolated loopback DEV_AUTH server');
const ZK = '/galactic-reach/zk/';
async function wait(browser, expression, what = expression) {
  for (let n = 0; n < 300; n++) {
    if (await browser.evaluate(expression).catch(() => false)) return; // false while a reload replaces the page
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Browser did not reach: ${what}`);
}
async function request(browser, route, body) {
  return browser.evaluate(`(async()=>{const r=await fetch(${JSON.stringify(route)}, {method:${JSON.stringify(body === undefined ? 'GET' : 'POST')}, headers:{'content-type':'application/json','x-drawing-board':'1'}, ${body === undefined ? '' : `body:JSON.stringify(${JSON.stringify(body)}),`} credentials:'same-origin'}); const data=await r.json(); if(!r.ok)throw Error(data.error); return data;})()`);
}
// Every file this page fetched under the zk directory, by path.
const zkFiles = browser => browser.evaluate(`performance.getEntriesByType('resource').map(e => new URL(e.name).pathname).filter(p => p.startsWith(${JSON.stringify(ZK)}))`);
const seatDatabase = browser => browser.evaluate("indexedDB.databases().then(list => list.some(d => d.name === 'galactic-reach-testnet-seat'))");
// The table is open (its loading screen has gone) and the page has had time to fetch anything
// it was going to fetch after DOMContentLoaded.
async function settled(browser) {
  await wait(browser, "document.readyState==='complete' && !document.documentElement.classList.contains('table-loading-on') && !!document.querySelector('.hex')", 'the table is open');
  await browser.evaluate('new Promise(r => setTimeout(r, 1000))');
}
async function noSeat(browser, label) {
  await settled(browser);
  assert.deepEqual(await zkFiles(browser), [], `${label}: no request for the Testnet seat or its prover`);
  assert.equal(await browser.evaluate('typeof globalThis.grZkSeat'), 'undefined', `${label}: the seat did not run`);
  assert.equal(await seatDatabase(browser), false, `${label}: no seat database is left behind`);
}
async function seatLoaded(browser, label) {
  await wait(browser, "typeof globalThis.grZkSeat === 'object'", `${label}: the seat runs`);
  const files = await zkFiles(browser);
  for (const file of ['seat.css', 'seat.js', 'vendor/bb.js/index.js', 'vendor/pako/pako.esm.mjs'])
    assert(files.includes(ZK + file), `${label}: ${file} loads (${files.join(', ')})`);
}
// A seat kept from an earlier visit, written as seat.js keeps it (one record per browser profile).
const keepSeat = record => `new Promise((resolve, reject) => { const r = indexedDB.open('galactic-reach-testnet-seat', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onerror = () => reject(r.error);
  r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(${JSON.stringify(record)}, 'seat'); t.oncomplete = () => { r.result.close(); resolve(true); }; t.onerror = () => reject(t.error); }; })`;
(async()=>{
  const chrome = findChrome(); assert(chrome);
  const visitor = await launch(chrome), host = await launch(chrome), friend = await launch(chrome);
  try {
    // A game in this browser: a new one, resumed, and Learn to play.
    for (const [route, label] of [['/galactic-reach/?new=1', 'a new game in this browser'], ['/galactic-reach/', 'a resumed game'], ['/galactic-reach/?tutorial=1', 'Learn to play']]) {
      await visitor.navigate(origin + route);
      await noSeat(visitor, label);
    }
    // An account game played alone, and a shared table with a friend.
    await host.navigate(origin); await request(host, '/api/auth/dev', {name:'Seat host'});
    await friend.navigate(origin); await request(friend, '/api/auth/dev', {name:'Seat friend'});
    const alone = await request(host, '/api/tables', {game:'galactic-reach', name:'Alone'});
    await host.navigate(origin + alone.url);
    await wait(host, "document.querySelector('#table-sync')?.textContent==='Saved to your account'", 'the account game saved');
    await noSeat(host, 'an account game played alone');
    const shared = await request(host, '/api/tables', {game:'galactic-reach', name:'Shared', lobby:true});
    const lobby = await request(host, `/api/tables/${shared.id}/lobby`);
    await request(friend, `/api/tables/${shared.id}/lobby/join`, {invite: lobby.invite_url.split('/').pop()});
    await request(host, `/api/tables/${shared.id}/lobby/start`, {});
    await host.navigate(`${origin}/galactic-reach/?shared=${shared.id}`);
    await wait(host, "document.querySelector('.app-shell') && !document.querySelector('.app-shell').inert", 'the shared table is open');
    await noSeat(host, 'a shared table');

    // A browser with a seat kept from an earlier visit loads it, and the seat finds its record.
    await visitor.navigate(`${origin}/galactic-reach/`);
    await visitor.evaluate(keepSeat({log:['Kept from an earlier visit']}));
    await visitor.navigate(`${origin}/galactic-reach/`);
    await seatLoaded(visitor, 'a kept seat');
    await wait(visitor, "globalThis.grZkSeat.state?.log?.[0] === 'Kept from an earlier visit'", 'the seat resumes its kept record');
    // A return from Nido loads the seat, which takes its answer out of the address bar.
    const nido = await launch(chrome);
    try {
      await nido.navigate(`${origin}/galactic-reach/?nido_connect=cancelled`);
      await seatLoaded(nido, 'a return from Nido');
      await wait(nido, "location.search === ''", 'the seat clears Nido’s answer from the address');
      assert.deepEqual(nido.errors, []);
    } finally { nido.close(); }
    // A seat that did not download says so plainly; Try again reloads the page, which loads it.
    const offline = await launch(chrome);
    try {
      await offline.navigate(`${origin}/galactic-reach/`);
      await offline.evaluate(keepSeat({log:[]}));
      await offline.send('Network.enable');
      await offline.send('Network.setBlockedURLs', {urls:[`*${ZK}seat.js*`]});
      await offline.navigate(`${origin}/galactic-reach/`);
      await wait(offline, "document.querySelector('#chain-status').textContent.includes('did not download')", 'the seat says it did not download');
      assert.equal(await offline.evaluate("document.querySelector('#chain-status button').textContent"), 'Try again');
      assert.equal(await offline.evaluate('typeof globalThis.grZkSeat'), 'undefined');
      assert(await offline.evaluate("!document.documentElement.classList.contains('table-loading-on') && !!document.querySelector('.hex')"), 'the table still opens');
      await offline.send('Network.setBlockedURLs', {urls:[]});
      await offline.evaluate("setTimeout(() => document.querySelector('#chain-status button').click()), true");
      await seatLoaded(offline, 'trying again');
    } finally { offline.close(); }
    assert.deepEqual(visitor.errors, []); assert.deepEqual(host.errors, []); assert.deepEqual(friend.errors, []);
    console.log('ok - a new, resumed and Learn to play game in this browser, an account game alone and a shared table request nothing from the Testnet seat and keep no seat database; a kept seat and a return from Nido load it; a seat that did not download says so and loads when tried again');
  } finally { visitor.close(); host.close(); friend.close(); }
})().catch(error=>{console.error(error);process.exit(1);});
