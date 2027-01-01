// EXPERIMENT: checks the parts of mac-swap.mjs that need no Mac (signature, cut zip, rename rollback), on any system.
// The Mac tools are faked: "ditto" writes a folder, "plutil" reads from it.
//   node scripts/mac-swap.selfcheck.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { swap } from './mac-swap.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-swap-check-'));
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pub = path.join(root, 'pub.pem');
fs.writeFileSync(pub, publicKey.export({ type: 'spki', format: 'pem' }));

const fake = (cmd, args) => {
  if (cmd === 'ditto') {
    const app = path.join(args[3], 'Kinetic.app', 'Contents');
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(app, 'Info.plist'), '');
    fs.writeFileSync(path.join(app, 'version'), '2.0.0');
  }
  if (cmd === 'plutil') return args[1] === 'CFBundleIdentifier' ? 'org.ftc.kinetic' : '2.0.0';
  if (cmd === 'xattr') throw new Error('no attribute');
  return '';
};

const data = Buffer.from('a zip, as far as this check cares');
const good = crypto.sign(null, data, privateKey);
const cases = [
  { name: 'good', ok: true },
  { name: 'cut zip', zip: data.subarray(0, 10), failedAt: 'check Ed25519 signature' },
  { name: 'wrong signature', sig: crypto.sign(null, data, crypto.generateKeyPairSync('ed25519').privateKey), failedAt: 'check Ed25519 signature' },
  { name: 'wrong version', version: '3.0.0', failedAt: 'check bundle id and version' },
  { name: 'second rename fails', failSecondRename: true, failedAt: 'rename new app into place' },
];
try {
  for (const c of cases) {
    const dir = path.join(root, c.name);
    const target = path.join(dir, 'Kinetic.app');
    fs.mkdirSync(path.join(target, 'Contents'), { recursive: true });
    fs.writeFileSync(path.join(target, 'Contents', 'version'), '1.0.0');
    fs.writeFileSync(path.join(dir, 'in.zip'), c.zip ?? data);
    fs.writeFileSync(path.join(dir, 'in.sig'), c.sig ?? good);
    const out = path.join(dir, 'result.jsonl');
    const ok = await swap({ target, zip: path.join(dir, 'in.zip'), sig: path.join(dir, 'in.sig'), pub, bundleId: 'org.ftc.kinetic', version: c.version ?? '2.0.0', out, failSecondRename: c.failSecondRename }, fake);
    assert.equal(ok, !!c.ok, c.name);
    assert.equal(fs.readFileSync(path.join(target, 'Contents', 'version'), 'utf8'), c.ok ? '2.0.0' : '1.0.0', c.name);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.kinetic-update-')), [], `${c.name}: leftovers`);
    if (c.failedAt) assert.equal(JSON.parse(fs.readFileSync(out, 'utf8').trim().split('\n').pop()).failedAt, c.failedAt, c.name);
  }
  console.log('mac-swap self-check passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
