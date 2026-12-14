// Pending IPC channels (PARALLEL-SCHEDULE-3 A5): channels typed in shared/ipc.ts before any lane builds them have a
// stub in electron/ipc/pending.ts that rejects with "Not available in this version of Kinetic."  This test checks that
// every stub rejects with that message, that the contract, the real handlers, and the stubs line up (no channel both
// pending and real, none missing, no stub outside the contract), and that no file under app/src calls a pending channel.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PENDING_HANDLERS, PENDING_MESSAGE } from '../electron/ipc/pending.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(APP, rel), 'utf8');
const PENDING = Object.keys(PENDING_HANDLERS);

/** Every "<namespace>.<method>" of the KineticNativeApi interface in shared/ipc.ts. */
function contractChannels() {
  const src = read('shared/ipc.ts');
  const start = src.indexOf('export interface KineticNativeApi {');
  assert.ok(start >= 0, 'KineticNativeApi not found in shared/ipc.ts');
  const end = src.indexOf('\n}\n', start);
  const lines = src.slice(start, end).split('\n');
  const out = [];
  let ns = null;
  for (const line of lines) {
    const n = /^ {2}(\w+): \{\s*$/.exec(line);
    if (n) {
      ns = n[1];
      continue;
    }
    if (/^ {2}\};?\s*$/.test(line)) {
      ns = null;
      continue;
    }
    const m = /^ {4}(\w+)\s*[(<]/.exec(line);
    if (ns && m) out.push(`${ns}.${m[1]}`);
  }
  return out;
}

/**
 * Every channel key in the real handler files (electron/ipc/*.ts except pending.ts, electron/updater.ts): a quoted key
 * ('ns.method': ...), or a computed key of a channel-name constant in the same file ([CH.tuners]: ... with
 * const CH = { tuners: 'pedroAutoTune.tuners', ... }, as electron/ipc/pedroAutoTune.ts writes them).
 */
function realChannels() {
  const files = readdirSync(path.join(APP, 'electron/ipc'))
    .filter((f) => f.endsWith('.ts') && f !== 'pending.ts')
    .map((f) => `electron/ipc/${f}`);
  files.push('electron/updater.ts');
  const out = new Set();
  for (const f of files) {
    const text = read(f);
    for (const m of text.matchAll(/^\s*'(\w+\.\w+)'\s*:/gm)) out.add(m[1]);
    const names = new Map();
    for (const c of text.matchAll(/^const (\w+) = \{([\s\S]*?)\n\}/gm)) {
      for (const e of c[2].matchAll(/^\s*(\w+):\s*'(\w+\.\w+)',?\s*$/gm)) names.set(`${c[1]}.${e[1]}`, e[2]);
    }
    for (const m of text.matchAll(/^\s*\[(\w+\.\w+)\]\s*:/gm)) if (names.has(m[1])) out.add(names.get(m[1]));
  }
  return out;
}

test('every pending channel rejects with the pending message', async () => {
  assert.ok(PENDING.length > 0);
  assert.equal(PENDING_MESSAGE, 'Not available in this version of Kinetic.');
  for (const ch of PENDING) {
    await assert.rejects(Promise.resolve().then(() => PENDING_HANDLERS[ch]('x', 1)), (e) => e instanceof Error && e.message === PENDING_MESSAGE, ch);
  }
});

test('pending channels are two-level names of the contract', () => {
  const contract = new Set(contractChannels());
  for (const ch of PENDING) {
    assert.match(ch, /^\w+\.\w+$/, `${ch} is not "<namespace>.<method>"`);
    assert.ok(contract.has(ch), `${ch} is pending but not in KineticNativeApi`);
  }
});

test('no channel is both pending and real, and every contract channel has exactly one source', () => {
  const contract = contractChannels();
  const real = realChannels();
  const both = PENDING.filter((ch) => real.has(ch));
  assert.deepEqual(both, [], `pending and real at once: ${both.join(', ')}`);
  const missing = contract.filter((ch) => !real.has(ch) && !PENDING.includes(ch));
  assert.deepEqual(missing, [], `contract channels with no handler found: ${missing.join(', ')}`);
  assert.ok(contract.length > 100, `parsed only ${contract.length} contract channels`);
});

test('the pedroAutoTune channels are built (item 10 S41): real handlers, no stubs, and the spread line in index.ts', () => {
  const channels = ['tuners', 'start', 'confirm', 'inputs', 'stopOpMode', 'abort', 'state'].map((m) => `pedroAutoTune.${m}`);
  const real = realChannels();
  for (const ch of channels) {
    assert.ok(real.has(ch), `${ch} has no real handler`);
    assert.ok(!PENDING.includes(ch), `${ch} is still pending`);
  }
  assert.deepEqual(contractChannels().filter((ch) => ch.startsWith('pedroAutoTune.')).sort(), [...channels].sort());
  const index = read('electron/ipc/index.ts');
  assert.match(index, /^\s*\.\.\.pedroAutoTuneHandlers,/m);
  assert.match(index, /import \{ pedroAutoTuneHandlers \} from '\.\/pedroAutoTune';/);
  assert.ok(!/pedroAutoTune/.test(read('electron/ipc/pending.ts')), 'pending.ts still names pedroAutoTune');
});

test('the A5 channel names stay as listed for the later lanes', () => {
  // lanes/S3W1/s0.md "IPC names for later lanes" lists these; a lane that builds one removes it from PENDING_HANDLERS.
  const contract = contractChannels();
  for (const ch of ['stats.eventsKeyStatus', 'stats.eventsKeySet', 'stats.eventsKeyRemove', 'fs.writeTemp', 'tools.findAdvantageScope', 'recorderVideo.append']) {
    assert.ok(contract.includes(ch), `${ch} missing from the contract`);
  }
  // CF-1 (PS3-AMENDMENT §6): the powerSaveBlocker stub that lane solo-wake builds.
  for (const ch of ['powerSaveBlocker.start', 'powerSaveBlocker.stop', 'powerSaveBlocker.isStarted']) {
    assert.ok(contract.includes(ch), `${ch} missing from the contract`);
  }
  // Never a getter for the FTC Events API key: the only key channels are status, set, and remove.
  const keyChannels = contract.filter((ch) => ch.startsWith('stats.') && /key/i.test(ch));
  assert.deepEqual(keyChannels.sort(), ['stats.eventsKeyRemove', 'stats.eventsKeySet', 'stats.eventsKeyStatus']);
  // The namespace of electron/ipc/files.ts is fs, and video sidecars are recorderVideo, never inside recorder.
  assert.ok(!contract.some((ch) => ch.startsWith('files.')), 'no files namespace');
  const videoInRecorder = contract.filter((ch) => /^recorder\.\w*(video|frame|sidecar)/i.test(ch));
  assert.deepEqual(videoInRecorder, [], 'video sidecar methods belong in recorderVideo');
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

/**
 * A call of channel ch in source text: native.<ns>.<method>(...), a namespace held in a variable of the same name
 * (`const { cad } = native`), or the raw channel string.
 */
function callPattern(ch) {
  const [ns, method] = ch.split('.');
  return new RegExp(`(?<![\\w$])${ns}\\??\\.${method}\\b|['"\`]${ns}\\.${method}['"\`]`);
}

test('the call pattern finds the ways a page reaches a channel', () => {
  assert.ok(callPattern('cad.import').test('await native.cad.import(path, opts)'));
  assert.ok(callPattern('stats.fetch').test('const { stats } = native;\nstats.fetch(req)'));
  assert.ok(callPattern('template.info').test("bridge.invoke('template.info')"));
  assert.ok(!callPattern('cad.import').test('mycad.import()'));
  assert.ok(!callPattern('stats.fetch').test('native.stats.fetchAll()'));
});

test('no file under app/src calls a pending channel', () => {
  const hits = [];
  const patterns = PENDING.map((ch) => [ch, callPattern(ch)]);
  for (const file of walk(path.join(APP, 'src'))) {
    const text = readFileSync(file, 'utf8');
    for (const [ch, call] of patterns) if (call.test(text)) hits.push(`${path.relative(APP, file)}: ${ch}`);
  }
  assert.deepEqual(hits, [], `app/src calls pending channels:\n${hits.join('\n')}`);
});
