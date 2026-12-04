// The status bar's middle (src/shell/StatusBar.tsx): its tooltip starts with exactly the text the middle shows at full
// width ("Team 12345 · Robot · ■ Auto · Stopped"), so whatever a narrow bar drops or cuts is in it word for word (the UI
// audit's clip-text-allowed check looks for the visible text in the tooltip), and any extra detail (the team name, the
// competition-mode sentence) follows on lines of its own.
// centerTooltip and centerOpText are bundled with esbuild into a fresh OS temp folder; every other import of
// StatusBar.tsx is a stand-in (the two helpers use none of them).  Nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BAR = path.join(APP, 'src/shell/StatusBar.tsx');

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-statusbar-tip-'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `export { centerTooltip, centerOpText } from ${JSON.stringify(BAR.replace(/\\/g, '/'))};`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'statusbar-tip.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'stand-ins',
        setup(b) {
          // every import of StatusBar.tsx (React, the stores, the shell helpers) is one inert CommonJS module
          b.onResolve({ filter: /.*/ }, (a) => (a.importer && path.resolve(a.importer) === path.resolve(BAR) ? { path: a.path, namespace: 'stub' } : undefined));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'const any = () => new Proxy(function () {}, { get: (_t, k) => (k === "__esModule" ? false : any()), apply: () => any() }); module.exports = any();',
            loader: 'js',
          }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const OP = { name: 'Kinetic Device Tester', icon: '■', word: 'Stopped' };

test('the OpMode part as shown: icon, name, and state word', () => {
  assert.equal(M.centerOpText(OP), '■ Kinetic Device Tester · Stopped');
  assert.equal(M.centerOpText({ name: 'Auto' }), 'Auto');
  assert.equal(M.centerOpText(null), 'No OpMode');
});

test('the tooltip starts with exactly the visible text (no "(stopped)" rewording)', () => {
  const tip = M.centerTooltip({ team: 'Team 12345', robot: 'Robot (simulator)', op: OP, idle: 'Waiting for a robot' });
  assert.equal(tip, 'Team 12345 · Robot (simulator) · ■ Kinetic Device Tester · Stopped');
  assert.ok(tip.includes('■ Kinetic Device Tester · Stopped'), 'the clip-text-allowed check finds the visible OpMode text');
  assert.doesNotMatch(tip, /\(stopped\)/);
});

test('no team number, no OpMode, no robot', () => {
  assert.equal(M.centerTooltip({ team: '', robot: 'Recording', op: null, idle: 'Waiting for a robot' }), 'Recording · No OpMode');
  assert.equal(M.centerTooltip({ team: '', robot: null, op: null, idle: 'Waiting for a robot' }), 'Waiting for a robot');
});

test('detail follows on lines of its own; empty and repeated detail is left out', () => {
  const tip = M.centerTooltip({
    team: 'Team 12345',
    robot: null,
    op: null,
    idle: 'Competition mode is on',
    detail: ['Team 12345 Example Robotics', null, '  ', 'Kinetic stays off the robot while competition mode is on.'],
  });
  assert.deepEqual(tip.split('\n'), ['Team 12345 · Competition mode is on', 'Team 12345 Example Robotics', 'Kinetic stays off the robot while competition mode is on.']);
  assert.equal(M.centerTooltip({ team: '', robot: null, op: null, idle: 'Waiting for a robot', detail: ['Waiting for a robot'] }), 'Waiting for a robot');
});

test('the bar uses the helper for its title, from the same pieces it draws', () => {
  const src = fs.readFileSync(BAR, 'utf8');
  assert.match(src, /title=\{centerTip\}/);
  assert.match(src, /const centerTip = centerTooltip\(\{\s*team: teamText,/);
  assert.match(src, /op: opName \? \{ name: opName, icon: opState\?\.icon, word: opState\?\.word \} : null,/);
  // the visible OpMode part draws the same icon, name, and word
  assert.match(src, /\{opState && <span aria-hidden>\{opState\.icon\} <\/span>\}\s*\{opName\}\s*\{opState && <span className="muted"> · \{opState\.word\}<\/span>\}/);
  assert.match(src, /<span className="muted statusbar-text">\{idleText\}<\/span>/);
});
