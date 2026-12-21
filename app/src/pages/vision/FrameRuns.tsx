// Frame runs (VISION-TOOLS-SPEC §4.6 "Recorded-frame runs" and V27; item 11 plan S32): a Vision tool dialog that runs a
// color threshold on saved frames, in TypeScript on the laptop (lib/visionColor.ts runFrame): the threshold (HSV with
// hue 0 to 180, or YCrCb; red can use two ranges), the region of interest (cropped first, as the SDK does), opening and
// closing with a 3 x 3 square, and the blob stats the SDK's color blob locator reports (contour area, density, box-fit
// aspect, and circularity).  Frames come from the frame library (its frames with a picture) or straight from a
// recording's camera video (desktop app).  The selected frame shows its blobs outlined and numbered and its mask; every
// frame is run in the background and the list shows its blob count.  Settings start from the robot's tunables named
// ...lower, ...upper, and ...roi when it has them (Read from robot); nothing is sent to the robot.
//
// Export for VisionBench writes one new folder: the frames as they were recorded, kinetic-frame-run.json (the settings,
// the tunable values, and each frame's blob stats), and README.txt with the Java fields to paste so a pipeline starts at
// the same values (frameRunsModel.ts).  An aspect of Infinity (a line one pixel wide) shows as "n/a".
//
// The UI audit fills the dialog with made-up frames and settings through window.__kineticFrameRunsSeed (dev builds,
// registered only while globalThis.__kineticAudit is set): nothing is read from a robot or a recording, and nothing is
// written.
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import type { TunableField } from '@shared/protocol';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/icons';
import { EmptyState } from '../../components/pageKit';
import { notify, notifyError } from '../../components/toast';
import { browserDownloadBytes, fileStamp } from '../../lib/files';
import { isElectron, native } from '../../lib/ipc';
import { MAX_WEB_DOWNLOADS } from '../../lib/pngExport';
import { listText } from '../../lib/text';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { useRobot } from '../../robot/store';
import { CHANNELS, channelMax, runFrame, type ColorRange, type ColorSpace, type FrameRun, type Triple } from '../../lib/visionColor';
import { ChannelBox } from './ColorTuner';
import { MAX_PULL, framesFromRecording, listVideoRecordings, openFrameLibrary, type VideoRecording } from './FrameLibrary';
import { FRAME_SOURCE_LABELS, frameLibrary, recordingDisplayName, type FrameEntry, type FrameImage } from './frameLibraryModel';
import {
  FRAME_RUN_FOLDER_LABEL,
  FRAME_RUN_JSON_NAME,
  FRAME_RUN_README_NAME,
  MAX_BLOB_ROWS,
  NO_TUNABLES,
  activeRanges,
  aspectText,
  blobCountText,
  frameFileName,
  frameRunJson,
  frameRunReadme,
  guessTunables,
  javaFieldLines,
  maskPercent,
  readTunables,
  regionFromPixels,
  regionToPixels,
  runSettingsFor,
  settingsKey,
  statText,
  summarizeRun,
  tunableIdList,
  tunableValues,
  type ExportFrame,
  type FrameRunsSettings,
  type RunSummary,
  type TunableIds,
} from './frameRunsModel';
import './vision.css';
import './frameLibrary.css';
import './colorTuner.css';
import './frameRuns.css';

/** The Vision page's Tools entry, without `open` (tools.ts adds `open: openFrameRuns`). */
export const FRAME_RUNS_TOOL = {
  id: 'frameRuns',
  label: 'Frame runs',
  hint: 'Run a color threshold on saved frames.',
} as const;

/** A frame the runs can use: a library or recording frame with a picture. */
type RunFrame = FrameEntry & { image: FrameImage };

/** The audit's made-up frames, settings, and tunables (see the seed at the end). */
interface FrameRunsSeed {
  frames: RunFrame[];
  settings: FrameRunsSettings;
  ids: TunableIds;
  fields: TunableField[];
  selected: string;
}

// ------------------------------------------------------------------------------------------------ host

const useFrameRunsHost = create<{ open: boolean; seed: FrameRunsSeed | null; key: number }>(() => ({ open: false, seed: null, key: 0 }));
let hostRoot: Root | null = null;

function FrameRunsHost() {
  const { open, seed, key } = useFrameRunsHost();
  return open ? <FrameRuns key={key} seed={seed} onClose={() => useFrameRunsHost.setState({ open: false, seed: null })} /> : null;
}

function mountHost() {
  if (hostRoot) return;
  const el = document.createElement('div');
  el.dataset.host = 'frame-runs';
  document.body.appendChild(el);
  hostRoot = createRoot(el);
  hostRoot.render(<FrameRunsHost />);
}

/** Opens frame runs (a dialog). The first call mounts its own small host under document.body. */
export function openFrameRuns(): void {
  mountHost();
  useFrameRunsHost.setState((s) => ({ open: true, seed: null, key: s.key + 1 }));
}

// ------------------------------------------------------------------------------------------------ pictures

/** The picture's pixels as recorded (no color management, so the values match what OpenCV reads from the file). */
async function decodeImage(img: FrameImage): Promise<ImageData> {
  const bmp = await createImageBitmap(new Blob([img.bytes.slice().buffer as ArrayBuffer], { type: img.mime }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  try {
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This computer could not draw the picture.');
    ctx.drawImage(bmp, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  } finally {
    bmp.close();
  }
}

// The last few decoded pictures (a 640 x 480 frame is about 1.2 MB of pixels, so not all 100 are kept).
const DECODED_MAX = 6;
const decoded = new Map<string, { bytes: Uint8Array; data: ImageData }>();
async function decodeFrame(f: RunFrame): Promise<ImageData> {
  const hit = decoded.get(f.id);
  if (hit && hit.bytes === f.image.bytes) {
    decoded.delete(f.id);
    decoded.set(f.id, hit);
    return hit.data;
  }
  const data = await decodeImage(f.image);
  decoded.set(f.id, { bytes: f.image.bytes, data });
  while (decoded.size > DECODED_MAX) decoded.delete(decoded.keys().next().value as string);
  return data;
}

/** One object URL per frame picture for the thumbnails, revoked when the list changes or the dialog closes. */
function useThumbUrls(frames: readonly RunFrame[]): Map<string, string> {
  const urls = useMemo(() => new Map(frames.map((f) => [f.id, URL.createObjectURL(new Blob([f.image.bytes.slice().buffer as ArrayBuffer], { type: f.image.mime }))])), [frames]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return urls;
}

// ------------------------------------------------------------------------------------------------ export

interface OutFile {
  name: string;
  bytes: Uint8Array;
  mime: string;
}

const joinPath = (dir: string, name: string, sep: string) => dir.replace(/[\\/]+$/, '') + sep + name;

/**
 * Saves the files.  Desktop app: pick a folder, then everything goes into a new subfolder "Kinetic frame run
 * <date_time>" (never an existing one); browser: one download per file, the JSON and README first, at most 30.
 */
async function saveFolder(files: OutFile[]): Promise<{ where: string | null; saved: number; skipped: number; canceled?: boolean }> {
  if (isElectron) {
    const root = await native.dialog.openFolder('Choose a folder for the frame run');
    if (!root) return { where: null, saved: 0, skipped: files.length, canceled: true };
    const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
    let where = joinPath(root, `${FRAME_RUN_FOLDER_LABEL} ${fileStamp()}`, sep);
    for (let i = 2; await native.fs.exists(where); i++) where = joinPath(root, `${FRAME_RUN_FOLDER_LABEL} ${fileStamp()} (${i})`, sep);
    for (const f of files) await native.fs.writeBinary(joinPath(where, f.name, sep), f.bytes);
    return { where, saved: files.length, skipped: 0 };
  }
  const some = files.slice(0, MAX_WEB_DOWNLOADS);
  for (let i = 0; i < some.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 300));
    browserDownloadBytes(some[i].name, some[i].bytes, some[i].mime);
  }
  return { where: null, saved: some.length, skipped: files.length - some.length };
}

// ------------------------------------------------------------------------------------------------ dialog

type Source = 'library' | 'recording';
const SOURCES: readonly Source[] = ['library', 'recording'];
const SPACES: readonly ColorSpace[] = ['HSV', 'YCrCb'];
type Cleanup = 'none' | 'open' | 'close' | 'both';
/** How many blobs get a number on the picture (all of them are outlined). */
const MAX_LABELS = 20;
/** Settings changes wait this long before every frame runs again. */
const RUN_ALL_DELAY_MS = 250;

const FULL_RANGE = (space: ColorSpace): ColorRange => ({ lower: [0, 0, 0], upper: [channelMax(space, 0), 255, 255] });
const DEFAULT_SETTINGS: FrameRunsSettings = { space: 'HSV', ranges: [FULL_RANGE('HSV')], region: null, open: false, close: false };

/** One frame's run in the background: the settings key it ran with, its size, and the stats (null when it failed). */
interface FrameResult {
  key: string;
  width: number;
  height: number;
  run: RunSummary | null;
}

function FrameRuns({ onClose, seed }: { onClose(): void; seed: FrameRunsSeed | null }) {
  const uid = useId();
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState<'load' | 'export' | null>(null);

  // the frames
  const [source, setSource] = useState<Source>('library');
  const lib = useSyncExternalStore(frameLibrary.subscribe, frameLibrary.list);
  const libFrames = useMemo(() => lib.filter((e): e is RunFrame => !!e.image), [lib]);
  const [recs, setRecs] = useState<VideoRecording[] | null>(null);
  const [recPick, setRecPick] = useState('');
  const [recCamPick, setRecCamPick] = useState('');
  const [countText, setCountText] = useState('10');
  const [recFrames, setRecFrames] = useState<RunFrame[]>([]);
  useEffect(() => {
    if (!isElectron || seed) return;
    let alive = true;
    listVideoRecordings().then(
      (r) => alive && setRecs(r),
      () => alive && setRecs([]),
    );
    return () => {
      alive = false;
    };
  }, [seed]);
  const rec = recs?.find((r) => r.file === recPick) ?? recs?.[0];
  const recCam = rec?.cameras.find((c) => c.camera === recCamPick) ?? rec?.cameras[0];
  const count = Number(countText);
  const countOk = Number.isInteger(count) && count >= 1 && count <= MAX_PULL;
  const frames: RunFrame[] = seed ? seed.frames : source === 'library' ? libFrames : recFrames;
  const [selId, setSelId] = useState<string | null>(seed?.selected ?? null);
  const current = frames.find((f) => f.id === selId) ?? frames[0] ?? null;
  const thumbs = useThumbUrls(frames);

  const loadRecording = async () => {
    if (!rec || !recCam || !countOk) return;
    setBusy('load');
    try {
      const list = await framesFromRecording(rec, recCam, count);
      const name = recordingDisplayName(rec.name);
      const next = list.filter((e): e is Omit<RunFrame, 'id'> => !!e.image).map((e, i) => ({ ...e, id: `run-${rec.file}-${recCam.camera}-${i}-${Math.round(e.lt ?? i)}` }));
      setRecFrames(next);
      setSelId(next[0]?.id ?? null);
      setSaid(`Loaded ${next.length} ${next.length === 1 ? 'frame' : 'frames'} of ${recCam.camera} from ${name}.`);
    } catch (e) {
      notifyError('Could not read frames from the recording', e);
      setSaid('Could not read frames from the recording.');
    } finally {
      setBusy(null);
    }
  };

  // the settings
  const [settings, setSettings] = useState<FrameRunsSettings>(() => seed?.settings ?? DEFAULT_SETTINGS);
  const key = settingsKey(settings);
  const ranges = activeRanges(settings);
  const two = settings.space === 'HSV' && settings.ranges.length > 1;
  const cleanup: Cleanup = settings.open && settings.close ? 'both' : settings.open ? 'open' : settings.close ? 'close' : 'none';

  // the robot's tunables (read only: nothing is sent)
  const robotGroups = useRobot((s) => s.tunables);
  const fields = useMemo(() => (seed ? seed.fields : robotGroups.flatMap((g) => g.fields)), [seed, robotGroups]);
  const guessed = useMemo(() => guessTunables(fields), [fields]);
  const guessedList = tunableIdList(guessed);
  const [ids, setIds] = useState<TunableIds>(() => seed?.ids ?? NO_TUNABLES);
  /** The robot's image size for a Rect tunable: KineticVision's <camera>/imageW and imageH, else the frame's size. */
  const refSize = (f: RunFrame | null, w: number, h: number) => {
    // read when needed (not subscribed: the values change many times a second)
    const values = useRobot.getState().values;
    const iw = f?.camera ? values[`${f.camera}/imageW`] : undefined;
    const ih = f?.camera ? values[`${f.camera}/imageH`] : undefined;
    return typeof iw === 'number' && iw > 0 && typeof ih === 'number' && ih > 0 ? { w: iw, h: ih } : { w, h };
  };

  // the selected frame's picture and run
  const [img, setImg] = useState<{ id: string; data: ImageData } | null>(null);
  const [imgProblem, setImgProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!current) {
      setImg(null);
      return;
    }
    let alive = true;
    setImgProblem(null);
    decodeFrame(current).then(
      (data) => alive && setImg({ id: current.id, data }),
      () => {
        if (!alive) return;
        setImg(null);
        setImgProblem('This frame’s picture could not be read.');
      },
    );
    return () => {
      alive = false;
    };
  }, [current]);
  const shown = img && current && img.id === current.id ? img.data : null;
  const fw = shown?.width ?? 0;
  const fh = shown?.height ?? 0;
  const run: FrameRun | null = useMemo(() => (shown ? runFrame(shown, runSettingsFor(settings, fw, fh)) : null), [shown, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const regionPx = shown ? regionToPixels(settings.region, fw, fh) : null;

  const readFromRobot = () => {
    // the frame's own size when its picture is not drawn yet (on open), so a Rect is not read against a guessed size
    const ref = refSize(current, fw || current?.image.width || 640, fh || current?.image.height || 480);
    const r = readTunables(settings, fields, guessed, ref.w, ref.h);
    setSettings(r.settings);
    setIds(r.ids);
    setSaid(`Read ${listText(tunableIdList(r.ids))} from the robot.`);
  };
  // start from the robot's tunables once, when it has any with those names
  const autoRead = useRef(!!seed);
  useEffect(() => {
    if (autoRead.current || !guessedList.length) return;
    autoRead.current = true;
    readFromRobot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guessedList.length]);

  // every frame, in the background, after the settings rest
  const [results, setResults] = useState<Map<string, FrameResult>>(() => new Map());
  const resultsRef = useRef(results);
  resultsRef.current = results;
  useEffect(() => {
    // the settings this key stands for (a newer render's settings would be stored under this older key)
    const s = settings;
    let alive = true;
    const t = setTimeout(async () => {
      for (const f of frames) {
        if (!alive) return;
        if (resultsRef.current.get(f.id)?.key === key) continue;
        let r: FrameResult;
        try {
          const data = await decodeFrame(f);
          if (!alive) return;
          r = { key, width: data.width, height: data.height, run: summarizeRun(runFrame(data, runSettingsFor(s, data.width, data.height))) };
        } catch {
          r = { key, width: 0, height: 0, run: null };
        }
        if (!alive) return;
        setResults((m) => new Map(m).set(f.id, r));
        await new Promise((res) => setTimeout(res, 0));
      }
    }, RUN_ALL_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [frames, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const ran = frames.filter((f) => results.get(f.id)?.key === key).length;

  // editing
  const setChannel = (i: number, which: 'lower' | 'upper', c: number, v: number) =>
    setSettings((s) => ({ ...s, ranges: s.ranges.map((r, j) => (j === i ? { ...r, [which]: r[which].map((x, k) => (k === c ? v : x)) as Triple } : r)) }));
  const chooseSpace = (sp: ColorSpace) =>
    setSettings((s) => ({
      ...s,
      space: sp,
      ranges: (sp === 'YCrCb' ? s.ranges.slice(0, 1) : s.ranges).map((r) => ({
        lower: r.lower.map((v, c) => Math.min(v, channelMax(sp, c))) as Triple,
        upper: r.upper.map((v, c) => Math.min(v, channelMax(sp, c))) as Triple,
      })),
    }));
  const setTwo = (on: boolean) =>
    setSettings((s) => {
      if (!on) return { ...s, ranges: s.ranges.slice(0, 1) };
      if (s.ranges.length > 1) return s;
      const r = s.ranges[0] ?? FULL_RANGE('HSV');
      return {
        ...s,
        ranges: [
          { lower: [Math.min(r.lower[0], 170), r.lower[1], r.lower[2]], upper: [180, r.upper[1], r.upper[2]] },
          { lower: [0, r.lower[1], r.lower[2]], upper: [10, r.upper[1], r.upper[2]] },
        ],
      };
    });
  const setCleanup = (c: Cleanup) => setSettings((s) => ({ ...s, open: c === 'open' || c === 'both', close: c === 'close' || c === 'both' }));
  const setRegionPart = (part: 'x' | 'y' | 'width' | 'height', v: number) => {
    if (!shown || !regionPx) return;
    const r = { ...regionPx, [part]: v };
    r.width = Math.min(r.width, fw - r.x);
    r.height = Math.min(r.height, fh - r.y);
    setSettings((s) => ({ ...s, region: regionFromPixels(r, fw, fh) }));
  };

  // drawing: the frame with the region and the blobs, and the mask
  const viewRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = viewRef.current;
    if (!c || !shown) return;
    if (c.width !== fw || c.height !== fh) {
      c.width = fw;
      c.height = fh;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(shown, 0, 0);
    const k = Math.max(1, fw / 320);
    if (settings.region && regionPx) {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.rect(0, 0, fw, fh);
      ctx.rect(regionPx.x, regionPx.y, regionPx.width, regionPx.height);
      ctx.fill('evenodd');
      ctx.lineWidth = 1.5 * k;
      ctx.setLineDash([6 * k, 4 * k]);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(regionPx.x + 0.5, regionPx.y + 0.5, Math.max(0, regionPx.width - 1), Math.max(0, regionPx.height - 1));
      ctx.restore();
    }
    if (!run) return;
    const blobs = run.blobs;
    ctx.save();
    ctx.lineJoin = 'round';
    for (const [w, col] of [
      [3 * k, '#000'],
      [1.5 * k, '#fff'],
    ] as const) {
      ctx.lineWidth = w;
      ctx.strokeStyle = col;
      for (const b of blobs) {
        ctx.beginPath();
        b.contour.forEach((p, i) => (i ? ctx.lineTo(p.x + 0.5, p.y + 0.5) : ctx.moveTo(p.x + 0.5, p.y + 0.5)));
        ctx.closePath();
        ctx.stroke();
      }
    }
    const size = Math.round(11 * k);
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    blobs.slice(0, MAX_LABELS).forEach((b, i) => {
      const text = String(i + 1);
      const tw = ctx.measureText(text).width + 6 * k;
      const th = size + 4 * k;
      const x = Math.min(Math.max(0, b.bounds.x - tw - 2 * k), fw - tw);
      const y = Math.min(Math.max(0, b.bounds.y), fh - th);
      ctx.fillStyle = '#000';
      ctx.fillRect(x, y, tw, th);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, x + 3 * k, y + 2 * k);
    });
    ctx.restore();
  }, [shown, fw, fh, run, regionPx?.x, regionPx?.y, regionPx?.width, regionPx?.height, settings.region]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = maskRef.current;
    if (!c || !run || !fw) return;
    if (c.width !== fw || c.height !== fh) {
      c.width = fw;
      c.height = fh;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const out = ctx.createImageData(fw, fh);
    const r = regionPx && settings.region ? { x0: regionPx.x, y0: regionPx.y, x1: regionPx.x + regionPx.width, y1: regionPx.y + regionPx.height } : null;
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const p = y * fw + x;
        const inside = !r || (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);
        const v = run.mask[p] ? 255 : inside ? 0 : 56;
        out.data[p * 4] = v;
        out.data[p * 4 + 1] = v;
        out.data[p * 4 + 2] = v;
        out.data[p * 4 + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }, [run, fw, fh]); // eslint-disable-line react-hooks/exhaustive-deps

  // export
  const exportFolder = async () => {
    if (!frames.length) return;
    setBusy('export');
    try {
      const out: OutFile[] = [];
      const ex: ExportFrame[] = [];
      let unreadable = 0;
      for (const f of frames) {
        let r = results.get(f.id);
        if (!r || r.key !== key) {
          try {
            const data = await decodeFrame(f);
            r = { key, width: data.width, height: data.height, run: summarizeRun(runFrame(data, runSettingsFor(settings, data.width, data.height))) };
          } catch {
            r = { key, width: 0, height: 0, run: null };
          }
        }
        if (!r.run) {
          unreadable++;
          continue;
        }
        const file = frameFileName(ex.length, f.image.mime);
        out.push({ name: file, bytes: f.image.bytes, mime: f.image.mime });
        ex.push({ file, source: f.source, camera: f.camera, recording: f.recording, t: f.t, wallMs: f.wallMs, width: r.width, height: r.height, run: r.run });
      }
      if (!ex.length) {
        notify('No frame could be read, so nothing was exported.', 'err');
        return;
      }
      const first = { w: ex[0].width, h: ex[0].height };
      const firstFrame = frames.find((f) => f.camera) ?? null;
      const data = {
        settings,
        tunables: tunableValues(settings, ids, fields, refSize(firstFrame, first.w, first.h), first),
        javaLines: javaFieldLines(settings, ids, first),
        frames: ex,
      };
      const now = Date.now();
      const enc = new TextEncoder();
      const files = [
        { name: FRAME_RUN_JSON_NAME, bytes: enc.encode(frameRunJson(data, now)), mime: 'application/json' },
        { name: FRAME_RUN_README_NAME, bytes: enc.encode(frameRunReadme(data, now)), mime: 'text/plain' },
        ...out,
      ];
      const r = await saveFolder(files);
      if (r.canceled) return;
      const what = `${ex.length} ${ex.length === 1 ? 'frame' : 'frames'} and the values`;
      const msg = r.where
        ? `Exported ${what} to ${r.where}.`
        : `Downloaded ${r.saved} ${r.saved === 1 ? 'file' : 'files'}${r.skipped ? `; ${r.skipped} more need the Kinetic desktop app` : ''}.`;
      notify(`${msg}${unreadable ? ` ${unreadable} ${unreadable === 1 ? 'frame was' : 'frames were'} left out: the picture could not be read.` : ''}`, 'ok');
      setSaid(msg);
    } catch (e) {
      notifyError('Could not export the frame run', e);
    } finally {
      setBusy(null);
    }
  };

  // words
  const readList = tunableIdList(ids);
  const readWhy = seed ? null : !guessedList.length ? 'The robot publishes no tunables named lower, upper, or roi.' : null;
  const blobs = run?.blobs ?? [];
  const pct = run && regionPx ? maskPercent(run.maskPixels, regionPx) : 0;
  const pictureLabel = shown && current
    ? `Frame ${frames.indexOf(current) + 1} of ${frames.length}${current.camera ? ` from ${current.camera}` : ''}, ${blobCountText(blobs.length).toLowerCase()} outlined${blobs.length ? `, the ${Math.min(blobs.length, MAX_LABELS)} largest numbered` : ''}${settings.region ? ', with the region outlined' : ''}.`
    : 'No picture yet';
  const runSummary = !frames.length ? '' : ran < frames.length ? `Running every frame: ${ran} of ${frames.length} done.` : `Ran all ${frames.length} ${frames.length === 1 ? 'frame' : 'frames'} with these settings.`;

  return (
    <Modal
      title="Frame runs"
      onClose={onClose}
      width="min(1180px, calc((100vw - 32px) / var(--css-zoom, 1)))"
      actions={
        <>
          <button
            type="button"
            className={`btn ${busy === 'export' ? 'busy' : ''}`}
            onClick={() => void exportFolder()}
            disabled={!frames.length || !!busy}
            title={frames.length ? 'Write the frames, the values, and each frame’s blob stats to a new folder' : 'Add frames first'}
          >
            {busy !== 'export' && <Icon name="download" size={14} />} Export for VisionBench
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="vp-fr" data-vp="frame-runs">
        <span className="sr-only" role="status" aria-live="polite">
          {said}
        </span>
        <div className="vp-ct-top">
          {seed ? (
            <span className="vp-ct-chip">
              <Icon name="info" size={13} /> Made-up frames and tunables
            </span>
          ) : (
            <div className="vp-ct-seg" role="radiogroup" aria-label="Frames from" onKeyDown={(e) => rovingKeyDown(e, SOURCES, source, setSource)}>
              {SOURCES.map((s, i) => (
                <button key={s} type="button" role="radio" aria-checked={source === s} tabIndex={rovingTabIndex(SOURCES, source, i)} className={`btn small ${source === s ? 'on' : ''}`} onClick={() => setSource(s)}>
                  <Icon name={source === s ? 'check' : s === 'library' ? 'camera' : 'video'} size={13} /> {s === 'library' ? 'Frame library' : 'Recording'}
                </button>
              ))}
            </div>
          )}
          {!seed && source === 'library' && (
            <>
              <span className="vp-ct-chip">
                <Icon name="camera" size={13} /> {libFrames.length} {libFrames.length === 1 ? 'frame' : 'frames'} with a picture
              </span>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  onClose();
                  openFrameLibrary();
                }}
              >
                <Icon name="external" size={13} /> Open frame library
              </button>
            </>
          )}
          {!seed && source === 'recording' && isElectron && rec && recCam && (
            <>
              <select className="select small vp-fr-rec" aria-label="Recording" value={rec.file} onChange={(e) => setRecPick(e.target.value)} disabled={!!busy}>
                {recs?.map((r) => (
                  <option key={r.file} value={r.file}>
                    {recordingDisplayName(r.name)}
                  </option>
                ))}
              </select>
              {rec.cameras.length > 1 && (
                <select className="select small" aria-label="Recorded camera" value={recCam.camera} onChange={(e) => setRecCamPick(e.target.value)} disabled={!!busy}>
                  {rec.cameras.map((c) => (
                    <option key={c.camera} value={c.camera}>
                      {c.camera}
                    </option>
                  ))}
                </select>
              )}
              <label className="vp-ct-field">
                <span className="vp-ct-label">Frames</span>
                <input
                  className="input small mono vp-fl-count"
                  inputMode="numeric"
                  value={countText}
                  onChange={(e) => setCountText(e.target.value)}
                  aria-invalid={countOk ? undefined : true}
                  aria-describedby={`${uid}-n`}
                  disabled={!!busy}
                />
              </label>
              <button type="button" className={`btn small ${busy === 'load' ? 'busy' : ''}`} onClick={() => void loadRecording()} disabled={!countOk || !!busy}>
                {busy !== 'load' && <Icon name="video" size={13} />} Load frames
              </button>
            </>
          )}
        </div>
        {!seed && source === 'recording' && (
          <p className={`hint vp-ct-note ${countOk ? '' : 'vp-fl-bad'}`} id={`${uid}-n`}>
            {!isElectron
              ? 'Frames from recordings with camera video need the Kinetic desktop app.'
              : recs == null
                ? 'Looking for recordings with camera video.'
                : !rec || !recCam
                  ? 'No recording has camera video yet. Turn on Record camera video in the recorder on the Logs page.'
                  : countOk
                    ? `Spread evenly over ${recCam.frames.toLocaleString()} recorded ${recCam.frames === 1 ? 'frame' : 'frames'} of ${recCam.camera}. Nothing is added to the frame library.`
                    : `Enter a whole number from 1 to ${MAX_PULL}.`}
          </p>
        )}

        {!frames.length || !current ? (
          <EmptyState icon="camera" title={source === 'library' ? 'No frames with a picture' : 'No frames loaded'} compact>
            {source === 'library'
              ? 'Add camera pictures or recording frames in the frame library, then run them here.'
              : 'Choose a recording with camera video and load its frames.'}
          </EmptyState>
        ) : (
          <div className="vp-ct-main">
            <div className="vp-fr-left">
              <section className="vp-ct-pics" aria-label="Pictures">
                <figure className="vp-ct-fig">
                  <figcaption className="vp-ct-cap">
                    <Icon name="camera" size={13} /> Frame {frames.indexOf(current) + 1}
                    {current.camera ? ` · ${current.camera}` : ''}
                  </figcaption>
                  <div className="vp-ct-frame">
                    {shown ? (
                      <canvas ref={viewRef} className="vp-ct-canvas vp-fr-canvas" role="img" aria-label={pictureLabel} />
                    ) : (
                      <span className="hint vp-ct-empty">
                        <Icon name={imgProblem ? 'alert' : 'video'} size={16} /> {imgProblem ?? 'Reading the picture'}
                      </span>
                    )}
                  </div>
                  {shown && (
                    <p className="hint vp-ct-note mono">
                      {fw} × {fh} pixels
                    </p>
                  )}
                </figure>
                <figure className="vp-ct-fig">
                  <figcaption className="vp-ct-cap">
                    <Icon name="filter" size={13} /> Mask
                  </figcaption>
                  <div className="vp-ct-frame">
                    {shown && run ? (
                      <canvas ref={maskRef} className="vp-ct-canvas vp-fr-canvas" role="img" aria-label={`Mask: ${pct.toFixed(1)} percent of the ${settings.region ? 'region' : 'frame'} passes the bounds`} />
                    ) : (
                      <span className="hint vp-ct-empty">
                        <Icon name="filter" size={16} /> No mask yet
                      </span>
                    )}
                  </div>
                  {shown && run && (
                    <p className="hint vp-ct-note mono" data-vp="frame-run-pass">
                      {pct.toFixed(1)}% of the {settings.region ? 'region' : 'frame'} passes (white).
                    </p>
                  )}
                </figure>
              </section>
              <section className="vp-fr-blobs" aria-labelledby={`${uid}-blobs`}>
                <div className="vp-ct-row">
                  <h3 className="vp-ct-title" id={`${uid}-blobs`}>
                    Blobs
                  </h3>
                  <span className="vp-ct-chip" data-vp="frame-run-count">
                    <Icon name="eye" size={13} /> {blobCountText(blobs.length)}
                  </span>
                </div>
                {blobs.length === 0 ? (
                  <p className="hint vp-ct-note">{run ? 'No pixel of this frame passes the bounds after cleanup.' : 'The frame has not run yet.'}</p>
                ) : (
                  <div className="vp-fr-table-wrap scroll" tabIndex={0} role="region" aria-label="Blob stats">
                    <table className="vp-ct-table vp-fr-table" data-vp="blob-table">
                      <caption className="sr-only">Blob stats of this frame, largest contour area first</caption>
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          <th scope="col">Area</th>
                          <th scope="col">Density</th>
                          <th scope="col">Aspect</th>
                          <th scope="col">Circularity</th>
                          <th scope="col">Center</th>
                        </tr>
                      </thead>
                      <tbody>
                        {blobs.slice(0, MAX_BLOB_ROWS).map((b, i) => (
                          <tr key={i}>
                            <th scope="row" className="mono">
                              {i + 1}
                            </th>
                            <td className="mono">{statText(b.area, 1)}</td>
                            <td className="mono">{statText(b.density)}</td>
                            <td className="mono">{aspectText(b.aspect)}</td>
                            <td className="mono">{statText(b.circularity)}</td>
                            <td className="mono">
                              {statText(b.box.cx, 1)}, {statText(b.box.cy, 1)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {blobs.length > MAX_BLOB_ROWS && <p className="hint vp-ct-note">The {MAX_BLOB_ROWS} largest of {blobs.length} blobs are shown.</p>}
                <p className="hint vp-ct-note">
                  Area is the contour area in pixels. Density is area / hull area. Aspect is the box fit’s long side / short side (n/a for a line one
                  pixel wide). Circularity is 4πA / P², 1 for a circle.
                </p>
              </section>
            </div>

            <div className="vp-ct-side">
              <section className="vp-fl-index" aria-labelledby={`${uid}-frames`}>
                <h3 className="vp-ct-title" id={`${uid}-frames`}>
                  Frames
                </h3>
                <p className="hint vp-ct-note" data-vp="frame-run-progress" data-done={ran === frames.length ? 'true' : 'false'}>
                  {runSummary}
                </p>
                <ol className="vp-fl-list vp-fr-list scroll" data-vp="frame-run-list">
                  {frames.map((f, i) => {
                    const r = results.get(f.id);
                    const done = r?.key === key;
                    return (
                      <li key={f.id}>
                        <button type="button" className={`vp-fl-item ${current.id === f.id ? 'on' : ''}`} aria-current={current.id === f.id ? 'true' : undefined} onClick={() => setSelId(f.id)}>
                          <span className="vp-fl-thumb" aria-hidden>
                            {thumbs.get(f.id) ? <img src={thumbs.get(f.id)} alt="" /> : <Icon name="camera" size={18} />}
                          </span>
                          <span className="vp-fl-item-text">
                            <span className="vp-fl-item-kind">
                              Frame {i + 1} · {FRAME_SOURCE_LABELS[f.source]}
                            </span>
                            <span className="vp-fl-item-meta mono">
                              {f.camera ? `${f.camera} · ` : ''}
                              {!done ? 'Not run yet' : r.run ? blobCountText(r.run.blobCount) : 'Picture not readable'}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>

              <div className="vp-ct-group">
                <div className="vp-ct-row">
                  <h3 className="vp-ct-title">Threshold</h3>
                  <button type="button" className="btn ghost small" onClick={readFromRobot} disabled={!!readWhy} title={readWhy ?? 'Load the robot’s lower, upper, and region tunables'}>
                    <Icon name="refresh" size={13} /> Read from robot
                  </button>
                </div>
                <p className="hint vp-ct-note" data-vp="frame-run-tunables">
                  {readList.length ? `From ${listText(readList)}.` : (readWhy ?? 'Not read from the robot yet.')}
                </p>
                <div className="vp-ct-seg" role="radiogroup" aria-label="Color space" onKeyDown={(e) => rovingKeyDown(e, SPACES, settings.space, chooseSpace)}>
                  {SPACES.map((s, i) => (
                    <button key={s} type="button" role="radio" aria-checked={settings.space === s} tabIndex={rovingTabIndex(SPACES, settings.space, i)} className={`btn small ${settings.space === s ? 'on' : ''}`} onClick={() => chooseSpace(s)}>
                      {settings.space === s && <Icon name="check" size={13} />} {s}
                    </button>
                  ))}
                </div>
                {settings.space === 'HSV' && (
                  <label className="vp-ct-check">
                    <input type="checkbox" checked={two} onChange={(e) => setTwo(e.target.checked)} />
                    Two ranges (red wraps around hue 0)
                  </label>
                )}
                {ranges.map((r, i) => (
                  <div className="vp-ct-range" key={i} role="group" aria-labelledby={`${uid}-range${i}`}>
                    <h4 className="vp-ct-legend" id={`${uid}-range${i}`}>
                      {ranges.length > 1 ? (i === 0 ? 'Range 1 (high hues)' : 'Range 2 (low hues)') : 'Range'}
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
                        {CHANNELS[settings.space].map((name, c) => (
                          <tr key={name}>
                            <th scope="row">{name}</th>
                            <td>
                              <ChannelBox value={r.lower[c]} min={0} max={channelMax(settings.space, c)} label={`${name} min${ranges.length > 1 ? `, range ${i + 1}` : ''}`} onChange={(v) => setChannel(i, 'lower', c, v)} />
                            </td>
                            <td>
                              <ChannelBox value={r.upper[c]} min={0} max={channelMax(settings.space, c)} label={`${name} max${ranges.length > 1 ? `, range ${i + 1}` : ''}`} onChange={(v) => setChannel(i, 'upper', c, v)} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>

              <div className="vp-ct-group">
                <div className="vp-ct-row">
                  <h3 className="vp-ct-title">Region and cleanup</h3>
                  <button type="button" className="btn ghost small" onClick={() => setSettings((s) => ({ ...s, region: null }))} disabled={!settings.region}>
                    <Icon name="undo" size={13} /> Whole frame
                  </button>
                </div>
                <div className="vp-fr-region" role="group" aria-label="Region of interest in this frame’s pixels">
                  {(['x', 'y', 'width', 'height'] as const).map((part) => (
                    <label key={part} className="vp-fr-part">
                      <span className="vp-ct-label">{part === 'x' ? 'X' : part === 'y' ? 'Y' : part === 'width' ? 'Width' : 'Height'}</span>
                      {regionPx ? (
                        <ChannelBox
                          value={regionPx[part]}
                          min={part === 'width' || part === 'height' ? 1 : 0}
                          max={part === 'x' ? fw - 1 : part === 'y' ? fh - 1 : part === 'width' ? fw - regionPx.x : fh - regionPx.y}
                          label={`Region ${part}`}
                          onChange={(v) => setRegionPart(part, v)}
                        />
                      ) : (
                        <input className="input small mono vp-ct-num" value="" disabled aria-label={`Region ${part}`} />
                      )}
                    </label>
                  ))}
                </div>
                <p className="hint vp-ct-note">
                  {settings.region ? 'In this frame’s pixels; frames of another size use the same share of the picture.' : 'The whole frame. Edit a box to search only part of it.'} The
                  region is cropped first, as the SDK does.
                </p>
                <label className="vp-ct-field">
                  <span className="vp-ct-label">Cleanup</span>
                  <select className="select small" value={cleanup} onChange={(e) => setCleanup(e.target.value as Cleanup)}>
                    <option value="none">None</option>
                    <option value="open">Opening (removes specks)</option>
                    <option value="close">Closing (fills holes)</option>
                    <option value="both">Opening, then closing</option>
                  </select>
                </label>
              </div>
              <p className="hint vp-ct-note vp-ct-approx">
                <Icon name="info" size={13} /> Kinetic runs the frames as they were saved (JPEG or PNG). The robot sees the camera’s own pictures, so its
                numbers can differ a little.
              </p>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ UI audit seed

/** A made-up frame: a dark wall, a gray floor, yellow pieces that move, and (frame 2) a yellow line one pixel high. */
async function madeUpFrame(i: number): Promise<{ bytes: Uint8Array; width: number; height: number }> {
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
  ctx.fillStyle = '#f0c81e';
  ctx.beginPath();
  ctx.ellipse(70 + i * 40, 160, 34, 20, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(190 - i * 10, 180, 44, 30);
  if (i === 1) ctx.fillRect(40, 215, 120, 1);
  ctx.fillStyle = '#235ad7';
  ctx.beginPath();
  ctx.ellipse(250, 130, 26, 16, 0, 0, Math.PI * 2);
  ctx.fill();
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
  if (!blob) throw new Error('no picture');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}

function madeUpField(group: string, name: string, value: number[], label: string): TunableField {
  return { id: `${group}.${name}`, group, name, className: `org.example.${group}`, type: 'double[]', value, defaultValue: value, saved: false, modified: false, fixedLength: value.length, label };
}

/** Opens frame runs with made-up frames, settings, and tunables (nothing is read from a robot and nothing is written). */
async function seedFrameRuns(): Promise<string> {
  const base = new Date(2026, 0, 10, 14, 0, 0).getTime();
  const frames: RunFrame[] = [];
  for (let i = 0; i < 3; i++) {
    const pic = await madeUpFrame(i);
    frames.push({
      id: `audit-run-${i}`,
      source: i === 0 ? 'app' : 'sidecar',
      wallMs: base + i * 4000,
      camera: 'Webcam',
      ...(i ? { recording: 'recording-2026-01-10_14-00-00', lt: 1000 + i * 4000, t: i * 4 } : {}),
      image: { bytes: pic.bytes, mime: 'image/png', width: pic.width, height: pic.height },
      telemetry: {},
    });
  }
  const g = 'ColorPipeline';
  const fields = [madeUpField(g, 'lower', [20, 100, 100], 'Lower HSV'), madeUpField(g, 'upper', [35, 255, 255], 'Upper HSV'), madeUpField(g, 'roi', [-1, 0.2, 1, -1], 'Region of interest')];
  mountHost();
  useFrameRunsHost.setState((s) => ({
    open: true,
    key: s.key + 1,
    seed: {
      frames,
      fields,
      ids: { lower: [`${g}.lower`, ''], upper: [`${g}.upper`, ''], roi: `${g}.roi` },
      settings: { space: 'HSV', ranges: [{ lower: [20, 100, 100], upper: [35, 255, 255] }], region: { x: 0, y: 0.4, w: 1, h: 0.6 }, open: false, close: true },
      selected: 'audit-run-1',
    },
  }));
  return 'seeded';
}

if (import.meta.env.DEV) {
  const G = globalThis as typeof globalThis & { __kineticAudit?: unknown; __kineticFrameRunsSeed?: () => Promise<string> };
  if (G.__kineticAudit) G.__kineticFrameRunsSeed = seedFrameRuns;
}
