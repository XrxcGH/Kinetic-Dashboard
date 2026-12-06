// Camera video sidecar of a recording (item 7c S32, VISION-TOOLS-SPEC §4.7): off by default (Q4).  While a recording
// with video runs, each robot camera's stream (the CameraInfo url, as the Camera widget shows it) is sampled at most
// VIDEO_SIDECAR_MAX_FPS times a second, scaled to at most VIDEO_SIDECAR_MAX_WIDTH px wide, re-encoded as JPEG here in
// the renderer, and appended through recorderVideo.append with the same laptop time (lt, performance.now()) as the
// recording's JSONL lines.  When append answers capped (VIDEO_SIDECAR_MAX_BYTES, every camera together), the sidecar
// stops quietly and writes one note into the recording.  Laptop only: nothing on the robot changes.
// The pure parts (names, limits, the capture loop with injected sources) load in node for app/tests/vision/
// videoSidecar.test.mjs; streamSource() is the browser part (an <img> on the MJPEG stream and a canvas).
//   const side = new VideoSidecar([streamSource('Webcam', url, captureFps(cam.stream?.maxFps))], deps);
//   const stopLoop = startSidecarLoop(side);  ...  stopLoop(); await side.stop();
import { VIDEO_SIDECAR_MAX_BYTES, VIDEO_SIDECAR_MAX_FPS, VIDEO_SIDECAR_MAX_WIDTH, type VideoAppendResult } from '../../shared/ipc.ts';

/** JPEG quality of the re-encoded frames (0 to 1). */
export const VIDEO_JPEG_QUALITY = 0.7;
/** How often the capture loop checks which cameras are due (ms); well under one frame interval. */
export const VIDEO_TICK_MS = 40;
/** The size cap in whole megabytes, for the text the user reads (200). */
export const VIDEO_CAP_MB = Math.round(VIDEO_SIDECAR_MAX_BYTES / (1024 * 1024));
/** The note written into the recording when the video reaches the size cap. */
export const VIDEO_CAP_NOTE = `Camera video stopped at the ${VIDEO_CAP_MB} MB size cap. The recording went on without video.`;
/** The note written into the recording when competition mode turns on while the video runs. */
export const VIDEO_COMPETITION_NOTE = 'Camera video stopped: competition mode blocks camera streams from the robot. The recording went on without video.';

/**
 * A robot camera name as a plain file-name part (what recorderVideo accepts): letters, digits, spaces, '_' and '-';
 * anything else becomes '_', at most 64 characters, and never empty.
 */
export function sidecarCameraName(name: string): string {
  const s = String(name ?? '')
    .replace(/[^A-Za-z0-9 _-]/g, '_')
    .trim()
    .slice(0, 64)
    .trim();
  return s || 'camera';
}

/** The file-name parts of several cameras, made unique ("Webcam", "Webcam_2") when two clean up to the same one. */
export function uniqueCameraNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    const base = sidecarCameraName(n);
    let out = base;
    for (let i = 2; used.has(out.toLowerCase()); i++) out = `${base.slice(0, 60)}_${i}`;
    used.add(out.toLowerCase());
    return out;
  });
}

/** Frames per second to record a camera at: its reported stream rate when lower, never more than the limit. */
export function captureFps(streamFps?: number): number {
  return typeof streamFps === 'number' && Number.isFinite(streamFps) && streamFps > 0 ? Math.min(VIDEO_SIDECAR_MAX_FPS, streamFps) : VIDEO_SIDECAR_MAX_FPS;
}

/** The shortest time between two frames of one camera (ms) at `fps`, never shorter than the limit allows. */
export function frameIntervalMs(fps: number): number {
  return 1000 / captureFps(fps);
}

/** The recorded frame size: the picture's own when it is narrow enough, else scaled to the width limit (null when empty). */
export function scaledSize(width: number, height: number, maxWidth: number = VIDEO_SIDECAR_MAX_WIDTH): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const max = Math.min(maxWidth, VIDEO_SIDECAR_MAX_WIDTH);
  if (width <= max) return { width: Math.round(width), height: Math.round(height) };
  return { width: max, height: Math.max(1, Math.round((height * max) / width)) };
}

/**
 * true when a listed recording name (without .jsonl) is a sidecar index of another listed recording:
 * "<recording>.<camera>.frames" next to "<recording>".  The Recordings list hides those.
 */
export function isSidecarIndexName(name: string, recordings: ReadonlySet<string>): boolean {
  const m = /^(.+)\.([A-Za-z0-9_-][A-Za-z0-9 _-]{0,63})\.frames$/.exec(name);
  return !!m && recordings.has(m[1]);
}

/**
 * true when a saved sidecar of `bytes` (every camera together) stopped at the cap: within 1% of it.  A frame of at most
 * 640 px is far smaller than that 2 MB margin, so a sidecar this close could not take another frame.
 */
export function sidecarAtCap(bytes: number): boolean {
  return bytes >= VIDEO_SIDECAR_MAX_BYTES * 0.99;
}

/** One camera the sidecar records: its file-name part, its frame rate, and how to grab one JPEG frame. */
export interface SidecarSource {
  camera: string;
  fps: number;
  /** One JPEG frame of at most the width limit, or null while the stream has no picture yet. */
  grab(): Promise<Uint8Array | null>;
  /** Stops the stream. */
  close(): void;
}

export interface SidecarDeps {
  /** recorderVideo.append for this recording. */
  append(camera: string, lt: number, jpeg: Uint8Array): Promise<VideoAppendResult>;
  /** Writes a note into the recording at laptop time lt (the recorder's addMark). */
  note(label: string, lt: number): void;
  /** The recording's laptop clock (performance.now()). */
  now(): number;
  /** Called after every change of the status. */
  onChange?(status: SidecarStatus): void;
}

export interface SidecarStatus {
  /** The cameras still recording. */
  cameras: string[];
  frames: number;
  /** Sidecar bytes of the recording so far (the main process's count, every camera). */
  bytes: number;
  /** The size cap stopped the video. */
  capped: boolean;
  /** Nothing more is recorded (stopped, capped, or every camera failed). */
  stopped: boolean;
  /** Why the video stopped early, when it was not the cap. */
  error?: string;
}

interface CameraState {
  source: SidecarSource;
  interval: number;
  last: number | null;
  busy: boolean;
  done: boolean;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The capture loop of one recording's sidecar: call tick() often (startSidecarLoop), then stop(). */
export class VideoSidecar {
  private cams: CameraState[];
  private inFlight = new Set<Promise<void>>();
  private st: SidecarStatus;
  private deps: SidecarDeps;

  constructor(sources: readonly SidecarSource[], deps: SidecarDeps) {
    this.deps = deps;
    this.cams = sources.map((source) => ({ source, interval: frameIntervalMs(source.fps), last: null, busy: false, done: false }));
    this.st = { cameras: sources.map((s) => s.camera), frames: 0, bytes: 0, capped: false, stopped: sources.length === 0 };
  }

  get status(): SidecarStatus {
    return this.st;
  }

  /** Starts a grab for every camera that is due (one frame interval since its last grab, none in flight). */
  tick(): void {
    if (this.st.stopped) return;
    const now = this.deps.now();
    for (const c of this.cams) {
      if (c.done || c.busy || (c.last != null && now - c.last < c.interval)) continue;
      c.busy = true;
      c.last = now;
      const p = this.capture(c, now).finally(() => {
        c.busy = false;
        this.inFlight.delete(p);
      });
      this.inFlight.add(p);
    }
  }

  /** Resolves when no grab or append is in flight. */
  async idle(): Promise<void> {
    while (this.inFlight.size) await Promise.all([...this.inFlight]);
  }

  /**
   * Stops recording video early for a reason the recording keeps: one note, and the status says why.  The recording
   * goes on; stop() still waits for the frames in flight.
   */
  halt(reason: string): void {
    if (this.st.stopped) return;
    this.deps.note(reason, this.deps.now());
    this.finish({ error: reason });
  }

  /** Stops recording video, waits for the frames in flight, and closes the streams. */
  async stop(): Promise<void> {
    this.finish({});
    await this.idle();
  }

  private async capture(c: CameraState, lt: number): Promise<void> {
    let jpeg: Uint8Array | null;
    try {
      jpeg = await c.source.grab();
    } catch (e) {
      // This camera cannot be recorded (for example a stream that does not allow it); the others go on.
      this.dropCamera(c, `Camera video of ${c.source.camera} stopped: ${errText(e)}`, lt);
      return;
    }
    if (!jpeg || !jpeg.byteLength || c.done || this.st.stopped) return;
    let r: VideoAppendResult;
    try {
      r = await this.deps.append(c.source.camera, lt, jpeg);
    } catch (e) {
      if (this.st.stopped) return;
      const error = `Camera video stopped: ${errText(e)}`;
      this.deps.note(error, lt);
      this.finish({ error });
      return;
    }
    if (r.capped) {
      if (this.st.stopped) return;
      this.deps.note(VIDEO_CAP_NOTE, lt);
      this.finish({ capped: true, bytes: r.bytes });
      return;
    }
    this.update({ frames: this.st.frames + 1, bytes: r.bytes });
  }

  private dropCamera(c: CameraState, label: string, lt: number) {
    if (c.done) return;
    c.done = true;
    c.source.close();
    this.deps.note(label, lt);
    const cameras = this.cams.filter((x) => !x.done).map((x) => x.source.camera);
    this.update(cameras.length ? { cameras } : { cameras, stopped: true, error: label });
  }

  private finish(patch: Partial<SidecarStatus>) {
    for (const c of this.cams) {
      if (c.done) continue;
      c.done = true;
      c.source.close();
    }
    if (this.st.stopped) return;
    this.update({ ...patch, stopped: true, cameras: [] });
  }

  private update(patch: Partial<SidecarStatus>) {
    this.st = { ...this.st, ...patch };
    this.deps.onChange?.(this.st);
  }
}

/** Calls sidecar.tick() every VIDEO_TICK_MS until the returned function is called. */
export function startSidecarLoop(sidecar: VideoSidecar, everyMs: number = VIDEO_TICK_MS): () => void {
  const id = setInterval(() => sidecar.tick(), everyMs);
  sidecar.tick();
  return () => clearInterval(id);
}

/**
 * The browser source of one robot camera: a hidden <img> on its MJPEG stream (CORS, like the Camera widget's robot
 * cameras) and a canvas that scales each grabbed frame to the width limit and encodes it as JPEG.  A stream that fails
 * is tried again every 5 seconds.
 */
export function streamSource(camera: string, url: string, fps: number): SidecarSource {
  const img = document.createElement('img');
  img.crossOrigin = 'anonymous';
  img.alt = '';
  img.setAttribute('aria-hidden', 'true');
  img.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  let retry: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  const load = () => {
    if (!closed) img.src = `${url}${url.includes('?') ? '&' : '?'}k=${Date.now()}`;
  };
  img.onerror = () => {
    if (retry == null && !closed) {
      retry = setTimeout(() => {
        retry = null;
        load();
      }, 5000);
    }
  };
  document.body.appendChild(img);
  load();
  const canvas = document.createElement('canvas');
  return {
    camera,
    fps,
    async grab() {
      const size = closed ? null : scaledSize(img.naturalWidth, img.naturalHeight);
      if (!size) return null;
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, size.width, size.height);
      const blob = await new Promise<Blob | null>((res, rej) => {
        try {
          canvas.toBlob(res, 'image/jpeg', VIDEO_JPEG_QUALITY);
        } catch (e) {
          rej(new Error(`the camera server does not allow recording its picture (${errText(e)})`));
        }
      });
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
    },
    close() {
      closed = true;
      if (retry != null) clearTimeout(retry);
      img.onerror = null;
      img.removeAttribute('src');
      img.remove();
    },
  };
}
