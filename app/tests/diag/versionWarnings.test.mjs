// Version warnings and the REV Hardware Client 2 hand-off (DIAGNOSTICS-SPEC §4.9; item 11 S17, T21):
// components/diag/diagSample.ts firmwareWarnings (below the SDK's 1.8.2 floor, and hubs on different firmware) and
// packMinimums (one row per version the season pack's minVersions names, with the pack's source; none without the key),
// lib/revClient.ts (launch REV Hardware Client 2 when it is found, otherwise open REV's download page; one copy of the
// download URL in the app), and the hand-off dialog's words in components/diag/Rhc2Handoff.tsx.  Synthetic hubs, packs,
// and a fake tools IPC only (no robot, no install).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { firmwareWarnings, packMinimums, packMinimumSource, VERSION_BADGE } from '../../src/components/diag/diagSample.ts';
import { hubFirmwareStatus } from '../../src/robot/hubs.ts';
import { HUB_FIRMWARE_FLOOR } from '../../src/robot/powerLimits.ts';
import { findRevClient, forgetRevClient, openRevClient, revClientFrom, revClientName, RHC2_DOWNLOAD, RHC2_NAME } from '../../src/lib/revClient.ts';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const HUB = 'com.qualcomm.hardware.lynx.LynxModule';
const hub = (name, firmware, extra = {}) => ({ name, type: 'LynxModule', className: HUB, hub: { firmware, ...extra } });

// What the simulator sends with Sim/Fault/oldFirmware on: the fault hub (Expansion Hub 2) reports 1.8.0, the other 1.8.2.
const OLD_FIRMWARE = [hub('Control Hub', '1.8.2', { parent: true, address: 173 }), hub('Expansion Hub 2', '1.8.0', { parent: false, address: 2 })];
const CURRENT = [hub('Control Hub', '1.8.2', { parent: true, address: 173 }), hub('Expansion Hub 2', '1.8.2', { parent: false, address: 2 })];

const PACK_SOURCE = { document: 'Test manual', version: 'TU1', url: 'https://example.com/manual', checkedOn: '2026-01-02' };

test('Sim/Fault/oldFirmware shows both warnings: the hub below the floor and the mismatch', () => {
  const status = hubFirmwareStatus(OLD_FIRMWARE);
  assert.equal(status.worst, 'old');
  assert.equal(status.mismatch, true);
  const w = firmwareWarnings(status);
  assert.deepEqual(
    w.map((x) => x.text),
    [`Firmware older than ${HUB_FIRMWARE_FLOOR} on Expansion Hub 2 (1.8.0)`, 'The hubs run different firmware: Control Hub (1.8.2) and Expansion Hub 2 (1.8.0)'],
  );
  for (const x of w) {
    assert.equal(x.tone, 'warn');
    assert.equal(x.icon, '!', 'an icon with the words, never color alone');
  }
});

test('no firmware warning when every hub runs the same current firmware, or firmware is not reported', () => {
  assert.deepEqual(firmwareWarnings(hubFirmwareStatus(CURRENT)), []);
  assert.deepEqual(firmwareWarnings(hubFirmwareStatus([hub('Control Hub', null)])), []);
  assert.deepEqual(firmwareWarnings(hubFirmwareStatus([])), []);
});

test('a mismatch above the floor warns once, and two old hubs share one line', () => {
  const mismatch = firmwareWarnings(hubFirmwareStatus([hub('Control Hub', '1.8.4'), hub('Expansion Hub 2', '1.8.2')]));
  assert.deepEqual(
    mismatch.map((x) => x.text),
    ['The hubs run different firmware: Control Hub (1.8.4) and Expansion Hub 2 (1.8.2)'],
  );
  const bothOld = firmwareWarnings(hubFirmwareStatus([hub('Control Hub', 'Maj: 1, Min: 7, Eng: 0'), hub('Expansion Hub 2', '1.7.0')]));
  assert.deepEqual(bothOld.map((x) => x.text), [`Firmware older than ${HUB_FIRMWARE_FLOOR} on Control Hub (1.7.0) and Expansion Hub 2 (1.7.0)`]);
});

test('no pack rows without minVersions (no built-in season minimum)', () => {
  const robot = { sdk: '10.1', rcApp: '10.1' };
  assert.equal(packMinimums(null, robot, CURRENT), null, 'no pack');
  assert.equal(packMinimums(undefined, robot, CURRENT), null);
  assert.equal(packMinimums({ source: PACK_SOURCE }, robot, CURRENT), null, 'a pack without the key');
  assert.equal(packMinimums({ minVersions: {}, source: PACK_SOURCE }, robot, CURRENT), null, 'an empty key');
  assert.equal(packMinimums({ minVersions: { rule: 'R0' }, source: PACK_SOURCE }, robot, CURRENT), null, 'a rule but no version');
});

test('pack rows: one per named version, with the pack source and rule', () => {
  const pack = { minVersions: { sdk: '11.0', rcApp: '10.1', hubFirmware: '1.8.2', rule: 'R0' }, source: PACK_SOURCE };
  const m = packMinimums(pack, { sdk: '10.1', rcApp: '10.1' }, OLD_FIRMWARE);
  assert.ok(m);
  assert.deepEqual(
    m.rows.map((r) => [r.id, r.tone, r.text]),
    [
      ['sdk', 'warn', 'SDK 10.1: below the season minimum (11.0)'],
      ['rcApp', 'ok', 'RC app 10.1: at or above the season minimum (10.1)'],
      ['hubFirmware', 'warn', 'Hub firmware below the season minimum (1.8.2) on Expansion Hub 2 (1.8.0)'],
    ],
  );
  assert.equal(m.sdkBelow, true);
  assert.equal(m.firmwareBelow, true);
  assert.equal(m.source, 'Rules from Test manual TU1 (checked 2026-01-02)');
  assert.equal(packMinimumSource(m), 'Season minimums from rule R0. Rules from Test manual TU1 (checked 2026-01-02)');
  for (const r of m.rows) assert.ok(r.icon && VERSION_BADGE[r.tone].word, 'icon and word for every row');
});

test('pack rows: only the named versions, and unknown when the robot did not report one', () => {
  const pack = { minVersions: { sdk: '10.1' }, source: PACK_SOURCE };
  const pass = packMinimums(pack, { sdk: '10.1.1', rcApp: '9.0' }, CURRENT);
  assert.deepEqual(pass.rows.map((r) => [r.id, r.tone]), [['sdk', 'ok']], 'no RC app row: the pack does not name one');
  assert.equal(pass.sdkBelow, false);
  assert.equal(packMinimumSource({ rule: null, source: pass.source }), 'Season minimums from the season pack. Rules from Test manual TU1 (checked 2026-01-02)');
  const none = packMinimums(pack, null, CURRENT);
  assert.deepEqual(none.rows.map((r) => [r.tone, r.text]), [['unknown', 'SDK not reported (season minimum 10.1)']]);
  const fw = packMinimums({ minVersions: { hubFirmware: '1.8.4' }, source: PACK_SOURCE }, null, [hub('Control Hub', '1.8.4'), hub('Expansion Hub 2', null)]);
  assert.deepEqual(fw.rows.map((r) => [r.tone, r.text]), [['unknown', 'Hub firmware not reported by Expansion Hub 2 (season minimum 1.8.4)']]);
  const fwOk = packMinimums({ minVersions: { hubFirmware: '1.8.2' }, source: PACK_SOURCE }, null, CURRENT);
  assert.deepEqual(fwOk.rows.map((r) => [r.tone, r.text]), [['ok', 'Hub firmware at or above the season minimum (1.8.2) on every hub']]);
});

// ------------------------------------------------------------------------------------------------ the hand-off

/** A fake tools IPC: `path` is the installed client (null for none); `ok` is what the launch returns. */
function fakeTools({ path: p = null, generation = 2, ok = true, stderr = '' } = {}) {
  const calls = { detect: 0, open: 0 };
  return {
    calls,
    detect: async () => {
      calls.detect++;
      return { revHardwareClient: p, revHardwareClientGeneration: p ? generation : null };
    },
    openRevHardwareClient: async () => {
      calls.open++;
      return { ok, code: ok ? 0 : 1, stdout: '', stderr };
    },
  };
}

test('the hand-off launches REV Hardware Client 2 when it is found', async () => {
  const tools = fakeTools({ path: 'C:/Apps/REV Hardware Client 2.lnk' });
  const opened = [];
  const r = await openRevClient(tools, (u) => opened.push(u));
  assert.deepEqual(r, { kind: 'launched', name: RHC2_NAME });
  assert.equal(tools.calls.open, 1);
  assert.deepEqual(opened, [], 'no download page');
});

test('the hand-off opens the download page when no client is found, and in the browser build', async () => {
  const tools = fakeTools({ path: null });
  const opened = [];
  assert.deepEqual(await openRevClient(tools, (u) => opened.push(u)), { kind: 'download', url: RHC2_DOWNLOAD });
  assert.equal(tools.calls.open, 0, 'never asks the app to start a missing client');
  assert.deepEqual(await openRevClient(null, (u) => opened.push(u)), { kind: 'download', url: RHC2_DOWNLOAD });
  assert.deepEqual(opened, [RHC2_DOWNLOAD, RHC2_DOWNLOAD]);
  assert.equal(RHC2_DOWNLOAD, 'https://rhc2.revrobotics.com/download/download.html');
});

test('a failed launch reports why and does not open the download page', async () => {
  const tools = fakeTools({ path: '/opt/rev/rhc2', ok: false, stderr: 'spawn failed\n' });
  const opened = [];
  assert.deepEqual(await openRevClient(tools, (u) => opened.push(u)), { kind: 'failed', name: RHC2_NAME, message: 'spawn failed' });
  assert.deepEqual(opened, []);
  const throwing = { detect: async () => ({ revHardwareClient: '/x', revHardwareClientGeneration: 1 }), openRevHardwareClient: async () => Promise.reject(new Error('no bridge')) };
  assert.deepEqual(await openRevClient(throwing, () => {}), { kind: 'failed', name: 'REV Hardware Client (legacy)', message: 'no bridge' });
});

test('one search per IPC: the hand-offs share tools.detect, a known result skips it, and forget searches again', async () => {
  const tools = fakeTools({ path: '/opt/rev/rhc2' });
  const [a, b] = await Promise.all([findRevClient(tools), findRevClient(tools)]);
  assert.equal(tools.calls.detect, 1);
  assert.deepEqual(a, { path: '/opt/rev/rhc2', generation: 2, name: RHC2_NAME });
  assert.equal(a, b);
  await openRevClient(tools, () => {}, a);
  assert.equal(tools.calls.detect, 1, 'a found client is not searched again');
  forgetRevClient(tools);
  await findRevClient(tools);
  assert.equal(tools.calls.detect, 2);
  const failing = { detect: async () => Promise.reject(new Error('x')), openRevHardwareClient: async () => ({ ok: true }) };
  assert.equal(await findRevClient(failing), null, 'a failed search counts as not found');
  assert.equal(await findRevClient(null), null);
});

test('client names follow the generation the app reports', () => {
  assert.equal(revClientName(2), 'REV Hardware Client 2');
  assert.equal(revClientName(1), 'REV Hardware Client (legacy)');
  assert.equal(revClientName(null), 'REV Hardware Client');
  assert.equal(revClientFrom(null), null);
  assert.equal(revClientFrom({ revHardwareClient: null }), null);
  assert.deepEqual(revClientFrom({ revHardwareClient: '/a', revHardwareClientGeneration: 1 }), { path: '/a', generation: 1, name: 'REV Hardware Client (legacy)' });
});

test("the hand-off dialog says it in Kinetic's words and starts the client only through lib/revClient.ts", () => {
  const src = read('components/diag/Rhc2Handoff.tsx');
  for (const words of [
    'Update with ${RHC2_NAME}',
    'Kinetic never flashes firmware or installs apps.',
    'Connect the hub to this laptop with a USB cable and open it in ${RHC2_NAME}.',
    'Update the hub there.',
    'Power-cycle the hub',
    'Reconnect Kinetic.',
    'Keep the hub powered during an update',
    'An Expansion Hub is updated through its own USB port, not through the RS485 cable',
  ]) {
    assert.ok(src.includes(words), words);
  }
  assert.match(src, /aria-haspopup="dialog"/);
  assert.match(src, /openRevClient\(/);
  assert.match(src, /forgetRevClient\(revTools\(\)\)/, 'after the download page or a failed launch, the next open looks again');
  assert.match(read('pages/hardware/HealthSection.tsx'), /mins\.firmwareBelow && ' Update the hub firmware with REV Hardware Client 2\.'/);
  assert.ok(!/openRevHardwareClient\(|\.(send|request)\(/.test(src), 'no second launcher and nothing sent to the robot');
});

test('one copy of the download page and one launcher in the app; every hand-off place uses them', () => {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
    }
  };
  walk(SRC);
  const rel = (p) => path.relative(SRC, p).split(path.sep).join('/');
  const withUrl = files.filter((p) => fs.readFileSync(p, 'utf8').includes('rhc2.revrobotics.com')).map(rel);
  assert.deepEqual(withUrl, ['lib/revClient.ts']);
  const launchers = files.filter((p) => /openRevHardwareClient\(\)/.test(fs.readFileSync(p, 'utf8'))).map(rel);
  assert.deepEqual(launchers, ['lib/revClient.ts']);
  assert.match(read('pages/IntegrationsPage.tsx'), /from '\.\.\/lib\/revClient'/);
  for (const f of ['pages/hardware/HealthSection.tsx', 'widgets/special/HubHealthWidget.tsx', 'pages/drivetuning/SetupStep.tsx']) {
    assert.match(read(f), /<Rhc2Handoff small/, f);
  }
  const setup = read('pages/drivetuning/SetupStep.tsx');
  assert.ok(setup.includes('No known-old hub firmware'));
  assert.ok(!/will accept/i.test(setup), 'never says a drive library will accept the firmware');
});
