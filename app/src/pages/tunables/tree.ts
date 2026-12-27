// Group tree for the Tunables page: "RobotConstants.Shooter" nests under "RobotConstants".
import type { FieldDoc } from '@shared/ipc';
import type { TunableField, TunableGroup } from '@shared/protocol';
import { formatTunableValue } from '../../components/tunables/values';

export interface TreeNode {
  /** Dotted path of this node, e.g. "RobotConstants.Shooter". */
  key: string;
  label: string;
  depth: number;
  children: TreeNode[];
  total: number;
  modified: number;
}

export function buildTree(groups: TunableGroup[]): TreeNode[] {
  const roots: TreeNode[] = [];
  const byKey = new Map<string, TreeNode>();
  const sorted = groups.slice().sort((a, b) => a.name.localeCompare(b.name));
  for (const g of sorted) {
    const parts = g.name.split('.').filter(Boolean);
    if (!parts.length) parts.push(g.name || '(default)');
    let parent: TreeNode | null = null;
    let key = '';
    parts.forEach((part, i) => {
      key = key ? `${key}.${part}` : part;
      let node = byKey.get(key);
      if (!node) {
        node = { key, label: part, depth: i, children: [], total: 0, modified: 0 };
        byKey.set(key, node);
        (parent ? parent.children : roots).push(node);
      }
      node.total += g.fields.length;
      node.modified += g.fields.filter((f) => f.modified).length;
      parent = node;
    });
  }
  return roots;
}

/** Flattened (pre-order) visible nodes, skipping children of collapsed nodes. */
export function flattenTree(nodes: TreeNode[], collapsed: Set<string>, out: TreeNode[] = []): TreeNode[] {
  for (const n of nodes) {
    out.push(n);
    if (n.children.length && !collapsed.has(n.key)) flattenTree(n.children, collapsed, out);
  }
  return out;
}

export function groupInSelection(groupName: string, selection: string | null): boolean {
  if (!selection) return true;
  return groupName === selection || groupName.startsWith(selection + '.');
}

// The search moved to components/tunables/search.ts (shared with the dashboard Tunables card); re-exported here so the
// page's imports stay the same.
export { fieldMatches, type FieldFilters } from '../../components/tunables/search';

/** A Java class name with nested-class `$` separators written as dots. */
export const norm = (s: string) => s.replace(/\$/g, '.');
/** The simple name of a Java class (the part after the last dot). */
export const simpleClass = (s: string) => norm(s).split('.').pop() ?? s;

export function docKey(className: string, field: string): string {
  return `${norm(className)}#${field}`;
}

/** Index of field docs by class + field, with a fallback by simple class name. */
export function indexDocs(docs: FieldDoc[]): Map<string, FieldDoc> {
  const m = new Map<string, FieldDoc>();
  for (const d of docs) {
    m.set(docKey(d.className, d.field), d);
    const simple = norm(d.className).split('.').pop();
    if (simple) {
      const k = `~${simple}#${d.field}`;
      if (!m.has(k)) m.set(k, d);
    }
  }
  return m;
}

export function lookupDoc(index: Map<string, FieldDoc>, f: TunableField): FieldDoc | undefined {
  return index.get(docKey(f.className, f.name)) ?? index.get(`~${norm(f.className).split('.').pop()}#${f.name}`);
}

/** Badge class for a source marker comment (FIXED / ADD / VERIFY / TUNE). */
export function markerClass(marker: string | undefined): string {
  switch ((marker ?? '').toUpperCase()) {
    case 'TUNE':
      return 'info';
    case 'VERIFY':
      return 'warn';
    case 'ADD':
      return 'err';
    default:
      return 'off';
  }
}

export function markerHint(marker: string | undefined): string {
  switch ((marker ?? '').toUpperCase()) {
    case 'TUNE':
      return 'TUNE: expected to be tuned on the robot.';
    case 'VERIFY':
      return 'VERIFY: check this value on the real robot.';
    case 'ADD':
      return 'ADD: a value still has to be added or measured.';
    case 'FIXED':
      return 'FIXED: a known-good value; change it only on purpose.';
    default:
      return marker ?? '';
  }
}

// ------------------------------------------------------------------------------------------------ row text

const MARKER_LEAD = /^[^A-Za-z]*([A-Z]+)\b[ \t]*(?:\(([^)\n]*)\))?[ \t]*[:\-–—]?\s*/;

/**
 * A field doc without its leading marker word, for a row that already shows the marker as a badge
 * ("TUNE: Heading tolerance." -> "Heading tolerance.").  A parenthesized note after the marker ("FIXED (CAD): ...")
 * comes back as `note`.  Search still uses the whole doc.
 */
export function splitDocMarker(doc: string, marker: string | undefined): { text: string; note: string } {
  const m = marker ? MARKER_LEAD.exec(doc) : null;
  if (!m || m[1] !== marker!.toUpperCase()) return { text: doc, note: '' };
  return { text: doc.slice(m[0].length).trim(), note: (m[2] ?? '').trim() };
}

/** A doc longer than this shows its start and a More button. */
export const DOC_LONG = 200;

/**
 * The start of a long doc (over DOC_LONG characters) for its collapsed row: whole sentences up to `limit` characters,
 * else whole words and "…".  null when the doc is short enough to show whole.
 */
export function docExcerpt(text: string, limit = 160): string | null {
  if (text.length <= DOC_LONG) return null;
  const head = text.slice(0, limit + 1);
  let sentence = -1;
  for (const m of head.matchAll(/[.!?](?=\s)|\n/g)) if ((m.index ?? 0) >= 60) sentence = m.index ?? -1;
  if (sentence > 0) return text.slice(0, sentence + 1).trimEnd();
  const space = head.lastIndexOf(' ');
  return `${text.slice(0, space >= 60 ? space : limit).trimEnd()}…`;
}

/**
 * A value as the row shows it next to "Default" and in a read-only row: numbers with at most 6 significant digits
 * (58.92400000000001 -> 58.924), whole numbers exact, lists bracketed, text quoted (an enum constant is not).
 */
export function shortValueText(v: unknown, type?: string): string {
  if (typeof v === 'number') return Number.isInteger(v) || !Number.isFinite(v) ? formatTunableValue(v) : String(parseFloat(v.toPrecision(6)));
  if (Array.isArray(v)) return '[' + v.map((x) => shortValueText(x)).join(', ') + ']';
  if (type === 'enum' && typeof v === 'string') return v;
  return formatTunableValue(v);
}

/** The robot library's reasons for a `final` field (Tunables.java), in words for a student; any other reason as sent. */
export function readOnlyWords(reason: string): string {
  const r = reason.trim();
  if (/^(static )?final: .*remove 'final' to tune it\.?$/.test(r)) return "This value is fixed in the code. Remove the word 'final' in your code to change it here.";
  return r;
}

/**
 * The read-only fields of a group: how many, their most common reason, and its short form (the words before the
 * first colon, such as "static final", when that part is short).  `words` is what the page shows for the reason.
 */
export function readOnlySummary(fields: readonly Pick<TunableField, 'readOnly' | 'readOnlyReason'>[]): { count: number; reason: string; short: string; words: string } {
  const counts = new Map<string, number>();
  let count = 0;
  for (const f of fields) {
    if (!f.readOnly) continue;
    count++;
    const r = typeof f.readOnlyReason === 'string' ? f.readOnlyReason.trim() : '';
    if (r) counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  let reason = '';
  let best = 0;
  for (const [r, n] of counts) if (n > best) [reason, best] = [r, n];
  const colon = reason.indexOf(':');
  const short = colon > 0 && colon <= 24 ? reason.slice(0, colon).trim() : '';
  return { count, reason, short, words: readOnlyWords(reason) };
}
