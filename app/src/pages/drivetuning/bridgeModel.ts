// The Pedro AutoTune bridge's words and rules, with no React and nothing sent by itself: what blocks a send, the STOP
// order, the input form's values, the results table, and the drift check.  Tested in tests/drive/bridgePanel.test.mjs.
import type { DriveLocalizerKind, DriveTestKind } from '@shared/protocol';
import type { PedroInputField, PedroRequestId } from '@shared/ipc';
import { testOrder } from '../../tuning/drive/order';
import {
  checkPedroProcedure,
  parsePedroValue,
  pedroDriftWarning,
  pedroInputDefaults,
  pedroStopPlan,
  type PedroCard,
  type PedroInputValue,
  type PedroResultMap,
  type PedroSession,
} from '../../tuning/drive/pedroAutoTune';
import type { DriveKind, DriveTarget } from '../../tuning/drive/targetMap';
import type { MeasuredValue, TestAnalysis } from './analysisTypes';
import { targetKey, targetsForKey } from './applyModel';
import { parseDecimal } from '../../lib/num';
import { plural } from '../../lib/text';

/** The profile the bridge belongs to. */
export const BRIDGE_PROFILE = 'pedro3';
export const BRIDGE_TITLE = 'Pedro AutoTune bridge';
export const BRIDGE_NO_STOP_TITLE = 'Kinetic cannot stop this step';
/** The red card's text before a step with canStop false. */
export const BRIDGE_NO_STOP_TEXT = 'Kinetic cannot stop this Pedro step. Keep a hand on the Driver Station STOP.';
export const BRIDGE_NO_STOP_ACK = 'I will keep a hand on the Driver Station STOP during this step.';
export const BRIDGE_ACK_FIRST = 'Acknowledge the red card first.';
export const BRIDGE_DESKTOP_ONLY = 'The Pedro AutoTune bridge is available in the Kinetic desktop app. Kinetic’s own tests work here.';
export const BRIDGE_COMPETITION = 'Competition mode is on, so the Pedro AutoTune bridge sends nothing to the robot.';
export const BRIDGE_ALREADY_TITLE = 'Pedro’s tuning page is open somewhere else';
export const BRIDGE_ALREADY_FIX = 'Pedro’s tuning server takes one client at a time. Close the other tab that has Pedro’s tuning page open, then start again.';
/** Kinetic's own tests offered instead of a Pedro step it cannot stop. */
export const BRIDGE_KINETIC_INSTEAD: readonly DriveTestKind[] = ['VMAX', 'DECEL'];

/** Why the bridge cannot send anything now, or null.  Competition mode comes first. */
export function bridgeSendBlocked(f: { desktop: boolean; competition: boolean }): string | null {
  if (f.competition) return BRIDGE_COMPETITION;
  if (!f.desktop) return BRIDGE_DESKTOP_ONLY;
  return null;
}

/** The card needs the red acknowledgment before Continue (a confirm whose step cannot be stopped from here). */
export function bridgeNeedsAck(card: PedroCard | null): boolean {
  return card?.kind === 'confirm' && card.cannotStop;
}

/** Why Continue cannot send the confirm yet, or null.  ackedFor: the requestId of the confirm card acknowledged. */
export function bridgeContinueBlocked(card: PedroCard | null, ackedFor: PedroRequestId | null): string | null {
  if (card?.kind !== 'confirm') return 'No step is waiting.';
  if (card.cannotStop && ackedFor !== card.requestId) return BRIDGE_ACK_FIRST;
  return null;
}

/** What the bridge sends through (native.pedroAutoTune, or the client in tests). */
export interface BridgeApi {
  stopOpMode(requestId: PedroRequestId): Promise<void>;
  abort(): Promise<void>;
}

/**
 * STOP: pedroStopPlan through the api, stopOpMode first when the running step can stop, then abort always (abort is
 * sent even when stopOpMode fails).  Returns the messages sent, in order.
 */
export async function bridgeStop(session: PedroSession, api: BridgeApi): Promise<string[]> {
  const plan = pedroStopPlan(session);
  const sent: string[] = [];
  let failure: unknown = null;
  if (plan.stopOpMode !== undefined) {
    try {
      await api.stopOpMode(plan.stopOpMode);
      sent.push('stopOpMode');
    } catch (e) {
      failure = e;
    }
  }
  await api.abort();
  sent.push('abort');
  if (failure) throw failure;
  return sent;
}

/**
 * One step of "Steps so far": the last step is current while a card waits or runs, stopped when the session ended
 * without results (STOP, an error, or a lost connection), and done otherwise.
 */
export function bridgeStepStatus(session: PedroSession, index: number): 'current' | 'done' | 'stopped' {
  if (index < session.steps.length - 1) return 'done';
  if (session.card) return 'current';
  const ended = session.state.phase === 'closed' || session.state.phase === 'error' || session.state.phase === 'alreadyConnected';
  return ended && !session.results ? 'stopped' : 'done';
}

/** The form's text for each input (numbers as text, so a student can clear a field and type). */
export function bridgeInputText(fields: PedroInputField[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(pedroInputDefaults(fields))) out[k] = typeof v === 'boolean' ? v : String(v);
  return out;
}

/** The values the form sends: numbers parsed (an empty or unreadable number is NaN, so pedroInputErrors names it). */
export function bridgeInputValues(fields: PedroInputField[], text: Record<string, string | boolean>): Record<string, PedroInputValue> {
  const out: Record<string, PedroInputValue> = {};
  for (const f of fields) {
    const t = text[f.key];
    if (f.type === 'DOUBLE' || f.type === 'INT') {
      const s = typeof t === 'string' ? t.trim() : '';
      out[f.key] = parseDecimal(s);
    } else if (f.type === 'BOOLEAN') out[f.key] = t === true;
    else out[f.key] = typeof t === 'string' ? t : '';
  }
  return out;
}

/** The type and bounds of one input, in words. */
export function bridgeFieldHint(f: PedroInputField): string {
  if (f.type === 'STRING') return 'Text';
  if (f.type === 'BOOLEAN') return 'Yes or no';
  if (f.type === 'ENUM') return f.options?.length ? `One of ${plural(f.options.length, 'option')}` : 'One of the options';
  const kind = f.type === 'INT' ? 'Whole number' : 'Number';
  if (f.min !== undefined && f.max !== undefined) return `${kind} from ${f.min} to ${f.max}`;
  if (f.min !== undefined) return `${kind}, at least ${f.min}`;
  if (f.max !== undefined) return `${kind}, at most ${f.max}`;
  return kind;
}

/**
 * One row of the results table.  apply: goes to Apply (applyTargets are the Apply step's rows for it); noTarget: mapped,
 * but this drive and localizer have no such value; invalid: the value fails the target's checks; info: shown, never
 * written; unknown: no map knows the key (bind it to a field); bound: an unknown key the student bound to a field.
 */
export interface BridgeResultRow {
  key: string;
  raw: string;
  kind: 'apply' | 'noTarget' | 'invalid' | 'info' | 'unknown' | 'bound';
  target?: DriveTarget;
  value?: number | string | boolean;
  reason?: string;
  applyTargets: DriveTarget[];
}

/** The fields an unknown key may be bound to: the profile's measured targets that Apply writes. */
export function bridgeBindable(targets: readonly DriveTarget[]): DriveTarget[] {
  return targets.filter((t) => !t.readOnly && (t.phase ?? 1) === 1 && (t.measuredBy?.length ?? 0) > 0);
}

/** The results table: complete.results through mapPedroResults, onto the resolved targets (and the student's bindings). */
export function bridgeResultRows(map: PedroResultMap, targets: readonly DriveTarget[], bindings: Readonly<Record<string, string>> = {}): BridgeResultRow[] {
  const rows: BridgeResultRow[] = [];
  for (const m of map.mapped) {
    const applyTargets = targetsForKey(targets, targetKey(m.target));
    rows.push({ key: m.key, raw: m.raw, kind: applyTargets.length ? 'apply' : 'noTarget', target: applyTargets[0] ?? m.target, value: m.value, applyTargets });
  }
  for (const m of map.invalid) rows.push({ key: m.key, raw: m.raw, kind: 'invalid', reason: m.reason, applyTargets: [] });
  const bindable = bridgeBindable(targets);
  for (const u of map.unknown) {
    const target = bindable.find((t) => t.id === bindings[u.key]);
    if (!target) {
      rows.push({ key: u.key, raw: u.raw, kind: 'unknown', applyTargets: [] });
      continue;
    }
    const parsed = parsePedroValue(u.raw, target);
    if ('reason' in parsed) rows.push({ key: u.key, raw: u.raw, kind: 'invalid', target, reason: parsed.reason, applyTargets: [] });
    else rows.push({ key: u.key, raw: u.raw, kind: 'bound', target, value: parsed.value, applyTargets: targetsForKey(targets, targetKey(target)) });
  }
  for (const i of map.info) rows.push({ key: i.key, raw: i.raw, kind: 'info', applyTargets: [] });
  return rows;
}

/**
 * The analyses that carry the accepted rows into Apply: one per Kinetic test the targets belong to (their measuredBy),
 * with that test's results from the profile's order (so later steps unlock as if Kinetic had measured them).
 */
export function bridgeAnalyses(
  rows: readonly BridgeResultRow[],
  procedure: string,
  ctx: { drive: DriveKind; localizer: DriveLocalizerKind | null; usesImu?: boolean },
): TestAnalysis[] {
  const order = testOrder({ profile: 'pedro3', drive: ctx.drive, localizer: ctx.localizer, usesImu: ctx.usesImu });
  const groups = new Map<DriveTestKind, MeasuredValue[]>();
  const seen = new Set<string>();
  for (const r of rows) {
    if ((r.kind !== 'apply' && r.kind !== 'bound') || !r.target || r.value === undefined) continue;
    const test = r.target.measuredBy?.[0];
    const key = targetKey(r.target);
    if (!test || seen.has(key)) continue;
    seen.add(key);
    const list = groups.get(test) ?? [];
    list.push({ key, label: r.target.label ?? r.target.member, value: r.value, units: r.target.units, estimator: `Pedro AutoTune, ${procedure}` });
    groups.set(test, list);
  }
  return [...groups].map(([test, values]) => ({
    test,
    ok: true,
    reason: null,
    values,
    produces: order.find((s) => s.test === test)?.produces ?? [],
    notes: [],
    warnings: [],
    canon: {},
  }));
}

/** Warnings for the team's procedure files that match an older upstream version (the drift check). */
export async function bridgeDriftWarnings(files: readonly { path: string; text: string }[]): Promise<string[]> {
  const out: string[] = [];
  for (const f of files) {
    const base = f.path.split(/[\\/]/).pop() ?? f.path;
    const w = pedroDriftWarning(base, await checkPedroProcedure(base, f.text));
    if (w) out.push(w);
  }
  return out;
}
