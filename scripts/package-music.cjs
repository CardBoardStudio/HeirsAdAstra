// Package the separately hosted soundtrack without adding large binaries to Git.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createWriteStream } = require('node:fs');
const manifest = require('../prototypes/galactic-reach/music-playlist.json');

async function valid(file, track) {
  try {
    const bytes = await fs.readFile(file);
    return bytes.length === track.bytes && crypto.createHash('sha256').update(bytes).digest('hex') === track.sha256;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function packageMusic(destination, { source = process.env.MUSIC_SOURCE_DIR, playlist = manifest } = {}) {
  await fs.mkdir(destination, { recursive: true });
  for (const track of playlist.tracks) {
    if (!/^[a-z0-9-]+\.m4a$/.test(track.file) || !/^[a-f0-9]{64}$/.test(track.sha256)) throw new Error('Invalid music asset manifest');
    const file = path.join(destination, track.file);
    if (await valid(file, track)) continue;
    const temporary = file + '.part';
    try {
      if (source) {
        await fs.copyFile(path.join(source, track.file), temporary);
      } else {
        const url = new URL(track.file, playlist.assetBaseUrl);
        if (url.protocol !== 'https:') throw new Error('Music asset URL must use HTTPS');
        const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
        if (!response.ok) throw new Error(`Music asset ${track.file}: HTTP ${response.status}`);
        await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
      }
      if (!await valid(temporary, track)) throw new Error(`Music checksum mismatch: ${track.file}`);
      await fs.rename(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
  return playlist.tracks.length;
}

if (require.main === module) {
  packageMusic(path.resolve(process.argv[2] || 'dist/galactic-reach/music'))
    .then(count => console.log(`Packaged ${count} verified music tracks.`))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { packageMusic, valid };
