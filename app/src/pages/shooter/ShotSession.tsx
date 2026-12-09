// Shot session panel: record shots with the live range and speed, write the taped distance and the result for each,
// keep the list for the day, and export it as Markdown or CSV.
//
// Shot record fields (PRACTICE-MATCH-SPEC §4.10, item 7b plan S9): the result is a word from the season pack's
// vocabulary (with no pack, the generic score, high, low, and miss, which older stored shots use); each shot keeps the
// robot pose and frame (the Field widget's main pose topic), the battery volts (role batteryVolts), the robot outline
// and alliance used for the launch-area check, `legal`, and, while a practice match runs, the match link (`matchId`,
// `matchS`, `period`). The status column says "Scored", "Scored but penalized" (with the rule and foul), or the
// result's own word. With the opt-in switch, a rise of the robot's launch count adds a pending row for the user to
// rate (never auto-filled). Recording a shot writes a `shot` mark into a running recording. Storage stays
// `kinetic.shotSession`; older stored shots load unchanged.
//
// Every part works without a season pack, a pose, a battery topic, or a launch count: those columns then stay empty.
// The pure helpers below are exported for app/tests/practice/shotSession.test.mjs.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveRoleTopic, type TopicInfo } from '@shared/protocol';
import { resultsFor, type AllianceId, type ResultVocab, type SeasonPack } from '@shared/season';
import { useRobot, onRobotMessage } from '../../robot/store';
import { getSeries } from '../../robot/history';
import { addMark } from '../../robot/recorder';
import { rankPoseTopics } from '../../robot/poseRank';
import { notify } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { fileStamp, saveTextFile } from '../../lib/files';
import { sortRows, useShotTable, type ShotTableConfig } from '../../tuning/shotTable';
import { computeStepStats } from '../../tuning/stepResponse';
import { NumberInput } from '../../components/pickers';
import { Switch } from '../../components/Switch';
import { fx } from '../../lib/num';
import { plural } from '../../lib/text';
import { usePersistentState } from '../../lib/storage';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { requestFieldProject, useFieldProject } from '../../field/projectInfo';
import { asFieldFrame, type FieldFrame } from '../../field/routePlan';
import { publishedRobotSize, topicFrameOf } from '../../widgets/special/fieldConfig';
import { resultAchievement, robotForLegality, shotLegality, shotStatus, type LegalityInput, type LegalityRobot, type ShotLegality, type ShotStatus } from '../../practice/legality';
import { makeRates, rateText, resolveResult } from '../../practice/shotStats';
import { diffRobotCounts, discoverRobotCounts, newRobotCountState, resetRobotCounts, type RobotCountTopic } from '../../practice/robotEvents';
import { Empty, Icon } from '../../components/panelKit';
import '../../components/panelKit.css';

/** A result word id from the active vocabulary (the pack's, else the generic one); '' = no result chosen yet. */
export type ShotResult = string;

/** The running practice match at the moment of a shot. */
export interface ShotMatch {
  matchId: string;
  /** Match time (s from the start of AUTO). */
  matchS: number;
  /** Period id of the season timing ("auto", "transition", "teleop"). */
  period: string;
}

export interface SessionShot {
  id: number;
  time: number; // Date.now()
  /** The robot's range (in) when recorded; null for a launch row taken while the robot sent no range. */
  rangeIn: number | null;
  /** The target speed (ticks/s) when recorded; null as for rangeIn. */
  targetTps: number | null;
  actualTps?: number;
  dipPct?: number;
  tapedIn: number | null;
  result: ShotResult;
  note: string;
  /** [x, y, headingDeg] in `frame`, from the main pose topic when the shot was recorded. */
  pose?: [number, number, number] | null;
  frame?: FieldFrame;
  poseTopic?: string;
  batteryV?: number | null;
  /** The robot outline used for the launch-area check (from the robot code, the project, or the app settings). */
  robot?: LegalityRobot | null;
  alliance?: AllianceId | null;
  /** true, false, or null ("no launch-area rule", no pose, or no result yet); set when the result is chosen. */
  legal?: boolean | null;
  matchId?: string;
  matchS?: number;
  period?: string;
  /** A launch the robot reported, waiting for the user to choose a result. */
  pending?: boolean;
  /** "+1 <achievement>" was applied on the scorer for this shot. */
  credited?: boolean;
}

/** The link to a running practice match (the Practice page's clock), passed in by the page that shows the session. */
export interface ShotMatchLink {
  /** The match running now, or null. */
  current(): ShotMatch | null;
  /** A shot of the running match was recorded or its result changed (for the match events and the practice record). */
  onShot?(shot: SessionShot): void;
  /** "+1 <achievement>" on the scorer. */
  addAchievement?(achievementId: string, shot: SessionShot): void;
}

/** The localStorage key of the session (unchanged since before season packs). */
export const SHOT_SESSION_KEY = 'kinetic.shotSession';
const AUTO_ROWS_KEY = 'kinetic.shotSession.autoRows';
/** A single launch count jump never adds more rows than this. */
export const MAX_ROWS_PER_LAUNCH = 6;

// ------------------------------------------------------------------------------------------------ pure helpers

const finiteOr = (v: unknown, fallback: number | null): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const optFinite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function normalizeRobot(v: unknown): LegalityRobot | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const w = optFinite(r.widthIn);
  const l = optFinite(r.lengthIn);
  if (!(w && w > 0 && l && l > 0)) return null;
  const out: LegalityRobot = { widthIn: w, lengthIn: l };
  const b = optFinite(r.bumperIn);
  if (b !== undefined && b >= 0) out.bumperIn = b;
  const t = r.trackingOffset as Record<string, unknown> | undefined;
  const tx = optFinite(t?.xIn);
  const ty = optFinite(t?.yIn);
  if (tx !== undefined && ty !== undefined) out.trackingOffset = { xIn: tx, yIn: ty };
  return out;
}

/**
 * One stored shot as a SessionShot, or null when it is not a shot at all. Shots stored before season packs (no pose,
 * volts, legality, or match fields) load as they are: their result ids are the generic words.
 */
export function normalizeShot(raw: unknown, index = 0): SessionShot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const time = finiteOr(r.time, null) ?? finiteOr(r.id, null);
  if (time === null) return null;
  const shot: SessionShot = {
    id: finiteOr(r.id, null) ?? time + index,
    time,
    rangeIn: finiteOr(r.rangeIn, null),
    targetTps: finiteOr(r.targetTps, null),
    tapedIn: finiteOr(r.tapedIn, null),
    result: typeof r.result === 'string' ? r.result : '',
    note: typeof r.note === 'string' ? r.note : '',
  };
  const actual = optFinite(r.actualTps);
  if (actual !== undefined) shot.actualTps = actual;
  const dip = optFinite(r.dipPct);
  if (dip !== undefined) shot.dipPct = dip;
  if (Array.isArray(r.pose) && r.pose.length >= 3 && r.pose.slice(0, 3).every((v) => typeof v === 'number' && Number.isFinite(v))) {
    shot.pose = [r.pose[0], r.pose[1], r.pose[2]] as [number, number, number];
  }
  const frame = asFieldFrame(r.frame);
  if (frame) shot.frame = frame;
  if (typeof r.poseTopic === 'string' && r.poseTopic) shot.poseTopic = r.poseTopic;
  const volts = optFinite(r.batteryV);
  if (volts !== undefined) shot.batteryV = volts;
  const robot = normalizeRobot(r.robot);
  if (robot) shot.robot = robot;
  if (r.alliance === 'red' || r.alliance === 'blue') shot.alliance = r.alliance;
  if (typeof r.legal === 'boolean') shot.legal = r.legal;
  else if (r.legal === null) shot.legal = null;
  if (typeof r.matchId === 'string' && r.matchId) {
    shot.matchId = r.matchId;
    const s = optFinite(r.matchS);
    if (s !== undefined) shot.matchS = s;
    if (typeof r.period === 'string' && r.period) shot.period = r.period;
  }
  if (r.pending === true) shot.pending = true;
  if (r.credited === true) shot.credited = true;
  return shot;
}

/** The stored session as shots: anything that is not a shot is dropped, and ids are kept unique. */
export function normalizeShots(raw: unknown): SessionShot[] {
  if (!Array.isArray(raw)) return [];
  const out: SessionShot[] = [];
  const ids = new Set<number>();
  raw.forEach((item, i) => {
    const s = normalizeShot(item, i);
    if (!s) return;
    while (ids.has(s.id)) s.id += 1;
    ids.add(s.id);
    out.push(s);
  });
  return out;
}

export interface ShotEvaluation {
  /** The result word (the pack's, else the generic one for an older shot), or null with no result or an unknown id. */
  vocab: ResultVocab | null;
  /** The word came from the generic vocabulary while a pack is active (an older shot). */
  generic: boolean;
  legality: ShotLegality | null;
  status: ShotStatus;
  /** "Launch detected at 1:12, choose a result" for a pending launch row; else ''. */
  pendingText: string;
}

/** Test hook: zone lookup and field preset for the launch-area check (the app uses the pack's preset and zones). */
export type ShotZoneOptions = Pick<LegalityInput, 'resolve' | 'presetId'>;

/** "1:12" (match time). */
export function clockText(s: number): string {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** "Launch detected at 1:12, choose a result": match time during a match, else the time of day. */
export function pendingLaunchText(shot: Pick<SessionShot, 'time' | 'matchS' | 'matchId'>): string {
  const when = shot.matchId && shot.matchS !== undefined ? clockText(shot.matchS) : new Date(shot.time).toLocaleTimeString();
  return `Launch detected at ${when}, choose a result`;
}

/** Result word, legality, and status column of a shot with the active pack (null = the generic vocabulary). */
export function evaluateShot(shot: SessionShot, pack: SeasonPack | null, zones?: ShotZoneOptions): ShotEvaluation {
  const res = resolveResult(shot.result, resultsFor(pack));
  const legality = res
    ? shotLegality({
        pack,
        achievement: resultAchievement(res.vocab),
        pose: shot.pose ?? null,
        frame: shot.frame,
        robot: shot.robot ?? null,
        alliance: shot.alliance ?? null,
        ...zones,
      })
    : null;
  return {
    vocab: res?.vocab ?? null,
    generic: res?.generic ?? false,
    legality,
    status: shotStatus(res?.vocab ?? null, legality, pack),
    pendingText: shot.pending && !res ? pendingLaunchText(shot) : '',
  };
}

/** The shot with a new result ('' clears it): `legal` follows, and a pending launch row counts as rated. */
export function applyResult(shot: SessionShot, result: ShotResult, pack: SeasonPack | null, zones?: ShotZoneOptions): SessionShot {
  const next: SessionShot = { ...shot, result };
  if (result) delete next.pending;
  const ev = evaluateShot(next, pack, zones);
  next.legal = ev.legality ? ev.legality.legal : null;
  return next;
}

/** The status column text with its detail: "Scored but penalized (GS12, MAJOR 30)". */
export function statusText(ev: ShotEvaluation): string {
  if (ev.pendingText) return ev.pendingText;
  return ev.status.detail ? `${ev.status.text} (${ev.status.detail})` : ev.status.text;
}

/** The period's label from the pack ("AUTO"), else the id in capitals. */
export function periodLabel(pack: SeasonPack | null, period: string | undefined): string {
  if (!period) return '';
  return pack?.periods?.find((p) => p.id === period)?.label ?? period.toUpperCase();
}

/** "AUTO 0:12" for a shot of a practice match, else ''. */
export function matchText(shot: SessionShot, pack: SeasonPack | null): string {
  if (!shot.matchId) return '';
  const p = periodLabel(pack, shot.period);
  const t = shot.matchS !== undefined ? clockText(shot.matchS) : '';
  return [p, t].filter(Boolean).join(' ');
}

/** "36.0, 72.0 · 90°" (frame inches and degrees), or '' without a pose. */
export function poseText(shot: Pick<SessionShot, 'pose'>): string {
  if (!shot.pose) return '';
  const [x, y, h] = shot.pose;
  return `${x.toFixed(1)}, ${y.toFixed(1)} · ${Math.round(h)}°`;
}

/**
 * The achievement a "+1 <achievement>" button offers for a shot, or null: only for a shot of a practice match that
 * scored (penalized included, never one that did not count), was not credited yet, and whose word is the pack's own and
 * names an `achievement` (a word that only `feeds` one, such as BIOBUZZ Into CELL, gets no button).
 */
export function achievementOffer(shot: Pick<SessionShot, 'matchId' | 'credited'>, ev: ShotEvaluation): string | null {
  if (!shot.matchId || shot.credited || ev.generic) return null;
  if (ev.status.kind !== 'scored' && ev.status.kind !== 'penalized') return null;
  return ev.vocab?.achievement ?? null;
}

/** The overall make rate of the session (the shot log shows only this; the analytics view is PRACTICE T25). */
export function sessionRate(shots: readonly SessionShot[], pack: SeasonPack | null, zones?: ShotZoneOptions) {
  const stat = shots.map((s) => ({ result: s.result, tapedIn: s.tapedIn, rangeIn: s.rangeIn, batteryV: s.batteryV ?? null, legal: evaluateShot(s, pack, zones).legality?.legal ?? null }));
  return makeRates(stat, { pack }).overall;
}

const legalWord = (v: boolean | null | undefined, yes: string, no: string) => (v === true ? yes : v === false ? no : '');
const mdCell = (s: string) => s.replace(/\|/g, '/').replace(/\r?\n/g, ' ');

export function toMarkdown(shots: readonly SessionShot[], tableId: string, pack: SeasonPack | null = null, zones?: ShotZoneOptions): string {
  const lines = [
    `# Shot session ${new Date().toLocaleString()}`,
    '',
    '| # | Time | Robot range (in) | Taped (in) | Diff (in) | Target (ticks/s) | Actual | Dip | Result | Note | X (in) | Y (in) | Heading (°) | Frame | Battery (V) | Legal | Status | Match | Match time | Period |',
    '|---|------|------------------|------------|-----------|------------------|--------|-----|--------|------|--------|--------|-------------|-------|-------------|-------|--------|-------|------------|--------|',
    ...shots.map((s, i) => {
      const ev = evaluateShot(s, pack, zones);
      const diff = s.tapedIn != null && s.rangeIn != null ? (s.tapedIn - s.rangeIn).toFixed(1) : '';
      const p = s.pose;
      const cells = [
        i + 1,
        new Date(s.time).toLocaleTimeString(),
        s.rangeIn != null ? s.rangeIn.toFixed(1) : '',
        s.tapedIn ?? '',
        diff,
        s.targetTps != null ? s.targetTps.toFixed(0) : '',
        s.actualTps != null ? fx(s.actualTps, 0) : '',
        s.dipPct != null ? s.dipPct.toFixed(1) + '%' : '',
        mdCell(ev.vocab ? ev.vocab.label : s.result),
        mdCell(s.note),
        p ? p[0].toFixed(1) : '',
        p ? p[1].toFixed(1) : '',
        p ? p[2].toFixed(1) : '',
        p ? (s.frame ?? 'pedro') : '',
        s.batteryV != null ? s.batteryV.toFixed(2) : '',
        legalWord(ev.legality?.legal, 'Yes', 'No'),
        mdCell(statusText(ev)),
        s.matchId ? mdCell(s.matchId) : '',
        s.matchId && s.matchS != null ? clockText(s.matchS) : '',
        s.matchId ? periodLabel(pack, s.period) : '',
      ];
      return `| ${cells.join(' | ')} |`;
    }),
    '',
  ];
  const overall = sessionRate(shots, pack, zones);
  if (overall.n) lines.push(`Make rate: ${rateText(overall)}.`, '');
  const scoring = shots.filter((s) => evaluateShot(s, pack, zones).vocab?.hit && s.targetTps != null && (s.tapedIn ?? s.rangeIn) != null);
  if (scoring.length) {
    const rows = sortRows(scoring.map((s) => ({ d: (s.tapedIn ?? s.rangeIn) as number, v: s.targetTps as number })));
    lines.push(`Scoring rows for ${tableId || 'the shot table'} (taped distance when written down):`, '', '```java');
    for (const r of rows) lines.push(`{${r.d.toFixed(1)}, ${r.v.toFixed(1)}},`);
    lines.push('```', '');
  }
  return lines.join('\n');
}

/** CSV columns: the original ones in their original order, then the PRACTICE-MATCH-SPEC §4.10 ones. */
export const CSV_HEADER = 'n,time,robot_range_in,taped_in,target_tps,actual_tps,dip_pct,result,note,x,y,heading,frame,battery_v,legal,status,match_id,match_s,period';

export function toCsv(shots: readonly SessionShot[], pack: SeasonPack | null = null, zones?: ShotZoneOptions): string {
  const esc = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [
    CSV_HEADER,
    ...shots.map((s, i) => {
      const ev = evaluateShot(s, pack, zones);
      const p = s.pose;
      return [
        i + 1,
        new Date(s.time).toISOString(),
        s.rangeIn?.toFixed(2) ?? '',
        s.tapedIn ?? '',
        s.targetTps?.toFixed(0) ?? '',
        s.actualTps?.toFixed(0) ?? '',
        s.dipPct?.toFixed(1) ?? '',
        esc(s.result),
        esc(s.note),
        p ? p[0].toFixed(2) : '',
        p ? p[1].toFixed(2) : '',
        p ? p[2].toFixed(1) : '',
        p ? (s.frame ?? 'pedro') : '',
        s.batteryV?.toFixed(2) ?? '',
        legalWord(ev.legality?.legal, 'true', 'false'),
        esc(statusText(ev)),
        esc(s.matchId ?? ''),
        s.matchId && s.matchS != null ? s.matchS.toFixed(1) : '',
        s.matchId ? esc(s.period ?? '') : '',
      ].join(',');
    }),
  ].join('\n');
}

/** What the robot reports at one moment, for a shot record. */
export interface ShotContext {
  pose: [number, number, number] | null;
  frame?: FieldFrame;
  poseTopic?: string;
  batteryV: number | null;
  robot: LegalityRobot | null;
  alliance: AllianceId | null;
}

/**
 * The pose (the Field widget's main pose topic, its heading in degrees), its frame (meta.frame, else the app's Field
 * frame setting), the battery volts (role batteryVolts, else Robot/Battery), and the robot outline (the robot code's
 * size, else the Auto Builder project's, else the app settings').
 */
export function shotContext(
  topics: Readonly<Record<string, TopicInfo>>,
  values: Readonly<Record<string, unknown>>,
  opts: {
    frameSetting?: 'auto' | 'pedro' | 'ftc';
    project?: { w: number; l: number } | null;
    app?: { w?: number; l?: number } | null;
    alliance?: AllianceId | null;
  } = {},
): ShotContext {
  const map = topics as Record<string, TopicInfo>;
  const poseTopic = rankPoseTopics(map)[0];
  const v = poseTopic ? values[poseTopic] : undefined;
  let pose: [number, number, number] | null = null;
  let frame: FieldFrame | undefined;
  if (poseTopic && Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))) {
    const [x, y, h] = v as number[];
    const deg = ((h * 180) / Math.PI) % 360;
    pose = [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(deg * 10) / 10];
    frame = topicFrameOf(map[poseTopic], opts.frameSetting ?? 'auto');
  }
  const bt = resolveRoleTopic(map, 'batteryVolts');
  const bv = bt ? values[bt] : undefined;
  const batteryV = typeof bv === 'number' && Number.isFinite(bv) && bv > 0 ? Math.round(bv * 100) / 100 : null;
  // The project's robot size already includes its bumpers.
  const project = opts.project && opts.project.w > 0 && opts.project.l > 0 ? { widthIn: opts.project.w, lengthIn: opts.project.l, bumperIn: 0, trackingOffset: { xIn: 0, yIn: 0 } } : null;
  const app = opts.app?.w && opts.app?.l ? { widthIn: opts.app.w, lengthIn: opts.app.l } : null;
  const robot = robotForLegality(poseTopic ? map[poseTopic]?.meta : null, project, app, publishedRobotSize({ topics: map, values }));
  return { pose, ...(pose && frame ? { frame, poseTopic } : {}), batteryV, robot, alliance: opts.alliance ?? null };
}

/** The shot fields a context and a running match give. */
export function contextFields(ctx: ShotContext, match: ShotMatch | null): Partial<SessionShot> {
  const out: Partial<SessionShot> = { pose: ctx.pose, batteryV: ctx.batteryV, robot: ctx.robot, alliance: ctx.alliance };
  if (ctx.frame) out.frame = ctx.frame;
  if (ctx.poseTopic) out.poseTopic = ctx.poseTopic;
  if (match && match.matchId) {
    out.matchId = match.matchId;
    if (Number.isFinite(match.matchS)) out.matchS = Math.round(match.matchS * 10) / 10;
    if (match.period) out.period = match.period;
  }
  return out;
}

/** The `shot` mark of a recorded shot or launch row (PRACTICE-MATCH-SPEC §4.9). `n` is its row number. */
export function shotMark(shot: SessionShot, n: number): { kind: 'shot'; label: string; data: Record<string, unknown> } {
  const label = shot.pending ? `Launch ${n} detected` : `Shot ${n}${shot.rangeIn != null ? `: ${shot.rangeIn.toFixed(1)} in` : ''}`;
  const data: Record<string, unknown> = { id: shot.id };
  for (const k of ['rangeIn', 'targetTps', 'pose', 'frame', 'batteryV', 'matchId', 'matchS', 'period'] as const) {
    const v = shot[k];
    if (v !== undefined && v !== null) data[k] = v;
  }
  return { kind: 'shot', label, data };
}

/** The pending rows for a launch count rise of `delta` (one per launch, at most MAX_ROWS_PER_LAUNCH). */
export function launchRows(delta: number, base: Omit<SessionShot, 'id' | 'pending'>, firstId: number): SessionShot[] {
  const n = Math.max(0, Math.min(MAX_ROWS_PER_LAUNCH, Math.floor(delta)));
  return Array.from({ length: n }, (_, i) => ({ ...base, id: firstId + i, pending: true }));
}

/** Last "dip on feed" (% of target) after the flywheel reached speed, from the recent history. */
/** The at-speed band the dip is measured against: a fraction of the target, with a floor in the speed's units. */
export type DipBand = { frac: number; floor: number };

function recentDip(targetTopic: string, actualTopic: string, band: DipBand): number | undefined {
  const a = getSeries(actualTopic);
  if (!a || !a.t.length) return undefined;
  const s = computeStepStats(getSeries(targetTopic), a, { bandFrac: band.frac, bandFloor: band.floor, minStep: 50, lookbackS: 60, now: a.t[a.t.length - 1] });
  return s.dipPct ?? undefined;
}

// ------------------------------------------------------------------------------------------------ the panel

/** The launch count topic names now (role launchCount, else the older Shooter/Shots), joined; '' when none. */
function useLaunchTopicNames(): string {
  // Only when the topic list changes, not on every values batch.
  const topics = useRobot((s) => s.topics);
  return useMemo(
    () =>
      discoverRobotCounts(topics)
        .counts.filter((c) => c.kind === 'launch')
        .map((c) => c.name)
        .join(', '),
    [topics],
  );
}

export function ShotSession({
  tableConfig,
  dipBand,
  pack = null,
  alliance,
  match,
}: {
  tableConfig: ShotTableConfig;
  /** The Flywheel tuner's at-speed band, so the recorded dip uses the band the team set there. */
  dipBand: DipBand;
  /** The active season pack (its result words and launch rules); null = the generic words and no launch-area rule. */
  pack?: SeasonPack | null;
  /** The team's alliance for `own` and `opponent` launch areas; default: the Auto Builder project's alliance. */
  alliance?: AllianceId | null;
  /** The running practice match, when the page has one. */
  match?: ShotMatchLink | null;
}) {
  const table = useShotTable(tableConfig);
  const [stored, setStored] = usePersistentState<unknown>(SHOT_SESSION_KEY, []);
  const shots = useMemo(() => normalizeShots(stored), [stored]);
  const setShots = useCallback((fn: (list: SessionShot[]) => SessionShot[]) => setStored((prev: unknown) => fn(normalizeShots(prev))), [setStored]);
  const [showGuide, setShowGuide] = usePersistentState<boolean>('kinetic.shotSession.guide', true);
  const [autoRows, setAutoRows] = usePersistentState<boolean>(AUTO_ROWS_KEY, false);
  const [lastId, setLastId] = useState(-1);
  const connected = useRobot((s) => s.status === 'connected');
  const [appDefaults] = useFieldAppDefaults();
  const fieldProject = useFieldProject((s) => s.project);
  const launchTopics = useLaunchTopicNames();
  const results = resultsFor(pack);

  useEffect(() => {
    requestFieldProject(); // the robot size and alliance of the Auto Builder project, when there is one
  }, []);

  // The latest props and settings for the robot message listener (attached once per switch change).
  const live = useRef({ appDefaults, fieldProject, alliance, match, config: table.config, count: shots.length });
  live.current = { appDefaults, fieldProject, alliance, match, config: table.config, count: shots.length };

  const context = useCallback((): ShotContext => {
    const { appDefaults: app, fieldProject: fp, alliance: a } = live.current;
    const st = useRobot.getState();
    return shotContext(st.topics, st.values, {
      frameSetting: app.frame,
      project: fp?.robot ?? null,
      app: { w: app.robotW, l: app.robotL },
      alliance: a ?? fp?.defaultAlliance ?? null,
    });
  }, []);

  const update = (id: number, patch: Partial<SessionShot>) => setShots((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  function record() {
    const r = table.record();
    if (!r) return;
    const m = match?.current() ?? null;
    const shot: SessionShot = {
      id: Date.now(),
      time: Date.now(),
      rangeIn: r.d,
      targetTps: r.v,
      actualTps: r.actual,
      dipPct: recentDip(table.config.targetTopic, table.config.actualTopic, dipBand),
      tapedIn: null,
      result: '',
      note: '',
      ...contextFields(context(), m),
    };
    setShots((list) => [...list, shot]);
    setLastId(shot.id);
    addMark(shotMark(shot, shots.length + 1));
    if (shot.matchId) match?.onShot?.(shot);
    notify(`Shot recorded: ${r.d.toFixed(1)} in at ${r.v.toFixed(0)} ticks/s. ${r.replaced ? 'Replaced the nearest table row.' : 'Added a table row.'} Send live when ready.`, 'ok');
  }

  // Opt-in launch rows: a rise of the robot's launch count adds one pending row per launch (never a result).
  useEffect(() => {
    if (!autoRows) return;
    let state = newRobotCountState();
    let topicsSeen: Record<string, TopicInfo> | null = null;
    let launch: RobotCountTopic[] = [];
    const activeName = (m: { name: string | null; state: string } | null) => (!m || m.state === 'STOPPED' || !m.name || m.name === '$Stop$Robot$' ? null : m.name);
    // The OpMode already running when the switch is turned on keeps its count as the baseline (no old launches as new).
    let lastRun = activeName(useRobot.getState().opModeState);
    let joined = false;
    return onRobotMessage((msg) => {
      if (msg.t === 'hello') {
        // A new connection: the robot may have restarted meanwhile, so its counts are a new baseline (not launches).
        // The first OpMode state after it is the one already running, which keeps its count as the baseline too.
        state = newRobotCountState();
        joined = true;
        return;
      }
      if (msg.t === 'opmodeState') {
        const running = activeName(msg);
        if (running && running !== lastRun && !joined) state = resetRobotCounts(state); // an OpMode started: counts from 0
        lastRun = running;
        joined = false;
        return;
      }
      if (msg.t !== 'values') return;
      const topics = useRobot.getState().topics;
      if (topics !== topicsSeen) {
        topicsSeen = topics;
        launch = discoverRobotCounts(topics).counts.filter((c) => c.kind === 'launch');
      }
      if (!launch.length) return;
      const d = diffRobotCounts(state, launch, msg.v, msg.ts);
      state = d.state;
      for (const line of d.logs) console.info(`[Kinetic] ${line}`);
      const delta = d.events.reduce((n, e) => n + e.delta, 0);
      if (!delta) return;
      const { config, match: link, count } = live.current;
      const values = useRobot.getState().values;
      const m = link?.current() ?? null;
      const now = Date.now();
      const actual = optFinite(values[config.actualTopic]);
      const range = finiteOr(values[config.rangeTopic], null);
      const target = finiteOr(values[config.targetTopic], null);
      const rows = launchRows(
        delta,
        {
          time: now,
          rangeIn: range === null ? null : Math.round(range * 10) / 10,
          targetTps: target === null ? null : Math.round(target),
          ...(actual !== undefined ? { actualTps: actual } : {}),
          tapedIn: null,
          result: '',
          note: '',
          ...contextFields(context(), m),
        },
        now,
      );
      if (!rows.length) return;
      setShots((list) => [...list, ...rows]);
      setLastId(rows[rows.length - 1].id);
      rows.forEach((row, i) => {
        addMark(shotMark(row, count + i + 1));
        if (row.matchId) link?.onShot?.(row);
      });
    });
  }, [autoRows, context, setShots]);

  function chooseResult(s: SessionShot, id: ShotResult) {
    const next = applyResult(s, s.result === id ? '' : id, pack);
    update(s.id, { result: next.result, legal: next.legal, pending: next.pending });
    if (next.matchId) match?.onShot?.(next);
  }

  function credit(s: SessionShot, achievement: string) {
    match?.addAchievement?.(achievement, s);
    update(s.id, { credited: true });
  }

  function applyTape(s: SessionShot) {
    const { tapedIn, rangeIn, targetTps } = s;
    if (tapedIn == null || rangeIn == null || targetTps == null) return;
    const rows = table.rows;
    let idx = rows.findIndex((r) => Math.abs(r.d - rangeIn) < 0.06 && Math.abs(r.v - targetTps) < 0.6);
    if (idx < 0) idx = rows.findIndex((r) => Math.abs(r.d - rangeIn) < 0.06);
    const next = idx >= 0 ? rows.map((r, i) => (i === idx ? { d: tapedIn, v: r.v } : r)) : [...rows, { d: tapedIn, v: targetTps }];
    const sorted = sortRows(next);
    table.setRows(sorted, sorted.findIndex((r) => r.d === tapedIn));
    notify(`Table row now uses the taped ${tapedIn} in (speed kept). Send live when ready.`, 'ok');
  }

  async function exportAs(kind: 'md' | 'csv') {
    if (!shots.length) return;
    const text = kind === 'md' ? toMarkdown(shots, table.field?.id ?? '', pack) : toCsv(shots, pack);
    const name = `shot-session_${fileStamp()}.${kind}`;
    const path = await saveTextFile(name, text, [{ name: kind === 'md' ? 'Markdown' : 'CSV', extensions: [kind] }], kind === 'md' ? 'text/markdown' : 'text/csv');
    if (path) notify(path === 'download' ? `Saved ${name} to Downloads.` : `Saved ${path}`, 'ok');
  }

  const evals = useMemo(() => new Map(shots.map((s) => [s.id, evaluateShot(s, pack)])), [shots, pack]);
  const overall = useMemo(() => sessionRate(shots, pack), [shots, pack]);
  const anyMatch = shots.some((s) => s.matchId);
  const achievementLabel = (id: string) => pack?.achievements?.find((a) => a.id === id)?.label ?? id;

  return (
    <div className="col" style={{ gap: 14, minHeight: 0, minWidth: 0 }}>
      <div className="sp-toolbar">
        <button className="btn primary" onClick={record} disabled={!connected} title="Take the live range and target speed: adds a session shot and a shot table row">
          <Icon name="record" size={14} /> Record shot
        </button>
        <span className="badge off" aria-live="polite">
          {plural(shots.length, 'shot')} this session
        </span>
        <span className="badge off" title="Shots that hit, out of the shots with a result">
          Make rate: {overall.n ? rateText(overall) : 'no results yet'}
        </span>
        {(autoRows || launchTopics !== '') && (
          <Switch
            checked={autoRows}
            onChange={setAutoRows}
            label="Add a row per launch"
            title={
              launchTopics
                ? `When ${launchTopics} counts up, add a row to rate. The result is never filled in for you.`
                : 'The robot publishes no launch count now.'
            }
          />
        )}
        <span className="spacer" />
        <button className="btn small" disabled={!shots.length} onClick={() => exportAs('md')}>
          <Icon name="download" size={14} /> Markdown
        </button>
        <button className="btn small" disabled={!shots.length} onClick={() => exportAs('csv')}>
          <Icon name="download" size={14} /> CSV
        </button>
        <button
          className="btn small ghost"
          disabled={!shots.length}
          onClick={() =>
            navigator.clipboard?.writeText(toMarkdown(shots, table.field?.id ?? '', pack)).then(
              () => notify('Session copied as Markdown.', 'ok'),
              () => notify('Could not copy.', 'err'),
            )
          }
          title="Copy the session as Markdown"
        >
          <Icon name="copy" size={14} /> Copy
        </button>
        <button
          className="btn small ghost"
          disabled={!shots.length}
          onClick={async () => {
            if (await askConfirm({ title: 'Start a new session?', message: `This clears the ${shots.length} recorded shots here (the shot table is not changed). Export first if you need them.`, okLabel: 'Clear shots', danger: true }))
              setShots(() => []);
          }}
        >
          New session
        </button>
      </div>
      <details className="sp-details" open={showGuide} onToggle={(e) => setShowGuide((e.target as HTMLDetailsElement).open)}>
        <summary>How to run a shot session</summary>
        <ol className="hint sp-details-body" style={{ margin: 0, paddingLeft: 30, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
          <li>Robot on the start place, 1 ball loaded, nobody behind the robot.</li>
          <li>Run the shooter tuner OpMode (INIT, START), spin up, wait for At speed, and feed one ball.</li>
          <li>Find the lowest speed that scores, then press Record shot.</li>
          <li>Tape the distance from the ball exit to the middle of the opening; type it in Taped and mark the result.</li>
          <li>Repeat at 2 or 3 other distances, then Send live, Save on robot, and Write to code.</li>
        </ol>
      </details>
      {shots.length === 0 ? (
        <Empty icon="🎯" title="No shots recorded yet" page>
          {connected ? 'Spin up, find the speed that scores, and press Record shot.' : 'Connect to the robot, then press Record shot after a scoring shot.'}
        </Empty>
      ) : (
        <div className="table-box" style={{ maxHeight: 380 }}>
          <table className="table" aria-label="Shots recorded this session">
            <thead>
              <tr>
                <th>#</th>
                <th>Range</th>
                <th title="Distance measured with the tape (in)">Taped</th>
                <th title="Taped minus robot range">Diff</th>
                <th>Speed</th>
                <th title="Last speed dip while feeding, after the flywheel reached speed">Dip</th>
                <th title="Battery volts when the shot was recorded">Battery</th>
                <th title="Robot position (in) and heading when the shot was recorded">Pose</th>
                {anyMatch && <th title="Practice match period and match time">Match</th>}
                <th>Result</th>
                <th title="Scored, scored but penalized (launched from outside the launch area), or the result">Status</th>
                <th>Note</th>
                <th>
                  <span className="sp-sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="stagger">
              {shots.map((s, i) => {
                const ev = evals.get(s.id)!;
                const diff = s.tapedIn != null && s.rangeIn != null ? s.tapedIn - s.rangeIn : undefined;
                // An older shot's generic word while a pack is active stays shown (pressed) so it can be cleared.
                const words: readonly ResultVocab[] = ev.vocab && !results.some((r) => r.id === ev.vocab!.id) ? [...results, ev.vocab] : results;
                const offerId = match?.addAchievement ? achievementOffer(s, ev) : null;
                const statusCls = ev.status.kind === 'scored' ? 'badge ok' : ev.status.kind === 'penalized' ? 'badge warn' : ev.status.kind === 'notScored' ? 'badge err' : undefined;
                return (
                  <tr key={s.id} className={s.id === lastId ? 'sp-row-flash' : ''}>
                    <td className="mono muted" title={new Date(s.time).toLocaleTimeString()}>
                      {i + 1}
                    </td>
                    <td className="mono">{fx(s.rangeIn, 1)}</td>
                    <td>
                      <NumberInput
                        className="sp-cell-input"
                        value={s.tapedIn ?? NaN}
                        onChange={(v) => update(s.id, { tapedIn: v })}
                        step={0.1}
                        width={84}
                        title="Taped distance (in)"
                      />
                    </td>
                    <td className={`mono ${diff != null && Math.abs(diff) > 0.5 ? 'text-warn' : ''}`}>{diff != null ? (diff > 0 ? '+' : '') + diff.toFixed(1) : '—'}</td>
                    <td className="mono">{fx(s.targetTps, 0)}</td>
                    <td className="mono">{s.dipPct != null ? `${s.dipPct.toFixed(1)}%` : '—'}</td>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                      {s.batteryV != null ? `${s.batteryV.toFixed(1)} V` : '—'}
                    </td>
                    <td
                      className="mono"
                      style={{ whiteSpace: 'nowrap' }}
                      title={s.pose ? `${s.frame === 'ftc' ? 'FTC' : 'Pedro'} frame${s.poseTopic ? `, from ${s.poseTopic}` : ''}` : 'No robot pose when the shot was recorded'}
                    >
                      {s.pose ? poseText(s) : '—'}
                    </td>
                    {anyMatch && (
                      <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                        {matchText(s, pack) || '—'}
                      </td>
                    )}
                    <td>
                      {/* Toggle buttons (a second press clears the result), so not radios. Symbol and word, never color alone. */}
                      <div className="seg" role="group" aria-label={`Result of shot ${i + 1}`} style={{ flexWrap: 'nowrap' }}>
                        {words.map((r) => (
                          <button
                            type="button"
                            key={r.id}
                            className={s.result === r.id ? 'active' : ''}
                            aria-pressed={s.result === r.id}
                            title={r.feeds && !r.achievement ? `Counts toward ${achievementLabel(r.feeds)} only through the robot or the scorer` : undefined}
                            onClick={() => chooseResult(s, r.id)}
                          >
                            <span aria-hidden>{r.symbol}</span> {r.label}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td style={{ minWidth: 160 }} title={ev.legality && ev.legality.reason !== 'noRule' ? ev.legality.text : undefined}>
                      {ev.pendingText ? (
                        <span className="text-warn">{ev.pendingText}</span>
                      ) : ev.status.kind === 'none' ? (
                        // A result word from another season's list stays visible (choose a result here to replace it).
                        s.result ? (
                          <span className="muted" title="A result word from another season's list">
                            {s.result}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )
                      ) : (
                        <div className="col" style={{ gap: 2, alignItems: 'flex-start' }}>
                          <span className={statusCls}>{ev.status.text}</span>
                          {ev.status.detail && (
                            <span className="hint mono" style={{ fontSize: 12 }}>
                              {ev.status.detail}
                            </span>
                          )}
                          {offerId && (
                            <button className="btn small" onClick={() => credit(s, offerId)} title="Count this shot on the practice match scorer">
                              +1 {achievementLabel(offerId)}
                            </button>
                          )}
                          {s.credited && s.matchId && <span className="hint">Counted on the scorer</span>}
                        </div>
                      )}
                    </td>
                    <td style={{ minWidth: 140 }}>
                      <input className="sp-cell-input" style={{ fontFamily: 'var(--font-ui)' }} value={s.note} onChange={(e) => update(s.id, { note: e.target.value })} placeholder="note" aria-label={`Note for shot ${i + 1}`} />
                    </td>
                    <td>
                      <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                        <button
                          className="btn small"
                          disabled={s.tapedIn == null || s.rangeIn == null || s.targetTps == null}
                          onClick={() => applyTape(s)}
                          title="Use the taped distance for this row in the shot table (keeps the speed)"
                        >
                          Use tape
                        </button>
                        <button className="btn small ghost icon" aria-label={`Delete shot ${i + 1}`} title="Delete" onClick={() => setShots((l) => l.filter((x) => x.id !== s.id))}>
                          <Icon name="x" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
