// simulator.*: the simulator that ships with the app (resources/simulator, made by scripts/build-sim.mjs), for a team
// with no robot at hand.  The calls take no arguments: the program, its files, its folder, and its ports are all chosen
// here.  The rules are in ../lib/simulatorRunner.ts.  (simRun.* is something else: the project's own sim command.)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { app } from 'electron';
import { DEFAULT_PORT, FALLBACK_PORT } from '../../shared/protocol';
import { SIM_JAR } from '../lib/simulator';
import { createSimulator } from '../lib/simulatorRunner';
import { broadcast } from './events';
import { detectTools } from './tools';
import { exists, spawnEnv, type Handler } from './util';

/** The simulator's log starts over at this size: it only ever grows otherwise. */
const LOG_MAX_BYTES = 5 * 1024 * 1024;

const resources = () => (app.isPackaged ? path.join(process.resourcesPath, 'simulator') : path.join(__dirname, '..', 'build', 'simulator'));

/** <userData>/simulator: its saved tunables, autos, and log.  Never the installed files, which users cannot write. */
function storage(): string {
  const dir = path.join(app.getPath('userData'), 'simulator');
  fs.mkdirSync(dir, { recursive: true });
  const log = path.join(dir, 'robotControllerLog.txt');
  try {
    if (fs.statSync(log).size > LOG_MAX_BYTES) fs.rmSync(log);
  } catch {
    /* no log yet */
  }
  return dir;
}

/** true when a program on this laptop answers the port (either loopback address: "localhost" can mean both). */
async function portInUse(port: number): Promise<boolean> {
  const answers = (host: string) =>
    new Promise<boolean>((resolve) => {
      const s = net.connect({ host, port });
      const done = (v: boolean) => {
        s.destroy();
        resolve(v);
      };
      s.setTimeout(500, () => done(false));
      s.on('connect', () => done(true));
      s.on('error', () => done(false));
    });
  const [v4, v6] = await Promise.all([answers('127.0.0.1'), answers('::1')]);
  return v4 || v6;
}

const simulator = createSimulator({
  // Searched again at every start, so a Java installed while Kinetic runs is found.
  javas: () => detectTools(true).jdks,
  get resources() {
    return resources();
  },
  installed: () => exists(path.join(resources(), SIM_JAR)),
  storage,
  ports: [DEFAULT_PORT, FALLBACK_PORT],
  portInUse,
  // Its standard input stays open while Kinetic runs: when Kinetic ends in any way, the simulator sees it close and ends.
  spawn: (java, args, cwd, env) => spawn(java, args, { cwd, env: { ...spawnEnv(), ...env }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }),
  platform: process.platform,
  onStatus: (s) => broadcast('simulator.status', s),
});

/** Kinetic is quitting (electron/main.ts). */
export const killSimulator = () => simulator.kill();

export const simulatorHandlers = {
  'simulator.start': () => simulator.start(),
  'simulator.stop': () => simulator.stop(),
  'simulator.status': () => simulator.status(),
} satisfies Record<string, Handler>;
