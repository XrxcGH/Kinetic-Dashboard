// Widgets tab of the side panel: every widget as a small card (icon, name, its full description, default size).
// Drag a card onto the grid to place it (the grid shows a green or red outline at the widget's size), or click it /
// press Enter to add it at the first free spot.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WidgetCategory } from './types';
import { allWidgets } from './registry';
import { LIST_LAYOUT_TYPE, useGridSize } from './layoutStore';
import { listLayoutSize, sizeOf } from './widgetFactory';
import { WIDGET_MIME, setDragPayload } from './dragState';
import { DashIcon } from './icons';

type GalleryCategory = WidgetCategory | 'Layout';

const CATEGORY_ORDER: GalleryCategory[] = ['Values', 'Graphs', 'Inputs', 'Robot', 'Field & Vision', 'Tuning', 'Testing', 'Layout'];

/** Shown when a widget definition has no icon of its own. */
const CATEGORY_ICON: Record<GalleryCategory, string> = {
  Values: '🔢',
  Graphs: '📈',
  Inputs: '🎚️',
  Robot: '🤖',
  'Field & Vision': '🎯',
  Tuning: '🔧',
  Testing: '🧪',
  // Not used by any widget (the List layout entry shows it, so it must be unique).
  Layout: '🧱',
};

/** Extra words the search matches for a widget type (what people look for that its name does not say). */
const SEARCH_WORDS: Record<string, string> = {
  field: 'route planned route auto autonomous plan pose odometry apriltag tags map',
};

interface Entry {
  type: string;
  name: string;
  description: string;
  category: GalleryCategory;
  icon: string;
  w: number;
  h: number;
}

/** The gallery entries; sizes are in cells of the current grid (what a click or a drop actually adds). */
function buildEntries(): Entry[] {
  const out: Entry[] = allWidgets.map((d) => ({
    type: d.type,
    name: d.name,
    description: d.description,
    category: d.category,
    icon: d.icon || CATEGORY_ICON[d.category] || '▦',
    ...sizeOf(d),
  }));
  out.push({
    type: LIST_LAYOUT_TYPE,
    name: 'List layout',
    description: 'A card that stacks several widgets. Drop widgets or topics onto it.',
    category: 'Layout',
    icon: CATEGORY_ICON.Layout,
    ...listLayoutSize(),
  });
  return out;
}

export interface WidgetGalleryProps {
  /** Add the widget at the first free spot of the current tab. */
  onAdd(type: string): void;
  /** Changes when the panel wants the search box focused (the A shortcut, the Add widget button). */
  focusKey?: number;
}

let handledFocusKey = 0;

export function WidgetGallery({ onAdd, focusKey = 0 }: WidgetGalleryProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GalleryCategory | 'All'>('All');
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cell = useGridSize();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entries = useMemo(buildEntries, [cell]);
  // Roving focus: only one card is in the Tab order (the last one focused, else the first); arrows move between them.
  const [focusedType, setFocusedType] = useState<string | null>(null);

  useEffect(() => {
    // Each request is honored once, also when it arrives together with the panel opening.
    if (focusKey > handledFocusKey) {
      handledFocusKey = focusKey;
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  }, [focusKey]);

  const categories = useMemo(() => {
    const present = new Set(entries.map((e) => e.category));
    const ordered = CATEGORY_ORDER.filter((c) => present.has(c));
    for (const c of present) if (!ordered.includes(c)) ordered.push(c);
    return ordered;
  }, [entries]);

  const q = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const match = (e: Entry) => (category === 'All' || q ? true : e.category === category) && (!q || `${e.name} ${e.description} ${e.category} ${e.type} ${SEARCH_WORDS[e.type] ?? ''}`.toLowerCase().includes(q));
    return categories
      .map((c) => ({ category: c, items: entries.filter((e) => e.category === c && match(e)).sort((a, b) => a.name.localeCompare(b.name)) }))
      .filter((g) => g.items.length);
  }, [entries, categories, category, q]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const tabStop = focusedType && groups.some((g) => g.items.some((e) => e.type === focusedType)) ? focusedType : groups[0]?.items[0]?.type;

  const moveFocus = (from: HTMLElement, dir: number | 'first' | 'last') => {
    const cards = Array.from(listRef.current?.querySelectorAll<HTMLElement>('.wg-card') ?? []);
    const i = cards.indexOf(from);
    const next = dir === 'first' ? cards[0] : dir === 'last' ? cards[cards.length - 1] : cards[i + dir];
    if (next) next.focus();
    else if (typeof dir === 'number' && dir < 0) searchRef.current?.focus();
  };

  return (
    <div className="wg">
      <div className="sd-search">
        <DashIcon name="search" className="sd-search-icon" />
        <input
          ref={searchRef}
          className="input sd-search-input"
          placeholder="Search widgets"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search widgets"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              listRef.current?.querySelector<HTMLElement>('.wg-card')?.focus();
            } else if (e.key === 'Enter') {
              // Enter in the search box adds the first match.
              const first = groups[0]?.items[0];
              if (first) onAdd(first.type);
            } else if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
            }
          }}
        />
        {query && (
          <button className="sd-search-clear" onClick={() => setQuery('')} aria-label="Clear the search" title="Clear the search">
            <DashIcon name="close" size={12} />
          </button>
        )}
      </div>
      <div className="wg-cats" role="group" aria-label="Widget categories">
        {(['All', ...categories] as (GalleryCategory | 'All')[]).map((c) => (
          <button
            key={c}
            className={`wg-cat${category === c && !q ? ' active' : ''}`}
            aria-pressed={category === c && !q}
            onClick={() => {
              setCategory(c);
              setQuery('');
            }}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="sd-hint hint">Drag a card onto the grid, or click it to add it at the first free spot. The arrow keys move between cards.</div>
      <div className="wg-list" ref={listRef}>
        {!total && (
          <div className="sd-empty">
            <div className="sd-empty-icon" aria-hidden>
              <DashIcon name="search" size={22} />
            </div>
            <div className="sd-empty-title">No widget matches</div>
            <div className="sd-empty-hint">Try another word, such as "graph", "button", or "camera".</div>
            <button className="btn small" onClick={() => setQuery('')}>
              Clear the search
            </button>
          </div>
        )}
        {groups.map((g) => (
          <section key={g.category} className="wg-group" aria-label={g.category}>
            <h3 className="wg-group-title">
              {g.category}
              <span className="wg-group-count">{g.items.length}</span>
            </h3>
            {g.items.map((e) => (
              <div
                key={e.type}
                className="wg-card"
                role="button"
                tabIndex={e.type === tabStop ? 0 : -1}
                onFocus={() => setFocusedType(e.type)}
                draggable
                aria-label={`${e.name}. ${e.description} Default size ${e.w} by ${e.h} cells. Press Enter to add it.`}
                title={`${e.name}\n${e.description}\nDrag onto the grid, or click to add.`}
                onClick={() => onAdd(e.type)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    onAdd(e.type);
                  } else if (ev.key === 'ArrowDown') {
                    ev.preventDefault();
                    moveFocus(ev.currentTarget, 1);
                  } else if (ev.key === 'ArrowUp') {
                    ev.preventDefault();
                    moveFocus(ev.currentTarget, -1);
                  } else if (ev.key === 'Home' || ev.key === 'End') {
                    ev.preventDefault();
                    moveFocus(ev.currentTarget, ev.key === 'Home' ? 'first' : 'last');
                  }
                }}
                onDragStart={(ev) => {
                  setDragPayload({ kind: 'widget', type: e.type });
                  ev.dataTransfer.setData(WIDGET_MIME, e.type);
                  ev.dataTransfer.setData('text/plain', e.name);
                  ev.dataTransfer.effectAllowed = 'copy';
                }}
                onDragEnd={() => setDragPayload(null)}
              >
                <span className="wg-icon" aria-hidden>
                  {e.icon}
                </span>
                <span className="wg-text">
                  <span className="wg-name">{e.name}</span>
                  <span className="wg-desc">{e.description}</span>
                </span>
                <span className="wg-size" aria-hidden title="Default size in cells">
                  {e.w}×{e.h}
                </span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
