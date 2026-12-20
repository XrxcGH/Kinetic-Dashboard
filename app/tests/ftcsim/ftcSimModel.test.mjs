// FS6 Run in simulator, the pure part (shared/ftcSim.ts and pages/code/simRunModel.ts): the launch file and the desktop
// jar's description, the host's command line and argument file, the port choice, the host's report lines, the
// unsupported-code report on the fixture project (an EasyOpenCV file, a VisionPortal file, and an Android class), the
// library version check, and the Simulator tab's phase and exit sentences.
// Run through the memory guard (tools/lanes/memguard.ps1), never the whole suite at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyHostEvent, argFileText, FTC_SIM_MAIN, FTC_SIM_TASK, gradleHasSim, HOST_PREFIX, hostArgs, hostEventText, importsOf, libraryMismatch,
  libraryVersionOf, newHostState, parseDesktopInfo, parseHostLine, parseLaunch, pickPorts, scanUnsupported, SIM_KEEP_NOTICES, unsupportedLines,
  unsupportedUses,
} from '../../shared/ftcSim.ts';
import { runButton, simExitText, simPhase } from '../../src/pages/code/simRunModel.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..', '..');
const FIXTURE = path.join(HERE, 'fixture-project');

/** The fixture project's TeamCode sources, as the main process reads them (project-relative paths). */
function fixtureSources() {
  const out = [];
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(abs, e.name), `${rel}/${e.name}`);
      else if (/\.(java|kt)$/.test(e.name)) out.push({ path: `${rel}/${e.name}`, text: fs.readFileSync(path.join(abs, e.name), 'utf8') });
    }
  };
  walk(path.join(FIXTURE, 'TeamCode', 'src', 'main', 'java'), 'TeamCode/src/main/java');
  return out;
}
const ANDROID = ['android.content.Context', 'android.os.SystemClock', 'android.util.Log', 'android.graphics.Color'];

const LAUNCH = {
  version: 1,
  project: 'C:/p',
  module: 'C:/p/TeamCode',
  classPath: ['C:/p/TeamCode/build/classes', 'C:/p/TeamCode/build/R.jar', 'C:/g/RobotCore-12.0.0-runtime.jar'],
  values: ['C:/g/RobotCore/res'],
  assets: 'C:/p/TeamCode/build/assets',
};

test('the launch file: read, with plain-word errors for a damaged or older one', () => {
  const l = parseLaunch(JSON.stringify(LAUNCH));
  assert.ok(!('error' in l));
  assert.deepEqual(l.classPath, LAUNCH.classPath);
  assert.equal(l.assets, LAUNCH.assets);
  assert.equal(parseLaunch(JSON.stringify({ ...LAUNCH, assets: null })).assets, null);
  assert.match(parseLaunch('{').error, /not valid JSON/);
  assert.match(parseLaunch(JSON.stringify({ ...LAUNCH, version: 2 })).error, /Update Kinetic in this project/);
  assert.match(parseLaunch(JSON.stringify({ ...LAUNCH, classPath: [] })).error, /no compiled code/);
  assert.match(parseLaunch(JSON.stringify({ ...LAUNCH, values: 'x' })).error, /no resource list/);
});

test('the desktop jar description and kinetic.gradle mark', () => {
  const d = parseDesktopInfo(JSON.stringify({ format: 1, kineticVersion: '1.9.8', ftcSdk: '12.0.0', jar: 'kinetic-desktop.jar', motorCatalog: 'motorCatalog.json', android: ANDROID }));
  assert.equal(d.kineticVersion, '1.9.8');
  assert.deepEqual(d.android, ANDROID);
  assert.ok('error' in parseDesktopInfo('nope'));
  assert.ok('error' in parseDesktopInfo(JSON.stringify({ format: 2, jar: 'a', motorCatalog: 'b', android: [] })));
  const gradle = fs.readFileSync(path.join(APP, '..', 'robot', 'kinetic.gradle'), 'utf8');
  assert.equal(gradleHasSim(gradle), true, 'robot/kinetic.gradle has the simulator tasks');
  assert.equal(gradleHasSim('apply plugin'), false);
  assert.equal(gradleHasSim(null), false);
  assert.equal(FTC_SIM_TASK, ':TeamCode:kineticSimPrepare');
});

test('the host command: the desktop jar first, then the team code in launch order, and only the options that apply', () => {
  const launch = parseLaunch(JSON.stringify(LAUNCH));
  const args = hostArgs({ jar: 'D:/k/kinetic-desktop.jar', launch, sep: ';', root: 'C:/p/sd', port: 5812, fallbackPort: 5814, webPort: 0, mode: 'realtime' });
  const cp = args[args.indexOf('-cp') + 1].split(';');
  assert.equal(cp[0], 'D:/k/kinetic-desktop.jar', 'Kinetic stands in for the SDK classes that need Android');
  assert.deepEqual(cp.slice(1), LAUNCH.classPath);
  assert.equal(args[args.indexOf('-cp') + 2], FTC_SIM_MAIN);
  const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  assert.equal(opt('--port'), '5812');
  assert.equal(opt('--fallback-port'), '5814');
  assert.equal(opt('--web-port'), '0');
  assert.equal(opt('--mode'), 'realtime');
  assert.equal(opt('--assets'), LAUNCH.assets);
  assert.equal(opt('--values'), 'C:/g/RobotCore/res');
  assert.equal(opt('--sim-file'), undefined);
  assert.equal(opt('--motor-catalog'), undefined, 'the catalog goes only with a sim file');
  assert.equal(opt('--config'), undefined);
  const full = hostArgs({
    jar: 'j', launch, sep: ':', root: 'r', port: 5810, fallbackPort: 5812, webPort: 8080, mode: 'lockstep', config: 'x.xml', simFile: 's.json', motorCatalog: 'm.json',
  });
  assert.deepEqual([full[full.indexOf('--config') + 1], full[full.indexOf('--sim-file') + 1], full[full.indexOf('--motor-catalog') + 1]], ['x.xml', 's.json', 'm.json']);
});

test('the argument file quotes every argument and escapes backslashes and quotes for the java launcher', () => {
  const text = argFileText(['-cp', 'C:\\Program Files\\a b\\x.jar;C:\\y', 'say "hi"']);
  assert.equal(text, '"-cp"\n"C:\\\\Program Files\\\\a b\\\\x.jar;C:\\\\y"\n"say \\"hi\\""\n');
});

test('ports: 5810 when free, else the next free one; the fallback is the next free after it; 8080 or no web server', () => {
  const all = pickPorts(() => true);
  assert.deepEqual([all.port, all.fallbackPort, all.webPort, all.notes], [5810, 5812, 8080, []]);
  const busy = pickPorts((p) => p !== 5810 && p !== 8080);
  assert.deepEqual([busy.port, busy.fallbackPort, busy.webPort], [5812, 5814, 0]);
  assert.equal(busy.notes.length, 2);
  assert.match(busy.notes[0], /Port 5810 is in use .* port 5812/);
  assert.match(busy.notes[1], /8080/);
  const gap = pickPorts((p) => p === 5814 || p === 5818);
  assert.deepEqual([gap.port, gap.fallbackPort], [5814, 5818]);
  assert.match(pickPorts((p) => p === 5816).error, /two free ports/);
});

test('report lines: parsed, folded into the state, and shown as one readable line', () => {
  assert.equal(parseHostLine('plain output'), null);
  assert.equal(parseHostLine(`${HOST_PREFIX}{broken`), null);
  assert.equal(parseHostLine(`${HOST_PREFIX}{"noEvent":1}`), null);
  const ready = parseHostLine(
    `${HOST_PREFIX}{"event":"ready","mode":"realtime","kineticPort":5812,"teamKinetic":true,"webPort":-1,"scanMs":900,"opModes":[{"name":"TeleOp","group":"","flavor":"TELEOP"},{"name":"Auto","group":"","flavor":"AUTONOMOUS"},{"bad":1}]}`,
  );
  let s = newHostState(['Port 5810 is in use.']);
  assert.equal(s.phase, 'starting');
  s = applyHostEvent(s, ready);
  assert.equal(s.phase, 'ready');
  assert.equal(s.port, 5812);
  assert.equal(s.webPort, null, 'no web server (-1)');
  assert.equal(s.teamKinetic, true);
  assert.deepEqual(s.opModes.map((o) => o.name), ['TeleOp', 'Auto']);
  assert.equal(hostEventText(ready), 'Simulator ready on port 5812: 2 OpModes.');
  s = applyHostEvent(s, parseHostLine(`${HOST_PREFIX}{"event":"state","opMode":"TeleOp","state":"RUNNING","simMs":12}`));
  assert.deepEqual([s.opMode, s.opState], ['TeleOp', 'RUNNING']);
  s = applyHostEvent(s, { event: 'error', opMode: 'TeleOp', message: 'NullPointerException', stack: 'x' });
  s = applyHostEvent(s, { event: 'globalError', text: 'Robot problem' });
  assert.deepEqual(s.errors, [{ opMode: 'TeleOp', message: 'NullPointerException' }, { opMode: null, message: 'Robot problem' }]);
  for (let i = 0; i < SIM_KEEP_NOTICES + 5; i++) s = applyHostEvent(s, { event: 'notice', text: `n${i}` });
  assert.equal(s.notices.length, SIM_KEEP_NOTICES, 'the newest notices are kept');
  assert.equal(s.notices.at(-1), `n${SIM_KEEP_NOTICES + 4}`);
  assert.equal(applyHostEvent(s, { event: 'topic', name: 'a', value: 1 }), s, 'topics change nothing');
  assert.equal(hostEventText({ event: 'topic', name: 'a', value: 1 }), null);
  s = applyHostEvent(s, { event: 'stopped', reason: 'stuck' });
  assert.deepEqual([s.phase, s.stoppedReason], ['stopped', 'stuck']);
  assert.equal(hostEventText({ event: 'stuck', opMode: 'Auto', message: 'did not stop' }), 'Stuck: Auto: did not stop');
});

test('imports: Java and Kotlin, static and wildcard, with comments left out', () => {
  const java = 'package a;\nimport android.os.SystemClock;\nimport static android.os.SystemClock.sleep;\n// import org.opencv.core.Mat;\n/* import org.opencv.x.Y;\n*/\nimport org.openftc.easyopencv.*;\n';
  assert.deepEqual(importsOf(java), [
    { name: 'android.os.SystemClock', wildcard: false },
    { name: 'android.os.SystemClock.sleep', wildcard: false },
    { name: 'org.openftc.easyopencv', wildcard: true },
  ]);
  assert.deepEqual(importsOf('import android.util.Log as L\nimport org.opencv.core.Mat'), [
    { name: 'android.util.Log', wildcard: false },
    { name: 'org.opencv.core.Mat', wildcard: false },
  ]);
  assert.deepEqual(unsupportedUses('import android.os.SystemClock;\nimport static android.os.SystemClock.sleep;\nimport android.os.*;', ANDROID), []);
  assert.deepEqual(unsupportedUses('import android.hardware.*;', ANDROID).map((u) => u.what), ['Android’s android.hardware package']);
});

test('the unsupported-code report on the fixture project: EasyOpenCV and the Android class first, VisionPortal runs without results', () => {
  const report = scanUnsupported(fixtureSources(), ANDROID);
  const base = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/';
  assert.deepEqual(
    report.map((f) => [f.path.replace(base, ''), f.kind]),
    [
      ['Beeper.java', 'unsupported'],
      ['CameraPipeline.java', 'unsupported'],
      ['TagFinder.java', 'inert'],
    ],
    'SimpleDrive.java is not listed',
  );
  const camera = report.find((f) => f.path.endsWith('CameraPipeline.java'));
  assert.deepEqual(camera.uses.map((u) => u.what), ['OpenCV', 'EasyOpenCV'], 'one entry per thing, in import order');
  assert.match(camera.uses[1].reason, /EasyOpenCV camera pipelines are not simulated yet/);
  const beeper = report.find((f) => f.path.endsWith('Beeper.java'));
  assert.deepEqual(beeper.uses.map((u) => u.name), ['android.media.ToneGenerator'], 'SystemClock is in the simulator');
  const lines = unsupportedLines(report);
  assert.match(lines[0], /^Not simulated yet/);
  assert.ok(lines.some((l) => l.includes('CameraPipeline.java: ') && l.includes('EasyOpenCV')));
  assert.ok(lines.some((l) => /^Run without results/.test(l)));
  assert.ok(lines.at(-1).includes('TagFinder.java: VisionPortal'));
  assert.deepEqual(unsupportedLines([]), []);
});

test('the library version: read from KineticCore.java, and a sentence only when it differs', () => {
  assert.equal(libraryVersionOf('public static final String VERSION = "1.8.3";'), '1.8.3');
  assert.equal(libraryVersionOf('no version here'), null);
  assert.equal(libraryVersionOf(null), null);
  const core = fs.readFileSync(path.join(APP, '..', 'robot', 'src', 'com', 'kinetic', 'core', 'KineticCore.java'), 'utf8');
  assert.match(libraryVersionOf(core), /^\d+\.\d+\.\d+/);
  assert.equal(libraryMismatch('1.9.8', '1.9.8'), null);
  assert.equal(libraryMismatch(null, '1.9.8'), null);
  assert.match(libraryMismatch('1.8.3', '1.9.8'), /This project has Kinetic 1\.8\.3; the simulator was built with Kinetic 1\.9\.8\. .*update Kinetic in this project/);
});

test('the Simulator tab: phase, button words, and how a run ended', () => {
  const st = (over) => ({ state: 'running', dir: '', argv: [], startedAt: 1, endedAt: null, exitCode: null, stopped: false, error: null, lastLog: null, ...over });
  assert.equal(simPhase('build', null), 'building');
  assert.equal(simPhase('start', st({})), 'starting');
  assert.equal(simPhase(null, null), 'idle');
  assert.equal(simPhase(null, st({ state: 'exited' })), 'idle');
  assert.equal(simPhase(null, st({})), 'other', "the 3D Field's own sim command");
  assert.equal(simPhase(null, st({ ftc: newHostState() })), 'starting');
  assert.equal(simPhase(null, st({ ftc: { ...newHostState(), phase: 'ready' } })), 'running');
  assert.deepEqual(runButton('building'), { label: 'Building…', busy: true });
  assert.deepEqual(runButton('idle'), { label: 'Run in simulator', busy: false });
  assert.match(simExitText({ exitCode: 4, error: null, ftc: { ...newHostState(), errors: [{ opMode: 'Auto', message: 'stuck in loop' }] } }), /did not stop.*Last error in Auto: stuck in loop/);
  assert.match(simExitText({ exitCode: 3, error: null }), /did not start/);
  assert.match(simExitText({ exitCode: 9, error: null }), /ended with code 9/);
  assert.match(simExitText({ exitCode: -1, error: 'java.exe was not found.' }), /did not start: java\.exe was not found/);
});
