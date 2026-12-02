// Command tree helpers shared by the timeline (math/timeline.ts), the edit operations (pathEdit.ts), the command panel
// (panels/logic.ts, panels/CommandTree.tsx), and the store.  A node is addressed by its index path from the root.
// Pure (no React, no DOM): test-importable.
import type { KAuto, KCommandNode } from '@shared/protocol';

/** A node's index path from the root: [] = the root, [2, 0] = the first child of the root's third child. */
export type NodePath = number[];
export type GroupNode = Extract<KCommandNode, { children: KCommandNode[] }>;

export const isGroupNode = (n: KCommandNode | null | undefined): n is GroupNode =>
  !!n && (n.type === 'sequential' || n.type === 'parallel' || n.type === 'race' || n.type === 'deadline');

/** The node at an index path, or null. */
export function nodeAtPath(root: KCommandNode, path: NodePath): KCommandNode | null {
  let n: KCommandNode = root;
  for (const i of path) {
    if (!isGroupNode(n) || !n.children[i]) return null;
    n = n.children[i];
  }
  return n;
}

/** Depth-first visit of every node with its index path (the root first). */
export function walkCommands(root: KCommandNode, visit: (node: KCommandNode, path: NodePath, parent: KCommandNode | null) => void): void {
  const rec = (n: KCommandNode, p: NodePath, parent: KCommandNode | null) => {
    visit(n, p, parent);
    if (isGroupNode(n)) n.children.forEach((c, i) => rec(c, [...p, i], n));
  };
  rec(root, [], null);
}

/** Path names in time order (DFS order of path nodes). */
export function pathNamesOf(auto: KAuto): string[] {
  const out: string[] = [];
  walkCommands(auto.command, (n) => {
    if (n.type === 'path') out.push(n.path);
  });
  return out;
}

/** Replaces every { type: 'path', path: from } with `to` in a command tree (same object when nothing changed). */
export function renamePathRefs(root: KCommandNode, from: string, to: string): KCommandNode {
  if (root.type === 'path') return root.path === from ? { type: 'path', path: to } : root;
  if (!isGroupNode(root)) return root;
  let changed = false;
  const children = root.children.map((c) => {
    const n = renamePathRefs(c, from, to);
    if (n !== c) changed = true;
    return n;
  });
  return changed ? { type: root.type, children } : root;
}

/**
 * Where a move of the node at `from` to (toParent, toIndex) lands, with toParent/toIndex referring to the tree BEFORE
 * the removal: the moved node, its new parent path, and its index there (both AFTER the removal).  null when the move
 * is refused: moving the root, moving a node into itself or its own subtree, a missing node, a target that is not a
 * group, and moves that land in the same place.
 */
export function resolveMove(root: KCommandNode, from: NodePath, toParent: NodePath, toIndex: number): { node: KCommandNode; parent: NodePath; index: number } | null {
  if (!from.length) return null;
  if (toParent.length >= from.length && from.every((v, i) => toParent[i] === v)) return null;
  const node = nodeAtPath(root, from);
  const target = nodeAtPath(root, toParent);
  if (!node || !isGroupNode(target)) return null;
  const d = from.length - 1;
  const fi = from[d];
  const sameParent = toParent.length === d && toParent.every((v, i) => from[i] === v);
  let index = Math.max(0, Math.min(toIndex, target.children.length));
  if (sameParent) {
    if (index === fi || index === fi + 1) return null;
    if (index > fi) index -= 1;
  }
  const parent = toParent.slice();
  if (parent.length > d && from.slice(0, d).every((v, i) => parent[i] === v) && parent[d] > fi) parent[d] -= 1;
  return { node, parent, index };
}
