// The updater's state machine, free of Electron so tests can drive it with a fake updater (tests/updater.test.mjs).
// electron/updater.ts wires it to electron-updater's autoUpdater, the settings file, the log file, and IPC.
//
// States (shared/ipc.ts UpdateState): idle -> checking -> notAvailable | available | downloading -> downloaded, and
// error from any of them.  Automatic checks stay quiet when the laptop is offline, GitHub rate-limits the request, or no
// release is published yet: the error goes to the log and the state returns to where it was.  A check the user asked
// for shows the error (in plain words).
import type { UpdateState, UpdateStatus } from '../../shared/ipc';

/** The part of electron-updater's AppUpdater this module uses. */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  on(event: string, listener: (...args: any[]) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

/** electron-updater's UpdateInfo, as far as it is read here. */
export interface UpdateInfoLike {
  version: string;
  releaseNotes?: string | { version: string; note: string | null }[] | null;
  releaseDate?: string;
}

export interface ProgressLike {
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
}

/** Release notes as one string: GitHub's notes (HTML from the releases feed) or the markdown in latest.yml. */
export function notesText(notes: UpdateInfoLike['releaseNotes']): string {
  if (!notes) return '';
  if (typeof notes === 'string') return notes;
  if (!Array.isArray(notes)) return '';
  return notes
    .filter((n) => n && typeof n.version === 'string')
    .map((n) => `## ${n.version}\n\n${n.note ?? ''}`.trim())
    .join('\n\n');
}

export type UpdateErrorKind = 'offline' | 'rateLimited' | 'noReleases' | 'other';

const MISSING_INSTALLER = 'The update could not be downloaded: the release is missing its installer. Kinetic tries again later.';

/** Sorts an updater error into a kind and a sentence a student can act on. */
export function classifyUpdateError(e: unknown): { kind: UpdateErrorKind; quiet: boolean; message: string } {
  // electron-updater's words for a file it downloads; the log keeps them.
  const text = e instanceof Error ? e.message : String(e);
  const broken = (message: string) => ({ kind: 'other' as const, quiet: false, message });
  if (/Cannot download .*status 404/is.test(text)) return broken(MISSING_INSTALLER);
  if (/checksum mismatch/i.test(text)) return broken('The download was damaged and was deleted. Try again.');
  if (/ERR_CONTENT_LENGTH_MISMATCH|ERR_INCOMPLETE_CHUNKED_ENCODING/i.test(text)) return broken('The download stopped before it was complete. Check the internet connection and try again.');
  if (/\bENOSPC\b/.test(text)) return broken('The update could not be saved: the disk is full. Free some space and try again.');
  if (/\b(?:ENOTDIR|EEXIST|EPERM|EACCES|EBUSY|EROFS)\b.*\b(?:mkdir|open|rename|unlink|rmdir|scandir|copyfile|write)\b/.test(text)) {
    return broken('The update could not be saved: its download folder on this laptop is blocked. Restart the laptop and try again, or download the new version from GitHub.');
  }
  const raw = e instanceof Error ? `${e.message} ${(e as { code?: string }).code ?? ''}` : String(e);
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_CONNECTION_|ERR_ADDRESS_UNREACHABLE|ERR_PROXY|ERR_TIMED_OUT|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|socket hang up/i.test(raw)) {
    return { kind: 'offline', quiet: true, message: 'Cannot reach the update server. Check the internet connection and try again.' };
  }
  if (/rate limit|\b429\b|HttpError: 403|status(Code)?[ :=]+403|\b403 Forbidden/i.test(raw)) {
    return { kind: 'rateLimited', quiet: true, message: 'GitHub is limiting requests from this network right now. Kinetic tries again later.' };
  }
  if (/Unable to find latest version|No published versions|Cannot find latest(-mac)?\.yml|Cannot find channel|HttpError: 404|\b404 Not Found/i.test(raw)) {
    return { kind: 'noReleases', quiet: true, message: 'No Kinetic release is published yet.' };
  }
  const first = (e instanceof Error ? e.message : String(e)).split(/\r?\n/)[0].trim();
  return { kind: 'other', quiet: false, message: first.length > 200 ? `${first.slice(0, 199)}…` : first || 'The update failed.' };
}

export interface ControllerOptions {
  currentVersion: string;
  supported: boolean;
  unsupportedReason: string | null;
  feed: string;
  logFile: string;
  autoDownload: boolean;
  allowPrerelease: boolean;
  lastChecked: number | null;
  now(): number;
  /** shared/semver.ts compareVersions (passed in so this module has no value imports and runs under plain Node). */
  compareVersions(a: string, b: string): number;
  log(level: 'info' | 'warn' | 'error', message: string): void;
  /** Called on every state change with the full status (sent to the renderer). */
  onChange(status: UpdateStatus): void;
  /** Called when a check finished (saved as the app setting updateLastChecked). */
  onChecked?(at: number): void;
  /** Called when an update finished downloading (saved so the next start can show "what's new"). */
  onDownloaded?(info: { version: string; notes: string; date: string | null }): void;
}

const BUSY: UpdateState['kind'][] = ['checking', 'downloading', 'downloaded'];

export class UpdateController {
  private readonly u: UpdaterLike;
  private readonly o: ControllerOptions;
  private state: UpdateState = { kind: 'idle' };
  /** The last state that is not transient, to return to after a quiet error. */
  private settled: UpdateState = { kind: 'idle' };
  private manual = false;
  private lastError: unknown = null;
  private lastChecked: number | null;
  private whatsNew: UpdateStatus['whatsNew'] = null;

  constructor(updater: UpdaterLike, opts: ControllerOptions) {
    this.u = updater;
    this.o = opts;
    this.lastChecked = opts.lastChecked;
    // Closing Kinetic between matches must not start an installer: only "Restart and update" installs.
    updater.autoInstallOnAppQuit = false;
    this.applyOptions(opts.autoDownload, opts.allowPrerelease);
    updater.on('checking-for-update', () => this.set({ kind: 'checking' }));
    updater.on('update-available', (info: UpdateInfoLike) => this.onAvailable(info));
    updater.on('update-not-available', (info: UpdateInfoLike) => {
      this.checked();
      this.set({ kind: 'notAvailable', version: info?.version || this.o.currentVersion });
    });
    updater.on('download-progress', (p: ProgressLike) => {
      const version = 'version' in this.state ? this.state.version : '';
      this.set({
        kind: 'downloading',
        version,
        percent: clampPercent(p?.percent),
        bytesPerSecond: Math.max(0, Number(p?.bytesPerSecond) || 0),
        transferred: Math.max(0, Number(p?.transferred) || 0),
        total: Math.max(0, Number(p?.total) || 0),
      });
    });
    updater.on('update-downloaded', (info: UpdateInfoLike) => {
      const d = { version: info.version, notes: notesText(info.releaseNotes), date: info.releaseDate ?? null };
      this.o.log('info', `Update ${d.version} downloaded; it installs on "Restart and update"`);
      this.set({ kind: 'downloaded', ...d });
      this.o.onDownloaded?.(d);
    });
    updater.on('error', (e: unknown) => this.onError(e));
  }

  /** The full status for the renderer. */
  status(): UpdateStatus {
    return {
      state: this.state,
      currentVersion: this.o.currentVersion,
      supported: this.o.supported,
      unsupportedReason: this.o.unsupportedReason,
      lastChecked: this.lastChecked,
      autoDownload: this.u.autoDownload,
      allowPrerelease: this.u.allowPrerelease,
      feed: this.o.feed,
      logFile: this.o.logFile,
      whatsNew: this.whatsNew,
    };
  }

  setWhatsNew(w: UpdateStatus['whatsNew']) {
    this.whatsNew = w;
    this.emit();
  }

  /**
   * Checks for an update.  manual = the user asked (errors are shown); otherwise errors are logged only.  Does
   * nothing while a check or download runs, or when an update is already downloaded.
   */
  async check(manual: boolean): Promise<UpdateStatus> {
    if (!this.o.supported) {
      if (manual) this.o.log('info', `Check skipped: ${this.o.unsupportedReason ?? 'updates are not supported here'}`);
      return this.status();
    }
    if (BUSY.includes(this.state.kind)) return this.status();
    this.manual = manual;
    this.o.log('info', `Checking for updates (${manual ? 'asked by the user' : 'automatic'}), current version ${this.o.currentVersion}`);
    try {
      const r = (await this.u.checkForUpdates()) as { downloadPromise?: Promise<unknown> | null } | null;
      // The download's own failure arrives as an 'error' event; keep the promise from being an unhandled rejection.
      r?.downloadPromise?.catch(() => {});
      if (r == null && this.state.kind === 'checking') this.set(this.settled);
    } catch (e) {
      this.onError(e);
    }
    return this.status();
  }

  /** Starts the download of an available update (autoDownload off). */
  async download(): Promise<UpdateStatus> {
    if (this.state.kind !== 'available') return this.status();
    const { version } = this.state;
    this.manual = true;
    this.set({ kind: 'downloading', version, percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 });
    try {
      await this.u.downloadUpdate();
    } catch (e) {
      this.onError(e);
    }
    return this.status();
  }

  /** Quits and installs (silent installer, then the new version starts).  Only when an update is downloaded. */
  restartAndInstall(): boolean {
    if (this.state.kind !== 'downloaded') return false;
    this.o.log('info', `Restarting to install ${this.state.version}`);
    this.u.quitAndInstall(true, true);
    return true;
  }

  setOptions(autoDownload: boolean | undefined, allowPrerelease: boolean | undefined): UpdateStatus {
    this.applyOptions(autoDownload ?? this.u.autoDownload, allowPrerelease ?? this.u.allowPrerelease);
    this.emit();
    return this.status();
  }

  // ------------------------------------------------------------------------------------------------ internals

  private applyOptions(autoDownload: boolean, allowPrerelease: boolean) {
    this.u.autoDownload = autoDownload;
    this.u.allowPrerelease = allowPrerelease;
    this.u.allowDowngrade = false; // never downgrade, also when beta updates are turned off again
  }

  private onAvailable(info: UpdateInfoLike) {
    this.checked();
    if (this.o.compareVersions(info.version, this.o.currentVersion) <= 0) {
      this.o.log('warn', `Ignoring ${info.version}: not newer than ${this.o.currentVersion}`);
      this.set({ kind: 'notAvailable', version: this.o.currentVersion });
      return;
    }
    this.o.log('info', `Update ${info.version} is available${this.u.autoDownload ? '; downloading' : ''}`);
    const notes = notesText(info.releaseNotes);
    const date = info.releaseDate ?? null;
    if (this.u.autoDownload) this.set({ kind: 'downloading', version: info.version, percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 });
    else this.set({ kind: 'available', version: info.version, notes, date });
  }

  private onError(e: unknown) {
    if (e === this.lastError) return; // the same error arrives as an event and as a rejected promise
    this.lastError = e;
    const downloading = this.state.kind === 'downloading';
    let c = classifyUpdateError(e);
    // A 404 while downloading means the release lists a file it does not carry (a broken release), not "no release
    // yet": say so in Settings instead of reporting "newest version".  The next check tries again.
    if (downloading && c.kind === 'noReleases') {
      c = { kind: 'other', quiet: false, message: MISSING_INSTALLER };
    }
    const raw = e instanceof Error ? e.stack || e.message : String(e);
    this.o.log(c.quiet ? 'warn' : 'error', `Update ${downloading ? 'download' : 'check'} failed (${c.kind}): ${raw}`);
    if (c.kind === 'noReleases') {
      this.checked();
      this.set({ kind: 'notAvailable', version: this.o.currentVersion });
      return;
    }
    if (c.quiet && !this.manual) {
      this.set(this.settled);
      return;
    }
    this.set({ kind: 'error', message: c.message });
  }

  private checked() {
    this.lastChecked = this.o.now();
    this.o.onChecked?.(this.lastChecked);
  }

  private set(s: UpdateState) {
    this.state = s;
    if (s.kind === 'idle' || s.kind === 'notAvailable' || s.kind === 'available' || s.kind === 'downloaded') this.settled = s;
    this.emit();
  }

  private emit() {
    try {
      this.o.onChange(this.status());
    } catch {
      /* a closed window must not break the updater */
    }
  }
}

function clampPercent(p: unknown): number {
  const n = Number(p);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
}
