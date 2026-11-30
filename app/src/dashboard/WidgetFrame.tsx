// Widget chrome: title bar (drag handle in edit mode), settings gear, remove button, offline greying, error
// boundary, measured content size, and the per-widget environment (update period).  Also renders the built-in
// "list layout" container, which stacks child widgets at the container's width.
import { Component, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { WidgetInstance } from './types';
import { widgetDef } from './registry';
import { CELL, GAP, LIST_LAYOUT_TYPE, removeWidgets, setSelection, setWidgetConfig, toggleSelected, useLayout } from './layoutStore';
import { DEFAULT_UPDATE_PERIOD_MS, WidgetEnvContext, useRobotLive, type WidgetEnv } from './widgetEnv';
import { setDragPayload } from './dragState';

// ------------------------------------------------------------------------------------------------ error boundary

class WidgetErrorBoundary extends Component<{ children: ReactNode; resetKey: unknown }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey: unknown }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  componentDidCatch(error: Error) {
    console.warn('Widget crashed:', error);
  }
  render() {
    if (this.state.error)
      return (
        <div className="wf-error" role="alert">
          <strong>✕ This widget stopped working.</strong>
          <span className="truncate" title={this.state.error.message}>
            {this.state.error.message}
          </span>
          <button className="btn small" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      );
    return this.props.children;
  }
}

// ------------------------------------------------------------------------------------------------ size

function useElementSize<T extends HTMLElement>(): [React.RefObject<T>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const width = Math.round(el.clientWidth);
      const height = Math.round(el.clientHeight);
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

// ------------------------------------------------------------------------------------------------ frame

export interface WidgetFrameProps {
  tabId: string;
  inst: WidgetInstance;
  editing: boolean;
  selected: boolean;
  fresh: boolean;
  /** Drop feedback while a topic is dragged over this widget. */
  drop: 'accept' | 'reject' | null;
  /** Inside a list layout: id of the container. */
  parentId?: string;
  onSettings(inst: WidgetInstance): void;
  onContextMenu(e: React.MouseEvent, inst: WidgetInstance): void;
  /** For list layouts: drop feedback of its children. */
  childDrop?: Record<string, 'accept' | 'reject'>;
}

function WidgetFrameImpl({ tabId, inst, editing, selected, fresh, drop, parentId, onSettings, onContextMenu, childDrop }: WidgetFrameProps) {
  const live = useRobotLive();
  const def = inst.type === LIST_LAYOUT_TYPE ? undefined : widgetDef(inst.type);
  const [bodyRef, size] = useElementSize<HTMLDivElement>();
  const [removing, setRemoving] = useState(false);
  const isList = inst.type === LIST_LAYOUT_TYPE;

  const setConfig = useCallback((patch: Record<string, unknown>) => setWidgetConfig(tabId, inst.id, patch), [tabId, inst.id]);
  const period = inst.updatePeriodMs ?? DEFAULT_UPDATE_PERIOD_MS;
  const env = useMemo<WidgetEnv>(() => ({ id: inst.id, updatePeriodMs: period, editing, connected: live }), [inst.id, period, editing, live]);

  const remove = () => {
    setRemoving(true);
    window.setTimeout(() => removeWidgets(tabId, [inst.id]), 150);
  };

  const onTitleClick = (e: React.MouseEvent) => {
    if (!editing) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) toggleSelected(inst.id);
    else setSelection([inst.id]);
  };

  const Comp = def?.component;
  const title = inst.title || def?.name || inst.type;

  let body: ReactNode;
  if (isList) {
    body = <ListLayoutBody tabId={tabId} inst={inst} editing={editing} width={size.width} onSettings={onSettings} onContextMenu={onContextMenu} childDrop={childDrop} />;
  } else if (!def || !Comp) {
    body = (
      <div className="wf-unknown">
        <strong>Widget "{inst.type}" is not available</strong>
        <span>It may come with another part of Kinetic that is not installed yet. Its settings are kept.</span>
      </div>
    );
  } else if (size.width > 0 && size.height > 0) {
    body = (
      <WidgetErrorBoundary resetKey={inst.config}>
        <WidgetEnvContext.Provider value={env}>
          <Comp
            id={inst.id}
            config={inst.config}
            setConfig={setConfig}
            width={size.width}
            height={size.height}
            editing={editing}
            updatePeriodMs={period}
            connected={live}
          />
        </WidgetEnvContext.Provider>
      </WidgetErrorBoundary>
    );
  }

  const nested = !!parentId;
  return (
    <div
      className={[
        'wf',
        editing ? 'editing' : '',
        selected ? 'selected' : '',
        fresh ? 'pop-in' : '',
        removing ? 'removing' : '',
        live ? '' : 'offline',
        drop ? `drop-${drop}` : '',
        isList ? 'wf-list' : '',
        nested ? 'wf-nested' : '',
      ].join(' ')}
      data-widget-id={inst.id}
      data-container-id={isList ? inst.id : undefined}
      data-parent-id={parentId}
      style={nested ? { height: inst.h * CELL - GAP } : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e, inst);
      }}
      role="group"
      aria-label={`${title} widget`}
    >
      <div
        className={`wf-title ${editing && !nested ? 'wf-drag' : ''}`}
        onClick={onTitleClick}
        onDoubleClick={() => onSettings(inst)}
        draggable={editing && nested}
        onDragStart={
          editing && nested
            ? (e) => {
                setDragPayload({ kind: 'child', widgetId: inst.id, parentId: parentId! });
                e.dataTransfer.setData('text/plain', inst.title);
                e.dataTransfer.effectAllowed = 'move';
              }
            : undefined
        }
        onDragEnd={editing && nested ? () => setDragPayload(null) : undefined}
        title={editing ? (nested ? 'Drag out of the list to move this widget onto the grid' : 'Drag to move; Shift+click to select several') : title}
      >
        {editing && <span className="wf-grip" aria-hidden>⠿</span>}
        <span className="wf-name truncate">{title}</span>
        {!live && !isList && (
          <span className="wf-offline-tag" title="No robot data: not connected">
            offline
          </span>
        )}
        <span className="spacer" />
        <button
          className="wf-btn wf-nodrag"
          onClick={(e) => {
            e.stopPropagation();
            onSettings(inst);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          aria-label={`Settings for ${title}`}
          title="Widget settings"
        >
          ⚙
        </button>
        {editing && (
          <button
            className="wf-btn wf-nodrag danger"
            onClick={(e) => {
              e.stopPropagation();
              remove();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            aria-label={`Remove ${title}`}
            title="Remove widget (Delete)"
          >
            ×
          </button>
        )}
      </div>
      <div className={`wf-body ${isList ? 'wf-list-body' : ''}`} ref={bodyRef}>
        {body}
      </div>
    </div>
  );
}

export const WidgetFrame = memo(WidgetFrameImpl);

// ------------------------------------------------------------------------------------------------ list layout

function ListLayoutBody({
  tabId,
  inst,
  editing,
  onSettings,
  onContextMenu,
  childDrop,
}: {
  tabId: string;
  inst: WidgetInstance;
  editing: boolean;
  width: number;
  onSettings(inst: WidgetInstance): void;
  onContextMenu(e: React.MouseEvent, inst: WidgetInstance): void;
  childDrop?: Record<string, 'accept' | 'reject'>;
}) {
  const selection = useLayout((s) => s.selection);
  const fresh = useLayout((s) => s.fresh);
  const children = inst.children ?? [];
  if (!children.length)
    return (
      <div className="wf-list-empty">
        {editing ? 'Drop topics or widgets here to stack them.' : 'Empty list. Turn on Edit and drop topics or widgets here.'}
      </div>
    );
  return (
    <div className="wf-list-stack">
      {children.map((c) => (
        <WidgetFrame
          key={c.id}
          tabId={tabId}
          inst={c}
          editing={editing}
          selected={selection.includes(c.id)}
          fresh={fresh.includes(c.id)}
          drop={childDrop?.[c.id] ?? null}
          parentId={inst.id}
          onSettings={onSettings}
          onContextMenu={onContextMenu}
        />
      ))}
    </div>
  );
}

/** Keeps a stable callback identity for memoized frames. */
export function useStableCallback<T extends (...args: never[]) => unknown>(fn: T): T {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  return useCallback(((...args) => ref.current(...args)) as T, []);
}
