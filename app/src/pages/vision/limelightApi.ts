// The Vision page's Limelight client (VISION-TOOLS-SPEC §4.5 and §3.6; item 7c plan S13).  Every request goes through
// the robot: Kinetic's allow-listed REST proxy at /limelight/api/<path> on the robot's port (core/LimelightApi.java),
// never straight to the Limelight.  The caller passes the URL builder (the robot files service's cameraProxy), the
// competition mode gate (robotRequestsBlocked), and the robot-write gate for POSTs (robot/writeGate.ts
// cameraPostRefusal), so this file has no runtime imports and node tests load it directly with a fake fetch.
//
// Limits: the proxy has a 2 s connect and a 3 s read timeout, but the read timeout is per read, so a slow answer can
// take longer; the client has its own deadline (LIMELIGHT_DEADLINE_MS).  The proxy runs one request per path at a time
// (409 for a second one), so the client shares a GET that is already running and never sends a POST twice.  Requests
// carry no custom headers: a POST from the app's own origin (file://, null, or localhost) is what the proxy accepts.

/** The proxy's route on the robot's port. */
export const LIMELIGHT_ROUTE = '/limelight/api';
/** The paths the proxy forwards with GET. */
export const LIMELIGHT_GET_PATHS = ['status', 'results', 'hwreport', 'pipeline-atindex'] as const;
/** The paths the proxy forwards with POST. */
export const LIMELIGHT_POST_PATHS = ['pipeline-switch', 'capture-snapshot'] as const;
export type LimelightGetPath = (typeof LIMELIGHT_GET_PATHS)[number];
export type LimelightPostPath = (typeof LIMELIGHT_POST_PATHS)[number];
/** The client's own deadline for one request, in milliseconds (longer than the proxy's 2 s connect plus 3 s read). */
export const LIMELIGHT_DEADLINE_MS = 6000;
/** The Limelight's pipeline slots (0 to 9). */
export const LIMELIGHT_PIPELINE_SLOTS = 10;

export type LimelightQuery = Record<string, string | number | undefined>;

/** The path on the robot for a Limelight path: `/limelight/api/<path>` plus the query, such as `?index=2`. */
export function limelightApiPath(path: LimelightGetPath | LimelightPostPath, query?: LimelightQuery): string {
  const q = Object.entries(query ?? {})
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return `${LIMELIGHT_ROUTE}/${path}${q ? `?${q}` : ''}`;
}

// ------------------------------------------------------------------------------------------------ answers

/** Why a request failed, in the words the card shows. */
export type LimelightFailure =
  | 'competition'
  | 'forbidden'
  | 'noProxy'
  | 'busy'
  | 'tooLarge'
  | 'unavailable'
  | 'badRequest'
  | 'http'
  | 'timeout'
  | 'network'
  | 'badAnswer';

export type LimelightAnswer<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number | null; failure: LimelightFailure; message: string };

/** The one-line message for each failure (`http` adds the status code). */
export const LIMELIGHT_LINES = {
  competition: 'Competition mode is on, so the Limelight proxy is off and Kinetic sends nothing to the Limelight.',
  forbidden: 'The robot refused this Limelight request: it is not on the proxy’s allowed list, or it did not come from the Kinetic app.',
  noProxy: 'This robot has no Limelight proxy. Update the Kinetic library in the robot code to use this card.',
  busy: 'The same Limelight request is still running. Try again in a moment.',
  tooLarge: 'The Limelight’s answer is larger than 1 MB, so the robot did not pass it on.',
  unavailable: 'The Limelight proxy is off or the Limelight did not answer: no Limelight 3A found, competition mode on the robot, or no answer in time.',
  badRequest: 'The robot could not forward this request to the Limelight.',
  timeout: `The robot did not answer within ${LIMELIGHT_DEADLINE_MS / 1000} seconds.`,
  network: 'The robot did not answer. Check the connection to the robot.',
  badAnswer: 'The Limelight’s answer could not be read.',
} as const;

/** The failure for an HTTP status that is not a success, and its one-line message. */
export function failureOfStatus(status: number): { failure: LimelightFailure; message: string } {
  const f: LimelightFailure =
    status === 403
      ? 'forbidden'
      : status === 404
        ? 'noProxy'
        : status === 409
          ? 'busy'
          : status === 502
            ? 'tooLarge'
            : status === 503
              ? 'unavailable'
              : status === 400
                ? 'badRequest'
                : 'http';
  return { failure: f, message: f === 'http' ? `The Limelight answered with error ${status}.` : LIMELIGHT_LINES[f] };
}

// ------------------------------------------------------------------------------------------------ client

type FetchLike = (url: string, init?: { method?: string; cache?: 'no-store'; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export interface LimelightClientOptions {
  /** The full URL of a path on the robot (robot/files cameraProxy). */
  url(path: string): string;
  /** True while competition mode is on: nothing is sent (robotRequestsBlocked). */
  blocked?(): boolean;
  /** Why a POST to `path` is refused (the robot-write gate, robot/writeGate.ts cameraPostRefusal), or null when it may go. */
  writeGate?(path: string): string | null;
  /** Defaults to the global fetch. */
  fetch?: FetchLike;
  /** The client's deadline for one request, in milliseconds. */
  deadlineMs?: number;
}

export interface LimelightClient {
  /** A GET; the answer's JSON (unknown) or a failure.  A GET already running for the same path and query is shared. */
  get(path: LimelightGetPath, query?: LimelightQuery): Promise<LimelightAnswer<unknown>>;
  /** A POST without a body; the answer's text or a failure.  A POST to the same path still running fails as `busy`. */
  post(path: LimelightPostPath, query?: LimelightQuery): Promise<LimelightAnswer<string>>;
}

const fail = <T>(failure: LimelightFailure, status: number | null = null, message: string = LIMELIGHT_LINES[failure as keyof typeof LIMELIGHT_LINES]): LimelightAnswer<T> => ({
  ok: false,
  status,
  failure,
  message,
});

export function createLimelightClient(o: LimelightClientOptions): LimelightClient {
  const deadline = o.deadlineMs ?? LIMELIGHT_DEADLINE_MS;
  const running = new Map<string, Promise<LimelightAnswer<unknown>>>();
  const posting = new Set<string>();

  async function send(method: 'GET' | 'POST', path: string): Promise<LimelightAnswer<string>> {
    if (o.blocked?.()) return fail('competition');
    const doFetch: FetchLike = o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => {
        ctl?.abort();
        resolve('late');
      }, deadline);
    });
    try {
      const work = (async () => {
        const r = await doFetch(o.url(path), { method, cache: 'no-store', signal: ctl?.signal });
        return { r, body: await r.text() };
      })();
      work.catch(() => {}); // a request that fails after the deadline is not reported twice
      const got = await Promise.race([work, late]);
      if (got === 'late') return fail('timeout');
      if (!got.r.ok) {
        const f = failureOfStatus(got.r.status);
        return fail(f.failure, got.r.status, f.message);
      }
      return { ok: true, status: got.r.status, data: got.body };
    } catch {
      return fail('network');
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get(path, query) {
      const p = limelightApiPath(path, query);
      const same = running.get(p);
      if (same) return same;
      const job = (async (): Promise<LimelightAnswer<unknown>> => {
        const a = await send('GET', p);
        if (!a.ok) return a;
        try {
          return { ok: true, status: a.status, data: JSON.parse(a.data) as unknown };
        } catch {
          return fail('badAnswer', a.status);
        }
      })().finally(() => running.delete(p));
      running.set(p, job);
      return job;
    },
    async post(path, query) {
      if (o.blocked?.()) return fail('competition');
      const refused = o.writeGate?.(path) ?? null;
      if (refused) return fail('forbidden', null, refused);
      if (posting.has(path)) return fail('busy');
      posting.add(path);
      try {
        return await send('POST', limelightApiPath(path, query));
      } finally {
        posting.delete(path);
      }
    },
  };
}

// ------------------------------------------------------------------------------------------------ answers, read

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export interface LimelightStatus {
  /** Degrees Celsius. */
  temp: number | null;
  /** Percent. */
  cpu: number | null;
  fps: number | null;
  pipelineIndex: number | null;
  pipelineType: string | null;
  hwType: string | null;
  /** The simulator's fake Limelight. */
  simulated: boolean;
}

/** The status answer (GET status), or null when it is not an object. */
export function parseStatus(j: unknown): LimelightStatus | null {
  const o = obj(j);
  if (!o) return null;
  return {
    temp: num(o.temp),
    cpu: num(o.cpu),
    fps: num(o.fps) ?? num(o.cameraFPS),
    pipelineIndex: num(o.pipelineIndex) ?? num(o.pipeline),
    pipelineType: str(o.pipelineType),
    hwType: str(o.hwType),
    simulated: o.simulated === true,
  };
}

export interface LimelightPipeline {
  index: number;
  /** The pipeline's description, or '' when it has none. */
  desc: string;
  /** Limelight's pipeline type, such as pipe_fiducial, or null. */
  type: string | null;
}

/** One pipeline-atindex answer, or null when it is not an object. */
export function parsePipeline(j: unknown, index: number): LimelightPipeline | null {
  const o = obj(j);
  if (!o) return null;
  return { index: num(o.index) ?? index, desc: str(o.desc) ?? '', type: str(o.pipeline_type) ?? str(o.pipelineType) };
}

/** Plain words for Limelight's pipeline types (unknown types are shown as they are). */
export function pipelineTypeLabel(type: string | null | undefined): string {
  switch (type) {
    case 'pipe_fiducial':
      return 'AprilTags';
    case 'pipe_color':
      return 'Color';
    case 'pipe_neuraldetector':
      return 'Neural detector';
    case 'pipe_neuralclassifier':
      return 'Neural classifier';
    case 'pipe_barcode':
      return 'Barcode';
    case 'pipe_python':
      return 'Python';
    case null:
    case undefined:
    case '':
      return 'Unknown type';
    default:
      return type;
  }
}

export interface LimelightTag {
  id: number;
  family: string;
  /** Degrees. */
  tx: number | null;
  ty: number | null;
  /** Percent of the image. */
  ta: number | null;
}

export interface LimelightResults {
  valid: boolean;
  tx: number | null;
  ty: number | null;
  ta: number | null;
  /** Pipeline plus capture latency, milliseconds. */
  latencyMs: number | null;
  pipelineIndex: number | null;
  /** The robot pose the Limelight reports (FTC frame), inches and degrees, or null. */
  robotPose: { xIn: number; yIn: number; headingDeg: number } | null;
  tags: LimelightTag[];
}

const METERS_PER_INCH = 0.0254;

/** The results answer (GET results; flat, or wrapped in `Results` by older Limelight software), or null. */
export function parseResults(j: unknown): LimelightResults | null {
  const top = obj(j);
  const o = obj(top?.Results) ?? top;
  if (!o) return null;
  const tl = num(o.tl);
  const cl = num(o.cl);
  const bp = Array.isArray(o.botpose) ? o.botpose.map(num) : null;
  const poseOk = !!bp && bp.length >= 6 && bp[0] != null && bp[1] != null && bp[5] != null && !(bp[0] === 0 && bp[1] === 0 && bp[5] === 0);
  const tags: LimelightTag[] = [];
  for (const f of Array.isArray(o.Fiducial) ? o.Fiducial : []) {
    const t = obj(f);
    const id = num(t?.fID);
    if (!t || id == null) continue;
    tags.push({ id, family: str(t.fam) ?? '', tx: num(t.tx), ty: num(t.ty), ta: num(t.ta) });
  }
  const v = num(o.v);
  return {
    valid: v != null ? v === 1 : tags.length > 0,
    tx: num(o.tx),
    ty: num(o.ty),
    ta: num(o.ta),
    latencyMs: tl == null && cl == null ? null : (tl ?? 0) + (cl ?? 0),
    pipelineIndex: num(o.pID),
    robotPose: poseOk ? { xIn: bp![0]! / METERS_PER_INCH, yIn: bp![1]! / METERS_PER_INCH, headingDeg: bp![5]! } : null,
    tags,
  };
}

/** The wait before asking again after a `busy` answer, in milliseconds. */
export const BUSY_RETRY_MS = 300;

/**
 * The pipelines, read one at a time from slot 0 (the proxy runs one pipeline-atindex request at a time), up to
 * `slots`.  The list ends at the first slot that does not answer; when slot 0 fails, its failure is the answer.
 */
export async function listPipelines(client: LimelightClient, slots = LIMELIGHT_PIPELINE_SLOTS): Promise<LimelightAnswer<LimelightPipeline[]>> {
  const out: LimelightPipeline[] = [];
  for (let i = 0; i < slots; i++) {
    let a = await client.get('pipeline-atindex', { index: i });
    // another app on the same robot asked for a pipeline at the same moment: ask once more
    if (!a.ok && a.failure === 'busy') {
      await new Promise((r) => setTimeout(r, BUSY_RETRY_MS));
      a = await client.get('pipeline-atindex', { index: i });
    }
    const p = a.ok ? parsePipeline(a.data, i) : null;
    if (!p) {
      if (i === 0) return a.ok ? fail('badAnswer', a.status) : a;
      break;
    }
    out.push(p);
  }
  return { ok: true, status: 200, data: out };
}
