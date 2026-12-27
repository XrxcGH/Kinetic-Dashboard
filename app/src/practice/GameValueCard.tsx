// The game value card, on the Shooter & Vision page and the Practice
// Match page: what the shot log measured (shots made, make rates by distance, cycles), the inputs (every one visible and
// editable: make rate, cycle time, pieces per cycle, the value model, and the pack params it reads), the estimate
// (points per cycle and projected TELEOP points, plus the ranking-point outlook for a threshold achievement), and what
// each improvement is worth per match.  The math is practice/value.ts; every game value comes from the active pack.
//
// Always an estimate: a simple linear model that ignores defense and partners.  States carry an icon and words, never
// color alone.  The layout wraps instead of clipping in a narrow column (gameValue.css).
//
// The shot log lives in localStorage (`kinetic.shotSession`, written by pages/shooter/ShotSession.tsx); the card reads
// it again every 2 s while it is shown, so new shots on the same page count without a reload.  Typed inputs are saved
// on this laptop (`kinetic.gameValue`); an empty field goes back to the measured value.  Pack params are the team's
// Season rules values (the same setting Settings > Project > Season rules edits).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { SeasonPack, SeasonParam } from '@shared/season';
import { PanelCard } from '../components/panelKit';
import { Icon } from '../components/icons';
import { NumberBox } from '../components/NumberBox';
import { parseDecimal } from '../lib/num';
import { readLS, usePersistentState } from '../lib/storage';
import { useSeasonParams } from '../lib/season';
import { plural } from '../lib/text';
import { rateText } from './shotStats';
import { assistParams } from './match';
import { usePracticeMatch } from './matchStore';
import { useRobotReports } from './RobotEventChips';
import {
  DEFAULT_BURST_GAP_S, ROUGH_RATE_SHOTS, SHOT_LOG_KEY, aboutText, fmt, gameValue, measure, outlookText, paramSource, readShotLog,
  type PieceValue, type Spread,
} from './value';
import '../components/panelKit.css';
import './gameValue.css';

/** Saved inputs (null or absent: use the measured value). */
interface StoredInputs {
  /** Percent, 0 to 100. */
  rate?: number | null;
  cycleS?: number | null;
  pieces?: number | null;
  /** Value model id. */
  model?: string | null;
  /** Distance bin label the make rate comes from ('' = all distances). */
  bin?: string;
}

const INPUTS_KEY = 'kinetic.gameValue';
const POLL_MS = 2000;

/** The stored shot log, read again every 2 s while mounted (and at once when another window changes it). */
function useShotLogText(): string {
  const [text, setText] = useState(() => readLS(SHOT_LOG_KEY, '[]'));
  useEffect(() => {
    const read = () => setText(readLS(SHOT_LOG_KEY, '[]'));
    const id = window.setInterval(read, POLL_MS);
    const onStorage = (e: StorageEvent) => {
      if (e.key === SHOT_LOG_KEY) read();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return text;
}

function parseLog(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return [];
  }
}

/** A number field that commits on blur or Enter; empty commits null (back to the measured value or the default). */
function NumberField({
  id,
  label,
  unit,
  value,
  min = 0,
  max,
  onCommit,
}: {
  id: string;
  label: string;
  unit: string;
  value: number | null;
  min?: number;
  max?: number;
  onCommit(v: number | null): void;
}) {
  const shown = value == null ? '' : fmt(value);
  const [text, setText] = useState(shown);
  const ref = useRef<HTMLInputElement>(null);
  // A new measured value (the shot log is read again every 2 s) never replaces what the user is typing.
  useEffect(() => {
    if (document.activeElement !== ref.current) setText(shown);
  }, [shown]);
  const commit = () => {
    const t = text.trim();
    const v = parseDecimal(t);
    if (t === '') {
      // Back to the measured value: show it again even when it did not change.
      onCommit(null);
      setText(shown);
    } else if (Number.isFinite(v) && v >= min && (max === undefined || v <= max)) {
      onCommit(v);
      setText(fmt(v));
    } else setText(shown);
  };
  return (
    <span className="gv-num">
      <NumberBox
        ref={ref}
        id={id}
        className="input mono"
        min={min}
        max={max}
        text={text}
        placeholder="Not set"
        aria-label={`${label} (${unit})`}
        onText={setText}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <span className="hint">{unit}</span>
    </span>
  );
}

/** One editable input with what was measured under it, and "Use measured" when a typed value replaces it. */
function InputRow({
  label,
  unit,
  stored,
  measured,
  measuredText,
  max,
  onCommit,
}: {
  label: string;
  unit: string;
  stored: number | null | undefined;
  measured: number | null;
  measuredText: string;
  max?: number;
  onCommit(v: number | null): void;
}) {
  const id = useId();
  const typed = typeof stored === 'number';
  return (
    <div className="gv-field">
      <label className="gv-field-label" htmlFor={id}>
        {label}
      </label>
      <NumberField id={id} label={label} unit={unit} value={typed ? stored : measured} max={max} onCommit={onCommit} />
      <span className="hint gv-field-hint">
        {typed ? `You entered this. ${measuredText}` : measuredText}
        {typed && measured !== null && (
          <>
            {' '}
            <button type="button" className="btn ghost small gv-link" onClick={() => onCommit(null)}>
              Use measured
            </button>
          </>
        )}
      </span>
    </div>
  );
}

/** "76%", or "no shots" for an empty cell. */
const pctText = (rate: number | null) => (rate === null ? 'no shots' : `${Math.round(rate * 100)}%`);

/** ", middle half 7–9 s" (left out when the middle half is one value). */
function spreadText(s: Spread, unit: string): string {
  return fmt(s.p25) === fmt(s.p75) ? '' : `, middle half ${fmt(s.p25)}–${fmt(s.p75)}${unit}`;
}

/** "HIVE TIP 20 × 1 ÷ 5 (POLLEN per tip after the first) = 4 points per piece". */
function pieceText(p: PieceValue, params: Record<string, number | null>): string {
  // a number the team has not measured yet: say what to set, not half a formula
  const open = p.parts.find((x) => x.factor.param && typeof params[x.factor.param.id] !== 'number');
  if (open) return `${open.points === null ? '' : `${open.label}: ${fmt(open.points)} points. `}Set “${open.factor.param?.label}” to see the points per piece.`;
  const parts = p.parts.map((x) => {
    const pts = x.points === null ? '?' : fmt(x.points);
    const f = x.factor;
    if (f.kind === 'number') return f.value === 1 ? `${x.label} ${pts}` : `${x.label} ${pts} × ${fmt(f.value ?? 0)}`;
    const v = f.param ? params[f.param.id] : null;
    const name = f.param?.label ?? '?';
    const shown = typeof v === 'number' ? fmt(v) : 'not set';
    return f.kind === 'per' ? `${x.label} ${pts} ÷ ${shown} (${name})` : `${x.label} ${pts} × ${shown} (${name})`;
  });
  const total = p.value === null ? '' : ` = ${fmt(p.value)} ${p.value === 1 ? 'point' : 'points'} per piece`;
  return `${parts.join(' + ')}${total}`;
}

/** The params the chosen model reads, plus the first-unit param of a threshold achievement (the tip outlook). */
function modelParams(pack: SeasonPack, piece: PieceValue | null): SeasonParam[] {
  if (!piece) return [];
  const out: SeasonParam[] = [];
  const add = (p: SeasonParam | null | undefined) => {
    if (p && !out.includes(p)) out.push(p);
  };
  for (const part of piece.parts) {
    add(part.factor.param);
    if (part.factor.kind === 'per') add(assistParams(pack, part.achievement).first);
  }
  return out;
}

export function GameValueCard({ pack, className }: { pack: SeasonPack | null; className?: string }) {
  const logText = useShotLogText();
  const shots = useMemo(() => readShotLog(parseLog(logText)), [logText]);
  const robotLaunches = useRobotReports((s) => s.launches);
  const tier = usePracticeMatch((s) => s.eventTier);
  const [params, setParam] = useSeasonParams(pack);
  const [rawStored, setStored] = usePersistentState<StoredInputs>(INPUTS_KEY, {});
  const stored: StoredInputs = rawStored && typeof rawStored === 'object' && !Array.isArray(rawStored) ? rawStored : {};
  const set = (patch: Partial<StoredInputs>) => setStored((prev) => ({ ...(prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {}), ...patch }));
  const binSelectId = useId();
  const modelSelectId = useId();

  const m = useMemo(() => measure(shots, pack, robotLaunches), [shots, pack, robotLaunches]);
  const bins = m.rates.byDistance;
  const bin = stored.bin ? bins.find((b) => b.label === stored.bin) ?? null : null;
  const rateCell = bin ?? m.rates.overall;
  const measuredRate = rateCell.rate;
  const measuredCycle = m.cycles.cycleS?.median ?? null;
  const measuredPieces = m.cycles.pieces?.median ?? null;

  const typedRate = typeof stored.rate === 'number' ? stored.rate / 100 : null;
  const est = gameValue({
    pack,
    params,
    makeRate: typedRate ?? measuredRate,
    cycleS: typeof stored.cycleS === 'number' ? stored.cycleS : measuredCycle,
    pieces: typeof stored.pieces === 'number' ? stored.pieces : measuredPieces,
    modelId: stored.model ?? null,
    tier,
  });
  const shownParams = pack ? modelParams(pack, est.piece) : [];

  const rough = rateCell.n > 0 && rateCell.n < ROUGH_RATE_SHOTS ? ` Only ${plural(rateCell.n, 'shot')}: a rough number.` : '';
  const rateMeasured = measuredRate === null ? 'Not measured yet: record shots in the Shot session card.' : `Measured: ${rateText(rateCell)}.${rough}`;
  const cycleMeasured = m.cycles.cycleS
    ? `Measured: median ${fmt(m.cycles.cycleS.median)} s over ${m.cycles.cycleS.n} ${m.cycles.cycleS.n === 1 ? 'cycle' : 'cycles'}.`
    : 'Not measured yet: record two or more bursts of shots.';
  const piecesMeasured = m.cycles.pieces ? `Measured: median ${fmt(m.cycles.pieces.median)} over ${m.cycles.pieces.n} ${m.cycles.pieces.n === 1 ? 'burst' : 'bursts'}.` : 'Not measured yet.';
  const lim = m.possession;

  return (
    <PanelCard icon="chart" title="Game value" sub="An estimate" className={`gv-card ${className ?? ''}`}>
      <div className="gv-body">
        <p className="gv-note">
          <Icon name="info" size={15} />
          <span>A simple estimate. It leaves out defense and your partner. You can change every number under Inputs.</span>
        </p>

        <section className="gv-section">
          <h3 className="gv-h">Measured</h3>
          <dl className="gv-kv">
            <dt>Shots made</dt>
            <dd>
              {m.made.attempts === 0
                ? 'No shots with a result yet.'
                : `${m.made.session} of ${m.made.attempts} this session${m.made.lastMatch ? `, ${m.made.lastMatch.hits} of ${m.made.lastMatch.attempts} in the last practice match` : ''}.`}
            </dd>
            <dt>Make rate</dt>
            <dd>
              {rateText(m.rates.overall)}
              {bins.length > 0 && (
                <ul className="gv-bins">
                  {bins.map((b) => (
                    <li key={b.label}>
                      <span className="mono">{b.label}</span>: {rateText(b)}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
            <dt>Cycle time</dt>
            <dd>
              {m.cycles.cycleS
                ? `Median ${fmt(m.cycles.cycleS.median)} s${spreadText(m.cycles.cycleS, ' s')} (${m.cycles.cycleS.n} ${m.cycles.cycleS.n === 1 ? 'cycle' : 'cycles'}).`
                : `Not enough bursts yet. Launches less than ${DEFAULT_BURST_GAP_S} s apart are one burst; a cycle is the time from one burst to the next (TELEOP only in a practice match).`}
            </dd>
            <dt>Pieces per cycle</dt>
            <dd>
              {m.cycles.pieces ? `Median ${fmt(m.cycles.pieces.median)}${spreadText(m.cycles.pieces, '')} (${m.cycles.pieces.n} ${m.cycles.pieces.n === 1 ? 'burst' : 'bursts'}).` : 'No bursts yet.'}
              {m.cycles.cappedBursts > 0 && lim && (
                <span className="gv-flag">
                  <Icon name="alert" size={13} />
                  {` ${m.cycles.cappedBursts} ${m.cycles.cappedBursts === 1 ? 'burst was' : 'bursts were'} above the limit of ${lim.max} (risk of ${lim.rule}) and ${m.cycles.cappedBursts === 1 ? 'counts' : 'count'} as ${lim.max}.`}
                </span>
              )}
            </dd>
          </dl>
        </section>

        <section className="gv-section">
          <h3 className="gv-h">Inputs</h3>
          <div className="gv-inputs">
            <InputRow
              label="Make rate"
              unit="%"
              stored={stored.rate}
              measured={measuredRate === null ? null : Math.round(measuredRate * 1000) / 10}
              measuredText={rateMeasured}
              max={100}
              onCommit={(v) => set({ rate: v })}
            />
            {bins.length > 0 && (
              <div className="gv-field">
                <label className="gv-field-label" htmlFor={binSelectId}>
                  Make rate from
                </label>
                <select id={binSelectId} className="select" value={bin?.label ?? ''} onChange={(e) => set({ bin: e.target.value })}>
                  <option value="">{`All distances (${pctText(m.rates.overall.rate)})`}</option>
                  {bins.map((b) => (
                    <option key={b.label} value={b.label}>
                      {`${b.label} (${pctText(b.rate)})`}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <InputRow label="Cycle time" unit="s" stored={stored.cycleS} measured={measuredCycle} measuredText={cycleMeasured} onCommit={(v) => set({ cycleS: v })} />
            <InputRow
              label="Pieces per cycle"
              unit={lim ? `at most ${lim.max} (${lim.rule})` : 'pieces'}
              stored={stored.pieces}
              measured={measuredPieces}
              measuredText={piecesMeasured}
              onCommit={(v) => set({ pieces: v })}
            />
            {pack && pack.valueModels.length > 1 && (
              <div className="gv-field">
                <label className="gv-field-label" htmlFor={modelSelectId}>
                  Scoring with
                </label>
                <select id={modelSelectId} className="select" value={est.model?.id ?? ''} onChange={(e) => set({ model: e.target.value || null })}>
                  {pack.valueModels.map((vm) => (
                    <option key={vm.id} value={vm.id}>
                      {vm.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {shownParams.map((p) => (
              <ParamRow key={p.id} param={p} value={params[p.id] ?? null} onCommit={(v) => setParam(p.id, v)} />
            ))}
          </div>
          {pack && est.model && pack.valueModels.length === 1 && <p className="hint gv-p">{`Scoring with: ${est.model.label}.`}</p>}
          {est.piece?.value != null && <p className="hint gv-p">{pieceText(est.piece, params)}</p>}
        </section>

        <section className="gv-section">
          <h3 className="gv-h">Estimate</h3>
          {est.needs.length > 0 ? (
            <ul className="gv-needs">
              {est.needs.map((n) => (
                <li key={n}>
                  <Icon name="alert" size={14} />
                  <span>{n}</span>
                </li>
              ))}
            </ul>
          ) : est.projection && est.pieces !== null && est.piece?.value != null ? (
            <>
              <dl className="gv-kv">
                <dt>Points per cycle</dt>
                <dd>{`About ${fmt(est.projection.perCycle)} (${fmt(est.pieces)} ${est.pieces === 1 ? 'piece' : 'pieces'} × ${Math.round((typedRate ?? measuredRate ?? 0) * 100)}% × ${fmt(est.piece.value)} points each)`}</dd>
                <dt>Projected TELEOP points</dt>
                <dd>
                  <span className="gv-big mono">{`About ${Math.round(est.projection.points)}`}</span>{' '}
                  <span className="hint">{`(${est.teleopS} s ÷ ${fmt(typeof stored.cycleS === 'number' ? stored.cycleS : measuredCycle ?? 0)} s = ${fmt(est.projection.cycles)} cycles)`}</span>
                </dd>
              </dl>
              {est.piecesCapped && lim && (
                <p className="gv-flag">
                  <Icon name="alert" size={13} />
                  {` Pieces per cycle count as ${lim.max}, the limit (risk of ${lim.rule} above it).`}
                </p>
              )}
              {est.outlook && (
                <p className="gv-p">
                  {outlookText(est.outlook)}
                  {est.outlook.firstFallback && est.outlook.firstParam ? ` ${est.outlook.firstParam.label} is not set, so the first ${est.outlook.label} uses the same count. Set it for a closer estimate.` : ''}
                </p>
              )}
            </>
          ) : null}
        </section>

        {est.sensitivity.length > 0 && (
          <section className="gv-section">
            <h3 className="gv-h">What each improvement is worth</h3>
            <table className="gv-table">
              <thead>
                <tr>
                  <th scope="col">Improvement</th>
                  <th scope="col">Per match</th>
                </tr>
              </thead>
              <tbody>
                {est.sensitivity.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">
                      <span className="gv-row-label">{r.label}</span>
                      <span className="hint">{r.note}</span>
                    </th>
                    <td>
                      {r.delta === null ? (
                        <span className="gv-state">
                          <Icon name="minus" size={13} /> Not available
                        </span>
                      ) : (
                        <span className="gv-state">
                          <Icon name="plus" size={13} /> {aboutText(r.delta)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </PanelCard>
  );
}

/** A pack param the estimate reads (saved with the team's Season rules). */
function ParamRow({ param, value, onCommit }: { param: SeasonParam; value: number | null; onCommit(v: number | null): void }) {
  const id = useId();
  return (
    <div className="gv-field">
      <label className="gv-field-label" htmlFor={id}>
        {param.label}
      </label>
      <NumberField id={id} label={param.label} unit={param.unit} value={value} onCommit={onCommit} />
      <span className="hint gv-field-hint">{value == null ? `Not set. ${param.kind === 'rule' ? `I${paramSource(param).slice(1)}` : 'Measure it on your field'}. It is saved with your Season rules.` : 'Saved with your Season rules.'}</span>
    </div>
  );
}
