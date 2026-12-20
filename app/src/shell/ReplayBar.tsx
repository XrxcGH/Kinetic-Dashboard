// Replay transport bar, shown at the bottom of the main area while a recording is replayed: the scrubber across the
// top (the whole width, so a zoomed window and a range are easy to point at), then play / pause, speed, time, the zoom
// controls, the selected range, the recording name, and Exit replay.
// A recording of a practice match also shows its match phases (PRACTICE-MATCH-SPEC §4.9, item 7b plan S7b): shaded
// bands under the scrubber with their names where they fit, and the phase at the replay position as text beside the
// time, so the phases never rely on color alone.  The bands come from the recording's `practice` phase marks
// (`useReplayMarks`, set by the Logs page before the replay starts and cleared here when it ends).
// Range and zoom (item 8 plan S28, ROBOT3D-SPEC §3b, plan C4; one timeline for every page): the scrubber shows a window
// of the recording.  The wheel (or a trackpad pinch, which arrives as Ctrl + wheel) zooms around the pointer, the
// horizontal wheel or Shift + wheel pans, and the Zoom out, Zoom in, and Whole recording buttons do the same without a
// wheel.  Shift-drag selects a range, drawn as a band with its start, end, and length as text.  Follow playback (the
// live-lock) keeps the playhead in view while zoomed until the user pans or wheel-zooms away.  Keys on the scrubber
// (added to its own arrows, Page Up, Page Down, Home, and End): + and - zoom, 0 shows the whole recording, , and . pan,
// [ and ] set the range's ends at the playhead, and Escape clears the range.  The math is in shell/replayRange.ts; the
// window and range are published there for later steps (useReplayRange).  Nothing animates the zoom.
// Phase jumps (G47): when the replay has phases, Auto, TeleOp, and Endgame buttons jump to the start of that phase (the
// next one after the playhead, so a recording of several matches steps through them).  The phases come from
// `useReplayPhaseMarks` (field/3d/phaseSource.ts: practice marks, a Match/Phase entry, or the OpMode runs with the
// season timing).  On the 3D Field page the keys A, T, and E do the same, except while typing in a field or while the
// 3D view has the focus (there A and E move the camera); other pages keep their own letter keys (the keyboard
// gamepad, the Auto Builder's tools).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useRobot, type ReplayInfo } from '../robot/store';
import { clearReplayMarks, layoutMarkLabels, phaseAt, phaseBands, useReplayPhaseMarks, type PhaseBand } from '../robot/events';
import { JUMP_PHASES, nextJump, phaseJumps, phaseKeyOf, type JumpPhase } from '../field/3d/phaseSource';
import { getSeasonTiming } from '../lib/season';
import { useNav } from '../lib/nav';
import { formatDuration } from '../lib/format';
import { baseName } from '../lib/paths';
import { Icon } from '../components/icons';
import {
  followWindow,
  fullWindow,
  getReplaySelection,
  isFullWindow,
  panBy,
  panByFraction,
  rangeFromDrag,
  sameWindow,
  setRangeEnd,
  setReplaySelection,
  spanLimits,
  spanToPercent,
  subscribeReplaySelection,
  wheelZoomFactor,
  windowForRange,
  xToTime,
  zoomAt,
  ZOOM_STEP,
  type ReplaySelection,
  type TimeRange,
  type TimeWindow,
} from './replayRange.ts';
import './replayBar.css';

const SPEEDS = [0.25, 0.5, 1, 2, 4];
/** The phase chip's text before the first phase band and after the match ended. */
const PRE_MATCH = 'Pre-match';
const POST_MATCH = 'Post-match';
/** The follow toggle's two texts (both reserve their width, so the bar does not shift when it changes). */
const FOLLOW_ON = 'Following playback';
const FOLLOW_OFF = 'Follow playback';
/** The phase jump buttons: their text, the phase name in their tooltip, and their key. */
const JUMP_TEXT: Record<JumpPhase, { label: string; phase: string; key: string }> = {
  auto: { label: 'Auto', phase: 'AUTO', key: 'A' },
  teleop: { label: 'TeleOp', phase: 'TELEOP', key: 'T' },
  endgame: { label: 'Endgame', phase: 'ENDGAME', key: 'E' },
};
/** Pages where A, T, and E jump to a phase (other pages use letter keys of their own). */
const PHASE_KEY_PAGES: ReadonlySet<string> = new Set(['field3d']);
/** Half the scrubber thumb plus its border: the time axis starts and ends this far inside the track (px). */
const TRACK_INSET = 7;
/** A Shift-drag shorter than this (px) is a Shift-click: it seeks instead of selecting. */
const DRAG_MIN_PX = 4;

/**
 * The replay bar's visible window and selected range (null while no replay runs), for later steps (the 3D view's use
 * of the range is a later ROBOT3D step).  Nothing reads it yet.
 */
export function useReplayRange(): ReplaySelection | null {
  return useSyncExternalStore(subscribeReplaySelection, getReplaySelection, getReplaySelection);
}

export function ReplayBar() {
  const replay = useRobot((s) => (s.source === 'replay' ? s.replay : null));
  const replaying = replay != null;
  // the marks belong to the replay that just ended
  useEffect(() => {
    if (!replaying) clearReplayMarks();
  }, [replaying]);
  if (!replay) return null;
  return <ReplayBarInner key={`${replay.name}|${replay.durationMs}`} replay={replay} />;
}

/** "7.5 s" under a minute, else "1:02.5". */
function formatLength(ms: number): string {
  return ms < 60000 ? `${(Math.max(0, ms) / 1000).toFixed(1)} s` : formatDuration(ms, true);
}

function ReplayBarInner({ replay }: { replay: ReplayInfo }) {
  const [drag, setDrag] = useState<number | null>(null);
  const st = useRobot.getState;
  const pos = drag ?? replay.positionMs;
  const atEnd = !replay.playing && replay.positionMs >= replay.durationMs - 1;
  const marks = useReplayPhaseMarks();
  const durationMs = replay.durationMs;
  const durationS = durationMs / 1000;
  const bands = useMemo(() => phaseBands(marks, durationS), [marks, durationS]);
  const jumps = useMemo(() => phaseJumps(bands, getSeasonTiming()), [bands]);
  const keysHere = PHASE_KEY_PAGES.has(useNav((s) => s.page));
  // Every text the phase chip can show: it keeps the width of the longest, so the scrubber never shifts during a replay.
  const phaseTexts = useMemo(() => (bands.length ? Array.from(new Set([PRE_MATCH, ...bands.map((b) => b.label), POST_MATCH])) : []), [bands]);
  const phaseText = bands.length ? (phaseAt(bands, pos / 1000)?.label ?? (pos / 1000 < bands[0].start ? PRE_MATCH : POST_MATCH)) : null;

  // ---- the visible window, the follow lock, and the selected range
  const [view, setView] = useState<TimeWindow>(() => fullWindow(durationMs));
  const [follow, setFollow] = useState(true);
  const [range, setRange] = useState<TimeRange | null>(null);
  /** A Shift-drag in progress: its start and current time, where the pointer went down (px), and whether it moved. */
  const [sel, setSel] = useState<{ a: number; b: number; x0: number; moved: boolean } | null>(null);
  // While following (and not scrubbing) the window pages with the playhead; that page is kept as the new window.
  const shown = follow && drag == null ? followWindow(view, replay.positionMs, durationMs) : view;
  const zoomed = !isFullWindow(shown, durationMs);
  const minSpan = spanLimits(durationMs).lo;
  useEffect(() => {
    if (!sameWindow(shown, view)) setView(shown);
  }, [shown, view]);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const posRef = useRef(pos);
  posRef.current = pos;

  // Publish the window and range for later steps; cleared when the replay ends.
  const { t0: viewT0, t1: viewT1 } = shown;
  useEffect(() => {
    setReplaySelection({ view: { t0: viewT0, t1: viewT1 }, range, durationMs });
  }, [viewT0, viewT1, range, durationMs]);
  useEffect(() => () => setReplaySelection(null), []);

  const scrubRef = useRef<HTMLInputElement>(null);
  /** Sets the window; a window that shows the whole recording turns follow back on (there is nothing to follow). */
  const applyView = useCallback(
    (next: TimeWindow, unlock: boolean) => {
      // a pan or zoom stopped by the recording's end changes nothing, so it keeps following
      const moved = !sameWindow(next, shownRef.current);
      const whole = isFullWindow(next, durationMs);
      setView(next);
      if (whole) setFollow(true);
      else if (unlock && moved) setFollow(false);
      // A zoom button that this disables would drop the keyboard focus to the page: keep it on the scrubber instead.
      // The whole recording disables Zoom out, Whole recording, and Follow; the shortest span disables Zoom in.
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest('.replay-zoom')) {
        const zoomIn = active.getAttribute('aria-label') === 'Zoom in';
        const atMin = next.t1 - next.t0 <= minSpan + 0.5;
        if ((whole && !zoomIn) || (atMin && zoomIn)) scrubRef.current?.focus();
      }
    },
    [durationMs, minSpan],
  );
  /** Zoom from the buttons and keys: around the playhead when it is in view (follow kept), else around the middle. */
  const zoomStep = useCallback(
    (inward: boolean) => {
      const w = shownRef.current;
      const p = posRef.current;
      const anchor = p >= w.t0 && p <= w.t1 ? p : (w.t0 + w.t1) / 2;
      applyView(zoomAt(w, anchor, inward ? 1 / ZOOM_STEP : ZOOM_STEP, durationMs), false);
    },
    [applyView, durationMs],
  );
  const showWhole = useCallback(() => applyView(fullWindow(durationMs), false), [applyView, durationMs]);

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

  // A, T, and E jump to AUTO, TELEOP, and ENDGAME (see the file comment for where they act).
  const jumpTo = useCallback(
    (phase: JumpPhase) => {
      const r = st().replay;
      const t = nextJump(jumps[phase], (r?.positionMs ?? 0) / 1000);
      if (t != null) st().replaySeek(Math.round(t * 1000));
    },
    [jumps, st],
  );
  useEffect(() => {
    if (!keysHere || !bands.length) return;
    const onKey = (e: KeyboardEvent) => {
      const phase = phaseKeyOf(e);
      if (!phase || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest?.('.f3-canvas, [role="dialog"]'))) return;
      e.preventDefault();
      jumpTo(phase);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keysHere, bands.length, jumpTo]);

  const commit = () => {
    if (drag != null) {
      st().replaySeek(drag);
      setDrag(null);
    }
  };

  // ---- pointer: the time axis of the track (inset by half the thumb, like the phase bands)
  const trackRef = useRef<HTMLDivElement>(null);
  const timeAt = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return shownRef.current.t0;
    const r = el.getBoundingClientRect();
    return xToTime(clientX - r.left - TRACK_INSET, shownRef.current, r.width - TRACK_INSET * 2);
  };
  const timeAtRef = useRef(timeAt);
  timeAtRef.current = timeAt;

  // The wheel zooms around the pointer (a trackpad pinch is Ctrl + wheel); the horizontal wheel or Shift + wheel pans.
  // A native listener, because React's wheel listener is passive and could not stop the page from scrolling or zooming.
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const w = shownRef.current;
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (horizontal || (e.shiftKey && !e.ctrlKey)) {
        const px = horizontal ? e.deltaX : e.deltaY;
        if (!px) return;
        e.preventDefault();
        const width = Math.max(1, el.getBoundingClientRect().width - TRACK_INSET * 2);
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? width : 1;
        applyView(panBy(w, ((px * unit) / width) * (w.t1 - w.t0), durationMs), true);
        return;
      }
      if (!e.deltaY) return;
      e.preventDefault();
      const factor = wheelZoomFactor(e.deltaY, e.deltaMode, window.innerHeight);
      applyView(zoomAt(w, timeAtRef.current(e.clientX), factor, durationMs), true);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyView, durationMs]);

  // Shift-drag selects a range; it runs in the capture phase so the scrubber under it does not move.
  const onPointerDownCapture = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const t = timeAt(e.clientX);
    setSel({ a: t, b: t, x0: e.clientX, moved: false });
  };
  const onMouseDownCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.shiftKey && e.button === 0) e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!sel) return;
    const moved = sel.moved || Math.abs(e.clientX - sel.x0) >= DRAG_MIN_PX;
    setSel({ ...sel, b: timeAt(e.clientX), moved });
  };
  const endSelect = (e: ReactPointerEvent<HTMLDivElement>, cancel: boolean) => {
    if (!sel) return;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setSel(null);
    if (cancel) return;
    if (sel.moved) setRange(rangeFromDrag(sel.a, timeAt(e.clientX), durationMs));
    else st().replaySeek(sel.a); // a Shift-click seeks, like a click
  };

  // Keys added on the scrubber (its own arrows, Page Up, Page Down, Home, and End are unchanged).
  const onScrubKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const p = drag ?? replay.positionMs;
    let handled = true;
    switch (e.key) {
      case '+':
      case '=':
        zoomStep(true);
        break;
      case '-':
      case '_':
        zoomStep(false);
        break;
      case '0':
        showWhole();
        break;
      case ',':
      case '<':
        applyView(panByFraction(shown, -0.25, durationMs), true);
        break;
      case '.':
      case '>':
        applyView(panByFraction(shown, 0.25, durationMs), true);
        break;
      case '[':
        setRange((r) => setRangeEnd(r, 'start', p, durationMs));
        break;
      case ']':
        setRange((r) => setRangeEnd(r, 'end', p, durationMs));
        break;
      case 'Escape':
        if (range) setRange(null);
        else handled = false;
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // The scrubber covers the visible window; a playhead outside it parks the thumb at that edge, drawn hidden.
  const scrubMin = Math.round(shown.t0);
  const scrubMax = Math.max(scrubMin + 1, Math.round(shown.t1));
  const offSide = pos < shown.t0 - 0.5 ? 'off-left' : pos > shown.t1 + 0.5 ? 'off-right' : '';
  const shownRange = sel?.moved ? rangeFromDrag(sel.a, sel.b, durationMs) : range;
  const rangeBox = shownRange ? spanToPercent(shownRange.start, shownRange.end, shown) : null;
  const wholeLabel = formatDuration(durationMs, true);
  const keysId = useId();

  return (
    <div className="replay-bar slide-up" role="group" aria-label="Replay controls">
      <div
        ref={trackRef}
        className={`replay-track${sel ? ' selecting' : ''}`}
        onPointerDownCapture={onPointerDownCapture}
        onMouseDownCapture={onMouseDownCapture}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endSelect(e, false)}
        onPointerCancel={(e) => endSelect(e, true)}
      >
        <div className="replay-scrub-row">
          <input
            ref={scrubRef}
            className={`replay-scrub${offSide ? ` ${offSide}` : ''}`}
            type="range"
            min={scrubMin}
            max={scrubMax}
            step={10}
            value={Math.round(Math.max(scrubMin, Math.min(scrubMax, pos)))}
            onChange={(e) => setDrag(Number(e.target.value))}
            onPointerUp={commit}
            onKeyUp={commit}
            onKeyDown={onScrubKeyDown}
            onBlur={commit}
            title="Drag to seek. Shift-drag to select a range, and use the wheel to zoom."
            aria-label="Replay position"
            aria-describedby={keysId}
            aria-valuetext={`${formatDuration(pos, true)} of ${wholeLabel}${phaseText != null ? `, ${phaseText}` : ''}`}
          />
          <span id={keysId} className="sr-only">
            Shift-drag selects a range. Keys: plus and minus zoom, 0 shows the whole recording, comma and period move the view,
            the left and right brackets set the range at the playhead, and Escape clears it.
          </span>
          {rangeBox && (
            <div className="replay-range-layer" aria-hidden>
              <span className="replay-range-band" style={{ left: `${rangeBox.left}%`, width: `${rangeBox.width}%` }} />
            </div>
          )}
        </div>
        {bands.length > 0 && <PhaseStrip bands={bands} view={shown} />}
        {zoomed && (
          <div className="replay-axis">
            <span className="mono replay-axis-end">
              {offSide === 'off-left' && (
                <span className="replay-off" title="The playhead is before the part shown">
                  <Icon name="arrowLeft" size={11} />
                  <span className="sr-only">Playhead before the part shown, </span>
                </span>
              )}
              {formatDuration(shown.t0, true)}
            </span>
            <span className="replay-axis-mid truncate">{`${formatLength(shown.t1 - shown.t0)} of ${wholeLabel} shown`}</span>
            <span className="mono replay-axis-end">
              {formatDuration(shown.t1, true)}
              {offSide === 'off-right' && (
                <span className="replay-off" title="The playhead is after the part shown">
                  <span className="sr-only">, playhead after the part shown</span>
                  <Icon name="arrowRight" size={11} />
                </span>
              )}
            </span>
          </div>
        )}
      </div>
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
        {formatDuration(pos, true)} <span className="muted">/ {wholeLabel}</span>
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
      {bands.length > 0 && (
        <div className="seg replay-jumps" role="group" aria-label="Jump to a match phase">
          {JUMP_PHASES.map((p) => {
            const j = JUMP_TEXT[p];
            const none = !jumps[p].length;
            return (
              <button
                key={p}
                type="button"
                disabled={none}
                aria-keyshortcuts={keysHere && !none ? j.key : undefined}
                title={none ? `This recording has no ${j.phase}` : `Jump to the start of ${j.phase}${keysHere ? ` (${j.key})` : ''}`}
                onClick={() => jumpTo(p)}
              >
                {j.label}
              </button>
            );
          })}
        </div>
      )}
      <div className="replay-zoom" role="group" aria-label="Zoom">
        <button type="button" className="btn icon small" onClick={() => zoomStep(false)} disabled={!zoomed} title="Zoom out (-)" aria-label="Zoom out">
          <Icon name="minus" size={14} />
        </button>
        <button
          type="button"
          className="btn icon small"
          onClick={() => zoomStep(true)}
          disabled={shown.t1 - shown.t0 <= minSpan + 0.5}
          title="Zoom in (+)"
          aria-label="Zoom in"
        >
          <Icon name="plus" size={14} />
        </button>
        <button type="button" className="btn small" onClick={showWhole} disabled={!zoomed} title="Show the whole recording (0)">
          Whole recording
        </button>
        <button
          type="button"
          className={`btn small replay-follow${follow ? ' on' : ''}`}
          onClick={() => setFollow((f) => !f)}
          disabled={!zoomed}
          aria-pressed={follow}
          title={follow ? 'The view moves with the playhead. Select to stop following.' : 'Move the view with the playhead again'}
        >
          <Icon name={follow ? 'check' : 'arrowRight'} size={13} />
          <span className="replay-follow-text">
            <span className={follow ? 'on' : undefined} aria-hidden={follow ? undefined : true}>
              {FOLLOW_ON}
            </span>
            <span className={follow ? undefined : 'on'} aria-hidden={follow ? true : undefined}>
              {FOLLOW_OFF}
            </span>
          </span>
        </button>
      </div>
      {range && (
        <span className="replay-range" role="group" aria-label="Selected range">
          <span className="replay-range-text">
            Range <span className="mono">{formatDuration(range.start, true)}</span> to <span className="mono">{formatDuration(range.end, true)}</span>
            <span className="muted"> ({formatLength(range.end - range.start)})</span>
          </span>
          <button type="button" className="btn small ghost" onClick={() => applyView(windowForRange(range, durationMs), true)} title="Zoom the bar to the selected range">
            Zoom to range
          </button>
          <button type="button" className="btn icon small ghost" onClick={() => setRange(null)} title="Clear the range (Escape)" aria-label="Clear range">
            <Icon name="x" size={13} />
          </button>
        </span>
      )}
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
 * The match phases under the scrubber, lined up with the thumb's travel and with the visible window (zoomed bands are
 * clipped to the strip): a shaded band per phase, with its name where the name fits inside the visible part of the
 * band (placed through `layoutMarkLabels`, the one label layout). Visual only: the phase at the replay position is
 * spoken through the scrubber's value text and shown as text beside the time.
 */
function PhaseStrip({ bands, view }: { bands: readonly PhaseBand[]; view: TimeWindow }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [shown, setShown] = useState<readonly boolean[]>([]);
  const { t0, t1 } = view;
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
    if (!el || !(width > 0) || !(t1 > t0)) {
      setShown([]);
      return;
    }
    const cs = getComputedStyle(el);
    const font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const pad = 6;
    const items = bands.map((b) => {
      const box = spanToPercent(b.start * 1000, b.end * 1000, { t0, t1 });
      if (!box) return { x: NaN, width: 0 };
      const x1 = (box.left / 100) * width;
      const x2 = ((box.left + box.width) / 100) * width;
      const w = Math.ceil(textWidth(b.label, font)) + pad * 2;
      return { x: w <= x2 - x1 ? x1 + w / 2 : NaN, width: w };
    });
    const placed = layoutMarkLabels(items, { left: 0, right: width, rows: 1, gap: 0 });
    const next = placed.map((p) => p.shown);
    setShown((s) => (s.length === next.length && s.every((v, i) => v === next[i]) ? s : next));
  }, [bands, width, t0, t1]);
  return (
    <div ref={ref} className="replay-bands" aria-hidden>
      {bands.map((b, i) => {
        const box = spanToPercent(b.start * 1000, b.end * 1000, { t0, t1 });
        if (!box) return null;
        // a band that starts before the window has no start edge (it continues off the strip)
        const cut = b.start * 1000 < t0;
        return (
          <span
            key={`${b.phase}-${b.start}`}
            className={`replay-band${i % 2 ? ' alt' : ''}${cut ? ' cut' : ''}`}
            style={{ left: `${box.left}%`, width: `${box.width}%` }}
            title={`${b.label}: ${formatDuration(b.start * 1000, true)} to ${formatDuration(b.end * 1000, true)}`}
          >
            {shown[i] && <span className="replay-band-label">{b.label}</span>}
          </span>
        );
      })}
    </div>
  );
}
