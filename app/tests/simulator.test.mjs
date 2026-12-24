// The shipped simulator: which Java runs it, its command line, and the runner's states (electron/lib/simulator.ts and
// simulatorRunner.ts), with a fake process.  Also that packaging builds and ships it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { NO_JAVA_TEXT, SIM_STOPPED_TEXT, isPortBusyLine, isReadyLine, simCommand, simJavas, startFailedText } from '../electron/lib/simulator.ts';
import { createSimulator } from '../electron/lib/simulatorRunner.ts';

const APP = path.join(import.meta.dirname, '..');
const jdk = (major, dir = `C:\\jdk-${major}`) => ({ path: dir, version: String(major), major, source: 'Adoptium' });
const READY = 'Kinetic simulator running: http://localhost:5810/ (WebSocket ws://localhost:5810/ws), port reason: configured\n';
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kills = [];
  say(text) {
    this.stdout.emit('data', Buffer.from(text));
  }
  kill(signal = 'SIGTERM') {
    this.kills.push(signal);
    if (!this.stubborn || signal === 'SIGKILL') setImmediate(() => this.emit('exit', null));
    return true;
  }
}

function setup(over = {}) {
  const children = [];
  const spawned = [];
  const states = [];
  const sim = createSimulator({
    javas: () => [jdk(17), jdk(21)],
    resources: 'C:\\Kinetic\\resources\\simulator',
    installed: () => true,
    storage: () => 'C:\\data\\simulator',
    ports: [5810, 5812],
    portInUse: async () => false,
    spawn: (java, args, cwd, env) => {
      spawned.push({ java, args, cwd, env });
      const c = new FakeChild();
      children.push(c);
      return c;
    },
    platform: 'win32',
    onStatus: (s) => states.push(s.state),
    ...over,
  });
  return { sim, children, spawned, states };
}
/** Waits until the runner has started its nth process. */
async function child(t, n = 0) {
  while (!t.children[n]) await tick(1);
  return t.children[n];
}

test('Java: every version the jar runs on, in the order given', () => {
  assert.deepEqual(simJavas([jdk(17), jdk(0), jdk(21), jdk(7), jdk(8)]).map((j) => j.major), [17, 21, 8]);
});

test('arguments: this laptop only, ends with Kinetic, one port, and files from the app and its data folder', () => {
  const run = simCommand({ resources: '/res', storage: '/data', port: 5812 });
  const a = run.args;
  const after = (flag) => a[a.indexOf(flag) + 1];
  assert.ok(a.includes('--local-only') && a.includes('--exit-with-parent'));
  assert.equal(after('--port'), '5812');
  assert.equal(after('--fallback-port'), '5812');
  assert.equal(run.cwd, '/res');
  assert.deepEqual(run.env, { KINETIC_SIM_STORAGE: '/data' });
  for (const flag of ['-jar', '--examples', '--motor-catalog', '--season']) assert.equal(path.basename(after(flag)), after(flag), `${flag}: named from the working folder`);
  // Every option exists in the simulator, and it prints the lines the runner looks for.
  const simFile = (name) => fs.readFileSync(path.join(APP, '../robot/sim/src/com/kinetic/sim', name), 'utf8');
  const options = simFile('SimOptions.java');
  for (const flag of a.filter((x) => x.startsWith('--'))) assert.ok(options.includes(`"${flag}"`), flag);
  assert.ok(options.includes('"KINETIC_SIM_STORAGE"'));
  const java = simFile('KineticSim.java');
  assert.ok(java.includes('"Kinetic simulator running: '));
  assert.ok(java.includes('"Cannot start the simulator: "'));
});

test('folders outside the code page of the laptop: none is on the command line, which java.exe cannot read them from', async () => {
  for (const user of ['李明', 'Jürgen', "Mary Ann O'Neil"]) {
    const resources = `C:\\Users\\${user}\\AppData\\Local\\Programs\\Kinetic\\resources\\simulator`;
    const storage = `C:\\Users\\${user}\\AppData\\Roaming\\Kinetic\\simulator`;
    const t = setup({ resources, storage: () => storage });
    const p = t.sim.start();
    (await child(t)).say(READY);
    await p;
    const [run] = t.spawned;
    assert.ok(!run.args.some((a) => a.includes(user) || /[^\x20-\x7e]/.test(a)), run.args.join(' '));
    assert.equal(run.cwd, resources);
    assert.equal(run.env.KINETIC_SIM_STORAGE, storage);
  }
});

test('output lines', () => {
  assert.ok(isReadyLine(READY.trim()));
  assert.ok(isPortBusyLine('Exception in thread "main" java.io.IOException: Cannot start the simulator: port 5810 is not free'));
  assert.ok(!isPortBusyLine(READY));
  assert.equal(startFailedText([]), 'The simulator could not start.');
  assert.match(startFailedText(['Error: no jvm', '\tat java.lang.X']), /It said: Error: no jvm$/);
});

test('start: ready, one at a time, then stop without an error', async () => {
  const t = setup();
  const p = t.sim.start();
  assert.equal((await t.sim.start()).state, 'starting');
  const c = await child(t);
  c.say(READY.slice(0, 20));
  c.say(READY.slice(20));
  assert.deepEqual(await p, { state: 'running', port: 5810, error: null });
  assert.equal((await t.sim.start()).state, 'running');
  assert.equal(t.spawned.length, 1);
  assert.equal(t.spawned[0].java, 'C:\\jdk-17\\bin\\java.exe');
  assert.equal(t.spawned[0].env.KINETIC_SIM_STORAGE, 'C:\\data\\simulator');
  assert.deepEqual(await t.sim.stop(), { state: 'off', port: null, error: null });
  assert.deepEqual(t.states, ['starting', 'running', 'off']);
});

test('no Java, a missing jar, and busy ports each say so, and nothing starts', async () => {
  for (const [over, kind] of [
    [{ javas: () => [jdk(7)] }, 'noJava'],
    [{ installed: () => false }, 'failed'],
    [{ portInUse: async () => true }, 'portBusy'],
  ]) {
    const t = setup(over);
    const s = await t.sim.start();
    assert.equal(s.state, 'off');
    assert.equal(s.error.kind, kind);
    assert.equal(t.spawned.length, 0);
  }
  assert.match(NO_JAVA_TEXT, /Install Java 17/);
});

test('the first port in use: the second one', async () => {
  const t = setup({ portInUse: async (p) => p === 5810 });
  const p = t.sim.start();
  (await child(t)).say(READY);
  assert.equal((await p).port, 5812);
});

test('a broken Java: the next one is tried, and with none left the first reason shows', async () => {
  const t = setup();
  let p = t.sim.start();
  (await child(t)).emit('error', new Error('spawn UNKNOWN'));
  (await child(t, 1)).say(READY);
  assert.equal((await p).state, 'running');
  assert.equal(t.spawned[1].java, 'C:\\jdk-21\\bin\\java.exe');
  await t.sim.stop();

  const u = setup();
  p = u.sim.start();
  (await child(u)).say('Error: could not find libjava\n');
  u.children[0].emit('exit', 1);
  (await child(u, 1)).emit('exit', 1);
  const s = await p;
  assert.equal(s.error.kind, 'failed');
  assert.match(s.error.text, /could not find libjava/);
});

test('a Java in a folder it cannot read: the message names the folder and what to do', async () => {
  const t = setup({ javas: () => [jdk(17, 'C:\\Users\\李明\\jdk-17')] });
  const p = t.sim.start();
  (await child(t)).say('Error: could not find java.dll\nError: Could not find Java SE Runtime Environment.\n');
  t.children[0].emit('exit', 1);
  assert.match((await p).error.text, /^Java cannot run from C:\\Users\\李明\\jdk-17, .*Install Java 17 in Program Files/);
});

test('a port taken between the check and the start is not a broken Java', async () => {
  const t = setup();
  const p = t.sim.start();
  const c = await child(t);
  c.say('java.io.IOException: Cannot start the simulator: port 5810 is not free\n');
  c.emit('exit', 1);
  assert.equal((await p).error.kind, 'portBusy');
  assert.equal(t.spawned.length, 1);
});

test('no answer in time: ended and reported', async () => {
  const t = setup({ readyMs: 20, javas: () => [jdk(17)] });
  const s = await t.sim.start();
  assert.equal(s.error.kind, 'failed');
  assert.deepEqual(t.children[0].kills, ['SIGKILL']);
});

test('a crash while running is an error, and it can start again', async () => {
  const t = setup();
  let p = t.sim.start();
  (await child(t)).say(READY);
  await p;
  t.children[0].emit('exit', 1);
  await tick(80);
  assert.deepEqual(t.sim.status(), { state: 'off', port: null, error: { kind: 'stopped', text: SIM_STOPPED_TEXT } });
  p = t.sim.start();
  (await child(t, 1)).say(READY);
  assert.equal((await p).state, 'running');
});

test('stop while it starts: no error, and no other Java is tried', async () => {
  const t = setup();
  const p = t.sim.start();
  await child(t);
  assert.equal((await t.sim.stop()).state, 'off');
  assert.deepEqual(await p, { state: 'off', port: null, error: null });
  assert.equal(t.spawned.length, 1);
});

test('a process that ignores the stop is ended, and quitting ends it at once', async () => {
  const t = setup({ stopMs: 10 });
  const p = t.sim.start();
  const c = await child(t);
  c.say(READY);
  await p;
  c.stubborn = true;
  await t.sim.stop();
  assert.deepEqual(c.kills, ['SIGTERM', 'SIGKILL']);
  const q = t.sim.start();
  (await child(t, 1)).say(READY);
  await q;
  t.sim.kill();
  assert.deepEqual(t.children[1].kills, ['SIGKILL']);
});

test('the IPC takes no arguments, quitting ends the simulator, and packaging builds and checks it', () => {
  const read = (f) => fs.readFileSync(path.join(APP, f), 'utf8');
  const ipc = read('electron/ipc/simulator.ts');
  for (const call of ['start', 'stop', 'status']) assert.ok(ipc.includes(`'simulator.${call}': () => simulator.${call}()`));
  assert.match(read('electron/main.ts'), /killAll\(\);[^\n]*\n\s*killSimulator\(\);/);
  assert.match(read('scripts/prepack.mjs'), /r\.to === 'simulator'[\s\S]{0,40}build-sim\.mjs'\)\)\.buildSim\(\)/);
  const release = read('../.github/workflows/release.yml');
  assert.match(release, /win-unpacked\/resources\/simulator\/kinetic-sim\.jar/);
  assert.match(release, /for res in [^\n]*simulator\/kinetic-sim\.jar/);
});
