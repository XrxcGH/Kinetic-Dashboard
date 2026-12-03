// Hardware monitor requests from several consumers (DIAGNOSTICS-SPEC §4.1, plan P5): the user's switch asks for every
// device (scope 'all'), and the Robot health cards and widgets ask for hub readings only (scope 'hubs', 1 Hz).  The
// robot runs one monitor, so the app sends one merged hwMonitor command.  Pure (only a type import), so node tests can
// load it; the store and the sending live in robot/hw.ts.
import type { HwMonitorCmd } from '../../shared/protocol.ts';

export type MonitorScope = 'all' | 'hubs';

export interface MonitorRequest {
  scope: MonitorScope;
  hz: number;
}

/** What the robot is asked for: enabled = any request; scope 'all' when any request wants every device. */
export interface MergedMonitor {
  enabled: boolean;
  hz: number;
  scope: MonitorScope;
}

/** The monitor's rate range on the robot (HwMonitorCmd: 1 to 20 Hz). */
export const MONITOR_HZ = { min: 1, max: 20 } as const;

export const MONITOR_OFF: Readonly<MergedMonitor> = { enabled: false, hz: 0, scope: 'all' };

/** A rate the robot accepts: rounded and clamped to 1..20 Hz (NaN and other junk: 1 Hz). */
export function clampMonitorHz(hz: number): number {
  return Number.isFinite(hz) ? Math.max(MONITOR_HZ.min, Math.min(MONITOR_HZ.max, Math.round(hz))) : MONITOR_HZ.min;
}

/**
 * Merges the requests: off when there are none; 'all' beats 'hubs'; the highest rate wins.  A robot without
 * hello.features.diag (diag = false) knows no scopes, so hub-only requests are left out for it.
 */
export function mergeMonitorRequests(
  requests: Iterable<MonitorRequest | null | undefined>,
  diag = true,
): MergedMonitor {
  let any = false;
  let all = false;
  let hz = 0;
  for (const r of requests) {
    if (!r) continue;
    if (r.scope !== 'all' && (r.scope !== 'hubs' || !diag)) continue;
    any = true;
    if (r.scope === 'all') all = true;
    hz = Math.max(hz, clampMonitorHz(r.hz));
  }
  return any ? { enabled: true, hz, scope: all ? 'all' : 'hubs' } : { ...MONITOR_OFF };
}

/** Same robot request (two "off" requests are the same whatever their rate). */
export function sameMonitor(a: MergedMonitor | null | undefined, b: MergedMonitor | null | undefined): boolean {
  if (!a || !b) return a === b;
  if (!a.enabled && !b.enabled) return true;
  return a.enabled === b.enabled && a.hz === b.hz && a.scope === b.scope;
}

/** The command for a merged request; a robot without features.diag gets no scope field. */
export function monitorCmd(m: MergedMonitor, diag: boolean): HwMonitorCmd {
  const cmd: HwMonitorCmd = m.enabled ? { t: 'hwMonitor', enabled: true, hz: m.hz } : { t: 'hwMonitor', enabled: false };
  if (diag) cmd.scope = m.scope;
  return cmd;
}
