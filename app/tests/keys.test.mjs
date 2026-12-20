// The main process's named key store (FRC plan P14; app/electron/lib/keys.ts): keys are encrypted at rest, a key never
// reaches the renderer (no renderer import, no IPC getter, no localStorage), session-only keys are never written, and
// bad input is refused.  A fake safeStorage and a temporary folder.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEY_NAMES, KEYS_FORMAT, KeyStore } from '../electron/lib/keys.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const SECRET = 'tba-SECRET-0123456789abcdef';

/** A stand-in for safeStorage: reversible, but the text is never readable on disk. */
function fakeCrypto({ available = true } = {}) {
  return {
    available,
    isEncryptionAvailable() {
      return this.available;
    },
    encryptString: (s) => Buffer.from([...Buffer.from(s, 'utf8')].map((b) => b ^ 0x5a)),
    decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString('utf8'),
  };
}
function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-keys-'));
  return { dir, file: path.join(dir, 'keys.json') };
}

test('a key is stored encrypted, read back by the main process, and its status never holds it', async (t) => {
  const { dir, file } = tmpFile();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new KeyStore({ file, crypto: fakeCrypto() });
  assert.deepEqual(await store.status('tba'), { stored: false, encrypted: true });
  const st = await store.set('tba', `  ${SECRET}  `);
  assert.deepEqual(st, { stored: true, encrypted: true });
  assert.ok(!JSON.stringify(st).includes(SECRET));
  assert.deepEqual(await store.read('tba'), { secret: SECRET });
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes(SECRET), 'the key is not readable in keys.json');
  assert.ok(!raw.includes('SECRET'));
  assert.equal(JSON.parse(raw).format, KEYS_FORMAT);
});

test('a username is kept with its key and shown in the status ("Signed in as")', async (t) => {
  const { dir, file } = tmpFile();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new KeyStore({ file, crypto: fakeCrypto() });
  assert.deepEqual(await store.set('frcEvents', 'abc-key', 'scout1'), { stored: true, user: 'scout1', encrypted: true });
  assert.deepEqual(await store.read('frcEvents'), { user: 'scout1', secret: 'abc-key' });
  // a second store on the same file (the next app start) reads the same keys
  const again = new KeyStore({ file, crypto: fakeCrypto() });
  assert.deepEqual(await again.status('frcEvents'), { stored: true, user: 'scout1', encrypted: true });
  assert.deepEqual(await again.status('tba'), { stored: false, encrypted: true });
});

test('remove deletes the key and its username', async (t) => {
  const { dir, file } = tmpFile();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new KeyStore({ file, crypto: fakeCrypto() });
  await store.set('nexus', 'n-key');
  await store.set('tba', 't-key');
  assert.deepEqual(await store.remove('nexus'), { stored: false, encrypted: true });
  assert.equal(await store.read('nexus'), null);
  assert.deepEqual(await store.read('tba'), { secret: 't-key' });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).keys), ['tba']);
});

test('without encryption a key is kept for this session only and never written', async (t) => {
  const { dir, file } = tmpFile();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new KeyStore({ file, crypto: fakeCrypto({ available: false }) });
  assert.deepEqual(await store.set('ftcEvents', 'k1', 'me'), { stored: true, user: 'me', encrypted: false });
  assert.deepEqual(await store.read('ftcEvents'), { user: 'me', secret: 'k1' });
  assert.equal(fs.existsSync(file), false, 'nothing is written');
  assert.deepEqual(await new KeyStore({ file, crypto: fakeCrypto({ available: false }) }).status('ftcEvents'), { stored: false, encrypted: false }, 'gone after a restart');
  assert.deepEqual(await store.remove('ftcEvents'), { stored: false, encrypted: false });
});

test('a key encrypted elsewhere, or a damaged file, reads as no key', async (t) => {
  const { dir, file } = tmpFile();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, JSON.stringify({ format: KEYS_FORMAT, keys: { tba: Buffer.from('not ours').toString('base64'), bogus: 'x' } }));
  const store = new KeyStore({ file, crypto: fakeCrypto() });
  assert.equal(await store.read('tba'), null);
  assert.deepEqual(await store.status('tba'), { stored: false, encrypted: true });
  fs.writeFileSync(file, '{broken');
  assert.equal(await store.read('tba'), null);
  await store.set('tba', 'fresh');
  assert.deepEqual(await store.read('tba'), { secret: 'fresh' }, 'the next set rewrites the file');
});

test('unknown names, empty, multiline, and huge keys are refused', async (t) => {
  const { dir, file } = tmpFile();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new KeyStore({ file, crypto: fakeCrypto() });
  await assert.rejects(store.set('github', 'x'), /Unknown key name/);
  await assert.rejects(store.read('github'), /Unknown key name/);
  await assert.rejects(store.set('tba', '   '), /Type the key first/);
  await assert.rejects(store.set('tba', 'a\nb'), /one line/);
  await assert.rejects(store.set('tba', 'x'.repeat(600)), /too long/);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual([...KEY_NAMES], ['ftcEvents', 'tba', 'frcEvents', 'nexus']);
});

test('writes made together all land (one after another)', async (t) => {
  const { dir, file } = tmpFile();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new KeyStore({ file, crypto: fakeCrypto() });
  await Promise.all([store.set('tba', 'a'), store.set('nexus', 'b'), store.set('frcEvents', 'c', 'u'), store.set('ftcEvents', 'd', 'v')]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).keys).sort(), ['frcEvents', 'ftcEvents', 'nexus', 'tba']);
});

// ---------------------------------------------------------------------------------------------- never in the renderer

function filesUnder(dir, re, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) filesUnder(p, re, out);
    else if (re.test(e.name)) out.push(p);
  }
  return out;
}

test('the renderer bundle never imports the key store, and the renderer never puts a key in localStorage', () => {
  const sources = [...filesUnder(path.join(APP, 'src'), /\.(?:tsx?|mjs|js)$/), ...filesUnder(path.join(APP, 'shared'), /\.(?:tsx?|mjs|js)$/)];
  assert.ok(sources.length > 100);
  for (const f of sources) {
    const text = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /electron\/lib\/keys(?:\.ts)?['"]/, `${path.relative(APP, f)} imports the key store`);
    assert.doesNotMatch(text, /localStorage\.setItem\([^)]*(?:apiKey|ApiKey|authKey|AuthKey|eventsKey)/, `${path.relative(APP, f)} puts a key in localStorage`);
  }
});

test('the IPC contract has no way to read a key back (status only)', () => {
  const ipc = fs.readFileSync(path.join(APP, 'shared', 'ipc.ts'), 'utf8');
  assert.doesNotMatch(ipc, /\b(?:get|read|reveal|export)\w*Key\w*\s*\(/i, 'no key getter in shared/ipc.ts');
  // the key methods that exist return a status, never a string
  for (const m of ipc.matchAll(/\b(\w*[Kk]ey\w*)\(([^)]*)\):\s*Promise<([^>]+)>/g)) {
    assert.match(m[3], /Status/, `${m[1]} returns ${m[3]}`);
  }
  const preload = fs.readFileSync(path.join(APP, 'electron', 'preload.ts'), 'utf8');
  assert.doesNotMatch(preload, /keys(?:\.ts)?['"]/, 'the preload does not load the key store');
});
