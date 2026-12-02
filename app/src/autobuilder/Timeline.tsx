// Auto Builder preview bar: play / pause, restart, scrub, speed 0.5x / 1x / 2x, time and total, the 30 s AUTO limit,
// event marker ticks (paths), and the command lanes (autos; click a block to select its command).  The preview clock
// lives here (one requestAnimationFrame loop while playing); the canvas draws the robot at store.preview.timeS.
import { useEffect, useId, useMemo, useRef } from 'react';
import type { KPath } from '@shared/protocol';
import { useAutoTimeline, usePathTrajectory } from './derived';
import { AbIcon } from './icons';
import { formatSeconds } from './ioCore';
import { AUTO_PERIOD_S } from './model';
import { timeAtT } from './math/trajectory';
import { parseFileKey, useAutoBuilder, type PreviewState } from './store';

const SPEEDS: PreviewState['speed'][] = [0.5, 1, 2];

interface Mark {
  key: string;
  label: string;
  t0: number;
  t1: number;
  lane: 0 | 1;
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
  const path = useAutoBuilder((s) => (pathName ? (s.files[active!]?.doc as KPath | undefined) : undefined));
  return useMemo(() => {
    if (pathName) {
      if (!traj) return null;
      if (!traj.traj) return { total: 0, marks: [], error: traj.error, kind: 'path' as const };
      const t = traj.traj;
      const marks: Mark[] = (path?.eventMarkers ?? []).map((m, i) => {
        const t0 = timeAtT(t, m.t);
        const zoned = m.endT != null && Number.isFinite(m.endT);
        return { key: `m${i}`, label: m.name || 'Marker', t0, t1: zoned ? timeAtT(t, m.endT as number) : t0, lane: 1, kind: zoned ? 'zone' : 'marker' };
      });
      return { total: t.totalTimeS, marks, error: null, kind: 'path' as const };
    }
    if (autoName && tl) {
      const marks: Mark[] = tl.items.map((it, i) => ({
        key: `i${i}`,
        label: it.label,
        t0: it.t0,
        t1: it.t1,
        lane: it.type === 'named' ? 1 : 0,
        kind: it.type,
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

export function Timeline() {
  const sched = useActiveSchedule();
  const preview = useAutoBuilder((s) => s.preview);
  const setPreview = useAutoBuilder((s) => s.setPreview);
  const select = useAutoBuilder((s) => s.select);
  const selection = useAutoBuilder((s) => s.selection);
  const total = sched?.total ?? 0;
  usePreviewClock(total);
  const rangeId = useId();
  const trackRef = useRef<HTMLDivElement>(null);

  const time = Math.min(preview.timeS, total);
  const atEnd = total > 0 && time >= total - 1e-6;
  const over = total - AUTO_PERIOD_S;
  const disabled = !sched || total <= 0;
  const pct = (t: number) => (total > 0 ? `${(Math.max(0, Math.min(total, t)) / total) * 100}%` : '0%');

  const toggle = () => {
    if (disabled) return;
    if (preview.playing) setPreview({ playing: false });
    else setPreview({ playing: true, timeS: atEnd ? 0 : time });
  };

  const selectedNode = selection.kind === 'command' ? selection.node.join('.') : null;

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
          <span className="ab-tl-now">{formatSeconds(time)}</span>
          <span className="ab-tl-sep" aria-hidden>
            {' / '}
          </span>
          <span className="sr-only"> of </span>
          <span className="ab-tl-total">{formatSeconds(total)}</span>
        </span>
      </div>

      <div className="ab-tl-track" ref={trackRef}>
        {sched && sched.marks.length > 0 && (
          <div className={`ab-tl-lanes${sched.kind === 'path' ? ' ab-tl-lanes-path' : ''}`} aria-hidden={sched.kind === 'path'}>
            {sched.marks.map((m) => {
              const point = m.t1 - m.t0 < 1e-6;
              const nodeKey = m.node?.join('.');
              const sel = nodeKey !== undefined && nodeKey === selectedNode;
              const style = point ? { left: pct(m.t0) } : { left: pct(m.t0), width: `calc(${pct(m.t1)} - ${pct(m.t0)})` };
              const title = `${m.label}: ${m.t0.toFixed(2)} s${point ? '' : ` to ${m.t1.toFixed(2)} s`}${m.interrupted ? ' (cut short)' : ''}`;
              const cls = `ab-tl-mark ab-tl-${m.kind} ab-tl-lane${m.lane}${point ? ' ab-tl-point' : ''}${sel ? ' selected' : ''}${m.interrupted ? ' cut' : ''}`;
              return m.node ? (
                <button
                  key={m.key}
                  type="button"
                  className={cls}
                  style={style}
                  title={title}
                  aria-label={title}
                  aria-pressed={sel}
                  onClick={() => {
                    select({ kind: 'command', node: m.node! });
                    setPreview({ timeS: m.t0, playing: false });
                  }}
                >
                  {!point && <span className="ab-tl-mark-label">{m.label}</span>}
                </button>
              ) : (
                <span key={m.key} className={cls} style={style} title={title}>
                  {!point && <span className="ab-tl-mark-label">{m.label}</span>}
                </span>
              );
            })}
          </div>
        )}
        <div className="ab-tl-rail">
          <div className="ab-tl-fill" style={{ width: pct(time) }} />
          {total > AUTO_PERIOD_S && <div className="ab-tl-limit" style={{ left: pct(AUTO_PERIOD_S) }} title="End of the 30 s AUTO period" />}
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
          <span className="ab-chip ab-chip-warn" role="status" title={`The auto is ${over.toFixed(1)} s longer than the 30 s AUTO period`}>
            <AbIcon name="clock" size={13} />
            <span className="ab-chip-text">{over.toFixed(1)} s over 30 s</span>
          </span>
        ) : sched && total > 0 ? (
          <span className="ab-chip ab-chip-ok" title={`${(AUTO_PERIOD_S - total).toFixed(1)} s to spare in the 30 s AUTO period`}>
            <AbIcon name="clock" size={13} />
            <span className="ab-chip-text">Fits in 30 s</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}
