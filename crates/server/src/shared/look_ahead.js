// Hard bots at shared tables look ahead here, beside the server, in Node: the tables' own engine is
// far too slow for it, and every table waits for that engine (look_ahead.rs, docs/shared-tables.md).
// One JSON message per line. In: the engine of some rules, once, then positions to think about.
// Out: the action to take instead of the bot's usual step, or null. Several positions take turns,
// one play-out each, so one table never holds up another.
'use strict';
const engines = new Map(), jobs = [];
let running = false;
// Playing the tables comes first when the machine is busy.
try { require('node:os').setPriority(10); } catch { /* it thinks at the usual priority */ }

const REUSES = 2000; // an engine remembers battles it worked out; a new one now and then keeps that small
function engine({ app, adapter }) {
  // The sources are browser scripts: `module` and `document` are absent, so they only define their function.
  const createAdapter = new Function('module', `${adapter}\nreturn createGalacticAdapter;`)();
  return new Function('module', 'document', 'createGalacticAdapter', `${app}\nreturn createGalacticReach;`)(undefined, undefined, createAdapter);
}
function answer(job, action, error) {
  process.stdout.write(`${JSON.stringify({ id: job.id, action: action ?? null, ...(error ? { error: String(error) } : {}) })}\n`);
}
function start(job) {
  const known = engines.get(job.rules);
  if (!known) throw new Error(`No engine for ${job.rules}`);
  if (!known.create || ++known.uses > REUSES) { known.create = engine(known); known.uses = 1; }
  const game = known.create({
    ...job.table, headless: true, browserPolicy: true, rivalsLookAhead: true, resume: JSON.parse(job.snapshot),
    random: () => { throw new Error('Looking ahead used the dice of the table.'); }
  });
  // Rules kept from before bots looked ahead have no search: no better action, and no error.
  return game.lookSearch ? game.lookSearch(job.seat, job.profile) : [].values();
}
function think() {
  const job = jobs.shift();
  if (!job) { running = false; return; }
  try {
    job.search ||= start(job);
    const step = job.search.next();
    if (step.done) answer(job, step.value);
    else if (Date.now() >= job.until) answer(job, null, 'out of time');
    else jobs.push(job);
  } catch (error) { answer(job, null, error); }
  setImmediate(think);
}
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.app) { engines.set(message.rules, message); return; }
  message.until = Date.now() + message.budget;
  jobs.push(message);
  if (!running) { running = true; setImmediate(think); }
}).on('close', () => process.exit(0));
