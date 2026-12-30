// The path optimizer on autos with groups, waits, markers, shared poses, and pathfind steps: no command stops running and
// no points go without a word, no new collision, and no sentence that is false for the route shown.  The random part checks
// each result against the preview timeline and the drawn files, not against the optimizer's own schedule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSeason } from '../../shared/season.ts';
import { checkTrajectory, footprintCorners } from '../../src/autobuilder/math/collision.ts';
import { flipPath } from '../../src/autobuilder/math/frames.ts';
import { autoEstimate } from '../../src/autobuilder/math/score.ts';
import { buildTimeline, poseAtTime } from '../../src/autobuilder/math/timeline.ts';
import { generateTrajectory, timeAtT } from '../../src/autobuilder/math/trajectory.ts';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { lostRuns, runsIn } from '../../src/autobuilder/optimize/commandRuns.ts';
import { optimize } from '../../src/autobuilder/optimize/optimize.ts';
import { poseGroups } from '../../src/autobuilder/optimize/poses.ts';

const base = { ...defaultProject(), allianceFlip: 'none', keepOut: [] };
const ALL = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };
const drive = (path) => ({ type: 'path', path });
const run = (name) => ({ type: 'named', name });
const wait = (seconds) => ({ type: 'wait', seconds });
const group = (type, ...children) => ({ type, children });
const autoOf = (name, command, startingPose = null) => ({ version: 1, name, startingPose, command });
const season = validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack;
const sides = (p) => (p.allianceFlip === 'none' ? [p.defaultAlliance] : ['red', 'blue']);
const timeline = (auto, paths, project, alliance = project.defaultAlliance) =>
  buildTimeline(auto, (n) => (paths[n] ? generateTrajectory(alliance === project.defaultAlliance ? paths[n] : flipPath(paths[n], project), project) : null), project, alliance);

/** pts: [x, y, handle x, handle y], the handle out of the waypoint; the one into it is its mirror. */
function route(name, project, pts, over = {}) {
  const last = pts.length - 1;
  return {
    ...newPath(name, project),
    waypoints: pts.map(([x, y, hx = 0, hy = 0], i) => ({ anchor: { x, y }, prevControl: i ? { x: x - hx, y: y - hy } : null, nextControl: i < last ? { x: x + hx, y: y + hy } : null })),
    idealStartingState: { velocityIn: 0, rotationDeg: 0 },
    goalEndState: { velocityIn: 0, rotationDeg: 0 },
    ...over,
  };
}

// ------------------------------------------------------------------------------------------------ a delayed command

const project = { ...base, namedCommands: { intake: { previewSeconds: 1.5 }, spin: { previewSeconds: 0 } } };
const GO = route('Go', project, [[20, 20, 0, 40], [30, 90, 30, 10], [70, 40]]);
const COLLECT = route('Collect', project, [[70, 40, 15, 0], [118, 40, 15, 0]]);
const goS = generateTrajectory(GO, project).totalTimeS;
const collectS = generateTrajectory(COLLECT, project).totalTimeS;
const solve = (command, over = {}, options = {}) =>
  optimize({ project, paths: { Go: GO, Collect: COLLECT }, autos: { A: autoOf('A', command) }, target: { kind: 'auto', name: 'A' }, options: { ...ALL, ...options }, poses: [], budgetMs: 1e9, ...over }, { maxEvals: 1500 });
const after = (r) => ({ Go: GO, Collect: COLLECT, ...Object.fromEntries(r.paths.map((p) => [p.name, p.path])) });
const delayed = (seconds, command) => group('deadline', group('sequential', drive('Go'), drive('Collect')), group('sequential', wait(seconds), run(command)));

test('a delayed command still runs as long as before: the route gives up time for it', () => {
  // it needs all but the last 0.5 s of the drawn drive
  const command = delayed(goS + collectS - 2, 'intake');
  const r = solve(command);
  assert.equal(r.status, 'faster', r.message);
  assert.equal(r.lost, undefined);
  const tl = timeline(autoOf('A', command), after(r), project);
  const item = tl.items.find((i) => i.label === 'intake');
  assert.ok(item && !item.interrupted && item.t1 - item.t0 > 1.5 - 1e-6, JSON.stringify(item));
  assert.ok(tl.totalS < goS + collectS - 0.35, `${tl.totalS} of ${goS + collectS - 0.5} s`);
});

test('when every faster route takes something from a command, the result names it', () => {
  const cut = solve(delayed(goS + collectS - 1, 'intake')); // drawn, its group already ends it after 1 s
  assert.equal(cut.status, 'faster');
  assert.match(cut.lost.join('\n'), /^“intake” in “A” (does not run any more: its group ends before it starts|is cut off earlier: it runs for \d\.\d\d s, before 1\.00 s)\.$/);
  assert.ok(!cut.notes.some((n) => n.includes('runs beside it')) || cut.lost[0].includes('cut off'), cut.notes.join('\n'));
  // twice in the auto: which one
  const twice = solve(group('sequential', run('intake'), delayed(goS + collectS - 1, 'intake')));
  assert.match(twice.lost.join('\n'), /^The 2nd “intake” in “A” /);
  // the target is only the path, and the auto still counts
  const path = solve(delayed(goS + collectS - 1, 'intake'), { target: { kind: 'path', name: 'Go' } });
  assert.equal(path.lost?.length, 1);
  // a marker that a group ends the path before
  const paths = { Go: GO, Collect: { ...COLLECT, eventMarkers: [{ name: 'drop', t: 0.9, command: null }] } };
  const marker = solve(group('race', group('sequential', drive('Go'), drive('Collect')), wait(30)), { paths });
  assert.equal(marker.lost, undefined);
});

test('a command that now starts at another place is listed', () => {
  const r = solve(group('parallel', group('sequential', drive('Go'), drive('Collect')), group('sequential', wait(goS + 0.2), run('intake'))));
  assert.equal(r.status, 'faster');
  assert.equal(r.lost, undefined);
  assert.match(r.notes.join('\n'), /“intake” in “A” now starts \d+\.\d in away from its old place/);
});

test('the shape is said to be kept only as far as it is, and a command to run only as long as it can', () => {
  const long = route('Go', project, [[20, 20, 0, 25], [50, 75, 20, 0], [85, 40, 0, -20], [118, 100]]);
  const command = group('parallel', drive('Go'), group('sequential', group('race', run('spin'), wait(0.4)), run('intake')));
  const r = solve(command, { paths: { Go: long } });
  assert.equal(r.status, 'faster', r.message);
  const said = r.notes.filter((n) => n.includes('keeps its shape')).join('\n');
  assert.match(said, /“Go” keeps its shape up to waypoint 2 /);
  assert.doesNotMatch(said, /whole path/);
});

// ------------------------------------------------------------------------------------------------ random autos

function numbers(seed) {
  let s = (seed * 48271 + 11) % 2147483647;
  for (let i = 0; i < 5; i++) s = (s * 16807) % 2147483647;
  return (a, b) => a + ((b - a) * (s = (s * 16807) % 2147483647)) / 2147483647;
}

export function randomAuto(seed) {
  const R = numbers(seed);
  const int = (n) => Math.floor(R(0, n - 1e-9));
  const pick = (l) => l[int(l.length)];
  const p = {
    ...base,
    allianceFlip: pick(['none', 'mirrorX', 'rotate180']),
    namedCommands: { intake: { previewSeconds: R(0.3, 2.5) }, shoot: { previewSeconds: R(0.2, 1) }, spin: { previewSeconds: 0 }, arm: {} },
    keepOut: R(0, 1) < 0.4 ? [{ id: 'k', name: 'Area', shape: { type: 'rect', cx: R(45, 100), cy: R(45, 100), w: R(2, 20), h: R(2, 20), rotationDeg: R(0, 90) }, marginIn: 1, alliance: pick(['both', 'red', 'blue']), autoOnly: false, enabled: true }] : [],
  };
  const n = 2 + int(3);
  const joints = Array.from({ length: n + 1 }, () => ({ x: R(18, 126), y: R(18, 126), r: R(-180, 180) }));
  // half of them with a season: from the wall, to the loading zone, and another auto that finds its own way to the end
  const Q = numbers(seed + 7919);
  const half = Math.max(p.robot.lengthIn, p.robot.widthIn) / 2 + p.robot.bumperIn;
  if (Q(0, 1) < 0.4) Object.assign(joints[0], { x: p.robot.lengthIn / 2 + p.robot.bumperIn + p.wallMarginIn + Q(0, 0.3), r: 0 });
  if (Q(0, 1) < 0.5) Object.assign(joints[n], { x: Q(half + 1, half + 10), y: Q(90, 118), r: Q(0, 1) < 0.5 ? 90 : 0 });
  const goal = Q(0, 1) < 0.5 ? joints[n] : null;
  if (goal) p.linkedWaypoints = { Goal: { x: goal.x, y: goal.y } };
  if (goal && Q(0, 1) < 0.5) p.keepOut.push({ id: 'g', name: 'Beside', shape: { type: 'rect', cx: goal.x + Q(half, half + 6) * (Q(0, 1) < 0.5 ? 1 : -1), cy: goal.y + Q(-14, 14), w: 4, h: 8, rotationDeg: 0 }, marginIn: 0, alliance: pick(['both', 'red', 'blue']), autoOnly: false, enabled: true });
  const paths = {};
  const names = joints.slice(1).map((_, i) => `P${i + 1}`);
  names.forEach((name, i) => {
    const [a, b] = [joints[i], joints[i + 1]];
    const mid = R(0, 1) < 0.5 ? [[R(18, 126), R(18, 126), R(-20, 20), R(-20, 20)]] : [];
    const last = mid.length + 1;
    paths[name] = route(name, p, [[a.x, a.y, R(-25, 25), R(-25, 25)], ...mid, [b.x, b.y, R(-25, 25), R(-25, 25)]], {
      idealStartingState: { velocityIn: 0, rotationDeg: a.r },
      goalEndState: { velocityIn: 0, rotationDeg: b.r },
      eventMarkers: R(0, 1) < 0.4 ? [{ name: 'drop', t: R(0, last), command: R(0, 1) < 0.5 ? null : run('shoot') }] : [],
    });
  });
  if (goal) paths[names[n - 1]].waypoints.at(-1).linkedName = 'Goal';
  const secs = names.map((k) => generateTrajectory(paths[k], p).totalTimeS);
  const command = () => run(pick(['intake', 'shoot', 'spin', 'arm']));
  const around = (inner, s, depth = 0) => {
    const late = group('sequential', wait(R(0, 1.1) * s), ...(R(0, 1) < 0.3 ? [command(), command()] : [command()]));
    const other = pick([command, () => late, () => late, () => group('race', command(), wait(R(0, 1) * s))])();
    const type = pick(['parallel', 'race', 'deadline', 'deadline']);
    // a race with a command that has no time ends at once in the preview
    const g = type === 'race' ? group('race', inner, group('sequential', wait(R(0.6, 1.5) * s), command())) : group(type, inner, other);
    return depth < 1 && R(0, 1) < 0.25 ? around(g, s, depth + 1) : g;
  };
  const steps = [];
  for (let i = 0; i < n; ) {
    const k = Math.min(n - i, 1 + int(3));
    const inner = names.slice(i, i + k).flatMap((name) => [drive(name), ...(R(0, 1) < 0.3 ? [command()] : [])]);
    const s = secs.slice(i, i + k).reduce((a, b) => a + b, 0);
    steps.push(R(0, 1) < 0.8 ? around(inner.length > 1 ? group('sequential', ...inner) : inner[0], s) : group('sequential', ...inner));
    i += k;
  }
  const autos = { Main: autoOf('Main', group('sequential', ...steps), R(0, 1) < 0.5 ? { x: joints[0].x, y: joints[0].y, rotationDeg: joints[0].r } : null) };
  if (R(0, 1) < 0.4) autos.Other = autoOf('Other', around(group('sequential', drive(names[0]), drive(names[1])), secs[0] + secs[1]));
  if (goal) {
    const steps = [{ type: 'pathfind', waypoint: 'Goal', rotationDeg: Q(0, 1) < 0.3 ? goal.r : Q(-180, 180) }, ...(Q(0, 1) < 0.3 ? [command()] : [])];
    autos.Find = autoOf('Find', Q(0, 1) < 0.2 ? group('race', group('sequential', ...steps), wait(Q(0.5, 4))) : group('sequential', ...steps), { x: Q(18, 126), y: Q(18, 126), rotationDeg: Q(-180, 180) });
  }
  const files = { project: p, paths, autos, season: Q(0, 1) < 0.7 ? season : null };
  const options = { ...ALL, heldStretches: R(0, 1) < 0.25, extraRoomIn: R(0, 1) < 0.5 ? 0 : 2 };
  const far = Q(0, 1) < 0.6;
  const poses = far || R(0, 1) < 0.6 ? poseGroups({ ...files, options }).filter(() => R(0, 1) < 0.7).map((g) => ({ poseId: g.id, radiusIn: far ? Q(6, 24) : R(2, 12), heading: pick([{ kind: 'keep' }, { kind: 'turn', maxDeg: 30 }]) })) : [];
  return { ...files, options, poses, target: R(0, 1) < 0.8 ? { kind: 'auto', name: 'Main' } : { kind: 'path', name: names[0] }, budgetMs: 1e9 };
}

const cmd = (tl) => new Map(tl.items.filter((i) => i.type === 'named').map((i) => [i.node.join('/'), i]));
const kept = (was, now, segments) => {
  const at = (w, c) => JSON.stringify([w[c]?.x, w[c]?.y]);
  for (let k = 0; k < segments; k++) for (const [i, c] of [[k, 'anchor'], [k, 'nextControl'], [k + 1, 'anchor'], [k + 1, 'prevControl']]) if (at(was.waypoints[i], c) !== at(now.waypoints[i], c)) return false;
  return true;
};

/** The least room (in) between the robot and the wall at the start and the end, and more than 1 in from both. */
function wallRoom(path, p) {
  const { states } = generateTrajectory(path, p);
  const room = (s) => Math.min(...footprintCorners(p.robot, s.x, s.y, s.rotationDeg).map((c) => Math.min(c.x, c.y, p.fieldSizeIn - c.x, p.fieldSizeIn - c.y))) - p.wallMarginIn;
  const end = states.at(-1);
  return { ends: [room(states[0]), room(end)], between: Math.min(...states.filter((s) => s.distIn > 1 && s.distIn < end.distIn - 1).map(room)) };
}

/** Points, pathfind steps, slower autos, and what is said about the wall. */
function wrongAround(req, r, p, paths, autos, said) {
  const out = [];
  for (const [name, auto] of Object.entries(req.autos)) {
    for (const alliance of sides(p)) {
      const [a, b] = [timeline(auto, req.paths, req.project, alliance), timeline(autos[name], paths, p, alliance)];
      if (r.poses.length && !(req.target.kind === 'auto' && req.target.name === name) && b.totalS > a.totalS + 0.0201) out.push(`${name} on ${alliance} gets slower: ${a.totalS} -> ${b.totalS}`);
      const time = (tl, project) => {
        const t = {};
        for (const d of tl.drives) if (d.pathfind) for (const i of checkTrajectory(d.traj, d.path, project, alliance)) t[`${d.node}|${i.obstacleId}`] = (t[`${d.node}|${i.obstacleId}`] ?? 0) + i.durationS;
        return t;
      };
      const before = time(a, req.project);
      for (const [id, s] of Object.entries(time(b, p))) if (s > (before[id] ?? 0) + 1e-9) out.push(`the pathfind step of ${name} on ${alliance} touches ${id}: ${before[id] ?? 0} -> ${s} s`);
      if (!req.season) continue;
      const parts = (tl, project) => autoEstimate({ pack: req.season, project, timeline: tl, alliance }).parts.filter((x) => x.kind === 'pose');
      const is = parts(b, p);
      for (const x of parts(a, req.project)) {
        const words = `“${name}” no longer gets ${x.label}, `;
        const mine = (s) => s.includes(words) && (!s.startsWith('On the ') || s.startsWith(`On the ${alliance}`));
        const gone = is.find((y) => y.id === x.id).points < x.points;
        if (gone !== (r.lost ?? []).some(mine)) out.push(`${x.label} of ${name} on ${alliance}: ${gone ? 'lost without a word' : 'not lost'}`);
        if (gone) for (const s of said.filter(mine)) said.splice(said.indexOf(s), 1);
      }
    }
  }
  for (const n of r.notes) {
    const m = /“(P\d)”.* now pass(?:es)? the wall with ([\d.]+) in/.exec(n);
    if (!m || n.includes('” and “')) continue;
    const [was, is] = [wallRoom(req.paths[m[1]], req.project), wallRoom(paths[m[1]], p)];
    const said = Number(m[2]) + 0.06;
    if (is.between > said && is.ends.every((x, i) => x > said || x > was.ends[i] - 0.05)) out.push(`no less room: ${JSON.stringify([was, is])}: ${n}`);
  }
  return out;
}

/** Everything that is wrong with a result, in words. */
export function wrong(req, r) {
  if (r.status === 'error') return [r.message];
  const out = [];
  const p = r.project ?? req.project;
  const paths = { ...req.paths, ...Object.fromEntries(r.paths.map((c) => [c.name, c.path])) };
  const autos = { ...req.autos, ...r.autos };
  const lost = r.lost ?? [];
  const said = [...lost];
  for (const [name, auto] of Object.entries(req.autos)) {
    const [a, b] = [timeline(auto, req.paths, req.project), timeline(autos[name], paths, p)];
    const now = cmd(b);
    for (const [node, i] of cmd(a)) {
      const j = now.get(node);
      const mine = (s) => s.includes(`“${i.label}” in “${name}”`);
      const s0 = i.t1 - i.t0;
      const s1 = j ? j.t1 - j.t0 : 0;
      const gone = !j || s1 < s0 - 1e-5;
      if (gone && !lost.some(mine)) out.push(`${i.label} at ${node} of ${name} lost without a word: ${s0} -> ${j ? s1 : 'gone'}`);
      if (gone) lost.filter(mine).forEach((s) => said.splice(said.indexOf(s), said.includes(s) ? 1 : 0));
      // the preview keeps a command without a time that starts just as its group ends
      if (!gone && s0 === 0) lost.filter((s) => mine(s) && s.includes('almost no time')).forEach((s) => said.splice(said.indexOf(s), said.includes(s) ? 1 : 0));
      if (gone || !j) continue;
      const [q0, q1] = [poseAtTime(a, i.t0), poseAtTime(b, j.t0)];
      const moving = [[a, i.t0], [b, j.t0]].some(([tl, t]) => tl.drives.some((d) => d.t0 < t - 1e-5 && t < d.t1 - 1e-5));
      const d = Math.hypot(q0.x - q1.x, q0.y - q1.y);
      if (moving && d > 2.1 && !r.notes.some((s) => mine(s) && s.includes('starts'))) out.push(`${i.label} at ${node} of ${name} starts ${d} in away without a word`);
    }
    // markers
    const reached = (tl) => tl.drives.flatMap((d) => d.traj.path.eventMarkers.map((m, i) => ({ id: `${d.node}#${i}`, name: `“${m.name}” on “${d.path}” in “${name}”`, on: d.t0 + timeAtT(d.traj, m.t) < d.t1 + 1e-7 })));
    const then = new Map(reached(b).map((m) => [m.id, m.on]));
    for (const m of reached(a)) {
      if (!m.on || then.get(m.id)) continue;
      if (!lost.some((s) => s.includes(m.name))) out.push(`marker ${m.name} lost without a word`);
      lost.filter((s) => s.includes(m.name)).forEach((s) => said.splice(said.indexOf(s), said.includes(s) ? 1 : 0));
    }
    // drives that met still meet
    for (let k = 1; k < a.drives.length && k < b.drives.length; k++) {
      const gap = (x) => Math.hypot(x.drives[k].traj.startPose.x - x.drives[k - 1].traj.endPose?.x, x.drives[k].traj.startPose.y - x.drives[k - 1].traj.endPose?.y);
      if (gap(b) > gap(a) + 0.01) out.push(`a gap of ${gap(b)} in at drive ${k} of ${name}`);
    }
    for (const n of r.notes) {
      const m = /^“(P\d)” keeps its shape(?: up to waypoint (\d))? while (.*?) runs? beside it in (.*?)\./.exec(n);
      if (!m) continue;
      if (!kept(req.paths[m[1]], paths[m[1]], m[2] ? m[2] - 1 : req.paths[m[1]].waypoints.length - 1)) out.push(`not kept: ${n}`);
      if (m[4] !== `“${name}”`) continue;
      for (const [, c] of m[3].matchAll(/“(.*?)”/g)) if (!b.items.some((i) => i.label === c && b.drives.some((d) => d.path === m[1] && i.t0 < d.t1 && i.t1 >= d.t0))) out.push(`${c} does not run beside: ${n}`);
    }
  }
  if (r.status === 'faster') out.push(...wrongAround(req, r, p, paths, autos, said));
  for (const m of r.message.matchAll(/“([^”]*)” would get slower/g)) if (!req.autos[m[1]] || m[1] === req.target.name) out.push(`not another auto: ${r.message}`);
  if (r.status === 'faster') for (const s of said) out.push(`not lost: ${s}`);
  for (const c of r.paths) {
    for (const alliance of p.allianceFlip === 'none' ? ['red'] : ['red', 'blue']) {
      const time = (path) => {
        const t = {};
        for (const i of checkTrajectory(generateTrajectory(alliance === p.defaultAlliance ? path : flipPath(path, p), p), c.name, p, alliance)) t[i.obstacleId] = (t[i.obstacleId] ?? 0) + i.durationS;
        return t;
      };
      const before = time(req.paths[c.name]);
      for (const [id, s] of Object.entries(time(c.path))) {
        const word = r.notes.some((n) => n.includes('still touches') && n.includes(`“${c.name}”`));
        if (s > (before[id] ?? 0) + (word && before[id] ? 0.05 : 1e-9)) out.push(`${c.name} on ${alliance} touches ${id}: ${before[id] ?? 0} -> ${s} s`);
      }
    }
  }
  return out;
}

test('random autos: nothing is lost without a word, nothing new is touched, and no sentence is false', () => {
  const [from, to, evals] = (process.env.KINETIC_RANDOM_AUTOS ?? '1,60,500').split(',').map(Number);
  const seen = { faster: 0, none: 0, lost: 0, points: 0, blocked: 0, moved: 0, grouped: 0 };
  const bad = [];
  for (let seed = from; seed <= to; seed++) {
    const req = randomAuto(seed);
    const r = optimize(req, { maxEvals: evals });
    seen[r.status]++;
    if (r.lost) seen.lost++;
    if (r.lost?.some((s) => s.includes('no longer gets'))) seen.points++;
    if (r.blocked) seen.blocked++;
    if (process.env.KINETIC_RANDOM_AUTOS && r.status === 'none' && r.message.includes('would get slower')) console.log(seed, r.message);
    if (r.poses.length) seen.moved++;
    if (r.notes.some((n) => n.includes('keeps its shape'))) seen.grouped++;
    bad.push(...wrong(req, r).map((w) => `${seed}: ${w}`));
  }
  if (process.env.KINETIC_RANDOM_AUTOS) console.log(JSON.stringify(seen));
  assert.deepEqual(bad, []);
  assert.ok(seen.faster > (to - from) / 3 && seen.moved > 0, JSON.stringify(seen));
});
test('a race with a command of unknown time may take as long as its other step: what runs after it may lose time', () => {
  // spin has no preview time, so the race shows as 0 s, and it can take as long as the wait
  const short = route('Go', project, [[20, 20, 15, 0], [90, 20, 15, 0]]);
  const wasS = generateTrajectory(GO, project).totalTimeS;
  const nowS = generateTrajectory(short, project).totalTimeS;
  assert.ok(nowS > 1.5 && wasS > nowS, `${wasS} then ${nowS}`);
  // the new drive is long enough for intake from the start, but not after the wait
  const lateS = nowS - 1.2;
  const command = group('deadline', drive('Go'), group('sequential', group('race', run('spin'), wait(lateS)), run('intake')));
  const files = (paths) => ({ auto: autoOf('A', command), paths, project });
  const [was, now] = [files({ Go: GO }), files({ Go: short })];
  assert.deepEqual(lostRuns('A', was, now), [`“intake” in “A” may be cut off earlier: it can get as little as ${(nowS - lateS).toFixed(2)} s, and needs 1.50 s. A command before it has no preview time.`]);
  // the preview's own times stay
  assert.equal(runsIn(was).find((r) => r.name === 'intake').from, 0);
});
