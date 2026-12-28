// Release tooling (docs/release.md): entry parsing, archive integrity, and one
// full cut of two change PRs into a single release in a scratch clone.
'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { parseEntry, cloneAfter, html, nextRelease } = require('./release.cjs');

const root = path.join(__dirname, '..');

// Entries.
const entry = parseEntry('a.md', '---\ncompat: breaking\ntitle: Harbors\npr: 57\n---\nA **Fleet** heals. [Combat](rulebook.html#combat).\n');
assert.deepEqual(entry, { name: 'a.md', compat: 'breaking', title: 'Harbors', pr: '57', body: 'A **Fleet** heals. [Combat](rulebook.html#combat).' });
assert.throws(() => parseEntry('b.md', '---\ncompat: maybe\ntitle: X\n---\n'), /compat must be safe or breaking/);
assert.throws(() => parseEntry('c.md', 'no front matter'), /front matter/);
assert.equal(html('A **Fleet** <b> [Combat](../prototypes/galactic-reach/rulebook.html#combat)'),
  'A <strong>Fleet</strong> &lt;b&gt; <a href="rulebook.html#combat">Combat</a>');
assert.equal(cloneAfter('a "x/1"\nb\n', /"x\/1"/, l => l.replace('x/1', 'x/2')), 'a "x/1"\na "x/2"\nb\n');
assert.equal(cloneAfter('a "x/1"\na "x/2"\n', /"x\/1"/, l => l.replace('x/1', 'x/2')), 'a "x/1"\na "x/2"\n', 'idempotent');

// Published experiment identifiers are never reused by the next stable cut.
assert.deepEqual(nextRelease({save:34,rev:39}, n=>[35,36].includes(n)),{save:37,rev:42});
assert.deepEqual(nextRelease({save:37,rev:42}, ()=>false),{save:38,rev:43});

// Every archive the cut wrote still has its published bytes.
const hashes = path.join(root, 'scripts/archive-hashes');
for (const name of fs.existsSync(hashes) ? fs.readdirSync(hashes) : []) {
  for (const [rel, hash] of Object.entries(JSON.parse(fs.readFileSync(path.join(hashes, name), 'utf8')))) {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex'), hash, `${rel} must stay the released file`);
  }
}

// Worked example: two change PRs merge to main, one cut, one version bump.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gr-release-'));
try {
 for (const reservePreviews of [false,true]) {
  const repo = path.join(tmp, reservePreviews ? 'reserved-repo' : 'repo');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  const release = (...args) => execFileSync(process.execPath, [path.join(repo, 'scripts/release.cjs'), ...args], { cwd: repo, encoding: 'utf8' });
  execFileSync('git', ['clone', '--quiet', '--no-local', root, repo]);
  // The fixture owns its main/stable branches, regardless of the caller's
  // checkout (including CI running directly on stable or a detached tag).
  git('checkout', '--quiet', '-B', 'main');
  // Bring this checkout's (possibly uncommitted) tooling into the clone.
  const local = execFileSync('git', ['ls-files', '-m', '-o', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const rel of local) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    if (fs.existsSync(path.join(root, rel))) fs.copyFileSync(path.join(root, rel), path.join(repo, rel));
  }
  // The worked example starts at a released baseline. Real pending entries in
  // the checkout must not change this fixture's dev revision or release notes.
  for (const name of fs.readdirSync(path.join(repo, 'changes'))) {
    if ((name.endsWith('.md') && name !== 'README.md') || name === 'dev-revision.txt') fs.unlinkSync(path.join(repo, 'changes', name));
  }
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@e', 'commit', '--quiet', '--allow-empty', '-m', 'tooling');
  git('branch', '--force', 'stable');
  const app = () => fs.readFileSync(path.join(repo, 'prototypes/galactic-reach/app.js'), 'utf8');
  const from = /SAVE_FORMAT_VERSION = (\d+);[\s\S]*?RULES_REVISION = (\d+);/.exec(app()).slice(1).map(Number);
  const add = (name, compat, title) => fs.writeFileSync(path.join(repo, 'changes', name), `---\ncompat: ${compat}\ntitle: ${title}\n---\n${title} body. [Movement](rulebook.html#movement).\n`);
  fs.mkdirSync(path.join(repo, 'changes'), { recursive: true });
  const reserved = [];
  if(reservePreviews)for(const offset of [1,2]) {
    const rel=`crates/galactic-reach/rules/v${from[0]+offset}-app.js`;
    const bytes=app().replace(`SAVE_FORMAT_VERSION = ${from[0]};`,`SAVE_FORMAT_VERSION = ${from[0]+offset};`).replace(`RULES_REVISION = ${from[1]};`,`RULES_REVISION = ${from[1]+offset};`);
    fs.writeFileSync(path.join(repo,rel),bytes);reserved.push([rel,bytes]);
  }
  add('wider-hexes.md', 'safe', 'Wider hexes');
  add('harbors.md', 'breaking', 'Harbors refit Fleets');
  assert.match(release('status', '--released', 'stable'), new RegExp(`\\+dev\\.1`));
  assert.throws(() => release('cut', '--released', 'stable'), /--name/);
  release('cut', '--released', 'stable', '--name', 'Harbor playtest');
  const delta=reservePreviews?3:1;
  const to = [from[0] + delta, from[1] + delta];
  for(const [rel,bytes] of reserved)assert.equal(fs.readFileSync(path.join(repo,rel),'utf8'),bytes,'A cut must not overwrite an already-published preview engine');
  assert.match(app(), new RegExp(`SAVE_FORMAT_VERSION = ${to[0]};[\\s\\S]*RULES_REVISION = ${to[1]};`), 'one bump for the batch');
  const tutorial = fs.readFileSync(path.join(repo, 'prototypes/galactic-reach/tutorial.js'), 'utf8');
  assert.ok(tutorial.includes(`const RULES = 'galactic-reach/${to.join('.')}';`), 'the tutorial follows the released engine version');
  const archived = path.join(repo, `crates/galactic-reach/rules/v${from[0]}-app.js`);
  assert.equal(fs.readFileSync(archived, 'utf8'), git('show', 'stable:prototypes/galactic-reach/app.js'), 'the released engine, byte for byte');
  const archivedStyles = fs.readFileSync(path.join(repo, `crates/galactic-reach/rules/v${from[0]}-styles.css`), 'utf8');
  assert.doesNotMatch(archivedStyles, /@import/, 'the archived styles.css needs no second file');
  assert(archivedStyles.includes(git('show', 'stable:prototypes/galactic-reach/palette.css').trim()), 'the archived styles.css keeps the released palette inline');
  const lib = fs.readFileSync(path.join(repo, 'crates/galactic-reach/src/lib.rs'), 'utf8');
  assert.match(lib, new RegExp(`pub const RULES: &str = "galactic-reach/${to.join('.')}";`));
  const shared = /SHARED_RULES: \[&str; (\d+)\] = \[\n([\s\S]*?)\n\];/.exec(lib);
  assert.equal(shared[2].split('\n').filter(l => l.includes(`"galactic-reach/${from.join('.')}"`)).length, 1, 'shared tables keep the old revision once');
  assert.equal(Number(shared[1]), shared[2].split('\n').length, 'SHARED_RULES length matches');
  assert.match(lib, new RegExp(`"galactic-reach/${from.join('.')}" => include_str!\\("\\.\\./rules/v${from[0]}-app\\.js"\\)`));
  const undoRules = () => {
    const service = fs.readFileSync(path.join(repo, 'crates/server/src/shared/mod.rs'), 'utf8');
    const gate = /if matches!\(\n\s*self\.table\.rules\.split\('\+'\)\.next\(\)\.unwrap_or_default\(\),\n([\s\S]*?)\n\s*\) \{/.exec(service);
    assert(gate, 'the shared human-turn Undo gate is present');
    return [...gate[1].matchAll(/"(galactic-reach\/\d+\.\d+)"/g)].map(m => m[1]);
  };
  assert(undoRules().includes(`galactic-reach/${from.join('.')}`), 'archived tables keep human-turn Undo');
  assert(undoRules().includes(`galactic-reach/${to.join('.')}`), 'new stable and dev tables retain human-turn Undo after a cut');
  const notes = fs.readFileSync(path.join(repo, 'docs/releases.md'), 'utf8');
  assert.match(notes, new RegExp(`## ${to.join('.')} · Harbor playtest`));
  assert.match(notes, /- \*\*Harbors refit Fleets\*\* \(rules change\)/);
  assert.match(notes, /- \*\*Wider hexes\*\*:/);
  const page = fs.readFileSync(path.join(repo, 'prototypes/galactic-reach/index.html'), 'utf8');
  assert.match(page, /<!-- release:summary -->\d+\.\d+ Harbor: Harbors refit Fleets<!-- \/release:summary -->/);
  assert.match(page, new RegExp(`<a href="rules/${from.join('.')}/">Continue a ${from.join('.')} game</a>`));
  assert.equal((page.match(/>Continue a \d+\.\d+ game</g) || []).length, 3, 'the panel links the last three older versions');
  assert.deepEqual(fs.readdirSync(path.join(repo, 'changes')).filter(n => n !== 'README.md'), [], 'entries are consumed');
  // Resume an existing cycle whose legacy marker used a different Git abbreviation.
  const fullMarker = `<!-- release after ${git('rev-parse', 'stable').trim()} -->`;
  assert.ok(notes.includes(fullMarker), 'a new release records the full stable commit');
  const legacyLength = reservePreviews ? 9 : 7;
  const legacyMarker = fullMarker.replace(/[0-9a-f]{40}/, sha => sha.slice(0, legacyLength));
  fs.writeFileSync(path.join(repo, 'docs/releases.md'), notes.replace(fullMarker, legacyMarker));
  git('config', 'core.abbrev', reservePreviews ? '7' : '9');
  git('-c', 'user.name=t', '-c', 'user.email=t@e', 'tag', '-a', 'prior-release', 'stable', '-m', 'Previous release');
  // A change merged after the cut joins the same release without a second bump.
  git('-c', 'user.name=t', '-c', 'user.email=t@e', 'commit', '--quiet', '-am', 'cut', '--allow-empty');
  add('late-fix.md', 'breaking', 'Late fix');
  release('cut', '--released', 'prior-release');
  assert.match(app(), new RegExp(`SAVE_FORMAT_VERSION = ${to[0]};`), 'still one bump');
  assert.match(release('status', '--released', 'stable'), /\+dev\.1\n/, 'cutting the notes keeps the live dev revision');
  const recutNotes = fs.readFileSync(path.join(repo, 'docs/releases.md'), 'utf8');
  assert.equal((recutNotes.match(new RegExp(`^## ${to.join('.')} `, 'gm')) || []).length, 1, 'one section for the release');
  assert.ok(recutNotes.includes(fullMarker), 'a recut canonicalizes the legacy commit marker');
  assert.match(fs.readFileSync(path.join(repo, 'prototypes/galactic-reach/index.html'), 'utf8'), /Harbors refit Fleets[\s\S]*Late fix/);
  assert.throws(() => release('cut', '--released', 'stable'), /nothing new/);
  if (!reservePreviews) {
    add('last-fix.md', 'breaking', 'Last fix');
    assert.match(release('status', '--released', 'stable'), /\+dev\.2\n/, 'the next rules change advances past the prior cut');
    release('cut', '--released', 'stable');
    assert.match(release('status', '--released', 'stable'), /\+dev\.2\n/, 'the next cut keeps the advanced dev revision');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@e', 'commit', '--quiet', '-m', 'finish release');
    git('branch', '--force', 'stable');
    add('next-cycle.md', 'breaking', 'Next cycle');
    release('cut', '--released', 'stable', '--name', 'Next playtest');
    assert.match(release('status', '--released', 'stable'), /\+dev\.0\n/, 'a new base version resets the dev counter');
    assert(undoRules().includes(`galactic-reach/${to.join('.')}`), 'a second release keeps the first archive undoable');
    assert(undoRules().includes(`galactic-reach/${to[0]+1}.${to[1]+1}`), 'human-turn Undo survives a second release cycle');
  }
 }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('Release tooling: entries, archives and a two-PR cut verified.');
