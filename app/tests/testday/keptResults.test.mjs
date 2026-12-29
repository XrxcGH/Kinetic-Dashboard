// Test Day after the checklist file changed: nothing a person recorded leaves the storage, no note shows on another
// step, and a result whose step is gone stays in sight.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../practice/seasonHooks.mjs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
};
const { parseChecklist } = await import('../../src/pages/testday/parse.ts');
const S = await import('../../src/pages/testday/session.ts');
const { loadSession, reportMarkdown, saveSession } = S;
const { isWritten } = await import('../../src/pages/testday/match.ts');

const FILE = 'docs/TEST_DAY.md';
const KEY = 'kinetic.testday.session.' + FILE;
const md = (text) => parseChecklist(['# Test day', ...text].join('\n'));
/** Opens the checklist and saves it, as the page does. */
const open = (text) => {
  const s = loadSession(FILE, md(text));
  saveSession(s);
  return s;
};
/** Opens it and gives its steps results, by their place in the list. */
const run = (text, given) => {
  const list = md(text);
  const s = open(text);
  for (const [i, r] of Object.entries(given)) {
    const id = list.items[i].id;
    s.results[id] = { ...s.results[id], doneAt: `2026-12-27T10:00:0${i}.000Z`, ...r };
  }
  saveSession(s);
};
const put = (results, more = {}) => store.set(KEY, JSON.stringify({ file: FILE, title: 'Test day', startedAt: '2026-12-27T09:00:00.000Z', results, ...more }));
/** What each step shows: its status and notes. */
const shown = (text) => {
  const s = open(text);
  return md(text).items.map((i) => [s.results[i.id].status, s.results[i.id].notes]);
};
const saved = () => store.get(KEY);
const goneNotes = () => (JSON.parse(saved()).gone ?? []).map((g) => g.notes).sort();
test.beforeEach(() => {
  store.clear();
  S.clearSession(FILE);
});

const MECH = 'Mechanism ____ moves through its whole range without binding';
const lift = { status: 'pass', notes: 'lift smooth', blanks: ['Lift'] };
const arm = { status: 'fail', notes: 'arm binds at 90', blanks: ['Arm'] };

test('1a: one of two equal steps gets other words, and the other keeps its own result', () => {
  run(['## 4. Mechanisms', `- [ ] **4.1** ${MECH}`, `- [ ] **4.2** ${MECH}`], { 0: lift, 1: arm });
  const now = ['## 4. Mechanisms', `- [ ] **4.1** ${MECH.replace('____', 'Lift')}`, `- [ ] **4.2** ${MECH}`];
  const s = open(now);
  assert.match(saved(), /arm binds at 90/);
  assert.match(saved(), /lift smooth/);
  assert.deepEqual([s.results['i-4.2'].status, s.results['i-4.2'].notes, s.results['i-4.2'].blanks], ['fail', 'arm binds at 90', ['Arm']]);
  assert.deepEqual([s.results['i-4.1'].status, s.results['i-4.1'].again, s.results['i-4.1'].notes], ['todo', true, 'lift smooth']);
  assert.match(reportMarkdown(s, md(now)), /words of this step changed[^\n]*Passed[^\n]*Mechanism Lift moves/);
});

test('1b: one of two equal steps is deleted: both results stay in sight, and come back with the file', () => {
  const both = ['## Matches', '- [ ] Charge', '- [ ] Drive a full match', '- [ ] Drive a full match', '- [ ] Clean up'];
  const one = both.filter((_, i) => i !== 2);
  const first = { status: 'pass', notes: 'first ok' };
  const second = { status: 'fail', notes: 'second lost a wheel' };
  run(both, { 1: first, 2: second });
  assert.deepEqual(shown(one), [['todo', ''], ['todo', ''], ['todo', '']]);
  const s = open(one);
  assert.deepEqual(goneNotes(), ['first ok', 'second lost a wheel']);
  assert.equal(s.results[md(one).items[1].id].again, true);
  const report = reportMarkdown(s, md(one));
  assert.match(report, /## Results whose step is gone/);
  assert.match(report, /FAIL Drive a full match/);
  assert.match(report, /second lost a wheel/);
  assert.deepEqual(shown(both), [['todo', ''], ['pass', 'first ok'], ['fail', 'second lost a wheel'], ['todo', '']]);
  assert.deepEqual(goneNotes(), []);
  // Only the second one had a result.
  store.clear();
  run(both, { 2: second });
  open(one);
  assert.deepEqual(shown(both)[2], ['fail', 'second lost a wheel']);
  assert.deepEqual(shown(both)[1], ['todo', '']);
});

// The storage of a 1.9.30 profile after "Match 12" was deleted from the file (1.9.30 had copied its result, too).
const fresh = (status, notes, s) => ({ step: 'Fresh battery in the robot', status, notes, blanks: [], captures: [], doneAt: `2026-12-29T00:04:${s}Z` });
const from1930 = { 'i-h-match-12-1': fresh('pass', 'battery one', '41.513'), 'i-h-match-27-2': fresh('fail', 'battery two is dead', '42.887'), 'i-h-match-27-1': fresh('pass', 'battery one', '41.513') };
const match27 = ['## Match 27', '- [ ] Fresh battery in the robot'];

test('1c: a 1.9.30 profile loses no note at its first start, and shows none on the wrong step', () => {
  put(from1930);
  const s = open(match27);
  const r = s.results['i-h-match-27-1'];
  assert.match(saved(), /battery two is dead/);
  assert.deepEqual([r.status, r.notes, r.blanks, r.again], ['todo', '', [], true]);
  assert.deepEqual(goneNotes(), ['battery one', 'battery two is dead'], 'the copy 1.9.30 made is there once');
  s.results['i-h-match-27-1'].notes = 'new';
  saveSession(s);
  open(match27);
});

test('2: a corrected heading or a step under another heading keeps its notes in sight, and is to do again', () => {
  const list = (a, b) => [`## ${a}`, '- [ ] Turn', '- [ ] Strafe', `## ${b}`, '- [ ] Raise the arm'];
  run(list('Drving', 'Arm'), { 0: { status: 'pass', notes: 'n turn' }, 1: { status: 'fail', notes: 'n strafe' } });
  let s = open(list('Driving', 'Arm'));
  assert.deepEqual(shown(list('Driving', 'Arm')), [['todo', 'n turn'], ['todo', 'n strafe'], ['todo', '']]);
  assert.match(reportMarkdown(s, md(list('Driving', 'Arm'))), /heading[^\n]*Drving/);
  assert.deepEqual(shown(list('Drving', 'Arm')).slice(0, 2), [['pass', 'n turn'], ['fail', 'n strafe']], 'the old heading again');
  const moved = ['## Drving', '- [ ] Strafe', '## Arm', '- [ ] Raise the arm', '- [ ] Turn'];
  assert.deepEqual(shown(moved), [['fail', 'n strafe'], ['todo', ''], ['todo', 'n turn']]);
  s = open(moved);
  assert.equal(s.results[md(moved).items[2].id].again, true);
});

test('2: a new heading and a new step on top in one edit: each note stays with its words', () => {
  run(['## Drving', '- [ ] Turn', '- [ ] Strafe'], { 0: { status: 'pass', notes: 'n turn' }, 1: { status: 'fail', notes: 'n strafe' } });
  assert.deepEqual(shown(['## Driving', '- [ ] Check the cables', '- [ ] Turn', '- [ ] Strafe']), [['todo', ''], ['todo', 'n turn'], ['todo', 'n strafe']]);
});

test('another match with the same steps does not get the notes of the one that was replaced', () => {
  run(['## Match 12', '- [ ] Fresh battery'], { 0: { status: 'pass', notes: 'battery one' } });
  assert.deepEqual(shown(['## Match 30', '- [ ] Fresh battery']), [['todo', '']]);
  assert.deepEqual(goneNotes(), ['battery one']);
});

test('2: the same edit in a list with step numbers', () => {
  run(['## Drving', '- [ ] **1.1** Turn', '- [ ] **1.2** Strafe'], { 0: { status: 'pass', notes: 'n turn' }, 1: { status: 'fail', notes: 'n strafe' } });
  assert.deepEqual(shown(['## Driving', '- [ ] **1.1** Check the cables', '- [ ] **1.2** Turn', '- [ ] **1.3** Strafe']), [['todo', ''], ['todo', 'n turn'], ['todo', 'n strafe']]);
});

test('a step gone for a while: only its result comes back, also with other values in between', () => {
  const both = ['## Drive', '- [ ] Turn', '- [ ] Strafe ____ in'];
  run(both, { 1: { status: 'fail', notes: 'slow', blanks: ['12'] } });
  open(both.slice(0, 2));
  assert.deepEqual(goneNotes(), ['slow']);
  const s = open(both);
  assert.deepEqual([s.results['i-h-drive-2'].status, s.results['i-h-drive-2'].blanks, s.gone], ['fail', ['12'], undefined]);
  // The step came back while it was gone under other circumstances: its new result is not replaced.
  open(both.slice(0, 2));
  store.set(KEY, saved().replace('"results":{', '"results":{"i-h-drive-2":{"step":"Strafe ____ in","section":"Drive","status":"pass","notes":"new","blanks":["9"],"captures":[]},'));
  assert.deepEqual(shown(both)[1], ['pass', 'new']);
  assert.deepEqual(goneNotes(), ['slow']);
});

test('values that no longer fit the blanks are named, never shown in another blank', () => {
  run(['## Drive', '- [ ] It moved ____ in, ____ deg'], { 0: { status: 'pass', blanks: ['24', '3'] } });
  const now = ['## Drive', '- [ ] It moved ____ in'];
  const s = open(now);
  const r = s.results['i-h-drive-1'];
  assert.deepEqual([r.status, r.again, r.blanks], ['todo', true, ['']]);
  assert.match(reportMarkdown(s, md(now)), /Filled in before: 24, 3\./);
  // More blanks below the step count, too.
  store.clear();
  run(['## Drive', '- [ ] It moved', '    ____ in'], { 0: { status: 'pass', blanks: ['24'] } });
  assert.deepEqual(open(['## Drive', '- [ ] It moved', '    ____ s, ____ in']).results['i-h-drive-1'].blanks, ['', '']);
  assert.match(saved(), /"24"/);
});

test('steps to do again from 1.9.31 and 1.9.32 show no note that may be of another step', () => {
  put({ 'i-1': { step: 'Turn', section: 'Drive', status: 'todo', again: true, notes: 'of which step', blanks: [], captures: [] } });
  assert.deepEqual(shown(['## Drive', '- [ ] **1** Turn']), [['todo', '']]);
  assert.deepEqual(goneNotes(), ['of which step']);
  assert.deepEqual(shown(['## Drive', '- [ ] **1** Turn']), [['todo', '']], 'it does not come back by itself');
});

test('an older version that opens the new storage: what it deletes is there again', () => {
  const both = ['## Matches', '- [ ] Drive', '- [ ] Drive', '- [ ] Charge'];
  run(both, { 0: { status: 'pass', notes: 'first' }, 1: { status: 'fail', notes: 'second' }, 2: { status: 'pass', notes: 'c' } });
  open(both.slice(0, 3)); // "Charge" is gone
  const s = JSON.parse(saved());
  assert.ok(!Object.values(s.results).some((r) => r.notes === 'c'), 'a result without a step is not where 1.9.32 looks');
  // 1.9.32 with only one "Drive": it keeps the first note, to do again, and deletes the other.
  const { 'i-h-matches-1': first } = s.results;
  store.set(KEY, JSON.stringify({ ...s, results: { 'i-h-matches-1': { ...first, status: 'todo', again: true, doneAt: undefined } } }));
  assert.deepEqual(shown(both.slice(0, 2)), [['todo', '']]);
  assert.deepEqual([...new Set(goneNotes())], ['c', 'first', 'second']);
});

test('a full storage loses nothing', () => {
  const s = globalThis.localStorage;
  try {
    put(from1930);
    open(match27);
    assert.deepEqual(goneNotes(), ['battery one', 'battery two is dead']);
    const list = md(match27);
    const now = loadSession(FILE, list);
    globalThis.localStorage = { ...s, setItem: () => { throw new Error('full'); } };
    now.results['i-h-match-27-1'].notes = 'only here';
    assert.equal(saveSession(now), false);
    assert.equal(loadSession(FILE, list).results['i-h-match-27-1'].notes, 'only here', 'it stays while the app is open');
  } finally {
    globalThis.localStorage = s;
  }
});

test('the person puts a result on a step: nothing there is replaced', () => {
  const list = md(['## Drive', '- [ ] Strafe ____ in']);
  const item = list.items[0];
  const g = { id: 'i-9', step: 'Old', status: 'fail', notes: 'slow', blanks: ['12'], captures: [{ at: '2026-12-27T10:00:00.000Z', text: 'v' }], doneAt: '2026-12-27T10:00:00.000Z' };
  const empty = { step: item.text, section: 'Drive', status: 'todo', notes: '', blanks: [''], captures: [], again: true, mixed: true };
  const a = S.putOnStep(empty, g, item);
  assert.deepEqual([a.status, a.notes, a.blanks, a.captures.length, a.again, a.section], ['fail', 'slow', ['12'], 1, undefined, 'Drive']);
  const b = S.putOnStep({ ...empty, status: 'pass', notes: 'good', blanks: ['9'] }, g, item);
  assert.deepEqual([b.status, b.blanks], ['pass', ['9']]);
  assert.match(b.notes, /^good\nslow\nEarlier result: Failed.*Filled in before: 12\.$/);
});

test('an unsaved checklist gets its file: results already stored for that file stay', () => {
  const text = ['## Drive', '- [ ] Turn', '- [ ] Strafe'];
  run(text, { 0: { status: 'pass', notes: 'file turn' } });
  const list = md(text);
  const s = loadSession('Test day', list);
  s.results[list.items[0].id] = { ...s.results[list.items[0].id], status: 'fail', notes: 'unsaved turn' };
  s.results[list.items[1].id] = { ...s.results[list.items[1].id], status: 'fail', notes: 'unsaved strafe' };
  saveSession(s);
  saveSession(S.moveSession('Test day', FILE, list));
  assert.deepEqual(shown(text), [['pass', 'file turn'], ['fail', 'unsaved strafe']]);
  assert.deepEqual(goneNotes(), ['unsaved turn']);
});

// ---------------------------------------------------------------- what an auditor found in the first version of match.ts
const mark = (text, i, r) => run(text, { [i]: r });
const state = (text) => {
  const s = open(text);
  return md(text).items.map((it) => { const r = s.results[it.id]; return [r.status, r.notes, !!r.again]; });
};
const at = (n) => `2026-12-28T10:00:0${n}.000Z`;

test('an older Passed never comes back over a newer Failed', () => {
  const list = (h) => [`## ${h}`, '- [ ] Press STOP', '- [ ] Left arm limit ____'];
  mark(list('Practice'), 1, { status: 'pass', notes: 'old', doneAt: at(1) });
  mark(list('Match 27'), 1, { status: 'fail', notes: 'new', doneAt: at(2) });
  for (let i = 0; i < 3; i++) assert.deepEqual(state(list('Practice'))[1], ['todo', '', true]);
  assert.deepEqual(goneNotes(), ['new', 'old']);
  // Without the newer one, the older one still does not come back by itself.
  const s = open(list('Practice'));
  s.gone = s.gone.filter((g) => g.notes === 'old');
  saveSession(s);
  assert.deepEqual(state(list('Practice'))[1], ['todo', '', true]);
  // The same for a step that moves away, is done again, and moves back.
  store.clear();
  const there = ['## Practice', '- [ ] Press STOP', '- [ ] Turn', '## Match 27', '- [ ] Charge'];
  const away = ['## Practice', '- [ ] Press STOP', '## Match 27', '- [ ] Charge', '- [ ] Turn'];
  mark(there, 1, { status: 'pass', notes: 'old', doneAt: at(1) });
  mark(away, 2, { status: 'fail', notes: 'new', doneAt: at(2) });
  assert.deepEqual(state(there)[1], ['todo', '', true]);
});

test('a step that was gone gets its result back although another one with its words was done later', () => {
  const both = ['## Match 12', '- [ ] Fresh battery', '## Match 27', '- [ ] Fresh battery'];
  run(both, { 0: { status: 'pass', notes: 'm12', doneAt: at(1) }, 1: { status: 'fail', notes: 'm27', doneAt: at(2) } });
  open(both.slice(2));
  assert.deepEqual(shown(both), [['pass', 'm12'], ['fail', 'm27']], 'both were there together, so they are two steps');
});

test('a result that was unclear among equal steps does not come back because one is left', () => {
  const D = 'Drive a full match';
  run(['## Before', `- [ ] **1.1** ${D}`, '- [ ] **1.2** Radio channel set', '## Practice', `- [ ] **2.1** ${D}`, '- [ ] **2.2** Press STOP'], { 2: { status: 'fail', notes: 'lost a wheel' } });
  open(['## Before', '- [ ] **1.1** Radio channel set', '## Practice', `- [ ] **2.1** ${D}`, `- [ ] **2.2** ${D}`, '- [ ] **2.3** Press STOP']);
  const left = ['## Before', '- [ ] **1.1** Radio channel set', '## Practice', `- [ ] **2.1** ${D}`, '- [ ] **2.2** Press STOP'];
  assert.deepEqual(state(left)[1], ['todo', '', true]);
  assert.deepEqual(state(left)[1], ['todo', '', true]);
  assert.deepEqual(goneNotes(), ['lost a wheel']);
});

test('the indented lines tell equal steps apart', () => {
  const ports = (...p) => ['## Motors', ...p.flatMap((n) => ['- [ ] Check the motor', `    Port ${n}`])];
  run(ports(0, 1), { 0: { status: 'pass', notes: 'p0' }, 1: { status: 'fail', notes: 'p1' } });
  assert.deepEqual(shown(ports(1, 0)), [['fail', 'p1'], ['pass', 'p0']]);
  assert.deepEqual(shown(ports(0)), [['pass', 'p0']]);
  assert.deepEqual(goneNotes(), ['p1']);
  assert.deepEqual(shown(ports(1, 0)), [['fail', 'p1'], ['pass', 'p0']]);
  const keys = (l) => l.items.map((i) => S.stepKeys(l).get(i.id));
  assert.deepEqual(keys(md(ports(0, 1))), keys(md(ports(1, 0))).reverse(), 'the selected step stays selected, too');
  // A session saved without the lines stays valid.
  store.set(KEY, JSON.stringify(JSON.parse(saved()), (k, v) => (k === 'lines' ? undefined : v)));
  assert.deepEqual(shown(ports(1, 0)), [['fail', 'p1'], ['pass', 'p0']]);
});

test('a reworded step gets no fill-in value; the value is named, and is back with the words', () => {
  const left = ['## Motors', '- [ ] Left motor current ____ A', '- [ ] Charge'];
  const right = ['## Motors', '- [ ] Right motor current ____ A', '- [ ] Charge'];
  run(left, { 0: { status: 'pass', notes: 'left is fine', blanks: ['3.2'] } });
  const s = open(right);
  const r = s.results['i-h-motors-1'];
  assert.deepEqual([r.status, r.again, r.blanks, r.notes], ['todo', true, [''], 'left is fine']);
  const report = reportMarkdown(s, md(right));
  assert.match(report, /It was: "Left motor current 3\.2 A"/);
  assert.match(report, /Filled in before: 3\.2\./);
  const back = open(left).results['i-h-motors-1'];
  assert.deepEqual([back.status, back.blanks], ['pass', ['3.2']]);
  // Another line with a blank under the same step.
  store.clear();
  run(['## Motors', '- [ ] Current', '    Left ____ A'], { 0: { status: 'pass', blanks: ['3.2'] } });
  assert.deepEqual(open(['## Motors', '- [ ] Current', '    Right ____ A']).results['i-h-motors-1'].blanks, ['']);
});

test('a note typed on an unclear step stays there when the heading changes and is put back', () => {
  const two = ['## Pit', '- [ ] Charge', '- [ ] Charge'];
  run(two, { 0: { status: 'pass', notes: 'x' } });
  const one = (h) => [`## ${h}`, '- [ ] Charge'];
  open(one('Pit'));
  run(one('Pit'), { 0: { notes: 'typed', doneAt: undefined } });
  for (const h of ['Pit', 'Pits', 'Pit', 'Pit', 'Pits', 'Pits', 'Pit', 'Pit']) assert.deepEqual(state(one(h)), [['todo', 'typed', true]], h);
});

// ---------------------------------------------------------------- random edits of random lists
/** A small seeded random generator (mulberry32), so that a failure can be run again. */
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const WORDS = ['Press STOP', 'Drive a full match', 'Turn 90 degrees', 'Raise the arm to the top', 'Mechanism ____ moves freely', 'Check the cables', 'Fresh battery in the robot'];
const HEADS = ['Drive', 'Mechanisms', 'Match 12', 'Match 27', 'Wrap-up'];

for (const numbered of [false, true]) {
  test(`random edits of a list ${numbered ? 'with' : 'without'} step numbers lose no note and put none on another step`, () => {
    let kept = 0;
    let all = 0;
    let strange = 0;
    for (let seed = 1; seed <= 400; seed++) {
      store.clear();
      const rnd = random(seed);
      const pick = (a) => a[Math.floor(rnd() * a.length)];
      let next = 1;
      const step = (text = pick(WORDS)) => ({ who: next++, text });
      let doc = [pick(HEADS), pick(HEADS)].map((head) => ({ head, steps: Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => step()) }));
      const render = (d) => d.flatMap((s, i) => [`## ${s.head}`, ...s.steps.map((x, j) => `- [ ] ${numbered ? `**${i + 1}.${j + 1}** ` : ''}${x.text}`)]);
      const flat = (d) => d.flatMap((s) => s.steps);
      const notes = new Map(); // note: the step it was given to, and its words then
      const typo = (t) => { const i = 1 + Math.floor(rnd() * (t.length - 2)); return t[i] === '_' || t[i] === ' ' || /\d/.test(t[i]) ? `${t} now` : t.slice(0, i) + t.slice(i + 1); };
      const edit = (d) => {
        const c = structuredClone(d);
        const s = pick(c.filter((x) => x.steps.length)) ?? c[0];
        const i = Math.floor(rnd() * s.steps.length);
        const kind = pick(['heading', 'move', 'insert', 'delete', 'copy', 'typo', 'other words', 'section']);
        if (kind === 'heading') s.head = typo(s.head);
        else if (kind === 'insert' || !s.steps.length) s.steps.splice(i, 0, step());
        else if (kind === 'move') { const [x] = s.steps.splice(i, 1); const to = pick(c); to.steps.splice(Math.floor(rnd() * (to.steps.length + 1)), 0, x); }
        else if (kind === 'delete') s.steps.splice(i, 1);
        else if (kind === 'copy') s.steps.splice(i + 1, 0, step(s.steps[i].text));
        else if (kind === 'typo') s.steps[i].text = typo(s.steps[i].text);
        else if (kind === 'other words') s.steps[i] = step();
        else c.splice(Math.floor(rnd() * (c.length + 1)), 0, { head: pick(HEADS), steps: [step()] });
        return c;
      };
      const history = [];
      const several = seed % 2 === 0;
      const places = new Map(); // note: the heading and words of the step it was last on
      const been = new Set();
      let keysBefore = [];
      for (let round = 0; round < 8; round++) {
        const lines = render(doc);
        history.push(lines.join('\n'));
        const s = open(lines);
        const items = md(lines).items;
        const where = `seed ${seed}, round ${round}\n${history.slice(-2).join('\n--\n')}`;
        const steps = flat(doc);
        const text = saved();
        for (const note of notes.keys()) assert.ok(text.includes(`"${note}"`), `${note} is not in the storage: ${where}`);
        const keys = doc.flatMap((x) => x.steps.map((y) => `${x.head}|${y.text}`));
        const once = (k, l) => l.filter((x) => x === k).length === 1;
        items.forEach((it, i) => {
          const r = s.results[it.id];
          if (!r.notes) return;
          const own = notes.get(r.notes).who === steps[i].who;
          all++;
          if (own) kept++;
          // After one edit it is known which step is which, unless the file reads the same as before, or the words of a
          // step that was gone are there again.
          if (!several) assert.ok(own || history.slice(0, -1).includes(history.at(-1)) || keys.join() === keysBefore.join() || (been.has(r.notes + keys[i]) && places.get(r.notes) !== keys[i]) || r.again, `${r.notes} is on "${steps[i].text}": ${where}`);
          if (!several && !own) strange++;
          notes.get(r.notes).who = steps[i].who; // accepted: from here on it is this step's
          // After several edits, the files tell: a step that is there once in both keeps its note.
          const last = places.get(r.notes);
          if (last && once(last, keysBefore) && once(last, keys)) assert.equal(keys[i], last, where);
          // (A step that is back where it got its result has it again.)
          if (last && keys[i] !== last && !been.has(r.notes + keys[i])) assert.ok(r.again && r.before?.length, `it does not say why: ${where}`);
        });
        places.clear();        items.forEach((it, i) => {
          if (rnd() < 0.5 || isWritten(s.results[it.id])) return;
          const note = `n${seed}-${notes.size}-`;
          notes.set(note, { ...steps[i] });
          s.results[it.id] = { ...s.results[it.id], status: pick(['pass', 'fail', 'skip']), notes: note, again: undefined, mixed: undefined, doneAt: new Date(1e12 + notes.size * 1000).toISOString() };
        });
        items.forEach((it, i) => been.add(s.results[it.id].notes + keys[i]));
        items.forEach((it, i) => s.results[it.id].notes && places.set(s.results[it.id].notes, keys[i]));
        keysBefore = keys;
        saveSession(s);
        for (let n = several ? 2 + Math.floor(rnd() * 3) : 1; n > 0; n--) doc = edit(doc);
      }
    }
    assert.ok(kept / all > 0.97, `${kept} of ${all} notes on their own step`);
    console.log(`notes shown on their own step: ${kept} of ${all}, single edits: ${strange} not`);
  });
}

test('a report saved from another page goes to the step the file has now, also before Test Day reloads it', () => {
  run(['- [ ] **1.1** Fresh battery', '- [ ] **1.2** Robot check passes'], { 0: { status: 'fail', notes: 'dead cell' } });
  const now = ['- [ ] **1.1** Robot check passes', '- [ ] **1.2** Fresh battery'];
  assert.equal(S.captureOnStep(FILE, md(now), 'i-1.1', 'Robot check: 8 of 8'), true);
  const s = open(now);
  assert.deepEqual([s.results['i-1.1'].notes, s.results['i-1.1'].captures.map((c) => c.text)], ['', ['Robot check: 8 of 8']]);
  assert.deepEqual([s.results['i-1.2'].status, s.results['i-1.2'].notes, s.results['i-1.2'].captures], ['fail', 'dead cell', []]);
});
test('one of two equal steps moves to another heading: neither shows a result as its own', () => {
  run(['## Pit', '- [ ] Charge', '- [ ] Charge', '## Before', '- [ ] Turn'], { 1: { status: 'pass', notes: 'second' } });
  assert.deepEqual(state(['## Pit', '- [ ] Charge', '## Before', '- [ ] Turn', '- [ ] Charge']).filter((r) => r[1]), []);
  assert.deepEqual(goneNotes(), ['second']);
});

for (const numbered of [false, true]) {
  test(`random edits and marks ${numbered ? 'with' : 'without'} step numbers: a step shows only its own result, and none that is older than its last`, () => {
    const texts = ['Drive a full match', 'Press STOP', 'Radio channel set', 'Left arm limit ____', 'Right arm limit ____', 'Arm folded'];
    const heads = ['Before', 'Practice', 'Match 12', 'Match 27', 'Pit'];
    let current = 0;
    for (let seed = 1; seed <= 600; seed++) {
      store.clear();
      const rnd = random(seed);
      const pick = (a) => a[Math.floor(rnd() * a.length)];
      let clock = 0;
      const given = new Map(); // note: the step
      const last = new Map(); // step: the time of its last mark
      let doc = heads.slice(seed % 3, (seed % 3) + 3).map((head, i) => ({ head, steps: [2 * i, 2 * i + 1].map((who) => ({ who, text: texts[who] })) }));
      const docs = [doc];
      for (let round = 0; round < 8; round++) {
        const lines = doc.flatMap((s, i) => [`## ${s.head}`, ...s.steps.map((x, j) => `- [ ] ${numbered ? `**${i + 1}.${j + 1}** ` : ''}${x.text}`)]);
        open(lines);
        // Each save has its own stamp.
        const { stamp: _a, ...first } = JSON.parse(saved());
        const s = open(lines);
        const { stamp: _b, ...second } = JSON.parse(saved());
        assert.deepEqual(second, first, `seed ${seed}, round ${round}: a second reload changes nothing`);
        const steps = doc.flatMap((x) => x.steps);
        const items = md(lines).items;
        for (const [i, it] of items.entries()) {
          const r = s.results[it.id];
          const where = `seed ${seed}, round ${round}, "${it.text}": ${r.status} ${r.notes}\n${lines.join('\n')}`;
          for (const n of r.notes.split(' ').filter(Boolean)) assert.equal(given.get(n), steps[i].who, where);
          assert.ok(r.blanks.every((b) => !b || b === `v${steps[i].who}`), where);
          assert.ok(!r.again || r.mixed || r.before?.length, where);
          if (r.status !== 'todo') {
            current++;
            assert.equal(r.doneAt, last.get(steps[i].who), `an older result is current: ${where}`);
          }
        }
        for (const n of given.keys()) assert.ok(saved().includes(n), `${n} is lost: seed ${seed}, round ${round}`);
        for (const [i, it] of items.entries()) {
          if (rnd() < 0.6) continue;
          const { again: _, mixed: _m, ...r } = s.results[it.id];
          const note = `n${++clock}.`;
          const doneAt = new Date(1.7e12 + clock * 1000).toISOString();
          given.set(note, steps[i].who);
          last.set(steps[i].who, doneAt);
          s.results[it.id] = { ...r, status: pick(['pass', 'fail', 'skip']), notes: `${r.notes} ${note}`.trim(), blanks: r.blanks.map(() => `v${steps[i].who}`), doneAt };
        }
        saveSession(s);
        // One edit, or back to an earlier file.
        doc = structuredClone(doc);
        const from = pick(doc);
        const x = pick(from.steps);
        const kind = pick(['heading', 'move', 'delete', 'words', 'back', 'back']);
        if (kind === 'back') doc = structuredClone(pick(docs));
        else if (kind === 'heading') from.head = pick(heads.filter((h) => !doc.some((y) => y.head === h)));
        else if (x && kind === 'words') x.text = x.text.endsWith(' now') ? x.text.slice(0, -4) : `${x.text} now`;
        else if (x) {
          from.steps.splice(from.steps.indexOf(x), 1);
          const to = pick(doc);
          if (kind === 'move') to.steps.splice(Math.floor(rnd() * (to.steps.length + 1)), 0, x);
        }
        docs.push(doc);
      }
    }
    assert.ok(current > 3000, `${current} current results seen`);
  });
}

test('a heading that other steps get does not give them the results of the steps it had', () => {
  const list = (a, b) => [`## ${a}`, '- [ ] Radio on', '- [ ] Fresh battery', `## ${b}`, '- [ ] Bumpers on', '- [ ] Fresh battery', '- [ ] Pit is clean'];
  run(list('Before', 'Match 27'), { 3: { status: 'pass', notes: 'battery C' } });
  open(list('Before', 'Pit'));
  const s = open(list('Match 27', 'Pit'));
  const [first] = md(list('Match 27', 'Pit')).items.filter((i) => i.text === 'Fresh battery');
  assert.deepEqual([s.results[first.id].status, s.results[first.id].notes], ['todo', '']);
  assert.match(saved(), /battery C/);
});

test('steps deleted one after another all get their results back when the file is restored', () => {
  const all = ['## Match 12', '- [ ] Radio on', '- [ ] Fresh battery', '- [ ] Bumpers on'];
  run(all, { 0: { status: 'pass', notes: 'a' }, 1: { status: 'fail', notes: 'b' }, 2: { status: 'pass', notes: 'c' } });
  open(['## Match 12', '- [ ] Radio on', '- [ ] Bumpers on']);
  open(['## Match 12', '- [ ] Radio on']);
  assert.deepEqual(shown(all), [['pass', 'a'], ['fail', 'b'], ['pass', 'c']]);
});

test('a step that is copied and then alone again gets its result back, unless a newer one was given', () => {
  const one = ['## Drive', '- [ ] Turn', '- [ ] Check the claw', '- [ ] Strafe'];
  const two = [...one.slice(0, 3), '- [ ] Check the claw', one[3]];
  run(one, { 1: { status: 'fail', notes: 'n-claw' } });
  assert.deepEqual(state(two).map((r) => r[1]), ['', '', '', '']);
  assert.deepEqual(goneNotes(), ['n-claw']);
  assert.deepEqual(state(one)[1], ['fail', 'n-claw', false]);
  assert.deepEqual(goneNotes(), []);
  open(two);
  run(two, { 1: { status: 'pass', notes: 'new', doneAt: at(9) } });
  assert.notEqual(state(one)[1][0], 'fail');
  assert.ok(goneNotes().includes('n-claw'));
});

test('the reason is true when a step with the same words was removed', () => {
  const now = ['## Matches', '- [ ] **1.1** Swap the battery', '- [ ] **1.2** Drive a full match'];
  run(['## Matches', '- [ ] **1.1** Drive a full match', '- [ ] **1.2** Swap the battery', '- [ ] **1.3** Drive a full match'], { 2: { status: 'fail', notes: 'hot' } });
  const r = open(now).results['i-1.2'];
  assert.deepEqual([r.status, r.notes], ['todo', 'hot']);
  assert.doesNotMatch(S.changeText(r), /blanks/);
  assert.match(S.changeText(r), /A step with the same words was added, removed, or moved.*Failed/);
});
