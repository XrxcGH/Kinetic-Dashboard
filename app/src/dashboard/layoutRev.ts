// The generation record of the default layout (DEFAULT-TABS-SPEC §8): which generator generation drew a layout, and
// whether the one-time "New default tabs" offer was already shown for it.  A layout the user changed is never redrawn,
// and a layout from an older generation (even an untouched one) is never redrawn by the new generator: it only gets
// the offer, once per layout name.
//
// Pure (no React, no store, no DOM), so tests/layoutRev.test.mjs runs it in node: keep the imports relative, with the
// .ts suffix, and type-only.
import type { DashboardLayout, WidgetInstance } from './types.ts';

/**
 * The generation of the default layout generator.  1: the feature-driven tabs (before v1.4.0).  2: the slot tabs,
 * whose cards find their data by role (DEFAULT-TABS-SPEC).  Raise it only when the generated tabs change in a way an
 * existing user should be offered; never lower it.
 */
export const DEFAULT_LAYOUT_GEN = 4; // 3: one Battery card on every default tab (1.9.1).  4: one 24 x 13 grid, scaled to fit.

/** Per layout name: what the default layout generator made (saved as kinetic.layoutAuto.<name>). */
export interface LayoutAutoRecord {
  /**
   * Signature of the layout as the generator made it (defaultLayout.layoutSignature), or null when the layout was not
   * generated.  The layout counts as untouched while its signature still matches.
   */
  sig: string | null;
  /** Robot features the layout already has cards for, or that the user was already offered (never offered twice). */
  features: string[];
  /** The generator generation that drew the layout; absent means 1 (records written before generations existed). */
  gen?: number;
  /** The highest generation already offered for this layout name (the "New default tabs" offer shows once). */
  offeredRev?: number;
  /**
   * Where the layout came from when it was last loaded: 'robot' (Download from robot, in any mode) or 'file' (File >
   * Open, or a layout added in Settings > Layouts).  Absent for a layout made on this laptop.
   */
  origin?: LayoutOrigin;
  /**
   * The layout's signature (defaultLayout.layoutSignature) right after it was loaded.  While it still matches, the
   * user has not edited the layout, and the setup prompts stay away from it (loadedUntouched).
   */
  originSig?: string;
  /**
   * true while the user sets the layout up from blank (File > New layout…, Clear layout…, or a first tab in a layout
   * with no tabs) and has not locked it since: with no Show grid choice of their own, the faint grid shows until then
   * (gridShown).  The first Lock layout clears it for good, and so do the default tabs and a layout from the robot or a
   * file.
   */
  settingUp?: boolean;
}

export type LayoutOrigin = 'robot' | 'file';

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * Parses a stored record (the raw JSON text, or null when there is none).  It keeps `sig`, `features`, a finite `gen`
 * and `offeredRev`, an `origin` of 'robot' or 'file', a string `originSig`, and `settingUp` when it is true; anything
 * else is dropped.  Unreadable
 * text, or JSON that is not an object, is no record.
 */
export function parseLayoutAutoRecord(raw: string | null | undefined): LayoutAutoRecord | null {
  if (!raw) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const rec: LayoutAutoRecord = {
    sig: typeof r.sig === 'string' ? r.sig : null,
    features: Array.isArray(r.features) ? r.features.filter((f): f is string => typeof f === 'string') : [],
  };
  const gen = finite(r.gen);
  const offeredRev = finite(r.offeredRev);
  if (gen !== undefined) rec.gen = gen;
  if (offeredRev !== undefined) rec.offeredRev = offeredRev;
  if (r.origin === 'robot' || r.origin === 'file') rec.origin = r.origin;
  if (typeof r.originSig === 'string') rec.originSig = r.originSig;
  if (r.settingUp === true) rec.settingUp = true;
  return rec;
}

/**
 * What the app may do with a layout, from its record and its current signature (DEFAULT-TABS-SPEC §8):
 * - 'follow': the untouched current default.  It may be drawn again for the robot's features.
 * - 'user': the user's layout (a current-generation layout they changed, or one from a newer app version).  Only the
 *   per-feature "Cards for this robot" offer.
 * - 'offer': a layout from an older generation, or with no record (imported, downloaded, or from the robot), that was
 *   not offered the new defaults yet.  Show the one-time offer; never redraw it.
 * - 'none': the same, already offered.  Treated as the user's layout.
 */
export type LayoutRevAction = 'follow' | 'user' | 'offer' | 'none';

export function layoutRevAction(rec: LayoutAutoRecord | null | undefined, currentSig: string, gen: number = DEFAULT_LAYOUT_GEN): LayoutRevAction {
  const drawnBy = rec?.gen ?? 1;
  if (rec && drawnBy === gen) return rec.sig !== null && rec.sig === currentSig ? 'follow' : 'user';
  // Drawn by a newer app version: never redraw it, and do not offer older defaults.
  if (rec && drawnBy > gen) return 'user';
  return (rec?.offeredRev ?? 0) >= gen ? 'none' : 'offer';
}

/**
 * `patch` applied over a record, keeping every field it does not name (the generation and the offer shown), so writing
 * the features never loses them.  No record is { sig: null, features: [] }.  `origin`, `originSig`, and `settingUp` are
 * cleared by naming them with undefined ({ origin: undefined, originSig: undefined }); a patch that leaves them out
 * keeps them.
 */
export function mergeLayoutAutoRecord(rec: LayoutAutoRecord | null | undefined, patch: Partial<LayoutAutoRecord>): LayoutAutoRecord {
  const out: LayoutAutoRecord = { ...(rec ?? { sig: null, features: [] }) };
  if (patch.sig !== undefined) out.sig = patch.sig;
  out.features = (patch.features ?? out.features).slice();
  if (patch.gen !== undefined) out.gen = patch.gen;
  if (patch.offeredRev !== undefined) out.offeredRev = patch.offeredRev;
  if ('origin' in patch) {
    if (patch.origin) out.origin = patch.origin;
    else delete out.origin;
  }
  if ('originSig' in patch) {
    if (patch.originSig !== undefined) out.originSig = patch.originSig;
    else delete out.originSig;
  }
  if ('settingUp' in patch) {
    if (patch.settingUp) out.settingUp = true;
    else delete out.settingUp;
  }
  return out;
}

/**
 * Whether the faint grid shows (View > Show grid; user 2026-12-18).  The user's own choice (`choice` true or false)
 * always wins.  With none (automatic, the default), it shows only while the layout on screen is being set up from
 * blank (`settingUp`) and is not locked; the first Lock layout ends that for good (the caller clears `settingUp`).
 */
export function gridShown(choice: boolean | undefined, rec: LayoutAutoRecord | null | undefined, locked: boolean): boolean {
  if (choice === true || choice === false) return choice;
  return rec?.settingUp === true && !locked;
}

/**
 * The Show grid choices in Settings > Appearance (user 2026-12-18): Automatic (no stored choice, so gridShown decides),
 * On, and Off.  View > Show grid only sets On or Off.
 */
export type ShowGridMode = 'auto' | 'on' | 'off';
export const SHOW_GRID_MODES: readonly ShowGridMode[] = ['auto', 'on', 'off'];
export const SHOW_GRID_MODE_LABELS: Record<ShowGridMode, string> = { auto: 'Automatic', on: 'On', off: 'Off' };

/** The Settings choice for a stored Show grid choice (none is Automatic). */
export function showGridMode(choice: boolean | undefined): ShowGridMode {
  return choice === true ? 'on' : choice === false ? 'off' : 'auto';
}

/** The stored Show grid choice for a Settings choice: undefined for Automatic (the stored choice is removed). */
export function showGridChoice(mode: ShowGridMode): boolean | undefined {
  return mode === 'on' ? true : mode === 'off' ? false : undefined;
}

/** The name of the layout Kinetic makes on first start (earlier versions called it "default"; layoutStore renames it). */
export const DEFAULT_LAYOUT_NAME = 'Default';
/** The name earlier versions gave the first-start layout. */
export const OLD_DEFAULT_LAYOUT_NAME = 'default';
/** The name File > New layout… suggests ("New layout 2" and so on when it is taken; freeLayoutName). */
export const NEW_LAYOUT_NAME = 'New layout';
/** The name of the one tab a new layout starts with (the name the New tab dialog suggests for a first tab). */
export const FIRST_TAB_NAME = 'Tab 1';

/** A blank layout (File > New layout…): one empty tab, with the id `tabId`. */
export function blankLayout(tabId: string): DashboardLayout {
  return { version: 1, tabs: [{ id: tabId, name: FIRST_TAB_NAME, widgets: [] }] };
}

/**
 * The record of a new blank layout: set up from blank (so the faint grid shows on Automatic until its first lock), the
 * user's own layout (never redrawn, and no "New default tabs" offer), and `features` already known (no "Cards for this
 * robot" note for them; Edit > Cards for this robot… still offers them).
 */
export function newLayoutRecord(features: readonly string[] = [], gen: number = DEFAULT_LAYOUT_GEN): LayoutAutoRecord {
  return { sig: null, features: features.slice(), gen, offeredRev: gen, settingUp: true };
}

/**
 * Why `name` cannot be a new layout's name, or null when it can: it needs some text, none of the characters a file name
 * cannot have, and a name no layout in `taken` has (names compare without case or outer spaces).
 */
export function layoutNameProblem(name: string, taken: Iterable<string> = []): string | null {
  const n = name.trim();
  if (!n) return 'Type a name.';
  if (/[\\/:*?"<>|]/.test(n)) return 'Do not use \\ / : * ? " < > or |.';
  for (const t of taken) if (t.trim().toLowerCase() === n.toLowerCase()) return 'A layout has this name already.';
  return null;
}

/**
 * true while the layout is exactly as it came from the robot or a file: the record names an origin, and the layout's
 * signature now (`currentSig`) is the one it had right after loading.  Such a layout is the team's own, so the setup
 * prompts ("Cards for this robot", "New default tabs", and the Getting started tip) wait until the user edits it.
 */
export function loadedUntouched(rec: LayoutAutoRecord | null | undefined, currentSig: string): boolean {
  return !!rec?.origin && rec.originSig === currentSig;
}

/** The record with the offer of generation `gen` marked as shown (a layout with no record gets an empty one). */
export function markOffered(rec: LayoutAutoRecord | null | undefined, gen: number = DEFAULT_LAYOUT_GEN): LayoutAutoRecord {
  const base: LayoutAutoRecord = rec ? { ...rec, features: rec.features.slice() } : { sig: null, features: [] };
  base.offeredRev = Math.max(base.offeredRev ?? 0, gen);
  return base;
}

/**
 * true when the layout already has cards of the slot tabs (a card with a `config.slot`): a copy of the new defaults
 * saved under another name, for example.  Such a layout needs no offer.
 */
export function layoutHasSlots(layout: DashboardLayout): boolean {
  const has = (w: WidgetInstance): boolean => {
    const slot = (w.config as { slot?: unknown } | undefined)?.slot;
    return (typeof slot === 'string' && slot !== '') || (w.children ?? []).some(has);
  };
  return layout.tabs.some((t) => t.widgets.some(has));
}

/**
 * Which "New default tabs" offer a layout gets (DEFAULT-TABS-SPEC §8), once layoutRevAction says 'offer' and the
 * layout is not exactly as it came from the robot or a file (loadedUntouched):
 * - 2: the layout has no cards of the slot tabs (made before them, imported, or from the robot): offer the slot tabs,
 *   unless that offer was already shown (`offeredRev` 2 or more: the user saw the slot tabs and kept their own).
 * - 4: it has slot cards, and one of them is not a slot of today's tabs or not the type its slot has today
 *   (`slotType`, from defaultTabDefs.ts slotDef): a layout of the generation 2 or 3 tabs, offered the generation 4
 *   tabs (one 24 x 13 grid that scales to fit the window, with fewer, larger cards).
 * - null: no offer: an empty layout (it has its own "Use the default layout" button), or one whose slot cards all
 *   match today's slots already (a copy of the current defaults saved under another name, for example).
 */
export function newDefaultsOfferGen(layout: DashboardLayout, slotType: (slot: string) => string | undefined, offeredRev = 0): 2 | 4 | null {
  if (!layout.tabs.length) return null;
  if (!layoutHasSlots(layout)) return offeredRev >= 2 ? null : 2;
  let current = true;
  const check = (w: WidgetInstance) => {
    const slot = (w.config as { slot?: unknown } | undefined)?.slot;
    if (typeof slot === 'string' && slot !== '' && slotType(slot) !== w.type) current = false;
    (w.children ?? []).forEach(check);
  };
  layout.tabs.forEach((t) => t.widgets.forEach(check));
  return current ? null : 4;
}

/** The layout name for "Open as a new layout": `base`, else `base 2`, `base 3`, ... (names compare without case). */
export function freeLayoutName(base: string, taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, (n) => n.trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const name = `${base} ${i}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}
