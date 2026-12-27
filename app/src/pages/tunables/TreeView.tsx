// The group tree on the left of the Tunables page.
import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { flattenTree, type TreeNode } from './tree';
import { IC, Icon, softBreaks } from '../../components/tunables/parts';

export function TreeView({
  tree,
  selection,
  onSelect,
  total,
  modified,
}: {
  tree: TreeNode[];
  selection: string | null;
  onSelect(key: string | null): void;
  total: number;
  modified: number;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const items = flattenTree(tree, collapsed);
  const setOpen = (key: string, open: boolean) =>
    setCollapsed((s) => {
      if (s.has(key) === !open) return s;
      const n = new Set(s);
      if (open) n.delete(key);
      else n.add(key);
      return n;
    });

  // Arrow keys: up / down move between rows, right expands, left collapses.
  const onKey = (e: ReactKeyboardEvent<HTMLButtonElement>, node: TreeNode | null) => {
    const rows = Array.from(e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('.tn-tree-item') ?? []);
    const i = rows.indexOf(e.currentTarget);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      rows[e.key === 'Home' ? 0 : rows.length - 1]?.focus();
    } else if (node?.children.length && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      setOpen(node.key, e.key === 'ArrowRight');
    }
  };

  return (
    <nav className="tn-tree panel" aria-label="Tunable groups">
      <div className="tn-tree-title label">Groups</div>
      <button className={`tn-tree-item root ${selection == null ? 'active' : ''}`} aria-current={selection == null ? 'true' : undefined} onClick={() => onSelect(null)} onKeyDown={(e) => onKey(e, null)}>
        <span className="tn-tree-lead" aria-hidden="true">
          <Icon d={IC.layers} size={14} />
        </span>
        <span className="tn-tree-label">All groups</span>
        {modified > 0 && (
          <span className="tn-tree-mod" title={`${modified} modified`}>
            <Icon d={IC.pencil} size={11} />
            {modified}
            <span className="sr-only"> modified</span>
          </span>
        )}
        <span className="tn-tree-count">{total}</span>
      </button>
      {items.map((n) => {
        const open = !collapsed.has(n.key);
        return (
          <button
            key={n.key}
            className={`tn-tree-item ${selection === n.key ? 'active' : ''}`}
            style={{ paddingLeft: 8 + n.depth * 16 }}
            aria-current={selection === n.key ? 'true' : undefined}
            aria-expanded={n.children.length ? open : undefined}
            onClick={() => onSelect(n.key)}
            onKeyDown={(e) => onKey(e, n)}
            title={n.key}
          >
            {n.children.length ? (
              <span
                className={`tn-caret tn-tree-lead ${open ? 'open' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(n.key, !open);
                }}
                title={open ? 'Collapse' : 'Expand'}
                aria-hidden="true"
              >
                <Icon d={IC.chevron} size={13} />
              </span>
            ) : (
              <span className="tn-tree-lead tn-tree-leaf" aria-hidden="true" />
            )}
            <span className="tn-tree-label">{softBreaks(n.label)}</span>
            {n.modified > 0 && (
              <span className="tn-tree-mod" title={`${n.modified} modified`}>
                <Icon d={IC.pencil} size={11} />
                {n.modified}
                <span className="sr-only"> modified</span>
              </span>
            )}
            <span className="tn-tree-count">{n.total}</span>
          </button>
        );
      })}
    </nav>
  );
}
