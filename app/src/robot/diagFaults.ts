// Latched robot health faults (DIAGNOSTICS-SPEC §4.1): a possible brownout, an over-current motor, a hub that stopped
// responding (app-side, from robot/hubs.ts detectFaults), and the Device Tester's latched trip (Tester/Fault).  A fault
// stays until the user clears it (the StatusBar chip, the Hubs card, and the Test Day `no-faults` check read this list),
// and the list starts over when the app connects to a different robot address.  The app's faults are display only:
// the robot's own PowerGuard does the stopping.
import { create } from 'zustand';
import { useRobot } from './store';
import { faultId, type DiagFault, type DiagFaultKind } from './hubs';

export type { DiagFault, DiagFaultKind } from './hubs';

/** A fault to latch; id and at are filled in when missing. */
export type DiagFaultInput = Omit<DiagFault, 'id' | 'at'> & { id?: string; at?: number };

/** At most this many faults are kept (the oldest go first). */
export const MAX_DIAG_FAULTS = 50;

interface DiagFaultsState {
  /** Latched faults, oldest first. */
  faults: DiagFault[];
  /**
   * Latches a fault and returns it, or returns the one already latched for the same kind and hub or motor (the first
   * one stays until it is cleared).
   */
  latch(f: DiagFaultInput): DiagFault;
  /** Clears one fault by id, or every fault when no id is given. */
  clear(id?: string): void;
  clearAll(): void;
}

export const useDiagFaults = create<DiagFaultsState>((setState, get) => ({
  faults: [],
  latch(f) {
    const same = get().faults.find((x) => x.kind === f.kind && x.what === f.what);
    if (same) return same;
    const at = f.at ?? Date.now();
    const fault: DiagFault = {
      id: f.id ?? faultId(f.kind, f.what, at),
      kind: f.kind,
      at,
      what: f.what,
      value: Number.isFinite(f.value) ? f.value : 0,
      message: f.message,
    };
    setState({ faults: [...get().faults, fault].slice(-MAX_DIAG_FAULTS) });
    return fault;
  },
  clear(id) {
    if (id == null) setState({ faults: [] });
    else setState({ faults: get().faults.filter((x) => x.id !== id) });
  },
  clearAll() {
    setState({ faults: [] });
  },
}));

/** The latched faults of one kind (for example 'brownout' for the StatusBar chip). */
export function faultsOfKind(faults: readonly DiagFault[], kind: DiagFaultKind): DiagFault[] {
  return faults.filter((f) => f.kind === kind);
}

// a new connection to a different robot address starts the list over (the same robot keeps its faults across reconnects)
let lastHost: string | null = null;
useRobot.subscribe((s, p) => {
  if (s.status === p.status || s.status !== 'connected') return;
  if (lastHost != null && s.host !== lastHost && useDiagFaults.getState().faults.length) useDiagFaults.getState().clearAll();
  lastHost = s.host;
});
