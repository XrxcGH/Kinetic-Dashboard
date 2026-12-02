// The dashboard's one side panel (right): two tabs, Topics (robot values to drag onto the grid) and Widgets (the
// gallery).  It can be hidden, and its left edge drags to resize it between SIDE_PANEL_MIN and SIDE_PANEL_MAX px
// (arrow keys work on the focused edge).  The page keeps the open state, the tab, and the width.
import { useRef, useState } from 'react';
import { SIDE_PANEL_DEFAULT, SIDE_PANEL_MAX, SIDE_PANEL_MIN } from './layoutStore';
import { TopicTree } from './TopicTree';
import { WidgetGallery } from './WidgetGallery';
import { DashIcon, type DashIconName } from './icons';

export type SidePanelTab = 'topics' | 'widgets';

const TABS: { id: SidePanelTab; label: string; icon: DashIconName; key: string }[] = [
  { id: 'topics', label: 'Topics', icon: 'topics', key: 'T' },
  { id: 'widgets', label: 'Widgets', icon: 'widgets', key: 'A' },
];

export function clampPanelWidth(w: number): number {
  return Math.round(Math.min(SIDE_PANEL_MAX, Math.max(SIDE_PANEL_MIN, Number.isFinite(w) ? w : SIDE_PANEL_DEFAULT)));
}

export interface SidePanelProps {
  tab: SidePanelTab;
  onTab(tab: SidePanelTab): void;
  width: number;
  onWidth(px: number): void;
  /** true while the panel plays its slide-out animation before it is removed. */
  closing: boolean;
  onClose(): void;
  /** Add a widget type at the first free spot (Widgets tab). */
  onAddWidget(type: string): void;
  /** Changes when the active tab's search box should take the focus. */
  focusKey: number;
}

export function SidePanel({ tab, onTab, width, onWidth, closing, onClose, onAddWidget, focusKey }: SidePanelProps) {
  const ref = useRef<HTMLElement>(null);
  const [resizing, setResizing] = useState(false);

  const onResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = ref.current;
    if (!el) return;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    // Screen px per layout px (the UI scale setting zooms the page).
    const k = el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1;
    const startX = e.clientX;
    const startW = width;
    setResizing(true);
    // While dragging only the panel's own width changes (once per frame); the page state, the saved width, and the
    // re-render of the page happen once, when the drag ends.
    let pending = startW;
    let raf = 0;
    const move = (ev: PointerEvent) => {
      pending = clampPanelWidth(startW + (startX - ev.clientX) / (k || 1));
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        el.style.width = `${pending}px`;
        handle.setAttribute('aria-valuenow', String(pending));
        handle.setAttribute('aria-valuetext', `${pending} px wide`);
      });
    };
    const up = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      el.style.width = `${pending}px`;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      onWidth(pending);
      setResizing(false);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    e.stopPropagation();
    const i = TABS.findIndex((t) => t.id === tab);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
    onTab(TABS[next].id);
    window.requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('.sd-tab[aria-selected="true"]')?.focus());
  };

  return (
    <aside
      ref={ref}
      className={`side-panel${closing ? ' closing' : ''}${resizing ? ' resizing' : ''}`}
      style={{ width }}
      aria-label="Topics and widgets"
    >
      <div
        className="sd-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the side panel"
        aria-valuemin={SIDE_PANEL_MIN}
        aria-valuemax={SIDE_PANEL_MAX}
        aria-valuenow={width}
        aria-valuetext={`${width} px wide`}
        tabIndex={0}
        title="Drag or use the arrow keys to resize the panel. Double-click resets the width."
        onPointerDown={onResizeDown}
        onDoubleClick={() => onWidth(SIDE_PANEL_DEFAULT)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopPropagation();
            onWidth(clampPanelWidth(width + (e.key === 'ArrowLeft' ? 16 : -16)));
          } else if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            onWidth(e.key === 'Home' ? SIDE_PANEL_MAX : SIDE_PANEL_MIN);
          }
        }}
      />
      <div className="sd-head">
        <div className="sd-tabs" role="tablist" aria-label="Side panel" onKeyDown={onTabKey}>
          {TABS.map((t) => (
            <button
              key={t.id}
              id={`sd-tab-${t.id}`}
              role="tab"
              aria-selected={tab === t.id}
              aria-controls="sd-panel"
              tabIndex={tab === t.id ? 0 : -1}
              className={`sd-tab${tab === t.id ? ' active' : ''}`}
              onClick={() => onTab(t.id)}
              title={`${t.label} (${t.key})`}
            >
              <DashIcon name={t.icon} />
              {t.label}
            </button>
          ))}
        </div>
        <button className="btn ghost icon small sd-close" onClick={onClose} aria-label="Hide the side panel" title="Hide the panel">
          <DashIcon name="close" size={14} />
        </button>
      </div>
      <div className="sd-body" key={tab} id="sd-panel" role="tabpanel" aria-labelledby={`sd-tab-${tab}`}>
        {tab === 'topics' ? <TopicTree focusKey={focusKey} /> : <WidgetGallery onAdd={onAddWidget} focusKey={focusKey} />}
      </div>
    </aside>
  );
}
