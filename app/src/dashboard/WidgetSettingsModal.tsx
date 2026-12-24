// The widget settings dialog: title, "Show as", size, update period, the data source of a role-bound card, the
// widget's own options, and a list layout's children (reorder, remove, and each child's own settings).
//
// Role-bound cards: the dialog edits the config the card shows (its automatic keys
// filled with what was found when the dialog opened), so the widget's own pickers show the found topic.  Save settles
// it again (settleRoles): a key still equal to what was found goes back to empty, so a save never bakes a found name
// into the layout; a key the user changed keeps its value, and the store drops its bind.  Show as carries the binds
// to the new type (carryRoles).  "Use automatic" gives a key the user chose back to its bind.
import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { WidgetInstance } from './types';
import { widgetDef } from './registry';
import { LIST_LAYOUT_TYPE, findWidget, minCellsOf, resizeWidget, updateWidget, useGridSize, useLayout, useLayoutLocked } from './layoutStore';
import { useDefaultUpdatePeriod } from './widgetEnv';
import { fittingWidgets, showAsConfig, topicInfoFor, widgetTopics } from './widgetFactory';
import { Icon } from '../components/icons';
import { DashIcon } from './icons';
import { Modal } from '../components/Modal';
import { FormWithSave, NumberBox, NumberNote, useRefusedText, useTypedValue } from '../components/NumberBox';
import { parseDecimal } from '../lib/num';
import { useRobot } from '../robot/store';
import {
  carryRoles,
  effectiveConfig,
  emptyValue,
  isEmptyValue,
  pruneRoles,
  readKey,
  readRoles,
  settleRoles,
  type RoleBind,
  type RoleKey,
  type RoleSource,
  type Resolution,
} from './roleBind';
import { slotDef } from './defaultTabDefs';
import { helpFor, labelStart } from './slotHelp';

const PERIODS = [20, 50, 100, 250, 500, 1000];

/** The list's children as the store has them now, by id (edits made while the dialog was open included). */
function liveChildren(tabId: string, widgetId: string): Map<string, WidgetInstance> {
  const liveTab = useLayout.getState().layout.tabs.find((t) => t.id === tabId);
  return new Map((findWidget(liveTab, widgetId)?.children ?? []).map((c) => [c.id, c]));
}

interface CellInputProps {
  letter: string;
  label: string;
  min: number;
  disabled: boolean;
  value: number;
  onChange(n: number): void;
}

// ------------------------------------------------------------------------------------------------ data source

/** The robot's topics and tunables now (a snapshot: the dialog resolves once, when it opens). */
function roleSource(): RoleSource {
  const s = useRobot.getState();
  return { topics: s.topics, tunables: s.tunableById };
}

/** A deep copy that is safe to edit in the draft. */
function clone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

/** The config with `key` set to `value` (a new object; a series or items list and its entry are copied). */
function setKey(config: Record<string, unknown>, key: RoleKey, value: unknown): Record<string, unknown> {
  const out = { ...config };
  const m = /^(series|items)\.(\d+)\.topic$/.exec(key);
  if (!m) {
    out[key] = value;
    return out;
  }
  const list = Array.isArray(out[m[1]]) ? (out[m[1]] as unknown[]).slice() : [];
  const i = Number(m[2]);
  while (list.length <= i) list.push({ topic: '' });
  const prev = list[i];
  list[i] = { ...(prev && typeof prev === 'object' ? (prev as Record<string, unknown>) : {}), topic: value };
  out[m[1]] = list;
  return out;
}

/** The text of a key's value: a topic name, a tunable's id, or ''. */
function valueText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const b = v as { kind?: unknown; name?: unknown; id?: unknown };
    if (b.kind === 'tunable' && typeof b.id === 'string') return b.id;
    if (typeof b.name === 'string') return b.name;
  }
  return '';
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
}

/** How a key was found, for "Automatic: Robot/Battery (found by role batteryVolts)". */
function viaText(r: Resolution): string {
  switch (r.via) {
    case 'role':
      return '';
    case 'name':
      return ' (by its usual name)';
    case 'match':
      return ' (by its name)';
    case 'pose':
      return " (from the robot's main pose)";
    case 'tunable':
      return ' (a tunable)';
  }
}

/** The binds the dialog can offer for a card: the ones it had at open, then its slot's binds for keys it no longer binds. */
function offeredBinds(rolesAtOpen: RoleBind[], slot: unknown): RoleBind[] {
  const out = rolesAtOpen.slice();
  const fromSlot = typeof slot === 'string' ? (slotDef(slot)?.roles ?? []) : [];
  for (const b of fromSlot) if (!out.some((o) => o.key === b.key)) out.push(clone(b));
  return out;
}

interface DataSourceRow {
  bind: RoleBind;
  label: string;
  text: string;
  /** The user chose this key: Use automatic is offered. */
  chosen: boolean;
}

function DataSource({ rows, onAutomatic }: { rows: DataSourceRow[]; onAutomatic(b: RoleBind): void }) {
  return (
    <ul className="ws-data-source">
      {rows.map((r) => (
        <li key={r.bind.key} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center', minWidth: 0 }}>
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {rows.length > 1 && <span className="muted">{r.label}: </span>}
            {r.text}
          </span>
          {r.chosen && (
            <button type="button" className="btn small" onClick={() => onAutomatic(r.bind)} aria-label={`Use automatic for ${r.label.toLowerCase()}`}>
              Use automatic
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------------------------------------ dialog

/** Input types with a line of text: Enter in one saves the dialog. */
const ONE_LINE = new Set(['text', 'search', 'url', 'tel', 'email', 'password']);

/** One size field (W or H) in cells.  A typed size counts at once: Enter saves the dialog.  The store applies the minimum on Save. */
function CellInput({ letter, label, min, disabled, value, onChange }: CellInputProps) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const refused = useRefusedText(text);
  const typed = useTypedValue(value, onChange);
  return (
    <label className="row" style={{ gap: 4 }}>
      <span className="muted">{letter}</span>
      <NumberBox
        className="input"
        min={min}
        max={40}
        style={{ width: 70 }}
        disabled={disabled}
        text={text ?? String(value)}
        onText={(t) => {
          setText(t);
          const v = parseDecimal(t);
          if (Number.isFinite(v)) typed.store(Math.min(40, Math.max(1, Math.round(v))));
          else typed.refuse();
        }}
        onBlur={() => {
          if (refused.leave()) return;
          setText(null);
          typed.end();
        }}
        aria-label={label}
        aria-describedby={refused.note ? id : undefined}
      />
      <NumberNote id={id} text={refused.note} />
    </label>
  );
}

interface WidgetSettingsModalProps {
  tabId: string;
  widgetId: string;
  onClose(): void;
  /** Default onClose.  Runs when the dialog closes without Save: Cancel, Escape, the X, or a click outside. */
  onCancel?(): void;
}

export function WidgetSettingsModal(props: WidgetSettingsModalProps) {
  return (
    <FormWithSave.Provider value={true}>
      <SettingsDialog {...props} />
    </FormWithSave.Provider>
  );
}

function SettingsDialog({ tabId, widgetId, onClose, onCancel = onClose }: WidgetSettingsModalProps) {
  const inst = useLayout((s) => findWidget(s.layout.tabs.find((t) => t.id === tabId), widgetId));
  const parentId = useLayout((s) => s.layout.tabs.find((t) => t.id === tabId)?.widgets.find((w) => w.children?.some((c) => c.id === widgetId))?.id);
  // The saved config and binds when the dialog opened, and what each automatic key resolved to (kept current by Show
  // as and Use automatic): Save settles the draft against it.
  const [opened] = useState(() => {
    const config = (inst?.config ?? {}) as Record<string, unknown>;
    const roles = readRoles(config);
    return { config, roles, eff: roles.length ? effectiveConfig(config, roleSource()) : null };
  });
  const [resolved, setResolved] = useState<Map<RoleKey, Resolution | null>>(() => new Map(opened.eff?.resolved ?? []));
  // The saved form the draft's binds come from: the config at open, or the carried config after Show as.
  const [base, setBase] = useState<Record<string, unknown>>(() => opened.config);
  const [draft, setDraft] = useState<WidgetInstance | null>(() =>
    inst ? { ...clone(inst), config: clone(opened.eff ? opened.eff.config : inst.config) } : null,
  );
  const [childSettings, setChildSettings] = useState<string | null>(null);
  const cell = useGridSize();
  const defaultPeriod = useDefaultUpdatePeriod();
  const locked = useLayoutLocked();
  const formRef = useRef<HTMLDivElement>(null);

  if (!inst || !draft) return null;
  const isList = inst.type === LIST_LAYOUT_TYPE;
  const def = isList ? undefined : widgetDef(draft.type);
  const Settings = def?.settings;
  // Show as is listed from what the card shows (an automatic key counts with what it found).
  const topics = widgetTopics(draft, useRobot.getState().topics);
  const showAs = !isList && topics[0] ? fittingWidgets(topicInfoFor(topics[0])) : [];

  /** The draft's config as Save would store it: automatic keys empty again, binds of keys the user changed dropped. */
  const settledConfig = (config: Record<string, unknown>) => pruneRoles(base, settleRoles(config, resolved));

  // The Data source rows: every bind the card had at open, and its slot's binds for keys the user took over (after
  // Show as: the binds carried to the new type).
  const offered = isList ? [] : draft.type !== inst.type ? readRoles(base) : offeredBinds(opened.roles, draft.config.slot);
  const draftRoles = readRoles(draft.config);
  const sourceRows: DataSourceRow[] = offered.map((b) => {
    const entry = helpFor(b.bind);
    const label = labelStart(entry.label) + (b.role && (b.bind === 'mechanism' || b.bind === 'status') ? ` (${b.role})` : '');
    const v = readKey(draft.config, b.key);
    const r = resolved.get(b.key);
    const bound = draftRoles.some((d) => d.key === b.key);
    const auto = bound && (isEmptyValue(b.key, v) || (!!r && sameValue(v, r.value)));
    if (auto) return { bind: b, label, chosen: false, text: r ? `Found automatically: ${valueText(r.value)}${viaText(r)}` : 'Automatic: nothing found yet' };
    return { bind: b, label, chosen: true, text: `Your choice: ${valueText(v) || 'none'}` };
  });

  /** Use automatic: the key gets its bind back and is emptied; the dialog shows what it finds now. */
  const restoreAutomatic = (b: RoleBind) => {
    const raw = Array.isArray(draft.config.roles) ? (draft.config.roles as unknown[]) : [];
    const roles = [...raw.filter((x) => !(x && typeof x === 'object' && (x as { key?: unknown }).key === b.key)), clone(b)];
    const cleared = { ...setKey(draft.config, b.key, emptyValue(b.key)), roles };
    const eff = effectiveConfig(cleared, roleSource());
    setResolved((m) => {
      const next = new Map(m);
      for (const [k, r] of eff.resolved) next.set(k, r);
      return next;
    });
    setDraft({ ...draft, config: clone(eff.config) });
  };
  const minSize = minCellsOf(draft.type);
  const periods = draft.updatePeriodMs == null || PERIODS.includes(draft.updatePeriodMs) ? PERIODS : [...PERIODS, draft.updatePeriodMs].sort((a, b) => a - b);

  const save = () => {
    // A box with an unclear number says why under it, and the dialog stays open for it.
    const refused = formRef.current?.closest('.modal')?.querySelector<HTMLInputElement>('input[role="spinbutton"][aria-invalid="true"]');
    if (refused) {
      refused.focus();
      document.getElementById(refused.getAttribute('aria-describedby') ?? '')?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const patch: Partial<WidgetInstance> = {
      title: draft.title,
      // A key still equal to what was found goes back to empty (it stays automatic).  The store drops the binds of
      // keys the user changed; after Show as it leaves the config alone, so they are dropped here.
      config: draft.type !== inst.type ? settledConfig(draft.config) : resolved.size ? settleRoles(draft.config, resolved) : draft.config,
      // undefined = follow the app's default period (Settings).
      updatePeriodMs: draft.updatePeriodMs,
    };
    if (isList) {
      // The draft decides only the order and which children stay; each child's own fields come from the store, so
      // edits made in a child's settings dialog (or by the widget itself) while this dialog was open are kept.
      const byId = liveChildren(tabId, widgetId);
      patch.children = (draft.children ?? []).flatMap((c) => byId.get(c.id) ?? []);
    }
    const typeChanged = draft.type !== inst.type;
    if (typeChanged || draft.w !== inst.w || draft.h !== inst.h) {
      // Size and type go through the layout rules (minimum size, no overlap, the lock); the dialog stays open when
      // they refuse, so nothing typed here is lost.
      if (!resizeWidget(tabId, widgetId, draft.w, draft.h, { type: typeChanged ? draft.type : undefined, patch })) return;
    } else updateWidget(tabId, widgetId, patch);
    onClose();
  };

  const saveNow = useRef(save);
  saveNow.current = save;
  /** Enter in a one-line box saves, unless Enter means something else there (data-own-enter: a box to search or add with). */
  const saveOnEnter = (e: ReactKeyboardEvent<HTMLElement>) => {
    const box = e.target as HTMLInputElement;
    if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (box.tagName !== 'INPUT' || !ONE_LINE.has(box.type) || !e.currentTarget.contains(box) || box.closest('[data-own-enter]')) return;
    e.preventDefault(); // the same press must not click the button that gets the focus back
    // Some boxes store their text only when they are left; Save then needs the draft with it.
    flushSync(() => box.blur());
    saveNow.current();
    if (box.isConnected && document.activeElement === document.body) box.focus();
  };

  const changeType = (type: string) => {
    const nd = widgetDef(type);
    if (!nd) return;
    // A type with a larger minimum size grows the draft to it (the store keeps it from overlapping on Save).
    const next = showAsConfig(nd, topicInfoFor(topics[0]), draft);
    // The binds move to the new type's keys (carryRoles), and the dialog shows what they find.
    const carried = carryRoles(settledConfig(draft.config), next.config, nd);
    const eff = readRoles(carried).length ? effectiveConfig(carried, roleSource()) : null;
    setResolved(new Map(eff?.resolved ?? []));
    setBase(carried);
    setDraft({ ...draft, type, config: clone(eff ? eff.config : carried), title: draft.title, w: next.w, h: next.h });
  };

  /** Shows the current names of the children after a child's own settings dialog closes. */
  const closeChildSettings = () => {
    setChildSettings(null);
    const byId = liveChildren(tabId, widgetId);
    setDraft((d) => (d ? { ...d, children: (d.children ?? []).flatMap((c) => byId.get(c.id) ?? []) } : d));
  };

  const moveChild = (i: number, dir: number) => {
    const children = (draft.children ?? []).slice();
    const j = i + dir;
    if (j < 0 || j >= children.length) return;
    [children[i], children[j]] = [children[j], children[i]];
    setDraft({ ...draft, children });
  };

  return (
    <Modal
      title={
        <>
          Widget settings{' '}
          <span className="ws-kind">
            {!isList && def?.icon && <Icon name={def.icon} size={14} />}
            {' '}
            {isList ? 'List layout' : def?.name ?? draft.type}
          </span>
        </>
      }
      onClose={onCancel}
      width={620}
      actions={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div
        ref={formRef}
        className="form-grid ws-common"
        onKeyDown={saveOnEnter}
      >
        <label className="label" htmlFor="ws-title">
          Title
        </label>
        <input id="ws-title" className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} autoFocus />

        {showAs.length > 1 && (
          <>
            <label className="label" htmlFor="ws-type">
              Show as
            </label>
            <select id="ws-type" className="select" value={draft.type} onChange={(e) => changeType(e.target.value)}>
              {/* A card that finds its data by itself is not in the list of what shows one topic. */}
              {def && !showAs.some((c) => c.def.type === draft.type) && <option value={draft.type}>{def.name}</option>}
              {showAs.map((c) => (
                <option key={c.def.type} value={c.def.type}>
                  {c.def.name}
                </option>
              ))}
            </select>
          </>
        )}

        <span className="label">Size (cells)</span>
        <div className="row">
          {!parentId && (
            <CellInput letter="W" label="Width in cells" min={minSize.w} disabled={locked} value={draft.w} onChange={(w) => setDraft({ ...draft, w })} />
          )}
          <CellInput letter="H" label="Height in cells" min={minSize.h} disabled={locked} value={draft.h} onChange={(h) => setDraft({ ...draft, h })} />
          <span className="hint">
            {locked
              ? 'Unlock the layout to resize.'
              : `1 cell = ${cell} px${minSize.w > 1 || minSize.h > 1 ? ` · smallest ${parentId ? `height ${minSize.h}` : `${minSize.w} × ${minSize.h}`}` : ''}`}
          </span>
        </div>

        {!isList && (
          <>
            <label className="label label-top" htmlFor="ws-period">
              Update period
            </label>
            <div className="row">
              <select
                id="ws-period"
                className="select"
                value={draft.updatePeriodMs ?? ''}
                onChange={(e) => setDraft({ ...draft, updatePeriodMs: e.target.value ? parseInt(e.target.value, 10) : undefined })}
              >
                <option value="">App default ({defaultPeriod} ms)</option>
                {periods.map((p) => (
                  <option key={p} value={p}>
                    {p} ms ({Math.round(1000 / p)} updates/s)
                  </option>
                ))}
              </select>
              <span className="hint">A longer period is easier on the laptop. Default: Settings&nbsp;&gt;&nbsp;Appearance.</span>
            </div>
          </>
        )}
      </div>

      {sourceRows.length > 0 && (
        <div className="ws-own">
          <div className="panel-title">Data source</div>
          <DataSource rows={sourceRows} onAutomatic={restoreAutomatic} />
        </div>
      )}

      {Settings && (
        <div className="ws-own" onKeyDown={saveOnEnter}>
          <div className="panel-title">Options</div>
          <Settings config={draft.config} setConfig={(patch) => setDraft((d) => (d ? { ...d, config: { ...d.config, ...patch } } : d))} />
        </div>
      )}
      {!isList && !def && <p className="hint">This widget type is not installed, so only the title and size can be changed.</p>}

      {isList && (
        <div className="ws-own">
          <div className="panel-title">Widgets in this list</div>
          {!(draft.children ?? []).length && <div className="hint">This list is empty. Drop topics or drag widgets onto it (the layout must be unlocked).</div>}
          <ol className="ws-children">
            {(draft.children ?? []).map((c, i) => (
              <li key={c.id} className="ws-child">
                <span className="truncate" title={c.title}>
                  <strong>{c.title || widgetDef(c.type)?.name || c.type}</strong> <span className="muted">· {widgetDef(c.type)?.name ?? c.type}</span>
                </span>
                <span className="spacer" />
                <button className="btn small ghost icon" onClick={() => moveChild(i, -1)} disabled={i === 0} aria-label={`Move ${c.title} up`} title="Move up">
                  ↑
                </button>
                <button
                  className="btn small ghost icon"
                  onClick={() => moveChild(i, 1)}
                  disabled={i === (draft.children ?? []).length - 1}
                  aria-label={`Move ${c.title} down`}
                  title="Move down"
                >
                  ↓
                </button>
                <button
                  className="btn small ghost icon"
                  onClick={() => setChildSettings(c.id)}
                  aria-label={`Settings for ${c.title}`}
                  title="Widget settings"
                >
                  <DashIcon name="gear" size={14} />
                </button>
                <button
                  className="btn small ghost icon"
                  onClick={() => setDraft({ ...draft, children: (draft.children ?? []).filter((x) => x.id !== c.id) })}
                  aria-label={`Remove ${c.title}`}
                  title="Remove from the list"
                >
                  <DashIcon name="close" size={14} />
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      {childSettings && <WidgetSettingsModal tabId={tabId} widgetId={childSettings} onClose={closeChildSettings} />}
    </Modal>
  );
}
