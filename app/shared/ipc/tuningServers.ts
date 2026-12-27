// The tuning servers of other libraries: Pedro Pathing's AutoTune and Road Runner's logger files.

// --- pedroAutoTune --- (types)

/** Where Pedro's tuning server is reached: the tuners page port (10158) and the socket port (12649), or their USB forwards. */
export interface PedroPorts {
  tuners?: number;
  socket?: number;
}
/** Pedro's own ports (the same as PEDRO_TUNERS_PORT and PEDRO_SOCKET_PORT in electron/ipc/pedroAutoTune.ts). */
export const PEDRO_DEFAULT_PORTS = { tuners: 10158, socket: 12649 } as const;

/** One entry of GET /api/tuners. */
export interface PedroTuner {
  id: string;
  name: string;
  description?: string;
}
/** The id Pedro puts on confirm, inputs, and opModeRunning messages (echoed back unchanged). */
export type PedroRequestId = string | number;
export type PedroInputType = 'STRING' | 'DOUBLE' | 'INT' | 'BOOLEAN' | 'ENUM';
/** One field of an inputs message, with its default and optional bounds (ENUM: its options). */
export interface PedroInputField {
  key: string;
  label?: string;
  type: PedroInputType;
  default?: string | number | boolean;
  min?: number;
  max?: number;
  options?: string[];
}
/** A message from Pedro's tuning server.  display: Pedro's own presentation hints, passed through. */
export type PedroServerMessage =
  | { type: 'init'; name: string }
  | { type: 'confirm'; requestId: PedroRequestId; title: string; message: string; display?: unknown }
  | { type: 'inputs'; requestId: PedroRequestId; fields: PedroInputField[]; display?: unknown }
  | { type: 'opModeRunning'; requestId: PedroRequestId; canStop: boolean; name: string; display?: unknown }
  /** results: key -> value text (some keys are labels with spaces); resultCode: Pedro's generated Java, shown read-only. */
  | { type: 'complete'; results: Record<string, string>; resultCode?: string }
  | { type: 'error'; message: string };
/**
 * The client's state.  alreadyConnected: another client (Pedro's page in a browser) holds the one connection; the fix
 * is to close that tab.
 */
export interface PedroAutoTuneState {
  phase: 'idle' | 'connecting' | 'running' | 'complete' | 'error' | 'alreadyConnected' | 'closed';
  host?: string;
  /** The procedure name start() resolved. */
  procedure?: string;
  /** One sentence when phase is error. */
  error?: string;
}

// --- rrTuning --- (types)

/** The three Road Runner tuning loggers whose latest.json Kinetic reads. */
export type RrTuningKind = 'forward-ramp' | 'lateral-ramp' | 'angular-ramp';
export interface RrTuningFetchResult {
  ok: boolean;
  kind: RrTuningKind;
  /** The X-Filename header, when the robot sent one. */
  fileName?: string;
  /** The JSON text as served (parsed by src/tuning/drive/rrImport.ts). */
  text?: string;
  /** One sentence when ok is false. */
  error?: string;
}
