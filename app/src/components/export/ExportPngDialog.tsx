// The export options dialog (generic over a SheetAdapter): theme, scale, the team line, and the adapter's own options
// on the left; a live preview at 0.5x on the right.  Copy and Save PNG… export with these options and remember them.
// The preview is an in-DOM canvas marked data-export-preview="1" that the adapter draws into (its `target`), so the UI
// audit's text checks run on it.
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Modal } from '../Modal';
import { Seg } from '../pickers';
import { Switch } from '../Switch';
import { useTeamIdentity } from '../../lib/appSettings';
import { navigate } from '../../lib/nav';
import { TEAM_NAME_MAX_LENGTH } from '../../lib/teamIdentity';
import { errorText } from '../../lib/text';
import { exportCopy, exportSave } from './exportActions';
import { EXPORT_SCALES, EXPORT_THEME_CHOICES, useExportOptions, useExportThemeColors } from './exportOptions';
import type { ExportPngDialogProps, OptionField } from './types';
import './export.css';

const PREVIEW_DELAY_MS = 150;

export function ExportPngDialog<O>({ adapter, open, onClose }: ExportPngDialogProps<O>) {
  if (!open) return null;
  return <ExportPngDialogBody adapter={adapter} onClose={onClose} />;
}

function ExportPngDialogBody<O>({ adapter, onClose }: { adapter: ExportPngDialogProps<O>['adapter']; onClose(): void }) {
  const [stored, update] = useExportOptions(adapter);
  const [team, setTeam] = useTeamIdentity();
  const colors = useExportThemeColors();
  const colorsKey = colors.isDefault ? '' : `${colors.primary}-${colors.accent}`;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [previewError, setPreviewError] = useState('');
  const [busy, setBusy] = useState(false);
  const idBase = useId();

  // Redraw the preview when anything it shows changes (debounced; a newer draw wins over an older one).
  const drawSeq = useRef(0);
  useEffect(() => {
    const seq = ++drawSeq.current;
    const t = window.setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      adapter.render(stored.opts, stored.theme, 0.5, canvas).then(
        () => seq === drawSeq.current && setPreviewError(''),
        (e) => seq === drawSeq.current && setPreviewError(errorText(e)),
      );
    }, PREVIEW_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [adapter, stored.opts, stored.theme, team.number, team.name, colorsKey]);

  const setOpt = (key: string, v: unknown) => update({ opts: { ...stored.opts, [key]: v } as O });
  const confirmed = { ...stored, configured: true };

  const onCopy = () => {
    update({ configured: true });
    // no await before this call: the clipboard needs the click's user activation
    void exportCopy(adapter, confirmed);
  };
  const onSave = async () => {
    update({ configured: true });
    setBusy(true);
    let saved = false;
    try {
      saved = await exportSave(adapter, confirmed);
    } finally {
      setBusy(false);
    }
    // a canceled Save dialog or a failed save keeps the options open
    if (saved) onClose();
  };

  return (
    <Modal
      title={adapter.title}
      onClose={onClose}
      width="min(1040px, calc(100vw - 32px))"
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={onCopy} disabled={busy}>
            Copy
          </button>
          <button type="button" className="btn primary" onClick={() => void onSave()} disabled={busy}>
            Save PNG…
          </button>
        </>
      }
    >
      <div className="xp-dialog">
        <div className="form-grid xp-options">
          <span className="label">
            Mode
          </span>
          <div className="xp-field">
            <Seg ariaLabel="Mode" value={stored.theme} options={EXPORT_THEME_OPTIONS} onChange={(theme) => update({ theme })} />
          </div>

          <span className="label">
            Scale
          </span>
          <div className="xp-field">
            <Seg ariaLabel="Scale" value={stored.scale} options={EXPORT_SCALES.map((s) => ({ value: s, label: `${s}×` }))} onChange={(scale) => update({ scale })} />
          </div>

          <span className="label" id={`${idBase}-team`}>
            Team
          </span>
          <div className="xp-field xp-team" role="group" aria-labelledby={`${idBase}-team`}>
            <DraftInput
              className="input xp-team-number"
              ariaLabel="Team number"
              placeholder="Number"
              inputMode="numeric"
              value={team.number}
              onCommit={(number) => setTeam({ number })}
            />
            <DraftInput
              className="input xp-team-name"
              ariaLabel="Team name"
              placeholder="Name"
              maxLength={TEAM_NAME_MAX_LENGTH}
              value={team.name}
              onCommit={(name) => setTeam({ name })}
            />
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                onClose();
                navigate('settings', { section: 'team' });
              }}
            >
              Edit in Settings
            </button>
          </div>

          {adapter.fields.map((f) => (
            <OptionRow key={f.key} field={f} id={`${idBase}-${f.key}`} value={(stored.opts as Record<string, unknown>)[f.key]} onChange={(v) => setOpt(f.key, v)} />
          ))}
        </div>

        <div className="xp-preview-wrap">
          <span className="label xp-preview-label">Preview</span>
          <div className="xp-preview">
            <canvas ref={canvasRef} className="xp-preview-canvas" data-export-preview="1" role="img" aria-label={`Preview of ${adapter.fileName(stored.opts)}`} />
          </div>
          {previewError && (
            <p className="hint text-stop" role="status">
              The preview could not be drawn: {previewError}
            </p>
          )}
          <p className="hint">Exports use the theme colors from Settings, kept readable on the chosen mode.</p>
        </div>
      </div>
    </Modal>
  );
}

/** The mode choices (Dark, Light, Print) with their meaning in the name too ("Dark, dark background"), not only in the tooltip. */
export const EXPORT_THEME_OPTIONS = EXPORT_THEME_CHOICES.map((o) => ({
  ...o,
  label: (
    <>
      {o.label}
      <span className="sr-only">, {o.title.toLowerCase()}</span>
    </>
  ),
}));

/** One adapter option as a form row. */
function OptionRow({ field, id, value, onChange }: { field: OptionField; id: string; value: unknown; onChange(v: unknown): void }) {
  if (field.kind === 'switch') {
    return (
      <>
        <span className="label" id={id}>
          {field.label}
        </span>
        <div className="xp-field">
          <Switch checked={value === true} onChange={onChange} ariaLabel={field.label} />
        </div>
      </>
    );
  }
  if (field.kind === 'select') {
    return (
      <>
        <label className="label" htmlFor={id}>
          {field.label}
        </label>
        <select id={id} className="select xp-field" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {(field.choices ?? []).map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </>
    );
  }
  return (
    <>
      <label className="label" htmlFor={id}>
        {field.label}
      </label>
      <DraftInput id={id} className="input xp-field" value={typeof value === 'string' ? value : ''} onCommit={onChange} />
    </>
  );
}

/** A text input that commits on blur and Enter; Escape restores the saved value. */
function DraftInput({
  value,
  onCommit,
  id,
  className,
  ariaLabel,
  placeholder,
  inputMode,
  maxLength,
}: {
  value: string;
  onCommit(v: string): void;
  id?: string;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
  inputMode?: 'numeric' | 'text';
  maxLength?: number;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const inputRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const valueRef = useRef(value);
  valueRef.current = value;
  // Escape with an edit in the field restores the saved value and keeps the dialog open.  Modal closes on Escape from
  // a capture-phase window listener, so this one is added on mount (a child's effect runs before its dialog's) and
  // comes first (as ActionCombo in the label editor does).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.activeElement !== inputRef.current || draftRef.current === valueRef.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setDraft(valueRef.current);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') commit();
  };
  return (
    <input
      ref={inputRef}
      id={id}
      className={className}
      aria-label={ariaLabel}
      placeholder={placeholder}
      inputMode={inputMode}
      maxLength={maxLength}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
}
