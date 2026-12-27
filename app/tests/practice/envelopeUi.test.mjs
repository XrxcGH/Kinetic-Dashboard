// The expansion check in the UI.  The Rules rows from autoRuleRows for each
// envelopeCheck status, FieldProject.envelope filled by projectToField, field/envelopeDraw.ts's outline ops (each side,
// both field frames, nothing unless "risk"), the Calibrate step's line and link, the Extensions section, the Issues
// panel's envelope row, and the "risk of" wording (never "legal").  Every result comes from practice/legality.ts
// envelopeCheck: nothing here computes R105 again.  Synthetic robots only (made-up round numbers, generic names).
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultProject } from '../../src/autobuilder/model.ts';
import { autoRuleRows } from '../../src/autobuilder/math/score.ts';
import { rulesIssueRows } from '../../src/autobuilder/useAutoEstimate.ts';
import { projectToField } from '../../src/autobuilder/fieldProject.ts';
import { DEFAULT_ENVELOPE_BOX, envelopeCheck } from '../../src/practice/legality.ts';
import { ENVELOPE_DASH, ENVELOPE_LABEL_PRIO, drawEnvelopeOutline, envelopeOutlineOps } from '../../src/field/envelopeDraw.ts';
import { footprintCornersAt, pedroHeadingToFrame, pedroPointToFrame } from '../../src/field/routePlan.ts';

const read = (rel) => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8');

/** A lift calibrated over `travel` inches (100 ticks per inch) with a soft limit at `max` inches. */
const lift = (name, travel, max) => ({
  name,
  xIn: 0,
  yIn: 0,
  headingDeg: 0,
  kinetic: { version: 2, type: 'lift', units: 'in', ticksPerUnit: 100, calibration: { zeroTicks: 0, topTicks: travel * 100, encoderSign: 1 }, limits: { min: 0, max } },
});

/** A 16 x 16 in frame with no bumpers, an envelope, and mechanisms. */
function project(envelope, mechanisms = []) {
  const p = defaultProject();
  p.robot = { ...p.robot, widthIn: 16, lengthIn: 16, bumperIn: 0, mechanisms };
  if (envelope !== undefined) p.robot.envelope = envelope;
  return p;
}
const env = (extensions, patch = {}) => ({ longAxis: 'length', heightIn: 16, extensions, ...patch });
/** A season with the R105 box. */
const R105_PACK = { periods: [], cues: [], rules: [{ id: 'R105', headline: 'Expansion', penalty: 'none', check: { kind: 'expansionBox', in: [18, 24, 29] } }] };
const rulesOf = (p, pack = R105_PACK) => autoRuleRows({ pack, project: p, auto: { command: { type: 'sequential', children: [] } }, timelines: [] });
const envelopeRows = (p) => rulesOf(p).filter((r) => r.kind === 'envelope');

// ------------------------------------------------------------------------------------------------ Rules rows

test('Rules rows: no envelope, or one Kinetic cannot read, adds nothing', () => {
  assert.deepEqual(envelopeRows(project(undefined)), []);
  assert.deepEqual(envelopeRows(project({ longAxis: 'sideways', heightIn: 10, extensions: [] })), []);
  assert.deepEqual(rulesOf(project(undefined)), []);
});

test('Rules rows: inside the box adds nothing', () => {
  const p = project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 4 }]));
  assert.equal(envelopeCheck(p.robot.envelope, p.robot, p.robot.mechanisms).status, 'inside');
  assert.deepEqual(envelopeRows(p), []);
});

test('Rules rows: a risk gives one row per issue, with the rule, "risk of", and the Extensions focus', () => {
  const p = project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 10 }, { name: 'Mast', side: 'up', mechanicalMaxIn: 31 }]));
  const check = envelopeCheck(p.robot.envelope, p.robot, p.robot.mechanisms);
  assert.equal(check.status, 'risk');
  const rows = envelopeRows(p);
  assert.equal(rows.length, check.issues.length);
  assert.equal(rows.length, 2);
  rows.forEach((r, i) => {
    assert.equal(r.id, `rules:envelope:${i}`);
    assert.equal(r.rule, 'R105');
    assert.equal(r.level, 'warning');
    assert.equal(r.where, 'Project settings · Extensions');
    assert.deepEqual(r.focus, {}, 'the Issues panel opens Project settings from the id; nothing moves on the field');
    assert.equal(r.message, check.issues[i].text.replace(/\.$/, ''), 'the words are envelopeCheck’s own');
    assert.match(r.message, /risk of R105$/);
  });
  assert.equal(rows[0].message, '26 in front to back is over the 24 in limit: risk of R105');
  assert.equal(rows[1].message, '31 in tall is over the 29 in limit: risk of R105');
  // the rows keep every other row as it was (the envelope rows come before "longer than AUTO")
  assert.deepEqual(rulesOf(p).map((r) => r.kind), ['envelope', 'envelope']);
});

test('Rules rows: unknown reaches and software stops are rows too, and the pack sets the box', () => {
  const unknown = project(env([{ name: 'Arm', side: 'back', mechanism: 'Missing arm' }]));
  const u = envelopeRows(unknown);
  assert.equal(envelopeCheck(unknown.robot.envelope, unknown.robot, []).status, 'unknown');
  assert.equal(u.length, 1);
  assert.match(u[0].message, /^Arm: the robot has no mechanism named "Missing arm", so its reach is not known$/);

  const soft = project(env([{ name: 'Lift', side: 'up', softwareMaxIn: 20 }]));
  const s = envelopeRows(soft);
  assert.equal(s.length, 1);
  assert.match(s[0].message, /Software stops do not count for R105/);

  // a pack with its own expansion box and rule id
  const pack = { periods: [], cues: [], rules: [{ id: 'R999', headline: 'Expansion', penalty: 'none', check: { kind: 'expansionBox', in: [20, 30, 40] } }] };
  const big = project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 6 }]));
  assert.deepEqual(rulesOf(big, pack).filter((r) => r.kind === 'envelope'), [], '22 in fits a 30 in long side');
  const over = project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 16 }]));
  const rows = rulesOf(over, pack).filter((r) => r.kind === 'envelope');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rule, 'R999');
  assert.match(rows[0].message, /risk of R999$/);
});

test('Rules rows: a season without a size limit, or no season, adds nothing', () => {
  const p = project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 16 }]));
  assert.equal(envelopeRows(p).length, 1);
  for (const pack of [null, { ...R105_PACK, rules: [] }]) assert.deepEqual(rulesOf(p, pack).filter((r) => r.kind === 'envelope'), []);
});

test('Rules rows: a mechanism reach is read from its calibration, never copied', () => {
  const p = project(env([{ name: 'Lift', side: 'up', mechanism: 'Lift' }]), [lift('Lift', 30, 28)]);
  assert.match(envelopeRows(p)[0].message, /^30 in tall is over the 29 in limit: risk of R105$/);
  p.robot.mechanisms = [lift('Lift', 20, 19)];
  assert.deepEqual(envelopeRows(p), [], 'a shorter calibration changes the answer');
});

test('Rules rows reach the Issues panel as rows of the Rules group with the same words', () => {
  const p = project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 10 }]));
  const issues = rulesIssueRows(rulesOf(p));
  assert.deepEqual(issues, [
    { id: 'rules:envelope:0', level: 'warning', group: 'rules', message: '26 in front to back is over the 24 in limit: risk of R105', where: 'Project settings · Extensions', focus: {} },
  ]);
});

// ------------------------------------------------------------------------------------------------ FieldProject.envelope

test('projectToField fills envelope from envelopeCheck, and leaves it out without an envelope', () => {
  assert.equal('envelope' in projectToField(project(undefined), 'autobuilder', 'x'), false);
  assert.equal('envelope' in projectToField(project({ longAxis: 'up', heightIn: 1, extensions: [] }), 'autobuilder', 'x'), false);

  const risk = project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 10 }, { name: 'Arm', side: 'left', mechanicalMaxIn: 3 }]));
  const f = projectToField(risk, 'autobuilder', 'the open Auto Builder project');
  const check = envelopeCheck(risk.robot.envelope, risk.robot, risk.robot.mechanisms);
  assert.deepEqual(f.envelope, { status: 'risk', text: check.text, shortText: 'Risk of R105', sides: { front: 10, back: 0, left: 3, right: 0 } });
  assert.equal(f.envelope.text, 'Risk of R105: 26 in front to back (limit 24 in) and 19 in side to side (limit 18 in)');
  assert.notEqual(f.envelope.sides, check.sides, 'a copy, not the check’s own object');

  const inside = projectToField(project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 1 }])), 'folder', 'x').envelope;
  assert.equal(inside.status, 'inside');
  assert.equal(inside.shortText, inside.text);

  // the season's box is passed in; a season without one draws no check
  assert.equal('envelope' in projectToField(risk, 'folder', 'x', null), false);
  assert.equal((read('autobuilder/fieldBridge.ts').match(/projectToField\([^;]*envelopeBoxFor\(activeSeason\(\)\.pack\)\)/g) ?? []).length, 2);
  const box = { ...DEFAULT_ENVELOPE_BOX, shortIn: 24, longIn: 30, rule: 'R999' };
  assert.equal(projectToField(risk, 'folder', 'x', box).envelope.status, 'inside');
  // every other field is as before
  const plain = projectToField(project(undefined), 'folder', 'x');
  const withEnv = projectToField(risk, 'folder', 'x');
  delete withEnv.envelope;
  assert.deepEqual(withEnv, plain);
});

// ------------------------------------------------------------------------------------------------ envelopeDraw

const S = 141.348;
const base = (patch = {}) => ({
  x: 72,
  y: 72,
  headingRad: 0,
  frame: 'pedro',
  fieldSizeIn: S,
  robot: { w: 16, l: 16 },
  sides: { front: 0, back: 0, left: 0, right: 0 },
  status: 'risk',
  text: 'Risk of R105: 26 in front to back (limit 24 in)',
  shortText: 'Risk of R105',
  ...patch,
});
const near = (a, b) => a.every((p, i) => Math.abs(p[0] - b[i][0]) < 1e-9 && Math.abs(p[1] - b[i][1]) < 1e-9);

test('envelopeDraw: nothing unless the check says risk', () => {
  for (const status of ['inside', 'unknown', 'none']) assert.deepEqual(envelopeOutlineOps(base({ status, sides: { front: 6, back: 0, left: 0, right: 0 } })), []);
  assert.deepEqual(envelopeOutlineOps(base({ x: Number.NaN })), []);
  assert.deepEqual(envelopeOutlineOps(base({ robot: { w: 0, l: 16 } })), []);
});

test('envelopeDraw: each side grows the robot box on that side only (pedro frame, heading 0)', () => {
  // corners: front-left, front-right, rear-right, rear-left; forward is +x, left is +y
  const cases = {
    front: [[86, 80], [86, 64], [64, 64], [64, 80]],
    back: [[80, 80], [80, 64], [58, 64], [58, 80]],
    left: [[80, 86], [80, 64], [64, 64], [64, 86]],
    right: [[80, 80], [80, 58], [64, 58], [64, 80]],
  };
  for (const [side, want] of Object.entries(cases)) {
    const sides = { front: 0, back: 0, left: 0, right: 0, [side]: 6 };
    const ops = envelopeOutlineOps(base({ sides }));
    assert.deepEqual(ops.map((o) => o.op), ['outline', 'badge', 'text'], side);
    assert.ok(near(ops[0].points, want), `${side}: ${JSON.stringify(ops[0].points)}`);
    assert.deepEqual(ops[0].dash, ENVELOPE_DASH);
    assert.deepEqual(ops[1], { op: 'badge', at: ops[0].points[0], glyph: '!' });
    assert.deepEqual(ops[2], { op: 'text', at: ops[0].points[0], text: base().text, shortText: 'Risk of R105' });
  }
  // a height-only risk: the outline is the bumpers, still with its badge and words
  assert.ok(near(envelopeOutlineOps(base())[0].points, [[80, 80], [80, 64], [64, 64], [64, 80]]));
});

test('envelopeDraw: the ftc frame gives the same Pedro outline, turns with the heading, and keeps the off-center box', () => {
  const sides = { front: 6, back: 1, left: 2, right: 3 };
  const h = 0.7;
  const center = [2, -1];
  const pedro = envelopeOutlineOps(base({ sides, headingRad: h, center, x: 50, y: 90 }));
  const [fx, fy] = pedroPointToFrame('ftc', S, 50, 90);
  const ftc = envelopeOutlineOps(base({ sides, headingRad: pedroHeadingToFrame('ftc', h), center, x: fx, y: fy, frame: 'ftc' }));
  assert.ok(near(ftc[0].points, pedro[0].points), 'the same field outline from either frame');
  const want = footprintCornersAt(50, 90, h, { w: 16 + 2 + 3, l: 16 + 6 + 1, center: [center[0] + (6 - 1) / 2, center[1] + (2 - 3) / 2] });
  assert.ok(near(pedro[0].points, want));
});

/** A canvas that records what is drawn. */
function fakeCtx() {
  const calls = [];
  const ctx = new Proxy(
    { calls },
    {
      get(t, k) {
        if (k in t) return t[k];
        return (...args) => calls.push([k, ...args]);
      },
      set(t, k, v) {
        calls.push([`=${String(k)}`, v]);
        return true;
      },
    },
  );
  return ctx;
}
function fakeKit(patch = {}) {
  const log = { paths: [], blocks: [], labels: [], texts: [], chips: [] };
  const kit = {
    toScreen: (x, y) => [x * 2, 300 - y * 2],
    placer: {
      path: (pts, close) => log.paths.push({ pts: [...pts], close }),
      block: (x, y, r) => log.blocks.push([x, y, r]),
      label: (spec) => {
        log.labels.push(spec);
        spec.draw({ x: 1, y: 2, w: spec.w, h: spec.h }, false);
      },
    },
    measure: (text) => ({ w: text.length * 6, h: 16, text: { x: 4, y: 1, w: text.length * 6, h: 14 } }),
    around: () => [[0, 0]],
    chip: (text, box) => log.chips.push({ text, box }),
    onText: (text, x, y) => log.texts.push([text, x, y]),
    colors: { line: 'warn', fill: 'panel', glyph: 'text' },
    badgeFont: '800 11px sans-serif',
    badgeR: 7,
    maxTextW: 1000,
    ...patch,
  };
  return { kit, log };
}

test('drawEnvelopeOutline: a dashed outline, a "!" badge, and the words on a chip, all in the frame’s label layout', () => {
  const ctx = fakeCtx();
  const { kit, log } = fakeKit();
  const ops = drawEnvelopeOutline(ctx, base({ sides: { front: 6, back: 0, left: 0, right: 0 } }), kit);
  assert.equal(ops.length, 3);
  assert.ok(ctx.calls.some((c) => c[0] === 'setLineDash' && c[1].join() === ENVELOPE_DASH.join()), 'dashed');
  assert.ok(ctx.calls.some((c) => c[0] === 'fillText' && c[1] === '!'), 'the "!" badge');
  assert.deepEqual(log.texts.map((t) => t[0]), ['!']);
  assert.equal(log.paths.length, 1);
  assert.equal(log.paths[0].close, true);
  assert.equal(log.paths[0].pts.length, 8);
  assert.deepEqual(log.blocks, [[86 * 2, 300 - 80 * 2, 8]]);
  assert.equal(log.labels.length, 1);
  assert.equal(log.labels[0].prio, ENVELOPE_LABEL_PRIO);
  assert.equal(log.labels[0].keep, true);
  assert.deepEqual(log.chips.map((c) => c.text), ['Risk of R105: 26 in front to back (limit 24 in)']);

  // a narrow canvas or a small field gets the short words
  const narrow = fakeKit({ maxTextW: 100 });
  drawEnvelopeOutline(fakeCtx(), base(), narrow.kit);
  assert.deepEqual(narrow.log.chips.map((c) => c.text), ['Risk of R105']);
  const small = fakeKit({ short: true });
  drawEnvelopeOutline(fakeCtx(), base(), small.kit);
  assert.deepEqual(small.log.chips.map((c) => c.text), ['Risk of R105']);

  // nothing at all when inside
  const quiet = fakeCtx();
  const none = fakeKit();
  assert.deepEqual(drawEnvelopeOutline(quiet, base({ status: 'inside' }), none.kit), []);
  assert.equal(quiet.calls.length, 0);
  assert.deepEqual(none.log, { paths: [], blocks: [], labels: [], texts: [], chips: [] });
});

test('envelopeDraw.ts stays pure: only type imports and the pure frame helpers', () => {
  const src = read('field/envelopeDraw.ts');
  const runtime = [...src.matchAll(/^import (?!type )[^;]*from '([^']+)';/gm)].map((m) => m[1]);
  assert.deepEqual(runtime, ['./routePlan.ts']);
  const imports = [...src.matchAll(/^import [^;]*from '([^']+)';/gm)].map((m) => m[1]);
  assert.ok(imports.every((m) => !/autobuilder|practice\//.test(m)), 'the field layer never imports the Auto Builder or the practice code');
});

// ------------------------------------------------------------------------------------------------ the Field widget

test('the Field widget draws the outline through one drawEnvelopeOutline call, only for a risk, at the live robot', () => {
  const w = ['FieldWidget.tsx', 'fieldFrame.ts', 'fieldRobots.ts', 'fieldMarks.ts', 'fieldReadout.ts', 'fieldTopics.ts', 'fieldExport.ts', 'fieldToolList.ts', 'FieldToolChips.tsx', 'FieldFoot.tsx'].map((f) => read(`widgets/special/${f}`)).join('\n');
  assert.equal((w.match(/drawEnvelopeOutline\(/g) ?? []).length, 1);
  assert.match(w, /import \{ drawEnvelopeOutline \} from '\.\.\/\.\.\/field\/envelopeDraw';/);
  assert.match(w, /const env = project\?\.envelope;\n\s+if \(env\?\.status === 'risk'\)\n\s+drawEnvelopeOutline\(/);
  assert.match(w, /project: projectRef\.current,/, 'the open project');
  const call = w.slice(w.indexOf('drawEnvelopeOutline(\n'));
  assert.match(call, /\{ x: sh\.x, y: sh\.y, headingRad: sh\.h, frame: 'pedro', fieldSizeIn: S, robot: \{ w: rs\.w, l: rs\.l \}, center, sides: env\.sides/);
  assert.match(call, /colors: \{ line: P\.warn, fill: P\.panel, glyph: P\.text \}/, 'theme colors: --text on --panel for the words');
  assert.doesNotMatch(w, /from '\.\.\/\.\.\/(autobuilder|practice)\//, 'widgets never import the Auto Builder or the practice code');
});

// ------------------------------------------------------------------------------------------------ the Calibrate step

test('Calibrate: one line for a mechanism an extension names, with its reach, the check, and the Extensions link', () => {
  const cal = read('pages/mechanisms/CalibrateStep.tsx');
  assert.match(cal, /envelopeCheck\(robotEnvelope\(robot\), robot, robot\.mechanisms, envelopeBoxFor\(pack\)\)/, 'the one R105 function, as merged');
  assert.match(cal, /const mine = result\.reaches\.filter\(\(r\) => r\.mechanism === mechanism\);\n\s+if \(!mine\.length\) return null;/, 'nothing for a mechanism no extension names');
  assert.match(cal, /return `\$\{mine\.map\(reachWords\)\.join\('; '\)\}\. \$\{result\.text\}\.`;/);
  assert.match(cal, /<EnvelopeLine name=\{name\} \/>/);
  assert.match(cal, /Set up extensions/);
  assert.match(cal, /setDialog\(\{ kind: 'project', tab: 'controller' \}\)/);
  assert.match(cal, /navigate\('autobuilder', \{ projectSettings: 'extensions' \}\)/);
  assert.match(cal, /<strong>Expansion check:<\/strong>/);
  assert.doesNotMatch(cal, /\.limits\.(lengthIn|widthIn|heightIn)|> *29|shortIn|longIn/, 'it runs no comparison of its own');

  // the words it shows, from envelopeCheck (reachWords: name, reach, where, and the source)
  const p = project(env([{ name: 'Lift', side: 'up', mechanism: 'Lift' }]), [lift('Lift', 30, 28)]);
  const check = envelopeCheck(p.robot.envelope, p.robot, p.robot.mechanisms);
  const r = check.reaches[0];
  assert.equal(`${r.name} reaches ${Math.round(r.reachIn * 10) / 10} in from the floor (hard stops). ${check.text}.`, 'Lift reaches 30 in from the floor (hard stops). Risk of R105: 30 in tall (limit 29 in).');
  assert.match(cal, /const where = r\.side === 'up' \? 'from the floor' : `past the \$\{r\.side\} bumper`;/);
  assert.match(cal, /const from = r\.source === 'software' \? 'software stop only' : 'hard stops';/);
});

// ------------------------------------------------------------------------------------------------ the dialog and the Issues panel

/** The Extensions section, its result, and one extension. */
const extensionFiles = ['ExtensionsSection', 'EnvelopeResultView', 'ExtensionItem'].map((f) => `autobuilder/panels/projectSettings/${f}.tsx`);

test('Project settings: an Extensions section after the named commands, written through robot.envelope', () => {
  const d = read('autobuilder/panels/ProjectSettingsDialog.tsx');
  const ctl = read('autobuilder/panels/projectSettings/ControllerTab.tsx');
  assert.ok(ctl.indexOf('<ExtensionsSection />') > ctl.indexOf('ab-named-add'), 'after the named-command fields');
  const sec = extensionFiles.map(read).join('\n');
  assert.match(sec, /envelopeCheck\(env, r, r\.mechanisms, box\)/);
  assert.match(sec, /const env = robotEnvelope\(r\);/);
  assert.match(sec, /extensionReach\(x, mechanisms, box\)/, 'a mechanism reach is read, shown read only');
  for (const label of ['Long side of the box', 'Robot height', 'Add extension', 'Reach from', 'Mechanical reach', 'Software stop', 'Hard stops', 'Software stops do not count for'])
    assert.ok(sec.includes(label), label);
  assert.match(sec, /aria-label=\{`Remove extension \$\{x\.name\}`\}/);
  assert.match(sec, /role="status" aria-live="polite"/);
  // an envelope Kinetic cannot read is never replaced by an edit: only "Replace it" writes over it
  assert.ok(sec.indexOf('{!foreign && (') > sec.indexOf('Replace it'), 'the editors are hidden for an unreadable envelope');
  assert.ok(sec.indexOf('{!foreign && (') < sec.indexOf('label="Long side of the box"'));
  // removing an extension keeps the focus in the section
  assert.match(sec, /addRef\.current\?\.focus\(\);/);
  assert.match(sec, /useNav\(\(s\) => s\.params\.projectSettings === 'extensions'\)/, 'opened at Extensions from a lint row or the Calibrate link');
  assert.match(d, /import '\.\/envelope\.css';/);
});

test('Issues panel: the envelope row opens Project settings at Extensions and keeps the S55 marker', () => {
  const t = read('autobuilder/panels/IssuesPanel.tsx');
  assert.match(t, /The envelope row \(autoRuleRows/);
  assert.match(t, /if \(r\.id\.startsWith\('rules:envelope'\)\) \{\n\s+navigate\('autobuilder', \{ projectSettings: 'extensions' \}\);\n\s+setDialog\(\{ kind: 'project', tab: 'controller' \}\);/);
  assert.equal((t.match(/envelopeCheck\(/g) ?? []).length, 0, 'the rows come only through autoRuleRows (never listed twice)');
});

/** The code without its comments (the comments may say "never legal"). */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/ \/\/ .*$/gm, '');

test('the words say "risk of" a rule, never "legal"', () => {
  for (const rel of ['field/envelopeDraw.ts', 'autobuilder/panels/envelope.css', 'autobuilder/fieldProject.ts']) assert.doesNotMatch(code(read(rel)), /\b(il)?legal\b/i, rel);
  for (const rel of extensionFiles) assert.doesNotMatch(code(read(rel)), /\b(il)?legal\b/i, rel);
  const cal = code(read('pages/mechanisms/CalibrateStep.tsx'));
  assert.doesNotMatch(cal.slice(cal.indexOf('const inch1')), /\b(il)?legal\b/i);
  const s = code(read('autobuilder/math/score.ts'));
  assert.doesNotMatch(s.slice(s.indexOf('const env = envelopeCheck(')), /\b(il)?legal\b/i);
  // every check text the UI shows
  const p = project(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 10 }, { name: 'Lift', side: 'up', softwareMaxIn: 20 }]));
  const check = envelopeCheck(p.robot.envelope, p.robot, p.robot.mechanisms);
  for (const t of [check.text, ...check.issues.map((i) => i.text), ...envelopeRows(p).map((r) => r.message)]) assert.doesNotMatch(t, /\b(il)?legal\b/i, t);
  assert.ok(envelopeRows(p).some((r) => /risk of R105/.test(r.message)));
});

// (team data is guarded for every file by tests/teamAgnostic.test.mjs)
test('the new files use LF line endings', () => {
  for (const rel of ['field/envelopeDraw.ts', 'autobuilder/panels/envelope.css']) assert.doesNotMatch(read(rel), /\r\n/, rel);
});
