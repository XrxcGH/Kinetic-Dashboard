// Text checks of the Mechanisms page shell: its navigation entry right
// after Tunables, its nav icon, the Test Day links, the UI audit's scenario, the one project writer (the Auto Builder's
// editProject and saveFiles.ts save), and the GainEditor sources.  No TSX imports (node runs .ts only).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCss } from '../helpers/css.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = path.join(APP, 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

/** The page entries in order, parsed the way the UI audit's readPages() does. */
function pageEntries() {
  const src = read('pages/index.ts');
  const start = src.indexOf('export const pages');
  const body = src.slice(start, src.indexOf('];', start));
  const re = /\bid:\s*'([^']+)',\s*label:\s*'([^']+)'/g;
  const hits = [];
  let m;
  while ((m = re.exec(body))) hits.push({ id: m[1], label: m[2], at: m.index });
  return hits.map((h, i) => {
    const chunk = body.slice(h.at, i + 1 < hits.length ? hits[i + 1].at : body.length);
    return { id: h.id, label: h.label, section: /section:\s*'([^']+)'/.exec(chunk)?.[1], optional: /optional:\s*true/.test(chunk), chunk };
  });
}

/** One NAV_ICONS entry's source, or null. */
function navIcon(id) {
  const src = read('shell/NavIcons.tsx');
  const body = src.slice(src.indexOf('const NAV_ICONS'));
  const m = new RegExp(`\\n\\s*${id}:\\s*(\\(|<)`).exec(body);
  if (!m) return null;
  const from = m.index + m[0].length;
  const next = body.slice(from).search(/\n {2}(\/\/|[a-z]+:)/);
  return body.slice(from, next < 0 ? undefined : from + next).trim();
}

test('pages/index.ts lists Mechanisms right after Tunables, in Robot, always listed, with a hint', () => {
  const pages = pageEntries();
  const at = pages.findIndex((p) => p.id === 'tunables');
  assert.ok(at >= 0, 'tunables is listed');
  const next = pages[at + 1];
  assert.equal(next?.id, 'mechanisms');
  assert.equal(next.label, 'Mechanisms');
  assert.equal(next.section, 'Robot');
  assert.equal(next.optional, false, 'the Mechanisms page is always listed');
  assert.match(next.chunk, /component:\s*MechanismsPage\b/);
  assert.match(next.chunk, /hint:\s*'[^']{20,}'/);
  assert.match(read('pages/index.ts'), /import MechanismsPage from '\.\/MechanismsPage';/);
  assert.equal(pages.filter((p) => p.id === 'mechanisms').length, 1, 'listed once');
});

test('NAV_ICONS has a Mechanisms line icon, different from every other page icon', () => {
  const icon = navIcon('mechanisms');
  assert.ok(icon, 'NAV_ICONS has a mechanisms key');
  assert.match(icon, /<path\b/);
  assert.doesNotMatch(icon, /#[0-9a-f]{3,6}\b/i, 'currentColor only');
  for (const other of pageEntries().map((p) => p.id).filter((id) => id !== 'mechanisms')) {
    const o = navIcon(other);
    if (o) assert.notEqual(icon, o, `differs from the ${other} icon`);
  }
});

test('Test Day links to Mechanisms next to each Drive Tuning link', () => {
  const src = read('pages/TestDayPage.tsx');
  const drive = [...src.matchAll(/navigate\('drivetuning'\)/g)].map((m) => m.index);
  const mech = [...src.matchAll(/navigate\('mechanisms'\)/g)].map((m) => m.index);
  assert.ok(drive.length >= 1);
  assert.equal(mech.length, drive.length, 'one Mechanisms link per Drive Tuning link');
  drive.forEach((d, i) => {
    assert.ok(mech[i] > d && mech[i] - d < 600, 'the Mechanisms link follows its Drive Tuning link');
  });
});

test('the UI audit walks the Mechanisms page in its own function', () => {
  const audit = path.join(APP, 'scripts', 'ui-audit');
  const visits = fs.readFileSync(path.join(audit, 'visit-page.mjs'), 'utf8');
  const src = fs.readFileSync(path.join(audit, 'visits', 'mechanisms.mjs'), 'utf8');
  assert.match(src, /async function visitMechanisms\(page, combo, p\)/);
  assert.match(visits, /if \(p\.id === 'mechanisms'\) await visitMechanisms\(page, combo, p\);/);
  const fn = src.slice(src.indexOf('async function visitMechanisms'), src.indexOf('async function visitHubGuard'));
  for (const sel of ['data-mech-new', 'data-mech-type="lift"', 'data-mech-create', 'data-mech-add-motor', 'data-mech-step', 'data-mech-remove']) {
    assert.ok(fn.includes(sel), `the scenario uses ${sel}`);
  }
  assert.doesNotMatch(fn, /data-mech-save|testStart/, 'the scenario neither saves nor starts a test');
});

test('the page and its steps carry the selectors the audit scenario uses', () => {
  const page = read('pages/MechanismsPage.tsx');
  const type = read('pages/mechanisms/TypeStep.tsx');
  const devices = read('pages/mechanisms/DevicesStep.tsx');
  for (const attr of ['data-mech-new', 'data-mech-create', 'data-mech-step', 'data-mech-remove']) assert.ok(page.includes(attr), attr);
  assert.ok(type.includes('data-mech-type={t}') && type.includes('data-mech-body="type"'));
  assert.ok(devices.includes('data-mech-add-motor') && devices.includes('data-mech-body="devices"') && devices.includes('data-mech-motor={i}'));
  for (const id of ['calibrate', 'check', 'tune', 'save']) assert.ok(page.includes(`'${id}'`), `step ${id}`);
});

test('mechanisms are kept only through the Auto Builder project (editProject and saveFiles.ts save), writing only kinetic', () => {
  const files = ['pages/MechanismsPage.tsx', 'pages/mechanisms/TypeStep.tsx', 'pages/mechanisms/DevicesStep.tsx'];
  for (const f of files) {
    const src = read(f);
    assert.doesNotMatch(src, /native\.(autos|source|fs)\./, `${f}: no direct file access`);
    assert.doesNotMatch(src, /JSON\.parse|readFile|writeFile/, `${f}: no second reader or writer of kinetic.project.json`);
    assert.doesNotMatch(src, /WriteToCodeModal/, `${f}: no import of the Tunables code writer`);
  }
  const page = read('pages/MechanismsPage.tsx');
  assert.match(page, /useAutoBuilder\.getState\(\)\.editProject\(/);
  assert.match(page, /import \{[^}]*\bsaveProject\b[^}]*\} from '\.\.\/autobuilder\/files\/saveFiles'/);
  assert.match(page, /saveProject\(/);
  assert.match(page, /reduceMechanisms/, 'the wizard state uses mechanismStore reducers');
  // a new mechanism is added with the Auto Builder's own keys at the robot's center; existing entries get only kinetic
  assert.match(page, /\{ name: c\.name, xIn: 0, yIn: 0, headingDeg: 0, kinetic: c\.kinetic \}/);
  assert.match(page, /next\.kinetic = c\.kinetic/);
});

test('GainEditor: tunable, topic, and test sources; existing callers keep id and quick', () => {
  const src = read('tuning/GainEditor.tsx');
  assert.match(src, /kind: 'tunable'; id: string/);
  assert.match(src, /kind: 'topic'; name: string/);
  assert.match(src, /kind: 'test';/);
  assert.match(src, /testSession\.apply\(/, 'test source applies with testApply');
  assert.match(src, /testSession\.read\(/, 'and reads back with testRead');
  assert.ok(src.indexOf('testSession.apply(') < src.lastIndexOf('testSession.read(src.target'), 'apply, then read');
  assert.match(src, /power at 12 V/);
  assert.match(src, /Not saved/);
  assert.match(src, /units\?: string/);
  for (const name of ['topicGainName', 'isTunableGain', 'gainLabel', 'gainValue', 'tuneValue', 'GainEditor']) {
    assert.match(src, new RegExp(`export (async )?function ${name}\\b`), `${name} is still exported`);
  }
  const caller = read('widgets/special/TunerWidgets.tsx');
  assert.match(caller, /<GainEditor key=\{id\} id=\{id\} quick=/, 'the tuner widgets still pass id and quick');
});

test('mechanisms.css uses theme tokens only (both themes), no fixed colors', () => {
  const css = readCss('pages/mechanisms/mechanisms.css');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'no hex colors');
  assert.doesNotMatch(css, /\brgba?\(/i, 'no rgb colors');
  assert.doesNotMatch(css, /line-clamp|text-overflow:\s*ellipsis/, 'text wraps instead of being cut');
});

test('changing units or type asks first when it would clear work, and the Type step shows its own problems', () => {
  const page = read('pages/MechanismsPage.tsx');
  const type = read('pages/mechanisms/TypeStep.tsx');
  // the units select goes through the page's confirmation, not straight to edit
  assert.match(page, /onEdit=\{\(patch\) => void editTypeStep\(patch\)\}/);
  const units = page.slice(page.indexOf('const editTypeStep'), page.indexOf('let body'));
  assert.match(units, /patch\.units !== kinetic\.units/);
  assert.match(units, /askConfirm\(/);
  // a type change counts the motor model, servo, feed, and motors a non-motor type drops as work to lose
  const change = page.slice(page.indexOf('const changeType'), page.indexOf('const editTypeStep'));
  for (const what of ['physics?.motor', 'k.servo', 'k.feed', 'keepsMotors']) assert.ok(change.includes(what), what);
  // units and gravity problems (for example cosine gravity in ticks) show under the units, not only in the rail tooltip
  assert.match(page, /TYPE_FIELDS = new Set\(\['name', 'type', 'units', 'gains\.gravity'\]\)/);
  assert.match(type, /<Issues list=\{issues\} \/>/);
});

test('Devices number fields put back text they cannot use (gearing stays above 0 and is never emptied)', () => {
  const devices = read('pages/mechanisms/DevicesStep.tsx');
  assert.match(devices, /positive && n <= 0/);
  assert.match(devices, /if \(required\) setText\(shown\)/);
  const gearing = devices.slice(devices.indexOf('label={`Gearing after the motor'), devices.indexOf('{lift && ('));
  assert.match(gearing, /positive\s+required/);
});

test('1.9.13: the project bar offers no Save while there is nothing to save, and says where mechanisms go', () => {
  const page = read('pages/MechanismsPage.tsx');
  assert.match(page, /const nothing = none && !dirty && !hasAny;/);
  assert.match(page, /disabled=\{nothing \|\| \(!dirty && !none\)\}/);
  assert.match(page, /title=\{nothing \? 'Nothing to save yet: add a mechanism first'/);
  assert.match(page, /Mechanisms are saved in kinetic\.project\.json with your autos\./);
  assert.match(page, /onClick=\{\(\) => navigate\('autobuilder'\)\}/);
});

test('the hand calibration steps are a numbered list, with a rule of their own', () => {
  const css = readCss('pages/mechanisms/mechanisms.css');
  const rules = [...css.matchAll(/^\.mx-steps \{([^}]*)\}/gm)].map((m) => m[1]);
  assert.equal(rules.length, 1, 'one rule for the class');
  assert.match(rules[0], /list-style: decimal;/);
  assert.match(read('pages/MechanismsPage.tsx'), /<ol className="mx-steps-row"/, 'the setup steps row has its own class');
});

test('1.9.40: while the directions are not in the code, neither the card nor the list of steps says that Check is done', () => {
  const src = read('pages/MechanismsPage.tsx');
  assert.match(src, /st\.checked === 'done' && directions\s*\? \{ id: 'check', state: 'warn', text: directionStatus\(directions\), reason: directions \}/);
  assert.match(src, /st\.checked === 'done' && warning \? directionStatus\(warning\) : statusSummary\(st\)/);
});

test('1.9.40: no page that fills the window is a scroll container, so a script cannot scroll it', () => {
  assert.match(read('styles/theme/page.css'), /\.page\.fill \{[^}]*overflow: clip;/);
});
