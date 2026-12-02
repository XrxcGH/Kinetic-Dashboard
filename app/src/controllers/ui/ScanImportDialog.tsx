// "Scan TeleOp source…" (CONTROLLERS-SPEC section 6.4): scans the project's TeamCode for gamepad uses
// (source.scanControls), lists the hits grouped by OpMode with a checkbox each (all checked for the chosen OpMode), and
// imports the checked ones as unconfirmed guesses (source scan) into the map for that OpMode.  Every hit is a guess
// from the code, and the dialog says so.
import { useEffect, useId, useMemo, useState } from 'react';
import type { ControlScanHit } from '@shared/ipc';
import type { FamilyDef } from '../families.ts';
import { comboName } from '../families.ts';
import { addMapForOpMode } from '../bindingsModel.ts';
import { updateControls, chooseMapFor } from '../bindingsStore';
import { editTarget, guessText, importScanHits, replaceMap, scanGroups } from './pageModel.ts';
import { MODE_CHOICES } from './LabelEditor';
import { Modal } from '../../components/Modal';
import { Callout } from '../../components/pageKit';
import { notify } from '../../components/toast';
import { ipcErrorText, native } from '../../lib/ipc';
import { plural } from '../../lib/text';

export interface ScanImportDialogProps {
  projectDir: string;
  /** The OpMode to pick first (the running one, or the shown map's). */
  preferredOpMode: string | null;
  families: { 1: FamilyDef; 2: FamilyDef };
  robotName: string | null;
  activeOpMode: string | null;
  onClose(): void;
}

const MODE_TEXT = Object.fromEntries(MODE_CHOICES.map((m) => [m.value, m.label.toLowerCase()])) as Record<string, string>;

export function ScanImportDialog(p: ScanImportDialogProps) {
  const [hits, setHits] = useState<ControlScanHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opMode, setOpMode] = useState<string>('');
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const selectId = useId();
  const descId = useId();

  useEffect(() => {
    let live = true;
    native.source.scanControls(p.projectDir).then(
      (list) => {
        if (live) setHits(list);
      },
      (e) => {
        if (live) setError(ipcErrorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [p.projectDir]);

  const groups = useMemo(() => (hits ? scanGroups(hits, p.preferredOpMode) : []), [hits, p.preferredOpMode]);
  const group = groups.find((g) => g.opMode === opMode) ?? groups[0] ?? null;

  // a new group starts with every hit checked
  useEffect(() => {
    if (!group) return;
    if (opMode !== group.opMode) setOpMode(group.opMode);
    setChecked(new Set(group.hits.map((_, i) => i)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group?.opMode]);

  const toggle = (i: number) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });

  const doImport = () => {
    if (!group) return;
    const chosen = group.hits.filter((_, i) => checked.has(i));
    let added = 0;
    let skipped = 0;
    let target: { profileId: string; mapId: string } | null = null;
    updateControls((s) => {
      const now = Date.now();
      const t = editTarget(s, p.robotName, p.activeOpMode, null, now);
      const known = group.opMode !== 'Unknown OpMode';
      const m = known ? addMapForOpMode(t.settings, t.profileId, group.opMode, now) : { settings: t.settings, map: t.map };
      const r = importScanHits(m.map, chosen, now);
      added = r.added;
      skipped = r.skipped;
      target = { profileId: t.profileId, mapId: m.map.id };
      return { settings: r.added ? replaceMap(m.settings, t.profileId, r.map, now) : m.settings };
    });
    const tg = target as { profileId: string; mapId: string } | null;
    if (tg) chooseMapFor(tg.profileId, tg.mapId);
    notify(
      added
        ? `Added ${guessText(added)} to “${group.opMode}”.${skipped ? ` ${plural(skipped, 'control')} already had a label.` : ''} Check each one, then confirm it.`
        : 'Every checked control already has a label in this map.',
      added ? 'ok' : 'info',
    );
    p.onClose();
  };

  return (
    <Modal
      title="Scan TeleOp source"
      onClose={p.onClose}
      width={760}
      describedBy={descId}
      actions={
        <>
          <button type="button" className="btn" onClick={p.onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={!group || checked.size === 0} onClick={doImport}>
            Import {checked.size ? guessText(checked.size) : ''}
          </button>
        </>
      }
    >
      <div className="ctl-scan">
        <Callout kind="warn">
          <span id={descId}>These are guesses from your code. Check each one.</span>
        </Callout>
        {error && (
          <Callout kind="err" role="alert">
            Could not scan the project: {error}
          </Callout>
        )}
        {!hits && !error && (
          <p className="hint" role="status">
            Scanning TeamCode…
          </p>
        )}
        {hits && hits.length === 0 && (
          <p className="hint" role="status">
            No gamepad uses found in TeamCode. Blocks projects have no Java to scan; type the labels instead.
          </p>
        )}
        {group && (
          <>
            <div className="ctl-scan-pick">
              <label className="label" htmlFor={selectId}>
                OpMode
              </label>
              <select id={selectId} className="select" value={group.opMode} onChange={(e) => setOpMode(e.target.value)}>
                {groups.map((g) => (
                  <option key={g.opMode} value={g.opMode}>
                    {g.opMode} ({plural(g.hits.length, 'use')})
                  </option>
                ))}
              </select>
              <span className="ctl-scan-count" role="status">
                {checked.size} of {group.hits.length} checked
              </span>
            </div>
            <ul className="ctl-scan-list" aria-label={`Gamepad uses in ${group.opMode}`}>
              {group.hits.map((h, i) => {
                const fam = p.families[h.pad ?? 1];
                const id = `${selectId}-hit-${i}`;
                return (
                  <li key={`${h.file}:${h.line}:${i}`} className="ctl-scan-item">
                    <input id={id} type="checkbox" checked={checked.has(i)} onChange={() => toggle(i)} />
                    <label htmlFor={id} className="ctl-scan-text">
                      <span className="ctl-scan-what">
                        {h.pad ? `Gamepad ${h.pad}` : 'Gamepad not known'} · {comboName(fam, h.control, h.with)} · {h.action || 'Action not known'} ({MODE_TEXT[h.mode] ?? h.mode})
                      </span>
                      <span className="mono ctl-scan-snippet">{h.snippet}</span>
                      <span className="ctl-scan-where">
                        {h.file.split(/[\\/]/).pop()}:{h.line}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
