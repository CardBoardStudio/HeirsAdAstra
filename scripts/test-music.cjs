// Playback races, opt-in loading, preferences and asset integrity; no game engine is involved.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createPlayer, preferences, STORAGE_KEY } = require('../prototypes/galactic-reach/music.js');
const { packageMusic } = require('./package-music.cjs');
const manifest = require('../prototypes/galactic-reach/music-playlist.json');

class Audio extends EventTarget {
  src = ''; volume = 1; muted = false; paused = true; ended = false; error = null; plays = 0; loads = 0;
  load() { this.loads++; this.error = null; this.ended = false; }
  play() { this.plays++; this.paused = false; return this.result || Promise.resolve(); }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
}
function setup(initial = {}) {
  const audio = new Audio(), store = new Map(Object.entries(initial));
  const storage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v) };
  const player = createPlayer({ audio, storage, tracks: manifest.tracks, baseUrl: 'https://example.test/galactic-reach/music/' });
  return { audio, store, storage, player };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('opening controls never starts or fetches audio; selecting while paused stays paused', () => {
  const { audio, player, store } = setup({ 'an-unrelated-game-save': 'untouched' });
  assert.equal(audio.src, ''); assert.equal(audio.loads, 0); assert.equal(audio.plays, 0);
  assert.equal(audio.preload, 'none'); assert.equal(player.state().playing, false);
  player.select(5); player.next(); player.previous();
  assert.equal(player.state().index, 5); assert.equal(audio.loads, 0); assert.equal(audio.plays, 0);
  assert.equal(store.get('an-unrelated-game-save'), 'untouched');
  assert.equal(store.size, 2); assert.ok(store.has(STORAGE_KEY));
});

test('a started playlist advances and loops, preserving playlist order', async () => {
  const { audio, player } = setup();
  await player.play(); assert.match(audio.src, /01-end-of-infinity\.m4a$/);
  audio.ended = true; audio.dispatchEvent(new Event('ended')); await tick();
  assert.equal(player.state().index, 1); assert.equal(player.state().playing, true);
  assert.match(audio.src, /02-giants\.m4a$/);
  player.select(12); await tick();
  audio.ended = true; audio.dispatchEvent(new Event('ended')); await tick();
  assert.equal(player.state().index, 0); assert.equal(player.state().playing, true);
  player.pause(); player.previous(); assert.equal(player.state().index, 12);
  assert.equal(player.state().playing, false);
});

test('volume, mute and track survive a reload, while playback still requires Play', async () => {
  const { player, audio, storage } = setup();
  player.setVolume(0.17); player.toggleMute(); player.select(7); await player.play();
  const nextAudio = new Audio();
  const reloaded = createPlayer({ audio: nextAudio, storage, tracks: manifest.tracks, baseUrl: 'https://example.test/music/' });
  assert.equal(reloaded.state().volume, 0.17); assert.equal(reloaded.state().muted, true);
  assert.equal(reloaded.state().index, 7); assert.equal(nextAudio.src, ''); assert.equal(nextAudio.plays, 0);
  player.setVolume(0.22); assert.equal(audio.muted, false);
  player.setVolume(2); assert.equal(audio.volume, 1);
  player.setVolume(-1); assert.equal(audio.volume, 0);
});

test('corrupt and blocked preference storage cannot prevent playback', async () => {
  assert.equal(preferences({ getItem: () => 'not json' }).volume, 0.3);
  assert.equal(preferences({ getItem: () => '{"volume":null}' }).volume, 0.3);
  const storage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const player = createPlayer({ audio: new Audio(), storage, tracks: manifest.tracks, baseUrl: 'https://example.test/' });
  assert.equal(await player.play(), true); player.setVolume(0.4); player.pause();
});

test('autoplay refusal is recoverable and does not skip tracks or leave Music on', async () => {
  const { audio, player } = setup();
  const refusal = new Error('gesture required'); refusal.name = 'NotAllowedError';
  audio.result = Promise.reject(refusal);
  assert.equal(await player.play(), false);
  assert.equal(player.state().playing, false); assert.equal(player.state().loading, false);
  assert.equal(player.state().index, 0); assert.match(player.state().error, /Choose Play/);
  audio.result = Promise.resolve(); await player.play();
  assert.equal(player.state().playing, true); assert.equal(player.state().error, '');
});

test('a stale Play rejection cannot stop the next track; pause cancels a pending Play', async () => {
  const { audio, player } = setup();
  let reject;
  audio.result = new Promise((_, r) => { reject = r; });
  const old = player.play(); audio.result = Promise.resolve(); player.next();
  reject(new Error('superseded')); await old; await tick();
  assert.equal(player.state().index, 1); assert.equal(player.state().playing, true); assert.equal(player.state().error, '');
  let resolve;
  audio.result = new Promise(r => { resolve = r; });
  const pending = player.play(); player.pause(); resolve(); await pending;
  assert.equal(player.state().playing, false); assert.equal(player.state().loading, false);
});

test('a broken stream stops cleanly and can be retried or skipped', async () => {
  const { audio, player } = setup(); await player.play();
  audio.error = { code: 2 }; audio.dispatchEvent(new Event('error'));
  assert.equal(player.state().playing, false); assert.match(player.state().error, /could not load/);
  player.next(); assert.equal(player.state().playing, false); await player.play();
  assert.equal(player.state().index, 1); assert.equal(player.state().error, '');
});

test('late pause and error events from a replaced stream cannot stop the current playing track', async () => {
  const { audio, player } = setup(); await player.play(); player.next(); await tick();
  audio.dispatchEvent(new Event('pause')); audio.dispatchEvent(new Event('error'));
  assert.equal(audio.paused, false); assert.equal(player.state().playing, true);
  assert.equal(player.state().error, ''); assert.equal(player.state().index, 1);
});

test('asset packaging verifies checksums, reuses valid files, and preserves them on a failed replacement', async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'music-assets-test-'));
  try {
    const source = path.join(temporary, 'source'), output = path.join(temporary, 'output');
    await fs.mkdir(source);
    const bytes = Buffer.from('a test audio payload');
    const track = { file: '01-test.m4a', bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    const playlist = { tracks: [track] };
    await fs.writeFile(path.join(source, track.file), bytes);
    assert.equal(await packageMusic(output, { source, playlist }), 1);
    await fs.rm(path.join(source, track.file));
    assert.equal(await packageMusic(output, { source, playlist }), 1);
    await fs.writeFile(path.join(source, track.file), 'corrupt');
    const changed = { tracks: [{ ...track, sha256: 'a'.repeat(64) }] };
    await assert.rejects(packageMusic(output, { source, playlist: changed }), /checksum mismatch/);
    assert.deepEqual(await fs.readFile(path.join(output, track.file)), bytes);
    assert.equal((await fs.readdir(output)).includes(track.file + '.part'), false);
    await assert.rejects(packageMusic(output, { source, playlist: { tracks: [{ ...track, file: '../outside.m4a' }] } }), /Invalid music asset/);
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
});
