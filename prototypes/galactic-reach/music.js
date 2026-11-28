/* Optional local audio preferences. This module never reads or changes game state. */
(function (host) {
  'use strict';
  const STORAGE_KEY = 'heirs-ad-astra-music-v1';
  function preferences(storage) {
    let value;
    try { value = JSON.parse(storage?.getItem(STORAGE_KEY)); } catch (_) {}
    if (!value || typeof value !== 'object') value = {};
    return {
      volume: typeof value.volume === 'number' && Number.isFinite(value.volume) ? Math.max(0, Math.min(1, value.volume)) : 0.3,
      muted: value.muted === true,
      track: typeof value.track === 'string' ? value.track : '',
    };
  }

  function createPlayer({ audio, tracks, storage, baseUrl, onChange = () => {} }) {
    if (!Array.isArray(tracks) || !tracks.length || tracks.some(t => !t.id || typeof t.title !== 'string' || !/^[a-z0-9-]+\.m4a$/.test(t.file))) throw new Error('Invalid music playlist');
    const saved = preferences(storage);
    let index = Math.max(0, tracks.findIndex(t => t.id === saved.track));
    let wanted = false, loading = false, error = '', generation = 0;
    audio.preload = 'none';
    audio.volume = saved.volume;
    audio.muted = saved.muted;
    const state = () => ({ index, track: tracks[index], playing: wanted, loading, error, volume: audio.volume, muted: audio.muted });
    const notify = () => onChange(state());
    const persist = () => {
      try { storage?.setItem(STORAGE_KEY, JSON.stringify({ volume: audio.volume, muted: audio.muted, track: tracks[index].id })); } catch (_) {}
    };
    function failed(message) {
      ++generation; wanted = false; loading = false; error = message;
      audio.pause(); notify();
    }
    async function play() {
      const request = ++generation;
      const retry = !!error || !!audio.error;
      wanted = true; loading = true; error = '';
      const url = new URL(tracks[index].file, baseUrl).href;
      if (audio.src !== url || retry) { audio.src = url; audio.load(); }
      persist(); notify();
      try {
        await audio.play();
        if (request === generation && wanted) { loading = false; notify(); }
        return true;
      } catch (cause) {
        if (request !== generation || !wanted) return false;
        failed(cause?.name === 'NotAllowedError' ? 'Choose Play to start the music.' : 'This track could not play. Try Next or press Play to retry.');
        return false;
      }
    }
    function pause() {
      ++generation; wanted = false; loading = false;
      audio.pause(); notify();
    }
    function select(next, autoplay = wanted) {
      if (!Number.isInteger(next)) return;
      pause();
      index = (next % tracks.length + tracks.length) % tracks.length;
      error = ''; persist(); notify();
      if (autoplay) void play();
    }
    audio.addEventListener('ended', () => { if (wanted) select(index + 1, true); });
    audio.addEventListener('playing', () => { if (wanted) { loading = false; notify(); } });
    audio.addEventListener('waiting', () => { if (wanted) { loading = true; notify(); } });
    audio.addEventListener('pause', () => {
      if (audio.paused && !audio.ended && !loading && wanted) { ++generation; wanted = false; notify(); }
    });
    audio.addEventListener('error', () => { if (audio.error) failed('This track could not load. Try Next or press Play to retry.'); });
    audio.addEventListener('volumechange', () => { persist(); notify(); });
    return {
      state, play, pause, select,
      toggle: () => wanted ? pause() : play(),
      next: () => select(index + 1),
      previous: () => select(index - 1),
      setVolume(value) {
        if (!Number.isFinite(value)) return;
        audio.volume = Math.max(0, Math.min(1, value));
        if (audio.volume > 0) audio.muted = false;
        persist(); notify();
      },
      toggleMute() { audio.muted = !audio.muted; persist(); notify(); },
    };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { createPlayer, preferences, STORAGE_KEY }; return; }
  const doc = host.document, launcher = doc?.getElementById('music-button'), dialog = doc?.getElementById('music-dialog');
  if (!launcher || !dialog) return;
  const get = id => doc.getElementById(id);
  const track = get('music-track'), play = get('music-play'), next = get('music-next'), previous = get('music-previous');
  const volume = get('music-volume'), level = get('music-level'), mute = get('music-mute'), status = get('music-status');
  let player = null, pending = null;
  function render(s) {
    track.value = String(s.index);
    play.textContent = s.playing ? 'Pause' : 'Play';
    play.setAttribute('aria-label', s.playing ? 'Pause music' : 'Play music');
    launcher.textContent = s.playing ? (s.muted || !s.volume ? 'Music: muted' : 'Music: on') : 'Music: off';
    volume.value = String(Math.round(s.volume * 100));
    volume.setAttribute('aria-valuetext', volume.value + ' percent');
    level.textContent = volume.value + '%';
    mute.textContent = s.muted ? 'Unmute' : 'Mute';
    mute.setAttribute('aria-pressed', String(s.muted));
    const message = s.error || (s.loading ? `Loading ${s.track.title}…` : s.playing ? `Playing ${s.track.title} · IOTO` : 'Music is paused. Choose Play to listen.');
    if (status.textContent !== message) status.textContent = message;
  }
  async function load() {
    if (player || pending) return pending;
    status.textContent = 'Loading the soundtrack…';
    pending = (async () => {
      try {
        const response = await host.fetch('/galactic-reach/music-playlist.json', { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error('Playlist unavailable');
        const playlist = await response.json();
        let storage;
        try { storage = host.localStorage; } catch (_) {}
        player = createPlayer({ audio: get('music-audio'), tracks: playlist.tracks, storage,
          baseUrl: new URL('/galactic-reach/music/', host.location.href).href, onChange: render });
        track.replaceChildren(...playlist.tracks.map((t, i) => {
          const option = doc.createElement('option'); option.value = String(i); option.textContent = `${i + 1}. ${t.title}`; return option;
        }));
        for (const control of [track, play, next, previous, volume, mute]) control.disabled = false;
        render(player.state());
      } catch (_) {
        status.textContent = 'The soundtrack is unavailable. Close and reopen Music to try again.';
      } finally { pending = null; }
    })();
    return pending;
  }
  launcher.addEventListener('click', () => { if (!dialog.open) dialog.showModal(); void load(); });
  get('music-close').addEventListener('click', () => dialog.close());
  play.addEventListener('click', () => void player?.toggle());
  previous.addEventListener('click', () => player?.previous());
  next.addEventListener('click', () => player?.next());
  track.addEventListener('change', () => player?.select(Number(track.value)));
  volume.addEventListener('input', () => player?.setVolume(Number(volume.value) / 100));
  mute.addEventListener('click', () => player?.toggleMute());
})(globalThis);
