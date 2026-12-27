// G47 sources on the 3D Field page (pages/field3d/SourceBar.tsx, sourceModel.ts), the view keys 1 to 6 (views.ts), and
// Run sim (shared/ipc.ts "g47-play" block, electron/ipc/simRun.ts): the chip words, the robot address, the per-project
// sim setting and its first-run confirmation, the wrong-season check, Hub logs… (the USB list, replayed on this page),
// the command parser and log pick, the main process's no-shell launch (text pins), and a stub Gradle wrapper under the
// OS temp folder that shows each -P argument reaching the program intact through the same launch.
// Run through the memory guard (tools/lanes/memguard.ps1), never the whole suite at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  checkSimLogDir, isGradleWrapperArg, parseSimCommand, pickSimRunLog, simCommandText, SIM_CMD_ARG_RE, SIM_LOG_SLACK_MS,
} from '../../shared/ipc.ts';
import {
  confirmKey, declaredSeason, isLocalHost, readSimSetting, robotAddress, robotChip, runTimeText, seasonMatches, simChip, simPlan,
  usingSim, writeSimSetting,
} from '../../src/pages/field3d/sourceModel.ts';
import { VIEW_PRESET_KEYS, VIEW_KINDS, viewPresetKeyOf } from '../../src/field/3d/views.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

test('chips say their state in words: Robot, then Sim on this laptop', () => {
  // connected links have had their hello: a simulator on this laptop, a robot elsewhere (the sim-flag cases are below)
  const live = (status, host, lastError = null) => ({ status, source: 'live', host, lastError, sim: status === 'connected' ? isLocalHost(host) : undefined });
  assert.deepEqual(robotChip(live('connected', '192.168.43.1')), { tone: 'on', word: 'Connected' });
  assert.deepEqual(robotChip(live('connecting', '192.168.43.1')), { tone: 'busy', word: 'Connecting' });
  assert.deepEqual(robotChip(live('disconnected', '192.168.43.1', 'timeout')), { tone: 'off', word: 'Not found' });
  assert.deepEqual(robotChip(live('disconnected', '192.168.43.1')), { tone: 'off', word: 'Not connected' });
  assert.deepEqual(robotChip(live('connected', 'localhost')), { tone: 'off', word: 'Using the simulator' }, 'the sim is not the robot');
  assert.deepEqual(robotChip({ ...live('connected', '192.168.43.1'), source: 'replay' }).word, 'Not connected');
  assert.deepEqual(simChip(live('connected', '127.0.0.1'), false), { tone: 'on', word: 'Connected' });
  assert.deepEqual(simChip(live('connecting', 'localhost'), null), { tone: 'busy', word: 'Connecting' });
  assert.deepEqual(simChip(live('connected', '192.168.43.1'), true), { tone: 'found', word: 'Found' });
  assert.deepEqual(simChip(live('connected', '192.168.43.1'), false), { tone: 'off', word: 'Not found' });
  assert.deepEqual(simChip(live('disconnected', '192.168.43.1'), null).word, 'Looking');
  // connected, but silent: neither chip stays green
  const quiet = { tone: 'quiet', word: 'Not responding' };
  assert.deepEqual(robotChip({ ...live('connected', '192.168.43.1'), notResponding: true }), quiet);
  assert.deepEqual(simChip({ ...live('connected', 'localhost'), notResponding: true }, true), quiet);
  for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '::1', '[::1]']) assert.equal(isLocalHost(h), true, h);
  assert.equal(isLocalHost('192.168.43.1'), false);
  // the Robot chip's address: the app's when it is a robot's, else the last robot address, else the hub's
  assert.equal(robotAddress('192.168.49.1', [], '192.168.43.1'), '192.168.49.1');
  assert.equal(robotAddress('localhost', ['127.0.0.1', 7, '10.0.0.5'], '192.168.43.1'), '10.0.0.5');
  assert.equal(robotAddress('localhost', [], '192.168.43.1'), '192.168.43.1');
  // recents keep a typed port: the simulator's address with one is still not a robot's
  assert.equal(robotAddress('localhost', ['localhost:5856', '10.0.0.5:5812'], '192.168.43.1'), '10.0.0.5:5812');
});

test('the sim setting: per project folder, empty by default; a changed command asks again before it runs', () => {
  assert.deepEqual(readSimSetting(undefined, 'C:/p'), { command: '', logDir: '' });
  assert.deepEqual(readSimSetting({ 'C:/p': 'x' }, 'C:/p'), { command: '', logDir: '' });
  assert.deepEqual(simPlan('C:/p', readSimSetting(undefined, 'C:/p')), { kind: 'none' });
  assert.deepEqual(simPlan('', { command: 'gradlew sim', logDir: '' }), { kind: 'none' }, 'no project folder: no command');
  const raw = writeSimSetting({ 'D:/other': { command: 'run', logDir: '' } }, 'C:/p', { command: 'gradlew.bat :TeamCode:simMatch -Pqb.seed=7', logDir: 'build/sim-runs' });
  assert.deepEqual(Object.keys(raw).sort(), ['C:/p', 'D:/other']);
  const s = readSimSetting(raw, 'C:/p');
  const plan = simPlan('C:/p', s);
  assert.equal(plan.kind, 'ok');
  assert.deepEqual(plan.argv, ['gradlew.bat', ':TeamCode:simMatch', '-Pqb.seed=7']);
  assert.equal(plan.confirmed, false, 'never run before: ask');
  const confirmed = { ...s, confirmed: confirmKey('C:/p', plan.argv) };
  assert.equal(simPlan('C:/p', confirmed).confirmed, true);
  assert.equal(simPlan('C:/p', { ...confirmed, command: 'gradlew.bat :TeamCode:simMatch -Pqb.seed=8' }).confirmed, false, 'another seed: ask again');
  assert.equal(simPlan('E:/copy', confirmed).confirmed, false, 'another folder: ask again');
  assert.deepEqual(simPlan('C:/p', { command: 'run "unclosed', logDir: '' }).kind, 'error');
  assert.deepEqual(Object.keys(writeSimSetting(raw, 'C:/p', { command: ' ', logDir: '' })), ['D:/other'], 'an empty setting is removed');
  assert.equal(runTimeText(7400), '0:07');
  assert.equal(runTimeText(3723000), '1:02:03');
});

test('the command parser keeps each argument whole; the log folder stays inside the project; the run log is the newest new .wpilog', () => {
  assert.deepEqual(parseSimCommand('  gradlew.bat   :TeamCode:simMatch -Pqb.seed=7 '), { argv: ['gradlew.bat', ':TeamCode:simMatch', '-Pqb.seed=7'] });
  assert.deepEqual(parseSimCommand('"C:\\My Tools\\sim.exe" --name \'a b\' ""'), { argv: ['C:\\My Tools\\sim.exe', '--name', 'a b', ''] });
  assert.ok('error' in parseSimCommand(''));
  assert.ok('error' in parseSimCommand('run "x'));
  assert.equal(simCommandText(['C:\\My Tools\\sim.exe', '-Px=1']), '"C:\\My Tools\\sim.exe" -Px=1');
  for (const a of ['gradlew', './gradlew', '.\\gradlew', 'gradlew.bat', 'GRADLEW.BAT']) assert.equal(isGradleWrapperArg(a), true, a);
  for (const a of ['gradle', 'sub/gradlew', 'gradlew.sh']) assert.equal(isGradleWrapperArg(a), false, a);
  for (const a of [':TeamCode:simMatch', '-Pqb.seed=7', '-Dx=a,b', 'C:\\x\\y.bat']) assert.ok(SIM_CMD_ARG_RE.test(a), a);
  for (const a of ['a&b', 'a|b', '%PATH%', 'a b', '"x"', 'a^b', '!x!', '(x)', '<x', 'x>']) assert.ok(!SIM_CMD_ARG_RE.test(a), a);
  assert.deepEqual(checkSimLogDir(' build\\sim-runs\\ '), { dir: 'build/sim-runs' });
  assert.deepEqual(checkSimLogDir(''), { dir: '' });
  for (const bad of ['../x', 'a/../../b', '/abs', 'C:/abs', 'C:\\abs']) assert.ok('error' in checkSimLogDir(bad), bad);
  const start = 1_000_000;
  const files = [
    { name: '20261215-101000-match-s7.wpilog', modified: start + 9000 },
    { name: '20261215-101000-match-s7.summary.txt', modified: start + 9500 },
    { name: 'older.wpilog', modified: start - SIM_LOG_SLACK_MS - 1 },
    { name: 'clock-rounded.wpilog', modified: start - 500 },
  ];
  assert.equal(pickSimRunLog(files, start)?.name, '20261215-101000-match-s7.wpilog');
  assert.equal(pickSimRunLog(files.slice(2, 3), start), null, 'nothing new: no Last sim run');
});

test('the wrong-season check: a declared season other than the app pack, nothing when none is declared', () => {
  const pack = { id: 'ftc-2026-biobuzz', name: 'BIOBUZZ' };
  for (const d of ['BIOBUZZ-2026', 'biobuzz', 'ftc-2026-biobuzz', 'BioBuzz 2026-27']) assert.equal(seasonMatches(d, pack), true, d);
  for (const d of ['DECODE-2025', 'into the deep']) assert.equal(seasonMatches(d, pack), false, d);
  const view = (name, value, meta) => [{ topics: [{ name, type: 'json', writable: false, meta }], values: { [name]: value } }];
  const run = ([{ topics, values }]) => declaredSeason(topics, (n) => values[n]);
  assert.equal(run(view('AScope/Kinetic/View', '{"season":"BIOBUZZ-2026","schema":1}')), 'BIOBUZZ-2026');
  assert.equal(run(view('Kinetic/View', { season: 'DECODE-2025' })), 'DECODE-2025');
  assert.equal(run(view('Kinetic/View', 'not json')), null);
  assert.equal(run(view('Robot/Pose', 1, { season: 'X-2027' })), 'X-2027', 'topic metadata');
  assert.equal(run(view('Robot/Pose', 1, {})), null, 'undeclared: no banner');
});

test('view keys 1 to 6 map onto the presets views.ts already has', () => {
  assert.deepEqual(VIEW_PRESET_KEYS.map((k) => k.key), ['1', '2', '3', '4', '5', '6']);
  for (const k of VIEW_PRESET_KEYS) assert.ok(k.view === 'reset' || VIEW_KINDS.includes(k.view), k.view);
  assert.deepEqual(VIEW_PRESET_KEYS.filter((k) => k.alliance).map((k) => `${k.key}:${k.view}:${k.alliance}`), ['2:driverStation:red', '3:driverStation:blue']);
  assert.equal(viewPresetKeyOf({ code: 'Digit4' })?.view, 'top');
  assert.equal(viewPresetKeyOf({ code: 'Numpad5' })?.view, 'follow');
  assert.equal(viewPresetKeyOf({ code: '', key: '6' })?.view, 'fixedCamera');
  for (const e of [{ code: 'Digit7' }, { code: 'Digit0' }, { code: 'Digit1', ctrlKey: true }, { code: 'Digit1', shiftKey: true }, { code: 'Digit2', repeat: true }]) {
    assert.equal(viewPresetKeyOf(e), null, JSON.stringify(e));
  }
});

test('Hub logs… opens the USB list and plays the chosen data log on this page, not in Recordings', () => {
  const bar = read('src/pages/field3d/SourceBar.tsx');
  assert.match(bar, /^const PAGE = 'field3d';$/m);
  assert.match(bar, /name="Hub logs…"[\s\S]{0,300}?onClick=\{\(\) => navigate\('logs', \{ tab: 'robot', source: 'usb', replayOn: PAGE \}\)\}/);
  // The other end of the contract: RobotLog opens USB with the list showing and hands replayOn to UsbLogs, which knows
  // the page and replays there; beginReplay then navigates back to that page.
  const robot = read('src/pages/logs/RobotLog.tsx');
  assert.match(robot, /if \(navParams\.source !== 'usb' \|\| consumedUsbNav === navParams\) return;[\s\S]{0,80}?setSource\('usb'\);\s*setListOpen\(true\);/);
  assert.match(robot, /const replayOn = typeof navParams\.replayOn === 'string' \? navParams\.replayOn : undefined;/);
  const usb = read('src/pages/logs/UsbLogs.tsx');
  assert.match(usb, /const REPLAY_PAGE: Record<string, string> = \{ field3d: 'the 3D Field page' \};/);
  assert.match(usb, /if \(replayPage\) \{\s*await beginReplay\(rec, replayPage\);\s*return;/);
  assert.match(read('src/pages/logs/Recordings.tsx'), /if \(useNav\.getState\(\)\.page !== page\) navigate\(page\);/);
  // No USB device: the list says so.
  assert.match(usb, /No device found\. Connect the Control Hub/);
});

test('Run sim in the main process: an argument list, no shell, the project folder, the tree killed on Stop and quit', () => {
  const src = read('electron/ipc/simRun.ts');
  assert.doesNotMatch(src, /shell:\s*true/);
  assert.doesNotMatch(src, /\bexec(Sync)?\(/);
  assert.match(src, /spawn\(launch\.cmd, launch\.args, \{\s*cwd: dir,/);
  assert.match(src, /args: \['\/d', '\/c', script, \.\.\.rest\]/, 'cmd.exe runs the .bat with the arguments as items');
  assert.match(src, /if \(!SIM_CMD_ARG_RE\.test\(a\)\) throw/, 'cmd.exe arguments are plain words');
  assert.match(src, /viaCmd\('\.\\\\gradlew\.bat'\)/);
  assert.match(src, /detached: !isWin/);
  assert.match(src, /killTree\(run\.pid\)/);
  assert.match(src, /app\.on\('will-quit'/);
  assert.match(src, /'taskkill', \['\/pid', String\(run\.pid\), '\/T', '\/F'\]/);
  assert.match(src, /if \(run && run\.endedAt == null\) throw new Error\('A sim run is already running/);
  const index = read('electron/ipc/index.ts');
  assert.match(index, /^\s*\.\.\.simRunHandlers,/m);
  const ipc = ['shared/ipc.ts', ...fs.readdirSync(new URL('../../shared/ipc/', import.meta.url)).map((f) => `shared/ipc/${f}`)].map(read).join('\n');
  assert.equal(ipc.split('// --- g47-play ---').length, 2, 'one marked block');
  for (const m of ['start', 'stop', 'status', 'output', 'probe']) assert.match(src, new RegExp(`'simRun\\.${m}':`), m);
  // the renderer runs only the declared command, after the first-run question
  const bar = read('src/pages/field3d/SourceBar.tsx');
  assert.match(bar, /if \(!plan\.confirmed\) \{\s*const ok = await askConfirm\(/);
  assert.match(bar, /native\.simRun\.start\(\{ dir, argv: plan\.argv, logDir: setting\.logDir \}\)/);
  assert.match(bar, /Set a sim command/);
});

test('a stub Gradle wrapper gets each -P argument intact through the same launch (OS temp folder)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-simrun-'));
  try {
    fs.writeFileSync(path.join(dir, 'echo.mjs'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
    const node = process.execPath;
    const args = [':TeamCode:simMatch', '-Pqb.seed=7', '-Dkinetic.x=a,b'];
    let r;
    if (process.platform === 'win32') {
      fs.writeFileSync(path.join(dir, 'gradlew.bat'), `@echo off\r\n"${node}" "%~dp0echo.mjs" %*\r\n`);
      r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', '.\\gradlew.bat', ...args], { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 20000 });
    } else {
      fs.writeFileSync(path.join(dir, 'gradlew'), `#!/bin/sh\nexec '${node}' "$(dirname "$0")/echo.mjs" "$@"\n`, { mode: 0o755 });
      r = spawnSync(path.join(dir, 'gradlew'), args, { cwd: dir, encoding: 'utf8', timeout: 20000 });
    }
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim()), args);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('1.9.13: the chips follow the hello\'s sim flag on any host; the address decides only while connecting', () => {
  const link = (status, host, sim) => ({ status, source: 'live', host, lastError: null, sim });
  // a simulator on another laptop is still the simulator
  assert.deepEqual(simChip(link('connected', '10.0.0.7', true), false), { tone: 'on', word: 'Connected' });
  assert.deepEqual(robotChip(link('connected', '10.0.0.7', true)), { tone: 'off', word: 'Using the simulator' });
  assert.equal(usingSim(link('connected', '10.0.0.7', true)), true);
  // a robot over USB is on localhost: still the robot
  assert.deepEqual(robotChip(link('connected', 'localhost', false)), { tone: 'on', word: 'Connected' });
  assert.deepEqual(simChip(link('connected', 'localhost', false), true), { tone: 'found', word: 'Found' });
  assert.equal(usingSim(link('connected', 'localhost', false)), false);
  // open but no hello yet: still connecting, on the chip the address names
  assert.deepEqual(simChip(link('connected', 'localhost', undefined), true), { tone: 'busy', word: 'Connecting' });
  assert.deepEqual(robotChip(link('connected', 'localhost', undefined)), { tone: 'off', word: 'Not connected' });
  assert.deepEqual(robotChip(link('connected', '192.168.43.1', undefined)), { tone: 'busy', word: 'Connecting' });
  assert.equal(usingSim(link('connecting', 'localhost', undefined)), false);
  // a replay is neither
  assert.equal(usingSim({ ...link('connected', 'localhost', true), source: 'replay' }), false);
  // the Robot chip says what it does while the simulator is in use, and asks nothing
  const bar = read('src/pages/field3d/SourceBar.tsx');
  assert.match(bar, /Switch from the simulator to the robot at \$\{robotHost\}/);
  assert.match(bar, /sim: s\.hello \? !!s\.hello\.robot\.sim : undefined/);
});
