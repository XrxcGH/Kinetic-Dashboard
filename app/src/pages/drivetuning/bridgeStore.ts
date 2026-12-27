// The Pedro AutoTune bridge's session: its store, the events from the main process, the robot address, and the read of the
// team's procedure files.  The session outlives the panel.
import { create } from 'zustand';
import { PEDRO_DEFAULT_PORTS, type PedroRequestId, type PedroTuner } from '@shared/ipc';
import { isElectron, native, onNative } from '../../lib/ipc';
import { joinPath } from '../../lib/paths';
import { robotEndpointAt } from '../../robot/robotUrls';
import { PEDRO_FINGERPRINTS, PEDRO_IDLE_SESSION, pedroSessionReduce, type PedroSession, type PedroSessionEvent } from '../../tuning/drive/pedroAutoTune';
import { bridgeDriftWarnings } from './bridgeModel';

export interface BridgeState {
  /** The panel replaces Run tests (pedro3 only). */
  open: boolean;
  /** A dev-only audit layout: shown in a plain browser, and nothing is sent. */
  preview: boolean;
  session: PedroSession;
  host: string | null;
  tuners: PedroTuner[] | null;
  tunersError: string | null;
  picked: string | null;
  /** The requestId of the confirm card whose red card the student acknowledged. */
  ackedFor: PedroRequestId | null;
  /** Unknown result key → target id. */
  bindings: Record<string, string>;
  accepted: boolean;
  drift: string[];
  driftDir: string | null;
  sendError: string | null;
  busy: 'tuners' | 'start' | 'send' | null;
}

const BRIDGE_INITIAL: BridgeState = {
  open: false,
  preview: false,
  session: PEDRO_IDLE_SESSION,
  host: null,
  tuners: null,
  tunersError: null,
  picked: null,
  ackedFor: null,
  bindings: {},
  accepted: false,
  drift: [],
  driftDir: null,
  sendError: null,
  busy: null,
};

export const useBridge = create<BridgeState>(() => BRIDGE_INITIAL);

export const bridge = {
  setOpen(open: boolean): void {
    useBridge.setState({ open });
  },
  /** One pedroAutoTune event (message or state). */
  event(ev: PedroSessionEvent): void {
    useBridge.setState((s) => {
      if (s.preview) return {};
      const session = pedroSessionReduce(s.session, ev);
      const fresh = ev.kind === 'state' && ev.state.phase === 'connecting';
      const done = ev.kind === 'message' && ev.message.type === 'complete';
      return {
        session,
        ...(fresh ? { ackedFor: null, sendError: null, bindings: {}, accepted: false } : {}),
        ...(done ? { bindings: {}, accepted: false } : {}),
      };
    });
  },
  /** The audit seed's layout (bridgeAuditSeed.dev.ts); null clears it. */
  preview(patch: Partial<BridgeState> | null): void {
    useBridge.setState(patch ? { ...BRIDGE_INITIAL, preview: true, open: true, ...patch } : BRIDGE_INITIAL);
  },
};

let listening = false;
/** Subscribes to the pedroAutoTune events once (desktop app only); the session outlives the panel. */
export function listen(): void {
  if (listening || !isElectron) return;
  listening = true;
  onNative('pedroAutoTune.message', (message) => bridge.event({ kind: 'message', message }));
  onNative('pedroAutoTune.state', (state) => bridge.event({ kind: 'state', state }));
  void native.pedroAutoTune
    .state()
    .then((state) => {
      if (useBridge.getState().session.state.phase === 'idle' && state.phase !== 'idle') bridge.event({ kind: 'state', state });
    })
    .catch(() => {});
}

/** Reads the team's copies of the upstream procedures (by file name) for the drift check. */
export async function scanDrift(dir: string): Promise<string[]> {
  const names = new Set(Object.keys(PEDRO_FINGERPRINTS.procedures));
  const teamCode = joinPath(dir, 'TeamCode');
  const files = (await native.fs.exists(teamCode)) ? await native.fs.findFiles(teamCode, '*.java').catch(() => [] as string[]) : [];
  const read: { path: string; text: string }[] = [];
  for (const f of files) {
    const base = (f.split(/[\\/]/).pop() ?? '').replace(/\.java$/i, '');
    if (!names.has(base)) continue;
    try {
      read.push({ path: f, text: await native.fs.readText(f) });
    } catch {
      // unreadable: no warning for that file
    }
  }
  return bridgeDriftWarnings(read);
}

/**
 * Where Pedro's tuning server is reached for the typed address: the robot address goes through the route (over USB, the
 * forwards of 10158 and 12649 on 127.0.0.1); any other address uses Pedro's own ports.
 */
export function pedroEndpoint(host: string): { host: string; ports: { tuners: number; socket: number } } {
  const pages = robotEndpointAt(host, PEDRO_DEFAULT_PORTS.tuners);
  const socket = robotEndpointAt(host, PEDRO_DEFAULT_PORTS.socket);
  // Both ports must be on the same host (the USB forward of one is not ready yet: use the robot address for both).
  if (pages.host !== socket.host) return { host: host.trim(), ports: { ...PEDRO_DEFAULT_PORTS } };
  return { host: pages.host, ports: { tuners: pages.port, socket: socket.port } };
}
