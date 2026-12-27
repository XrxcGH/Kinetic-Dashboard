// Which browser permissions a page may use.  Electron grants every permission by default, so each session gets handlers
// that refuse all of them: robot web pages, the PDF window, and any session made later.  Only Kinetic's own page keeps
// the few it uses.  Free of Electron, so tests can run it under plain Node (tests/webPermissions.test.mjs).

import type { PagePopup } from '../../shared/ipc';

/** What Kinetic's own page uses.  Anything not listed is refused there too. */
export const OWN_PAGE_PERMISSIONS: ReadonlySet<string> = new Set([
  'clipboard-sanitized-write', // the Copy buttons (navigator.clipboard.writeText) and Copy image (lib/pngExport.ts)
  'screen-wake-lock', // keeps the screen on during a tuning run (RunOverlay.tsx)
  // Chromium asks for these before a page may reach a robot (192.168.43.1), or the simulator and the USB link
  // (127.0.0.1): the /ws connection in robot/store.ts and every fetch of a robot URL.
  'local-network',
  'loopback-network',
  'local-network-access',
]);

/** Whether a page may use `permission`; `ownPage` is true only for Kinetic's page in Kinetic's window. */
export function mayUse(permission: string, ownPage: boolean): boolean {
  return ownPage && OWN_PAGE_PERMISSIONS.has(permission);
}

/** The part of Electron's Session used here; `C` is its WebContents. */
export interface PermissionSession<C> {
  setPermissionRequestHandler(handler: (contents: C, permission: string, callback: (granted: boolean) => void, details: { requestingUrl?: string }) => void): void;
  setPermissionCheckHandler(handler: (contents: C | null, permission: string, origin: string, details: { requestingUrl?: string }) => boolean): void;
  setDevicePermissionHandler(handler: () => boolean): void;
}

/**
 * Refuses every permission in `session` but those of Kinetic's own page.  `isOwnPage` gets the asking WebContents and
 * the address of the asking frame.  USB, HID, and serial devices are always refused; with no select-* listener,
 * Electron also cancels their pickers.  `mayCopy`: whether another page may put text on the clipboard now (copyGate).
 */
export function restrictPermissions<C>(session: PermissionSession<C>, isOwnPage: (contents: C, url: string) => boolean, mayCopy: (contents: C) => boolean = () => false): void {
  const allowed = (contents: C | null, permission: string, url: string | undefined): boolean => {
    try {
      if (contents == null) return false;
      return mayUse(permission, !!url && isOwnPage(contents, url)) || (permission === COPY && mayCopy(contents));
    } catch {
      return false;
    }
  };
  session.setPermissionRequestHandler((contents, permission, callback, details) => callback(allowed(contents, permission, details.requestingUrl)));
  session.setPermissionCheckHandler((contents, permission, _origin, details) => allowed(contents, permission, details.requestingUrl));
  session.setDevicePermissionHandler(() => false);
}

/** Writing cleaned text to the clipboard: a Copy button that uses navigator.clipboard.writeText.  It never reads. */
const COPY = 'clipboard-sanitized-write';
/** How long after a click or a key a page may copy: Chromium's own limit for a user action. */
const COPY_MS = 5000;

/**
 * Lets a robot web page copy right after the person clicked or pressed a key in it, and at no other time.  `input` gets
 * its input events.
 */
export function copyGate<C extends object>(now: () => number = Date.now): { input(contents: C, type: string): void; mayCopy(contents: C): boolean } {
  const last = new WeakMap<C, number>();
  return {
    input(contents, type) {
      if (/^(mouseDown|mouseUp|rawKeyDown|keyDown|touchEnd|gestureTap)$/.test(type)) last.set(contents, now());
    },
    mayCopy: (contents) => Math.abs(now() - (last.get(contents) ?? -Infinity)) < COPY_MS,
  };
}

/** The <webview> partition of Robot Web Apps (IntegrationsPage.tsx). */
export const ROBOT_PAGES_PARTITION = 'persist:robot-web-apps';

/** Whether a robot web page may load `url` in its frame: web pages only, never a file or another program's link. */
export function isRobotPageUrl(url: string): boolean {
  try {
    return /^https?:$/.test(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** How long until a page that opens windows by itself is reported again, unless the person clicks before that. */
const TELL_AGAIN_MS = 60_000;

/**
 * The new windows of one robot web page: Kinetic has none for them, so a web address goes to the system browser.  Only
 * after a click or a key in the page, and one window for each, so a page cannot fill the browser with tabs.  `input` gets
 * its input events.  `ask` returns the address to open now, or what to tell the person about one that is not opened.
 */
export function newWindows(now: () => number = Date.now): {
  input(type: string): void;
  ask(w: { url: string; page: string; hasData?: boolean }): { open?: string; tell?: PagePopup };
} {
  let clicked = -Infinity;
  /** The last click or key already had its window. */
  let used = false;
  let told = -Infinity;
  return {
    input(type) {
      if (/^(mouseDown|rawKeyDown|keyDown|touchEnd)$/.test(type)) {
        clicked = now();
        used = false;
        told = -Infinity;
      }
      // A long press: the page acts when the button goes up.
      else if (type === 'mouseUp' && !used && clicked > -Infinity) clicked = now();
    },
    ask({ url, page, hasData }) {
      const recent = Math.abs(now() - clicked) < COPY_MS;
      const byPerson = recent && !used;
      used = true;
      const why = !url || url === 'about:blank' ? 'blank' : !isRobotPageUrl(url) ? 'blocked' : hasData ? 'form' : null;
      const address = why ? null : withoutPassword(url);
      if (byPerson) return address ? { open: address } : { tell: { why: why ?? 'blocked', url: null, page } };
      if (Math.abs(now() - told) < TELL_AGAIN_MS) return {};
      told = now();
      return { tell: { why: why ?? (recent ? 'another' : 'noClick'), url: address, page } };
    },
  };
}

function withoutPassword(url: string): string {
  const u = new URL(url);
  u.username = '';
  u.password = '';
  return u.href;
}

/** Whether a <webview> may be attached: only a robot web page, in the session of the robot web pages. */
export function mayAttachWebview(params: Record<string, string | undefined>): boolean {
  return params.partition === ROBOT_PAGES_PARTITION && isRobotPageUrl(params.src ?? '');
}