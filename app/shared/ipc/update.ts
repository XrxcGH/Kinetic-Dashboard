// Auto-update, "what's new", and the robot library's versions.

// ---------------------------------------------------------------------------------------------------------------
// Auto-update.  electron/updater.ts drives electron-updater (GitHub provider XrxcGH/Kinetic-Dashboard, or the generic
// provider at KINETIC_UPDATE_URL for local tests).  Checks 10 s after start and every 4 hours; quiet when offline or
// rate-limited.  shell/update/* shows the status-bar chip, the "ready" prompt, and the "what's new" toast.
// ---------------------------------------------------------------------------------------------------------------

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; version: string; notes: string; date: string | null }
  | { kind: 'notAvailable'; version: string }
  | { kind: 'downloading'; version: string; percent: number; bytesPerSecond: number; transferred: number; total: number }
  | { kind: 'downloaded'; version: string; notes: string; date: string | null }
  | { kind: 'error'; message: string };

/** Shown once after the app restarted into a newer version. */
export interface WhatsNewInfo {
  from: string;
  version: string;
  /** Release notes saved when the update was downloaded (markdown or GitHub's HTML); '' when unknown. */
  notes: string;
  url: string;
}

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  /** false in development builds and in copies that were not installed with the installer. */
  supported: boolean;
  unsupportedReason: string | null;
  /** Time (ms since the epoch) of the last finished check, or null. */
  lastChecked: number | null;
  autoDownload: boolean;
  allowPrerelease: boolean;
  /** "github:XrxcGH/Kinetic-Dashboard" or the KINETIC_UPDATE_URL override. */
  feed: string;
  /** The updater's log file (userData/logs/updater.log). */
  logFile: string;
  whatsNew: WhatsNewInfo | null;
  /**
   * Set when this copy cannot install updates itself, only on macOS: an app without a Developer ID signature (Squirrel.Mac
   * refuses to install), or one running from the disk image.  Kinetic still checks GitHub, but download() opens the new
   * DMG in the browser and nothing installs on restart.  The text is one or two sentences for the user.  Absent or null
   * on Windows and Linux.
   */
  manualInstall?: string | null;
}

export interface LibraryVersions {
  /** KineticCore.VERSION of the robot library this app installs (null when it cannot be read). */
  bundled: string | null;
  /** KineticCore.VERSION in <projectDir>/TeamCode/src/main/java/com/kinetic (null when not installed or unknown). */
  project: string | null;
  /** Library files, kinetic.gradle too, that the project's copy of the same version does not have or has with other text (an update cut off halfway, or a change of the team). */
  differs?: string[];
  /** Files in the project that an install replaces with other text, as paths in the project folder.  In an older copy that is what changed since, too. */
  replaces?: string[];
}
