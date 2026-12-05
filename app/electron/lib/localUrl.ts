// Which local paths and URLs the main process loads for documents (local images, PDF export).  A UNC path
// (\\host\share\x.png, or file://host/share/x.png) makes Windows open an SMB connection and send the user's NTLM
// credentials to that host, so only paths on a local drive (or the POSIX root) are allowed.  Pure, for unit tests,
// except resolveLocalPath (which reads the file system).
import fsp from 'node:fs/promises';
import path from 'node:path';

/** True for an absolute path on a drive (C:\..., C:/...) on Windows, or under / (not //) elsewhere. */
export function isLocalDrivePath(p: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return /^[A-Za-z]:[\\/]/.test(p);
  return p.startsWith('/') && !p.startsWith('//');
}

/**
 * The local path a <LOCAL_FILE_SCHEME>://local/<path> URL names (the renderer's localFileUrl in pages/docs/markdown.ts
 * makes them): "kinetic-file://local/C:/docs/a%20b.png" -> "C:\docs\a b.png" on Windows, and
 * "kinetic-file://local/Users/jo/robot/docs/a.png" -> "/Users/jo/robot/docs/a.png" on macOS and Linux.  Null when the
 * path is not on a local drive (a UNC //host/share path, or a relative one).  Throws on a URL or a percent escape that
 * does not parse (the protocol handler answers 400).
 */
export function localFileUrlPath(url: string, platform: NodeJS.Platform = process.platform): string | null {
  const u = new URL(url);
  let p = decodeURIComponent(u.pathname);
  if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1); // /C:/... -> C:/...
  const lib = platform === 'win32' ? path.win32 : path.posix;
  p = lib.normalize(p);
  // Local drives only, checked before anything touches the path: a UNC path (//host/share from a README) would make
  // Windows connect to that host and send the user's NTLM credentials.
  return isLocalDrivePath(p, platform) && lib.isAbsolute(p) ? p : null;
}

/** A file: URL with no host whose path is on a local drive (never file://host/share or file:////host/share). */
export function isLocalFileUrl(url: string, platform: NodeJS.Platform = process.platform): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'file:' || u.host !== '') return false;
  let p = u.pathname;
  try {
    p = decodeURIComponent(p);
  } catch {
    return false;
  }
  return platform === 'win32' ? /^\/[A-Za-z]:\//.test(p) : isLocalDrivePath(p, platform);
}

/**
 * A URL the hidden PDF window may load: data:, http(s): (remote images, as the preview shows them), and file: URLs
 * with no host on a local drive.  Everything else, UNC file URLs included, is cancelled.
 */
export function isAllowedPdfUrl(url: string, platform: NodeJS.Platform = process.platform): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === 'data:' || u.protocol === 'http:' || u.protocol === 'https:') return true;
  return isLocalFileUrl(url, platform);
}

/**
 * Whether the main window may navigate to `url`: only its own page.  Packaged, the dist/index.html file URL (any hash
 * or query); in development, the dev server's origin (Vite's reloads).  `appPage` is that file URL or the dev URL.
 */
export function isAppPageUrl(url: string, appPage: string, dev: boolean): boolean {
  let u: URL;
  let app: URL;
  try {
    u = new URL(url);
    app = new URL(appPage);
  } catch {
    return false;
  }
  if (dev) return u.origin === app.origin && (u.protocol === 'http:' || u.protocol === 'https:');
  if (u.protocol !== 'file:' || u.host !== '') return false;
  // An invalid escape (%E0) stays in a file: URL's path, and decodeURIComponent throws on it: the guard must fail
  // closed (a throw in will-navigate would skip preventDefault and let the navigation through).
  try {
    return decodeURIComponent(u.pathname).toLowerCase() === decodeURIComponent(app.pathname).toLowerCase();
  } catch {
    return false;
  }
}

/** A link target as Windows stores it: \\?\C:\x -> C:\x (but \\?\UNC\host\share stays a network path). */
function plainLinkTarget(t: string): string {
  return t.replace(/^\\\\\?\\(?=[A-Za-z]:)/, '');
}

/**
 * `p` with every symbolic link and junction on the way resolved, or null when one of them points off a local drive
 * (a UNC share), the path cannot be read, or there are too many links.  A cloned repo can hold a link
 * (docs/logo.png -> \\host\share\x.png) whose own path passes isLocalDrivePath; each link is read with lstat and
 * readlink, so the remote target is never touched.
 */
export async function resolveLocalPath(p: string, platform: NodeJS.Platform = process.platform): Promise<string | null> {
  if (!isLocalDrivePath(p, platform)) return null;
  const sep = platform === 'win32' ? path.win32 : path.posix;
  let rest = sep.normalize(p).split(/[\\/]+/).filter(Boolean);
  // The root: "C:" on Windows (joined back as C:\), "" for POSIX.
  let cur = platform === 'win32' ? rest.shift()! + '\\' : '/';
  for (let hops = 0; rest.length; ) {
    const next = sep.join(cur, rest.shift()!);
    let st;
    try {
      st = await fsp.lstat(next);
    } catch {
      return null;
    }
    if (!st.isSymbolicLink()) {
      cur = next;
      continue;
    }
    if (++hops > 32) return null;
    let target: string;
    try {
      target = plainLinkTarget(await fsp.readlink(next));
    } catch {
      return null;
    }
    // A UNC target (\\host\share, //host/share) is refused before anything resolves it.
    if (/^[\\/]{2}/.test(target)) return null;
    const abs = sep.resolve(sep.dirname(next), target);
    if (!isLocalDrivePath(abs, platform)) return null;
    // Walk the target again from its root, followed by what was left of the path.
    const parts = sep.normalize(abs).split(/[\\/]+/).filter(Boolean);
    cur = platform === 'win32' ? parts.shift()! + '\\' : '/';
    rest = [...parts, ...rest];
  }
  return cur;
}
