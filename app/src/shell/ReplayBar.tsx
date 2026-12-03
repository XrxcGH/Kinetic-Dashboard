// Replay transport bar, shown at the bottom of the main area while a recording is replayed:
// play / pause, speed, scrubber, time, recording name, and Exit replay.
// A recording of a practice match also shows its match phases (PRACTICE-MATCH-SPEC §4.9, item 7b plan S7b): shaded
// bands under the scrubber with their names where they fit, and the phase at the replay position as text beside the
// time, so the phases never rely on color alone.  The bands come from the recording's `practice` phase marks
// (`useReplayMarks`, set by the Logs page before the replay starts and cleared here when it ends).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRobot, type ReplayInfo } from '../robot/store';
import { clearReplayMarks, layoutMarkLabels, phaseAt, phaseBands, useReplayMarks, type PhaseBand } from '../robot/events';
import { formatDuration } from '../lib/format';
import { baseName } from '../lib/paths';
import { Icon } from '../components/icons';
import './replayBar.css';

const SPEEDS = [0.25, 0.5, 1, 2, 4];
/** The phase chip's text before the first phase band and after the match ended. */
const PRE_MATCH = 'Pre-match';
const POST_MATCH = 'Post-match';

export function ReplayBar() {
  const replay = useRobot((s) => (s.source === 'replay' ? s.replay : null));
  const replaying = replay != null;
  // the marks belong to the replay that just ended
  useEffect(() => {
    if (!replaying) clearReplayMarks();
  }, [replaying]);
  if (!replay) return null;
  return <ReplayBarInner replay={replay} />;
}

function ReplayBarInner({ replay }: { replay: ReplayInfo }) {
  const [drag, setDrag] = useState<number | null>(null);
  const st = useRobot.getState;
  const pos = drag ?? replay.positionMs;
  const atEnd = !replay.playing && replay.positionMs >= replay.durationMs - 1;
  const marks = useReplayMarks();
  const durationS = replay.durationMs / 1000;
  const bands = useMemo(() => phaseBands(marks, durationS), [marks, durationS]);
  // Every text the phase chip can show: it keeps the width of the longest, so the scrubber never shifts during a replay.
  const phaseTexts = useMemo(() => (bands.length ? Array.from(new Set([PRE_MATCH, ...bands.map((b) => b.label), POST_MATCH])) : []), [bands]);
  const phaseText = bands.length ? (phaseAt(bands, pos / 1000)?.label ?? (pos / 1000 < bands[0].start ? PRE_MATCH : POST_MATCH)) : null;

  // Space toggles play / pause while the focus is not in a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))) return;
      e.preventDefault();
      const r = st().replay;
      if (r?.playing) st().replayPause();
      else st().replayPlay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [st]);

  const commit = () => {
    if (drag != null) {
      st().replaySeek(drag);
      setDrag(null);
    }
  };

  return (
    <div className="replay-bar slide-up" role="group" aria-label="Replay controls">
      <span className="replay-tag" title="The data on every page comes from this recording, not from the robot">
        <span className="replay-dot pulse" aria-hidden />
        Replay
      </span>
      <button
        className="btn primary replay-play"
        onClick={() => (replay.playing ? st().replayPause() : st().replayPlay())}
        title={replay.playing ? 'Pause (Space)' : atEnd ? 'Play again from the start (Space)' : 'Play (Space)'}
        aria-label={replay.playing ? 'Pause' : atEnd ? 'Play again from the start' : 'Play'}
      >
        <span aria-hidden>{replay.playing ? '❚❚' : atEnd ? '↻' : '▶'}</span>
      </button>
      <div className="seg replay-speed" role="group" aria-label="Playback speed" title="Playback speed">
        {SPEEDS.map((s) => (
          <button key={s} className={replay.speed === s ? 'active' : ''} aria-pressed={replay.speed === s} onClick={() => st().replaySetSpeed(s)}>
            {s}×
          </button>
        ))}
      </div>
      <span className="mono replay-time">
        {formatDuration(pos, true)} <span className="muted">/ {formatDuration(replay.durationMs, true)}</span>
      </span>
      {phaseText != null && (
        <span className="replay-phase" title="The match phase at this point of the recording">
          <Icon name="clock" size={13} />
          <span className="sr-only">Match phase: </span>
          <span className="replay-phase-text">
            {phaseTexts.map((t) => (
              <span key={t} className={t === phaseText ? 'on' : undefined} aria-hidden={t === phaseText ? undefined : true}>
                {t}
              </span>
            ))}
          </span>
        </span>
      )}
      <div className="replay-track">
        <input
          className="replay-scrub"
          type="range"
          min={0}
          max={Math.max(1, Math.round(replay.durationMs))}
          step={10}
          value={Math.round(pos)}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
          title="Drag to seek"
          aria-label="Replay position"
          aria-valuetext={`${formatDuration(pos, true)} of ${formatDuration(replay.durationMs, true)}${phaseText != null ? `, ${phaseText}` : ''}`}
        />
        {bands.length > 0 && <PhaseStrip bands={bands} durationS={durationS} />}
      </div>
      <span className="replay-name truncate" title={replay.name}>
        {baseName(replay.name)}
      </span>
      <button className="btn small replay-exit" onClick={() => st().exitReplay()} title="Stop replaying and reconnect to the robot">
        Exit replay
      </button>
    </div>
  );
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Width of `text` in CSS px in the font `font` (0 when there is no canvas). */
function textWidth(text: string, font: string): number {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return 0;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

/**
 * The match phases under the scrubber, lined up with the thumb's travel: a shaded band per phase, with its name where
 * the name fits inside the band (placed through `layoutMarkLabels`, the one label layout). Visual only: the phase at
 * the replay position is spoken through the scrubber's value text and shown as text beside the time.
 */
function PhaseStrip({ bands, durationS }: { bands: readonly PhaseBand[]; durationS: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [shown, setShown] = useState<readonly boolean[]>([]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !(width > 0) || !(durationS > 0)) {
      setShown([]);
      return;
    }
    const cs = getComputedStyle(el);
    const font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const pad = 6;
    const items = bands.map((b) => {
      const x1 = (b.start / durationS) * width;
      const x2 = (b.end / durationS) * width;
      const w = Math.ceil(textWidth(b.label, font)) + pad * 2;
      return { x: w <= x2 - x1 ? x1 + w / 2 : NaN, width: w };
    });
    const placed = layoutMarkLabels(items, { left: 0, right: width, rows: 1, gap: 0 });
    const next = placed.map((p) => p.shown);
    setShown((s) => (s.length === next.length && s.every((v, i) => v === next[i]) ? s : next));
  }, [bands, width, durationS]);
  const pct = (s: number) => `${Math.max(0, Math.min(100, (s / (durationS || 1)) * 100))}%`;
  return (
    <div ref={ref} className="replay-bands" aria-hidden>
      {bands.map((b, i) => (
        <span
          key={`${b.phase}-${b.start}`}
          className={`replay-band ${i % 2 ? 'alt' : ''}`}
          style={{ left: pct(b.start), width: `calc(${pct(b.end)} - ${pct(b.start)})` }}
          title={`${b.label}: ${formatDuration(b.start * 1000, true)} to ${formatDuration(b.end * 1000, true)}`}
        >
          {shown[i] && <span className="replay-band-label">{b.label}</span>}
        </span>
      ))}
    </div>
  );
}
