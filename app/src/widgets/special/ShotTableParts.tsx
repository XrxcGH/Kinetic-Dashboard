// Parts of the shot table card: its empty states, the live strip, a row's evidence, and the fit switch.
import { listText, plural } from '../../lib/text';
import { palette, useStyleVersion } from '../../lib/canvas';
import { fixed, fx, num } from '../../lib/num';
import { Seg } from '../../components/pickers';
import { useOpenSettings, useTopicValues } from '../../dashboard/widgetEnv';
import { useRobot } from '../../robot/store';
import {
  distanceTargetTopic, FIT_NOTE, goalDistance, inRange, rowBattery, velocityAt,
  type RowEvidence, type ShotFit, type ShotRow, type ShotTableConfig, type ShotTableRow,
} from '../../tuning/shotTable';
import { speedScale } from '../../tuning/speedUnits';
import { MissingState, WidgetState } from '../basic/common';
import type { FitMode } from './shotTableConfig';

/** Why there is no table to edit: offline, or no double[][] tunable named SHOT_TABLE (or the chosen one) on the robot. */
export function NoShotTable({ tunableId, onSettings, page }: { tunableId: string | null; onSettings?: () => void; page?: boolean }) {
  const connected = useRobot((s) => s.status === 'connected');
  const cardSettings = useOpenSettings();
  const openSettings = onSettings ?? cardSettings;
  // On a page (no card around it) the state gets a box of its own.
  const box = page ? { height: 220 } : undefined;
  if (!connected)
    return (
      <div className="sp-fill ws-host" style={box}>
        <WidgetState kind="offline" hint="Connect to the robot to edit its shot table." />
      </div>
    );
  return (
    <div className="sp-fill ws-host" style={box}>
      <WidgetState
        kind="missing"
        icon="list"
        title={tunableId ? `${tunableId.split('.').pop()} isn't on this robot` : 'No shot table on this robot'}
        hint={
          tunableId
            ? `The robot has no tunable ${tunableId}. Pick another table in the settings.`
            : 'Make a double[][] of distance and speed rows named SHOT_TABLE tunable, or pick your table in the settings.'
        }
        action={openSettings ? { label: 'Choose table', onClick: openSettings, icon: 'gear' } : null}
      />
    </div>
  );
}

/** One line under the live strip when a topic Record row needs is not on this robot. */
export function ShotTopicsNote({ rangeTopic, targetTopic }: { rangeTopic: string; targetTopic: string }) {
  const missing = useRobot((s) => {
    if (!s.topicsListed || s.source !== 'live') return '';
    const out: string[] = [];
    for (const t of [rangeTopic, targetTopic]) if (t && !(t in s.topics) && s.values[t] === undefined) out.push(t);
    return out.join('\n');
  });
  if (!missing) return null;
  const names = missing.split('\n');
  return (
    <MissingState
      topic={names}
      name={names.length > 1 ? 'Goal distance or target speed' : names[0] === rangeTopic ? 'Goal distance' : 'Target speed'}
      row
      compact
      hint={`Record row needs the live goal distance and target speed. The robot does not send ${listText(names.map((n) => `"${n}"`))}; choose your topics in the settings.`}
    />
  );
}

/** A row's evidence (scored of rated shots near it) and, for a row captured on another setup, the stale tag. */
export function EvidenceCell({ evidence, row, stale }: { evidence?: RowEvidence; row?: ShotTableRow; stale: string | null }) {
  const n = evidence?.n ?? 0;
  const volts = row ? rowBattery(row, evidence) : null;
  const title = [
    n ? `${evidence!.hits} of ${n} shots near this row scored.` : 'No shots with a result near this row in the shot log.',
    volts != null ? `Battery ${fixed(volts, 1)} V.` : '',
    stale ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <td className="mono" title={title}>
      <div className="col" style={{ gap: 3, alignItems: 'flex-start' }}>
        {n ? (
          <span>
            <span aria-hidden>
              {evidence!.hits}/{n}
            </span>
            <span className="sp-sr-only">{`${evidence!.hits} of ${plural(n, 'shot')} scored`}</span>
          </span>
        ) : (
          <span>
            <span className="muted" aria-hidden>
              —
            </span>
            <span className="sp-sr-only">No shots</span>
          </span>
        )}
        {stale && (
          <span className="badge warn" style={{ whiteSpace: 'nowrap' }} data-shot-stale>
            <span aria-hidden>▲</span> Stale
          </span>
        )}
        {/* the tooltip's reason, spoken too (a table cell's title is not read reliably and cannot be hovered by keyboard) */}
        {stale && <span className="sp-sr-only">{stale}</span>}
      </div>
    </td>
  );
}

/** The fit overlay switch and what the chosen fit says (advisory: the robot follows the rows, not the curve). */
export function ShotFitBar({ mode, onMode, fit, better, units }: { mode: FitMode; onMode(m: FitMode): void; fit: ShotFit | null; better: 1 | 2 | null; units: string }) {
  useStyleVersion(); // the legend swatch follows the theme
  const P = palette();
  const { digits } = speedScale(units);
  let text = '';
  if (fit && !fit.ok) text = fit.reason ?? 'This fit could not be made from these rows.';
  else if (fit) {
    text = `RMS error ${fx(fit.rmse, digits)} ${units}`;
    text += fit.loo ? `, leave-one-out ${fx(fit.loo.rmse, digits)} ${units}` : '; leave-one-out needs one more row';
    if (fit.loo && better === fit.degree) text += ` (the ${fit.degree === 1 ? 'line' : 'curve'} predicts unseen rows better)`;
    text += '.';
  }
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap', flex: 'none', minWidth: 0 }} data-shot-fit>
      <span className="label">Fit</span>
      <Seg<FitMode>
        ariaLabel="Fit overlay"
        value={mode}
        onChange={onMode}
        options={[
          { value: 'off', label: 'Off', title: 'No fit over the chart' },
          { value: 'linear', label: 'Line', title: 'A straight-line fit over the rows (a guide only)' },
          { value: 'quadratic', label: 'Curve', title: 'A quadratic fit over the rows (a guide only)' },
        ]}
      />
      {fit && (
        <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 220px' }} title={FIT_NOTE}>
          {fit.ok && (
            <span className="sp-legend" aria-hidden style={{ flex: 'none' }}>
              <span className="swatch dash" style={{ color: P.text2 }} />
            </span>
          )}
          <span>
            <b>Guide only:</b> {text}
          </span>
        </span>
      )}
    </div>
  );
}

/** A value of the table's other columns: up to four digits after the point, and a dash for one that is missing. */
export function outputText(v: number | undefined): string {
  return v != null && Number.isFinite(v) ? String(Math.round(v * 1e4) / 1e4) : '—';
}

/** ' <unit>' after a shown number; nothing after the dash placeholder. */
function unitAfter(v: number | null | undefined, unit: string): string {
  return v != null && Number.isFinite(v) ? ` ${unit}` : '';
}

/** Live range and speeds (its own component so only this line re-renders at the data rate). */
export function ShotLive({ config, rows, narrow, units }: { config: ShotTableConfig; rows: ShotRow[]; narrow?: boolean; units: string }) {
  const { digits } = speedScale(units);
  // One throttled subscription (the widget's update period) for the three fast topics.
  const validTopic = useRobot((s) => distanceTargetTopic(s.topics, config.rangeTopic));
  const [rangeRaw, targetRaw, actualRaw, validRaw] = useTopicValues([config.rangeTopic, config.targetTopic, config.actualTopic, validTopic]);
  const noTarget = validRaw === false || validRaw === 0;
  const range = noTarget ? undefined : goalDistance(rangeRaw);
  const target = num(targetRaw);
  const actual = num(actualRaw);
  const tableV = range != null ? velocityAt(rows, range) : NaN;
  const inside = range != null && rows.length > 0 ? inRange(rows, range) : null;
  return (
    // In a narrow card the values wrap onto more lines: each line spreads to both edges, so the strip's inner space is
    // the same on the left and the right.
    <div className="sp-strip" aria-label="Live shooter values" style={narrow ? { justifyContent: 'space-between' } : undefined}>
      {/* A unit follows a number only, never the dash placeholder. */}
      <span className="kv1" title="From the robot to the goal: the distance the table is keyed on">
        Goal distance <b>{fx(range)}</b>
        {unitAfter(range, 'in')}
      </span>
      <span className="kv1" title="Speed the table gives for this distance (same math as the robot)">
        Table <b>{fx(tableV, digits)}</b>
        {unitAfter(tableV, units)}
      </span>
      <span className="kv1">
        Target <b>{fx(target, digits)}</b>
        {unitAfter(target, units)}
      </span>
      <span className="kv1">
        Actual <b>{fx(actual, digits)}</b>
        {unitAfter(actual, units)}
      </span>
      {/* At the right edge, like the tuner's at-speed badge, so a one-line strip has even inner space on both sides. */}
      {inside != null && (
        <span className={`badge ${inside ? 'ok' : 'warn'}`} style={{ marginLeft: 'auto' }}>
          {inside ? '✓ Inside table' : range! < rows[0].d ? '▲ Too close: using the first row' : '▲ Too far: using the last row'}
        </span>
      )}
    </div>
  );
}
