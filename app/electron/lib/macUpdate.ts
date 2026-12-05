// Updates on macOS, free of Electron so tests can run it under plain Node (tests/macUpdate.test.mjs).
// electron/updater.ts runs codesign and wires the results to the updater.
//
// electron-updater's MacUpdater installs through Squirrel.Mac, which refuses an update unless the running app is signed
// with an Apple Developer ID (and the update carries the same signature).  Kinetic's Mac builds are ad-hoc signed until a
// Developer ID is added to the release pipeline, so an unsigned Mac app only checks GitHub for a newer version and sends
// the user to the new DMG in the browser.  A Developer ID-signed app downloads and installs like the Windows installer,
// unless it runs from a place Squirrel cannot replace (the mounted disk image, or a translocated copy that was opened
// straight from Downloads).

/** True when `codesign -dv --verbose=2` output (it prints to stderr) shows a Developer ID Application signature. */
export function isDeveloperIdSigned(codesignOutput: string): boolean {
  return /^Authority=Developer ID Application:/m.test(codesignOutput || '');
}

/** The .app bundle that holds a Mac executable (…/Kinetic.app/Contents/MacOS/Kinetic), or null. */
export function macBundlePath(execPath: string): string | null {
  const m = /^(\/.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath || '');
  return m ? m[1] : null;
}

/**
 * Why a Mac app at this path cannot replace itself, or null: running from the mounted disk image (/Volumes/…) or from
 * App Translocation (a read-only copy macOS makes of an app opened from where it was downloaded).
 */
export function macLocationProblem(bundlePath: string | null): string | null {
  if (!bundlePath) return null;
  if (bundlePath.startsWith('/Volumes/')) return 'Kinetic is running from the disk image.';
  if (bundlePath.includes('/AppTranslocation/')) return 'Kinetic is running from a temporary copy that macOS made.';
  return null;
}

/** Shown before codesign has answered (the updater does not download in the meantime). */
export const MAC_PENDING_NOTE = 'Mac builds are installed by downloading the new DMG from GitHub.';

/**
 * The sentence explaining why this Mac app installs updates by browser download, or null when it updates itself
 * (Developer ID-signed and in a place it can replace).
 */
export function macManualInstallNote(signed: boolean, bundlePath: string | null): string | null {
  if (!signed) return 'This Mac build is not signed with an Apple Developer ID, so it cannot update itself. Mac builds are installed by downloading the new DMG from GitHub.';
  const where = macLocationProblem(bundlePath);
  if (where) return `${where} Drag Kinetic to the Applications folder so it can update itself; until then, download the new DMG from GitHub.`;
  return null;
}

/** electron-updater's UpdateInfo, as far as the DMG lookup reads it. */
export interface MacUpdateInfoLike {
  version?: string;
  /** The release tag (GitHub provider), for example "v1.7.0". */
  tag?: string | null;
  files?: { url?: string }[] | null;
}

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const TAG = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The DMG listed in latest-mac.yml: a file name ending in .dmg (the one named "-mac.dmg" or "universal" first). */
export function pickDmgFile(files: MacUpdateInfoLike['files']): string | null {
  const names = (Array.isArray(files) ? files : []).map((f) => (f && typeof f.url === 'string' ? f.url.trim() : '')).filter((u) => /\.dmg$/i.test(u));
  if (!names.length) return null;
  return names.find((u) => /-mac\.dmg$/i.test(u)) ?? names.find((u) => /universal/i.test(u)) ?? names[0];
}

/**
 * Where "Download" sends an unsigned Mac app: the DMG asset of the new release when latest-mac.yml lists one, otherwise
 * the release page of that version, otherwise the list of all releases.  Always an https URL.
 *   releasesUrl: https://github.com/<owner>/<repo>/releases
 *   feedUrl: the KINETIC_UPDATE_URL override (generic provider), or null for GitHub
 */
export function macDownloadUrl(info: MacUpdateInfoLike | null, version: string | null, releasesUrl: string, feedUrl: string | null = null): string {
  const v = version && VERSION.test(version) ? version : info?.version && VERSION.test(info.version) ? info.version : null;
  const tag = info?.tag && TAG.test(info.tag) ? info.tag : v ? `v${v}` : null;
  const releasePage = tag ? `${releasesUrl}/tag/${tag}` : releasesUrl;
  const dmg = pickDmgFile(info?.files);
  if (!dmg) return releasePage;
  let url: string | null = null;
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(dmg)) url = new URL(dmg).href;
    else if (feedUrl) url = new URL(dmg, feedUrl).href;
    else if (tag && !/[/\\?#]/.test(dmg)) url = `${releasesUrl}/download/${tag}/${encodeURIComponent(dmg.replace(/ /g, '-'))}`;
  } catch {
    url = null;
  }
  return url && isHttpsUrl(url) ? url : releasePage;
}

export function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}
