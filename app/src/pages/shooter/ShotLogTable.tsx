// The shot session's table.  The Match, Piece, and Predicted columns show only when a shot has one.  At 1024 px and
// narrower, the Dip, Battery, Pose, and Predicted columns hide (shotSession.css), so the table never scrolls sideways.
import { useEffect, useMemo, useRef } from 'react';
import type { ResultVocab, SeasonPack } from '@shared/season';
import { scrollBehavior } from '../../lib/a11y';
import { speedScale } from '../../tuning/speedUnits';
import { NumberInput } from '../../components/pickers';
import { fixed, fx } from '../../lib/num';
import { Icon } from '../../components/panelKit';
import type { SessionShot, ShotMatchLink, ShotResult } from './shotLog';
import { achievementOffer, evaluateShot, matchText, pieceText, poseText, predictedText } from './shotStatus';
import { resultOptionText } from './shotRating';

/**
 * The scroll top that shows a row whole in a scrolled box, moving as little as it can (the "nearest" rule): unchanged when
 * the row is already in view, else the row's edge meets the view's edge (its top when it is taller than the view).  Tops
 * and bottoms are on one axis, such as the window's; the view excludes the sticky header.
 */
export function nearestScrollTop(scrollTop: number, view: { top: number; bottom: number }, row: { top: number; bottom: number }): number {
  if (row.top < view.top) return scrollTop - (view.top - row.top);
  if (row.bottom > view.bottom) return scrollTop + Math.min(row.bottom - view.bottom, row.top - view.top);
  return scrollTop;
}

export function ShotLogTable({
  shots,
  pack,
  match,
  units,
  offered,
  target,
  lastId,
  onChange,
  onResult,
  onCredit,
  onUseTape,
  onDelete,
}: {
  shots: readonly SessionShot[];
  pack: SeasonPack | null;
  match?: ShotMatchLink | null;
  /** The robot's speed units now. */
  units: string;
  /** The result words in the menu. */
  offered: readonly ResultVocab[];
  /** The next shot to rate, or null. */
  target: SessionShot | null;
  /** The shot recorded or rated last: its row flashes. */
  lastId: number;
  onChange(id: number, patch: Partial<SessionShot>): void;
  onResult(shot: SessionShot, id: ShotResult): void;
  onCredit(shot: SessionShot, achievement: string): void;
  onUseTape(shot: SessionShot): void;
  onDelete(id: number): void;
}) {
  const evals = useMemo(() => new Map(shots.map((s) => [s.id, evaluateShot(s, pack)])), [shots, pack]);
  const anyMatch = shots.some((s) => s.matchId);
  const anyPiece = shots.some((s) => s.piece);
  const anyPredicted = shots.some((s) => s.predictedMiss);
  const achievementLabel = (id: string) => pack?.achievements?.find((a) => a.id === id)?.label ?? id;

  // The next shot to rate stays in view: only the table box scrolls (never the page), smoothly unless motion is reduced.
  const boxRef = useRef<HTMLDivElement>(null);
  const targetId = target?.id;
  useEffect(() => {
    const box = boxRef.current;
    const row = box?.querySelector<HTMLElement>('tr.ss-row-next');
    if (!box || !row) return;
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const top = b.top + box.clientTop + (box.querySelector('thead')?.getBoundingClientRect().height ?? 0);
    const next = nearestScrollTop(box.scrollTop, { top, bottom: b.top + box.clientTop + box.clientHeight }, r);
    if (next !== box.scrollTop) box.scrollTo({ top: next, behavior: scrollBehavior() });
  }, [targetId]);

  return (
    <div className="table-box" ref={boxRef} style={{ maxHeight: 380 }}>
      <table className="table sp-dense-table ss-table" aria-label="Shots recorded this session">
        <thead>
          <tr>
            <th>#</th>
            <th>Range</th>
            <th title="Distance measured with the tape (in)">Taped</th>
            <th title="Taped minus robot range">Diff</th>
            <th>Speed</th>
            <th className="ss-col-wide" title="Last speed dip while feeding, after the flywheel reached speed">
              Dip
            </th>
            <th className="ss-col-wide" title="Battery volts when the shot was recorded">
              Battery
            </th>
            <th className="ss-col-wide" title="Robot position (in) and heading when the shot was recorded">
              Pose
            </th>
            {anyMatch && <th title="Practice match period and match time">Match</th>}
            {anyPiece && <th title="The game piece: from the robot's launch count for that piece, or its predicted piece topic">Piece</th>}
            {anyPredicted && (
              <th className="ss-col-wide" title="What the robot's predicted miss topic said when the shot was recorded">
                Predicted
              </th>
            )}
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
            const words: readonly ResultVocab[] = ev.vocab && !offered.some((r) => r.id === ev.vocab!.id) ? [...offered, ev.vocab] : offered;
            const offerId = match?.addAchievement ? achievementOffer(s, ev) : null;
            const statusCls = ev.status.kind === 'scored' ? 'badge ok' : ev.status.kind === 'penalized' ? 'badge warn' : ev.status.kind === 'notScored' ? 'badge err' : undefined;
            return (
              // The next shot to rate is highlighted (Made, Missed, M, and N rate it); a just-rated row flashes instead.
              <tr key={s.id} className={s.id === target?.id ? 'ss-row-next' : s.id === lastId ? 'sp-row-flash' : ''}>
                <td className="mono muted" title={new Date(s.time).toLocaleTimeString()}>
                  {i + 1}
                  {s.id === target?.id && <span className="sp-sr-only">, next to rate</span>}
                </td>
                <td className="mono">{fx(s.rangeIn, 1)}</td>
                <td>
                  <NumberInput
                    className="sp-cell-input"
                    value={s.tapedIn ?? NaN}
                    onChange={(v) => onChange(s.id, { tapedIn: v })}
                    step={0.1}
                    width={72}
                    title="Taped distance (in)"
                  />
                </td>
                <td className={`mono ${diff != null && Math.abs(diff) > 0.5 ? 'text-warn' : ''}`}>{diff != null ? (diff > 0 ? '+' : '') + fixed(diff, 1) : '—'}</td>
                <td className="mono" title={s.targetTps != null ? s.speedUnit : undefined}>
                  {fx(s.targetTps, speedScale(s.speedUnit ?? units).digits)}
                  {s.targetTps != null && s.speedUnit && s.speedUnit !== units ? ` ${s.speedUnit}` : ''}
                </td>
                <td className="mono ss-col-wide">{s.dipPct != null ? `${fixed(s.dipPct, 1)}%` : '—'}</td>
                <td className="mono ss-col-wide" style={{ whiteSpace: 'nowrap' }}>
                  {s.batteryV != null ? `${fixed(s.batteryV, 1)} V` : '—'}
                </td>
                <td
                  className="mono ss-col-wide"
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
                {anyPiece && (
                  <td style={{ whiteSpace: 'nowrap' }} title={s.piece && pieceText(s, pack) !== s.piece ? s.piece : undefined}>
                    {pieceText(s, pack) || '—'}
                  </td>
                )}
                {anyPredicted && <td className="ss-col-wide">{predictedText(s, pack) || '—'}</td>}
                <td>
                  {/* A compact menu (symbol and word, never color alone): "No result" clears it, so a long session fits the card. */}
                  <select className="select small" value={s.result} onChange={(e) => onResult(s, e.target.value)} aria-label={`Result of shot ${i + 1}`}>
                    <option value="">No result</option>
                    {words.map((r) => (
                      <option
                        key={r.id}
                        value={r.id}
                        aria-label={r.label}
                        title={r.feeds && !r.achievement ? `Counts toward ${achievementLabel(r.feeds)} only through the robot or the scorer` : undefined}
                      >
                        {resultOptionText(r)}
                      </option>
                    ))}
                    {/* a word from another season's list stays selected until a result here replaces it */}
                    {s.result && !words.some((r) => r.id === s.result) && <option value={s.result}>{s.result}</option>}
                  </select>
                </td>
                <td title={ev.legality && ev.legality.reason !== 'noRule' ? ev.legality.text : undefined}>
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
                        <button className="btn small" onClick={() => onCredit(s, offerId)} title="Count this shot on the practice match scorer">
                          +1 {achievementLabel(offerId)}
                        </button>
                      )}
                      {s.credited && s.matchId && <span className="hint">Counted on the scorer</span>}
                    </div>
                  )}
                </td>
                <td style={{ minWidth: 96 }}>
                  <input className="sp-cell-input" style={{ fontFamily: 'var(--font-ui)' }} value={s.note} onChange={(e) => onChange(s.id, { note: e.target.value })} placeholder="Note" aria-label={`Note for shot ${i + 1}`} />
                </td>
                <td>
                  <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                    <button
                      className="btn small"
                      disabled={s.tapedIn == null || s.rangeIn == null || s.targetTps == null}
                      onClick={() => onUseTape(s)}
                      title="Use the taped distance for this row in the shot table (keeps the speed)"
                    >
                      Use tape
                    </button>
                    <button className="btn small ghost icon" aria-label={`Delete shot ${i + 1}`} title="Delete" onClick={() => onDelete(s.id)}>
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
  );
}
