// Makes the projects that .github/workflows/new-project.yml builds with Gradle, through New project's own code
// (electron/ipc/template.ts createFromTemplate: the bundled template zip, buildFromTemplate, and installLib).
//   node scripts/new-project-builds.mjs --list              the project names, as a JSON array
//   node scripts/new-project-builds.mjs <folder> [name...]  makes the named projects (every one with no name)
//   node scripts/new-project-builds.mjs --count <project>   counts its unit test reports; fails on a failure or no test
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../tests/template/templateHooks.mjs'; // lets node load the main process code without Electron

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.__templateAppDir = app;
process.env.KINETIC_ROBOT_LIB_DIR = path.join(app, '..', 'robot');
process.env.KINETIC_DOCS_DIR = path.join(app, '..', 'docs');
delete process.env.KINETIC_TEMPLATE_DIR;

function fail(message) {
  console.error(`[new-project-builds] ${message}`);
  process.exit(1);
}

/** Name → what the New project request adds: every choice whose Java code or tests may differ. */
function projects(choices) {
  const out = { 'no-kit': {} };
  const covered = new Set([choices.localizer.value]);
  for (const p of choices.chassisPresets) {
    out[`kit-${p.name}`] = { chassisPreset: p.name };
    covered.add(p.values['Localizer.TYPE']);
  }
  for (const id of choices.localizer.choices) if (!covered.has(id)) out[`localizer-${id}`] = { localizer: id };
  for (const d of choices.drivetrains) if (d !== choices.drivetrain) out[`drivetrain-${d}`] = { drivetrain: d };
  out['motor-custom'] = { driveMotor: 'custom' };
  out['own-package'] = { javaPackage: 'org.example.robot' };
  return out;
}

function count(project) {
  const dir = path.join(project, 'TeamCode', 'build', 'test-results', 'testDebugUnitTest');
  const total = { tests: 0, failures: 0, errors: 0, skipped: 0 };
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.xml')) continue;
    const suite = /<testsuite\s[^>]*>/.exec(fs.readFileSync(path.join(dir, f), 'utf8'))?.[0] ?? '';
    for (const k of Object.keys(total)) total[k] += Number(new RegExp(`\\s${k}="(\\d+)"`).exec(suite)?.[1] ?? 0);
  }
  console.log(`${path.basename(project)}: ${total.tests} tests, ${total.failures + total.errors} failures, ${total.skipped} skipped`);
  if (!total.tests || total.failures || total.errors) process.exit(1);
}

const [first, ...names] = process.argv.slice(2);
if (!first) fail('Give a folder, --list, or --count <project>.');
if (first === '--count') {
  count(path.resolve(names[0] ?? '.'));
} else {
  const T = await import('../electron/ipc/template.ts');
  const info = await T.templateInfo();
  if (!info.available || !info.newProject?.localizer) fail('The bundled template cannot be read.');
  const all = projects(info.newProject);
  if (first === '--list') {
    console.log(JSON.stringify(Object.keys(all)));
  } else {
    const parentDir = path.resolve(first);
    fs.mkdirSync(parentDir, { recursive: true });
    for (const name of names.length ? names : Object.keys(all)) {
      if (!all[name]) fail(`There is no project ${name}.`);
      const r = await T.createFromTemplate({ parentDir, folderName: name, teamNumber: '12345', teamName: 'Team', robotName: 'Robot', gitInit: false, ...all[name] });
      console.log(`== ${name}\n${r.log.join('\n')}`);
      if (!r.ok) fail(`${name}: ${r.error}`);
    }
  }
}
