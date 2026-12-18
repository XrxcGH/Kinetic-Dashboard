// The Kinetic mark and the Kinetic loader (geometry and motion: ./markGeometry.ts).
//
//   <KineticMark size={20} />                 the still mark in currentColor (decorative unless `label`); `tight`
//                                             crops the box to the mark (title bar, About), sized by CSS
//   <KineticLoader size={16} />               20 px and under: the small loader, the CSS .spinner (the trace draws in
//                                             from the dot, holds, and draws in again; theme.css)
//   <KineticLoader size={32} done={ok} />     larger: the full animation (draw-in, the overshoot swinging while
//                                             waiting, then settling onto the logo once `done`, and holding still)
//
// Reduced motion: no drawing or swinging; the still mark at 45% while waiting and 100% when done.  The full loader
// asks for frames only while it is on screen and moving (one shared frame loop, ./loaderTicker.ts), and stops cleanly
// on unmount.
//
// The full loader waits LOADER_DELAY_MS (300 ms) before it shows, holding its box, so a short load never flashes a
// half-drawn trace and nothing moves when it appears; it then fades in and draws in from the dot.  Work that finished
// during the wait (`done`) shows the settled logo at once.  The small loader shows at once.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { LOADER_DELAY_MS, MARK_SQUARE_VIEWBOX, MARK_TIGHT_VIEWBOX, MARK_DOT, MARK_JOINS_PATH, MARK_PATH, MARK_STROKE, SMALL_LOADER_MAX_PX, loaderFrame, loaderStart, loaderStep } from './markGeometry';
import { createRevealGate, createTicker, type Ticker } from './loaderTicker';

const VIEWBOX = MARK_SQUARE_VIEWBOX;

function a11y(label?: string) {
  return label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const };
}

/** The still mark, drawn in currentColor. */
export function KineticMark({ size, className, label, tight }: { size?: number; className?: string; label?: string; tight?: boolean }) {
  return (
    <svg className={className ? `kmark ${className}` : 'kmark'} width={size} height={size} viewBox={tight ? MARK_TIGHT_VIEWBOX : VIEWBOX} focusable="false" {...a11y(label)}>
      <path d={MARK_PATH} fill="none" stroke="currentColor" strokeWidth={MARK_STROKE} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r} fill="currentColor" />
      <path d={MARK_JOINS_PATH} fill="currentColor" />
    </svg>
  );
}

let shared: Ticker | null = null;
function ticker(): Ticker {
  shared ??= createTicker(
    (cb) => window.requestAnimationFrame(cb),
    (id) => window.cancelAnimationFrame(id),
    () => performance.now(),
  );
  return shared;
}

export interface KineticLoaderProps {
  /** px; 20 and under is the small loader. */
  size?: number;
  /** The work finished (connected, loaded): the full loader settles onto the logo and holds. */
  done?: boolean;
  className?: string;
  /** Spoken name; without it the loader is decorative (the text next to it says what is happening). */
  label?: string;
  /** Full loader only: ms before it shows (default LOADER_DELAY_MS; 0 = at once).  Read when it mounts. */
  delayMs?: number;
}

export function KineticLoader({ size = 24, done = false, className, label, delayMs = LOADER_DELAY_MS }: KineticLoaderProps) {
  if (size <= SMALL_LOADER_MAX_PX) {
    // Done: the still mark, cropped like the loader's mask so it does not change size.
    if (done) return <KineticMark size={size} className={className} label={label} tight />;
    return (
      <span
        className={className ? `spinner ${className}` : 'spinner'}
        style={size === 14 ? undefined : { width: size, height: size }}
        {...(label ? { role: 'status', 'aria-label': label } : { 'aria-hidden': true })}
      />
    );
  }
  return <FullLoader size={size} done={done} className={className} label={label} delayMs={delayMs} />;
}

/** The fade as the full loader shows after its wait (ms); none with reduced motion. */
const SHOW_FADE_MS = 160;

function FullLoader({
  size,
  done,
  className,
  label,
  delayMs,
}: Required<Pick<KineticLoaderProps, 'size' | 'done' | 'delayMs'>> & Pick<KineticLoaderProps, 'className' | 'label'>) {
  const svgRef = useRef<SVGSVGElement>(null);
  const traceRef = useRef<SVGPathElement>(null);
  const joinsRef = useRef<SVGPathElement>(null);
  const doneRef = useRef(done);
  doneRef.current = done;
  const kickRef = useRef<() => void>(() => undefined);
  const delayRef = useRef(delayMs);

  // A layout effect: the first frame is drawn before the browser paints, so the full logo never flashes first.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    const trace = traceRef.current;
    const joins = joinsRef.current;
    if (!svg || !trace || !joins) return;
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let state = loaderStart();
    let visible = true;
    let stop: (() => void) | null = null;
    let alive = true;

    // The wait: hidden, holding its box.  Then it starts from the draw-in (or settled, when the work is done).
    const gate = createRevealGate(
      delayRef.current,
      () => {
        if (!alive) return;
        svg.style.visibility = '';
        state = doneRef.current ? { ...loaderStart(), e: 0, reveal: 1, settled: true } : loaderStart();
        if (!mq?.matches) svg.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: SHOW_FADE_MS, easing: 'ease-out' });
        kick();
      },
      (fn, ms) => window.setTimeout(fn, ms),
      (id) => window.clearTimeout(id),
    );
    if (!gate.shown()) svg.style.visibility = 'hidden';

    const draw = (): boolean => {
      const f = loaderFrame(state, { reduced: !!mq?.matches, done: doneRef.current });
      trace.setAttribute('d', f.d);
      trace.style.strokeDasharray = f.reveal >= 1 ? '' : `${f.reveal} 2`;
      joins.setAttribute('d', f.joins);
      svg.style.opacity = f.opacity >= 1 ? '' : String(f.opacity);
      return f.still;
    };
    const frame = (dt: number): boolean => {
      state = loaderStep(state, dt, doneRef.current);
      const moving = !draw();
      if (!moving) stop = null;
      return moving;
    };
    const kick = () => {
      if (!alive) return;
      if (!gate.shown()) {
        // Still in its wait: nothing to draw, unless the work already finished (then the settled logo, at once).
        if (doneRef.current) gate.showNow();
        return;
      }
      // Waiting again after it settled (a reconnect): start over from the draw-in.
      if (!doneRef.current && state.settled) state = loaderStart();
      const still = draw();
      if (!still && visible && !stop) stop = ticker().add(frame);
      else if ((still || !visible) && stop) {
        stop();
        stop = null;
      }
    };
    kickRef.current = kick;

    const io =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => {
            visible = entries.some((e) => e.isIntersecting);
            kick();
          })
        : null;
    io?.observe(svg);
    mq?.addEventListener?.('change', kick);
    kick();
    return () => {
      alive = false;
      gate.dispose();
      io?.disconnect();
      mq?.removeEventListener?.('change', kick);
      stop?.();
      stop = null;
      kickRef.current = () => undefined;
    };
  }, []);

  // Done (or waiting again): the running loop picks it up; a stopped one (reduced motion, settled) redraws.
  useEffect(() => {
    kickRef.current();
  }, [done]);

  // Labeled, it is a status (like the small loader), not a picture.
  return (
    <svg
      ref={svgRef}
      className={className ? `kloader ${className}` : 'kloader'}
      width={size}
      height={size}
      viewBox={VIEWBOX}
      focusable="false"
      {...(label ? { role: 'status', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path ref={traceRef} d={MARK_PATH} pathLength={1} fill="none" stroke="currentColor" strokeWidth={MARK_STROKE} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r} fill="currentColor" />
      <path ref={joinsRef} d="" fill="currentColor" />
    </svg>
  );
}
