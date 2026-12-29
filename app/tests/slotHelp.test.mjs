// Unit tests for src/dashboard/slotHelp.ts, the words and snippets behind the default tabs' empty states and the
// "Show me how" dialog (test U5).  Every slot and every bind has help; every snippet uses only
// the Kinetic library's real API (checked against the Java source); the copy is American English; and every docs link
// ("Open the guide") lands on a heading or an explicit <a id> that exists in docs/.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BIND_HELP,
  CARD_HELP,
  KINETIC_LOOP_SHIPPED,
  SLOT_HELP,
  helpFor,
  helpTitle,
  labelStart,
  notSentTitle,
  slotHelp,
  snippetText,
} from '../src/dashboard/slotHelp.ts';
import { BIND_IDS } from '../src/dashboard/roleBind.ts';
import { DEFAULT_TAB_DEFS, allSlotIds } from '../src/dashboard/defaultTabDefs.ts';

const JAVA = fileURLToPath(new URL('../../robot/src/com/kinetic/', import.meta.url));
const DOCS = fileURLToPath(new URL('../../docs/', import.meta.url));
const java = (file) => readFileSync(JAVA + file, 'utf8');

const ALL_HELP = [...Object.values(BIND_HELP), ...Object.values(CARD_HELP)];

// ---------------------------------------------------------------------------------------------- coverage

test('every bind in BIND_CATALOG has help, keyed by its own id', () => {
  assert.deepEqual(Object.keys(BIND_HELP).sort(), [...BIND_IDS].sort());
  for (const id of BIND_IDS) assert.equal(BIND_HELP[id].id, id);
  for (const [id, h] of Object.entries(CARD_HELP)) assert.equal(h.id, id);
});

test('every slot of the default tabs has a help entry, and no entry names a slot that does not exist', () => {
  const slots = allSlotIds();
  assert.equal(new Set(slots).size, slots.length, 'slot ids are unique');
  assert.deepEqual(Object.keys(SLOT_HELP).sort(), [...slots].sort());
  for (const [slot, ids] of Object.entries(SLOT_HELP)) {
    for (const id of ids) assert.ok(helpFor(id), `${slot}: ${id}`);
    assert.equal(new Set(ids).size, ids.length, `${slot}: no duplicates`);
  }
});

test("a slot's help covers each of its binds, in its row order", () => {
  for (const tab of DEFAULT_TAB_DEFS)
    for (const c of tab.columns)
      for (const s of c.slots) {
        // Cards found by kind (the Field, Mechanisms) have no binds; the next test covers them.
        if (!s.roles?.length) continue;
        const want = [...new Set(s.roles.map((b) => b.bind))];
        const have = SLOT_HELP[s.slot].filter((id) => BIND_IDS.includes(id));
        assert.deepEqual(have, want, s.slot);
      }
});

test('cards that list what the robot sends get their card help', () => {
  const byType = { 'input-group': ['robotButtons', 'commands', 'setpoints'], chooserGroup: ['autoChoices'], camera: ['camera'], mecanum: ['drive'], tunableList: ['tunables'], mechanisms: ['mechanism'], field: ['position'] };
  for (const tab of DEFAULT_TAB_DEFS)
    for (const c of tab.columns)
      for (const s of c.slots) {
        const allowed = byType[s.type];
        if (!allowed) continue;
        const ids = SLOT_HELP[s.slot];
        assert.equal(ids.length, 1, s.slot);
        assert.ok(allowed.includes(ids[0]), `${s.slot}: ${ids[0]}`);
      }
  assert.deepEqual(slotHelp('testing.sliders').map((h) => h.id), ['setpoints']);
  assert.deepEqual(slotHelp('setup.opMode'), []);
  assert.deepEqual(slotHelp('nope.nothing'), []);
  assert.deepEqual(slotHelp(undefined), []);
  assert.deepEqual(slotHelp('toString'), []);
});

// ---------------------------------------------------------------------------------------------- copy

const BRITISH = /\b(colour|behaviour|centre|licence|favour|honour|analyse|organise|recognise|initialise|cancelled|metre|grey)\w*/i;

function texts(h) {
  return [h.label, h.notFound, h.hint, h.why, h.note ?? '', h.snippet ?? ''];
}

test('the copy is complete, sentence case, American English, and names no team', () => {
  for (const h of ALL_HELP) {
    for (const k of ['label', 'notFound', 'hint', 'why']) assert.ok(typeof h[k] === 'string' && h[k].trim(), `${h.id}.${k}`);
    assert.ok(h.snippet || h.note, `${h.id}: a snippet or a note`);
    assert.equal(h.label, h.label.toLowerCase().replace(/apriltags/, 'AprilTags'), `${h.id}: label is lowercase`);
    assert.match(h.notFound, /^[A-Z][^.]*[a-z]$/, `${h.id}: title without a period`);
    assert.match(h.notFound, /^No .+ from the robot yet$/, `${h.id}: the words of every other card (missingTitle)`);
    for (const k of ['hint', 'why']) {
      assert.match(h[k], /^[A-Z@]/, `${h.id}.${k} starts a sentence`);
      assert.match(h[k], /\.$/, `${h.id}.${k} ends with a period`);
    }
    // One sentence (the loop time hint is the spec's two short sentences).
    if (h.id !== 'loopTime') assert.equal(h.hint.split(/\.\s+[A-Z]/).length, 1, `${h.id}: one sentence`);
    for (const t of texts(h)) {
      assert.doesNotMatch(t, BRITISH, `${h.id}: American English`);
      assert.doesNotMatch(t, /[–—]/, `${h.id}: no dashes`);
      assert.doesNotMatch(t, /\b(?:38063|18233|team \d+)\b/i, `${h.id}: no team`);
    }
  }
});

test('titles: the dialog title, the not-sent title, and sentence starts', () => {
  assert.equal(helpTitle(BIND_HELP.gamePiece), 'Send the game-piece sensor');
  assert.equal(notSentTitle(BIND_HELP.loopTime), "The loop time isn't sent yet");
  assert.equal(notSentTitle(BIND_HELP.mechanism), "Your mechanisms aren't sent yet");
  assert.equal(notSentTitle(CARD_HELP.robotButtons), "Robot buttons aren't sent yet");
  assert.equal(labelStart(BIND_HELP.speed.label), "The robot's speed");
  assert.equal(labelStart(''), '');
  for (const h of ALL_HELP) assert.ok(notSentTitle(h).length <= 40, `${h.id}: short enough for a small card`);
});

test('the snippet text puts the import lines first', () => {
  assert.equal(snippetText(BIND_HELP.battery), 'import com.kinetic.Kinetic;\n\nKinetic.battery(voltageSensor.getVoltage());');
  assert.match(snippetText(BIND_HELP.vision), /^import com\.kinetic\.Kinetic;\nimport com\.kinetic\.adapt\.KineticAdapters;\n\n/);
  if (!KINETIC_LOOP_SHIPPED) assert.equal(snippetText(BIND_HELP.loopTime), '');
});

test('docs links name a docs page that exists and a heading-style anchor', () => {
  for (const h of ALL_HELP) {
    assert.ok(existsSync(DOCS + h.doc.page), `${h.id}: docs/${h.doc.page}`);
    assert.match(h.doc.anchor, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `${h.id}: anchor slug`);
  }
  // Every bind links to a subheading of the robot API's "How the default tabs find your data" section.
  for (const id of BIND_IDS) {
    assert.equal(BIND_HELP[id].doc.page, 'robot-api.md', id);
    assert.match(BIND_HELP[id].doc.anchor, /^default-tabs-/, id);
  }
});

/** The slug rule of src/pages/docs/markdown.ts slugify (GitHub-style). */
const slugify = (text) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/**
 * The anchors a docs page has, as the app's docs page gives them (src/pages/docs/markdown.ts renderMarkdown): each ATX
 * heading outside fenced code, by the text it shows (links keep their text; backticks and emphasis marks drop), with
 * -1, -2, ... on a repeated slug; and every explicit <a id="..."> or <a name="..."> (kept by the renderer, found by
 * DocsPage's getElementById), such as robot-api.md's old "topic-names-the-built-in-widgets-look-for".
 */
function anchorsOf(markdown) {
  const out = new Set();
  const used = new Map();
  let fence = null;
  for (const line of markdown.split(/\r?\n/)) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    for (const a of line.matchAll(/<a\s+(?:[^>]*\s)?(?:id|name)\s*=\s*"([^"]+)"/gi)) out.add(a[1]);
    const h = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    const shown = h[1].replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/[`*]/g, '');
    const base = slugify(shown) || 'section';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}

const docAnchors = (page) => anchorsOf(readFileSync(DOCS + page, 'utf8'));

test('the anchor reader follows the docs page: duplicates, code fences, links, and explicit anchors', () => {
  const md = [
    '# Guide',
    '## Vision',
    '```powershell',
    '# not a heading',
    '```',
    '### Default tabs: game piece',
    '## Vision',
    '## The [field](x.md#y) and `Field/Robot`',
    '<a id="old-name"></a>',
  ].join('\n');
  assert.deepEqual(
    [...anchorsOf(md)].sort(),
    ['default-tabs-game-piece', 'guide', 'old-name', 'the-field-and-fieldrobot', 'vision', 'vision-1'],
  );
  // The robot API keeps the old section name as a working link (an explicit anchor) after the rename.
  const api = docAnchors('robot-api.md');
  for (const a of ['roles', 'how-cards-find-your-data', 'how-the-default-tabs-find-your-data', 'topic-names-the-built-in-widgets-look-for'])
    assert.ok(api.has(a), `robot-api.md#${a}`);
});

test('every docs link of the help (BIND_HELP and CARD_HELP) lands on an anchor that exists', () => {
  const cache = new Map();
  for (const h of ALL_HELP) {
    if (!cache.has(h.doc.page)) cache.set(h.doc.page, docAnchors(h.doc.page));
    assert.ok(cache.get(h.doc.page).has(h.doc.anchor), `${h.id}: docs/${h.doc.page}#${h.doc.anchor}`);
  }
  // Each bind has its own entry under "How the default tabs find your data" (tagCount shares the vision entry).
  const bindAnchors = new Set(BIND_IDS.map((id) => BIND_HELP[id].doc.anchor));
  assert.ok(bindAnchors.size >= BIND_IDS.length - 1, 'at most one shared default-tabs anchor');
});

// ---------------------------------------------------------------------------------------------- snippets use real API

// The library calls DEFAULT-TABS-SPEC §5 allows in snippets: root calls, and the builder methods after them.
const ROOTS = {
  Kinetic: ['battery', 'status', 'odometry', 'vision', 'mechanism', 'drive', 'topic', 'button', 'number', 'chooser', 'camera', 'driveMode', 'driveHeading', ...(KINETIC_LOOP_SHIPPED ? ['loop'] : [])],
  KineticAdapters: ['limelight', 'limelightHeading'],
};
const BUILDERS = {
  odometry: ['KineticOdometry', ['pose', 'velocity', 'send']],
  vision: ['KineticVision', ['valid', 'target', 'tagCount', 'robotPose', 'send']],
  mechanism: ['KineticMechanism', ['setpoint', 'measured', 'send']],
  drive: ['KineticDrive', ['wheels', 'send']],
  topic: ['KineticTopic', ['role', 'group', 'units', 'put']],
};
const CONSTANTS = { KineticRoles: ['GAME_PIECE'] };
// Nested types a snippet may name (Kinetic.DriveMode.FIELD reads as the use Kinetic.DriveMode).
const NESTED = { Kinetic: ['DriveMode'] };
const ANNOTATIONS = { KineticTunable: ['min', 'max'] };
const CLASS_FILE = { Kinetic: 'Kinetic.java', KineticAdapters: 'adapt/KineticAdapters.java', KineticRoles: 'KineticRoles.java', KineticTunable: 'KineticTunable.java' };

/** Skips a balanced (...) starting at s[i] === '('; returns the index after it. */
function skipParens(s, i) {
  let depth = 0;
  for (; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) return i + 1;
  }
  return i;
}

/** Every library use in a snippet: { cls, member, kind: 'call' | 'constant' | 'annotation' }. */
function libraryUses(code) {
  const uses = [];
  const re = /\b(Kinetic\w*)\.(\w+)/g;
  let m;
  while ((m = re.exec(code))) {
    const [, cls, member] = m;
    let i = m.index + m[0].length;
    if (code[i] !== '(') {
      uses.push({ cls, member, kind: 'constant' });
      continue;
    }
    uses.push({ cls, member, kind: 'call' });
    let end = skipParens(code, i);
    uses.push(...libraryUses(code.slice(i + 1, end - 1)));
    const builder = cls === 'Kinetic' ? BUILDERS[member] : undefined;
    // Chained builder calls: .name(...), and whatever their arguments use.
    let chain;
    const chainRe = /^\s*\.(\w+)\(/;
    while ((chain = chainRe.exec(code.slice(end)))) {
      uses.push({ cls: builder ? builder[0] : `${cls}.${member}()`, member: chain[1], kind: 'call' });
      const open = end + chain[0].length - 1;
      const close = skipParens(code, open);
      uses.push(...libraryUses(code.slice(open + 1, close - 1)));
      end = close;
    }
    re.lastIndex = end;
  }
  for (const a of code.matchAll(/@(Kinetic\w*)(?:\(([^)]*)\))?/g)) {
    uses.push({ cls: a[1], member: '', kind: 'annotation' });
    for (const attr of (a[2] ?? '').matchAll(/(\w+)\s*=/g)) uses.push({ cls: a[1], member: attr[1], kind: 'annotation' });
  }
  return uses;
}

function allowed(u) {
  if (u.kind === 'constant') return (CONSTANTS[u.cls] ?? []).includes(u.member) || (NESTED[u.cls] ?? []).includes(u.member);
  if (u.kind === 'annotation') return u.cls in ANNOTATIONS && (u.member === '' || ANNOTATIONS[u.cls].includes(u.member));
  if (u.cls in ROOTS) return ROOTS[u.cls].includes(u.member);
  const b = Object.values(BUILDERS).find(([cls]) => cls === u.cls);
  return !!b && b[1].includes(u.member);
}

test('the snippet reader finds roots, chains, constants, and annotations', () => {
  const uses = libraryUses('Kinetic.topic("A/b").role(KineticRoles.GAME_PIECE).put(x(1, y()));\n@KineticTunable(min = 0, max = 9)');
  assert.deepEqual(
    uses.map((u) => `${u.kind}:${u.cls}.${u.member}`),
    ['call:Kinetic.topic', 'call:KineticTopic.role', 'constant:KineticRoles.GAME_PIECE', 'call:KineticTopic.put', 'annotation:KineticTunable.', 'annotation:KineticTunable.min', 'annotation:KineticTunable.max'],
  );
  assert.ok(!allowed({ cls: 'Kinetic', member: 'loop', kind: 'call' }) || KINETIC_LOOP_SHIPPED);
  assert.ok(!allowed({ cls: 'KineticOdometry', member: 'teleport', kind: 'call' }));
});

test('every snippet uses only the allowed library API, and Kinetic.loop only once it has shipped', () => {
  for (const h of ALL_HELP) {
    const code = [h.snippet ?? '', h.note ?? ''].join('\n');
    for (const u of libraryUses(code)) assert.ok(allowed(u), `${h.id}: ${u.kind} ${u.cls}.${u.member}`);
    if (!KINETIC_LOOP_SHIPPED) assert.doesNotMatch(code, /Kinetic\.loop\b/, `${h.id}: Kinetic.loop has not shipped`);
    // A snippet that names a class shows its import line.
    for (const cls of ['KineticRoles', 'KineticAdapters', 'KineticTunable', 'Kinetic']) {
      if (new RegExp(`\\b${cls}\\b`).test(h.snippet ?? '')) assert.ok((h.imports ?? []).some((l) => l.endsWith(`.${cls};`)), `${h.id}: import ${cls}`);
    }
    for (const line of h.imports ?? []) {
      const m = /^import com\.kinetic\.((?:\w+\.)*)(\w+);$/.exec(line);
      assert.ok(m, `${h.id}: ${line}`);
      assert.ok(existsSync(JAVA + m[1].replace(/\./g, '/') + m[2] + '.java'), `${h.id}: ${line} names a real class`);
    }
  }
});

test('every allowed name exists in the robot library source', () => {
  const methodIn = (src, name) => new RegExp(`public\\s+(?:static\\s+)?(?:synchronized\\s+)?(?:final\\s+)?[\\w<>\\[\\], ]+\\s${name}\\s*\\(`).test(src);
  for (const [cls, members] of Object.entries(ROOTS)) {
    const src = java(CLASS_FILE[cls]);
    for (const m of members) assert.ok(methodIn(src, m), `${cls}.${m}`);
  }
  for (const [cls, members] of Object.values(BUILDERS)) {
    const src = java(`${cls}.java`);
    for (const m of members) assert.ok(methodIn(src, m), `${cls}.${m}`);
  }
  for (const [cls, names] of Object.entries(CONSTANTS)) {
    const src = java(CLASS_FILE[cls]);
    for (const n of names) assert.match(src, new RegExp(`public static final String ${n}\\b`), `${cls}.${n}`);
  }
  for (const [cls, names] of Object.entries(NESTED)) {
    const src = java(CLASS_FILE[cls]);
    for (const n of names) assert.match(src, new RegExp(`public (?:static )?(?:enum|final class|class) ${n}\\b`), `${cls}.${n}`);
  }
  for (const [cls, attrs] of Object.entries(ANNOTATIONS)) {
    const src = java(CLASS_FILE[cls]);
    assert.match(src, new RegExp(`@interface ${cls}\\b`));
    for (const a of attrs) assert.match(src, new RegExp(`\\s${a}\\(\\)`), `${cls}.${a}`);
  }
  // The builders return their class from the root call that starts the chain.
  const kinetic = java('Kinetic.java');
  for (const [root, [cls]] of Object.entries(BUILDERS)) assert.match(kinetic, new RegExp(`public static ${cls} ${root}\\(`), `Kinetic.${root} returns ${cls}`);
});

// ---------------------------------------------------------------------------------------------- W5F copy fixes

test('L4: the camera help title names what the robot sends ("Send a camera stream")', () => {
  assert.equal(helpTitle(CARD_HELP.camera), 'Send a camera stream');
  assert.equal(notSentTitle(CARD_HELP.camera), "A camera stream isn't sent yet");
});

test('L6: the status hint quotes its examples in curly quotes, like the rest of the app', () => {
  assert.match(BIND_HELP.status.hint, /\u201cReady\u201d or \u201cArm not homed\u201d/);
  for (const h of ALL_HELP) for (const k of ['hint', 'why', 'note']) assert.doesNotMatch(h[k] ?? '', /(?:^|\s)"[A-Z][^"]*"/, `${h.id}.${k}: no straight quotes around UI words`);
});

test('once Kinetic.loop() has shipped, the loop-time help shows it and says the library times telemetry.update()', () => {
  if (!KINETIC_LOOP_SHIPPED) return;
  const h = BIND_HELP.loopTime;
  assert.equal(snippetText(h), 'import com.kinetic.Kinetic;\n\nKinetic.loop();');
  assert.match(h.note ?? '', /telemetry\.update\(\) by itself/);
  assert.match(h.note ?? '', /Kinetic\.loop\(\) once per loop/);
  assert.match(h.hint, /update the Kinetic library, or send it yourself/);
  assert.deepEqual(h.doc, { page: 'robot-api.md', anchor: 'default-tabs-loop-time' });
  // The guide's section shows Kinetic.loop() and still has the older library's loopTime line.
  const doc = readFileSync(DOCS + 'robot-api.md', 'utf8');
  const section = doc.slice(doc.indexOf('### Default tabs: loop time'), doc.indexOf('### Default tabs: status'));
  assert.match(section, /Kinetic\.loop\(\);/);
  assert.match(section, /Kinetic\.topic\("Robot\/LoopMs"\)\.role\(KineticRoles\.LOOP_TIME\)/);
});

test('the loop-time help does not claim the library sends it, and points to the guide that has the snippet', () => {
  if (KINETIC_LOOP_SHIPPED) return;
  const h = BIND_HELP.loopTime;
  for (const t of [h.hint, h.note ?? '']) {
    assert.doesNotMatch(t, /times telemetry\.update\(\)|by itself, so|update the Kinetic library/i);
  }
  assert.match(h.note ?? '', /loopTime role/);
  assert.match(h.note ?? '', /guide/);
  assert.deepEqual(h.doc, { page: 'robot-api.md', anchor: 'default-tabs-loop-time' });
  // The guide's section really has a loopTime topic snippet to copy.
  const doc = readFileSync(DOCS + 'robot-api.md', 'utf8');
  const section = doc.slice(doc.indexOf('### Default tabs: loop time'), doc.indexOf('### Default tabs: status'));
  assert.match(section, /Kinetic\.topic\("Robot\/LoopMs"\)\.role\(KineticRoles\.LOOP_TIME\)/);
});
