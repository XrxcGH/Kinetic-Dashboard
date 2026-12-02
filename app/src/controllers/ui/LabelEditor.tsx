// The action label editor (CONTROLLERS-SPEC sections 4.2 and 6.1): opened from a callout, a control on the diagram, a
// compact list row, a table row, or "Add binding".  Fields: gamepad and control (the control picker uses the same names
// as the diagram, so a PlayStation pad never shows a bare "X"), Action (a combobox: the Auto Builder's named commands,
// the robot's labels, then this profile's, de-duplicated; free text is always allowed), Modifiers (any other controls
// held first), Mode, INIT only, and Note.  With several bindings on one control it lists them, with "Add another".
// It closes on Escape and gives the focus back (Modal).  Saving makes the binding the user's (source user, confirmed).
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ControlId } from '@shared/protocol';
import type { BindMode, Binding } from '../types';
import type { FamilyDef } from '../families.ts';
import { comboName, controlName, drawnControl } from '../families.ts';
import { AXIS_IDS, defaultModeFor, isControlId, isDigitalControl } from '../controlIds.ts';
import { ACTION_MAX, NOTE_MAX, newId } from '../bindingsModel.ts';
import { suggestActions, type ActionSources } from '../actionSuggest.ts';
import type { ViewRow } from '../importRobot.ts';
import { actionText } from '../text.ts';
import { Modal } from '../../components/Modal';
import { Switch } from '../../components/Switch';

export interface EditorTarget {
  pad: 1 | 2;
  /** null = "Add binding": the control is picked in the editor. */
  control: string | null;
  /** The binding to open first (a table row). */
  bindingId?: string | null;
}

export interface LabelEditorProps {
  target: EditorTarget;
  families: { 1: FamilyDef; 2: FamilyDef };
  /** The merged view (both pads). */
  rows: readonly ViewRow[];
  /** The role text per pad ("Driver"). */
  roles: { 1: string; 2: string };
  suggestions: ActionSources;
  onSave(b: Binding): void;
  onDelete(b: Binding): void;
  onClose(): void;
}

export const MODE_CHOICES: { value: BindMode; label: string }[] = [
  { value: 'press', label: 'Press' },
  { value: 'hold', label: 'Hold' },
  { value: 'toggle', label: 'Toggle' },
  { value: 'axis', label: 'Axis' },
  { value: 'other', label: 'Other' },
];

const SOURCE_TEXT: Record<Binding['source'], string> = {
  user: 'Yours',
  robot: 'From robot',
  tunable: 'Unconfirmed guess (tunable)',
  scan: 'Unconfirmed guess (code scan)',
};

/** Every control a binding can use on this family: the drawn ones, then the stick axes (drawn at their stick). */
export function controlChoices(family: FamilyDef): { value: string; label: string }[] {
  const ids: string[] = [...family.controls.map((c) => c.id), ...AXIS_IDS.filter((a) => drawnControl(family, a))];
  return ids.map((id) => ({ value: id, label: `${controlName(family, id)} (${id})` }));
}

/** The bindings on one pad and control (axis bindings count for their stick), in table order. */
function rowsAt(rows: readonly ViewRow[], family: FamilyDef, pad: 1 | 2, control: string): ViewRow[] {
  const at = drawnControl(family, control)?.id ?? control;
  return rows.filter((r) => r.binding.pad === pad && (drawnControl(family, r.binding.control)?.id ?? r.binding.control) === at);
}

interface Draft {
  pad: 1 | 2;
  control: string;
  with: ControlId[];
  action: string;
  mode: BindMode;
  initOnly: boolean;
  note: string;
}

function draftOf(b: Binding): Draft {
  return { pad: b.pad, control: b.control, with: [...(b.with ?? [])], action: b.action, mode: b.mode, initOnly: !!b.initOnly, note: b.note ?? '' };
}

function emptyDraft(pad: 1 | 2, control: string): Draft {
  return { pad, control, with: [], action: '', mode: defaultModeFor(control), initOnly: false, note: '' };
}

/** The Action field: a combobox (role="combobox" + listbox) over the suggestions; free text is always allowed. */
function ActionCombo({ id, value, onChange, sources, onEnter, errorId }: { id: string; value: string; onChange(v: string): void; sources: ActionSources; onEnter(): void; errorId?: string }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = `${id}-list`;
  const items = useMemo(() => suggestActions(sources, value, 8).filter((s) => s !== value), [sources, value]);
  const shown = open && items.length > 0;
  const inputRef = useRef<HTMLInputElement>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  // Escape with the list open closes the list, not the dialog.  Modal closes on Escape from a capture-phase window
  // listener, so a React key handler here would run too late.  This listener is added once, on mount, and a child's
  // effect runs before its dialog's, so it comes first and can keep that Escape press.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !shownRef.current || document.activeElement !== inputRef.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
      setActive(-1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const pick = (s: string) => {
    onChange(s);
    setOpen(false);
    setActive(-1);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === 'Enter') {
      if (shown && active >= 0 && items[active]) {
        e.preventDefault();
        pick(items[active]);
      } else {
        onEnter();
      }
    }
  };
  return (
    <div className="ctl-combo">
      <input
        ref={inputRef}
        id={id}
        className="input"
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        value={value}
        maxLength={ACTION_MAX}
        placeholder="For example: Reverse intake"
        autoComplete="off"
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
      />
      <ul id={listId} role="listbox" className="ctl-combo-list" hidden={!shown} aria-label="Suggested actions">
        {items.map((s, i) => (
          <li
            key={s}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            className={i === active ? 'active' : undefined}
            onMouseDown={(e) => {
              e.preventDefault();
              pick(s);
            }}
          >
            {s}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LabelEditor({ target, families, rows, roles, suggestions, onSave, onDelete, onClose }: LabelEditorProps) {
  const uid = useId();
  const initialFamily = families[target.pad];
  const firstControl = target.control ?? initialFamily.controls[0]?.id ?? 'a';
  const atStart = rowsAt(rows, initialFamily, target.pad, firstControl);
  const startRow = (target.bindingId ? atStart.find((r) => r.binding.id === target.bindingId) : null) ?? (target.control ? atStart[0] : undefined);
  const [selected, setSelected] = useState<string | 'new'>(startRow ? startRow.binding.id : 'new');
  const [draft, setDraft] = useState<Draft>(startRow ? draftOf(startRow.binding) : emptyDraft(target.pad, firstControl));
  const [tried, setTried] = useState(false);
  const actionRef = useRef<HTMLDivElement>(null);

  const family = families[draft.pad];
  const here = rowsAt(rows, family, draft.pad, draft.control);
  const current = selected === 'new' ? null : rows.find((r) => r.binding.id === selected) ?? null;
  const fromRobot = current?.origin === 'robot';
  const picking = target.control == null;

  useEffect(() => {
    actionRef.current?.querySelector('input')?.focus();
  }, [selected]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const choose = (r: ViewRow | null) => {
    setSelected(r ? r.binding.id : 'new');
    setDraft(r ? draftOf(r.binding) : { ...emptyDraft(draft.pad, draft.control) });
    setTried(false);
  };

  const error = !draft.action.trim() ? 'Type what this button does.' : null;
  const save = () => {
    setTried(true);
    if (error) return;
    const base = current && !fromRobot ? current.binding : null;
    const b: Binding = {
      id: base?.id ?? newId('b'),
      pad: draft.pad,
      control: draft.control,
      ...(draft.with.length ? { with: draft.with.filter((w) => w !== draft.control) } : {}),
      action: draft.action.trim().slice(0, ACTION_MAX),
      mode: draft.mode,
      ...(draft.initOnly ? { initOnly: true } : {}),
      ...(draft.note.trim() ? { note: draft.note.trim().slice(0, NOTE_MAX) } : {}),
      source: 'user',
      confirmed: true,
      ...(base?.ref ? { ref: base.ref } : {}),
    };
    onSave(b);
    onClose();
  };

  const modifierChoices = family.controls.filter((c) => isDigitalControl(c.id) || c.kind === 'trigger').filter((c) => c.id !== draft.control);
  const choices = controlChoices(family);
  if (!choices.some((c) => c.value === draft.control)) choices.push({ value: draft.control, label: `${draft.control} (not on the diagram)` });
  const title = picking ? 'Add binding' : `${current ? 'Edit' : 'Add'} action for ${controlName(family, draft.control)}`;
  // Opened from a diagram callout that rendered again after Save: the same control's callout in that pad's card.
  const calloutBack = () =>
    target.control ? document.querySelectorAll('.ctl-pad')[target.pad - 1]?.querySelector<SVGElement>(`.ctl-callout[data-ctl="${CSS.escape(target.control)}"]`) : null;

  return (
    <Modal
      title={title}
      onClose={onClose}
      returnFocus={calloutBack}
      width={600}
      actions={
        <>
          {current && !fromRobot && (
            <button
              type="button"
              className="btn stop ctl-editor-delete"
              onClick={() => {
                onDelete(current.binding);
                onClose();
              }}
            >
              Delete
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="ctl-editor">
        {here.length > 0 && !picking && (
          <div className="ctl-editor-list" role="group" aria-label={`Bindings on ${controlName(family, draft.control)}`}>
            {here.map((r) => (
              <button
                key={r.binding.id}
                type="button"
                className={`ctl-editor-pick ${selected === r.binding.id ? 'on' : ''}`}
                aria-pressed={selected === r.binding.id}
                onClick={() => choose(r)}
              >
                <span>{r.binding.with?.length ? `${comboName(family, r.binding.control, r.binding.with)}: ` : ''}{actionText(r.binding)}</span>
                <span className="ctl-editor-src">{r.origin === 'robot' ? 'From robot' : SOURCE_TEXT[r.binding.source]}</span>
              </button>
            ))}
            <button type="button" className={`ctl-editor-pick add ${selected === 'new' ? 'on' : ''}`} aria-pressed={selected === 'new'} onClick={() => choose(null)}>
              <span>+ Add another</span>
            </button>
          </div>
        )}
        {fromRobot && <p className="hint ctl-editor-note">This label comes from the robot code (Kinetic.controls). Saving keeps your own copy in this profile; the robot's label stays in its code.</p>}
        {current && !current.binding.confirmed && <p className="hint ctl-editor-note">This is a guess. Check it, then Save to confirm it.</p>}

        <div className="form-grid ctl-editor-grid">
          <label className="label" htmlFor={`${uid}-pad`}>
            Gamepad
          </label>
          <select id={`${uid}-pad`} className="select" value={draft.pad} onChange={(e) => set({ pad: Number(e.target.value) === 2 ? 2 : 1 })}>
            <option value={1}>Gamepad 1 · {roles[1]}</option>
            <option value={2}>Gamepad 2 · {roles[2]}</option>
          </select>

          <label className="label" htmlFor={`${uid}-control`}>
            Control
          </label>
          <select
            id={`${uid}-control`}
            className="select"
            value={draft.control}
            onChange={(e) => {
              const c = e.target.value;
              set({ control: c, with: draft.with.filter((w) => w !== c), ...(selected === 'new' && !draft.action ? { mode: defaultModeFor(c) } : {}) });
            }}
          >
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>

          <label className="label" htmlFor={`${uid}-action`}>
            Action
          </label>
          <div ref={actionRef} className="ctl-editor-field">
            <ActionCombo
              id={`${uid}-action`}
              value={draft.action}
              onChange={(a) => set({ action: a })}
              sources={suggestions}
              onEnter={save}
              errorId={tried && error ? `${uid}-action-err` : undefined}
            />
            {tried && error && (
              <div id={`${uid}-action-err`} className="hint text-stop" role="alert">
                {error}
              </div>
            )}
          </div>

          <span className="label" id={`${uid}-mods`}>
            Modifiers
          </span>
          <div className="ctl-editor-field">
            <div className="ctl-mods" role="group" aria-labelledby={`${uid}-mods`}>
              {modifierChoices.map((c) => {
                const on = draft.with.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`ctl-mod ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    onClick={() => set({ with: on ? draft.with.filter((w) => w !== c.id) : [...draft.with, c.id] })}
                  >
                    {controlName(family, c.id)}
                  </button>
                );
              })}
            </div>
            <span className="hint">
              {draft.with.length ? `Shown as ${comboName(family, draft.control, draft.with)}: hold the modifiers first.` : 'None: the control alone.'}
            </span>
          </div>

          <label className="label" htmlFor={`${uid}-mode`}>
            Mode
          </label>
          <select id={`${uid}-mode`} className="select" value={draft.mode} onChange={(e) => set({ mode: e.target.value as BindMode })}>
            {MODE_CHOICES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>

          <span className="label">INIT only</span>
          <Switch checked={draft.initOnly} onChange={(v) => set({ initOnly: v })} label="Works during INIT only" />

          <label className="label" htmlFor={`${uid}-note`}>
            Note
          </label>
          <div className="ctl-editor-field">
            <input id={`${uid}-note`} className="input" value={draft.note} maxLength={NOTE_MAX} placeholder="Optional, for example: Hold 0.5 s" onChange={(e) => set({ note: e.target.value })} />
          </div>
        </div>
        {!isControlId(draft.control) && <p className="hint">This control is not on the {family.name} diagram, so it is listed under Not on the diagram.</p>}
      </div>
    </Modal>
  );
}
