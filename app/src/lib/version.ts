// The version built into the renderer (vite.config.ts `define`).  The desktop app asks its main process instead; a
// browser has no main process to ask.
declare const __KINETIC_VERSION__: string | undefined;

/** The package version of this build, or null where nothing defined it (node tests). */
export const BUILD_VERSION: string | null = typeof __KINETIC_VERSION__ === 'string' ? __KINETIC_VERSION__ : null;

/** The version line of a browser build: "1.9.14 (browser)". */
export function browserVersionText(version: string | null = BUILD_VERSION): string {
  return version ? `${version} (browser)` : 'Browser preview';
}
