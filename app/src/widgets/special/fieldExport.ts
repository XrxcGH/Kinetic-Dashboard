// The PNG export of a field view: what it shows now, as route sheets.
import { useCallback, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { makeRouteSheetAdapter, type RouteSheetSource } from '../../components/export/routeSheetAdapter';
import type { SheetAdapter } from '../../components/export/types';
import type { OverlayDraw, PathDraw } from '../../field/fieldScene';
import type { RouteSheetData, RouteSheetField } from '../../field/fieldSheet';
import type { RouteSheetOptions } from '../../field/fieldSheetLayout';
import { frameHeadingToPedro, fromFrame, type Frame, type Rotation } from '../../field/fieldView';
import { useFieldProject } from '../../field/projectInfo';
import { asFieldFrame, boxCenterAt, fusedDecisionOf, parseRoutePlan, poseSourceOf, progressTopicName } from '../../field/routePlan';
import { leafName } from '../../lib/format';
import { num, numArray } from '../../lib/num';
import { opModeKind } from '../../robot/opMode';
import { useRobot } from '../../robot/store';
import { displayFrameOf, fieldSizeOf, keepOutAlliance, keepOutsFit, overlayTopicShown, robotSizeOf, tilesOf, topicFrameOf, type FieldConfig, type ResolvedFieldConfig } from './fieldConfig';
import { overlayOf, readTags, useFieldTopics, useResolvedFieldConfig, type FieldTopics } from './fieldTopics';

/**
 * What this view shows now, as route sheets: one source per route, each with the view's field, overlays, and paths, the
 * robot's pose and the route progress at click time (drawn only when the export options include them), and the no-go
 * areas as this view draws them (the export's own switch is not read). `empty` is the field without a route.
 */
function viewSheetSources(c: ResolvedFieldConfig, t: FieldTopics): { sources: RouteSheetSource[]; empty: RouteSheetData } {
  const st = useRobot.getState();
  const S = fieldSizeOf(c);
  const frameOfTopic = (name: string): Frame => topicFrameOf(st.topics[name], c.frame);
  const main = t.poseTopics[0];
  const rs = robotSizeOf(c, st, t.poseTopics, t.allRouteTopics);
  const field: RouteSheetField = {
    S,
    tiles: tilesOf(c),
    presetId: c.preset ?? null,
    frame: displayFrameOf(c.frame, main ? st.topics[main] : undefined),
    rot: c.rotation,
    mirror: c.mirror,
    robotW: rs.w,
    robotL: rs.l,
  };
  const overlays: OverlayDraw[] = [];
  for (const name of t.overlayTopics) {
    if (!overlayTopicShown(st.topics[name], c.hiddenOverlays)) continue;
    const ov = overlayOf(st.values[name]);
    if (ov && Array.isArray(ov.ops)) overlays.push({ ops: ov.ops, frame: asFieldFrame(ov.frame) ?? frameOfTopic(name) });
  }
  const paths: PathDraw[] = [];
  t.pathTopics.forEach((name, i) => {
    const pts = numArray(st.values[name]);
    if (pts && pts.length >= 4) paths.push({ pts, frame: frameOfTopic(name), color: st.topics[name]?.meta?.color, index: i });
  });
  let robot: RouteSheetData['robot'] = null;
  const pose = main ? numArray(st.values[main]) : undefined;
  if (main && pose && pose.length >= 2) {
    const frame = frameOfTopic(main);
    const [px, py] = fromFrame(frame, S, pose[0], pose[1]);
    const h = frameHeadingToPedro(frame, pose[2] ?? 0);
    const source = c.poseSource === 'off' ? 'unknown' : poseSourceOf(readTags(st, pose, c.tagsTopic, main), fusedDecisionOf(st, main));
    // the sheet draws a centered box at (x, y): pass the box center, as the live Field does (off-center turning point)
    const [x, y] = boxCenterAt(px, py, h, rs.center);
    robot = { x, y, h, source };
  }
  // the same rule as the scene FieldView draws (keepOuts there)
  const project = useFieldProject.getState().project;
  const keepOuts: RouteSheetData['keepOuts'] =
    c.showKeepOuts && project && keepOutsFit(project, S)
      ? { areas: project.keepOuts, alliance: keepOutAlliance(st, t.allRouteTopics, project), autoNow: opModeKind(st.opModeState, st.opModes) !== 'teleop', byOption: false }
      : null;
  const sources: RouteSheetSource[] = [];
  for (const name of t.routeTopics) {
    const plan = parseRoutePlan(st.values[name]);
    if (!plan) continue;
    const data: RouteSheetData = {
      plan,
      name: leafName(name),
      topic: name,
      color: st.topics[name]?.meta?.color,
      field,
      overlays,
      paths,
      progress: num(st.values[progressTopicName(name)]) ?? undefined,
      robot,
      keepOuts,
    };
    sources.push({ key: `live:${name}`, name: plan.name ?? plan.id ?? leafName(name), kind: 'live', perAlliance: false, ownAlliance: plan.alliance ?? null, sheet: () => data });
  }
  return { sources, empty: { plan: null, name: 'Field', topic: '', field, overlays, paths, robot, keepOuts } };
}

/**
 * The PNG export of a field view (the Field widget's "Export PNG" tool and the Autos & Field header button): the sheet
 * adapter for this view's routes, and for the "All routes…" dialog the live sources, the alliance to start on, and the
 * view's rotation and mirror ("As on screen"). Takes the view's stored config, as FieldView does.
 */
export function useFieldSheetExport(raw: FieldConfig): {
  adapter: SheetAdapter<RouteSheetOptions>;
  sources(): RouteSheetSource[];
  alliance(): 'red' | 'blue';
  view(): { rot: Rotation; mirror: boolean };
} {
  const config = useResolvedFieldConfig(raw);
  const topics = useFieldTopics(config);
  const ref = useRef({ config, topics });
  ref.current = { config, topics };
  const get = useCallback(() => viewSheetSources(ref.current.config, ref.current.topics), []);
  // The route picker's choices: the shown routes by name (the first is the default, value ''). They follow the route
  // topics' values, so a route that arrives after the view opened is listed. They are compared by their text, so the
  // adapter (and the dialog's preview) stays put otherwise.
  const routeValues = useRobot(useShallow((st) => topics.routeTopics.map((n) => st.values[n])));
  const choices = topics.routeTopics
    .map((n, i) => ({ n, plan: parseRoutePlan(routeValues[i]) }))
    .filter((x) => x.plan)
    .map((x, i) => ({ value: i === 0 ? '' : `live:${x.n}`, label: x.plan?.name ?? x.plan?.id ?? leafName(x.n) }));
  const choicesKey = JSON.stringify(choices);
  const adapter = useMemo(
    () => makeRouteSheetAdapter({ title: 'Export field PNG', sources: () => get().sources, empty: () => get().empty, routeChoices: JSON.parse(choicesKey), live: true }),
    [choicesKey, get],
  );
  const sources = useCallback(() => get().sources, [get]);
  const alliance = useCallback(() => keepOutAlliance(useRobot.getState(), ref.current.topics.allRouteTopics, { defaultAlliance: 'red' }), []);
  const view = useCallback(() => ({ rot: ref.current.config.rotation, mirror: ref.current.config.mirror }), []);
  return { adapter, sources, alliance, view };
}
