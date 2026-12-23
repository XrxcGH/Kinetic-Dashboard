// "Open in AdvantageScope" on the Recordings list (item 11 S11, INTEROP-SPEC §6.6 T27): the recording is written as
// a temporary .wpilog (lib/wpilogMap.ts recordingToWpilog, poses in meters, what AdvantageScope expects) through
// fs.writeTemp, then handed to the OS (shell.openPath) when tools.findAdvantageScope finds an installed copy.  When
// none is found, or the OS cannot open the file, the file is shown in its folder instead.  Kinetic never downloads,
// installs, or starts AdvantageScope itself.
// Node-importable (node --test, tests/interop/advantageScopeOpen.test.mjs): the native calls come in as `io`, so the
// test runs the decision with fakes; type-only app imports, runtime imports with the .ts suffix.
import type { RecordingMark } from '../../robot/events';
import type { ReplayEntry } from '../../robot/store';
import { recordingToWpilog, type WpilogExportResult } from '../../lib/wpilogMap.ts';
import { kineticExtraHeader, type WpilogBuild } from '../../lib/wpilog.ts';
import { recordingBuild } from './recording.ts';

/** The native calls the open needs (window.kinetic in the app; fakes in the test). */
export interface AdvantageScopeIo {
  writeTemp(name: string, bytes: Uint8Array): Promise<string>;
  findAdvantageScope(): Promise<string | null>;
  /** The OS's error text, or '' when the file was handed to its program. */
  openPath(path: string): Promise<string>;
  showItemInFolder(path: string): Promise<void>;
}

/** What the open did with the written file. */
export type AdvantageScopeOutcome =
  | { kind: 'opened'; file: string; program: string }
  | { kind: 'revealed'; file: string; reason: 'not-found' }
  | { kind: 'revealed'; file: string; reason: 'open-failed'; error: string };

/** The longest base name used for the temporary file (fs.writeTemp accepts at most 120 characters). */
const NAME_MAX = 100;

/** The largest file fs.writeTemp accepts (64 MB, MAX_BINARY_BYTES in electron/lib/atomicWrite.ts). */
export const WRITE_TEMP_MAX_BYTES = 64 * 1024 * 1024;

/** A failed native call's message, without Electron's "Error invoking remote method '…': Error: " prefix. */
function nativeErrorText(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

/**
 * The temporary file's name: the recording's file name without its folder and .jsonl or .wpilog, with any character a
 * file name cannot hold replaced by "-", then .wpilog.  "recording.wpilog" when nothing is left.
 */
export function advantageScopeFileName(recName: string): string {
  const base = recName.split(/[\\/]/).pop() ?? '';
  const safe = base
    .replace(/\.(jsonl|wpilog)$/i, '')
    .replace(/[<>:"|?*\u0000-\u001f]/g, '-')
    .slice(0, NAME_MAX)
    .replace(/[. ]+$/, '');
  // Windows device names (nul, con, com1, ...) cannot be file names, with or without an extension.
  const named = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe) ? `recording-${safe}` : safe;
  return `${named || 'recording'}.wpilog`;
}

/** The recording as WPILOG bytes for AdvantageScope: every topic and mark, poses in meters, and the build header (R35). */
export function advantageScopeWpilog(rec: {
  entries: readonly ReplayEntry[];
  marks?: readonly RecordingMark[];
  wpilog?: { build?: WpilogBuild };
}): WpilogExportResult {
  return recordingToWpilog(
    { entries: rec.entries, marks: rec.marks },
    { poseUnits: 'm', extraHeader: kineticExtraHeader(recordingBuild(rec.entries, rec.wpilog)) },
  );
}

/**
 * Writes the bytes to a temporary file, then opens it with the OS when AdvantageScope is installed, or shows it in its
 * folder when it is not (or when the OS reports an error).  A failed write throws (there is no file to show), and so
 * do bytes over WRITE_TEMP_MAX_BYTES, before anything is written.  A search that fails counts as not found.
 */
export async function openInAdvantageScope(name: string, bytes: Uint8Array, io: AdvantageScopeIo): Promise<AdvantageScopeOutcome> {
  if (bytes.byteLength > WRITE_TEMP_MAX_BYTES) throw new Error('its WPILOG file would be larger than 64 MB, the limit for a temporary file');
  const file = await io.writeTemp(advantageScopeFileName(name), bytes);
  const program = await io.findAdvantageScope().catch(() => null);
  if (!program) {
    await io.showItemInFolder(file);
    return { kind: 'revealed', file, reason: 'not-found' };
  }
  let error: string;
  try {
    error = await io.openPath(file);
  } catch (e) {
    error = nativeErrorText(e) || 'The file could not be opened.';
  }
  if (!error) return { kind: 'opened', file, program };
  await io.showItemInFolder(file);
  return { kind: 'revealed', file, reason: 'open-failed', error };
}

/** The toast for an outcome: its text and kind. `label` is the recording's display name. */
export function advantageScopeMessage(outcome: AdvantageScopeOutcome, label: string): { text: string; kind: 'ok' | 'info' | 'warn' } {
  if (outcome.kind === 'opened') return { text: `Opening ${label} in AdvantageScope.`, kind: 'ok' };
  if (outcome.reason === 'not-found') {
    return { text: `AdvantageScope was not found on this laptop, so the WPILOG file of ${label} is shown in its folder.`, kind: 'info' };
  }
  const why = outcome.error.trim().replace(/\.$/, '');
  return { text: `AdvantageScope could not open ${label} (${why}), so the WPILOG file is shown in its folder.`, kind: 'warn' };
}
