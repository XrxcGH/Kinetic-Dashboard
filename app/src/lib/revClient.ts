// REV Hardware Client, the renderer side (DIAGNOSTICS-SPEC §4.9; item 11 plan C7): the one launch-or-download helper
// every "Update with REV Hardware Client 2" hand-off and the Integrations page's REV button use.  When the desktop app
// finds a REV Hardware Client on this laptop (tools.detect), it starts it through tools.openRevHardwareClient;
// otherwise (none installed, or the browser build) it opens REV's download page.  Kinetic never bundles, installs, or
// runs an installer, and never flashes firmware.  The finder itself is app/electron/lib/revClient.ts.  Pure: the only
// imports are types, and the IPC and the "open a web page" function are passed in, so node tests can load this file
// with a fake IPC.
import type { CommandResult, ToolsInfo } from '../../shared/ipc.ts';

/** REV's download page for REV Hardware Client 2 (shown when no client is installed). */
export const RHC2_DOWNLOAD = 'https://rhc2.revrobotics.com/download/download.html';

/** The current client's name. */
export const RHC2_NAME = 'REV Hardware Client 2';

/** The part of the tools IPC (shared/ipc.ts KineticNativeApi.tools) this helper uses. */
export interface RevTools {
  detect(): Promise<Pick<ToolsInfo, 'revHardwareClient' | 'revHardwareClientGeneration'>>;
  openRevHardwareClient(): Promise<CommandResult>;
}

/** A REV Hardware Client found on this laptop. */
export interface RevClient {
  /** The program or shortcut the desktop app found. */
  path: string;
  /** 2 for REV Hardware Client 2, 1 for the legacy client, null when the app did not say. */
  generation: 1 | 2 | null;
  /** Its name for buttons and toasts. */
  name: string;
}

/** "REV Hardware Client 2", "REV Hardware Client (legacy)", or "REV Hardware Client" when the generation is not known. */
export function revClientName(generation: 1 | 2 | null | undefined): string {
  return generation === 2 ? RHC2_NAME : generation === 1 ? 'REV Hardware Client (legacy)' : 'REV Hardware Client';
}

/** The client a tools.detect() result names, or null when none is installed. */
export function revClientFrom(tools: Pick<ToolsInfo, 'revHardwareClient' | 'revHardwareClientGeneration'> | null | undefined): RevClient | null {
  const path = tools?.revHardwareClient;
  if (!path) return null;
  const generation = tools?.revHardwareClientGeneration ?? null;
  return { path, generation, name: revClientName(generation) };
}

// One search per IPC object: tools.detect() looks through the disk, so the hand-offs on several cards share it.
const searches = new WeakMap<RevTools, Promise<RevClient | null>>();

/** The installed client (null when none is found, the search fails, or there is no desktop app). */
export function findRevClient(tools: RevTools | null | undefined): Promise<RevClient | null> {
  if (!tools) return Promise.resolve(null);
  let search = searches.get(tools);
  if (!search) {
    search = tools.detect().then(revClientFrom, () => null);
    searches.set(tools, search);
  }
  return search;
}

/** Forgets the shared search (after the team installs the client, the next hand-off looks again). */
export function forgetRevClient(tools: RevTools | null | undefined): void {
  if (tools) searches.delete(tools);
}

/** What openRevClient did: started the client, opened the download page, or could not start the client. */
export type RevOpenResult =
  | { kind: 'launched'; name: string }
  | { kind: 'download'; url: string }
  | { kind: 'failed'; name: string; message: string };

/**
 * Starts the installed REV Hardware Client, or opens REV's download page when there is none.  `tools` is the desktop
 * app's tools IPC (null in the browser build); `openUrl` opens a web page (lib/ipc.ts openExternal); `found` skips the
 * search when the caller already has the result (undefined searches, null means "none installed").
 */
export async function openRevClient(tools: RevTools | null | undefined, openUrl: (url: string) => void, found?: RevClient | null): Promise<RevOpenResult> {
  const client = found === undefined ? await findRevClient(tools) : found;
  if (!tools || !client) {
    openUrl(RHC2_DOWNLOAD);
    return { kind: 'download', url: RHC2_DOWNLOAD };
  }
  try {
    const r = await tools.openRevHardwareClient();
    if (r.ok) return { kind: 'launched', name: client.name };
    return { kind: 'failed', name: client.name, message: r.stderr?.trim() || `${client.name} did not start.` };
  } catch (e) {
    return { kind: 'failed', name: client.name, message: e instanceof Error ? e.message : String(e) };
  }
}
