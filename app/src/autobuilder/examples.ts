// Example paths and autos for the Auto Builder's first-run state ("Start with example autos").  Generic names, drawn in
// pedro coordinates for the red alliance (one tile in from the red audience corner) and converted to the project's
// frame, clear of the default no-go areas of the BIOBUZZ preset.  Pure and test-importable.
import type { KAuto, KPath, KPoint, KProject } from '@shared/protocol';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { fromPedro, rotationFromPedro } from './math/frames.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { newAuto, newPath } from './model.ts';

interface Leg {
  name: string;
  /** Pedro anchors with the outgoing / incoming control points, in inches. */
  pts: { a: KPoint; prev?: KPoint; next?: KPoint }[];
  startDeg: number;
  endDeg: number;
}

const LEGS: Leg[] = [
  {
    name: 'Leave start',
    pts: [
      { a: { x: 20, y: 20 }, next: { x: 32, y: 20 } },
      { a: { x: 52, y: 30 }, prev: { x: 42, y: 26 } },
    ],
    startDeg: 0,
    endDeg: 45,
  },
  {
    name: 'To pickup',
    pts: [
      { a: { x: 52, y: 30 }, next: { x: 26, y: 28 } },
      { a: { x: 20, y: 104 }, prev: { x: 20, y: 66 } },
    ],
    startDeg: 45,
    endDeg: 90,
  },
  {
    name: 'Back to score',
    pts: [
      { a: { x: 20, y: 104 }, next: { x: 20, y: 66 } },
      { a: { x: 52, y: 30 }, prev: { x: 26, y: 28 } },
    ],
    startDeg: 90,
    endDeg: 45,
  },
  {
    name: 'Park',
    pts: [
      { a: { x: 52, y: 30 }, next: { x: 44, y: 30 } },
      { a: { x: 24, y: 30 }, prev: { x: 32, y: 30 } },
    ],
    startDeg: 45,
    endDeg: 0,
  },
];

function legPath(leg: Leg, project: KProject): KPath {
  const S = project.fieldSizeIn;
  const f = (p: KPoint | undefined): KPoint | null => (p ? fromPedro(project.frame, S, p.x, p.y) : null);
  const base = newPath(leg.name, project);
  const n = leg.pts.length;
  return {
    ...base,
    folder: 'Examples',
    waypoints: leg.pts.map((p, i) => ({
      anchor: f(p.a) as KPoint,
      prevControl: i === 0 ? null : f(p.prev ?? p.a),
      nextControl: i === n - 1 ? null : f(p.next ?? p.a),
    })),
    idealStartingState: { velocityIn: 0, rotationDeg: rotationFromPedro(project.frame, leg.startDeg) },
    goalEndState: { velocityIn: 0, rotationDeg: rotationFromPedro(project.frame, leg.endDeg) },
  };
}

/** Names the examples use (so the caller can check for clashes before adding them). */
export const EXAMPLE_PATH_NAMES = LEGS.map((l) => l.name);
export const EXAMPLE_AUTO_NAMES = ['Two cycle', 'Leave only'];
export const EXAMPLE_COMMANDS: Record<string, { previewSeconds: number; description: string }> = {
  score: { previewSeconds: 0.8, description: 'Score the game pieces the robot holds' },
  intake: { previewSeconds: 0, description: 'Run the intake (runs while the robot drives to the pickup)' },
};

/** The example paths and autos in the project's frame. */
export function examplePathsAndAutos(project: KProject): { paths: KPath[]; autos: KAuto[] } {
  const paths = LEGS.map((l) => legPath(l, project));
  const two: KAuto = {
    ...newAuto('Two cycle'),
    folder: 'Examples',
    command: {
      type: 'sequential',
      children: [
        { type: 'path', path: 'Leave start' },
        { type: 'named', name: 'score' },
        { type: 'deadline', children: [{ type: 'path', path: 'To pickup' }, { type: 'named', name: 'intake' }] },
        { type: 'path', path: 'Back to score' },
        { type: 'named', name: 'score' },
        { type: 'wait', seconds: 0.25 },
        { type: 'path', path: 'Park' },
      ],
    },
  };
  const leave: KAuto = { ...newAuto('Leave only'), folder: 'Examples', command: { type: 'sequential', children: [{ type: 'path', path: 'Leave start' }] } };
  return { paths, autos: [two, leave] };
}
