// Color tuner (VISION-TOOLS-SPEC V23; item 7c plan S30): a Vision tool dialog for color-threshold vision code.  Pick a
// robot camera's stream, click the picture to pick colors, and the tuner sets the min and max bounds (HSV with hue 0 to
// 180 on OpenCV's scale, or YCrCb; red's hues wrap around 0, so it offers two ranges), draw the region of interest on
// the picture, and send the bounds and the region to the tunables the robot publishes (a Scalar or a double[3] for a
// bound; a Rect, x, y, width, and height in pixels, or a unity-center double[4], y up, for the region).  Writes go
// through the robot store's tune() (the Tunables page's path); a value the robot refuses (a wrong length) shows the
// robot's message.  The mask preview is computed here on the JPEG stream (lib/visionColor.ts) and says it is an
// approximation.  The simulator started with --sim-camera has the "Webcam" camera and Sim/Color.lower, upper, and roi.
//
// The UI audit fills the dialog with a made-up picture and made-up tunables through window.__kineticColorTunerSeed (dev
// builds, registered only while globalThis.__kineticAudit is set): its writes change the made-up tunables only, and
// nothing is sent to a robot.
//
// One person (SOLO-TESTING-SPEC §4.7): "Freeze in 3 s" beside Freeze counts down (useCountdown: ticks, and any key or
// click cancels it) and freezes the picture at 0, so the person can hold the sample in front of the camera.  The run view
// (RunOverlay) is a band at the top, so the picture stays in view while they aim; while it is open, Esc cancels it
// instead of closing the dialog.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import type { CameraInfo, TunableField } from '@shared/protocol';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/icons';
import { Callout } from '../../components/pageKit';
import { notify } from '../../components/toast';
import { useLiveTuningLocked } from '../../components/tunables/TunableEditor';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { robotFiles } from '../../robot/files';
import { cameraCandidates, useRobotCameras } from '../../widgets/special/CameraWidget';
import { listText } from '../../lib/text';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { useCountdown } from '../../tuning/useCountdown';
import { RunOverlay } from '../../tuning/RunOverlay';
import { CANCELLED_TEXT, REFUSE_FOCUS, startFocusOk, type RunViewState } from '../../tuning/runModel';
import {
  CHANNELS,
  DEFAULT_MARGIN,
  arrayLength,
  boundCandidates,
  boundFromValue,
  boundToValue,
  boundsFromPicks,
  channelMax,
  closeMask,
  convert,
  maskCount,
  maskFromImage,
  openMask,
  pickPatch,
  rectFromCorners,
  roiCandidates,
  roiFromPixels,
  roiKindOf,
  roiToPixels,
  scaleRect,
  shownToImage,
  type ColorRange,
  type ColorSpace,
  type PixelRect,
  type RgbaImage,
  type Triple,
} from '../../lib/visionColor';
import './vision.css';
import './colorTuner.css';

/** "Freeze in 3 s": the countdown before the picture freezes (SOLO-TESTING-SPEC §4.7). */
export const FREEZE_COUNTDOWN_S = 3;
/** The ended run view closes by itself after this long (any key or click closes it sooner). */
const FREEZE_LINGER_MS = 2500;
const FREEZE_TITLE = 'Freeze the picture';
const FREEZE_INSTRUCTION = 'Hold the sample in front of the camera.';
const FREEZE_DONE = 'The picture is frozen. Pick colors from it.';
const FREEZE_CANCELLED = 'The picture was not frozen.';

/** The Vision page's Tools entry, without `open` (tools.ts adds `open: openColorTuner`). */
export const COLOR_TUNER_TOOL = {
  id: 'colorTuner',
  label: 'Color tuner',
  hint: 'Pick a color and send its bounds.',
} as const;

/** The audit's made-up picture, tunables, and picks (see the seed at the end). */
interface ColorTunerSeed {
  frame: RgbaImage;
  fields: TunableField[];
  picks: { x: number; y: number }[];
  roi: PixelRect;
}

// ------------------------------------------------------------------------------------------------ host

const useColorTunerHost = create<{ open: boolean; seed: ColorTunerSeed | null; key: number }>(() => ({ open: false, seed: null, key: 0 }));
let hostRoot: Root | null = null;

function ColorTunerHost() {
  const { open, seed, key } = useColorTunerHost();
  return open ? <ColorTuner key={key} seed={seed} onClose={() => useColorTunerHost.setState({ open: false, seed: null })} /> : null;
}

function mountHost() {
  if (hostRoot) return;
  const el = document.createElement('div');
  el.dataset.host = 'color-tuner';
  document.body.appendChild(el);
  hostRoot = createRoot(el);
  hostRoot.render(<ColorTunerHost />);
}

/** Opens the color tuner (a dialog). The first call mounts its own small host under document.body. */
export function openColorTuner(): void {
  mountHost();
  useColorTunerHost.setState((s) => ({ open: true, seed: null, key: s.key + 1 }));
}

// ------------------------------------------------------------------------------------------------ stream frames

const FRAME_MS = 250;
const WORK_WIDTH = 480;
const STREAM_WAIT_MS = 6000;
const MAX_PICKS = 40;
const CORS_MESSAGE = 'The camera server does not allow the app to read its picture (no CORS header), so the tuner cannot pick colors or show the mask.';

/**
 * The camera stream's latest picture as pixels, about 4 times a second (at most 480 px wide): a hidden <img> on the
 * stream (CORS, like the frame library), drawn on a canvas.  Keeps the last picture while `frozen`.  `natural` is the
 * stream's own size (before the 480 px scaling), the robot's image size when the robot does not publish one.
 */
function useStreamFrame(url: string | null, camera: string, frozen: boolean): { frame: ImageData | null; natural: { w: number; h: number } | null; problem: string | null } {
  const [frame, setFrame] = useState<ImageData | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;
  useEffect(() => {
    setFrame(null);
    setNatural(null);
    setProblem(null);
    if (!url) return;
    const img = document.createElement('img');
    img.crossOrigin = 'anonymous';
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    img.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(img);
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const started = Date.now();
    let seen = false;
    img.onerror = () => setProblem(`${camera} did not answer, or its camera server does not allow the app to read its picture.`);
    img.src = `${url}${url.includes('?') ? '&' : '?'}k=${Date.now()}`;
    const id = window.setInterval(() => {
      if (!ctx) return;
      if (!img.naturalWidth) {
        if (!seen && Date.now() - started > STREAM_WAIT_MS) setProblem(`No picture from ${camera} yet.`);
        return;
      }
      seen = true;
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      setNatural((n) => (n && n.w === nw && n.h === nh ? n : { w: nw, h: nh }));
      if (frozenRef.current) return;
      const s = Math.min(1, WORK_WIDTH / img.naturalWidth);
      const w = Math.max(1, Math.round(img.naturalWidth * s));
      const h = Math.max(1, Math.round(img.naturalHeight * s));
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      ctx.drawImage(img, 0, 0, w, h);
      try {
        setFrame(ctx.getImageData(0, 0, w, h));
        setProblem(null);
      } catch {
        window.clearInterval(id);
        setProblem(CORS_MESSAGE);
      }
    }, FRAME_MS);
    return () => {
      window.clearInterval(id);
      img.onerror = null;
      img.removeAttribute('src');
      img.remove();
    };
  }, [url, camera]);
  return { frame, natural, problem };
}

// ------------------------------------------------------------------------------------------------ helpers

type Cleanup = 'none' | 'open' | 'close' | 'both';
type Mode = 'pick' | 'region';
const MODES: readonly Mode[] = ['pick', 'region'];
const SPACES: readonly ColorSpace[] = ['HSV', 'YCrCb'];
interface Pick {
  x: number;
  y: number;
  rgb: Triple[];
}
interface Binding {
  lower: [string, string];
  upper: [string, string];
  roi: string;
}

const FULL_RANGE = (space: ColorSpace): ColorRange => ({ lower: [0, 0, 0], upper: [channelMax(space, 0), 255, 255] });
const INT_ARRAY = /^(int|long|short|byte)\[\]$/;
const valuesText = (v: unknown) => (Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? String(Math.round(x * 1000) / 1000) : String(x))).join(', ') : '');

/** "Sim/Color.lower (double[3])": the tunable's id and its type with its length. */
function fieldOption(f: TunableField): string {
  const n = arrayLength(f);
  return `${f.id} (${f.type.replace('[]', `[${n}]`)})`;
}

/** The first candidate whose id ends with one of the words (after a dot, slash, or underscore), or ''. */
function guessField(list: TunableField[], re: RegExp, not: string[] = []): string {
  return list.find((f) => re.test(f.id) && !not.includes(f.id))?.id ?? '';
}

/** A number box that keeps its own text while typing; a whole number from min to max is applied as it is typed. */
export function ChannelBox({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange(v: number): void }) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);
  const n = Number(text);
  const ok = text.trim() !== '' && Number.isFinite(n) && n >= min && n <= max;
  return (
    <input
      className="input small mono vp-ct-num"
      inputMode="numeric"
      value={text}
      aria-label={label}
      aria-invalid={ok ? undefined : true}
      title={`${min} to ${max}`}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        setText(String(value));
      }}
      onChange={(e) => {
        setText(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= min && v <= max) onChange(Math.round(v));
      }}
    />
  );
}

// ------------------------------------------------------------------------------------------------ dialog

function ColorTuner({ onClose, seed }: { onClose(): void; seed: ColorTunerSeed | null }) {
  const uid = useId();
  // the robot
  const connected = useRobot((s) => s.status === 'connected');
  const replay = useRobot((s) => s.source === 'replay');
  const blocked = useRobot(robotRequestsBlocked);
  const locked = useLiveTuningLocked();
  const cameras = useRobotCameras(connected && !replay && !blocked && !seed);
  const ordered = useMemo(() => cameraCandidates(cameras, undefined), [cameras]);
  const [camPick, setCamPick] = useState('');
  const cam: CameraInfo | undefined = ordered.find((c) => c.name === camPick) ?? ordered[0];
  const robotGroups = useRobot((s) => s.tunables);
  const [seedFields, setSeedFields] = useState<TunableField[]>(() => seed?.fields ?? []);
  const fields = useMemo(() => (seed ? seedFields : robotGroups.flatMap((g) => g.fields)), [seed, seedFields, robotGroups]);
  const bounds = useMemo(() => boundCandidates(fields), [fields]);
  const rois = useMemo(() => roiCandidates(fields), [fields]);
  const byId = useMemo(() => new Map(fields.map((f) => [f.id, f])), [fields]);

  // the picture
  const [frozen, setFrozen] = useState(false);
  const live = !seed && connected && !replay && !blocked && !!cam;

  // "Freeze in 3 s": a countdown, then the picture freezes (nothing is sent to the robot).
  const freezeCd = useCountdown();
  const [freezeView, setFreezeView] = useState<{ state: RunViewState; reason: string | null } | null>(null);
  const freezeRef = useRef({ live, frozen, view: freezeView });
  freezeRef.current = { live, frozen, view: freezeView };
  const freezeKey = useRef<string | null>(null);
  const freezeGate = (): string | null => {
    if (!freezeRef.current.live) return 'The camera stream is not available.';
    if (freezeRef.current.frozen) return 'The picture is already frozen.';
    if (typeof document !== 'undefined' && !startFocusOk(document)) return REFUSE_FOCUS;
    return null;
  };
  const startFreeze = (startKey: string | null) => {
    if (freezeRef.current.view || frozen || !live) return;
    setFreezeView({ state: 'counting', reason: null });
    freezeCd.start({
      seconds: FREEZE_COUNTDOWN_S,
      gate: freezeGate,
      label: FREEZE_TITLE,
      instruction: FREEZE_INSTRUCTION,
      startKey,
      onFire: () => {
        setFrozen(true);
        setFreezeView({ state: 'done', reason: FREEZE_DONE });
        setSaid('Picture frozen.');
      },
    });
  };
  const dismissFreeze = () => {
    if (freezeCd.state === 'counting') freezeCd.cancel();
    setFreezeView(null);
    freezeCd.reset();
  };
  useEffect(() => {
    if (freezeCd.state !== 'cancelled') return;
    setFreezeView((v) => (v ? { state: 'cancelled', reason: !freezeCd.reason || freezeCd.reason === CANCELLED_TEXT ? FREEZE_CANCELLED : freezeCd.reason } : v));
  }, [freezeCd.state, freezeCd.reason]);
  const freezeEnded = !!freezeView && freezeView.state !== 'counting';
  useEffect(() => {
    if (!freezeEnded) return;
    const h = setTimeout(() => {
      setFreezeView(null);
      freezeCd.reset();
    }, FREEZE_LINGER_MS);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freezeEnded]);
  /** While the run view is open, Esc belongs to it (it cancels the countdown or closes the view), not to the dialog. */
  const closeDialog = () => {
    if (freezeRef.current.view) return;
    onClose();
  };
  const stream = useStreamFrame(live && cam ? robotFiles().cameraProxy(cam.url) : null, cam?.name ?? '', frozen);
  const seedFrame = useMemo(() => (seed ? new ImageData(new Uint8ClampedArray(seed.frame.data), seed.frame.width, seed.frame.height) : null), [seed]);
  const frame: ImageData | null = seedFrame ?? stream.frame;
  const fw = frame?.width ?? 0;
  const fh = frame?.height ?? 0;
  // the robot's image size (KineticVision's <camera>/imageW and imageH) for a Rect in pixels; else the stream's own size
  // (not the scaled working picture); else the made-up picture's
  const imgW = useRobot((s) => (cam ? s.values[`${cam.name}/imageW`] : undefined));
  const imgH = useRobot((s) => (cam ? s.values[`${cam.name}/imageH`] : undefined));
  const robotW = !seed && typeof imgW === 'number' && imgW > 0 ? imgW : (stream.natural?.w ?? (fw || 640));
  const robotH = !seed && typeof imgH === 'number' && imgH > 0 ? imgH : (stream.natural?.h ?? (fh || 480));

  // the bounds
  const [space, setSpace] = useState<ColorSpace>('HSV');
  const [ranges, setRanges] = useState<ColorRange[]>(() => [FULL_RANGE('HSV')]);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [marginScale, setMarginScale] = useState('1');
  const margin = useMemo(() => DEFAULT_MARGIN[space].map((m) => Math.round(m * Number(marginScale))) as Triple, [space, marginScale]);
  const [cleanup, setCleanup] = useState<Cleanup>('none');
  // the region of interest, in the robot's image pixels (null = the whole picture)
  const [roi, setRoi] = useState<PixelRect | null>(null);
  const [mode, setMode] = useState<Mode>('pick');
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [corner, setCorner] = useState<{ x: number; y: number } | null>(null);
  const [bind, setBind] = useState<Binding>({ lower: ['', ''], upper: ['', ''], roi: '' });
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: string[]; refused: string[] } | null>(null);
  const [said, setSaid] = useState('');
  const two = space === 'HSV' && ranges.length > 1;

  // picks give the bounds (and red's two ranges); recomputed when the color space or the margin changes
  const pickColors = useMemo(() => picks.flatMap((p) => p.rgb.map(([r, g, b]) => convert(space, r, g, b))), [picks, space]);
  useEffect(() => {
    if (!pickColors.length) return;
    const next = boundsFromPicks(pickColors, space, margin);
    if (next.length) setRanges(next);
  }, [pickColors, space, margin]);

  // the seed's picks and region, once its picture is here
  const seeded = useRef(false);
  useEffect(() => {
    if (!seed || !seedFrame || seeded.current) return;
    seeded.current = true;
    setPicks(seed.picks.map((p) => ({ ...p, rgb: pickPatch(seedFrame, p.x, p.y, 2) })));
    setDrawnRoi(seed.roi);
  }, [seed, seedFrame]);

  // the region of interest from a tunable, in the robot's image pixels; `roiFromTunable` says the region is still the
  // tunable's (not drawn or cleared since)
  const roiFromTunable = useRef('');
  const roiFromField = (id: string, w = robotW, h = robotH): PixelRect | null => {
    const f = byId.get(id);
    roiFromTunable.current = '';
    if (!f || !Array.isArray(f.value)) return null;
    roiFromTunable.current = id;
    return roiToPixels(roiKindOf(f), f.value as number[], w, h);
  };
  const setDrawnRoi = (r: PixelRect | null) => {
    roiFromTunable.current = '';
    setRoi(r);
  };

  // when the robot's image size changes (the first picture, another camera): a region still read from its tunable is
  // read again at the new size (a Rect is in the robot's pixels, so scaling it would move it); a drawn one is scaled
  const dims = useRef({ w: robotW, h: robotH });
  useEffect(() => {
    const p = dims.current;
    if (p.w === robotW && p.h === robotH) return;
    dims.current = { w: robotW, h: robotH };
    if (roiFromTunable.current) setRoi(roiFromField(roiFromTunable.current, robotW, robotH));
    else setRoi((r) => (r ? scaleRect(r, robotW / p.w, robotH / p.h) : r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [robotW, robotH]);

  // first guesses: tunables named ...lower, ...upper, and ...roi (a second range: ...lower2 or ...lowerRed)
  const guessed = useRef(false);
  useEffect(() => {
    if (guessed.current || (!bounds.length && !rois.length)) return;
    guessed.current = true;
    const l1 = guessField(bounds, /(^|[./_])lower$/i);
    const u1 = guessField(bounds, /(^|[./_])upper$/i);
    const l2 = guessField(bounds, /lower_?(2|red|b)$/i, [l1]);
    const u2 = guessField(bounds, /upper_?(2|red|b)$/i, [u1]);
    const r = guessField(rois, /(^|[./_])(roi|region)$/i) || guessField(rois, /(roi|region|rect|crop)$/i);
    setBind({ lower: [l1, l2], upper: [u1, u2], roi: r });
    if (seed) return; // the seed's picks set the bounds
    const next: ColorRange[] = [];
    if (l1 || u1) next.push({ lower: boundFromValue(byId.get(l1)?.value ?? [0, 0, 0]), upper: boundFromValue(byId.get(u1)?.value ?? [180, 255, 255]) });
    if (next.length && (l2 || u2)) next.push({ lower: boundFromValue(byId.get(l2)?.value ?? [0, 0, 0]), upper: boundFromValue(byId.get(u2)?.value ?? [180, 255, 255]) });
    if (next.length) setRanges(next);
    if (r) setRoi(roiFromField(r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds, rois]);

  /** Reads every bound tunable's value from the robot into the bounds and the region. */
  const readFromRobot = () => {
    setPicks([]);
    setRanges((cur) =>
      cur.map((r, i) => ({
        lower: bind.lower[i] && byId.get(bind.lower[i]) ? boundFromValue(byId.get(bind.lower[i])?.value) : r.lower,
        upper: bind.upper[i] && byId.get(bind.upper[i]) ? boundFromValue(byId.get(bind.upper[i])?.value) : r.upper,
      })),
    );
    if (bind.roi) setRoi(roiFromField(bind.roi));
    setSaid('Read the bound tunables from the robot.');
  };

  const chooseBound = (which: 'lower' | 'upper', i: number, id: string) => {
    setBind((b) => {
      const pair: [string, string] = [...b[which]];
      pair[i] = id;
      return { ...b, [which]: pair };
    });
    const f = byId.get(id);
    if (f && !picks.length) setRanges((cur) => cur.map((r, j) => (j === i ? { ...r, [which]: boundFromValue(f.value) } : r)));
  };

  const chooseRoi = (id: string) => {
    setBind((b) => ({ ...b, roi: id }));
    if (id) setRoi(roiFromField(id));
    else roiFromTunable.current = '';
  };

  const setTwo = (on: boolean) => {
    setPicks([]);
    setRanges((cur) => {
      if (!on) return cur.slice(0, 1);
      if (cur.length > 1) return cur;
      const r = cur[0] ?? FULL_RANGE('HSV');
      return [{ lower: [Math.min(r.lower[0], 170), r.lower[1], r.lower[2]], upper: [180, r.upper[1], r.upper[2]] }, { lower: [0, r.lower[1], r.lower[2]], upper: [10, r.upper[1], r.upper[2]] }];
    });
  };

  const chooseSpace = (s: ColorSpace) => {
    setSpace(s);
    if (s === 'YCrCb') setRanges((cur) => cur.slice(0, 1));
    if (!picks.length) setRanges((cur) => cur.map((r) => ({ lower: r.lower.map((v, c) => Math.min(v, channelMax(s, c))) as Triple, upper: r.upper.map((v, c) => Math.min(v, channelMax(s, c))) as Triple })));
  };

  const setChannel = (i: number, which: 'lower' | 'upper', c: number, v: number) => {
    setPicks([]);
    setRanges((cur) => cur.map((r, j) => (j === i ? { ...r, [which]: r[which].map((x, k) => (k === c ? v : x)) as Triple } : r)));
  };

  // the region in the picture's pixels, and the mask
  const roiShown = useMemo(() => (roi && fw ? scaleRect(roi, fw / robotW, fh / robotH) : null), [roi, fw, fh, robotW, robotH]);
  const activeRanges = space === 'HSV' ? ranges : ranges.slice(0, 1);
  const mask = useMemo(() => {
    if (!frame) return null;
    let m = maskFromImage(frame, space, activeRanges, roiShown);
    if (cleanup === 'open' || cleanup === 'both') m = openMask(m, fw, fh);
    if (cleanup === 'close' || cleanup === 'both') m = closeMask(m, fw, fh);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, space, JSON.stringify(activeRanges), roiShown, cleanup]);
  const regionPx = roiShown ? Math.max(0, Math.round(roiShown.width) * Math.round(roiShown.height)) : fw * fh;
  const passPct = mask && regionPx > 0 ? (100 * maskCount(mask)) / regionPx : 0;

  // drawing
  const viewRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const c = viewRef.current;
    if (!c || !frame) return;
    if (c.width !== fw || c.height !== fh) {
      c.width = fw;
      c.height = fh;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(frame, 0, 0);
    const box = drag ? rectFromCorners(drag.x0, drag.y0, drag.x1, drag.y1, fw, fh) : roiShown;
    if (box) {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.rect(0, 0, fw, fh);
      ctx.rect(box.x, box.y, box.width, box.height);
      ctx.fill('evenodd');
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#000';
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.width - 1, box.height - 1);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.width - 1, box.height - 1);
      ctx.restore();
    }
    for (const p of picks) {
      ctx.beginPath();
      ctx.arc(p.x + 0.5, p.y + 0.5, 4, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#000';
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
    const cross = focused ? cursor : null;
    for (const pt of [cross, mode === 'region' ? corner : null]) {
      if (!pt) continue;
      ctx.save();
      for (const [w, col] of [
        [3, '#000'],
        [1.5, '#fff'],
      ] as const) {
        ctx.lineWidth = w;
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(pt.x - 8, pt.y + 0.5);
        ctx.lineTo(pt.x + 9, pt.y + 0.5);
        ctx.moveTo(pt.x + 0.5, pt.y - 8);
        ctx.lineTo(pt.x + 0.5, pt.y + 9);
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [frame, fw, fh, roiShown, drag, picks, cursor, corner, focused, mode]);
  useEffect(() => {
    const c = maskRef.current;
    if (!c || !mask || !fw) return;
    if (c.width !== fw || c.height !== fh) {
      c.width = fw;
      c.height = fh;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const out = ctx.createImageData(fw, fh);
    const r = roiShown ? { x0: roiShown.x, y0: roiShown.y, x1: roiShown.x + roiShown.width, y1: roiShown.y + roiShown.height } : null;
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const p = y * fw + x;
        const inside = !r || (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);
        const v = mask[p] ? 255 : inside ? 0 : 56;
        out.data[p * 4] = v;
        out.data[p * 4 + 1] = v;
        out.data[p * 4 + 2] = v;
        out.data[p * 4 + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }, [mask, fw, fh, roiShown]);

  // picking and drawing the region
  const toImage = (e: PointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return shownToImage(e.clientX - b.left, e.clientY - b.top, b.width, b.height, fw, fh);
  };
  const addPick = (x: number, y: number) => {
    if (!frame) return;
    const rgb = pickPatch(frame, x, y, 1);
    setPicks((cur) => [...cur.slice(-(MAX_PICKS - 1)), { x, y, rgb }]);
    const [r, g, b] = rgb[Math.floor(rgb.length / 2)] ?? [0, 0, 0];
    const v = convert(space, r, g, b);
    setSaid(`Picked ${CHANNELS[space].map((n, i) => `${n.toLowerCase()} ${v[i]}`).join(', ')}.`);
  };
  const toRobot = (r: PixelRect): PixelRect => scaleRect(r, robotW / fw, robotH / fh);
  const finishRegion = (r: PixelRect) => {
    if (r.width < 2 || r.height < 2) return;
    setDrawnRoi(toRobot(r));
    setSaid(`Region set: ${Math.round(r.width)} by ${Math.round(r.height)} picture pixels.`);
  };
  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!frame || e.button !== 0) return;
    const p = toImage(e);
    setCursor(p);
    if (mode === 'pick') addPick(p.x, p.y);
    else {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    }
  };
  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drag) return;
    const p = toImage(e);
    setDrag((d) => (d ? { ...d, x1: p.x, y1: p.y } : d));
  };
  const onPointerUp = () => {
    if (!drag) return;
    finishRegion(rectFromCorners(drag.x0, drag.y0, drag.x1, drag.y1, fw, fh));
    setDrag(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (!frame) return;
    const step = e.shiftKey ? 10 : 1;
    const at = cursor ?? { x: Math.floor(fw / 2), y: Math.floor(fh / 2) };
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (move[e.key]) {
      e.preventDefault();
      const [dx, dy] = move[e.key];
      setCursor({ x: Math.min(fw - 1, Math.max(0, at.x + dx)), y: Math.min(fh - 1, Math.max(0, at.y + dy)) });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (mode === 'pick') addPick(at.x, at.y);
      else if (!corner) {
        setCorner(at);
        setSaid('First corner set. Move to the opposite corner and press Enter.');
      } else {
        finishRegion(rectFromCorners(corner.x, corner.y, at.x, at.y, fw, fh));
        setCorner(null);
      }
    }
  };

  // sending
  const writes = useMemo(() => {
    const out: { field: TunableField; value: number[]; what: string }[] = [];
    activeRanges.forEach((r, i) => {
      for (const which of ['lower', 'upper'] as const) {
        const f = byId.get(bind[which][i]);
        if (f) out.push({ field: f, value: boundToValue(r[which], f, INT_ARRAY.test(f.type)), what: `${which} bound${activeRanges.length > 1 ? ` of range ${i + 1}` : ''}` });
      }
    });
    const rf = byId.get(bind.roi);
    if (rf) out.push({ field: rf, value: roiFromPixels(roiKindOf(rf), roi ?? { x: 0, y: 0, width: robotW, height: robotH }, robotW, robotH), what: 'region' });
    return out;
  }, [activeRanges, bind, byId, roi, robotW, robotH]);

  const sendWhy = !writes.length
    ? 'Choose at least one tunable to send to.'
    : seed
      ? null
      : !connected
        ? 'Connect to the robot to send values.'
        : replay
          ? 'A replay is playing. Values go to a connected robot.'
          : locked
            ? 'The robot code locked live tuning.'
            : null;

  const send = async () => {
    setSending(true);
    const ok: string[] = [];
    const refused: string[] = [];
    try {
      for (const w of writes) {
        if (seed) {
          setSeedFields((cur) => cur.map((f) => (f.id === w.field.id ? { ...f, value: w.value, modified: true } : f)));
          ok.push(w.field.id);
          continue;
        }
        try {
          const r = await useRobot.getState().tune(w.field.id, w.value);
          if (r.ok) ok.push(w.field.id);
          else refused.push(`${w.field.id}: ${r.error ?? 'the robot refused the value.'}`);
        } catch (e) {
          refused.push(`${w.field.id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      setSending(false);
    }
    setResult({ ok, refused });
    const msg = refused.length ? `The robot refused ${refused.length === 1 ? 'a value' : `${refused.length} values`}.` : `Sent ${listText(ok)} to the robot.`;
    setSaid(msg);
    notify(msg, refused.length ? 'err' : 'ok');
  };

  // words
  const streamWhy = seed
    ? null
    : blocked
      ? 'Competition mode is on, so Kinetic reads no camera from the robot.'
      : replay
        ? 'A replay is playing. The color tuner uses a connected robot’s camera.'
        : !connected
          ? 'Connect to the robot to tune colors on a camera stream.'
          : !cam
            ? 'This robot has no camera the app can show.'
            : stream.problem;
  const pictureLabel = frame
    ? `${seed ? 'Made-up picture' : `Camera picture from ${cam?.name ?? 'the camera'}`}${roiShown ? ', with the region outlined' : ''}. ${
        mode === 'pick' ? 'Click, or move with the arrow keys and press Enter, to pick a color.' : 'Drag, or press Enter at two corners, to draw the region.'
      }`
    : 'No picture yet';

  return (
    <Modal
      title="Color tuner"
      onClose={closeDialog}
      width="min(1120px, calc((100vw - 32px) / var(--css-zoom, 1)))"
      actions={
        <>
          <button type="button" className="btn" onClick={readFromRobot} disabled={!writes.length || sending} title="Load the bound tunables’ values into the bounds and the region">
            <Icon name="refresh" size={14} /> Read from robot
          </button>
          <button type="button" className={`btn ${sending ? 'busy' : ''}`} onClick={() => void send()} disabled={!!sendWhy || sending} title={sendWhy ?? 'Write the bounds and the region to the chosen tunables'}>
            {!sending && <Icon name="upload" size={14} />} Send to robot
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="vp-ct" data-vp="color-tuner">
        <span className="sr-only" role="status" aria-live="polite">
          {said}
        </span>
        <div className="vp-ct-top">
          {!seed && ordered.length > 1 && (
            <label className="vp-ct-field">
              <span className="vp-ct-label">Camera</span>
              <select className="select" value={cam?.name ?? ''} onChange={(e) => setCamPick(e.target.value)}>
                {ordered.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!seed && ordered.length === 1 && cam && (
            <span className="vp-ct-chip">
              <Icon name="video" size={13} /> {cam.name}
            </span>
          )}
          {seed && (
            <span className="vp-ct-chip">
              <Icon name="info" size={13} /> Made-up picture and tunables
            </span>
          )}
          <div className="vp-ct-seg" role="radiogroup" aria-label="On the picture" onKeyDown={(e) => rovingKeyDown(e, MODES, mode, setMode)}>
            {MODES.map((m, i) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} tabIndex={rovingTabIndex(MODES, mode, i)} className={`btn small ${mode === m ? 'on' : ''}`} onClick={() => setMode(m)}>
                <Icon name={mode === m ? 'check' : m === 'pick' ? 'eye' : 'grid'} size={13} /> {m === 'pick' ? 'Pick colors' : 'Draw region'}
              </button>
            ))}
          </div>
          <button type="button" className="btn small" onClick={() => setFrozen((f) => !f)} disabled={!live} aria-pressed={frozen} title={frozen ? 'Follow the live stream again' : 'Hold this picture to pick colors from it'}>
            <Icon name={frozen ? 'play' : 'pause'} size={13} /> {frozen ? 'Resume' : 'Freeze'}
          </button>
          <button
            type="button"
            className="btn small"
            onKeyDown={(e) => (freezeKey.current = e.key)}
            onClick={(e) => startFreeze(e.detail === 0 && freezeKey.current === 'Enter' ? 'Enter' : null)}
            disabled={!live || frozen || !!freezeView}
            title="Freeze the picture after a short countdown, so you can hold the sample in front of the camera"
          >
            <Icon name="clock" size={13} /> Freeze in {FREEZE_COUNTDOWN_S} s
          </button>
        </div>
        {streamWhy && (
          <Callout kind={stream.problem && !blocked && !replay && connected ? 'warn' : 'info'} icon={blocked ? 'stopSign' : 'info'} role="status">
            {streamWhy}
          </Callout>
        )}
        <div className="vp-ct-main">
          <section className="vp-ct-pics" aria-label="Pictures">
            <figure className="vp-ct-fig">
              <figcaption className="vp-ct-cap">
                <Icon name="camera" size={13} /> {seed ? 'Picture' : cam ? `${cam.name}${frozen ? ' (frozen)' : ''}` : 'Picture'}
              </figcaption>
              <div className="vp-ct-frame">
                {frame ? (
                  <canvas
                    ref={viewRef}
                    className={`vp-ct-canvas ${mode === 'region' ? 'region' : ''}`}
                    tabIndex={0}
                    role="application"
                    aria-roledescription="picture"
                    aria-label={pictureLabel}
                    aria-describedby={`${uid}-keys`}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={onKeyDown}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                  />
                ) : (
                  <span className="hint vp-ct-empty">
                    <Icon name="video" size={16} /> No picture yet
                  </span>
                )}
              </div>
              <p className="hint vp-ct-note" id={`${uid}-keys`}>
                {mode === 'pick'
                  ? 'Click the color to find; each click adds to the picks. Keys: arrows move the cursor (Shift: 10 pixels), Enter picks.'
                  : 'Drag across the part of the picture to search. Keys: arrows move the cursor, Enter sets one corner, then the other.'}
              </p>
            </figure>
            <figure className="vp-ct-fig">
              <figcaption className="vp-ct-cap">
                <Icon name="filter" size={13} /> Mask preview
              </figcaption>
              <div className="vp-ct-frame">
                {frame && mask ? (
                  <canvas ref={maskRef} className="vp-ct-canvas" role="img" aria-label={`Mask preview: ${passPct.toFixed(1)} percent of the region passes the bounds`} />
                ) : (
                  <span className="hint vp-ct-empty">
                    <Icon name="filter" size={16} /> No mask yet
                  </span>
                )}
              </div>
              <p className="hint vp-ct-note vp-ct-approx" data-vp="color-approx">
                <Icon name="alert" size={13} /> Approximate: JPEG and color conversion differ from the robot
              </p>
              {frame && mask && (
                <p className="hint vp-ct-note mono" data-vp="color-pass">
                  {passPct.toFixed(1)}% of the {roiShown ? 'region' : 'picture'} passes (white).
                </p>
              )}
            </figure>
          </section>
          <section className="vp-ct-side" aria-label="Bounds and tunables">
            <div className="vp-ct-group">
              <h3 className="vp-ct-title">Color space</h3>
              <div className="vp-ct-seg" role="radiogroup" aria-label="Color space" onKeyDown={(e) => rovingKeyDown(e, SPACES, space, chooseSpace)}>
                {SPACES.map((s, i) => (
                  <button key={s} type="button" role="radio" aria-checked={space === s} tabIndex={rovingTabIndex(SPACES, space, i)} className={`btn small ${space === s ? 'on' : ''}`} onClick={() => chooseSpace(s)}>
                    {space === s && <Icon name="check" size={13} />} {s}
                  </button>
                ))}
              </div>
              <p className="hint vp-ct-note">
                {space === 'HSV' ? 'Hue 0 to 180 (OpenCV’s scale), saturation and value 0 to 255.' : 'Y, Cr, and Cb, each 0 to 255.'} Choose the one your vision code thresholds in.
              </p>
              {space === 'HSV' && (
                <label className="vp-ct-check">
                  <input type="checkbox" checked={two} onChange={(e) => setTwo(e.target.checked)} />
                  Two ranges (red wraps around hue 0)
                </label>
              )}
            </div>
            <div className="vp-ct-group">
              <div className="vp-ct-row">
                <h3 className="vp-ct-title">Bounds</h3>
                <span className="vp-ct-chip" data-vp="color-picks">
                  <Icon name="eye" size={13} /> {picks.length === 0 ? 'No colors picked' : `${picks.length} ${picks.length === 1 ? 'color' : 'colors'} picked`}
                </span>
                <button type="button" className="btn ghost small" onClick={() => setPicks([])} disabled={!picks.length}>
                  <Icon name="x" size={13} /> Clear picks
                </button>
              </div>
              <label className="vp-ct-field">
                <span className="vp-ct-label">Margin</span>
                <select className="select small" value={marginScale} onChange={(e) => setMarginScale(e.target.value)}>
                  <option value="0.5">Tight</option>
                  <option value="1">Normal</option>
                  <option value="2">Wide</option>
                </select>
                <span className="hint mono">± {margin.join(', ')}</span>
              </label>
              {activeRanges.map((r, i) => (
                <div className="vp-ct-range" key={i} data-vp="color-range" role="group" aria-labelledby={`${uid}-range${i}`}>
                  <h4 className="vp-ct-legend" id={`${uid}-range${i}`}>
                    {activeRanges.length > 1 ? (i === 0 ? 'Range 1 (high hues)' : 'Range 2 (low hues)') : 'Range'}
                  </h4>
                  <table className="vp-ct-table">
                    <thead>
                      <tr>
                        <th scope="col">Channel</th>
                        <th scope="col">Min</th>
                        <th scope="col">Max</th>
                      </tr>
                    </thead>
                    <tbody>
                      {CHANNELS[space].map((name, c) => (
                        <tr key={name}>
                          <th scope="row">{name}</th>
                          <td>
                            <ChannelBox value={r.lower[c]} min={0} max={channelMax(space, c)} label={`${name} min${activeRanges.length > 1 ? `, range ${i + 1}` : ''}`} onChange={(v) => setChannel(i, 'lower', c, v)} />
                          </td>
                          <td>
                            <ChannelBox value={r.upper[c]} min={0} max={channelMax(space, c)} label={`${name} max${activeRanges.length > 1 ? `, range ${i + 1}` : ''}`} onChange={(v) => setChannel(i, 'upper', c, v)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="vp-ct-binds">
                    {(['lower', 'upper'] as const).map((which) => {
                      const f = byId.get(bind[which][i]);
                      return (
                        <label className="vp-ct-bind" key={which}>
                          <span className="vp-ct-label">{which === 'lower' ? 'Lower tunable' : 'Upper tunable'}</span>
                          <select className="select small" value={bind[which][i]} onChange={(e) => chooseBound(which, i, e.target.value)}>
                            <option value="">None</option>
                            {bounds.map((b) => (
                              <option key={b.id} value={b.id}>
                                {fieldOption(b)}
                              </option>
                            ))}
                          </select>
                          {f && <span className="hint mono vp-ct-now">Robot: {valuesText(f.value)}</span>}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
              {!bounds.length && <p className="hint vp-ct-note">No tunable can hold a bound: it needs a Scalar or a double[3] the robot publishes.</p>}
            </div>
            <div className="vp-ct-group">
              <h3 className="vp-ct-title">Region of interest</h3>
              <label className="vp-ct-bind">
                <span className="vp-ct-label">Region tunable</span>
                <select className="select small" value={bind.roi} onChange={(e) => chooseRoi(e.target.value)}>
                  <option value="">None</option>
                  {rois.map((b) => (
                    <option key={b.id} value={b.id}>
                      {fieldOption(b)}
                    </option>
                  ))}
                </select>
                {byId.get(bind.roi) && <span className="hint mono vp-ct-now">Robot: {valuesText(byId.get(bind.roi)?.value)}</span>}
              </label>
              <p className="hint vp-ct-note">
                {bind.roi && byId.get(bind.roi)
                  ? roiKindOf(byId.get(bind.roi) as TunableField) === 'rect'
                    ? `A Rect: x, y, width, and height in the robot’s image pixels (${robotW} by ${robotH}).`
                    : 'Unity-center: left, top, right, and bottom from -1 to 1, with y up.'
                  : 'A Rect (whole numbers) or a double[4] (unity-center) the robot publishes.'}
              </p>
              <div className="vp-ct-row">
                <span className="vp-ct-chip mono" data-vp="color-roi">
                  {roi && bind.roi && byId.get(bind.roi)
                    ? roiFromPixels(roiKindOf(byId.get(bind.roi) as TunableField), roi, robotW, robotH).join(', ')
                    : roi
                      ? `${Math.round(roi.width)} by ${Math.round(roi.height)} pixels`
                      : 'Whole picture'}
                </span>
                <button type="button" className="btn ghost small" onClick={() => setDrawnRoi(null)} disabled={!roi}>
                  <Icon name="undo" size={13} /> Whole picture
                </button>
              </div>
              <label className="vp-ct-field">
                <span className="vp-ct-label">Cleanup</span>
                <select className="select small" value={cleanup} onChange={(e) => setCleanup(e.target.value as Cleanup)}>
                  <option value="none">None</option>
                  <option value="open">Opening (removes specks)</option>
                  <option value="close">Closing (fills holes)</option>
                  <option value="both">Opening, then closing</option>
                </select>
              </label>
              <p className="hint vp-ct-note">Cleanup changes the preview only: use the same 3 by 3 steps in your vision code.</p>
            </div>
            {result && (result.refused.length ? (
              <Callout kind="err" icon="alert" role="alert">
                {result.refused.map((r) => (
                  <span key={r} className="vp-ct-line">
                    {r}
                  </span>
                ))}
              </Callout>
            ) : (
              <Callout kind="ok" icon="check" role="status">
                Sent {listText(result.ok)}.
              </Callout>
            ))}
            {sendWhy && writes.length > 0 && (
              <p className="hint vp-ct-note">
                <Icon name="info" size={13} /> {sendWhy}
              </p>
            )}
            {writes.length > 0 && (
              <p className="hint vp-ct-note">
                Send to robot writes {listText(writes.map((w) => `${w.what} to ${w.field.id}`))}.
              </p>
            )}
          </section>
        </div>
      </div>
      {/* A band at the top, so the picture stays in view while the person aims the sample (any key or click still cancels). */}
      {freezeView && (
        <RunOverlay
          mode="band"
          state={freezeView.state}
          title={FREEZE_TITLE}
          instruction={freezeView.state === 'counting' ? FREEZE_INSTRUCTION : undefined}
          secondsLeft={freezeCd.secondsLeft}
          legend="hand"
          reason={freezeView.reason}
          graph={false}
          onStop={() => freezeCd.cancel()}
          onDismiss={dismissFreeze}
        />
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ UI audit seed

/** A made-up camera picture: a dark wall, a gray floor, and yellow, blue, and red game pieces (red from orange to pink). */
function madeUpFrame(): RgbaImage {
  const w = 320;
  const h = 240;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#3c4046';
  ctx.fillRect(0, 100, w, h - 100);
  const oval = (x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  oval(70, 160, 34, 20, '#f0c81e');
  oval(160, 190, 30, 18, '#235ad7');
  const red = ctx.createLinearGradient(220, 0, 290, 0);
  red.addColorStop(0, '#d72814');
  red.addColorStop(1, '#d71e3c');
  oval(255, 150, 36, 22, red);
  const d = ctx.getImageData(0, 0, w, h);
  return { data: d.data, width: w, height: h };
}

function madeUpField(group: string, name: string, type: 'double[]' | 'int[]', value: number[], label: string): TunableField {
  return {
    id: `${group}.${name}`,
    group,
    name,
    className: `org.example.${group}`,
    type,
    value,
    defaultValue: value,
    saved: false,
    modified: false,
    fixedLength: value.length,
    label,
  };
}

/** Opens the tuner with a made-up picture, made-up tunables, and picks on the red piece (nothing goes to a robot). */
function seedColorTuner(): string {
  const g = 'ColorPipeline';
  const fields = [
    madeUpField(g, 'lower', 'double[]', [15, 100, 100], 'Lower HSV'),
    madeUpField(g, 'upper', 'double[]', [35, 255, 255], 'Upper HSV'),
    madeUpField(g, 'lowerRed', 'double[]', [170, 120, 70, 0], 'Lower red HSV'),
    madeUpField(g, 'upperRed', 'double[]', [180, 255, 255, 0], 'Upper red HSV'),
    madeUpField(g, 'roi', 'double[]', [-1, 1, 1, -1], 'Region of interest'),
    madeUpField(g, 'cropRect', 'int[]', [0, 0, 320, 240], 'Crop'),
  ];
  mountHost();
  useColorTunerHost.setState((s) => ({
    open: true,
    key: s.key + 1,
    seed: { frame: madeUpFrame(), fields, picks: [{ x: 228, y: 150 }, { x: 255, y: 140 }, { x: 284, y: 152 }], roi: { x: 20, y: 96, width: 290, height: 134 } },
  }));
  return 'seeded';
}

if (import.meta.env.DEV) {
  const G = globalThis as typeof globalThis & { __kineticAudit?: unknown; __kineticColorTunerSeed?: () => string };
  if (G.__kineticAudit) G.__kineticColorTunerSeed = seedColorTuner;
}
