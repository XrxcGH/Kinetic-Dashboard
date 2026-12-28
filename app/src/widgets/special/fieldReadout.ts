// The words of the live field: the rows under it, its status line, and the canvas's accessible name.
import { frameHeadingToPedro, fromFrame, pedroHeadingToFrame, toFrame } from '../../field/fieldView';
import { estimateErrorShort, estimateErrorText, POSE_KIND_WORD, posePairError } from '../../field/poseStyle';
import { parseRoutePlan, planSummary, progressTopicName } from '../../field/routePlan';
import { deg, fixed, fx, num, numArray, shownDeg } from '../../lib/num';
import { listText } from '../../lib/text';
import { oldSince } from '../../robot/selectors';
import { useRobot } from '../../robot/store';
import { fieldSizeOf, fieldStatusLine, topicFrameOf, type ResolvedFieldConfig } from './fieldConfig';
import type { FrameState } from './fieldFrame';
import { displayFrame, kindLabel, poseErrorShort, poseErrorText, poseLabel, topicGroupOf, type LiveTopics } from './fieldTopics';
import { fusedLabel, fusedMarker, fusedReadoutRow } from './fusedTrace';

export interface FieldReadout {
  /** One row per pose, the pose source, and one per route. */
  rows: string[];
  /** The rows the status line does not say. */
  details: string[];
  /** The main pose, its source, and its error ('' without a pose). */
  status: string;
  /** Everything, with where each route ends: the canvas's accessible name. */
  full: string;
  /** The pose legend while the actual pose and its estimate are both drawn. */
  pair: { measured: string; error: string } | null;
}

export function readField(c: ResolvedFieldConfig, topics: LiveTopics, frame: FrameState): FieldReadout {
  const sourceText = frame.poseSource.text;
  const S = fieldSizeOf(c);
  const st = useRobot.getState();
  // An old pose keeps its place, but not its source or its errors: they would read as true now.
  const old = oldSince(topics.poseTopics) != null;
  const rows: string[] = [];
  const full: string[] = [];
  const disp = displayFrame(c, topics, st);
  // the status line's parts, and the rows it already says (left out of Details)
  const mainName = topics.posePair?.estimate ?? topics.poseTopics[0];
  let mainAt: { x: number; y: number; heading: number } | null = null;
  let error = '';
  const said = new Set<string>();
  for (const name of topics.poseTopics.slice(0, 3)) {
    const p = numArray(st.values[name]);
    if (!p || p.length < 2) continue;
    const tf = topicFrameOf(st.topics[name], c.frame);
    const [x, y] = toFrame(disp, S, ...fromFrame(tf, S, p[0], p[1]));
    const hd = pedroHeadingToFrame(disp, frameHeadingToPedro(tf, p[2] ?? 0));
    const heading = shownDeg(deg(hd));
    const row = `${kindLabel(name, topics, st)}: x ${fx(x)}, y ${fx(y)} in, heading ${fx(heading)}°`;
    rows.push(row);
    if (name === mainName) {
      mainAt = { x, y, heading };
      said.add(row);
    }
  }
  // No pose: the state line under the field says so (and why); the accessible name gets the same words.
  if (!rows.length) full.push(st.status === 'connected' || st.source === 'replay' ? 'No robot pose yet' : 'Waiting for the robot');
  if (sourceText) {
    rows.push(sourceText);
    said.add(sourceText);
  }
  // pose errors (role poseError): how far the robot is from its follower's target, in the topic's units
  for (const name of old ? [] : topics.errorTopics.slice(0, 2)) {
    const e = numArray(st.values[name]);
    if (!e || e.length < 2) continue;
    const t = st.topics[name];
    rows.push(poseErrorText(topicGroupOf(name, t), e, t));
    if (!error) error = poseErrorShort(topicGroupOf(name, t), e, t);
  }
  // The vision ghost, with its age. Once a vision pose has arrived the row stays while the ghost hides (no target, or 1 s
  // old), so the field does not jump by a row each time the camera finds or loses its tags.
  const cmp = topics.compareTopic;
  if (frame.ghostText) rows.push(`${POSE_KIND_WORD.measured}: ${frame.ghostText}`);
  else if (cmp && (numArray(st.values[cmp])?.length ?? 0) >= 2) rows.push(`${POSE_KIND_WORD.measured}: ${poseLabel(cmp)}, hidden (no fresh pose)`);
  // the actual pose and its estimate: the legend under the field while both have a pose, and the error in the accessible
  // name after the rows
  const pair = topics.posePair;
  const err = pair && !old ? posePairError(st.topics, st.values, pair.truth, pair.estimate, S, c.frame === 'auto' ? 'pedro' : c.frame) : null;
  const legend = pair && err ? { measured: frame.ghostShown && cmp ? cmp : '', error: estimateErrorShort(err) } : null;
  let pairError = '';
  if (err) {
    pairError = estimateErrorText(err);
    error = `Error\u00a0${fixed(err.d, 1)}\u00a0in`; // how far the pose is off goes before a follower's error; Details has the heading
  }
  // up to two fused poses, with their distance to the main robot while both are live
  const mp = mainName ? fusedMarker(st.values[mainName], topicFrameOf(st.topics[mainName], c.frame), S) : null;
  const fused = topics.fusedTopics;
  for (const name of fused.slice(0, 2)) {
    const row = fusedReadoutRow(fusedLabel(name, fused.length), fusedMarker(st.values[name], topicFrameOf(st.topics[name], c.frame), S), disp, S, mp && mainName && !old && oldSince([name]) == null ? { label: poseLabel(mainName), pose: mp } : null);
    if (row) rows.push(row);
  }
  full.push(...rows);
  if (pairError) full.push(pairError);
  for (const name of topics.routeTopics.slice(0, 2)) {
    const plan = parseRoutePlan(st.values[name]);
    if (!plan) continue;
    let tail = '';
    const cur = num(st.values[progressTopicName(name)]);
    if (cur != null && cur >= 0) {
      const step = plan.steps.find((x) => x.index === Math.floor(cur));
      if (step) tail += ` Now on step ${step.number}: ${step.text.replace(/[.\s]+$/, '')}.`;
    }
    // the amber "!" on the canvas, in words
    const flagged = plan.steps.filter((x) => x.error).map((x) => x.number);
    if (flagged.length) {
      const list = listText(flagged.map(String));
      tail += ` Flagged by the checker: step${flagged.length === 1 ? '' : 's'} ${list}.`;
    }
    rows.push(planSummary(plan, { end: false }) + tail);
    full.push(planSummary(plan) + tail);
  }
  return {
    rows,
    details: rows.filter((r) => !said.has(r)),
    status: mainAt && mainName ? fieldStatusLine(mainAt, sourceText, poseLabel(mainName), error) : '',
    full: full.join(' · '),
    pair: legend,
  };
}
