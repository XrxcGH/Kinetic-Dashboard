// The 1.9.13 tools lane's small rules: the Deploy tab's note, the Kinetic log's default levels, the Explorer's hidden
// entries, and what Settings says about the robot's code and features.  Pure modules plus text checks of the pages.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEPLOY_SIM_TEXT, DEPLOY_USE_WIFI_TEXT, suggestDeployTarget } from '../src/pages/code/deployTarget.ts';
import { DEFAULT_LEVELS, isDefaultLevels } from '../src/pages/logs/logLevels.ts';
import { isHiddenEntry } from '../src/pages/editor/hiddenEntries.ts';
import { FEATURE_LABEL, featureLabel, featureOn, robotCodeText } from '../src/pages/settings/robotInfo.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('Deploy: "Use Wi-Fi" only for a saved USB choice with no USB device and a robot on Wi-Fi; the simulator has its own note', () => {
  const base = { saved: 'usb', usbReady: false, link: 'wifi', sim: false };
  assert.deepEqual(suggestDeployTarget(base), { kind: 'useWifi', text: DEPLOY_USE_WIFI_TEXT });
  for (const other of [{ saved: 'wifi' }, { usbReady: true }, { usbReady: null }, { link: 'usb' }, { link: null }]) {
    assert.deepEqual(suggestDeployTarget({ ...base, ...other }), { kind: 'none' }, JSON.stringify(other));
  }
  assert.deepEqual(suggestDeployTarget({ ...base, link: null, sim: true }), { kind: 'sim', text: DEPLOY_SIM_TEXT });
  const tab = read('../src/pages/code/DeployTab.tsx');
  assert.match(tab, /if \(kind !== 'usb'\) return;\s*const t = window\.setInterval\(\(\) => document\.visibilityState === 'visible' && void refresh\(\), USB_POLL_MS\)/);
  assert.match(tab, /if \(reading\.current\) return reading\.current;/, 'one read at a time');
});

test('the Kinetic log starts with Info, Warning, and Error', () => {
  assert.deepEqual([...DEFAULT_LEVELS], ['info', 'warn', 'error']);
  assert.equal(isDefaultLevels(new Set(['error', 'info', 'warn'])), true);
  assert.equal(isDefaultLevels(new Set(['debug', 'info', 'warn', 'error'])), false);
  assert.equal(isDefaultLevels(new Set(['debug', 'info', 'warn'])), false);
  const log = read('../src/pages/logs/LiveLog.tsx');
  assert.equal(log.split('new Set(DEFAULT_LEVELS)').length - 1, 2, 'the first state and Reset filters');
  assert.match(log, /!isDefaultLevels\(levels\) \|\|/);
  assert.match(log, /onClick=\{showAll\}/, 'Show all messages shows Debug too');
});

test('the Explorer hides tool folders and Java crash logs, and nothing that only looks like one', () => {
  for (const n of ['.git', 'build', 'node_modules', 'hs_err_pid1234.log', 'replay_pid1234.log']) assert.equal(isHiddenEntry(n), true, n);
  for (const n of ['hs_err_pid.log', 'my_hs_err_pid1.log', 'hs_err_pid1.log.txt', 'match.log', 'TeamCode', 'builds']) assert.equal(isHiddenEntry(n), false, n);
});

test('every robot feature in shared/protocol.ts has a name, and an unknown one is readable', () => {
  const proto = read('../shared/protocol/server.ts');
  const ext = proto.slice(proto.indexOf('export interface HelloFeaturesExt'));
  const keys = [...ext.slice(0, ext.indexOf('\n}')).matchAll(/^ {2}(\w+)\?:/gm)].map((m) => m[1]);
  const base = /features: \{([^}]*)\} & HelloFeaturesExt/.exec(proto)[1];
  keys.push(...[...base.matchAll(/(\w+):/g)].map((m) => m[1]));
  assert.ok(keys.length >= 15, `found ${keys.length}`);
  assert.deepEqual(keys.filter((k) => !FEATURE_LABEL[k]), []);
  assert.equal(featureLabel('hwMonitor'), 'Hardware monitor');
  assert.equal(featureLabel('someNewThing'), 'Some new thing');
  assert.equal(featureLabel('constructor'), 'Constructor');
  assert.deepEqual([true, false, [], ['drive'], { version: 1 }].map(featureOn), [true, false, false, true, true]);
});

test('the build time is in local time, and the "*" is explained', () => {
  const time = '2026-01-02T12:00:00Z';
  const text = robotCodeText({ commit: '1234567890', branch: 'main', dirty: true, time }, 'main@1234567*');
  assert.match(text, /^main@1234567\* \(uncommitted changes\) · /);
  assert.ok(!text.includes(time));
  assert.equal(robotCodeText({ commit: '1234567890', branch: 'main', dirty: false }, 'main@1234567'), 'main@1234567');
  assert.equal(robotCodeText(null, null), '—');
});

test('Settings: Connect is a plain button once connected to the shown address, and each optional page has its own hint', () => {
  assert.match(read('../src/pages/settings/NetworkTab.tsx'), /status === 'connected' && !dirty \? '' : 'primary'/);
  const tab = read('../src/pages/settings/AppearanceTab.tsx');
  const optional = [...read('../src/pages/index.ts').matchAll(/id: '(\w+)',(?:(?!id: ')[\s\S])*?optional: true/g)].map((m) => m[1]);
  assert.deepEqual(optional, ['shooter', 'vision']);
  for (const id of optional) assert.match(tab, new RegExp(`\\n {2}${id}: '`), id);
});
