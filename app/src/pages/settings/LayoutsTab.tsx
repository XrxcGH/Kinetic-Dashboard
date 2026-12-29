// Settings > Layouts: named dashboard layouts and automatic tabs.
import { useEffect, useRef, useState } from 'react';
import { ipcErrorText, isElectron } from '../../lib/ipc';
import { askConfirm, askText } from '../../components/Modal';
import { notify, notifyError } from '../../components/toast';
import { fileStamp, openTextFile, saveTextFile } from '../../lib/files';
import { baseName } from '../../lib/paths';
import { focusIsLost } from '../../lib/focus';
import { shortcutLabel } from '../../lib/platform';
import { DROP_PICK_BEST_KEY, readLS, writeLS } from '../../lib/storage';
import {
  deleteLayout,
  fitLayout,
  listLayouts,
  parseLayoutJson,
  readLayoutAutoRecord,
  readNamedLayout,
  renameFailedText,
  renameLayout,
  saveLayoutAs,
  setAutoSwitch,
  storeLayout,
  switchLayout,
  takenLayoutNames,
  useLayout,
  validateLayout,
  withNewIds,
  writeLayoutAutoRecord,
} from '../../dashboard/layoutStore';
import { LoadFromRobotModal, saveLayoutToRobot } from '../../dashboard/dialogs';
import { layoutNameProblem } from '../../dashboard/layoutRev';
import { noteLayoutFrom } from '../../dashboard/widgetFactory';
import { formatWhen } from '../code/logic';
import { Card, IC, Icon, Row, Toggle } from './blocks';

export function LayoutsTab({ goDeveloper }: { goDeveloper(): void }) {
  return (
    <div className="settings-cards">
      <LayoutsCard />
      <AutoTabsCard goDeveloper={goDeveloper} />
    </div>
  );
}

function LayoutsCard() {
  const current = useLayout((s) => s.name);
  const lastSavedAt = useLayout((s) => s.lastSavedAt);
  const [list, setList] = useState<{ name: string; modified: number }[] | null>(null);
  const [robotModal, setRobotModal] = useState(false);
  const [pickBest, setPickBest] = useState(() => readLS(DROP_PICK_BEST_KEY) === '1');

  /** A layout just renamed: its row is a new one, and its Rename button takes the focus that the old row had. */
  const renamed = useRef<string | null>(null);
  const focusRenamed = (name: string) => (el: HTMLButtonElement | null) => {
    if (!el || renamed.current !== name) return;
    renamed.current = null;
    if (focusIsLost()) el.focus();
  };

  const reload = () => void listLayouts().then(setList, () => setList([]));
  useEffect(reload, [current, lastSavedAt]);

  /**
   * The name to save a layout under: `typed`, or the name of the layout that has it already (also in other capitals, which
   * Windows takes for the same file) once the person agrees to replace that one.  Null when they do not.
   */
  const nameToSave = async (typed: string): Promise<string | null> => {
    const name = typed.trim();
    const taken = await takenLayoutNames();
    const other = taken.includes(name) ? name : taken.find((n) => n.toLowerCase() === name.toLowerCase());
    if (!other || other === current) return other ?? name;
    const ok = await askConfirm({
      title: `Replace the layout "${other}"?`,
      message: 'A layout has this name already. Its tabs are replaced and cannot be brought back.',
      okLabel: 'Replace',
      danger: true,
      focusCancel: true,
    });
    return ok ? other : null;
  };

  const saveAs = async () => {
    const typed = await askText({ title: 'Save layout as', label: 'Layout name', initial: `${current} copy`, okLabel: 'Save', validate: (v) => layoutNameProblem(v) });
    const name = typed && (await nameToSave(typed));
    if (!name) return;
    // The copy keeps where its layout came from (its origin, and the generation of default tabs it was drawn by), so
    // Fit to window and the setup prompts treat it as they treat the original; without the signature, it is never
    // redrawn as the untouched default tabs.
    const from = readLayoutAutoRecord(current);
    if (from && name !== current) writeLayoutAutoRecord(name, { ...from, features: from.features.slice(), sig: null });
    await saveLayoutAs(name);
    reload();
  };

  const rename = async (old: string) => {
    const taken = await takenLayoutNames(old);
    const name = await askText({ title: `Rename "${old}"`, label: 'New name', initial: old, okLabel: 'Rename', validate: (v) => layoutNameProblem(v, taken) });
    if (!name || name.trim() === old) return;
    renamed.current = name.trim();
    try {
      await renameLayout(old, name.trim());
      notify(`Renamed to "${name.trim()}".`, 'ok');
    } catch (e) {
      renamed.current = null;
      notifyError('Rename failed', renameFailedText(old, e));
    }
    reload();
  };

  const remove = async (name: string) => {
    const ok = await askConfirm({ title: `Delete the layout "${name}"?`, message: 'The file is deleted and cannot be brought back.', okLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      const kept = await deleteLayout(name);
      if (kept) notify(`Kinetic could not read "${name}" before, so it is kept as "${kept}". Delete that one too if you do not need it.`, 'info');
      else notify(`Deleted "${name}".`, 'ok');
    } catch (e) {
      notifyError(`Could not delete "${name}"`, ipcErrorText(e));
    }
    reload();
  };

  const exportOne = async (name: string) => {
    try {
      const l = await readNamedLayout(name);
      if (!l) throw new Error('The layout could not be read.');
      const path = await saveTextFile(`kinetic-layout-${name}-${fileStamp()}.json`, JSON.stringify(l, null, 2), [{ name: 'Layout JSON', extensions: ['json'] }], 'application/json');
      if (path) notify(`Exported "${name}".`, 'ok');
    } catch (e) {
      notifyError('Export failed', e);
    }
  };

  const importOne = async () => {
    try {
      const f = await openTextFile([{ name: 'Layout JSON', extensions: ['json'] }]);
      if (!f) return;
      // Its own ids: a layout exported here shares no OpMode pick with the original.
      const layout = withNewIds(validateLayout(parseLayoutJson(f.text)));
      const base = baseName(f.name).replace(/\.json$/i, '');
      const typed = await askText({
        title: 'Add a layout from a file',
        label: 'Save it as',
        initial: base,
        okLabel: 'Add layout',
        // The next change on the dashboard would write over a file stored under the open layout's name.
        validate: (v) => layoutNameProblem(v) ?? (v.trim().toLowerCase() === current.toLowerCase() ? 'The layout in use has this name. Choose another one.' : null),
      });
      const name = typed && (await nameToSave(typed));
      if (!name) return;
      await storeLayout(name, layout);
      // From a file: the setup prompts wait until it is edited (as it shows once opened: fitLayout, like switchLayout).
      noteLayoutFrom('file', { name, layout: fitLayout(layout).layout });
      reload();
      if (await askConfirm({ title: `Use "${name}" now?`, message: 'The dashboard switches to the layout you just added.', okLabel: 'Use it' })) {
        if (await switchLayout(name)) noteLayoutFrom('file');
      }
    } catch (e) {
      notifyError('Could not add the layout', ipcErrorText(e));
    }
  };

  return (
    <Card
      id="layouts"
      title="Dashboard layouts"
      sub={`Layouts are saved automatically ${isElectron ? 'in the app data folder' : "in this browser's storage"}. Keep one per driver, robot, or event.`}
      icon={IC.grid}
      wide
    >
      <div className="table-box settings-table-box">
        <table className="table settings-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Saved</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list === null && (
              <tr>
                <td colSpan={3}>
                  <span className="spinner" /> Loading…
                </td>
              </tr>
            )}
            {list?.length === 0 && (
              <tr>
                <td colSpan={3}>
                  <div className="settings-table-empty">
                    <strong>No saved layouts yet</strong>
                    <span>Save the current dashboard under a name, or add a layout from a file.</span>
                  </div>
                </td>
              </tr>
            )}
            {list?.map((l) => (
              <tr key={l.name} className={l.name === current ? 'current' : ''}>
                <td>
                  <span className="settings-layout-name">
                    <strong className="truncate" title={l.name}>
                      {l.name}
                    </strong>
                    {l.name === current && <span className="badge info">● In use</span>}
                  </span>
                </td>
                <td className="settings-layout-date">{l.modified ? formatWhen(l.modified) : '—'}</td>
                <td>
                  <div className="settings-layout-actions">
                    <button className="btn small" disabled={l.name === current} onClick={() => void switchLayout(l.name)} aria-label={`Load ${l.name}`}>
                      Load
                    </button>
                    <button ref={focusRenamed(l.name)} className="btn small ghost" onClick={() => void rename(l.name)} aria-label={`Rename ${l.name}`}>
                      Rename
                    </button>
                    <button className="btn small ghost" onClick={() => void exportOne(l.name)} aria-label={`Export ${l.name} to a file`}>
                      Export
                    </button>
                    <button
                      className="btn small ghost settings-danger"
                      disabled={l.name === current}
                      onClick={() => void remove(l.name)}
                      aria-label={`Delete ${l.name}`}
                      title={l.name === current ? 'The layout in use cannot be deleted' : undefined}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="settings-action-groups">
        <div className="settings-action-group">
          <span className="label">On this laptop</span>
          <div className="toolbar">
            <button className="btn primary" onClick={() => void saveAs()}>
              <Icon d={IC.save} size={15} /> Save this layout as…
            </button>
            <button className="btn" onClick={() => void importOne()} title="Add a layout JSON file from this laptop to your saved layouts">
              <Icon d={IC.folder} size={15} /> Add from a file…
            </button>
          </div>
        </div>
        <div className="settings-action-group">
          <span className="label">On the robot</span>
          <div className="toolbar">
            <button className="btn" onClick={() => setRobotModal(true)} title={`Download the layout stored on the robot (${shortcutLabel('Ctrl+D')} on the Dashboard)`}>
              <Icon d={IC.download} size={15} /> Download from robot…
            </button>
            <button className="btn" onClick={() => void saveLayoutToRobot()} title="Store this layout on the robot so other laptops can download it">
              <Icon d={IC.upload} size={15} /> Upload to robot
            </button>
          </div>
        </div>
      </div>

      <div className="settings-rows">
        <Row label="Pick the card for me" hint="When I drop a topic on the dashboard, use the best-fitting card without asking.">
          <Toggle
            name="Pick the card for me"
            checked={pickBest}
            onChange={(v) => {
              setPickBest(v);
              writeLS(DROP_PICK_BEST_KEY, v ? '1' : '0');
            }}
          />
        </Row>
      </div>
      {robotModal && <LoadFromRobotModal onClose={() => setRobotModal(false)} />}
    </Card>
  );
}

function AutoTabsCard({ goDeveloper }: { goDeveloper(): void }) {
  const autoSwitch = useLayout((s) => s.autoSwitch);
  return (
    <Card
      id="autotabs"
      title="Auto tabs"
      sub="Tabs follow the robot: Autonomous OpModes open the Autonomous tab, TeleOp OpModes the TeleOp tab, and test and tuning OpModes the Testing tab. The Setup tab opens when no OpMode is running."
      icon={IC.tabs}
      wide
    >
      <div className="settings-rows">
        <Row label="Switch tabs with the robot" hint="Set a tab's mode by right-clicking it (Setup is the mode “Setup (no OpMode)”). A manual tab click while an OpMode runs pauses Auto tabs until the next OpMode starts or stops.">
          <Toggle name="Auto tabs" checked={autoSwitch} onChange={setAutoSwitch} />
        </Row>
      </div>
      <p className="hint settings-note">
        Which OpModes count as tests is decided by name patterns.{' '}
        <button className="settings-link" onClick={goDeveloper}>
          Edit the test patterns in Developer
        </button>
      </p>
    </Card>
  );
}
