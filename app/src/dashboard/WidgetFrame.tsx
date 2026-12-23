// Widget card: the purple title bar (drag handle, centered title, actions that appear on hover), the padded body,
// offline state, error boundary, measured content size, and the per-widget environment (update period).  Also renders
// the built-in "list layout" container, which stacks child widgets at the container's width.
//
// Size contract: the `width` / `height` props a widget receives are its content box INSIDE the body padding
// (definition.bodyPadding, 12 px by default, 0 for edge-to-edge widgets such as the camera).
import { Component, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { WidgetInstance } from './types';
import { widgetDef } from './registry';
import {
  GAP,
  LIST_LAYOUT_TYPE,
  minCellsOf,
  nudgeWidget,
  removeWidgetsAnimated,
  setSelection,
  setWidgetConfig,
  toggleSelected,
  undo,
  updateWidget,
  useGridSize,
  useLayout,
  type NudgeRefusal,
} from './layoutStore';
import { WidgetEnvContext, useDefaultUpdatePeriod, useRobotLive, type WidgetEnv } from './widgetEnv';
import { setDragPayload } from './dragState';
import { CARD_KEYS_HINT_ID, announceGrid } from '../lib/a11y';
import { DashIcon, type DashIconName } from './icons';
import { useStableCallback } from '../lib/hooks';
import { WidgetState } from '../widgets/basic/common';
import { contact, useRobot } from '../robot/store';
import { useNotResponding } from '../robot/reach';
import { effectiveConfig, readRoles, settleRoles, type EffectiveConfig, type Resolution, type RoleKey } from './roleBind';
import { SlotState } from './SlotState';
import { pointCardAt } from './topicAlias';
import { cardOldSince, colorIsData } from './staleCard';
import { widgetTopics } from './widgetFactory';
import { notify } from '../components/toast';
import { Age } from '../components/Age';

/** What a keyboard move or resize that did not happen is announced as. */
const REFUSAL_TEXT: Record<NudgeRefusal, string> = {
  occupied: 'Cannot move there: another widget is in the way.',
  edge: 'Cannot move past the edge of the grid.',
  min: 'This widget is already its smallest size.',
  max: 'This widget is already its largest size.',
};

/** Drop feedback for one child of a list layout: the ring state and the words that go with it. */
export interface ChildDrop {
  id: string;
  state: 'accept' | 'reject';
  label: string;
}

/** Body padding (px) of widgets whose definition does not set bodyPadding. */
export const DEFAULT_BODY_PADDING = 12;

/** Where a widget menu opens (a mouse event fits, and so does a point computed for the keyboard). */
export interface MenuAnchor {
  clientX: number;
  clientY: number;
}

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
          <WidgetState
            kind="error"
            title="This widget stopped working"
            hint={this.state.error.message || 'An unexpected error.'}
            action={{ label: 'Try again', icon: 'refresh', onClick: () => this.setState({ error: null }) }}
          />
        </div>
      );
    return this.props.children;
  }
}

// ------------------------------------------------------------------------------------------------ size

/**
 * The element's content box (clientWidth / clientHeight, rounded), kept current with a ResizeObserver.  Not the same
 * measurement as lib/canvas useElementSize (getBoundingClientRect), so the two stay separate.
 */
function useContentBoxSize<T extends HTMLElement>(): [React.RefObject<T>, { width: number; height: number }] {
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

/**
 * true while a card that scrolls as a whole (a .sp-bleed root, components/panelKit.css) has more below its bottom edge.
 * Watched with observers and the scroll event, so a card that fits costs nothing after it mounts.
 */
function useMoreBelow(content: React.RefObject<HTMLElement>, on: boolean): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const host = content.current;
    if (!host || !on) {
      setMore(false);
      return;
    }
    let box: HTMLElement | null = null;
    const check = () => setMore(!!box && box.scrollHeight - box.clientHeight - box.scrollTop > MORE_BELOW_PX);
    const ro = new ResizeObserver(check);
    // The widget mounts after its first measurement, and may swap its root (an empty state for the values).
    const attach = () => {
      const next = host.querySelector<HTMLElement>(':scope > .sp-bleed, :scope > * > .sp-bleed');
      if (next !== box) box?.removeEventListener('scroll', check);
      box = next;
      ro.disconnect();
      if (box) {
        box.addEventListener('scroll', check, { passive: true });
        ro.observe(box);
        for (const c of box.children) ro.observe(c);
      }
      check();
    };
    const mo = new MutationObserver(attach);
    mo.observe(host, { childList: true });
    attach();
    return () => {
      mo.disconnect();
      ro.disconnect();
      box?.removeEventListener('scroll', check);
    };
  }, [content, on]);
  return more;
}

/** Less than this below the edge is padding, not content. */
const MORE_BELOW_PX = 6;

// ------------------------------------------------------------------------------------------------ old values

/** An empty or waiting state is the card's message when it takes at least this share of the card, or is its only text. */
const STATE_SHARE = 0.4;

/** true while the card shows its empty or waiting state (WidgetState) instead of values.  Watched only while `on`. */
function useShowsState(content: React.RefObject<HTMLElement>, on: boolean): boolean {
  const [shows, setShows] = useState(false);
  useLayoutEffect(() => {
    const host = content.current;
    if (!host || !on) {
      setShows(false);
      return;
    }
    const check = () => {
      const area = host.offsetWidth * host.offsetHeight;
      const text = host.textContent?.trim();
      setShows(
        Array.from(host.querySelectorAll<HTMLElement>('.ws')).some((s) => s.offsetWidth * s.offsetHeight >= area * STATE_SHARE || s.textContent?.trim() === text),
      );
    };
    const mo = new MutationObserver(check);
    mo.observe(host, { childList: true, subtree: true });
    check();
    return () => mo.disconnect();
  }, [content, on]);
  return shows;
}

/**
 * When the card's value was last live (performance.now() ms), or null while it is live or has none (staleCard.ts).
 * The subscription gives the same number until the card turns old or live again, so nothing renders each second.
 */
function useOldSince(inst: WidgetInstance, config: Record<string, unknown> | undefined, on: boolean): number | null {
  const topics = useMemo(() => widgetTopics({ ...inst, config: config ?? {} }).filter(Boolean), [inst.type, config]); // keyed on what names them
  return useRobot((s) => (on && s.source === 'live' ? cardOldSince(inst.type, topics, s.values, contact) : null));
}

// ------------------------------------------------------------------------------------------------ role binds

const NO_TOPICS: Record<string, never> = {};

/**
 * The config a card renders with (DEFAULT-TABS-SPEC §2.2): its empty role-bound keys filled from the robot's topics
 * (effectiveConfig in roleBind.ts), memoized on the store's topics (and tunables, only when a bind reads them) and the
 * saved config.  null for a card without binds, which costs one Array.isArray check and no store subscription.
 */
function useRoleBind(config: Record<string, unknown> | undefined): EffectiveConfig | null {
  const roles = config?.roles;
  const bound = Array.isArray(roles) && roles.length > 0;
  const needsTunables = bound && (roles as unknown[]).some((b) => !!b && typeof b === 'object' && (b as { from?: unknown }).from === 'tunable');
  const topics = useRobot((s) => (bound ? s.topics : NO_TOPICS));
  const tunables = useRobot((s) => (needsTunables ? s.tunableById : undefined));
  return useMemo(() => (bound && config ? effectiveConfig(config, { topics, tunables }) : null), [bound, config, topics, tunables]);
}

/**
 * A widget's own config edit (setConfig) on a role-bound card: the widget sees the resolved config, so a patch that
 * hands back a found topic unchanged (a whole series list with one color changed) would bake that name into the
 * layout.  Such values go back to empty (settleRoles), so the key stays automatic; a real change keeps its value
 * (and the store then drops that key's bind).
 */
function settlePatch(saved: Record<string, unknown>, patch: Record<string, unknown>, resolved: ReadonlyMap<RoleKey, Resolution | null>): Record<string, unknown> {
  const merged = { ...saved, ...patch };
  const settled = settleRoles(merged, resolved);
  if (settled === merged) return patch;
  const out: Record<string, unknown> = { ...patch };
  for (const k of new Set([...Object.keys(merged), ...Object.keys(settled)])) if (settled[k] !== merged[k]) out[k] = settled[k];
  return out;
}

/** The automatic topics found by a guess (a name pattern or the robot's main pose), for the title-bar icon. */
function guessedTopics(eff: EffectiveConfig | null): string[] {
  if (!eff) return [];
  const out: string[] = [];
  for (const r of eff.resolved.values()) {
    if (!r || (r.via !== 'match' && r.via !== 'pose')) continue;
    const name = typeof r.value === 'string' ? r.value : r.value.kind === 'topic' ? r.value.name : r.value.id;
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ frame

interface TitleButtonProps {
  className: string;
  icon: DashIconName;
  label: string;
  title: string;
  /** Opens a menu (aria-haspopup). */
  menu?: boolean;
  onClick(e: React.MouseEvent<HTMLButtonElement>): void;
}

/** A title-bar button: its click and mouse-down stop at the button, so they never select or drag the card. */
function TitleButton({ className, icon, label, title, menu, onClick }: TitleButtonProps) {
  return (
    <button
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      aria-label={label}
      aria-haspopup={menu ? 'menu' : undefined}
      title={title}
    >
      <DashIcon name={icon} size={15} />
    </button>
  );
}

export interface WidgetFrameProps {
  tabId: string;
  inst: WidgetInstance;
  /** true while the layout is unlocked: the card can be moved, resized, selected, and removed. */
  editing: boolean;
  selected: boolean;
  fresh: boolean;
  /** The card is fading out before it leaves the layout. */
  removing?: boolean;
  /** Drop feedback while a topic or widget is dragged over this card. */
  drop: 'accept' | 'reject' | null;
  /** What the drop would do (shown on the card so the feedback is not color alone). */
  dropLabel?: string;
  /** Inside a list layout: id of the container. */
  parentId?: string;
  onSettings(inst: WidgetInstance): void;
  onContextMenu(at: MenuAnchor, inst: WidgetInstance): void;
  /** For list layouts: drop feedback of the child the pointer is over. */
  childDrop?: ChildDrop;
}

function WidgetFrameImpl({
  tabId,
  inst,
  editing,
  selected,
  fresh,
  removing,
  drop,
  dropLabel,
  parentId,
  onSettings,
  onContextMenu,
  childDrop,
}: WidgetFrameProps) {
  const live = useRobotLive();
  const cell = useGridSize();
  const defaultPeriod = useDefaultUpdatePeriod();
  const isList = inst.type === LIST_LAYOUT_TYPE;
  const def = isList ? undefined : widgetDef(inst.type);
  const nested = !!parentId;
  const [contentRef, size] = useContentBoxSize<HTMLDivElement>();
  const moreBelow = useMoreBelow(contentRef, !isList);
  const [renaming, setRenaming] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const blockedTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (blockedTimer.current != null) clearTimeout(blockedTimer.current);
    },
    [],
  );

  /** A refused keyboard move: a red ring for a moment (not an animation, so it also shows with reduced motion). */
  const showBlocked = () => {
    const el = rootRef.current;
    if (!el) return;
    el.classList.add('nudge-blocked');
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
    if (blockedTimer.current != null) clearTimeout(blockedTimer.current);
    blockedTimer.current = window.setTimeout(() => {
      blockedTimer.current = null;
      rootRef.current?.classList.remove('nudge-blocked');
    }, 600);
  };

  const eff = useRoleBind(inst.config);
  const effRef = useRef(eff);
  effRef.current = eff;
  const savedRef = useRef(inst.config);
  savedRef.current = inst.config;
  const setConfig = useCallback(
    (patch: Record<string, unknown>) => {
      const e = effRef.current;
      setWidgetConfig(tabId, inst.id, e && e.resolved.size ? settlePatch(savedRef.current ?? {}, patch, e.resolved) : patch);
    },
    [tabId, inst.id],
  );
  const shownConfig = eff ? eff.config : inst.config;
  // The first required bind that found nothing: the card shows the slot's empty state for it instead of the widget.
  const missingBind = eff?.state === 'unresolved' ? readRoles(inst.config).find((b) => !b.optional && eff.resolved.get(b.key) === null) : undefined;
  const guessed = guessedTopics(eff);
  const oldSince = useOldSince(inst, shownConfig, !isList && !!def && !missingBind);
  const silent = useNotResponding();
  const showsState = useShowsState(contentRef, oldSince != null);
  const stale = oldSince != null && !showsState;
  const slot = typeof inst.config?.slot === 'string' ? inst.config.slot : undefined;
  // "Open the settings" for the widget itself (WidgetState's "Choose topic"): a stable callback that always opens the
  // current instance, so a config change does not re-render every widget through a new env.
  const openSettings = useStableCallback(() => onSettings(inst));
  const period = inst.updatePeriodMs ?? defaultPeriod;
  // "Use Drive/HeadingDeg" on a card whose topic the robot does not send: one undoable change, only while unlocked.
  const replaceTopic = useStableCallback((from: string, to: string) => {
    const topic = useRobot.getState().topics[to];
    if (!topic) return;
    const next = pointCardAt({ title: inst.title, config: inst.config ?? {} }, from, topic, def?.defaultConfig(topic) ?? {});
    if (!next) return;
    updateWidget(tabId, inst.id, next);
    notify(`${inst.title || def?.name || 'The card'} now shows ${to}.`, 'ok', { action: { label: 'Undo', onClick: () => undo() } });
  });
  const env = useMemo<WidgetEnv>(
    () => ({ id: inst.id, updatePeriodMs: period, editing, connected: live, openSettings, title: inst.title, ...(editing ? { replaceTopic } : {}) }),
    [inst.id, period, editing, live, openSettings, inst.title, replaceTopic],
  );

  const Comp = def?.component;
  const title = inst.title || def?.name || (isList ? 'List' : inst.type);
  const pad = isList ? 0 : Math.max(0, def?.bodyPadding ?? DEFAULT_BODY_PADDING);

  const remove = () => removeWidgetsAnimated(tabId, [inst.id]);

  const onTitleClick = (e: React.MouseEvent) => {
    if (!editing || renaming) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) toggleSelected(inst.id);
    else setSelection([inst.id]);
  };

  const commitRename = (value: string) => {
    const v = value.trim();
    if (v && v !== inst.title) updateWidget(tabId, inst.id, { title: v });
    setRenaming(false);
  };

  // Keyboard on the focused card (not on anything inside it): the same actions the mouse has.  Moving and resizing
  // need the card to be selected first (Space), so a stray arrow key after a click never rearranges the layout;
  // Delete removes the selection (handled by the page).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    let handled = true;
    const arrow: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (e.key === 'Enter') onSettings(inst);
    else if (e.key === 'F2') setRenaming(true);
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      const r = e.currentTarget.getBoundingClientRect();
      onContextMenu({ clientX: r.left + 24, clientY: r.top + 40 }, inst);
    } else if (!editing) handled = false;
    else if (e.key === ' ') {
      announceGrid(
        selected
          ? `${title} deselected.`
          : nested
            ? `${title} selected.`
            : `${title} selected. Use the arrow keys to move it and Shift with the arrow keys to resize it.`,
      );
      toggleSelected(inst.id);
    } else if (arrow[e.key] && !nested && selected) {
      const [dx, dy] = arrow[e.key];
      const min = minCellsOf(inst.type);
      const r = e.shiftKey ? nudgeWidget(tabId, inst.id, { dw: dx, dh: dy }, min) : nudgeWidget(tabId, inst.id, { dx, dy }, min);
      if (r.ok) announceGrid(e.shiftKey ? `${r.rect.w} by ${r.rect.h} cells.` : `Moved to column ${r.rect.x + 1}, row ${r.rect.y + 1}.`);
      else {
        // The words say why; the ring (and a short shake when motion is allowed) shows it.
        announceGrid(
          e.shiftKey && r.reason === 'edge'
            ? 'Cannot resize past the edge of the grid.'
            : e.shiftKey && r.reason === 'occupied'
              ? 'Cannot resize: another widget is in the way.'
              : REFUSAL_TEXT[r.reason],
        );
        showBlocked();
      }
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  let body: ReactNode;
  if (isList) {
    body = <ListLayoutBody tabId={tabId} inst={inst} editing={editing} onSettings={onSettings} onContextMenu={onContextMenu} childDrop={childDrop} />;
  } else if (!def || !Comp) {
    body = (
      <WidgetState
        kind="missing"
        icon="help"
        title={`The "${inst.type}" widget is not available`}
        hint="It belongs to a part of Kinetic that is not installed here. Its settings are kept."
        action={null}
      />
    );
  } else if (missingBind) {
    body = (
      <WidgetEnvContext.Provider value={env}>
        <SlotState bind={missingBind.bind} slot={slot} />
      </WidgetEnvContext.Provider>
    );
  } else if (size.width > 0 && size.height > 0) {
    body = (
      <WidgetErrorBoundary resetKey={inst.config}>
        <WidgetEnvContext.Provider value={env}>
          <Comp
            id={inst.id}
            config={shownConfig}
            setConfig={setConfig}
            width={size.width}
            height={size.height}
            editing={editing}
            updatePeriodMs={period}
            connected={live}
            openSettings={openSettings}
          />
        </WidgetEnvContext.Provider>
      </WidgetErrorBoundary>
    );
  }

  const canDrag = editing && !nested && !renaming;
  const canDragOut = editing && nested && !renaming;
  const titleHint = !editing
    ? title
    : nested
      ? `${title}\nDrag out of the list to put this widget on the grid. Double-click to rename.`
      : `${title}\nDrag to move. Shift+click selects several. Double-click to rename.\nKeyboard: Space selects, then the arrow keys move it and Shift+arrow resizes it.`;
  // The start of the title bar: a list's pill, then (unlocked only: locking hides it with the buttons) the "Found
  // automatically" marker.  The end gets a hidden copy (`mirror`), so the title stays centered on the card.
  const found = editing && guessed.length > 0 ? `Found automatically: ${guessed.join(', ')}. Choose another in settings.` : '';
  const titleStart = (mirror: boolean) => (
    <>
      {isList && (
        <span className="wf-pill wf-pill-quiet" title={mirror ? undefined : 'List layout: a card that stacks widgets'}>
          <DashIcon name="stack" size={12} />
          <span className="wf-pill-text">{inst.children?.length ?? 0}</span>
        </span>
      )}
      {found && (
        <span className="wf-found" role={mirror ? undefined : 'img'} aria-label={mirror ? undefined : found} title={mirror ? undefined : found}>
          <DashIcon name="search" size={14} />
        </span>
      )}
    </>
  );

  return (
    <div
      ref={rootRef}
      className={[
        'wf',
        editing ? 'editing' : 'locked',
        selected ? 'selected' : '',
        fresh ? 'wf-new' : '',
        removing ? 'removing' : '',
        live ? '' : 'offline',
        stale ? (colorIsData(inst.type) ? 'stale stale-color' : 'stale') : '',
        drop ? `drop-${drop}` : '',
        isList ? 'wf-list' : '',
        nested ? 'wf-nested' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-widget-id={inst.id}
      data-container-id={isList ? inst.id : undefined}
      data-parent-id={parentId}
      style={nested ? { height: inst.h * cell - GAP } : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e, inst);
      }}
      onKeyDown={onKeyDown}
      onAnimationEnd={(e) => {
        if (e.animationName === 'kf-shake') e.currentTarget.classList.remove('shake');
      }}
      tabIndex={0}
      role="group"
      aria-label={`${title} widget${selected ? ', selected' : ''}${stale ? ', not live, last value from the robot' : live || isList ? '' : ', offline, no robot data'}`}
      aria-describedby={editing && !nested ? CARD_KEYS_HINT_ID : undefined}
    >
      <div
        className={`wf-title${canDrag ? ' wf-drag' : ''}${canDragOut ? ' wf-dragout' : ''}${renaming ? ' wf-renaming' : ''}`}
        onClick={onTitleClick}
        draggable={canDragOut}
        onDragStart={
          canDragOut
            ? (e) => {
                setDragPayload({ kind: 'child', widgetId: inst.id, parentId: parentId! });
                e.dataTransfer.setData('text/plain', inst.title);
                e.dataTransfer.effectAllowed = 'move';
              }
            : undefined
        }
        onDragEnd={canDragOut ? () => setDragPayload(null) : undefined}
      >
        <span className="wf-title-side wf-title-start">
          {/* No per-card "Offline" tag: the connection bar and the status bar already say it, and the widget's own
              empty state reads "Waiting for the robot".  A card that still shows a value says how old it is (.wf-age). */}
          {titleStart(false)}
        </span>
        {renaming ? (
          <input
            className="wf-rename wf-nodrag"
            defaultValue={inst.title || title}
            autoFocus
            aria-label="Widget title"
            onFocus={(e) => e.target.select()}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commitRename((e.target as HTMLInputElement).value);
              else if (e.key === 'Escape') setRenaming(false);
            }}
            onBlur={(e) => commitRename(e.target.value)}
          />
        ) : (
          // A title longer than its card wraps to a second line inside the title bar (same bar height on every card);
          // only a title longer than two lines ends in an ellipsis.  The full title is always in the tooltip (titleHint
          // starts with it) and in the card's aria-label.
          <span
            className="wf-name"
            title={titleHint}
            data-audit-allow-truncate
            onDoubleClick={(e) => {
              e.stopPropagation();
              setRenaming(true);
            }}
          >
            {title}
          </span>
        )}
        {(isList || found) && (
          <span className="wf-title-side wf-title-mirror" aria-hidden>
            {titleStart(true)}
          </span>
        )}
        {stale && (
          <span
            className="wf-age"
            title={silent ? 'Not live: the robot is not responding' : live ? 'Connected again, but the robot has not sent this value yet' : 'Not live: the last value before the connection was lost'}
          >
            <DashIcon name="clock" size={11} />
            <span className="wf-age-words">Last value, </span>
            <span className="wf-age-time">
              <Age since={oldSince} /> ago
            </span>
          </span>
        )}
        {/* Over the title's end, shown on hover or focus while unlocked; never while locked (dashboard.css). */}
        <span className="wf-actions">
          <TitleButton
            className="wf-btn wf-btn-settings wf-nodrag"
            icon="gear"
            label={`Settings for ${title}`}
            title="Widget settings: choose its robot value, title, and size (Enter)"
            onClick={() => onSettings(inst)}
          />
          <TitleButton
            className="wf-btn wf-btn-more wf-nodrag"
            icon="more"
            label={`More actions for ${title}`}
            title="More actions"
            menu
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onContextMenu({ clientX: r.left, clientY: r.bottom + 4 }, inst);
            }}
          />
          {editing && <TitleButton className="wf-btn wf-nodrag danger" icon="close" label={`Remove ${title}`} title="Remove widget (Delete)" onClick={remove} />}
        </span>
      </div>
      <div className={`wf-body${isList ? ' wf-list-body' : ''}`} style={pad ? { padding: nested ? Math.min(pad, 8) : pad } : undefined}>
        <div className={`wf-content${moreBelow ? ' wf-more' : ''}`} ref={contentRef}>
          {body}
        </div>
        {moreBelow && editing && <div className="wf-more-hint">More below: make the card taller</div>}
      </div>
      {drop && dropLabel && (
        <div className={`wf-drop-tag ${drop}`} aria-hidden>
          {drop === 'accept' ? '✓' : '✕'} {dropLabel}
        </div>
      )}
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
  onSettings(inst: WidgetInstance): void;
  onContextMenu(at: MenuAnchor, inst: WidgetInstance): void;
  childDrop?: ChildDrop;
}) {
  const selection = useLayout((s) => s.selection);
  const fresh = useLayout((s) => s.fresh);
  const removing = useLayout((s) => s.removing);
  const children = inst.children ?? [];
  if (!children.length)
    return (
      <div className="wf-list-empty">
        <DashIcon name="stack" size={20} />
        <span>{editing ? 'Drop topics or widgets here to stack them.' : 'This list is empty. Unlock the layout, then drop topics or widgets here.'}</span>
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
          removing={removing.includes(c.id)}
          drop={childDrop?.id === c.id ? childDrop.state : null}
          dropLabel={childDrop?.id === c.id ? childDrop.label : undefined}
          parentId={inst.id}
          onSettings={onSettings}
          onContextMenu={onContextMenu}
        />
      ))}
    </div>
  );
}
