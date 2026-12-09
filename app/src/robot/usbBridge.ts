// The robot store's calls into the main process for the USB link (usbLink.*).  Read through window.kineticNative at
// call time rather than through lib/ipc.ts, which reads `window` when it loads: node tests bundle the store without one.
import type { NetAdapter, UsbLinkInfo, UsbLinkStatus } from '../../shared/ipc.ts';

interface Bridge {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
}

function bridge(): Bridge | undefined {
  const g = globalThis as { kineticNative?: Bridge };
  return g.kineticNative && typeof g.kineticNative.invoke === 'function' ? g.kineticNative : undefined;
}

/** true in the desktop app (adb can run); false in the plain-browser build. */
export function usbLinkAvailable(): boolean {
  return !!bridge();
}

/** A failed call's own sentence, without Electron's "Error invoking remote method '…': Error: " prefix. */
export function usbErrorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const b = bridge();
  if (!b) throw new Error('Only available in the Kinetic desktop app');
  try {
    return (await b.invoke(channel, ...args)) as T;
  } catch (e) {
    throw new Error(usbErrorText(e));
  }
}

export const usbBridge = {
  status: () => call<UsbLinkStatus>('usbLink.status'),
  open: (serial: string | null, robotPorts: number[], hubOnly: boolean) => call<UsbLinkInfo>('usbLink.open', serial, robotPorts, hubOnly),
  close: () => call<void>('usbLink.close'),
  adapters: () => call<NetAdapter[]>('usbLink.adapters'),
};
