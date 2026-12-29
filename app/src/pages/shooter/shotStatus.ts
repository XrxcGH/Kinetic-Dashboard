// What a shot's result means with the active season pack: its word, its legality, the status column, and the make rate.
// Every part works without a season pack (the generic words, and no launch-area rule).
import { resultsFor, type ResultVocab, type SeasonPack } from '@shared/season';
import { resultAchievement, shotLegality, shotStatus, type LegalityInput, type ShotLegality, type ShotStatus } from '../../practice/legality';
import { makeRates, pieceLabel, resolveResult } from '../../practice/shotStats';
import { fixed, shownDeg } from '../../lib/num';
import { clockText } from '../../tuning/runModel';
import type { SessionShot, ShotResult } from './shotLog';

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
  return `${fixed(x, 1)}, ${fixed(y, 1)} · ${fixed(shownDeg(h, 0), 0)}°`;
}

/** The piece as the pack names it ("red NECTAR"), else the stored text; '' without a piece. */
export function pieceText(shot: Pick<SessionShot, 'piece'>, pack: SeasonPack | null): string {
  return shot.piece ? pieceLabel(shot.piece, pack) : '';
}

/**
 * The robot's predicted miss in words: a result word's label when the text is one of its ids ("short" in a pack that
 * names it), "Miss" and "No miss" for a true or false topic, else the text as the robot sent it; '' without one.
 */
export function predictedText(shot: Pick<SessionShot, 'predictedMiss'>, pack: SeasonPack | null): string {
  const p = shot.predictedMiss;
  if (!p) return '';
  const res = resolveResult(p, resultsFor(pack));
  if (res) return res.vocab.label;
  if (p === 'true') return 'Miss';
  if (p === 'false') return 'No miss';
  return p;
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

/** The shots as statistics rows (`makeRates` and the analytics view): legality from the active pack, and the piece. */
export function statShots(shots: readonly SessionShot[], pack: SeasonPack | null, zones?: ShotZoneOptions) {
  return shots.map((s) => ({
    result: s.result,
    tapedIn: s.tapedIn,
    rangeIn: s.rangeIn,
    batteryV: s.batteryV ?? null,
    legal: evaluateShot(s, pack, zones).legality?.legal ?? null,
    piece: s.piece ?? null,
  }));
}

/** The overall make rate of the session (the shot log shows only this; ShotAnalytics.tsx has the rest). */
export function sessionRate(shots: readonly SessionShot[], pack: SeasonPack | null, zones?: ShotZoneOptions) {
  return makeRates(statShots(shots, pack, zones), { pack }).overall;
}
