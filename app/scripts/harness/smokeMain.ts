// Headless smoke test of the main-process IPC handlers against a real FTC project.  Runs inside Electron:
//   node scripts/harness/smoke.mjs <projectDir> [--build]
// Never writes to the project (writeTunables is a dry run); --build runs the real Gradle build (build outputs only).
// SMOKE_CONSTANTS=<JVM class name> picks the constants class the tunable checks use (default
// org.firstinspires.ftc.teamcode.RobotConstants).
import { app, ipcMain } from 'electron';
import path from 'node:path';
import { registerIpc, CHANNELS } from '../../electron/ipc';
import { eventTaps } from '../../electron/ipc/events';

const projectDir = process.env.SMOKE_PROJECT || '';
const doBuild = process.env.SMOKE_BUILD === '1';

type Invoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

app.whenReady().then(async () => {
  registerIpc();
  // Call the registered handlers the way ipcRenderer.invoke would.
  const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (e: unknown, ...a: unknown[]) => Promise<unknown>> })._invokeHandlers;
  const fakeEvent = { sender: { getType: () => 'window' } };
  const invoke: Invoke = (c, ...a) => {
    const h = handlers.get(c);
    if (!h) throw new Error(`no handler for ${c}`);
    return h(fakeEvent, ...a);
  };
  const log = (...a: unknown[]) => console.log('[smoke]', ...a);
  try {
    log('channels registered:', CHANNELS.length);
    const tools = (await invoke('tools.detect')) as { jdks: { path: string; major: number; source: string; version: string }[]; recommendedJdk: string };
    log('tools.detect:', JSON.stringify(tools, null, 1));
    log('checkInternet:', await invoke('app.checkInternet'));
    const info = await invoke('project.info', projectDir);
    log('project.info:', JSON.stringify(info, null, 1));
    log('build.apkPath:', await invoke('build.apkPath', projectDir));
    const P = process.env.SMOKE_CONSTANTS || 'org.firstinspires.ftc.teamcode.RobotConstants';
    const edits = (await invoke('source.writeTunables', projectDir, [
      { className: `${P}$Shooter`, field: 'SHOT_TABLE', type: 'double[][]', value: [[30, 1150], [39, 1190], [44, 1250]] },
      { className: `${P}$Shooter`, field: 'FLYWHEEL_PIDF_P', type: 'double', value: 41 },
      { className: `${P}$Shooter`, field: 'SHOT_COUNT_MODE', type: 'enum', value: 'TIMED' },
      { className: `${P}$Nope`, field: 'X', type: 'double', value: 1 },
    ], true)) as { field: string; ok: boolean; error?: string; after: string; file: string; line: number }[];
    for (const e of edits) log('dryRun', e.ok ? 'OK ' : 'ERR', e.field, `${path.basename(e.file)}:${e.line}`, e.error ?? e.after.trim().replace(/\s+/g, ' '));
    const docs = (await invoke('source.fieldDocs', projectDir, [`${P}$Shooter`])) as { field: string; marker?: string }[];
    log('fieldDocs Shooter:', docs.length, docs.slice(0, 4).map((d) => `${d.field}:${d.marker ?? '-'}`).join(' '));
    const branches = (await invoke('git.branches', projectDir)) as unknown[];
    log('git.branches:', branches.length);
    log('git.log:', JSON.stringify(((await invoke('git.log', projectDir, 2)) as unknown[])));
    try {
      log('adb.devices:', JSON.stringify(await invoke('adb.devices')));
    } catch (e) {
      log('adb.devices error:', String(e));
    }
    const docsList = (await invoke('fs.findFiles', path.join(projectDir, 'docs'), '*.md')) as string[];
    log('fs.findFiles docs:', docsList.length);

    if (doBuild) {
      const jdk17 = tools.jdks.find((j) => j.major === 17)?.path;
      const started = Date.now();
      const handle = (await invoke('build.start', { dir: projectDir, jdk: jdk17 })) as { id: string };
      log('build.start:', handle.id, 'JDK', jdk17);
      const code = await new Promise<number>((resolve) => {
        eventTaps.add((channel, payload) => {
          const p = payload as { id: string; text?: string; code?: number; stream?: string };
          if (p.id !== handle.id) return;
          if (channel === 'proc.output') for (const l of (p.text ?? '').split('\n')) if (process.env.SMOKE_ALL === "1" || /BUILD|FAIL|error:|APK:|^>|JAVA_HOME|offline|Task :TeamCode:assemble|wrong|not recognized|exception/i.test(l)) log(`  [${p.stream}]`, l);
          if (channel === 'proc.exit') resolve(p.code ?? -1);
        });
      });
      log(`build exit code ${code} after ${Math.round((Date.now() - started) / 1000)} s`);
      log('build.apkPath:', await invoke('build.apkPath', projectDir), JSON.stringify(await invoke('fs.stat', path.join(projectDir, 'TeamCode/build/outputs/apk/debug/TeamCode-debug.apk'))));
    }
  } catch (e) {
    log('FAILED', e);
    process.exitCode = 1;
  }
  app.quit();
});
