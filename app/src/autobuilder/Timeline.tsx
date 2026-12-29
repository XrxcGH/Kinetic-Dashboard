// Auto Builder preview bar: play / pause, restart, scrub, speed 0.5x / 1x / 2x, time and total, the AUTO limit (the
// season's AUTO period from lib/season.ts), event marker ticks (paths), and the command lanes (autos; click a block, or
// next to it, to select its command).  The preview clock lives here (one requestAnimationFrame loop while playing);
// the canvas draws the robot at store.preview.timeS.
//
// Autos also get: the held-count step line above the lanes (pieces held
// along the auto, the season's possession limit as a dashed line with its rule in words, and a step above the limit
// marked with a warning sign and words), and the "Estimated AUTO" chip next to the AUTO fit chip (EstimateChip.tsx).
//
// Paths also get the curvature strip above the marker lane (CurvatureStrip.tsx): sideways acceleration and
// curvature against time, the sideways limit, and the joins where the curve changes suddenly.
import { useEffect, useId, useMemo, useRef, type MouseEvent } from 'react';
import type { KPath } from '@shared/protocol';
import { CurvatureStrip } from './CurvatureStrip';
import { useAutoTimeline, usePathTrajectory } from './derived';
import { EstimateChip, useOpenAutoEstimate } from './EstimateChip';
import { AbIcon } from './icons';
import { formatClockSeconds, laneRows } from './ioCore';
import { secondsLabel, useSeasonTiming } from '../lib/season';
import { timeAtT } from './math/trajectory';
import { formatSeconds } from './panels/logic';
import { shownState } from './optimize/ui/state';
import { parseFileKey, useAutoBuilder, type PreviewState } from './store';
import { heldAt, type HeldLine } from './useAutoEstimate';

const SPEEDS: PreviewState['speed'][] = [0.5, 1, 2];
/** How far (px) from a step's block a click on the lanes still picks it. */
const PICK_SLOP_PX = 12;
/** The height of one row of the lanes (px), and how many rows show before the lanes scroll. */
const ROW_PX = 21;
const MAX_ROWS = 4;

interface Mark {
  key: string;
  label: string;
  t0: number;
  t1: number;
  lane: 0 | 1;
  /** The row on the lanes, from the top. */
  row: number;
  kind: 'path' | 'wait' | 'named' | 'marker' | 'zone';
  node?: number[];
  interrupted?: boolean;
}

/** Total time and marks of the active file (null when nothing is open). */
function useActiveSchedule(): { total: number; marks: Mark[]; error: string | null; kind: 'path' | 'auto' } | null {
  const active = useAutoBuilder((s) => s.active);
  const parsed = active ? parseFileKey(active) : null;
  const pathName = parsed?.kind === 'path' ? parsed.name : null;
  const autoName = parsed?.kind === 'auto' ? parsed.name : null;
  const traj = usePathTrajectory(pathName);
  const tl = useAutoTimeline(autoName);
  const path = useAutoBuilder((s) => (pathName ? (shownState(s).files[active!]?.doc as KPath | undefined) : undefined));
  return useMemo(() => {
    if (pathName) {
      if (!traj) return null;
      if (!traj.traj) return { total: 0, marks: [], error: traj.error, kind: 'path' as const };
      const t = traj.traj;
      const marks: Mark[] = (path?.eventMarkers ?? []).map((m, i) => {
        const t0 = timeAtT(t, m.t);
        const zoned = m.endT != null && Number.isFinite(m.endT);
        return { key: `m${i}`, label: m.name || 'Marker', t0, t1: zoned ? timeAtT(t, m.endT as number) : t0, lane: 1, row: 0, kind: zoned ? 'zone' : 'marker' };
      });
      return { total: t.totalTimeS, marks, error: null, kind: 'path' as const };
    }
    if (autoName && tl) {
      const { rows } = laneRows(tl.items.map((it) => ({ t0: it.t0, t1: it.t1, lane: it.type === 'named' ? 1 : 0 })));
      const marks: Mark[] = tl.items.map((it, i) => ({
        key: `i${i}`,
        label: it.label,
        t0: it.t0,
        t1: it.t1,
        lane: it.type === 'named' ? 1 : 0,
        row: rows[i],
        kind: it.type === 'pathfind' ? 'path' : it.type,
        node: it.node,
        interrupted: it.interrupted,
      }));
      return { total: tl.totalS, marks, error: null, kind: 'auto' as const };
    }
    return null;
  }, [pathName, autoName, traj, tl, path]);
}

/** Runs the preview clock while playing. */
function usePreviewClock(total: number) {
  const playing = useAutoBuilder((s) => s.preview.playing);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const s = useAutoBuilder.getState();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const next = s.preview.timeS + dt * s.preview.speed;
      if (next >= total) {
        s.setPreview({ timeS: total, playing: false });
        return;
      }
      s.setPreview({ timeS: next });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, total]);
}

/** Width of the held line's drawing (viewBox units; the SVG stretches to the track). */
const HELD_W = 1000;
const HELD_H = 20;

/**
 * The held-count step line of an auto: the count at the preview time, the possession limit (dashed line, its rule in
 * words), and each step above the limit (a thick line, a warning sign over it, and words in the head).  The whole line
 * is also one accessible name, so a screen reader hears it without the drawing.
 */
function HeldStrip({ line, total, timeS }: { line: HeldLine; total: number; timeS: number }) {
  const span = Math.max(total, line.totalS, 1e-6);
  const x = (t: number) => (Math.max(0, Math.min(span, t)) / span) * HELD_W;
  // 1 px of room at the top and bottom, so a 1.5 px line at 0 or at the top is not cut
  const y = (h: number) => 1.5 + (1 - h / line.yMax) * (HELD_H - 3);
  const pts = line.segments.flatMap((s) => [`${x(s.t0)},${y(s.held)}`, `${x(s.t1)},${y(s.held)}`]).join(' ');
  const over = line.segments.filter((s) => s.over);
  const now = heldAt(line, timeS);
  const firstOver = over[0];
  return (
    <div className="ab-held" role="img" aria-label={line.summary}>
      <div className="ab-held-head" aria-hidden>
        <span className="ab-held-now">
          Pieces held <b>{now}</b>
        </span>
        {firstOver && (
          <span className="ab-held-over-note">
            <AbIcon name="warn" size={12} />
            {`${firstOver.held} held at ${formatSeconds(firstOver.t0)}, above the limit`}
          </span>
        )}
        {line.maxText && <span className="ab-held-limit">{line.maxText}</span>}
      </div>
      <div className="ab-held-plot" aria-hidden>
        <svg className="ab-held-svg" viewBox={`0 0 ${HELD_W} ${HELD_H}`} preserveAspectRatio="none" focusable="false">
          <polyline className="ab-held-line" points={pts} vectorEffect="non-scaling-stroke" />
          {over.map((s, i) => (
            <polyline key={i} className="ab-held-line-over" points={`${x(s.t0)},${y(s.held)} ${x(s.t1)},${y(s.held)}`} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {line.max !== null && <div className="ab-held-max" style={{ top: `${(y(line.max) / HELD_H) * 100}%` }} />}
        <div className="ab-held-now-line" style={{ left: `${(x(timeS) / HELD_W) * 100}%` }} />
        {over.map((s, i) => (
          <span key={i} className="ab-held-mark" style={{ left: `${((x(s.t0) + x(s.t1)) / 2 / HELD_W) * 100}%` }}>
            <AbIcon name="warn" size={12} />
          </span>
        ))}
      </div>
    </div>
  );
}

export function Timeline() {
  const { autoS } = useSeasonTiming();
  const autoText = secondsLabel(autoS);
  const sched = useActiveSchedule();
  const active = useAutoBuilder((s) => s.active);
  const activeFile = active ? parseFileKey(active) : null;
  const est = useOpenAutoEstimate(activeFile?.kind === 'auto' ? activeFile.name : null);
  const held = sched?.kind === 'auto' ? est.view?.held ?? null : null;
  const preview = useAutoBuilder((s) => s.preview);
  const setPreview = useAutoBuilder((s) => s.setPreview);
  const select = useAutoBuilder((s) => s.select);
  const selection = useAutoBuilder((s) => s.selection);
  const total = sched?.total ?? 0;
  usePreviewClock(total);
  const rangeId = useId();
  const trackRef = useRef<HTMLDivElement>(null);

  const time = Math.min(preview.timeS, total);
  const rows = sched?.kind === 'auto' ? Math.max(2, ...sched.marks.map((m) => m.row + 1)) : 1;
  const atEnd = total > 0 && time >= total - 1e-6;
  const over = total - autoS;
  const disabled = !sched || total <= 0;
  const pct = (t: number) => (total > 0 ? `${(Math.max(0, Math.min(total, t)) / total) * 100}%` : '0%');

  const toggle = () => {
    if (disabled) return;
    if (preview.playing) setPreview({ playing: false });
    else setPreview({ playing: true, timeS: atEnd ? 0 : time });
  };

  const selectedNode = selection.kind === 'command' ? selection.node.join('.') : null;

  /** Selects the step under the pointer, or the nearest block within 12 px of it, and moves the preview there. */
  const pickMark = (e: MouseEvent<HTMLDivElement>) => {
    if (!sched || total <= 0) return;
    const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-mark]')?.dataset.mark;
    let m = hit ? sched.marks.find((x) => x.key === hit && x.node) : undefined;
    if (!m) {
      let best = PICK_SLOP_PX;
      for (const el of e.currentTarget.querySelectorAll<HTMLElement>('[data-mark]')) {
        const x = sched.marks.find((k) => k.key === el.dataset.mark);
        if (!x?.node) continue;
        const r = el.getBoundingClientRect();
        const d = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
        if (d <= best) {
          best = d;
          m = x;
        }
      }
    }
    if (!m?.node) return;
    select({ kind: 'command', node: m.node });
    setPreview({ timeS: m.t0, playing: false });
  };

  return (
    <div className="ab-timeline" role="group" aria-label="Preview">
      <div className="ab-tl-controls">
        <button
          type="button"
          className="btn small primary icon ab-tl-play"
          onClick={toggle}
          disabled={disabled}
          aria-label={preview.playing ? 'Pause' : atEnd ? 'Play again from the start' : 'Play'}
          title={`${preview.playing ? 'Pause' : atEnd ? 'Play again from the start' : 'Play'} (Space)`}
          aria-keyshortcuts="Space"
        >
          <AbIcon name={preview.playing ? 'pause' : 'play'} />
        </button>
        <button
          type="button"
          className="btn small ghost icon"
          onClick={() => setPreview({ timeS: 0, playing: false })}
          disabled={disabled || time === 0}
          aria-label="Back to the start"
          title="Back to the start (Home)"
        >
          <AbIcon name="restart" />
        </button>
        <span className="ab-tl-time" aria-live="off">
          <span className="ab-tl-now">{formatClockSeconds(time)}</span>
          <span className="ab-tl-sep" aria-hidden>
            {' / '}
          </span>
          <span className="sr-only"> of </span>
          <span className="ab-tl-total">{formatClockSeconds(total)}</span>
        </span>
      </div>

      <div className="ab-tl-track" ref={trackRef}>
        {held && total > 0 && <HeldStrip line={held} total={total} timeS={time} />}
        {sched?.kind === 'path' && activeFile?.kind === 'path' && total > 0 && <CurvatureStrip pathName={activeFile.name} timeS={time} />}
        {sched && sched.marks.length > 0 && (
          // A pointer shortcut to the step list (which has the same steps, times, and selection for the keyboard and
          // screen readers): a whole lane is the click area, so a short step is as easy to hit as a long one.
          <div
            className={`ab-tl-lanes${rows > MAX_ROWS ? ' ab-tl-scroll' : ''}`}
            style={{ height: Math.min(rows, MAX_ROWS) * ROW_PX - (rows > 1 ? 2 : 3) }}
            aria-hidden
            onClick={sched.kind === 'auto' ? pickMark : undefined}
          >
            {sched.marks.map((m) => {
              const point = m.t1 - m.t0 < 1e-6;
              const nodeKey = m.node?.join('.');
              const sel = nodeKey !== undefined && nodeKey === selectedNode;
              const top = m.row * ROW_PX;
              const style = point ? { top, left: pct(m.t0) } : { top, left: pct(m.t0), width: `calc(${pct(m.t1)} - ${pct(m.t0)})` };
              const title = `${m.label}: ${m.t0.toFixed(2)} s${point ? '' : ` to ${m.t1.toFixed(2)} s`}${m.interrupted ? ' (cut short)' : ''}`;
              const cls = `ab-tl-mark ab-tl-${m.kind}${point ? ' ab-tl-point' : ''}${m.node ? ' ab-tl-pick' : ''}${sel ? ' selected' : ''}${m.interrupted ? ' ab-tl-cut' : ''}`;
              return (
                <span key={m.key} className={cls} style={style} title={title} data-mark={m.key}>
                  {!point && <span className="ab-tl-mark-label">{m.label}</span>}
                </span>
              );
            })}
          </div>
        )}
        <div className="ab-tl-rail">
          <div className="ab-tl-fill" style={{ width: pct(time) }} />
          {total > autoS && <div className="ab-tl-limit" style={{ left: pct(autoS) }} title={`End of the ${autoText} AUTO period`} />}
          <label htmlFor={rangeId} className="sr-only">
            Preview time
          </label>
          <input
            id={rangeId}
            className="ab-tl-range"
            type="range"
            min={0}
            max={Math.max(total, 0.01)}
            step={0.01}
            value={time}
            disabled={disabled}
            aria-valuetext={`${time.toFixed(2)} seconds of ${total.toFixed(2)}`}
            onChange={(e) => setPreview({ timeS: Number(e.target.value), playing: false })}
          />
        </div>
      </div>

      <div className="ab-tl-right">
        <div className="seg ab-tl-speed" role="group" aria-label="Playback speed">
          {SPEEDS.map((v) => (
            <button key={v} type="button" className={preview.speed === v ? 'active' : ''} aria-pressed={preview.speed === v} onClick={() => setPreview({ speed: v })}>
              {v === 0.5 ? '0.5×' : `${v}×`}
            </button>
          ))}
        </div>
        {sched?.error ? (
          <span className="ab-chip ab-chip-err" role="status" title={sched.error}>
            <AbIcon name="warn" size={13} />
            <span className="ab-chip-text">{sched.error}</span>
          </span>
        ) : over > 0 ? (
          <span className="ab-chip ab-chip-warn" role="status" title={`The auto is ${over.toFixed(1)} s longer than the ${autoText} AUTO period`}>
            <AbIcon name="clock" size={13} />
            <span className="ab-chip-text">{`${over.toFixed(1)} s over ${autoText}`}</span>
          </span>
        ) : sched && total > 0 ? (
          <span className="ab-chip ab-chip-ok" title={`${(autoS - total).toFixed(1)} s to spare in the ${autoText} AUTO period`}>
            <AbIcon name="clock" size={13} />
            <span className="ab-chip-text">{`Fits in ${autoText}`}</span>
          </span>
        ) : null}
        {sched?.kind === 'auto' && <EstimateChip est={est} />}
      </div>
    </div>
  );
}
