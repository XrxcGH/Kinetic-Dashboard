// The shot session as Markdown and CSV.
import type { SeasonPack } from '@shared/season';
import { fillOutputs, rowsToJava, sortRows, type ShotRow } from '../../tuning/shotTable';
import { DEFAULT_SPEED_UNITS, speedScale } from '../../tuning/speedUnits';
import { fixed, shownDeg } from '../../lib/num';
import { plural } from '../../lib/text';
import { rateText, ratesByPiece } from '../../practice/shotStats';
import { clockText } from '../../tuning/runModel';
import type { SessionShot } from './shotLog';
import { evaluateShot, periodLabel, pieceText, predictedText, sessionRate, type ShotZoneOptions, statShots, statusText } from './shotStatus';

const legalWord = (v: boolean | null | undefined, yes: string, no: string) => (v === true ? yes : v === false ? no : '');
const mdCell = (s: string) => s.replace(/\|/g, '/').replace(/\r?\n/g, ' ');

export function toMarkdown(
  shots: readonly SessionShot[],
  tableId: string,
  pack: SeasonPack | null = null,
  zones?: ShotZoneOptions,
  /** The shot table's rows: the scoring rows take its other columns from them. */
  table: ShotRow[] = [],
  units = DEFAULT_SPEED_UNITS,
): string {
  const unitOf = (s: SessionShot) => s.speedUnit ?? units;
  const used = [...new Set(shots.map(unitOf))];
  // One unit stands in the heading; with more, each speed has its own.
  const mixed = used.length > 1;
  const speed = (s: SessionShot, v: number) => `${v.toFixed(speedScale(unitOf(s)).digits)}${mixed ? ` ${mdCell(unitOf(s))}` : ''}`;
  const lines = [
    `# Shot session ${new Date().toLocaleString()}`,
    '',
    `| # | Time | Robot range (in) | Taped (in) | Diff (in) | Target${mixed ? '' : ` (${mdCell(used[0] ?? units)})`} | Actual | Dip | Result | Note | X (in) | Y (in) | Heading (°) | Frame | Battery (V) | Legal | Status | Match | Match time | Period | Piece | Predicted |`,
    '|---|------|------------------|------------|-----------|------------------|--------|-----|--------|------|--------|--------|-------------|-------|-------------|-------|--------|-------|------------|--------|-------|-----------|',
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
        s.targetTps != null ? speed(s, s.targetTps) : '',
        s.actualTps != null ? speed(s, s.actualTps) : '',
        s.dipPct != null ? s.dipPct.toFixed(1) + '%' : '',
        mdCell(ev.vocab ? ev.vocab.label : s.result),
        mdCell(s.note),
        p ? fixed(p[0], 1) : '',
        p ? fixed(p[1], 1) : '',
        p ? fixed(shownDeg(p[2]), 1) : '',
        p ? (s.frame ?? 'pedro') : '',
        s.batteryV != null ? s.batteryV.toFixed(2) : '',
        legalWord(ev.legality?.legal, 'Yes', 'No'),
        mdCell(statusText(ev)),
        s.matchId ? mdCell(s.matchId) : '',
        s.matchId && s.matchS != null ? clockText(s.matchS) : '',
        s.matchId ? periodLabel(pack, s.period) : '',
        mdCell(pieceText(s, pack)),
        mdCell(predictedText(s, pack)),
      ];
      return `| ${cells.join(' | ')} |`;
    }),
    '',
  ];
  const overall = sessionRate(shots, pack, zones);
  if (overall.n) lines.push(`Make rate: ${rateText(overall)}.`, '');
  // per piece once the session has rated shots of more than one piece, or a piece and shots without one
  const byPiece = ratesByPiece(statShots(shots, pack, zones), { pack });
  if (byPiece.pieces.length > 1 || (byPiece.pieces.length === 1 && byPiece.noPiece > 0)) {
    lines.push('Make rate by piece:', '');
    for (const p of byPiece.pieces) lines.push(`- ${mdCell(p.label)}: ${rateText(p.overall)}`);
    if (byPiece.noPiece) lines.push(`- No piece: ${plural(byPiece.noPiece, 'shot')}`);
    lines.push('');
  }
  const hits = shots.filter((s) => evaluateShot(s, pack, zones).vocab?.hit && s.targetTps != null && (s.tapedIn ?? s.rangeIn) != null);
  // The shot table holds speeds in the unit in use now.
  const scoring = hits.filter((s) => unitOf(s) === units);
  if (scoring.length) {
    const rows = fillOutputs(sortRows(scoring.map((s) => ({ d: (s.tapedIn ?? s.rangeIn) as number, v: s.targetTps as number }))), table);
    lines.push(`Scoring rows for ${tableId || 'the shot table'} (taped distance when written down):`, '', '```java');
    for (const r of rows) lines.push(`${rowsToJava([r])},`);
    lines.push('```', '');
  }
  const left = hits.length - scoring.length;
  if (left) lines.push(`Scoring rows are in ${units}: ${plural(left, 'shot')} with a speed in another unit ${left === 1 ? 'is' : 'are'} left out.`, '');
  return lines.join('\n');
}

/** CSV columns: new ones go at the end, so older sheets keep working. speed_unit is the unit of the two speeds (their names say tps, whatever the unit). */
export const CSV_HEADER = 'n,time,robot_range_in,taped_in,target_tps,actual_tps,dip_pct,result,note,x,y,heading,frame,battery_v,legal,status,match_id,match_s,period,piece,predicted_miss,speed_unit';

export function toCsv(shots: readonly SessionShot[], pack: SeasonPack | null = null, zones?: ShotZoneOptions, units = DEFAULT_SPEED_UNITS): string {
  const esc = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [
    CSV_HEADER,
    ...shots.map((s, i) => {
      const ev = evaluateShot(s, pack, zones);
      const p = s.pose;
      const { digits } = speedScale(s.speedUnit ?? units);
      return [
        i + 1,
        new Date(s.time).toISOString(),
        s.rangeIn?.toFixed(2) ?? '',
        s.tapedIn ?? '',
        s.targetTps?.toFixed(digits) ?? '',
        s.actualTps?.toFixed(digits) ?? '',
        s.dipPct?.toFixed(1) ?? '',
        esc(s.result),
        esc(s.note),
        p ? fixed(p[0], 2) : '',
        p ? fixed(p[1], 2) : '',
        p ? fixed(shownDeg(p[2]), 1) : '',
        p ? (s.frame ?? 'pedro') : '',
        s.batteryV?.toFixed(2) ?? '',
        legalWord(ev.legality?.legal, 'true', 'false'),
        esc(statusText(ev)),
        esc(s.matchId ?? ''),
        s.matchId && s.matchS != null ? s.matchS.toFixed(1) : '',
        s.matchId ? esc(s.period ?? '') : '',
        esc(s.piece ?? ''),
        esc(s.predictedMiss ?? ''),
        esc(s.speedUnit ?? ''),
      ].join(',');
    }),
  ].join('\n');
}
