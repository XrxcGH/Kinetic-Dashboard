// Shot analytics (item 11 S28, PRACTICE-MATCH-SPEC T25): what the shot session measured, on the Shooter & Vision page.
// Make rates overall, by distance, by battery band, by distance and battery together, by game piece (Queen Bee G6), and
// by result word, plus cycle times from THE cycle detector (`detectCycles` in practice/value.ts, the same one the game
// value card uses).  The math is practice/shotStats.ts; nothing here computes a rate.
//
// Result words come from the active pack's vocabulary (then the generic one for older shots), so a pack that names more
// words (short, long, left, and right misses) shows them here with no code change.  Pieces are kept as stored, so
// `nectar:red` and `nectar:blue` are two rows ("red NECTAR", "blue NECTAR").
//
// The shot map on the Autos & Field page (AutosPage.tsx) is built here too: `shotMapLayer` bins the session's shots
// with practice/shotHeat.ts into 12 in squares, or 24 in squares when the field is drawn small, and the field view
// draws its ops with the robot's overlays.  Makes and misses are a filled circle and a cross, and each square carries
// "made/shots" as text, so the map never relies on color alone.
//
// The session lives in localStorage (`kinetic.shotSession`, written by ShotSession.tsx); `useSessionShots` reads it again
// every 2 s while shown, as the game value card does.  The pure helpers are exported for
// app/tests/practice/shotAnalytics.test.mjs.
import { useEffect, useMemo, useState } from 'react';
import type { SeasonPack } from '@shared/season';
import { readLS } from '../../lib/storage';
import { InlineState, Stat } from '../../components/panelKit';
import { plural } from '../../lib/text';
import { rateText, shotAnalytics, type RateCell, type ShotAnalytics as Analytics } from '../../practice/shotStats';
import { heatBins, heatOps, type HeatShot } from '../../practice/shotHeat';
import { combineCycles, cycleLaunches, detectCycles, fmt, teleopWindow, DEFAULT_BURST_GAP_S, DRILL_BREAK_S, type Cycles, type RobotLaunchStep, type Spread } from '../../practice/value';
import { possessionLimit } from '../../practice/robotEvents';
import { useRobotReports } from '../../practice/RobotEventChips';
import type { FieldLayer } from '../../widgets/special/FieldWidget';
import { normalizeShots, SHOT_SESSION_KEY, statShots, type SessionShot } from './ShotSession';
import '../../components/panelKit.css';
import './shooter.css';

// ------------------------------------------------------------------------------------------------ pure helpers

/** Everything the view shows from the session's rows: all rates, distance by battery, and the rates per piece. */
export function sessionAnalytics(shots: readonly SessionShot[], pack: SeasonPack | null): Analytics {
  return shotAnalytics(statShots(shots, pack), { pack });
}

/** The shot map's square side (in): half a tile. */
export const SHOT_MAP_CELL_IN = 12;
/** The square side (in) when the field is drawn small: one tile. */
export const SHOT_MAP_SMALL_CELL_IN = 24;
/** Below this many px per 12 in square, the circle, the cross, and a "10/12" chip no longer fit: the map uses 24 in. */
export const SHOT_MAP_MIN_CELL_PX = 40;

/** The square side (in) for a field drawn `fieldPx` px wide that is `fieldIn` in on a side. */
export function shotMapCellIn(fieldPx: number, fieldIn: number): number {
  if (!(fieldPx > 0 && fieldIn > 0)) return SHOT_MAP_CELL_IN;
  return (fieldPx / fieldIn) * SHOT_MAP_CELL_IN < SHOT_MAP_MIN_CELL_PX ? SHOT_MAP_SMALL_CELL_IN : SHOT_MAP_CELL_IN;
}

/** The session's shots as heat map rows: result, pose and frame, and the launch-area verdict stored with the result. */
export function heatShots(shots: readonly SessionShot[]): HeatShot[] {
  return shots.map((s) => ({ result: s.result, pose: s.pose ?? null, frame: s.frame, legal: s.legal ?? null }));
}

/**
 * The field layer of the shot map, in the pedro frame.  Its ops are binned once per square size and field side, so the
 * field view can ask on every frame.
 */
export function shotMapLayer(shots: readonly SessionShot[], pack: SeasonPack | null): FieldLayer {
  const rows = heatShots(shots);
  let key = '';
  let ops: ReturnType<typeof heatOps> = [];
  return {
    frame: 'pedro',
    ops(fieldPx, fieldIn) {
      const cellIn = shotMapCellIn(fieldPx, fieldIn);
      const k = `${cellIn}|${fieldIn}`;
      if (k !== key) {
        key = k;
        ops = heatOps(heatBins(rows, { cellIn, fieldIn, pack }));
      }
      return ops;
    },
  };
}

/** What the shot map shows and leaves out, for the line under the field. */
export function shotMapSummary(shots: readonly SessionShot[], pack: SeasonPack | null): { placed: number; noPose: number; offField: number } {
  const m = heatBins(heatShots(shots), { pack });
  return { placed: m.placed, noPose: m.noPose, offField: m.offField };
}

/**
 * Cycle times of the session through `detectCycles`, as the game value card measures them: practice-match launches in
 * match time and TELEOP (the robot's launch count for a match that has one, else the shot rows), drills in clock time
 * with breaks of DRILL_BREAK_S or more left out, pieces per burst capped at the pack's possession limit.
 */
export function sessionCycles(shots: readonly SessionShot[], pack: SeasonPack | null, robot: readonly RobotLaunchStep[] = [], burstGapS = DEFAULT_BURST_GAP_S): Cycles {
  const sets = cycleLaunches(shots, robot);
  const possessionMax = possessionLimit(pack)?.max;
  return combineCycles(
    detectCycles(sets.match, { burstGapS, possessionMax, teleop: teleopWindow(pack) }),
    detectCycles(sets.drill, { burstGapS, possessionMax, breakS: DRILL_BREAK_S }),
  );
}

/** ", middle half 7.1–9 s", or '' when the middle half is one value. */
export function middleHalf(s: Spread, unit: string): string {
  return fmt(s.p25) === fmt(s.p75) ? '' : `, middle half ${fmt(s.p25)}–${fmt(s.p75)}${unit}`;
}

/** The line under the cycle tiles: the spreads and counts, or what is still needed. */
export function cycleSummary(c: Cycles): string {
  const parts: string[] = [];
  if (c.cycleS) parts.push(`Cycle time: median of ${plural(c.cycleS.n, 'cycle')}${middleHalf(c.cycleS, ' s')}.`);
  else parts.push('Cycle time needs a second burst of launches.');
  if (c.pieces) parts.push(`Pieces per burst: median of ${plural(c.pieces.n, 'burst')}${middleHalf(c.pieces, '')}${c.cappedBursts ? `, ${plural(c.cappedBursts, 'burst')} capped at the possession limit` : ''}.`);
  if (c.breaks) parts.push(`${plural(c.breaks, 'pause')} of a minute or more left out as ${c.breaks === 1 ? 'a break' : 'breaks'}.`);
  if (c.outside) parts.push(`${c.outside} ${c.outside === 1 ? 'launch' : 'launches'} of a practice match outside TELEOP left out.`);
  return parts.join(' ');
}

/** "60%", or "—" for an empty cell. */
export function percentText(c: RateCell): string {
  return c.n && c.rate !== null ? `${Math.round(c.rate * 100)}%` : '—';
}

// ------------------------------------------------------------------------------------------------ the stored session

const POLL_MS = 2000;

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return [];
  }
}

/**
 * The stored shot session, read again every 2 s while mounted and `enabled` (and at once when another window changes
 * it); an empty list while not enabled.
 */
export function useSessionShots(enabled = true): SessionShot[] {
  const [text, setText] = useState(() => (enabled ? readLS(SHOT_SESSION_KEY, '[]') : '[]'));
  useEffect(() => {
    if (!enabled) {
      setText('[]');
      return;
    }
    const read = () => setText(readLS(SHOT_SESSION_KEY, '[]'));
    read();
    const id = window.setInterval(read, POLL_MS);
    const onStorage = (e: StorageEvent) => {
      if (e.key === SHOT_SESSION_KEY) read();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('storage', onStorage);
    };
  }, [enabled]);
  return useMemo(() => normalizeShots(parse(text)), [text]);
}

// ------------------------------------------------------------------------------------------------ the view

/** A small table of make rates: one row per group, with shots, made, and the rate. */
function RateTable({ caption, head, rows }: { caption: string; head: string; rows: { key: string; label: string; cell: RateCell; title?: string }[] }) {
  return (
    <div className="table-box sa-box">
      <table className="table sp-dense-table sa-table">
        <caption className="sa-caption">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{head}</th>
            <th scope="col" className="num">
              Made
            </th>
            <th scope="col" className="num">
              Rate
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="sa-row-head" title={r.title}>
                {r.label}
              </td>
              <td className="mono num">
                {r.cell.hits} of {r.cell.n}
              </td>
              <td className="mono num">{percentText(r.cell)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ShotAnalytics({ pack = null }: { pack?: SeasonPack | null }) {
  const shots = useSessionShots();
  const robotLaunches = useRobotReports((s) => s.launches);
  const a = useMemo(() => sessionAnalytics(shots, pack), [shots, pack]);
  const cycles = useMemo(() => sessionCycles(shots, pack, robotLaunches), [shots, pack, robotLaunches]);
  const { all, grid, byPiece } = a;

  // Cycle times need launches, not results: a session of unrated launch rows still shows them.
  if (!all.overall.n && !cycles.bursts.length) {
    return (
      <InlineState
        kind="empty"
        icon="chart"
        title="No rated shots yet"
        hint="Rate shots in the shot session with Made or Missed. Make rates by distance, battery, piece, and result show here, with the cycle times."
      />
    );
  }

  const results = all.counts.filter((c) => c.count > 0);
  const showGrid = grid.cols.length > 1 && grid.rows.length > 0;
  const notes: string[] = [];
  if (all.unrated) notes.push(`${plural(all.unrated, 'shot')} with no result yet`);
  if (all.noDistance) notes.push(`${plural(all.noDistance, 'shot')} with no distance (left out of By distance)`);
  if (all.noBattery) notes.push(`${plural(all.noBattery, 'shot')} with no battery reading (left out of By battery)`);
  if (all.unknown) notes.push(`${plural(all.unknown, 'shot')} with a result word from another season's list (left out)`);
  if (byPiece.pieces.length > 0 && byPiece.noPiece) notes.push(`${plural(byPiece.noPiece, 'rated shot')} with no piece (left out of By piece)`);
  if (all.penalized) notes.push(`${plural(all.penalized, 'hit')} from outside the launch area (counted as made)`);

  return (
    <div className="col sa-view">
      <div className="sp-stats sa-stats">
        <Stat label="Make rate" title="Shots that hit, out of the shots with a result">
          {all.overall.n ? rateText(all.overall) : '—'}
        </Stat>
        <Stat label="Cycle time" title={`Median time between the starts of bursts of launches (launches less than ${DEFAULT_BURST_GAP_S} s apart are one burst)`}>
          {cycles.cycleS ? `${fmt(cycles.cycleS.median)} s` : '—'}
        </Stat>
        <Stat label="Pieces per burst" title="Median launches in a burst, capped at the season's possession limit">
          {cycles.pieces ? fmt(cycles.pieces.median) : '—'}
        </Stat>
      </div>
      <p className="hint sa-notes">{cycleSummary(cycles)}</p>
      <div className="sa-grid">
        {all.byDistance.length > 0 && (
          <RateTable caption="By distance" head="Distance" rows={all.byDistance.map((b) => ({ key: b.label, label: b.label, cell: b }))} />
        )}
        {all.byBattery.length > 0 && <RateTable caption="By battery" head="Battery" rows={all.byBattery.map((b) => ({ key: b.label, label: b.label, cell: b }))} />}
        {byPiece.pieces.length > 0 && (
          <RateTable
            caption="By piece"
            head="Piece"
            rows={byPiece.pieces.map((p) => ({ key: p.piece, label: p.label, cell: p.overall, title: p.label !== p.piece ? p.piece : undefined }))}
          />
        )}
        {results.length > 0 && (
          <div className="table-box sa-box">
            <table className="table sp-dense-table sa-table">
              <caption className="sa-caption">By result</caption>
              <thead>
                <tr>
                  <th scope="col">Result</th>
                  <th scope="col" className="num">
                    Shots
                  </th>
                  <th scope="col" className="num">
                    Share
                  </th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id}>
                    <td className="sa-row-head" title={r.generic ? 'A word from before season packs' : undefined}>
                      <span className={r.hit ? 'text-go' : 'muted'} aria-hidden>
                        {r.symbol}{' '}
                      </span>
                      {r.label}
                    </td>
                    <td className="mono num">{r.count}</td>
                    <td className="mono num">{Math.round((r.count / all.overall.n) * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {showGrid && (
        <div className="table-box sa-box">
          <table className="table sp-dense-table sa-table">
            <caption className="sa-caption">By distance and battery</caption>
            <thead>
              <tr>
                <th scope="col">Distance</th>
                {grid.cols.map((c) => (
                  <th key={c.label} scope="col" className="num">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row, i) => (
                <tr key={row.label}>
                  <td className="sa-row-head">{row.label}</td>
                  {grid.cells[i].map((c, j) => (
                    <td key={grid.cols[j].label} className="mono num" title={c.n ? rateText(c) : 'No shots'}>
                      {c.n ? `${percentText(c)} (${c.hits}/${c.n})` : '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {notes.length > 0 && <p className="hint sa-notes">{notes.join('. ')}.</p>}
    </div>
  );
}
