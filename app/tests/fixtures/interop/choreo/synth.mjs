// Synthetic Choreo-format files for the Choreo importer tests (item 11 S3; INTEROP-SPEC §9: synthetic fixtures only).
// Every trajectory here is worked out from a closed-form curve and a smooth time law, written with the member names of
// Choreo's file format and invented values; nothing is copied from Choreo or from a team's files.
//
// The committed .traj and .chor files next to this one are this module's output; choreo.test.mjs checks that they still
// match.  To write them again: node tests/fixtures/interop/choreo/synth.mjs (from app/).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Seconds between samples. */
export const DT = 0.05;
/** A synthetic robot mass for the force arrays, kg. */
const MASS = 14;

const r6 = (v) => {
  const r = Math.round(v * 1e6) / 1e6;
  return r === 0 ? 0 : r;
};

/** Smootherstep time law: progress s (0 to 1) and its first two time derivatives; zero speed and acceleration at both ends. */
function law(T, t) {
  const u = Math.min(1, Math.max(0, t / T));
  return {
    s: u * u * u * (10 - 15 * u + 6 * u * u),
    ds: (30 * u * u * (1 - u) * (1 - u)) / T,
    dds: (60 * u * (1 - u) * (1 - 2 * u)) / (T * T),
  };
}

function times(T) {
  const n = Math.round(T / DT);
  return Array.from({ length: n + 1 }, (_, k) => (k === n ? T : k * DT));
}

/**
 * Swerve samples along curve(s) → {x, y, dx, dy, ddx, ddy} (derivatives by s), turning from h0 to h1 (radians) with the
 * same time law.  t0 offsets the times.
 */
export function swerveSamples({ T, curve, h0, h1, t0 = 0 }) {
  return times(T).map((t) => {
    const { s, ds, dds } = law(T, t);
    const c = curve(s);
    const vx = c.dx * ds;
    const vy = c.dy * ds;
    const ax = c.ddx * ds * ds + c.dx * dds;
    const ay = c.ddy * ds * ds + c.dy * dds;
    const f = (a) => Array.from({ length: 4 }, () => r6((MASS * a) / 4));
    return {
      t: r6(t0 + t),
      x: r6(c.x),
      y: r6(c.y),
      heading: r6(h0 + (h1 - h0) * s),
      vx: r6(vx),
      vy: r6(vy),
      omega: r6((h1 - h0) * ds),
      ax: r6(ax),
      ay: r6(ay),
      alpha: r6((h1 - h0) * dds),
      fx: f(ax),
      fy: f(ay),
    };
  });
}

/** Differential samples along curve(s); the robot faces along the curve (backward when reverse). */
export function differentialSamples({ T, curve, trackWidth, reverse = false, t0 = 0 }) {
  const ts = times(T);
  const raw = ts.map((t) => {
    const { s, ds } = law(T, t);
    const c = curve(s);
    const sp = Math.hypot(c.dx, c.dy);
    const turn = (c.dx * c.ddy - c.dy * c.ddx) / (sp * sp); // dθ/ds
    const v = (reverse ? -1 : 1) * sp * ds;
    const omega = turn * ds;
    const heading = Math.atan2(c.dy, c.dx) + (reverse ? Math.PI : 0);
    return { t, c, v, omega, heading };
  });
  return raw.map((r, k) => {
    const a = raw[Math.max(0, k - 1)];
    const b = raw[Math.min(raw.length - 1, k + 1)];
    const span = b.t - a.t;
    const acc = span > 0 ? (b.v - a.v) / span : 0;
    const alpha = span > 0 ? (b.omega - a.omega) / span : 0;
    const vl = r.v - (r.omega * trackWidth) / 2;
    const vr = r.v + (r.omega * trackWidth) / 2;
    const al = acc - (alpha * trackWidth) / 2;
    const ar = acc + (alpha * trackWidth) / 2;
    return {
      t: r6(t0 + r.t),
      x: r6(r.c.x),
      y: r6(r.c.y),
      heading: r6(Math.atan2(Math.sin(r.heading), Math.cos(r.heading))),
      vl: r6(vl),
      vr: r6(vr),
      omega: r6(r.omega),
      al: r6(al),
      ar: r6(ar),
      alpha: r6(alpha),
      fl: r6((MASS * al) / 2),
      fr: r6((MASS * ar) / 2),
    };
  });
}

const m = (v) => ({ exp: `${v} m`, val: v });
const s = (v) => ({ exp: `${v} s`, val: v });

/** An S-shaped curve across the field: one full sine period. */
export const sCurve = (s0) => ({
  x: 0.6 + 2.4 * s0,
  y: 1.8 + 0.45 * Math.sin(2 * Math.PI * s0),
  dx: 2.4,
  dy: 0.9 * Math.PI * Math.cos(2 * Math.PI * s0),
  ddx: 0,
  ddy: -1.8 * Math.PI * Math.PI * Math.sin(2 * Math.PI * s0),
});

/** A straight line from a to b. */
export const line = (a, b) => (s0) => ({ x: a.x + (b.x - a.x) * s0, y: a.y + (b.y - a.y) * s0, dx: b.x - a.x, dy: b.y - a.y, ddx: 0, ddy: 0 });

/** A circular arc: center c, radius r, from angle a0 to a1 (radians). */
export const arc = (c, r, a0, a1) => (s0) => {
  const a = a0 + (a1 - a0) * s0;
  const k = a1 - a0;
  return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a), dx: -r * Math.sin(a) * k, dy: r * Math.cos(a) * k, ddx: -r * Math.cos(a) * k * k, ddy: -r * Math.sin(a) * k * k };
};

function params(points) {
  return {
    waypoints: points.map((p) => ({ x: m(p.x), y: m(p.y), heading: { exp: `${p.h} rad`, val: p.h }, intervals: 30, split: !!p.split, fixTranslation: true, fixHeading: true, overrideIntervals: false })),
    constraints: [
      { from: 'first', to: null, data: { type: 'StopPoint', props: {} }, enabled: true },
      { from: 'last', to: null, data: { type: 'StopPoint', props: {} }, enabled: true },
    ],
    targetDt: s(DT),
  };
}

/** "S Curve": one swerve part, an S across the field while turning a quarter turn, and one event. */
export function sCurveTraj() {
  const T = 3.2;
  const samples = swerveSamples({ T, curve: sCurve, h0: 0, h1: Math.PI / 2 });
  const p = params([
    { x: 0.6, y: 1.8, h: 0 },
    { x: 3.0, y: 1.8, h: Math.PI / 2 },
  ]);
  return {
    name: 'S Curve',
    version: 1,
    snapshot: { waypoints: [], constraints: [], targetDt: DT },
    params: p,
    trajectory: { sampleType: 'Swerve', waypoints: [0, T], samples, splits: [0] },
    events: [{ name: 'Mid', from: { target: 0, targetTimestamp: 0, offset: s(1.6) }, event: { type: 'named', data: { name: 'Mid' } } }],
  };
}

export const TWO_PARTS = { TA: 1.6, TB: 2.0 };

/** "Two Parts": a straight part, a stop with a turn, then an arc; split at the stop; five events. */
export function twoPartsTraj() {
  const { TA, TB } = TWO_PARTS;
  const a = swerveSamples({ T: TA, curve: line({ x: 0.6, y: 0.6 }, { x: 1.8, y: 1.2 }), h0: 0, h1: 0.5 });
  const b = swerveSamples({ T: TB, curve: arc({ x: 1.8, y: 2.2 }, 1.0, -Math.PI / 2, 0), h0: 0.5, h1: 1.5, t0: TA });
  const samples = [...a, ...b.slice(1)];
  return {
    name: 'Two Parts',
    version: 1,
    snapshot: { waypoints: [], constraints: [], targetDt: DT },
    params: params([
      { x: 0.6, y: 0.6, h: 0 },
      { x: 1.8, y: 1.2, h: 0.5, split: true },
      { x: 2.8, y: 2.2, h: 1.5 },
    ]),
    trajectory: { sampleType: 'Swerve', waypoints: [0, TA, TA + TB], samples, splits: [0, a.length - 1] },
    events: [
      { name: 'Open intake', from: { target: 0, targetTimestamp: 0, offset: s(0.5) }, event: { type: 'named', data: { name: 'Open intake' } } },
      {
        name: 'Score',
        from: { target: 1, targetTimestamp: TA, offset: s(0.4) },
        event: { type: 'sequential', data: { commands: [{ type: 'wait', data: { waitTime: 0.25 } }, { type: 'named', data: { name: 'Score' } }] } },
      },
      { name: 'Lights', from: { target: 2, targetTimestamp: null, offset: s(-0.3) }, event: null },
      { name: 'Late', from: { target: 2, targetTimestamp: TA + TB, offset: s(1) }, event: { type: 'named', data: { name: 'Late' } } },
      { name: 'Nowhere', from: { target: null, targetTimestamp: null, offset: s(0) }, event: null },
    ],
  };
}

/** "Tank Arc": a differential quarter circle (version 2). */
export function tankArcTraj({ reverse = false } = {}) {
  const T = 2.4;
  const samples = differentialSamples({ T, curve: arc({ x: 0.8, y: 2.6 }, 1.0, -Math.PI / 2, 0), trackWidth: 0.36, reverse });
  return {
    name: 'Tank Arc',
    version: 2,
    params: params([
      { x: 0.8, y: 1.6, h: 0 },
      { x: 1.8, y: 2.6, h: Math.PI / 2 },
    ]),
    trajectory: { sampleType: 'Differential', waypoints: [0, T], samples, splits: [] },
    events: [],
  };
}

const q = (exp, v) => ({ exp, val: v });

/** "Swerve Project": a swerve .chor with every config value, off-center modules, and editor-only keys (version 1). */
export function swerveChor() {
  return {
    name: 'Swerve Project',
    version: 1,
    type: 'Swerve',
    variables: { expressions: {}, poses: {} },
    config: {
      frontLeft: { x: q('6.7 in', 0.17), y: q('7.1 in', 0.18) },
      backLeft: { x: q('-5.9 in', -0.15), y: q('7.1 in', 0.18) },
      mass: q('14 kg', 14),
      inertia: q('0.45 kg m ^ 2', 0.45),
      gearing: q('20', 20),
      radius: q('1.9 in', 0.048),
      vmax: q('6000 RPM', (6000 * 2 * Math.PI) / 60),
      tmax: q('0.9 N * m', 0.9),
      cof: q('1.1', 1.1),
      bumper: { front: q('9.4 in', 0.24), side: q('8.7 in', 0.22), back: q('7.9 in', 0.2) },
      differentialTrackWidth: q('14 in', 0.3556),
    },
    generationFeatures: [],
    codegen: { root: null, genVars: true, genTrajData: true },
  };
}

/** "Tank Project": a differential .chor (version 2). */
export function tankChor() {
  return {
    name: 'Tank Project',
    version: 2,
    type: 'Differential',
    config: {
      mass: q('12 kg', 12),
      inertia: q('0.4 kg m ^ 2', 0.4),
      gearing: q('15', 15),
      radius: q('2 in', 0.0508),
      vmax: q('5000 RPM', (5000 * 2 * Math.PI) / 60),
      tmax: q('0.8 N * m', 0.8),
      cof: q('1', 1),
      bumper: { front: q('9 in', 0.2286), side: q('9 in', 0.2286), back: q('9 in', 0.2286) },
      differentialTrackWidth: q('14 in', 0.3556),
    },
  };
}

/** The committed fixture files: file name → content. */
export function fixtures() {
  return {
    'S Curve.traj': sCurveTraj(),
    'Two Parts.traj': twoPartsTraj(),
    'Tank Arc.traj': tankArcTraj(),
    'Swerve Project.chor': swerveChor(),
    'Tank Project.chor': tankChor(),
  };
}

export const HERE = dirname(fileURLToPath(import.meta.url));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, doc] of Object.entries(fixtures())) writeFileSync(join(HERE, name), `${JSON.stringify(doc, null, 1)}
`);
}
