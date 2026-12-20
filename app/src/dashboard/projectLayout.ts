// The project's own dashboard layout (item 9 S17b): where it sits in a robot project, whether it differs from the
// layout on screen, and which projects already answered the one-time offer.  Pure, so node runs it in the tests; the
// card is ProjectLayoutOffer.tsx and the file read is layoutFiles.ts openProjectLayout.
import type { DashboardLayout, WidgetInstance } from './types.ts';
import { TEMPLATE_MAP_PATH } from '../lib/templateProject.ts';

/**
 * The layout file next to the template map (TeamCode/src/main/assets/kinetic/layout.json).  The robot serves the same
 * APK asset as its fallback layout once the project is deployed; the offer reads it from the project folder before.
 */
export const PROJECT_LAYOUT_PATH = TEMPLATE_MAP_PATH.replace(/[^/]+$/, 'layout.json');

/** localStorage key: JSON string[] of project folders (projectKey) that used or dismissed the offer. */
export const PROJECT_LAYOUT_OFFER_KEY = 'kinetic.projectLayoutOffer';

/** How many project folders the record keeps (the oldest are dropped first). */
const MAX_PROJECTS = 50;

/** A value with its object keys in sorted order, so two settings objects written in another order compare equal. */
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(o)
      .sort()
      .map((k) => [k, sorted(o[k])]),
  );
}

function widgetKey(w: WidgetInstance): unknown[] {
  return [w.type, w.title ?? '', w.x, w.y, w.w, w.h, w.updatePeriodMs ?? null, sorted(w.config ?? {}), (w.children ?? []).map(widgetKey)];
}

/**
 * What a layout shows, without the tab and widget ids (a file read without ids gets new ones each time): tab names and
 * modes, and each widget's type, title, cell rectangle, update period, settings (in any key order), and list children.
 */
export function layoutContentKey(layout: DashboardLayout): string {
  return JSON.stringify(layout.tabs.map((t) => [t.name, t.mode ?? '', t.widgets.map(widgetKey)]));
}

/** true when the project's layout would change what the dashboard shows. */
export function projectLayoutDiffers(project: DashboardLayout, current: DashboardLayout): boolean {
  return layoutContentKey(project) !== layoutContentKey(current);
}

/** One spelling per folder: forward slashes, no trailing slash, and a Windows path in lower case. */
export function projectKey(dir: string): string {
  const p = dir.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return /^[A-Za-z]:\//.test(p) || p.startsWith('//') ? p.toLowerCase() : p;
}

/** The stored record as a list of folder keys (anything else reads as empty). */
export function parseOfferRecord(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length > 0) : [];
  } catch {
    return [];
  }
}

/** true when this project already used or dismissed the offer. */
export function offerAnswered(record: readonly string[], dir: string): boolean {
  return record.includes(projectKey(dir));
}

/** The record with this project added (last), at most MAX_PROJECTS long. */
export function markOfferAnswered(record: readonly string[], dir: string): string[] {
  const key = projectKey(dir);
  return [...record.filter((k) => k !== key), key].slice(-MAX_PROJECTS);
}
