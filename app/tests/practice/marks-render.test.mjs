// Recording marks on plots (PRACTICE-MATCH-SPEC §4.9, item 7b plan S7b): the one marker renderer in robot/events.ts.
// The kind colors (3:1 on every plot surface in both themes), planMarkDrawing (ticks, phase bands, and label boxes
// through layoutMarkLabels: none overlap, all inside the plot, band labels only inside their band), the uPlot plugin
// drawing that plan on a fake canvas, marksToXMarks (the TimeChart adapter), robotSecondsOf, phaseAt, the practice
// fixture used by the UI audit, and the wiring in RecordingPlot, RecordingViewer, Recordings, ReplayBar, and
// ResponseGraph (one renderer, no second label layout).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRecording, recordingEvents } from '../../src/pages/logs/recording.ts';
import {
  MARK_KINDS,
  MARK_KIND_COLORS,
  MARK_KIND_PRIORITY,
  MARK_LABEL_MAX,
  PHASE_BAND_COLOR,
  marksPlugin,
  marksToPlotBands,
  marksToPlotMarks,
  marksToXMarks,
  phaseAt,
  phaseBands,
  phaseMark,
  planMarkDrawing,
  robotSecondsOf,
  shortLabel,
  startsPhaseBand,
} from '../../src/robot/events.ts';

const src = (rel) => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8');

// ------------------------------------------------------------------------------------------------ colors

function themeTokens() {
  const css = src('styles/brand.css');
  const i1 = css.indexOf(':root,');
  const i2 = css.indexOf(":root[data-theme='light']");
  const block = { dark: css.slice(i1, i2), light: css.slice(i2, css.indexOf('}', i2)) };
  const get = (b, name) => new RegExp(`--${name}: *(#[0-9a-fA-F]{6})`).exec(b)?.[1];
  return { get, block };
}

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test('every mark kind has a color token with 3:1 on the plot surfaces in both themes, and a priority', () => {
  const { get, block } = themeTokens();
  for (const kind of MARK_KINDS) {
    const c = MARK_KIND_COLORS[kind];
    assert.match(c, /^var\(--[\w-]+\)$/, `${kind}: a token, so it follows the theme`);
    assert.equal(typeof MARK_KIND_PRIORITY[kind], 'number');
    const token = /--([\w-]+)/.exec(c)[1];
    for (const theme of ['dark', 'light']) {
      const color = get(block[theme], token);
      assert.ok(color, `${theme}: --${token} is defined`);
      for (const surface of ['bg-2', 'panel']) {
        const ratio = contrast(color, get(block[theme], surface));
        assert.ok(ratio >= 3, `${theme}: ${kind} (--${token}) on --${surface} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
  assert.equal(PHASE_BAND_COLOR, MARK_KIND_COLORS.practice);
  assert.ok(MARK_KIND_PRIORITY.diag > MARK_KIND_PRIORITY.practice && MARK_KIND_PRIORITY.practice > MARK_KIND_PRIORITY.note);
});

test('shortLabel keeps short labels and cuts long ones on one line with an ellipsis', () => {
  assert.equal(shortLabel('AUTO'), 'AUTO');
  assert.equal(shortLabel('  Link\n lost '), 'Link lost');
  const long = 'Hub warning: the battery voltage is low, charge or swap it';
  const s = shortLabel(long);
  assert.ok(s.length <= MARK_LABEL_MAX && s.endsWith('…'));
  assert.ok(long.startsWith(s.slice(0, -1)));
});

// ------------------------------------------------------------------------------------------------ planMarkDrawing

/** A 600 x 300 plot of 0..60 s at x 40..640, labels 7 px per character. */
const area = (over = {}) => ({
  left: 40,
  top: 10,
  width: 600,
  height: 300,
  xOf: (t) => 40 + (t / 60) * 600,
  measure: (text) => text.length * 7,
  ...over,
});

const overlap = (a, b) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

test('planMarkDrawing: ticks inside the plot only, labels never overlap and stay inside', () => {
  const marks = [];
  for (let t = -5; t <= 65; t += 0.7) marks.push({ t, label: `Mark at ${t.toFixed(1)} s`, color: 'var(--warn)' });
  const plan = planMarkDrawing({ marks }, area());
  assert.ok(plan.ticks.length > 0 && plan.ticks.every((k) => k.x >= 39.5 && k.x <= 640.5));
  assert.equal(plan.ticks.length, marks.filter((m) => m.t >= 0 && m.t <= 60).length);
  assert.ok(plan.labels.length > 0 && plan.labels.length < marks.length, 'crowded labels are left out');
  for (const l of plan.labels) {
    assert.ok(l.left >= 43 && l.left + l.width <= 637, 'inside the plot, 3 px from each side');
    assert.ok(l.top >= 13 && l.top + l.height <= 310);
    assert.equal(l.band, false);
  }
  for (let i = 0; i < plan.labels.length; i++) for (let j = i + 1; j < plan.labels.length; j++) assert.ok(!overlap(plan.labels[i], plan.labels[j]), `labels ${i} and ${j} overlap`);
  assert.ok(new Set(plan.labels.map((l) => l.top)).size <= 2, 'two rows at most');
});

test('planMarkDrawing: phase bands shaded under the marks, band labels on the bottom row inside their band', () => {
  const bands = [
    { start: 0, end: 30, label: 'AUTO' },
    { start: 30, end: 31, label: 'Transition' },
    { start: 31, end: 90, label: 'TELEOP' },
  ];
  const plan = planMarkDrawing({ marks: [{ t: 30, color: 'var(--accent)' }], bands }, area());
  assert.equal(plan.bands.length, 3);
  assert.deepEqual(plan.bands.map((b) => b.index), [0, 1, 2]);
  assert.equal(plan.bands[2].x2, 640, 'a band past the end is cut at the plot edge');
  const texts = plan.labels.map((l) => l.text);
  assert.deepEqual(texts, ['AUTO', 'TELEOP'], 'Transition is 10 px wide: no room for its label');
  for (const l of plan.labels) {
    assert.equal(l.band, true);
    assert.equal(l.top, 10 + 300 - 3 - l.height, 'bottom row');
    const b = plan.bands[texts.indexOf(l.text) === 0 ? 0 : 2];
    assert.ok(l.left >= b.x1 && l.left + l.width <= b.x2, `${l.text} stays inside its band`);
  }
  assert.equal(plan.ticks.length, 1);
  assert.equal(plan.labels.some((l) => !l.band), false, 'a bare tick (no label) draws no box');
});

test('planMarkDrawing: short plots drop labels first, the selected mark wins its room', () => {
  const marks = [
    { t: 20, label: 'Note here', color: 'var(--text-2)', priority: 0 },
    { t: 20.2, label: 'Shot 3', color: 'var(--go)', priority: 1, active: true },
  ];
  const tall = planMarkDrawing({ marks }, area({ height: 300 }));
  assert.equal(tall.labels.length, 2, 'two rows: both fit');
  const oneRow = planMarkDrawing({ marks }, area({ height: 30 }));
  assert.deepEqual(oneRow.labels.map((l) => l.text), ['Shot 3'], 'one row: the selected one');
  const tiny = planMarkDrawing({ marks, bands: [{ start: 0, end: 60, label: 'TELEOP' }] }, area({ height: 18 }));
  assert.equal(tiny.labels.length, 0, 'no room for any label');
  assert.equal(tiny.ticks.length, 2);
  assert.equal(tiny.ticks.find((k) => k.active)?.x, area().xOf(20.2));
  const empty = planMarkDrawing({ marks }, area({ width: 0 }));
  assert.deepEqual(empty, { bands: [], ticks: [], labels: [] });
});

// ------------------------------------------------------------------------------------------------ the uPlot plugin

function fakePlot({ width = 600, height = 300, cssWidth = 300 } = {}) {
  const calls = [];
  const ctx = new Proxy(
    { canvas: {}, measureText: (t) => ({ width: t.length * 14 }) },
    {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'roundRect') return undefined;
        return (...args) => calls.push([key, ...args]);
      },
      set(target, key, value) {
        calls.push(['set', key, value]);
        target[key] = value;
        return true;
      },
    },
  );
  const u = {
    bbox: { left: 80, top: 20, width, height },
    over: { clientWidth: cssWidth },
    ctx,
    valToPos: (v) => 80 + (v / 60) * width,
  };
  return { u, calls };
}

const tokens = { '--accent': '#b79ce0', '--warn': '#ffb81c', '--panel': '#1f1832', '--text': '#f5f1fb', '--font-mono': 'Mono' };
const readVar = (n) => tokens[n] ?? '';

test('marksPlugin: bands and ticks after the grid, label boxes on top, in resolved colors at the canvas scale', () => {
  let data = { marks: [{ t: 10, label: 'Shot 1', color: 'var(--warn)' }], bands: [{ start: 0, end: 30, label: 'AUTO' }] };
  const plugin = marksPlugin(() => data, { readVar });
  assert.deepEqual(Object.keys(plugin.hooks).sort(), ['draw', 'drawAxes']);
  const { u, calls } = fakePlot();
  plugin.hooks.drawAxes[0](u);
  plugin.hooks.draw[0](u);
  const sets = calls.filter((c) => c[0] === 'set');
  assert.ok(sets.some((c) => c[1] === 'fillStyle' && c[2] === '#b79ce0'), 'the band in the accent');
  assert.ok(sets.some((c) => c[1] === 'strokeStyle' && c[2] === '#ffb81c'), 'the tick in --warn');
  assert.ok(sets.some((c) => c[1] === 'font' && c[2] === '22px Mono'), 'the 11 px label font at 2x');
  assert.ok(sets.some((c) => c[1] === 'lineWidth' && c[2] === 3), 'a 1.5 px tick at 2x');
  const texts = calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  assert.deepEqual(texts.sort(), ['AUTO', 'Shot 1']);
  const fillRect = calls.find((c) => c[0] === 'fillRect');
  assert.deepEqual(fillRect.slice(1), [80, 20, 300, 300], 'the AUTO band: 0 to 30 s of 60');
  // no data: nothing drawn
  data = null;
  const second = fakePlot();
  plugin.hooks.drawAxes[0](second.u);
  plugin.hooks.draw[0](second.u);
  assert.equal(second.calls.length, 0);
});

// ------------------------------------------------------------------------------------------------ adapters

const practice = [
  { lt: 1000, ...phaseMark('auto', 'AUTO') },
  { lt: 4000, kind: 'shot', label: 'Shot 1: 42.0 in' },
  { lt: 31000, ...phaseMark('transition', 'Transition') },
  { lt: 39000, ...phaseMark('teleop', 'TELEOP') },
  { lt: 50000, kind: 'diag', label: 'Hub warning: the battery voltage is very low, charge it now' },
];

test('marksToXMarks: phase spans with labels (the open one runs on), bare phase ticks, labeled kind-colored marks', () => {
  const toT = (m) => m.lt / 1000 + 100;
  const x = marksToXMarks(practice, toT);
  const spans = x.filter((m) => m.to !== undefined);
  assert.deepEqual(
    spans.map((s) => [s.t, s.to, s.label]),
    [
      [101, 131, 'AUTO'],
      [131, 139, 'Transition'],
      [139, null, 'TELEOP'],
    ],
  );
  assert.ok(spans.every((s) => s.color === PHASE_BAND_COLOR));
  const ticks = x.filter((m) => m.to === undefined);
  assert.equal(ticks.length, practice.length);
  assert.deepEqual(ticks.filter((m) => !m.label).map((m) => m.t), [101, 131, 139], 'phase marks are bare: the span has the text');
  const shot = ticks.find((m) => m.t === 104);
  assert.deepEqual(shot, { t: 104, label: 'Shot 1: 42.0 in', color: MARK_KIND_COLORS.shot, priority: MARK_KIND_PRIORITY.shot });
  const diag = ticks.find((m) => m.t === 150);
  assert.ok(diag.label.length <= MARK_LABEL_MAX && diag.label.endsWith('…'));
  // without bands every mark keeps its label and there are no spans
  const plain = marksToXMarks(practice, toT, { bands: false });
  assert.equal(plain.length, practice.length);
  assert.ok(plain.every((m) => m.label && m.to === undefined));
});

test('marksToPlotMarks and marksToPlotBands: the same rules on any axis', () => {
  const toT = (m) => m.lt / 1000;
  assert.deepEqual(marksToPlotMarks(practice, toT).map((m) => m.label ?? null), [null, 'Shot 1: 42.0 in', null, null, practice[4].label]);
  assert.deepEqual(marksToPlotBands(practice, toT, 160), [
    { start: 1, end: 31, label: 'AUTO', color: PHASE_BAND_COLOR },
    { start: 31, end: 39, label: 'Transition', color: PHASE_BAND_COLOR },
    { start: 39, end: 160, label: 'TELEOP', color: PHASE_BAND_COLOR },
  ]);
});

test('a match end mark keeps its label on the plot: no band says "ended" or "aborted"', () => {
  const ended = [...practice, { lt: 160000, ...phaseMark('ended', 'Match ended') }];
  const aborted = [...practice, { lt: 70000, ...phaseMark('aborted', 'Match aborted') }];
  assert.equal(startsPhaseBand(phaseMark('teleop', 'TELEOP')), true);
  assert.equal(startsPhaseBand(phaseMark('ended', 'Match ended')), false);
  assert.equal(startsPhaseBand({ kind: 'practice', label: 'Scored 2' }), false, 'a scoring event has no phase');
  assert.equal(startsPhaseBand({ kind: 'cue', label: 'Endgame', data: { phase: 'teleop' } }), false, 'only practice marks');
  const toT = (m) => m.lt / 1000;
  assert.equal(marksToPlotMarks(ended, toT).at(-1).label, 'Match ended');
  const x = marksToXMarks(aborted, toT);
  assert.ok(x.some((m) => m.to === undefined && m.label === 'Match aborted'));
  assert.deepEqual(
    x.filter((m) => m.to !== undefined).map((m) => [m.label, m.to]),
    [
      ['AUTO', 31],
      ['Transition', 39],
      ['TELEOP', 70],
    ],
    'the aborted mark closes the last band',
  );
});

test('robotSecondsOf maps local mark times to robot seconds; phaseAt finds the phase at a time', () => {
  const toRobot = robotSecondsOf(250000, 5000);
  assert.equal(toRobot({ kind: 'note', label: 'x', lt: 4000 }), 249);
  const bands = phaseBands(practice.map((m) => ({ ...m, t: m.lt / 1000 })), 160);
  assert.equal(phaseAt(bands, 0.5), null, 'before AUTO');
  assert.equal(phaseAt(bands, 1)?.label, 'AUTO');
  assert.equal(phaseAt(bands, 30.99)?.label, 'AUTO');
  assert.equal(phaseAt(bands, 31)?.label, 'Transition');
  assert.equal(phaseAt(bands, 160)?.label, 'TELEOP', 'the last band includes its end');
  assert.equal(phaseAt(bands, 161), null);
  assert.equal(phaseAt([], 3), null);
});

// ------------------------------------------------------------------------------------------------ the audit fixture

test('the practice fixture: every mark kind, the robot mark from the log, three phases, no bad lines', () => {
  const text = readFileSync(new URL('../fixtures/logs/practice-marks-recording.jsonl', import.meta.url), 'utf8');
  const rec = parseRecording('practice-marks-recording.jsonl', text);
  assert.equal(rec.badLines, 0);
  assert.deepEqual([...new Set(rec.marks.map((m) => m.kind))].sort(), [...MARK_KINDS].sort());
  assert.ok(rec.marks.some((m) => m.kind === 'robot' && m.label === 'Intake jammed, reversed'));
  const bands = phaseBands(rec.marks, rec.durationMs / 1000);
  assert.deepEqual(bands.map((b) => b.label), ['AUTO', 'Transition', 'TELEOP']);
  assert.ok(bands.every((b) => !b.open));
  assert.equal(recordingEvents(rec).length, rec.marks.length);
});

// ------------------------------------------------------------------------------------------------ wiring

test('one renderer: the plots use marksPlugin next to their own hooks, the viewer and bar use the shared helpers', () => {
  const plot = src('pages/logs/RecordingPlot.tsx');
  assert.match(plot, /plugins: \[marksPlugin\(\(\) => marksRef\.current\)\]/);
  assert.match(plot, /setScale: \[/, 'the x zoom hook (viewRef) is kept');
  assert.match(plot, /viewRef\.current = min > first/);
  assert.match(plot, /plotRef\.current\?\.redraw\(false\)/, 'new marks redraw without a rebuild');
  const graph = src('tuning/ResponseGraph.tsx');
  assert.match(graph, /plugins: \[marksPlugin\(\(\) => marksRef\.current\)\]/);
  assert.match(graph, /useLiveMarks\(\)/);
  const viewer = src('pages/logs/RecordingViewer.tsx');
  assert.match(viewer, /marksToPlotBands\(rec\.marks/);
  assert.match(viewer, /aria-pressed=\{!off\}/, 'the legend is toggle buttons');
  assert.match(viewer, /marksToCsv\(rec\.marks\)/, 'marks.csv export');
  const recordings = src('pages/logs/Recordings.tsx');
  assert.match(recordings, /<RecordingViewer key=\{openRec\.name\}/);
  assert.ok(recordings.indexOf('setReplayMarks(rec.marks)') < recordings.indexOf('.startReplay('), 'marks before startReplay');
  const bar = src('shell/ReplayBar.tsx');
  assert.match(bar, /phaseBands\(marks, durationS\)/);
  assert.match(bar, /clearReplayMarks\(\)/);
  // the phase chip reserves the width of its longest text, so the scrubber does not shift during a replay
  assert.match(bar, /phaseTexts\.map\(/);
  assert.match(src('shell/replayBar.css'), /\.replay-phase-text > span \{\s*grid-area: 1 \/ 1;\s*visibility: hidden;/);
  // no second label layout or chart plugin anywhere
  for (const file of ['pages/logs/RecordingPlot.tsx', 'pages/logs/RecordingViewer.tsx', 'shell/ReplayBar.tsx', 'tuning/ResponseGraph.tsx']) {
    assert.doesNotMatch(src(file), /function layoutMarkLabels|function planMarkDrawing|function marksPlugin/, file);
  }
});
