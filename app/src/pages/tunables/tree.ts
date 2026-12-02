// Group tree for the Tunables page: "RobotConstants.Shooter" nests under "RobotConstants".
import type { FieldDoc } from '@shared/ipc';
import type { TunableField, TunableGroup } from '@shared/protocol';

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

export interface FieldFilters {
  modified: boolean;
  saved: boolean;
  readOnly: boolean;
}

export function fieldMatches(f: TunableField, terms: string[], filters: FieldFilters, doc?: FieldDoc): boolean {
  if (filters.modified && !f.modified) return false;
  if (filters.saved && !f.saved) return false;
  if (filters.readOnly && !f.readOnly) return false;
  if (!terms.length) return true;
  const hay = `${f.id} ${f.type} ${doc?.doc ?? ''} ${doc?.marker ?? ''}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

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
