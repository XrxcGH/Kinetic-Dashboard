// The Bindings card of the Controllers page (CONTROLLERS-SPEC sections 4.1 item 5, 6.1 to 6.4, and 6.6): a table per
// pad (control with its physical and SDK names, action, mode, INIT only, note, and source badge; edit, confirm, and
// delete per row), the project chip (Q4), and the card actions: Add binding, Import from robot (a picker when no robot
// map matches the shown OpMode), Suggest from tunables, Scan TeleOp source… (desktop app with a project folder), and
// Export CSV, Export JSON, and Copy as Java.  Narrow cards stack each row (a container query), so nothing clips.
import { useRef, useState, type RefObject } from 'react';
import type { ControlMap, ControlProfile } from '../types';
import type { FamilyDef } from '../families.ts';
import { comboName } from '../families.ts';
import { ALL_TELEOPS } from '../bindingsModel.ts';
import { bindingsCsv, copyAsJava, profileJsonText } from '../bindingsIO.ts';
import { copyRobotLabels, robotBindings, type RobotMap, type ViewRow } from '../importRobot.ts';
import { applyTunableSuggestions } from '../importTunables.ts';
import { PROJECT_STATUS_TEXT, deleteBindingWithUndo, tunableSuggestions, updateControls, useProjectStatus, type ProjectStatus } from '../bindingsStore';
import { confirmBinding } from '../bindingsModel.ts';
import { editTarget, guessText, replaceMap, sourceBadge } from './pageModel.ts';
import { joinList } from '../text.ts';
import type { EditorTarget } from './LabelEditor';
import { MODE_CHOICES } from './LabelEditor';
import { CardHead } from '../../components/pageKit';
import { PopupMenu, useMenu, type MenuEntry } from '../../components/Menu';
import { Icon, type IconName } from '../../components/icons';
import { notify, notifyError } from '../../components/toast';
import { saveTextFile } from '../../lib/files';
import { exportFileName } from '../../lib/pngBytes';
import { isElectron } from '../../lib/ipc';
import { plural } from '../../lib/text';
import { useRobot } from '../../robot/store';

export interface BindingsCardProps {
  profile: ControlProfile | null;
  map: ControlMap | null;
  rows: readonly ViewRow[];
  /** The robot map that matches the shown OpMode, if any. */
  robot: RobotMap | null;
  robotMaps: readonly RobotMap[];
  families: { 1: FamilyDef; 2: FamilyDef };
  roles: { 1: string; 2: string };
  robotName: string | null;
  activeOpMode: string | null;
  projectDir: string;
  onEdit(t: EditorTarget): void;
  onScan(): void;
}

const CHIP: Record<Exclude<ProjectStatus, 'none'>, { badge: string; icon: IconName }> = {
  saved: { badge: 'ok', icon: 'check' },
  changed: { badge: 'warn', icon: 'alert' },
  stale: { badge: 'err', icon: 'alert' },
};

const MODE_TEXT = Object.fromEntries(MODE_CHOICES.map((m) => [m.value, m.label])) as Record<string, string>;

function savedText(path: string | null, name: string): void {
  if (!path) return;
  notify(path === 'download' ? `Downloaded ${name}` : `Saved ${path.split(/[\\/]/).pop()}`, 'ok');
}

export function BindingsCard(p: BindingsCardProps) {
  const { map, rows, families } = p;
  const project = useProjectStatus();
  const exportMenu = useMenu();
  const robotMenu = useMenu();
  const [busy, setBusy] = useState(false);
  const fields = useRobot((s) => s.tunables);
  const connected = useRobot((s) => s.status === 'connected');

  const guesses = rows.filter((r) => !r.binding.confirmed).length;
  const sub = rows.length
    ? `${plural(rows.length, 'label')}${guesses ? `, ${guessText(guesses, 'unconfirmed ')}` : ''} · ${map?.name ?? ALL_TELEOPS}`
    : `No labels yet · ${map?.name ?? ALL_TELEOPS}`;

  /** Copies a robot map's labels into the shown map (created on the first edit). */
  const importFrom = (rm: RobotMap) => {
    let added = 0;
    updateControls((s) => {
      const now = Date.now();
      const t = editTarget(s, p.robotName, p.activeOpMode, map?.id ?? null, now);
      const r = copyRobotLabels(t.map, robotBindings(rm), now);
      added = r.added;
      return { settings: r.added ? replaceMap(t.settings, t.profileId, r.map, now) : t.settings };
    });
    notify(added ? `Copied ${plural(added, 'label')} from the robot map “${rm.value.name}”` : `Every label in “${rm.value.name}” is already here`, added ? 'ok' : 'info');
  };

  const onImportRobot = (anchor: HTMLElement) => {
    if (p.robot) return importFrom(p.robot);
    if (!p.robotMaps.length) {
      notify(
        connected
          ? 'The robot does not declare any labels. Add Kinetic.controls(…) to your TeleOp, or type the labels here.'
          : 'Not connected to a robot. Connect from the top bar to import its labels.',
        'info',
      );
      return;
    }
    robotMenu.openBelow(anchor);
  };

  const onSuggest = async () => {
    const all = fields.flatMap((g) => g.fields);
    setBusy(true);
    try {
      const sugg = await tunableSuggestions(all, p.projectDir);
      if (!sugg.length) {
        notify(
          connected
            ? 'No gamepad-button tunables found. A constants enum with button names (A, B, DPAD_UP, …) gives suggestions here.'
            : 'Not connected to a robot. Suggestions come from the robot\'s tunables.',
          'info',
        );
        return;
      }
      let result = { added: [] as string[], moved: [] as string[], unchanged: [] as string[] };
      updateControls((s) => {
        const now = Date.now();
        const t = editTarget(s, p.robotName, p.activeOpMode, map?.id ?? null, now);
        const r = applyTunableSuggestions(t.map, sugg, now);
        result = r;
        return { settings: r.added.length + r.moved.length ? replaceMap(t.settings, t.profileId, r.map, now) : t.settings };
      });
      const parts = [
        result.added.length ? `${guessText(result.added.length)} added` : '',
        result.moved.length ? `${result.moved.length} updated from tunables` : '',
      ].filter(Boolean);
      notify(parts.length ? `${joinList(parts)}. Check each one, then confirm it.` : 'The tunable suggestions are already here.', parts.length ? 'ok' : 'info');
    } catch (e) {
      notifyError('Could not read the tunables', e);
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    if (!map) return;
    const name = exportFileName([p.profile?.name ?? 'Controls', map.name, 'labels'], 'csv');
    try {
      savedText(await saveTextFile(name, bindingsCsv(map, (k) => families[k]), [{ name: 'CSV', extensions: ['csv'] }], 'text/csv'), name);
    } catch (e) {
      notifyError('Could not save the CSV', e);
    }
  };
  const exportJson = async () => {
    if (!p.profile) return;
    const name = exportFileName([p.profile.name, 'controls'], 'json');
    try {
      savedText(await saveTextFile(name, profileJsonText(p.profile), [{ name: 'JSON', extensions: ['json'] }], 'application/json'), name);
    } catch (e) {
      notifyError('Could not save the JSON', e);
    }
  };
  const copyJava = async () => {
    if (!map) return;
    try {
      await navigator.clipboard.writeText(copyAsJava(map));
      notify(`Copied the Java for “${map.name}”`, 'ok');
    } catch (e) {
      notifyError('Could not copy to the clipboard', e);
    }
  };

  const exportItems: MenuEntry[] = [
    { label: 'Export CSV…', desc: 'This map, for a spreadsheet', disabled: !map, onSelect: () => void exportCsv() },
    { label: 'Export JSON…', desc: 'This profile, to share with a teammate', disabled: !p.profile, onSelect: () => void exportJson() },
    { label: 'Copy as Java', desc: 'Kinetic.controls(…) for your TeleOp', disabled: !map, onSelect: () => void copyJava() },
  ];
  const robotItems: MenuEntry[] = [
    { kind: 'title', label: 'Copy labels from' },
    ...p.robotMaps.map((rm): MenuEntry => ({ label: rm.value.name, desc: rm.value.opMode ? `OpMode ${rm.value.opMode}` : undefined, onSelect: () => importFrom(rm) })),
  ];
  const scanReason = !isElectron ? 'Only in the desktop app' : !p.projectDir ? 'Choose a project folder on the Code & Deploy page first' : null;
  const addRef = useRef<HTMLButtonElement>(null);

  return (
    <section className="panel pg-card ctl-bindings" aria-labelledby="ctl-bindings-title">
      <CardHead icon="list" title="Action labels" id="ctl-bindings-title" sub={sub}>
        {project.status !== 'none' && (
          <span className={`badge ${CHIP[project.status].badge} ctl-project-chip`} title={project.error ?? project.dir}>
            <Icon name={CHIP[project.status].icon} size={13} />
            {PROJECT_STATUS_TEXT[project.status]}
          </span>
        )}
      </CardHead>

      <div className="ctl-bind-actions">
        <button ref={addRef} type="button" className="btn small primary" onClick={() => p.onEdit({ pad: 1, control: null })}>
          <Icon name="plus" size={14} />
          Add binding
        </button>
        <button type="button" className="btn small" onClick={(e) => onImportRobot(e.currentTarget)}
          aria-haspopup={p.robot ? undefined : 'menu'}
          aria-expanded={p.robot ? undefined : !!robotMenu.at}
          title="Copy the labels the robot code declares">
          <Icon name="robot" size={14} />
          Import from robot
        </button>
        {robotMenu.at && <PopupMenu x={robotMenu.at.x} y={robotMenu.at.y} items={robotItems} onClose={robotMenu.close} label="Robot maps" minWidth={240} />}
        <button type="button" className="btn small" disabled={busy} onClick={() => void onSuggest()} title="Guesses from gamepad-button tunables">
          <Icon name="filter" size={14} />
          Suggest from tunables
        </button>
        <button type="button" className="btn small" disabled={!!scanReason} onClick={p.onScan} title={scanReason ?? 'Guesses from the gamepad uses in your TeamCode'}>
          <Icon name="search" size={14} />
          Scan TeleOp source…
        </button>
        <button type="button" className="btn small" aria-haspopup="menu" aria-expanded={!!exportMenu.at} onClick={(e) => exportMenu.openBelow(e.currentTarget)}>
          <Icon name="download" size={14} />
          Export
          <Icon name="chevron" size={13} />
        </button>
        {exportMenu.at && <PopupMenu x={exportMenu.at.x} y={exportMenu.at.y} items={exportItems} onClose={exportMenu.close} label="Export labels" minWidth={240} />}
      </div>
      {scanReason && (
        <p className="hint ctl-bind-hint">
          {isElectron ? <>Scan TeleOp source needs a project folder: choose one on the Code &amp; Deploy page.</> : 'Scan TeleOp source needs the desktop app.'}
        </p>
      )}

      {([1, 2] as const).map((k) => (
        <PadTable key={k} pad={k} role={p.roles[k]} family={families[k]} rows={rows.filter((r) => r.binding.pad === k)} profile={p.profile} map={map} onEdit={p.onEdit} addRef={addRef} />
      ))}
    </section>
  );
}

function PadTable({
  pad,
  role,
  family,
  rows,
  profile,
  map,
  onEdit,
  addRef,
}: {
  pad: 1 | 2;
  role: string;
  family: FamilyDef;
  rows: readonly ViewRow[];
  profile: ControlProfile | null;
  map: ControlMap | null;
  onEdit(t: EditorTarget): void;
  /** Add binding: where the focus goes when the last row is deleted. */
  addRef: RefObject<HTMLButtonElement | null>;
}) {
  const titleId = `ctl-bind-pad-${pad}`;
  // Each row's Edit button: the focus moves there after Confirm (that button goes away) and to a neighbor's after
  // Delete (the row goes away), so a keyboard user is never sent back to the top of the window.
  const editRefs = useRef(new Map<string, HTMLButtonElement>());
  const focusEdit = (id: string | null) => requestAnimationFrame(() => ((id ? editRefs.current.get(id) : null) ?? addRef.current)?.focus());
  const confirm = (id: string) => {
    if (!profile || !map) return;
    updateControls((s) => ({ settings: confirmBinding(s, profile.id, map.id, id, Date.now()) }));
    focusEdit(id);
  };
  const remove = (id: string) => {
    if (!profile || !map) return;
    const i = rows.findIndex((r) => r.binding.id === id);
    const next = rows[i + 1] ?? rows[i - 1];
    deleteBindingWithUndo(profile.id, map.id, id);
    focusEdit(next ? next.binding.id : null);
  };
  return (
    <div className="ctl-bind-pad">
      <h3 className="ctl-bind-pad-title" id={titleId}>
        Gamepad {pad} · {role} <span className="ctl-bind-family">({family.name})</span>
      </h3>
      {rows.length === 0 ? (
        <p className="hint ctl-bind-empty">
          No labels for gamepad {pad} yet. Pick a control on the diagram, or use Add binding.
        </p>
      ) : (
        <div className="ctl-bind-box">
          <table className="table ctl-bind-table" aria-labelledby={titleId}>
            <thead>
              <tr>
                <th scope="col">Control</th>
                <th scope="col">Action</th>
                <th scope="col">Mode</th>
                <th scope="col">INIT only</th>
                <th scope="col">Note</th>
                <th scope="col">Source</th>
                <th scope="col">
                  <span className="sr-only">Row actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const b = r.binding;
                const badge = sourceBadge(r);
                const name = comboName(family, b.control, b.with);
                const sdk = [...(b.with ?? []), b.control].join('+');
                const canChange = r.origin === 'map' && !!profile && !!map;
                return (
                  <tr key={b.id} className={b.confirmed ? '' : 'ctl-guess'}>
                    <td data-label="Control" className="ctl-bind-control">
                      <span className="ctl-bind-name">{name}</span>
                      {name !== sdk && <span className="mono ctl-bind-sdk">{sdk}</span>}
                    </td>
                    <td data-label="Action" className="ctl-bind-action">
                      {b.action}
                    </td>
                    <td data-label="Mode">{MODE_TEXT[b.mode] ?? b.mode}</td>
                    <td data-label="INIT only">{b.initOnly ? 'Yes' : 'No'}</td>
                    <td data-label="Note" className="ctl-bind-note">
                      {b.note ?? ''}
                    </td>
                    <td data-label="Source">
                      <span className={`badge ${badge.tone}`} title={badge.detail}>
                        {badge.text}
                      </span>
                      {badge.detail && <span className="sr-only">: {badge.detail}</span>}
                    </td>
                    <td className="ctl-bind-row-actions">
                      <button
                        type="button"
                        className="btn ghost small icon"
                        aria-label={`Edit ${name}: ${b.action}`}
                        title="Edit"
                        ref={(el) => {
                          if (el) editRefs.current.set(b.id, el);
                          else editRefs.current.delete(b.id);
                        }}
                        onClick={() => onEdit({ pad, control: b.control, bindingId: b.id })}
                      >
                        <Icon name="pencil" size={15} />
                      </button>
                      {canChange && !b.confirmed && (
                        <button type="button" className="btn ghost small icon" aria-label={`Confirm ${name}: ${b.action}`} title="Confirm this guess" onClick={() => confirm(b.id)}>
                          <Icon name="check" size={15} />
                        </button>
                      )}
                      {canChange && (
                        <button
                          type="button"
                          className="btn ghost small icon"
                          aria-label={`Delete ${name}: ${b.action}`}
                          title="Delete"
                          onClick={() => remove(b.id)}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
