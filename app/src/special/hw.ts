// Hardware monitor helpers: HW/<device>/<prop> topics and the monitor on/off command, shared by the Hardware page and
// the hardware monitor widget.
import { create } from 'zustand';
import { DEVICE_TESTER_OPMODE } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { notify } from '../components/toast';
import { errorText } from './util';

export const HW_PREFIX = 'HW/';

/** device -> props (from topic names "HW/<device>/<prop>"). */
export function groupHwNames(names: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of names) {
    if (!n.startsWith(HW_PREFIX)) continue;
    const rest = n.slice(HW_PREFIX.length);
    const i = rest.lastIndexOf('/');
    if (i <= 0) continue;
    const dev = rest.slice(0, i);
    const prop = rest.slice(i + 1);
    const list = out.get(dev) ?? [];
    list.push(prop);
    out.set(dev, list);
  }
  return out;
}

export const PROP_ORDER = ['power', 'position', 'velocity', 'current', 'voltage', 'distance', 'pressed', 'state', 'heading'];
export function sortProps(props: string[]): string[] {
  return [...props].sort((a, b) => {
    const ia = PROP_ORDER.indexOf(a);
    const ib = PROP_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
}

interface HwMonitorState {
  enabled: boolean;
  hz: number;
  busy: boolean;
  set(enabled: boolean, hz?: number): Promise<void>;
}

/** What this app asked the robot for (the robot does not report it back). */
export const useHwMonitor = create<HwMonitorState>((setState, get) => ({
  enabled: false,
  hz: 10,
  busy: false,
  async set(enabled, hz) {
    const rate = Math.max(1, Math.min(20, Math.round(hz ?? get().hz)));
    setState({ busy: true });
    try {
      const r = await useRobot.getState().request({ t: 'hwMonitor', enabled, hz: rate });
      if (!r.ok) throw new Error(r.error || 'refused');
      setState({ enabled, hz: rate });
    } catch (e) {
      notify(`Hardware monitor: ${errorText(e)}`, 'err');
    } finally {
      setState({ busy: false });
    }
  },
}));

// forget the monitor state when the connection drops (the robot turns it off on disconnect)
useRobot.subscribe((s, p) => {
  if (s.status !== p.status && s.status !== 'connected') useHwMonitor.setState({ enabled: false });
});

export function testerRunning(): boolean {
  const st = useRobot.getState().opModeState;
  return !!st && st.name === DEVICE_TESTER_OPMODE && (st.state === 'INIT' || st.state === 'RUNNING');
}
