const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sourceDir = path.join(__dirname, '../prototypes/galactic-reach');
const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : sourceDir;
const html = fs.readFileSync(path.join(targetDir, 'rulebook.html'), 'utf8');
const engine = fs.readFileSync(path.join(sourceDir, 'app.js'), 'utf8');
const format = engine.match(/const SAVE_FORMAT_VERSION = (\d+);/)[1];
const revision = engine.match(/const RULES_REVISION = (\d+);/)[1];
assert(html.includes(`<meta name="rules-version" content="galactic-reach/${format}.${revision}">`), 'Rulebook must match the live engine version');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
assert.equal(new Set(ids).size, ids.length, 'Section IDs must be unique');
for (const match of html.matchAll(/href="#([^"]+)"/g)) assert(ids.includes(match[1]), `Broken section: ${match[1]}`);
assert(!/<script\b/i.test(html), 'The rulebook is readable without running game code or accessing saves');
for (const match of html.matchAll(/href="([^"#]+)"/g)) assert(fs.existsSync(path.join(targetDir, match[1])), `Missing relative link: ${match[1]}`);
const game = fs.readFileSync(path.join(targetDir, 'index.html'), 'utf8');
assert(game.includes('href="rulebook.html"'), 'The game must link to its own rulebook');
for (const [file, page] of [['rulebook.html', html], ['index.html', game]]) assert(page.includes('<title>Heirs Ad Astra · '), `${file} must carry the game name Heirs Ad Astra`);
const changes = game.match(/<details[^>]*id="playtest-changes"[^>]*>([\s\S]*?)<\/details>/)?.[1];
assert(changes && changes.includes('<summary>') && changes.includes(`${format}.${revision}`), 'Preview must show a change summary for the current rules version');
for (const match of changes.matchAll(/href="rulebook\.html#([^"#]+)"/g)) assert(ids.includes(match[1]), `Broken preview rule link: ${match[1]}`);
assert(changes.includes('href="rulebook.html#'), 'Preview change summary must link its relevant rules');
for (const file of ['rulebook.html', 'rulebook.css']) assert.equal(fs.readFileSync(path.join(targetDir, file), 'utf8'), fs.readFileSync(path.join(sourceDir, file), 'utf8'), `Packaged ${file} must equal the reviewed source`);

// The one check that ties the printed prices, copies and names to the game's own. Other tests read
// them from the game, so a balance change needs only app.js and the rulebook.
const catalog = vm.runInNewContext(`${engine};createGalacticReach({catalog:true})`, {});
const { MARKET_CARDS, MARKET_TIERS, RESOURCES, RESOURCE_NAMES } = catalog;
const total = cost => RESOURCES.reduce((sum, resource) => sum + (cost[resource] || 0), 0);
function checkPrice(row, cost, name) {
  const words = RESOURCES.filter(resource => cost[resource]).map(resource => `${cost[resource]} ${RESOURCE_NAMES[resource]}`).join(', ');
  assert(row.includes(`aria-label="${words}"`), `${name}: the rulebook must print its price, ${words}`);
  // One symbol per unit, or from four on one symbol and its number (#card-corners); the pieces table repeats them all.
  for (const resource of RESOURCES) {
    const count = cost[resource] || 0, shown = row.split(`class="resource-symbol ${resource} `).length - 1;
    assert(shown === count || count > 3 && shown === 1 && row.includes(`<b class="corner-count">${count}</b>`), `${name}: the rulebook draws ${shown} ${resource} symbols for ${count}`);
  }
}
const designs = Object.entries(MARKET_CARDS);
for (const [key, card] of designs) {
  const row = html.match(new RegExp(`<tr data-card="${key}">[\\s\\S]*?</tr>`))?.[0];
  assert(row, `${card.name} (${key}) is missing from the rulebook's card tables`);
  assert(row.includes(`<td>${card.code}</td><th>${card.name}</th>`), `${key}: id and name`);
  checkPrice(row, card.cost, card.name);
  const needs = RESOURCES.filter(resource => card.cost[resource] > catalog.STARTING_LIMIT).map(resource => `${RESOURCE_NAMES[resource]} ${card.cost[resource]}`).join(', ');
  const cells = [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)].map(match => match[1]);
  assert.equal(cells.at(-2), needs || 'Starting limits', `${card.name}: the limits it needs`);
}
for (const [kind, military] of [['Normal', false], ['Military', true]]) {
  const count = designs.filter(([, card]) => Boolean(card.military) === military).length;
  assert(html.includes(`${kind}-deck market cards (${count} designs)`), `the rulebook must head its ${kind.toLowerCase()}-deck table with ${count} designs`);
}
const pieces = { settler: catalog.SHIP_STATS.settler.cost, explorer: catalog.SHIP_STATS.explorer.cost, fleet: catalog.SHIP_STATS.fleet.cost,
  colony: { biomass: catalog.COLONY_LIFE_COST }, harvester: catalog.STRUCTURES.harvester.cost, starbase: catalog.STRUCTURES.starbase.cost };
for (const [kind, cost] of Object.entries(pieces)) checkPrice(html.match(new RegExp(`<tr data-cost-kind="${kind}">[\\s\\S]*?</tr>`))[0], cost, kind);
// The market table: each row's name, price range, designs and copies.
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const copies = keys => keys.reduce((sum, key) => sum + catalog.marketCopies(key), 0);
const market = html.slice(html.indexOf('<h3 id="market-tiers">'));
assert(market.includes(`${designs.length} designs, ${copies(designs.map(([key]) => key))} cards in all`), 'the rulebook must count the market’s designs and cards');
const usual = MARKET_TIERS[0].copies;
assert(market.includes(`There are ${NUMBERS[usual]} copies of each design unless the table says otherwise.`), `most designs have ${usual} copies`);
for (const tier of MARKET_TIERS) {
  const row = market.match(new RegExp(`<tr><th>${tier.name}</th>[\\s\\S]*?</tr>`))?.[0];
  assert(row, `the market table has no row named ${tier.name}`);
  const keys = designs.filter(([key]) => catalog.marketTier(key) === tier.id).map(([key]) => key), prices = keys.map(key => total(MARKET_CARDS[key].cost));
  assert(row.includes(`<td>${Math.min(...prices)} to ${Math.max(...prices)}</td>`), `${tier.name}: total prices run from ${Math.min(...prices)} to ${Math.max(...prices)}`);
  assert(row.includes(`<td>${keys.length} (${copies(keys)}): `), `${tier.name}: ${keys.length} designs, ${copies(keys)} cards`);
  for (const key of keys) {
    const name = MARKET_CARDS[key].name, count = catalog.marketCopies(key), at = row.indexOf(name);
    assert(at > 0, `${tier.name} must list ${name}`);
    // A design with its own count says so in the brackets after it, or after the list it belongs to.
    if (count !== usual) assert.match(row.slice(at).match(/\(([^)]*)\)/)?.[1] || '', new RegExp(`\\b${NUMBERS[count] || count}\\b`), `${name}: ${count} copies`);
  }
}
console.log(`Rulebook verified: version ${format}.${revision}, anchors, navigation, prices, copies, and assets in ${targetDir}.`);
