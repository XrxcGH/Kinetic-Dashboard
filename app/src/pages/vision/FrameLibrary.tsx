// Frame library (VISION-TOOLS-SPEC §4.7; item 7c plan S33): a Vision tool dialog that keeps pictures with the telemetry
// at their moment.  Three sources: a camera picture (a PNG the app takes from a robot camera's stream here, or the
// Camera widget's Snapshot), a Limelight snapshot (capture-snapshot through the robot's Limelight proxy: the Limelight
// keeps the picture, the library keeps the moment and its telemetry), and frames pulled from a recording's camera
// video (evenly spaced here, or one frame from the recording viewer's Add to frame library).  The index is in time
// order (frameLibraryModel.ts, pure); export writes one JSON file through lib/files (pictures as data URLs).  The
// library lives in memory until the app closes or the user clears it; nothing is sent to the robot except the
// Limelight snapshot request.
//
// The UI audit fills the dialog with made-up frames through window.__kineticFrameLibrarySeed (dev builds, registered
// only while globalThis.__kineticAudit is set): nothing is captured from a robot and nothing is written.
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import type { VideoSidecarInfo } from '@shared/ipc';
import { Modal, askConfirm } from '../../components/Modal';
import { Icon, type IconName } from '../../components/icons';
import { notify, notifyError } from '../../components/toast';
import { EmptyState } from '../../components/pageKit';
import { fileStamp, saveBinaryFile, saveTextFile } from '../../lib/files';
import { isElectron, native } from '../../lib/ipc';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { robotFiles } from '../../robot/files';
import { cameraPostRefusal } from '../../robot/writeGate';
import { isLimelightCamera, readSidecarFrame, readSidecarIndex, useRobotCameras } from '../../widgets/special/CameraWidget';
import { isSidecarIndexName } from '../../robot/videoSidecar';
import { parseRecording } from '../logs/recording';
import { robotWallAt } from '../logs/robotLogParse';
import { createLimelightClient, type LimelightClient } from './limelightApi';
import {
  FRAME_LIBRARY_MAX,
  FRAME_SOURCE_LABELS,
  evenlySpaced,
  frameCounts,
  frameLibrary,
  frameLibraryJson,
  imageExtension,
  keyTelemetry,
  recordingDisplayName,
  sidecarWallMs,
  snapshotTelemetry,
  telemetryAt,
  telemetryText,
  type FrameEntry,
  type FrameSource,
  type TelemetrySnapshot,
} from './frameLibraryModel';
import './vision.css';
import './frameLibrary.css';

/** The Vision page's Tools entry, without `open` (tools.ts adds `open: openFrameLibrary`). */
export const FRAME_LIBRARY_TOOL = {
  id: 'frameLibrary',
  label: 'Frame library',
  hint: 'Keep and export camera frames.',
} as const;

// ------------------------------------------------------------------------------------------------ host

const useFrameLibraryHost = create<{ open: boolean }>(() => ({ open: false }));
let hostRoot: Root | null = null;

function FrameLibraryHost() {
  const open = useFrameLibraryHost((s) => s.open);
  return open ? <FrameLibrary onClose={() => useFrameLibraryHost.setState({ open: false })} /> : null;
}

/** Opens the frame library (a dialog). The first call mounts its own small host under document.body. */
export function openFrameLibrary(): void {
  if (!hostRoot) {
    const el = document.createElement('div');
    el.dataset.host = 'frame-library';
    document.body.appendChild(el);
    hostRoot = createRoot(el);
    hostRoot.render(<FrameLibraryHost />);
  }
  useFrameLibraryHost.setState({ open: true });
}

// ------------------------------------------------------------------------------------------------ pictures

// One object URL per library picture, made when first shown and revoked when the frame leaves the library.
const urls = new Map<string, { bytes: Uint8Array; url: string }>();
frameLibrary.subscribe(() => {
  const ids = new Set(frameLibrary.list().map((e) => e.id));
  for (const [id, u] of urls) {
    if (!ids.has(id)) {
      URL.revokeObjectURL(u.url);
      urls.delete(id);
    }
  }
});

function pictureUrl(e: FrameEntry): string | null {
  if (!e.image) return null;
  let u = urls.get(e.id);
  if (!u || u.bytes !== e.image.bytes) {
    if (u) URL.revokeObjectURL(u.url);
    u = { bytes: e.image.bytes, url: URL.createObjectURL(new Blob([e.image.bytes.slice().buffer as ArrayBuffer], { type: e.image.mime })) };
    urls.set(e.id, u);
  }
  return u.url;
}

const STREAM_WAIT_MS = 5000;

/**
 * One PNG from a camera's MJPEG stream: a hidden <img> on the stream (CORS, like the Camera widget's robot cameras),
 * drawn on a canvas once it has a picture.  Rejects with a plain reason when the stream has no picture in time or the
 * camera server does not allow it to be read.
 */
async function grabStreamPng(url: string, camera: string): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const img = document.createElement('img');
  img.crossOrigin = 'anonymous';
  img.alt = '';
  img.setAttribute('aria-hidden', 'true');
  img.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.appendChild(img);
  try {
    await new Promise<void>((resolve, reject) => {
      const started = Date.now();
      const id = window.setInterval(() => {
        if (img.naturalWidth > 0) {
          window.clearInterval(id);
          resolve();
        } else if (Date.now() - started > STREAM_WAIT_MS) {
          window.clearInterval(id);
          reject(new Error(`No picture from ${camera} within ${STREAM_WAIT_MS / 1000} seconds.`));
        }
      }, 100);
      img.onerror = () => {
        window.clearInterval(id);
        reject(new Error(`${camera} did not answer, or its camera server does not allow the app to read its picture.`));
      };
      img.src = `${url}${url.includes('?') ? '&' : '?'}k=${Date.now()}`;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('This computer could not draw the picture.');
    ctx.drawImage(img, 0, 0);
    let blob: Blob | null;
    try {
      blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
    } catch {
      throw new Error('The camera server does not allow the app to read its picture (no CORS header).');
    }
    if (!blob) throw new Error('This computer could not save the picture.');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height };
  } finally {
    img.onerror = null;
    img.removeAttribute('src');
    img.remove();
  }
}

let llClient: LimelightClient | null = null;
/**
 * The library's Limelight client: requests through the robot's camera proxy (robot/files cameraProxy), none in
 * competition mode, and POSTs only when the robot-write gate allows them.
 */
function limelight(): LimelightClient {
  return (llClient ??= createLimelightClient({ url: (p) => robotFiles().cameraProxy(p), blocked: () => robotRequestsBlocked(), writeGate: cameraPostRefusal }));
}

/** The telemetry of this moment (the robot store's values, live or replayed). */
const liveTelemetry = (): TelemetrySnapshot => snapshotTelemetry(useRobot.getState().values);

// ------------------------------------------------------------------------------------------------ recordings

export interface VideoRecording {
  name: string;
  file: string;
  cameras: VideoSidecarInfo[];
}

/** The listed recordings with camera video, newest first (the 50 newest recordings are looked at). */
export async function listVideoRecordings(): Promise<VideoRecording[]> {
  const all = await native.recorder.list();
  const names = new Set(all.map((r) => r.name));
  // the sidecar index files (<recording>.<camera>.frames) are not recordings
  const recs = all.filter((r) => !isSidecarIndexName(r.name, names)).slice(0, 50);
  const out: VideoRecording[] = [];
  await Promise.all(
    recs.map(async (r) => {
      const cams = (await native.recorderVideo.list(r.file).catch(() => [] as VideoSidecarInfo[])).filter((c) => c.frames > 0);
      if (cams.length) out.push({ name: r.name, file: r.file, cameras: cams });
    }),
  );
  return out.sort((a, b) => recs.findIndex((r) => r.file === a.file) - recs.findIndex((r) => r.file === b.file));
}

/** `count` frames spread over one recorded camera, each with the recording's telemetry at its time. */
export async function framesFromRecording(rec: VideoRecording, camera: VideoSidecarInfo, count: number): Promise<Omit<FrameEntry, 'id'>[]> {
  const [index, text] = await Promise.all([readSidecarIndex(rec.file, camera.camera, camera.frames), native.recorder.read(rec.file)]);
  const parsed = parseRecording(rec.name, text);
  const t0 = parsed.entries[0]?.lt ?? index[0]?.lt ?? 0;
  const picks = evenlySpaced(index, count);
  const out: Omit<FrameEntry, 'id'>[] = [];
  for (const e of picks) {
    const bytes = await readSidecarFrame(rec.file, camera.camera, e);
    out.push({
      source: 'sidecar',
      wallMs: sidecarWallMs(rec.name, t0, e.lt, robotWallAt(parsed.entries, e.lt)) ?? Date.now(),
      camera: camera.camera,
      recording: recordingDisplayName(rec.name),
      lt: e.lt,
      t: (e.lt - t0) / 1000,
      image: { bytes: bytes.slice(), mime: 'image/jpeg' },
      telemetry: telemetryAt(parsed.entries, e.lt),
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ dialog

const SOURCE_ICONS: Record<FrameSource, IconName> = { app: 'camera', limelight: 'record', sidecar: 'video' };

/** "2:14:05 PM", with the date in front when it is not today. */
function timeText(ms: number): string {
  const d = new Date(ms);
  const clock = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? clock : `${d.toLocaleDateString()} ${clock}`;
}

/** "3 frames: 1 camera picture and 2 recording frames". */
function summaryText(entries: readonly FrameEntry[]): string {
  const c = frameCounts(entries);
  const parts = [
    c.app ? `${c.app} ${c.app === 1 ? 'camera picture' : 'camera pictures'}` : '',
    c.limelight ? `${c.limelight} ${c.limelight === 1 ? 'Limelight snapshot' : 'Limelight snapshots'}` : '',
    c.sidecar ? `${c.sidecar} ${c.sidecar === 1 ? 'recording frame' : 'recording frames'}` : '',
  ].filter(Boolean);
  const list = parts.length > 2 ? `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}` : parts.join(' and ');
  return `${entries.length} ${entries.length === 1 ? 'frame' : 'frames'}: ${list}.`;
}

export const MAX_PULL = 50;

function FrameLibrary({ onClose }: { onClose(): void }) {
  const uid = useId();
  const entries = useSyncExternalStore(frameLibrary.subscribe, frameLibrary.list);
  const [selected, setSelected] = useState<string | null>(null);
  const current = entries.find((e) => e.id === selected) ?? entries[entries.length - 1] ?? null;
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState<'camera' | 'limelight' | 'recording' | null>(null);

  // the robot: its cameras, and whether it has a Limelight
  const connected = useRobot((s) => s.status === 'connected');
  const replay = useRobot((s) => s.source === 'replay');
  const blocked = useRobot(robotRequestsBlocked);
  const cameras = useRobotCameras(connected && !replay);
  const topics = useRobot((s) => s.topics);
  const hasLimelight = useMemo(() => cameras.some((c) => isLimelightCamera(c.name)) || Object.keys(topics).some((t) => t.startsWith('Limelight/')), [cameras, topics]);
  const [camPick, setCamPick] = useState('');
  const cam = cameras.find((c) => c.name === camPick) ?? cameras[0];
  const live = connected && !replay && !blocked;
  const cameraWhy = blocked
    ? 'Competition mode is on, so Kinetic reads no camera from the robot.'
    : replay
      ? 'A replay is playing. Camera pictures come from a connected robot.'
      : !connected
        ? 'Connect to the robot to take a camera picture or a Limelight snapshot.'
        : !cameras.length
          ? 'This robot has no camera the app can show.'
          : null;
  const limelightWhy = cameraWhy && cameraWhy !== 'This robot has no camera the app can show.' ? cameraWhy : !hasLimelight ? 'This robot has no Limelight.' : null;

  // recordings with camera video (desktop app)
  const [recs, setRecs] = useState<VideoRecording[] | null>(null);
  const [recPick, setRecPick] = useState('');
  const [recCamPick, setRecCamPick] = useState('');
  const [countText, setCountText] = useState('10');
  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    listVideoRecordings().then(
      (r) => alive && setRecs(r),
      () => alive && setRecs([]),
    );
    return () => {
      alive = false;
    };
  }, []);
  const rec = recs?.find((r) => r.file === recPick) ?? recs?.[0];
  const recCam = rec?.cameras.find((c) => c.camera === recCamPick) ?? rec?.cameras[0];
  const count = Number(countText);
  const countOk = Number.isInteger(count) && count >= 1 && count <= MAX_PULL;

  const added = (list: FrameEntry[], dropped: number, what: string) => {
    if (list.length) setSelected(list[list.length - 1].id);
    const msg = `Added ${what} to the frame library.${dropped ? ` The ${dropped === 1 ? 'oldest frame was' : `${dropped} oldest frames were`} dropped: it keeps the newest ${FRAME_LIBRARY_MAX}.` : ''}`;
    setSaid(msg);
    notify(msg, 'ok');
  };

  const capturePicture = async () => {
    if (!cam) return;
    setBusy('camera');
    try {
      const telemetry = liveTelemetry();
      const wallMs = Date.now();
      const png = await grabStreamPng(robotFiles().cameraProxy(cam.url), cam.name);
      const r = frameLibrary.add([{ source: 'app', wallMs, camera: cam.name, image: { bytes: png.bytes, mime: 'image/png', width: png.width, height: png.height }, telemetry }]);
      added(r.added, r.dropped, `a picture from ${cam.name}`);
    } catch (e) {
      notifyError('Could not take a camera picture', e);
      setSaid('Could not take a camera picture.');
    } finally {
      setBusy(null);
    }
  };

  const limelightSnapshot = async () => {
    setBusy('limelight');
    try {
      const telemetry = liveTelemetry();
      const wallMs = Date.now();
      const a = await limelight().post('capture-snapshot');
      if (!a.ok) {
        notify(a.message, 'err');
        setSaid(a.message);
        return;
      }
      const r = frameLibrary.add([
        {
          source: 'limelight',
          wallMs,
          camera: 'Limelight',
          telemetry,
          note: 'The Limelight saved this snapshot itself. Open its web page from the Limelight card to see or download it.',
        },
      ]);
      added(r.added, r.dropped, 'a Limelight snapshot');
    } finally {
      setBusy(null);
    }
  };

  const pullFrames = async () => {
    if (!rec || !recCam || !countOk) return;
    setBusy('recording');
    try {
      const list = await framesFromRecording(rec, recCam, count);
      const r = frameLibrary.add(list);
      added(r.added, r.dropped, `${list.length} ${list.length === 1 ? 'frame' : 'frames'} of ${recCam.camera} from ${recordingDisplayName(rec.name)}`);
    } catch (e) {
      notifyError('Could not read frames from the recording', e);
      setSaid('Could not read frames from the recording.');
    } finally {
      setBusy(null);
    }
  };

  const exportJson = async () => {
    try {
      const path = await saveTextFile(`frame-library_${fileStamp()}.json`, frameLibraryJson(entries), [{ name: 'JSON', extensions: ['json'] }], 'application/json');
      if (path) notify(`Exported ${entries.length} ${entries.length === 1 ? 'frame' : 'frames'}${path !== 'download' ? ` to ${path}` : ''}.`, 'ok');
    } catch (e) {
      notifyError('Could not export the frame library', e);
    }
  };

  const clearAll = async () => {
    const ok = await askConfirm({
      title: 'Clear the frame library?',
      message: `All ${entries.length} ${entries.length === 1 ? 'frame goes' : 'frames go'} from the library. Export first to keep them. This cannot be undone.`,
      okLabel: 'Clear all',
      danger: true,
    });
    if (ok) {
      frameLibrary.clear();
      setSaid('The frame library is empty.');
    }
  };

  return (
    <Modal
      title="Frame library"
      onClose={onClose}
      width="min(1040px, calc((100vw - 32px) / var(--css-zoom, 1)))"
      actions={
        <>
          <button type="button" className="btn" onClick={() => void clearAll()} disabled={!entries.length}>
            <Icon name="trash" size={14} /> Clear all
          </button>
          <button type="button" className="btn" onClick={() => void exportJson()} disabled={!entries.length}>
            <Icon name="download" size={14} /> Export
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="vp-fl" data-vp="frame-library">
        <section className="vp-fl-add" aria-label="Add frames">
          <div className="vp-fl-group">
            <h3 className="vp-fl-title">From the robot</h3>
            <div className="vp-fl-row">
              {cameras.length > 1 && (
                <select className="select" aria-label="Camera" value={cam?.name ?? ''} onChange={(e) => setCamPick(e.target.value)} disabled={!!busy}>
                  {cameras.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className={`btn ${busy === 'camera' ? 'busy' : ''}`}
                onClick={() => void capturePicture()}
                disabled={!live || !cam || !!busy}
                title={cameraWhy ?? `Take a PNG picture from ${cam?.name ?? 'the camera'} with the telemetry of this moment`}
              >
                {busy !== 'camera' && <Icon name="camera" size={14} />} Camera picture
              </button>
              <button
                type="button"
                className={`btn ${busy === 'limelight' ? 'busy' : ''}`}
                onClick={() => void limelightSnapshot()}
                disabled={!!limelightWhy || !!busy}
                title={limelightWhy ?? 'Ask the Limelight to save a snapshot, and keep this moment with its telemetry'}
              >
                {busy !== 'limelight' && <Icon name="record" size={14} />} Limelight snapshot
              </button>
            </div>
            <p className="hint vp-fl-note">{cameraWhy ?? limelightWhy ?? 'The Camera widget’s Snapshot button adds its picture here too.'}</p>
          </div>
          <div className="vp-fl-group">
            <h3 className="vp-fl-title">From a recording</h3>
            {!isElectron ? (
              <p className="hint vp-fl-note">Frames from recordings with camera video need the Kinetic desktop app.</p>
            ) : recs == null ? (
              <p className="hint vp-fl-note">Looking for recordings with camera video.</p>
            ) : !rec || !recCam ? (
              <p className="hint vp-fl-note">No recording has camera video yet. Turn on Record camera video in the recorder on the Logs page.</p>
            ) : (
              <>
                <div className="vp-fl-row">
                  <select className="select vp-fl-grow" aria-label="Recording" value={rec.file} onChange={(e) => setRecPick(e.target.value)} disabled={!!busy}>
                    {recs.map((r) => (
                      <option key={r.file} value={r.file}>
                        {recordingDisplayName(r.name)}
                      </option>
                    ))}
                  </select>
                  {rec.cameras.length > 1 && (
                    <select className="select" aria-label="Recorded camera" value={recCam.camera} onChange={(e) => setRecCamPick(e.target.value)} disabled={!!busy}>
                      {rec.cameras.map((c) => (
                        <option key={c.camera} value={c.camera}>
                          {c.camera}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="vp-fl-row">
                  <label className="vp-fl-label" htmlFor={`${uid}-n`}>
                    Frames
                  </label>
                  <input
                    id={`${uid}-n`}
                    className="input small mono vp-fl-count"
                    inputMode="numeric"
                    value={countText}
                    onChange={(e) => setCountText(e.target.value)}
                    aria-invalid={countOk ? undefined : true}
                    aria-describedby={`${uid}-n-hint`}
                    disabled={!!busy}
                  />
                  <button type="button" className={`btn ${busy === 'recording' ? 'busy' : ''}`} onClick={() => void pullFrames()} disabled={!countOk || !!busy}>
                    {busy !== 'recording' && <Icon name="video" size={14} />} Add frames
                  </button>
                </div>
                <p className={`hint vp-fl-note ${countOk ? '' : 'vp-fl-bad'}`} id={`${uid}-n-hint`}>
                  {countOk
                    ? `Spread evenly over ${recCam.frames.toLocaleString()} recorded ${recCam.frames === 1 ? 'frame' : 'frames'} of ${recCam.camera}. One frame at a time: Add to frame library in the recording viewer.`
                    : `Enter a whole number from 1 to ${MAX_PULL}.`}
                </p>
              </>
            )}
          </div>
        </section>
        <span className="sr-only" role="status" aria-live="polite">
          {said}
        </span>
        {entries.length === 0 || !current ? (
          <EmptyState icon="camera" title="No frames yet" compact>
            Take a camera picture or a Limelight snapshot, or add frames from a recording with camera video. Each frame keeps the
            telemetry of its moment.
          </EmptyState>
        ) : (
          <div className="vp-fl-main">
            <section className="vp-fl-index" aria-labelledby={`${uid}-idx`}>
              <h3 className="vp-fl-title" id={`${uid}-idx`}>
                Frames
              </h3>
              <p className="hint vp-fl-note">
                {summaryText(entries)} In time order; it keeps the newest {FRAME_LIBRARY_MAX}.
              </p>
              <ol className="vp-fl-list scroll" data-vp="frame-index">
                {entries.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      className={`vp-fl-item ${current.id === e.id ? 'on' : ''}`}
                      aria-current={current.id === e.id ? 'true' : undefined}
                      onClick={() => setSelected(e.id)}
                    >
                      <FrameThumb entry={e} />
                      <span className="vp-fl-item-text">
                        <span className="vp-fl-item-kind">
                          <Icon name={SOURCE_ICONS[e.source]} size={13} /> {FRAME_SOURCE_LABELS[e.source]}
                        </span>
                        <span className="vp-fl-item-meta mono">
                          {timeText(e.wallMs)}
                          {e.camera ? ` · ${e.camera}` : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
            <FrameDetail entry={current} />
          </div>
        )}
      </div>
    </Modal>
  );
}

function FrameThumb({ entry }: { entry: FrameEntry }) {
  const url = pictureUrl(entry);
  return (
    <span className="vp-fl-thumb" aria-hidden>
      {url ? <img src={url} alt="" /> : <Icon name={SOURCE_ICONS[entry.source]} size={18} />}
    </span>
  );
}

function FrameDetail({ entry }: { entry: FrameEntry }) {
  const uid = useId();
  const url = pictureUrl(entry);
  const keys = keyTelemetry(entry.telemetry, 6);
  const all = Object.entries(entry.telemetry);
  const saveImage = async () => {
    if (!entry.image) return;
    try {
      const ext = imageExtension(entry.image.mime);
      const path = await saveBinaryFile(`frame_${fileStamp(new Date(entry.wallMs))}.${ext}`, entry.image.bytes, [{ name: ext.toUpperCase(), extensions: [ext] }], entry.image.mime);
      if (path) notify(`Saved the picture${path !== 'download' ? ` to ${path}` : ''}.`, 'ok');
    } catch (e) {
      notifyError('Could not save the picture', e);
    }
  };
  const where = entry.source === 'sidecar' && entry.recording ? `${entry.recording}${entry.t != null ? `, ${entry.t.toFixed(2)} s in` : ''}` : null;
  return (
    <section className="vp-fl-detail" aria-labelledby={`${uid}-h`} data-vp="frame-detail">
      <h3 className="vp-fl-title" id={`${uid}-h`}>
        <Icon name={SOURCE_ICONS[entry.source]} size={14} /> {FRAME_SOURCE_LABELS[entry.source]}
      </h3>
      <div className="vp-fl-picture">
        {url ? (
          <img src={url} alt={`${FRAME_SOURCE_LABELS[entry.source]}${entry.camera ? ` from ${entry.camera}` : ''} at ${timeText(entry.wallMs)}`} />
        ) : (
          <span className="hint">The Limelight keeps this picture.</span>
        )}
      </div>
      <dl className="vp-fl-facts">
        <dt>Time</dt>
        <dd className="mono">{timeText(entry.wallMs)}</dd>
        {entry.camera && (
          <>
            <dt>Camera</dt>
            <dd>{entry.camera}</dd>
          </>
        )}
        {where && (
          <>
            <dt>Recording</dt>
            <dd>{where}</dd>
          </>
        )}
        {entry.image?.width && entry.image.height ? (
          <>
            <dt>Size</dt>
            <dd className="mono">
              {entry.image.width} × {entry.image.height}
            </dd>
          </>
        ) : null}
      </dl>
      {entry.note && <p className="hint vp-fl-note">{entry.note}</p>}
      <div className="vp-fl-telemetry">
        <h4 className="vp-fl-subtitle">Telemetry at this moment</h4>
        {all.length === 0 ? (
          <p className="hint vp-fl-note">No telemetry was sent at this moment.</p>
        ) : (
          <>
            <dl className="vp-fl-values">
              {keys.map(([k, v]) => (
                <div key={k} className="vp-fl-value">
                  <dt className="mono">{k}</dt>
                  <dd className="mono">{telemetryText(v)}</dd>
                </div>
              ))}
            </dl>
            {all.length > keys.length && (
              <details className="vp-fl-all">
                <summary>All {all.length} values</summary>
                <dl className="vp-fl-values scroll">
                  {all.map(([k, v]) => (
                    <div key={k} className="vp-fl-value">
                      <dt className="mono">{k}</dt>
                      <dd className="mono">{telemetryText(v)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </>
        )}
      </div>
      <div className="vp-fl-actions">
        {entry.image && (
          <button type="button" className="btn small" onClick={() => void saveImage()}>
            <Icon name="download" size={14} /> Save picture
          </button>
        )}
        <button type="button" className="btn ghost small" onClick={() => frameLibrary.remove(entry.id)} title="Take this frame out of the library">
          <Icon name="x" size={14} /> Remove
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ UI audit seed

/** A made-up camera picture: a gradient, a grid, and a dark square standing in for a tag, as PNG or JPEG bytes. */
async function madeUpPicture(i: number, mime: 'image/png' | 'image/jpeg'): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const w = 320;
  const h = 240;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `hsl(${(i * 47) % 360} 30% 55%)`);
  g.addColorStop(1, `hsl(${(i * 47 + 90) % 360} 30% 30%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  for (let x = 0; x <= w; x += 40) ctx.strokeRect(x, 0, 0.5, h);
  for (let y = 0; y <= h; y += 40) ctx.strokeRect(0, y, w, 0.5);
  ctx.fillStyle = '#fff';
  ctx.fillRect(110 + i * 12, 70, 80, 80);
  ctx.fillStyle = '#111';
  ctx.fillRect(122 + i * 12, 82, 56, 56);
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, mime, 0.8));
  if (!blob) throw new Error('no picture');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}

/** Opens the library and fills it with made-up frames of every source (nothing is captured and nothing is written). */
async function seedFrameLibrary(): Promise<string> {
  const base = new Date(2026, 0, 10, 14, 0, 0).getTime();
  const telemetry = (i: number): TelemetrySnapshot => ({
    'Limelight/tx': Math.round((4.2 - i * 1.3) * 100) / 100,
    'Limelight/ty': Math.round((-2.1 + i * 0.4) * 100) / 100,
    'Limelight/valid': i % 3 !== 2,
    'Field/Pose': [24 + i * 6, 36 - i * 2, 90 - i * 5],
    'Drive/speed': Math.round(i * 7.5 * 10) / 10,
    'Shooter/rpm': 3000 + i * 50,
    'Shooter/ready': i > 1,
    'OpMode/name': 'Demo TeleOp',
  });
  const entries: FrameEntry[] = [];
  for (let i = 0; i < 6; i++) {
    const source: FrameSource = i === 2 ? 'limelight' : i >= 3 ? 'sidecar' : 'app';
    const pic = source === 'limelight' ? null : await madeUpPicture(i, source === 'app' ? 'image/png' : 'image/jpeg');
    entries.push({
      id: `audit-${i}`,
      source,
      wallMs: base + i * 9000,
      camera: source === 'limelight' ? 'Limelight' : 'Webcam',
      ...(source === 'sidecar' ? { recording: 'recording-2026-01-10_14-00-27', lt: 1000 + i * 2000, t: i * 2 } : {}),
      ...(pic ? { image: { bytes: pic.bytes, mime: source === 'app' ? 'image/png' : 'image/jpeg', width: pic.width, height: pic.height } } : {}),
      ...(source === 'limelight' ? { note: 'The Limelight saved this snapshot itself. Open its web page from the Limelight card to see or download it.' } : {}),
      telemetry: telemetry(i),
    });
  }
  openFrameLibrary();
  frameLibrary.replaceAll(entries);
  return 'seeded';
}

if (import.meta.env.DEV) {
  const G = globalThis as typeof globalThis & { __kineticAudit?: unknown; __kineticFrameLibrarySeed?: () => Promise<string> };
  if (G.__kineticAudit) G.__kineticFrameLibrarySeed = seedFrameLibrary;
}
