# Background music assets

The game menu's Music dialog plays the 13 IOTO recordings in `prototypes/galactic-reach/music-playlist.json`. It fetches no audio before Play. Playback loops in playlist order; volume, mute and selection live only in the browser's `heirs-ad-astra-music-v1` preference. A page reload waits for Play again. No game state, random stream, replay or engine is involved.

The manifest retains artist and original recording links. Credits appear in the player. These recordings are separate from the CC0 card art; no open reuse license is asserted.

Audio is stored as versioned GitHub release assets, keeping the 62 MB soundtrack out of source history. The manifest pins every file's size and SHA-256. `scripts/package-music.cjs` downloads and verifies them into `dist/galactic-reach/music/`; it fails on an unavailable or mismatched asset. Already verified files are reused. Docker uses a separate Node music stage and copies its verified output into the same directory. The browser streams the files from its own host.

For an offline build, set `MUSIC_SOURCE_DIR` to a folder containing the manifest's filenames. The same checksum checks apply. To package just the soundtrack:

```sh
node scripts/package-music.cjs dist/galactic-reach/music
node scripts/test-music.cjs
```

To replace recordings, publish a new versioned asset bundle and update the manifest; retain older bundles. Keep original credits, record permission for the new selection, and verify playback and byte-range requests from the built game. Do not add audio binaries to Git or weaken the large-file guard.
