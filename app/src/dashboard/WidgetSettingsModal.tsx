// The widget settings dialog: title, "Show as", size, update period, the widget's own options, and a list layout's
// children (reorder, remove, and each child's own settings).
import { useState } from 'react';
import type { WidgetInstance } from './types';
import { widgetDef } from './registry';
import { LIST_LAYOUT_TYPE, findWidget, minCellsOf, resizeWidget, updateWidget, useGridSize, useLayout, useLayoutLocked } from './layoutStore';
import { useDefaultUpdatePeriod } from './widgetEnv';
import { fittingWidgets, showAsConfig, topicInfoFor, widgetTopics } from './widgetFactory';
import { DashIcon } from './icons';
import { Modal } from '../components/Modal';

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

/** One size field (W or H) in cells: at least 1 while typing; the store applies the minimum on Save. */
function CellInput({ letter, label, min, disabled, value, onChange }: CellInputProps) {
  return (
    <label className="row" style={{ gap: 4 }}>
      <span className="muted">{letter}</span>
      <input
        className="input"
        type="number"
        min={min}
        max={40}
        style={{ width: 70 }}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(Math.max(1, parseInt(e.target.value, 10) || 1))}
        aria-label={label}
      />
    </label>
  );
}

export function WidgetSettingsModal({ tabId, widgetId, onClose }: { tabId: string; widgetId: string; onClose(): void }) {
  const inst = useLayout((s) => findWidget(s.layout.tabs.find((t) => t.id === tabId), widgetId));
  const parentId = useLayout((s) => s.layout.tabs.find((t) => t.id === tabId)?.widgets.find((w) => w.children?.some((c) => c.id === widgetId))?.id);
  const [draft, setDraft] = useState<WidgetInstance | null>(() => (inst ? JSON.parse(JSON.stringify(inst)) : null));
  const [childSettings, setChildSettings] = useState<string | null>(null);
  const cell = useGridSize();
  const defaultPeriod = useDefaultUpdatePeriod();
  const locked = useLayoutLocked();

  if (!inst || !draft) return null;
  const isList = inst.type === LIST_LAYOUT_TYPE;
  const def = isList ? undefined : widgetDef(draft.type);
  const Settings = def?.settings;
  const topics = widgetTopics(draft);
  const showAs = !isList && topics[0] ? fittingWidgets(topicInfoFor(topics[0])) : [];
  const minSize = minCellsOf(draft.type);
  const periods = draft.updatePeriodMs == null || PERIODS.includes(draft.updatePeriodMs) ? PERIODS : [...PERIODS, draft.updatePeriodMs].sort((a, b) => a - b);

  const save = () => {
    const patch: Partial<WidgetInstance> = {
      title: draft.title,
      config: draft.config,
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

  const changeType = (type: string) => {
    const nd = widgetDef(type);
    if (!nd) return;
    // A type with a larger minimum size grows the draft to it (the store keeps it from overlapping on Save).
    const next = showAsConfig(nd, topicInfoFor(topics[0]), draft);
    setDraft({ ...draft, type, config: next.config, title: draft.title, w: next.w, h: next.h });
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
            {!isList && def?.icon && <span aria-hidden>{def.icon} </span>}
            {isList ? 'List layout' : def?.name ?? draft.type}
          </span>
        </>
      }
      onClose={onClose}
      width={620}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid ws-common" onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && save()}>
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
            <label className="label" htmlFor="ws-period">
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
              <span className="hint">A longer period is lighter on the laptop. The app-wide default is in Settings → Network.</span>
            </div>
          </>
        )}
      </div>

      {Settings && (
        <div className="ws-own">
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
