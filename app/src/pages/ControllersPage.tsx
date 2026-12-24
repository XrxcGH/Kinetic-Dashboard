// Controllers: test controllers and label what each button does.  Header: Export PNG (the
// controller sheet) and the profile picker.  Source bar: This laptop | Robot, the map (OpMode) picker, and "Announce
// presses".  Then one card per gamepad (status, diagram, readout, "Pressed now", and the test panel), the Action
// labels card, and, for the laptop source, the list of this laptop's controllers.  The diagram always renders, idle, so
// labeling and export work with no controller and no robot.  Page state (source choice, announce, laptop picks, and
// deadzones) is remembered in localStorage `kinetic.controllers.ui`.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GAMEPAD_TOPICS } from '@shared/protocol';
import type { ControlProfile, FamilyVariant } from '../controllers/types';
import { familyFromType, resolveFamily } from '../controllers/families.ts';
import {
  ALL_TELEOPS, DEFAULT_ROLES, addMapForOpMode, addProfile, duplicateProfile, ensureProfile, newProfile, renameProfile, setActiveProfile, setPinned,
  setProfileRobot, updatePad, NAME_MAX,
} from '../controllers/bindingsModel.ts';
import { findProfileByName, importProfile, parseProfileJson, profileJsonText } from '../controllers/bindingsIO.ts';
import { profileActions, robotActions, type ActionSources } from '../controllers/actionSuggest.ts';
import { robotLabeledOpModes } from '../controllers/importRobot.ts';
import { opModeGroups } from '../lib/opModeOrder';
import {
  checkProjectFile, chooseMapFor, deleteBindingWithUndo, deleteProfileRecorded, flushControls, loadProjectCopy, saveUserBinding, updateControls,
  useActiveSelection, useControlsProjectDir, useControlsSettings, useControlsStore, useLastOpMode, useMergedView,
} from '../controllers/bindingsStore';
import { useProjectCommands } from '../controllers/projectCommands';
import { setLaptopFamilyChooser, useLaptopPadList } from '../controllers/laptopInput';
import { useGamepadMonitor } from '../controllers/robotInput';
import { controllerSheetAdapter, setControllerSheetSource, type ControllerSheetData } from '../controllers/renderSheet';
import { UI_KEY, editTarget, laptopSlots, normalizeUi, shownSource, type ControllersUi } from '../controllers/ui/pageModel.ts';
import { PadCard, type PadSource } from '../controllers/ui/PadCard';
import { SourceBar } from '../controllers/ui/SourceBar';
import { BindingsCard } from '../controllers/ui/BindingsCard';
import { LabelEditor, type EditorTarget } from '../controllers/ui/LabelEditor';
import { LaptopPadsCard } from '../controllers/ui/LaptopPadsCard';
import { ScanImportDialog } from '../controllers/ui/ScanImportDialog';
import { ProjectSaveDialog } from '../controllers/ui/ProjectSaveDialog';
import { holdsLastValues, lastValuesText } from '../robot/competition';
import { useRobot } from '../robot/store';
import { ExportPngButton } from '../components/export/ExportPngButton';
import { PopupMenu, useMenu, type MenuEntry } from '../components/Menu';
import { Modal, askConfirm, askText } from '../components/Modal';
import { Callout } from '../components/pageKit';
import { Icon } from '../components/icons';
import { notify, notifyError } from '../components/toast';
import { openTextFile, saveTextFile } from '../lib/files';
import { exportFileName } from '../lib/pngBytes';
import { isElectron } from '../lib/ipc';
import { navigate } from '../lib/nav';
import { prefersReducedMotion } from '../lib/a11y';
import { readJSON, writeJSON } from '../lib/storage';
import '../components/panelKit.css';
import '../controllers/controllers.css';

export default function ControllersPage() {
  // ---------------------------------------------------------------- remembered page state
  const [ui, setUiState] = useState<ControllersUi>(() => normalizeUi(readJSON<unknown>(UI_KEY, null)));
  const setUi = useCallback((patch: Partial<ControllersUi>) => {
    setUiState((prev) => {
      const next = { ...prev, ...patch };
      writeJSON(UI_KEY, next);
      return next;
    });
  }, []);

  // ---------------------------------------------------------------- robot and source
  const connected = useRobot((s) => s.status === 'connected');
  const replay = useRobot((s) => s.source === 'replay');
  const feature = useRobot((s) => !!s.hello?.features.gamepadMonitor);
  const oldLibrary = useRobot((s) => holdsLastValues(s.hello));
  const opModes = useRobot((s) => s.opModes);
  const type1 = useRobot((s) => s.values[GAMEPAD_TOPICS.type1]);
  const type2 = useRobot((s) => s.values[GAMEPAD_TOPICS.type2]);
  const source: PadSource = shownSource(ui.source, connected, feature);
  const { startedAt } = useGamepadMonitor(source === 'robot' && connected && feature);

  // ---------------------------------------------------------------- labels
  const settings = useControlsSettings();
  const { profile, map, robotName, activeOpMode } = useActiveSelection();
  const chosen = useControlsStore((s) => (profile ? !!s.chosenMap[profile.id] : false));
  // TeleOps in Driver Station order; with no OpMode running, the labels of the last one run (or the first labeled TeleOp)
  const teleOps = useMemo(() => opModeGroups((opModes ?? []).filter((o) => o.flavor === 'TELEOP')).flatMap((g) => g.items.map((o) => o.name)), [opModes]);
  const lastRun = useLastOpMode(robotName);
  const [robotPick, setRobotPick] = useState<string | null>(null);
  // a robot OpMode picked under Labels shows while no OpMode runs; a running OpMode (or a picked saved map) wins
  const shownPick = chosen || activeOpMode ? null : robotPick;
  const { rows, robot, robotMaps, fallback } = useMergedView(map, activeOpMode, { pick: shownPick, follow: !chosen && !shownPick, lastRun, teleOps });
  const robotOpModes = useMemo(() => {
    const labeled = robotLabeledOpModes(robotMaps);
    return [...teleOps.filter((n) => labeled.includes(n)), ...labeled.filter((n) => !teleOps.includes(n))];
  }, [robotMaps, teleOps]);
  const projectDir = useControlsProjectDir();
  const named = useProjectCommands();
  const suggestions: ActionSources = useMemo(() => ({ named, robot: robotActions(robotMaps), profile: profileActions(profile) }), [named, robotMaps, profile]);

  // ---------------------------------------------------------------- laptop pads
  const list = useLaptopPadList(source === 'laptop');
  const slots = laptopSlots(
    list.pads.map((p) => p.index),
    ui.laptop,
  );
  const padAt = (k: 1 | 2) => list.pads.find((p) => p.index === slots[k]) ?? null;

  // ---------------------------------------------------------------- families and roles
  const choice = (k: 1 | 2): FamilyVariant | 'auto' => map?.pads[k].family ?? 'auto';
  const detected = (k: 1 | 2): FamilyVariant | null =>
    source === 'laptop' ? (padAt(k)?.detection.variant ?? null) : familyFromType(typeof (k === 1 ? type1 : type2) === 'string' ? ((k === 1 ? type1 : type2) as string) : null);
  const families = { 1: resolveFamily(choice(1), detected(1)), 2: resolveFamily(choice(2), detected(2)) };
  const roles = { 1: map?.pads[1].role ?? DEFAULT_ROLES[1], 2: map?.pads[2].role ?? DEFAULT_ROLES[2] };

  // The user's family override decides whether a laptop pad's buttons[17] is the touchpad.
  const c1 = choice(1);
  const c2 = choice(2);
  useEffect(() => {
    setLaptopFamilyChooser((index, det) => (index === slots[1] && c1 !== 'auto' ? c1 : index === slots[2] && c2 !== 'auto' ? c2 : det));
    return () => setLaptopFamilyChooser(undefined);
  }, [c1, c2, slots[1], slots[2]]);

  // ---------------------------------------------------------------- project copy, save on leave, PNG sheet
  useEffect(() => {
    void loadProjectCopy(projectDir);
  }, [projectDir]);
  useEffect(() => {
    const onFocus = () => void checkProjectFile();
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      flushControls();
    };
  }, []);

  const sheet = useRef<ControllerSheetData | null>(null);
  sheet.current = {
    mapName: map?.name ?? ALL_TELEOPS,
    opMode: (shownPick && map?.opMode !== shownPick ? shownPick : map?.opMode) ?? (activeOpMode || fallback?.opMode || null),
    robotName,
    pads: {
      1: { role: roles[1], family: families[1], bindings: rows.filter((r) => r.binding.pad === 1).map((r) => r.binding) },
      2: { role: roles[2], family: families[2], bindings: rows.filter((r) => r.binding.pad === 2).map((r) => r.binding) },
    },
  };
  useEffect(() => setControllerSheetSource(() => sheet.current!), []);

  // dev only: ?fakepad=1 drives the laptop source with a fake controller (never in production builds)
  useEffect(() => {
    if (import.meta.env.DEV) {
      let undo: (() => void) | null = null;
      let live = true;
      void import('../controllers/ui/fakePad').then((m) => {
        if (live && m.wantsFakePad()) undo = m.installFakePad();
      });
      return () => {
        live = false;
        undo?.();
      };
    }
  }, []);

  // ---------------------------------------------------------------- edits
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [importing, setImporting] = useState<{ profile: ControlProfile; existing: string } | null>(null);

  const editPad = (k: 1 | 2, patch: { role?: string; family?: FamilyVariant | 'auto' }) =>
    updateControls((s) => {
      const now = Date.now();
      const t = editTarget(s, robotName, activeOpMode, map?.id ?? null, now);
      return { settings: updatePad(t.settings, t.profileId, t.map.id, k, patch, now) };
    });

  const renameRole = async (k: 1 | 2) => {
    const v = await askText({
      title: `Rename gamepad ${k}'s role`,
      label: 'Role',
      initial: roles[k],
      okLabel: 'Rename',
      validate: (x) => (x.trim() ? (x.trim().length > NAME_MAX ? `At most ${NAME_MAX} characters.` : null) : 'Type a role, such as Driver.'),
    });
    if (v != null) editPad(k, { role: v });
  };

  const onChooseMap = (id: string | null) => {
    setRobotPick(null);
    if (profile) chooseMapFor(profile.id, id);
  };
  const onPickRobot = (opMode: string) => {
    if (profile) chooseMapFor(profile.id, null);
    setRobotPick(opMode);
  };
  const onAddMap = (opMode: string) => {
    let ids: { profileId: string; mapId: string } | null = null;
    updateControls((s) => {
      const now = Date.now();
      const e = ensureProfile(s, robotName, now);
      const r = addMapForOpMode(e.settings, e.profile.id, opMode, now);
      ids = { profileId: e.profile.id, mapId: r.map.id };
      return { settings: r.settings };
    });
    const got = ids as { profileId: string; mapId: string } | null;
    if (got) {
      setRobotPick(null);
      chooseMapFor(got.profileId, got.mapId);
    }
  };

  // ---------------------------------------------------------------- profile menu
  const profileMenu = useMenu();
  const pick = (p: ControlProfile) =>
    updateControls((s) => {
      let next = setActiveProfile(s, p.id);
      // a profile for another robot only shows when it is pinned
      if (robotName && p.robotName !== robotName && s.profiles.some((x) => x.robotName === robotName)) next = setPinned(next, true);
      return { settings: next };
    });
  const newProf = async () => {
    const name = await askText({ title: 'New profile', label: 'Name', placeholder: 'My robot', okLabel: 'Create', validate: (x) => (x.trim() ? null : 'Type a name.') });
    if (name == null) return;
    updateControls((s) => ({ settings: addProfile(s, newProfile(name, Date.now(), robotName ?? undefined)) }));
  };
  const renameProf = async () => {
    if (!profile) return;
    const name = await askText({ title: 'Rename profile', label: 'Name', initial: profile.name, okLabel: 'Rename', validate: (x) => (x.trim() ? null : 'Type a name.') });
    if (name != null) updateControls((s) => ({ settings: renameProfile(s, profile.id, name, Date.now()) }));
  };
  const deleteProf = async () => {
    if (!profile) return;
    const ok = await askConfirm({
      title: `Delete the profile “${profile.name}”?`,
      message: 'Its labels are removed from this laptop, and from the project file on the next save.',
      okLabel: 'Delete',
      danger: true,
    });
    if (ok) deleteProfileRecorded(profile.id);
  };
  const importJson = async () => {
    try {
      const f = await openTextFile([{ name: 'JSON', extensions: ['json'] }]);
      if (!f) return;
      const parsed = parseProfileJson(f.text);
      if (!parsed.ok) {
        notify(parsed.error, 'err');
        return;
      }
      const existing = findProfileByName(settings, parsed.value.name);
      if (existing) setImporting({ profile: parsed.value, existing: existing.name });
      else finishImport(parsed.value, 'merge');
    } catch (e) {
      notifyError('Could not open the file', e);
    }
  };
  const finishImport = (p: ControlProfile, mode: 'merge' | 'replace') => {
    updateControls((s) => ({ settings: importProfile(s, p, mode, Date.now()) }));
    notify(`Imported the profile “${p.name}”`, 'ok');
    setImporting(null);
  };
  const exportJson = async () => {
    if (!profile) return;
    const name = exportFileName([profile.name, 'controls'], 'json');
    try {
      const path = await saveTextFile(name, profileJsonText(profile), [{ name: 'JSON', extensions: ['json'] }], 'application/json');
      if (path) notify(path === 'download' ? `Downloaded ${name}` : `Saved ${path.split(/[\\/]/).pop()}`, 'ok');
    } catch (e) {
      notifyError('Could not save the JSON', e);
    }
  };
  const saveReason = !isElectron ? 'Only in the desktop app' : !projectDir ? 'Choose a project folder on the Code & Deploy page first' : null;

  const profileItems: MenuEntry[] = [
    { kind: 'title', label: 'Profiles' },
    ...(settings.profiles.length
      ? settings.profiles.map(
          (p): MenuEntry => ({ label: p.name, text: p.name, checked: profile?.id === p.id, desc: p.robotName ? `For the robot ${p.robotName}` : undefined, onSelect: () => pick(p) }),
        )
      : [{ label: 'My robot', checked: true, desc: 'Created on your first label', disabled: true, onSelect: () => {} } as MenuEntry]),
    { kind: 'sep' },
    {
      label: 'Use this profile for every robot',
      checked: settings.pinned,
      disabled: !profile,
      onSelect: () => updateControls((s) => ({ settings: setPinned(profile ? setActiveProfile(s, profile.id) : s, !s.pinned) })),
    },
    ...(robotName && profile && profile.robotName !== robotName
      ? [{ label: `Use this profile for ${robotName}`, onSelect: () => updateControls((s) => ({ settings: setProfileRobot(s, profile.id, robotName, Date.now()) })) } as MenuEntry]
      : []),
    { kind: 'sep' },
    { label: 'New profile…', onSelect: () => void newProf() },
    { label: 'Rename…', disabled: !profile, onSelect: () => void renameProf() },
    { label: 'Duplicate', disabled: !profile, onSelect: () => profile && updateControls((s) => ({ settings: duplicateProfile(s, profile.id, Date.now()) })) },
    { label: 'Delete…', danger: true, disabled: !profile, onSelect: () => void deleteProf() },
    { kind: 'sep' },
    { label: 'Import JSON…', onSelect: () => void importJson() },
    { label: 'Export JSON…', disabled: !profile, onSelect: () => void exportJson() },
    { label: 'Save to project…', disabled: !!saveReason, desc: saveReason ?? 'controls.json in TeamCode, for git', onSelect: () => setSaveOpen(true) },
  ];

  // ---------------------------------------------------------------- render
  const reducedMotion = prefersReducedMotion();
  const deadzone = ui.deadzone[source];
  const onDeadzone = (v: number) => setUi({ deadzone: { ...ui.deadzone, [source]: v } });
  const empty =
    source === 'laptop'
      ? list.supported && list.pads.length === 0
        ? 'laptop-none'
        : null
      : !connected
        ? 'robot-off'
        : !feature && !replay
          ? 'robot-old'
          : null;

  return (
    <div className="sp-page ctl-page">
      <div className="page-header">
        <h1>Controllers</h1>
        <span className="page-sub">Test controllers and label what each button does.</span>
        <div className="toolbar ctl-toolbar">
          <button
            type="button"
            className="btn small ctl-profile-btn"
            aria-haspopup="menu"
            aria-expanded={!!profileMenu.at}
            aria-label={`Profile: ${profile?.name ?? 'My robot'}`}
            onClick={(e) => profileMenu.openBelow(e.currentTarget)}
            title="Profiles: one set of labels per robot"
          >
            <Icon name="robot" size={14} />
            <span className="ctl-profile-name">{profile?.name ?? 'My robot'}</span>
            <Icon name="chevron" size={13} className="ctl-chevron" />
          </button>
          {profileMenu.at && <PopupMenu x={profileMenu.at.x} y={profileMenu.at.y} items={profileItems} onClose={profileMenu.close} label="Profile" minWidth={280} />}
          <ExportPngButton adapter={controllerSheetAdapter} />
        </div>
      </div>

      <SourceBar
        source={source}
        onSource={(s) => setUi({ source: s })}
        replay={replay}
        maps={profile?.maps ?? []}
        map={map}
        chosen={chosen}
        activeOpMode={activeOpMode}
        teleOps={teleOps}
        onChooseMap={onChooseMap}
        onAddMap={onAddMap}
        robotOpModes={activeOpMode ? [] : robotOpModes}
        robotPick={shownPick}
        onPickRobot={onPickRobot}
        fallback={fallback}
        announce={ui.announce}
        onAnnounce={(v) => setUi({ announce: v })}
      />

      {source === 'laptop' && connected && !replay && oldLibrary && <Callout>{lastValuesText(oldLibrary)} Update the robot library.</Callout>}
      {empty === 'laptop-none' && (
        <Callout kind="info" icon="usb" className="ctl-empty">
          <strong>No controller found on this laptop.</strong> Plug one in with USB (or pair it over Bluetooth for bench testing), then press any button.
          <span className="ctl-empty-sub">Kinetic can still show and label the diagram; pick a controller type on the card.</span>
          {connected && (
            <span className="ctl-empty-actions">
              <button type="button" className="btn small" onClick={() => setUi({ source: 'robot' })}>
                Switch to {replay ? 'Replay' : 'Robot'}
              </button>
            </span>
          )}
        </Callout>
      )}
      {empty === 'robot-off' && (
        <Callout kind="info" icon="robot" className="ctl-empty">
          <strong>Not connected to a robot.</strong> Connect from the top bar, or switch to This laptop.
          <span className="ctl-empty-actions">
            <button type="button" className="btn small" onClick={() => setUi({ source: 'laptop' })}>
              Switch to This laptop
            </button>
          </span>
        </Callout>
      )}
      {empty === 'robot-old' && (
        <Callout kind="warn" className="ctl-empty">
          <strong>This robot's Kinetic library does not report gamepads.</strong> To use this test, update the library in your project (Code &amp; Deploy, <strong>Overview</strong>), then build and deploy. The diagram stays usable for
          labeling.
          <span className="ctl-empty-actions">
            <button type="button" className="btn small" onClick={() => navigate('code')}>
              Open Code &amp; Deploy
            </button>
          </span>
        </Callout>
      )}

      <div className="ctl-pads">
        <div className="ctl-pads-grid">
          {([1, 2] as const).map((k) => (
            <PadCard
              key={k}
              slot={k}
              source={source}
              role={roles[k]}
              family={families[k]}
              familyChoice={choice(k)}
              detected={detected(k)}
              bindings={rows.filter((r) => r.binding.pad === k).map((r) => r.binding)}
              laptop={{ supported: list.supported, paused: list.paused, pad: padAt(k) }}
              monitorStartedAt={startedAt}
              deadzone={deadzone}
              onDeadzone={onDeadzone}
              announce={ui.announce}
              reducedMotion={reducedMotion}
              onEdit={(control) => setEditor({ pad: k, control })}
              onFamily={(v) => editPad(k, { family: v })}
              onRenameRole={() => void renameRole(k)}
            />
          ))}
        </div>
      </div>

      <BindingsCard
        profile={profile}
        map={map}
        rows={rows}
        robot={robot}
        robotMaps={robotMaps}
        families={families}
        roles={roles}
        robotName={robotName}
        activeOpMode={activeOpMode}
        projectDir={projectDir}
        onEdit={setEditor}
        onScan={() => setScanOpen(true)}
      />

      {source === 'laptop' && <LaptopPadsCard list={list} slots={slots} onPick={(k, index) => setUi({ laptop: { ...ui.laptop, [k]: index } })} />}

      {editor && (
        <LabelEditor
          target={editor}
          families={families}
          rows={rows}
          roles={roles}
          suggestions={suggestions}
          onSave={(b) => saveUserBinding({ profileId: profile?.id, mapId: map?.id }, b, robotName, activeOpMode)}
          onDelete={(b) => profile && map && deleteBindingWithUndo(profile.id, map.id, b.id)}
          onClose={() => setEditor(null)}
        />
      )}
      {scanOpen && (
        <ScanImportDialog
          projectDir={projectDir}
          preferredOpMode={activeOpMode ?? map?.opMode ?? null}
          families={families}
          robotName={robotName}
          activeOpMode={activeOpMode}
          onClose={() => setScanOpen(false)}
        />
      )}
      {saveOpen && <ProjectSaveDialog projectDir={projectDir} onClose={() => setSaveOpen(false)} />}
      {importing && (
        <Modal
          title={`A profile named “${importing.existing}” is already here`}
          onClose={() => setImporting(null)}
          width={520}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setImporting(null)}>
                Cancel
              </button>
              <button type="button" className="btn" onClick={() => finishImport(importing.profile, 'replace')}>
                Replace
              </button>
              <button type="button" className="btn primary" onClick={() => finishImport(importing.profile, 'merge')}>
                Merge
              </button>
            </>
          }
        >
          <p className="ctl-import-text">Merge adds the imported labels to it; where both have a label for the same control, the imported one wins. Replace swaps the whole profile for the imported one.</p>
        </Modal>
      )}
    </div>
  );
}
