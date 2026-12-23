// The project's own dashboard layout (item 9 S17b): where it sits in a robot project, whether it differs from the
// layout on screen, and which projects already answered the one-time offer.  Pure, so node runs it in the tests; the
// card is ProjectLayoutOffer.tsx and the file read is layoutFiles.ts openProjectLayout.
import type { DashboardLayout, WidgetInstance } from './types.ts';
import { TEMPLATE_MAP_PATH } from '../lib/templateProject.ts';
import { listText, plural } from '../lib/text.ts';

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

/**
 * Settings that a card writes while it is used, not when it is set up: field markers, the zero reference, tried gain
 * sets, and step test values.  They never make two layouts different.
 */
const RUNTIME_KEYS: ReadonlySet<string> = new Set(['markers', 'reference', 'history', 'stepA', 'stepB', 'stepPeriod']);

function setupConfig(config: Record<string, unknown> | undefined): unknown {
  return sorted(Object.fromEntries(Object.entries(config ?? {}).filter(([k]) => !RUNTIME_KEYS.has(k))));
}

function widgetKey(w: WidgetInstance): unknown[] {
  return [w.type, w.title ?? '', w.x, w.y, w.w, w.h, w.updatePeriodMs ?? null, setupConfig(w.config), (w.children ?? []).map(widgetKey)];
}

/** Takes the first entry that passes out of the list. */
function take<T>(list: T[], pass: (v: T) => boolean): T | undefined {
  const i = list.findIndex(pass);
  return i < 0 ? undefined : list.splice(i, 1)[0];
}

/** The cards of two versions of a tab that differ, by title: changed, only in one, or only in the other. */
function cardsThatDiffer(project: readonly WidgetInstance[], current: readonly WidgetInstance[]): string[] {
  const keyed = (w: WidgetInstance) => ({ w, key: JSON.stringify(widgetKey(w)) });
  const mine = current.map(keyed);
  const theirs = project.map(keyed).filter((p) => !take(mine, (m) => m.key === p.key));
  for (const p of theirs) take(mine, (m) => m.w.type === p.w.type && (m.w.title ?? '') === (p.w.title ?? ''));
  return [...theirs, ...mine].map(({ w }) => w.title || w.type);
}

/** More cards than this are counted per tab instead of named. */
const NAMED_CARDS = 6;

/**
 * What the project's layout would change, in one line: "Same 10 tabs; 2 cards differ: Route (Route and alliance), TeleOp
 * (Shots)."  Tabs are matched by name.
 */
export function layoutDiffSummary(project: DashboardLayout, current: DashboardLayout): string {
  const rest = [...current.tabs];
  const added: string[] = [];
  const modes: string[] = [];
  const changed: { tab: string; cards: string[] }[] = [];
  for (const t of project.tabs) {
    const mine = take(rest, (c) => c.name === t.name);
    if (!mine) {
      added.push(t.name);
      continue;
    }
    if ((mine.mode ?? '') !== (t.mode ?? '')) modes.push(t.name);
    const cards = cardsThatDiffer(t.widgets, mine.widgets);
    if (cards.length) changed.push({ tab: t.name, cards });
  }
  const parts: string[] = [];
  const same = project.tabs.length - added.length;
  if (!added.length && !rest.length) parts.push(`Same ${plural(same, 'tab')}`);
  else {
    if (added.length) parts.push(`Adds ${plural(added.length, 'tab')} (${listText(added)})`);
    if (rest.length) parts.push(`${added.length ? 'leaves' : 'Leaves'} out ${plural(rest.length, 'tab')} (${listText(rest.map((t) => t.name))})`);
  }
  const n = changed.reduce((sum, c) => sum + c.cards.length, 0);
  if (n) {
    const where = changed.map((c) => (n <= NAMED_CARDS ? `${c.tab} (${listText(c.cards)})` : `${c.tab} (${c.cards.length})`)).join(', ');
    parts.push(`${plural(n, 'card')} ${n === 1 ? 'differs' : 'differ'}: ${where}`);
  }
  if (modes.length) parts.push(`${modes.length === 1 ? 'another mode' : 'other modes'} on ${listText(modes)}`);
  if (parts.length === 1 && !added.length && !rest.length) parts.push('in another order');
  return `${parts.join('; ')}.`;
}

/**
 * What a layout shows, without the tab and widget ids (a file read without ids gets new ones each time): tab names and
 * modes, and each widget's type, title, cell rectangle, update period, settings (in any key order, without what a card
 * writes while it is used), and list children.  The order the cards are saved in does not show, so it does not count.
 */
export function layoutContentKey(layout: DashboardLayout): string {
  return JSON.stringify(layout.tabs.map((t) => [t.name, t.mode ?? '', t.widgets.map((w) => JSON.stringify(widgetKey(w))).sort()]));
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
