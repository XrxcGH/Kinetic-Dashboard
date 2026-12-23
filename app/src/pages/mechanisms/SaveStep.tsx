// The Mechanisms wizard's Save step (MECHANISM-TOOLS-SPEC §4.2, §4.2.5, §4.10; item 7a plan A4b).  It works from the
// mechanism's stored setup, so it reads honestly before Tune exists (gains may still be the defaults).
//
// - First save: path B, one new `<Name>Mechanism.java` in a folder the student picks (default
//   TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/), shown in full first, then created with
//   native.source.createFile (exclusive: an existing file is never replaced).  Homing is chosen here: limit switch by
//   default with one, stall homing otherwise, and "zero here" only with a warning.
// - Later saves: only the values in the class's constants block, through native.source.writeTargets (the shared writer:
//   a preview first, a backup copy before the write, and a re-check that the file has not changed since the preview),
//   with native.git.status's uncommitted-changes warning.  Ownership decisions are mechanisms/ownership.ts.
// - Before an applied gain is written, it is read back from the robot (testRead); a value that changed there is shown
//   with Kinetic's and the student picks.  output.lastWritten is kept in kinetic.project.json through the Auto Builder's
//   project file (the page's saveProject), never a second writer.
// - Path A (item 11 S56): when the project folder holds the starter template's map and the mechanism matches one of its
//   sections, a "Starter template" choice writes the values into RobotConstants.Mechanisms.<Section> in place
//   (PathACard.tsx, mechanisms/templateWriter.ts).  No map, a map Kinetic cannot read, or no matching section: path B
//   and path C exactly as before, with one line saying why.
// - Then a checklist (Applied on robot, Written, Deployed) and a "Try it" card.  The browser build cannot write files:
//   it says so and offers the clipboard.  Leaving the page with applied values that are not saved asks first (the same
//   revert-then-confirm navigation guard Drive Tuning uses).
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import type { TargetEdit, TargetEditResult } from '@shared/ipc';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { Icon, type IconName } from '../../components/icons';
import { chooseProjectDir, useProjectDir } from '../../lib/appSettings';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { navigate, useNav } from '../../lib/nav';
import { listText, plural } from '../../lib/text';
import { useRobot } from '../../robot/store';
import { testGateReason, testSession } from '../../robot/testSession';
import { DEFAULT_FOLDER, constantValues, javaNumber, mechanismClassName, pathCTargetEdits, pathCValueId, type PathCWriteTarget } from '../../mechanisms/codegen';
import {
  LUT_EXPORT_NOTE,
  NEXTFTC_V2_DEV_KEY,
  PATH_C_FORM_LABELS,
  PATH_C_LIBRARIES,
  buildPathCForm,
  catalogMaxTicks,
  findMotorExMaxTicks,
  formHasMeasure,
  formHasOutput,
  formNeedsMaxTicks,
  formNumber,
  pathCCopyText,
  pathCForms,
  pathCLibraries,
  type MaxTicks,
  type PathCFormId,
  type PathCLibrary,
  type PathCMeasure,
  type PathCOutput,
} from '../../mechanisms/pathC';
import {
  addedLines,
  appliedGains,
  baseHashesOf,
  classOfFile,
  createOutcome,
  defaultHoming,
  fileMissing,
  folderOrDefault,
  folderProblem,
  gainTarget,
  gitWarning,
  leaveUnsavedMessage,
  leaveUnsavedNeedsConfirm,
  LEAVE_UNSAVED_OK,
  LEAVE_UNSAVED_TITLE,
  planCreate,
  previewRows,
  projectPath,
  readBackDecision,
  relativeToProject,
  bindingProblem,
  valueEdits,
  withBinding,
  withHoming,
  withReplaceable,
  writeOutcome,
  type CreatePlan,
  type OwnershipChoice,
  type ReadBack,
  type SaveOutput,
  type ValueRow,
} from '../../mechanisms/ownership';
import { MECHANISM_TYPE_LABELS, UNIT_NAMES, encoderMotor, isMotorType, isPositionType, type GainKey, type HomingKind, type KineticMechanism, type MechOutput } from '../../mechanisms/types';
import { validateMechanism, type Issue, type ValidateContext } from '../../mechanisms/validate';
import { readChecks, type MechanismAction, type SessionFlags } from '../../mechanisms/mechanismStore';
import {
  HUB_SCAN_MAX_FILES,
  hubGuardApplies,
  hubHitMessage,
  hubHitMotors,
  hubPidfSavedOf,
  isGuardSource,
  planHubConstants,
  robotModeHits,
  scanSourceForHub,
  sortHubHits,
  withHubPidf,
  type HubGuardHit,
  type HubPidfSaved,
} from '../../mechanisms/hubGuard';
import { readMaxSpeed, type MaxSpeedResult } from '../../tuning/burst';
import { TEMPLATE_MAP_FILE, matchSection, pathASavedOf, pathASetpointsWritten, readTemplateMap, templateCall, templateMapNotice, type TemplateMapRead } from '../../mechanisms/templateWriter';
import { Issues } from './DevicesStep';
import { PathACard } from './PathACard';
import { cardKey, useCardRun } from './TestCard';
import { parseDecimal } from '../../lib/num';

/** The motor catalog: the homing timeout uses the motor's free speed when kV is not known yet. */
const CATALOG_MOTORS = parseMotorCatalog(catalogJson).motors;

// ------------------------------------------------------------------------------------------------ session flags

/** This app session's Save-step flags per mechanism: "I deployed it", and the gains that were applied when it was saved. */
const useSaveSession = create<{ deployed: Record<string, boolean>; appliedAtSave: Record<string, GainKey[]> }>(() => ({
  deployed: {},
  appliedAtSave: {},
}));

// ------------------------------------------------------------------------------------------------ leaving the page

let removeGuard: (() => void) | null = null;

/**
 * Rule 10: asks before leaving the Mechanisms page while gains applied on the robot are not saved, for every way of
 * leaving (all go through lib/nav.ts navigate()).  As on Drive Tuning, the navigation is put back at once, then the
 * confirmation decides.  Installed once by the page; a second install replaces the first.
 */
export function installUnsavedLeaveGuard(getUnsaved: () => { name: string; gains: GainKey[] }[]): () => void {
  removeGuard?.();
  let reverting = false;
  let leaving = false;
  const unsub = useNav.subscribe((s, prev) => {
    if (reverting) return;
    if (leaving) {
      leaving = false;
      return;
    }
    const unsaved = getUnsaved();
    if (!leaveUnsavedNeedsConfirm(prev.page, s.page, unsaved.length)) return;
    const target = { page: s.page, params: s.params };
    reverting = true;
    try {
      navigate(prev.page, prev.params);
    } finally {
      reverting = false;
    }
    void askConfirm({ title: LEAVE_UNSAVED_TITLE, message: leaveUnsavedMessage(unsaved), okLabel: LEAVE_UNSAVED_OK, danger: true }).then((ok) => {
      if (!ok) return;
      leaving = true;
      navigate(target.page, target.params);
    });
  });
  removeGuard = unsub;
  return unsub;
}

// ------------------------------------------------------------------------------------------------ helpers

const errText = (e: unknown) => ipcErrorText(e);

async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify(`Copied ${what}.`, 'ok', { timeoutMs: 2500 });
  } catch {
    notify('Could not copy: the clipboard is not available here.', 'err');
  }
}

/** Path C's core form for the clipboard: the values as `public static double` lines for the team's own class. */
function valuesText(name: string, m: KineticMechanism): string {
  const lines = Object.entries(constantValues(withHoming(m))).map(([k, v]) => `public static double ${k} = ${javaNumber(v)};`);
  return [`// ${name}: values from Kinetic Mechanism Setup`, ...lines].join('\n') + '\n';
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

type Level = 'ok' | 'warn' | 'block' | 'todo';
const LEVEL_ICON: Record<Level, IconName> = { ok: 'check', warn: 'alert', block: 'stopSign', todo: 'clock' };
const LEVEL_WORD: Record<Level, string> = { ok: 'Done:', warn: 'Check:', block: 'Blocked:', todo: 'To do:' };

function Line({ level, children }: { level: Level; children: ReactNode }) {
  return (
    <li className={`mx-check-line mx-save-${level}`}>
      <span className="mx-save-line-icon" role="img" aria-label={LEVEL_WORD[level]}>
        <Icon name={LEVEL_ICON[level]} size={14} />
      </span>
      <span>{children}</span>
    </li>
  );
}

const ROW_STATUS: Record<TargetEditResult['status'], { word: string; icon: IconName; level: Level }> = {
  ok: { word: 'Changes', icon: 'pencil', level: 'ok' },
  unchanged: { word: 'Same', icon: 'check', level: 'ok' },
  yoursChanged: { word: 'You changed it', icon: 'alert', level: 'warn' },
  manual: { word: 'Type it yourself', icon: 'alert', level: 'warn' },
  reference: { word: 'Uses a constant', icon: 'alert', level: 'warn' },
  missing: { word: 'Not found', icon: 'stopSign', level: 'block' },
  stale: { word: 'Changed since the preview', icon: 'alert', level: 'warn' },
};

// ------------------------------------------------------------------------------------------------ component

export interface SaveStepProps {
  name: string;
  kinetic: KineticMechanism;
  session: SessionFlags;
  /** Validation context from the page (other mechanisms, sweeps, live devices); the Save step adds the session checks. */
  context: ValidateContext;
  /** The page's wizard dispatch (writes the change into the project). */
  dispatch: (action: MechanismAction, gesture?: string) => void;
  /** Saves kinetic.project.json alone (autobuilder/io.ts saveProject). */
  saveProject: () => Promise<boolean>;
  footer: ReactNode;
}

type Preview =
  | { kind: 'create'; plan: Extract<CreatePlan, { ok: true }>; abs: string; exists: boolean }
  | { kind: 'update'; file: string; rows: ValueRow[]; results: TargetEditResult[]; git: string | null; missingFile: boolean };

interface ReadBackRow {
  gain: GainKey;
  applied: number;
  readBack: number | null;
  decision: ReadBack;
  /** The value the student picked to write when the robot's value changed. */
  picked?: number;
}

const nowIso = () => new Date().toISOString();

export function SaveStep({ name, kinetic, session, context, dispatch, saveProject, footer }: SaveStepProps) {
  const homingId = useId();
  const m = withHoming(kinetic);
  const output = (kinetic.output ?? null) as SaveOutput | null;
  const update = !!output?.file && output.path === 'B';
  const position = isPositionType(kinetic.type);
  const motor = isMotorType(kinetic.type);
  const className = update ? classOfFile(output!.file!) : mechanismClassName(name);

  const [dirSetting] = useProjectDir();
  const projectDir = isElectron && dirSetting ? dirSetting : null;
  const [folder, setFolder] = useState<string>(DEFAULT_FOLDER);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, OwnershipChoice>>({});
  const [binds, setBinds] = useState<Record<string, string>>({});
  const [readBacks, setReadBacks] = useState<ReadBackRow[] | null>(null);
  /** Rule 9 answers this session: the robot value seen and the value picked, per gain (so a new preview does not ask again). */
  const [picks, setPicks] = useState<Partial<Record<GainKey, { robot: number; value: number }>>>({});
  const [result, setResult] = useState<{ file: string; lines: string[]; manual: { constant: string; text: string }[]; backups: string[] } | null>(null);
  const deployed = useSaveSession((s) => !!s.deployed[name]);
  const appliedAtSave = useSaveSession((s) => s.appliedAtSave[name] ?? []);
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');

  // ---------------------------------------------------------------- path A: the starter template's map (Electron, with a project)
  const [tpl, setTpl] = useState<{ dir: string; read: TemplateMapRead | null } | null>(null);
  const [pathPick, setPathPick] = useState<'A' | 'B' | null>(null);
  useEffect(() => {
    if (!projectDir) {
      setTpl(null);
      return;
    }
    let live = true;
    void (async () => {
      const abs = projectPath(projectDir, TEMPLATE_MAP_FILE);
      const text = (await native.fs.exists(abs).catch(() => false)) ? await native.fs.readText(abs).catch(() => null) : null;
      if (live) setTpl({ dir: projectDir, read: text === null ? null : readTemplateMap(text) });
    })();
    return () => {
      live = false;
    };
  }, [projectDir]);
  const tplRead = tpl && tpl.dir === projectDir ? tpl.read : null;
  // memoized: PathACard's plan (and its preview) follows this object, so a re-render of the step must not renew it
  const tplMatch = useMemo(
    () => (tplRead?.ok ? matchSection(name, { type: kinetic.type, mountedOn: kinetic.mountedOn }, tplRead) : null),
    [name, kinetic.type, kinetic.mountedOn, tplRead],
  );
  const tplNotice = tplRead ? templateMapNotice(tplRead) : null;
  /** Path A is offered: the map is read and the mechanism matches a section. */
  const offerA = !!tplMatch?.ok;
  const pathA = offerA && (pathPick ?? (update ? 'B' : 'A')) === 'A';

  // ---------------------------------------------------------------- hub velocity guard (flywheel and roller)
  const guardOn = hubGuardApplies(kinetic.type);
  const motorNames = kinetic.motors.map((x) => x.name).filter(Boolean);
  const scanKey = `${projectDir ?? ''}|${name}|${motorNames.join('|')}|${output?.file ?? ''}`;
  const [codeHits, setCodeHits] = useState<{ key: string; hits: HubGuardHit[] } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanNonce, setScanNonce] = useState(0);
  const [guardChoice, setGuardChoice] = useState<'hub' | 'kinetic'>('hub');
  const [guardConfirmed, setGuardConfirmed] = useState(false);
  const modeRun = useCardRun(cardKey(name, 'runMode'));
  const checksRun = useCardRun(cardKey(name, 'checks'));
  const maxRun = useCardRun(cardKey(name, 'ftMax'));
  const maxValues = guardOn ? maxRun?.values : undefined;
  // memoized: the card resets its preview when this changes, so a new object each render would close it at once
  const maxSpeed = useMemo(() => (maxValues ? readMaxSpeed(maxValues) : null), [maxValues]);

  // Reads the project's code for the hub's velocity control on this mechanism's motors (Electron, with a project only).
  useEffect(() => {
    if (!guardOn || !projectDir || !motorNames.length) {
      setCodeHits(null);
      return;
    }
    let live = true;
    const key = scanKey;
    const own = output?.file ? output.file.replace(/\\/g, '/').toLowerCase() : null;
    setScanning(true);
    void (async () => {
      const hits: HubGuardHit[] = [];
      try {
        const root = projectPath(projectDir, 'TeamCode/src/main');
        const files = [...(await native.fs.findFiles(root, '*.java').catch(() => [] as string[])), ...(await native.fs.findFiles(root, '*.kt').catch(() => [] as string[]))];
        let read = 0;
        for (const f of files) {
          if (!live || read >= HUB_SCAN_MAX_FILES) break;
          const rel = relativeToProject(projectDir, f) ?? f;
          if (!isGuardSource(rel) || (own && rel.replace(/\\/g, '/').toLowerCase() === own)) continue;
          read++;
          const text = await native.fs.readText(f).catch(() => '');
          hits.push(...scanSourceForHub(rel, text, motorNames));
        }
      } finally {
        if (live) {
          setCodeHits({ key, hits });
          setScanning(false);
        }
      }
    })();
    return () => {
      live = false;
    };
    // motorNames and output.file are in scanKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guardOn, scanKey, scanNonce]);

  const robotHits = guardOn
    ? robotModeHits([...(modeRun?.values ? readChecks(modeRun.values).lines : []), ...(checksRun?.values ? readChecks(checksRun.values).lines : [])], motorNames)
    : [];
  const guardHits = sortHubHits([...(codeHits?.key === scanKey ? codeHits.hits : []), ...robotHits]);
  const guardActive = guardOn && guardHits.length > 0;
  /** The Kinetic class waits until the student picks it anyway and confirms. */
  const guardBlocks = guardActive && !(guardChoice === 'kinetic' && guardConfirmed);
  /** The first read of the code has not finished: creating or writing the Kinetic class waits for it. */
  const guardPending = guardOn && !!projectDir && motorNames.length > 0 && codeHits?.key !== scanKey;

  // a different mechanism, or a new setup, starts the step over
  useEffect(() => {
    setPreview(null);
    setError(null);
    setResult(null);
    setReadBacks(null);
    setChoices({});
    setBinds({});
    setPicks({});
    setGuardChoice('hub');
    setGuardConfirmed(false);
    setPathPick(null);
  }, [name]);
  // any edit of the setup, or another project folder, makes the preview stale
  useEffect(() => {
    setPreview(null);
  }, [kinetic, projectDir]);

  // ---------------------------------------------------------------- readiness
  const checkedThisSession = session.directionsConfirmed;
  const checkedEver = checkedThisSession || !!kinetic.checkedAt;
  const issues: Issue[] = validateMechanism(name, m, {
    ...context,
    // directions and setpoint runs are shown as their own lines above (Check may have run in an earlier session)
    session: { directionsConfirmed: true, setpointsRun: kinetic.setpoints.map((s) => s.name) },
  });
  const errors = issues.filter((i) => i.level === 'error');
  const directionsBlock = motor && !checkedEver;
  const blocked = errors.length > 0 || directionsBlock;
  const plan = planCreate(name, kinetic, folder, undefined, CATALOG_MOTORS);
  const untuned = kinetic.type !== 'servo' && kinetic.gains.source === 'default';
  const applied = appliedGains(session.applied);
  const notRun = kinetic.setpoints.filter((s) => !session.setpointsRun.includes(s.name)).map((s) => s.name);
  const units = kinetic.type === 'servo' ? 'servo position' : isMotorType(kinetic.type) && !position ? `${UNIT_NAMES[kinetic.units]} per second` : UNIT_NAMES[kinetic.units];

  // ---------------------------------------------------------------- read-back (rule 9)
  async function readBack(): Promise<ReadBackRow[]> {
    const rows: ReadBackRow[] = [];
    const gate = testGateReason(useRobot.getState(), 'mechanism');
    for (const g of applied) {
      const a = session.applied[g] as number;
      let rb: unknown = null;
      if (!gate) rb = await testSession.read(gainTarget(name, g), 'mechanism').then((r) => (r.error ? null : r.readBack), () => null);
      const row: ReadBackRow = { gain: g, applied: a, readBack: typeof rb === 'number' ? rb : null, decision: readBackDecision(a, rb) };
      const p = picks[g];
      if (row.decision === 'changed' && p && p.robot === row.readBack) {
        row.decision = 'same';
        row.picked = p.value;
      }
      rows.push(row);
    }
    return rows;
  }

  // ---------------------------------------------------------------- preview
  async function previewCreate() {
    if (!projectDir) return;
    if (!plan.ok) return;
    setBusy('Preparing the preview…');
    setError(null);
    try {
      const abs = projectPath(projectDir, plan.file);
      const exists = await native.fs.exists(abs).catch(() => false);
      setReadBacks(applied.length ? await readBack() : null);
      setPreview({ kind: 'create', plan, abs, exists });
    } catch (e) {
      setError(`Could not prepare the preview: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function previewUpdate(out: MechOutput | null = output, ch: Record<string, OwnershipChoice> = choices) {
    if (!projectDir || !out?.file) return;
    setBusy('Reading your code…');
    setError(null);
    try {
      const edits = valueEdits(m, out, ch);
      const results = await native.source.writeTargets(projectDir, edits, true);
      const status = await native.git.status(projectDir, out.file).catch(() => null);
      setReadBacks(applied.length ? await readBack() : null);
      setPreview({ kind: 'update', file: out.file, rows: previewRows(edits, results), results, git: gitWarning(status, out.file), missingFile: fileMissing(results) });
    } catch (e) {
      setError(`Could not read your code: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  // ---------------------------------------------------------------- write
  /** Applies the read-back choices (rule 9) and the homing shown; returns false when a choice is still open. */
  function settleBeforeWrite(): boolean {
    if (readBacks?.some((r) => r.decision === 'changed')) {
      setError('A value changed on the robot since Kinetic applied it. Pick which one to write first.');
      return false;
    }
    if (position && !kinetic.homing && m.homing) {
      dispatch({ type: 'edit', name, patch: { homing: m.homing }, at: nowIso() });
    }
    return true;
  }

  async function finishSave(out: SaveOutput, written: string[]) {
    useSaveSession.setState((s) => ({ appliedAtSave: { ...s.appliedAtSave, [name]: applied } }));
    dispatch({ type: 'markSaved', name, output: out, at: nowIso() });
    const saved = await saveProject();
    notify(
      `${written.length ? `Wrote ${listText(written)}` : 'Your code already had these values'}${saved ? ' and saved kinetic.project.json' : '. kinetic.project.json is not saved yet: use Save at the top'}.`,
      saved ? 'ok' : 'warn',
    );
  }

  async function writeCreate() {
    if (!preview || preview.kind !== 'create' || guardBlocks || guardPending || !settleBeforeWrite()) return;
    const { plan: p, abs } = preview;
    setBusy('Creating the file…');
    setError(null);
    try {
      const res = await native.source.createFile(abs, p.text);
      const o = createOutcome(res, p.file);
      if (!o.ok) {
        setError(o.message);
        setPreview({ ...preview, exists: true });
        return;
      }
      setResult({ file: p.file, lines: [`Created ${p.file} (${addedLines(p.text).length} lines).`], manual: [], backups: [] });
      setPreview(null);
      await finishSave({ path: 'B', file: p.file, lastWritten: p.values }, [`${p.className}.java`]);
    } catch (e) {
      setError(`Could not create the file: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function writeUpdate() {
    if (!projectDir || !output?.file || !preview || preview.kind !== 'update' || guardBlocks || guardPending || !settleBeforeWrite()) return;
    // ask only when this write changes the file: a second run that finds every value already there writes nothing
    if (preview.git && preview.results.some((r) => r.status === 'ok')) {
      const ok = await askConfirm({ title: 'Write to a file with uncommitted changes?', message: preview.git, okLabel: 'Write the values' });
      if (!ok) return;
    }
    setBusy('Writing the values…');
    setError(null);
    try {
      const edits = valueEdits(m, output, choices);
      const results = await native.source.writeTargets(projectDir, edits, false, { baseHashes: baseHashesOf(preview.results) });
      const w = writeOutcome(edits, results, output.lastWritten);
      if (w.stale) {
        setError(`${classOfFile(output.file)}.java changed since the preview, so nothing was written. Look at the new preview, then write again.`);
        await previewUpdate();
        return;
      }
      const rows = previewRows(edits, results);
      const lines: string[] = [];
      if (w.written.length) lines.push(`Wrote ${listText(w.written)}.`);
      if (w.unchanged.length) lines.push(`Already the same: ${listText(w.unchanged)}.`);
      if (w.kept.length) lines.push(`Kept your values: ${listText(w.kept)}.`);
      setResult({
        file: output.file,
        lines,
        manual: rows.filter((r) => w.needsYou.includes(r.constant) && r.manualText).map((r) => ({ constant: r.constant, text: r.manualText as string })),
        backups: w.backups,
      });
      setPreview(null);
      await finishSave({ ...output, lastWritten: w.lastWritten }, w.written.length ? [`${plural(w.written.length, 'value')} in ${classOfFile(output.file)}.java`] : []);
    } catch (e) {
      setError(`Could not write the values: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  // ---------------------------------------------------------------- choices that edit the setup
  function editOutput(next: SaveOutput, reload = true) {
    dispatch({ type: 'edit', name, patch: { output: next }, at: nowIso() }, `mech:${name}:output`);
    if (reload) void previewUpdate(next);
  }

  function adoptExistingFile(file: string) {
    setPreview(null);
    editOutput({ path: 'B', file, lastWritten: {} });
  }

  async function chooseFolder() {
    if (!projectDir) return;
    const start = projectPath(projectDir, folderOrDefault(folder));
    const picked = await native.dialog.openFolder('Folder for the mechanism class', start).catch(() => null);
    if (!picked) return;
    const rel = relativeToProject(projectDir, picked);
    const problem = folderProblem(rel);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setPreview(null);
    setFolder(folderOrDefault(rel));
  }

  function pickReadBack(gain: GainKey, robot: number, value: number) {
    setPicks((p) => ({ ...p, [gain]: { robot, value } }));
    dispatch({ type: 'setGains', name, gains: { [gain]: value, source: kinetic.gains.source === 'default' ? 'tuned' : kinetic.gains.source }, at: nowIso() });
    setReadBacks((rows) => rows?.map((r) => (r.gain === gain ? { ...r, decision: 'same' as ReadBack, picked: value } : r)) ?? null);
  }

  // ---------------------------------------------------------------- render
  const canWriteFiles = isElectron && !!projectDir;
  const homingChoice = position ? (
    <fieldset className="mx-card mx-save-homing">
      <legend className="mx-card-title">How it finds zero</legend>
      <div className="mx-save-options">
        {(['limitSwitch', 'stall', 'zeroHere'] as HomingKind[]).map((h) => {
          const disabled = h === 'limitSwitch' && !kinetic.limitSwitch;
          const rec = defaultHoming(kinetic) === h;
          return (
            <label key={h} className={`mx-save-option${disabled ? ' mx-save-option-off' : ''}`}>
              <input
                type="radio"
                name={`${homingId}-homing`}
                checked={m.homing === h}
                disabled={disabled}
                onChange={() => dispatch({ type: 'edit', name, patch: { homing: h }, at: nowIso() })}
                data-mech-homing={h}
              />
              <span className="mx-save-option-text">
                <span className="mx-save-option-label">
                  {h === 'limitSwitch' ? `Limit switch${kinetic.limitSwitch ? ` (${kinetic.limitSwitch})` : ''}` : h === 'stall' ? 'Stall homing' : 'Zero here'}
                  {rec && <span className="mx-tag">{h === 'limitSwitch' ? 'Default' : 'Recommended'}</span>}
                </span>
                <span className="mx-save-option-hint">
                  {h === 'limitSwitch'
                    ? kinetic.limitSwitch
                      ? 'At each start it moves slowly until the switch reads pressed.'
                      : 'Needs a limit switch. Add one in Devices.'
                    : h === 'stall'
                      ? 'At each start it moves slowly toward its end stop until the encoder stops.'
                      : 'Trusts that it rests on its end stop every time the robot starts. If it does not, every position is off.'}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {m.homing === 'zeroHere' && (
        <p className="mx-callout mx-callout-warn">
          <Icon name="alert" size={16} />
          <span>Zero here is only safe when the {MECHANISM_TYPE_LABELS[kinetic.type].toLowerCase()} always starts on its end stop. Stall homing or a limit switch finds zero on its own.</span>
        </p>
      )}
    </fieldset>
  ) : null;

  return (
    <div className="mx-step-body mx-save" data-mech-body="save">
      <div className="mx-body-head">
        <h2 className="mx-body-title">Save</h2>
        <p className="mx-body-hint">
          {pathA && tplMatch?.ok
            ? `Kinetic writes the values of ${name} into RobotConstants.Mechanisms.${tplMatch.match.section} of the starter template, in place. You see each change first, and no other file changes.`
            : update
              ? `Kinetic updates only the values in the constants block of ${className}.java, shows each change first, and keeps a copy of the file.`
              : `Kinetic writes one new class, ${className}.java, for ${name}. You see the whole file before it is created, and an existing file is never replaced.`}
        </p>
        {tplMatch && !tplMatch.ok && (
          <p className="mx-note" data-mech-template-none>
            <Icon name="info" size={14} />
            <span>{tplMatch.reason}</span>
          </p>
        )}
        {tplRead && (!tplRead.ok || (!offerA && tplNotice)) && (
          <p className="mx-note" data-mech-template-notice>
            <Icon name="alert" size={14} />
            <span>{tplRead.ok ? tplNotice : `${tplNotice} Kinetic saves ${name} as its own class.`}</span>
          </p>
        )}
      </div>

      <section className="mx-card" aria-label="Ready to save">
        <h3 className="mx-card-title">Ready to save</h3>
        <ul className="mx-checks">
          <Line level={errors.length ? 'block' : 'ok'}>{errors.length ? `${errors.length === 1 ? 'One problem' : `${errors.length} problems`} to fix first (below).` : 'The setup is complete.'}</Line>
          {motor && (
            <Line level={checkedThisSession ? 'ok' : checkedEver ? 'warn' : 'block'}>
              {checkedThisSession
                ? 'Motor directions were checked this session.'
                : checkedEver
                  ? `Motor directions were checked ${fmtDate(kinetic.checkedAt)}, not this session. Run Check again if anything was rewired.`
                  : 'Motor directions are not checked yet. Run Check first: the code uses the directions Check confirms.'}
            </Line>
          )}
          {kinetic.type !== 'servo' && (
            <Line level={untuned ? 'warn' : 'ok'}>
              {untuned
                ? `The gains are not tuned yet (all 0). The code can be written now, but ${name} will not move under its own control until you tune it and save again.`
                : `Gains: ${kinetic.gains.source === 'tuned' ? 'tuned on the robot' : kinetic.gains.source === 'typed' ? 'typed (tune them on the robot)' : 'measured (starting points)'}.`}
            </Line>
          )}
          <Line level={kinetic.setpoints.length === 0 || notRun.length ? 'warn' : 'ok'}>
            {kinetic.setpoints.length === 0
              ? `No named ${kinetic.type === 'servo' || position ? 'positions' : 'speeds'} yet. Add them in Tune; the class still works with goTo(value).`
              : notRun.length
                ? `Not run on the robot this session: ${listText(notRun)}.`
                : `Every named ${position || kinetic.type === 'servo' ? 'position' : 'speed'} ran on the robot this session.`}
          </Line>
          {guardActive && (
            <Line level={guardBlocks ? 'block' : 'warn'}>
              {`Your code already runs ${listText(hubHitMotors(guardHits))} with the hub's velocity control. ${
                guardBlocks ? 'Pick what to save below.' : `You chose to save ${className}.java anyway.`
              }`}
            </Line>
          )}
        </ul>
        <Issues list={issues} />
      </section>

      {homingChoice}

      {offerA && tplMatch?.ok && (
        <fieldset className="mx-card mx-save-homing" data-mech-path-choice>
          <legend className="mx-card-title">Where Kinetic saves it</legend>
          <div className="mx-save-options">
            <label className="mx-save-option">
              <input type="radio" name={`${homingId}-path`} checked={pathA} onChange={() => {
                  setPathPick('A');
                  setPreview(null);
                }} data-mech-path="A" />
              <span className="mx-save-option-text">
                <span className="mx-save-option-label">
                  Starter template
                  <span className="mx-tag">Recommended</span>
                </span>
                <span className="mx-save-option-hint">Values go into RobotConstants.Mechanisms.{tplMatch.match.section}, in place.</span>
              </span>
            </label>
            <label className="mx-save-option">
              <input type="radio" name={`${homingId}-path`} checked={!pathA} onChange={() => {
                  setPathPick('B');
                  setPreview(null);
                }} data-mech-path="B" />
              <span className="mx-save-option-text">
                <span className="mx-save-option-label">{update ? `${className}.java` : `A new class, ${className}.java`}</span>
                <span className="mx-save-option-hint">{update ? 'The class Kinetic wrote before, with every value inside.' : 'Its own class with every value inside, as in any project.'}</span>
              </span>
            </label>
          </div>
        </fieldset>
      )}

      {guardActive && (
        <HubGuardCard
          name={name}
          kinetic={kinetic}
          className={className}
          hits={guardHits}
          scanning={scanning}
          choice={guardChoice}
          confirmed={guardConfirmed}
          onChoice={(c) => {
            setGuardChoice(c);
            if (c === 'hub') setGuardConfirmed(false);
          }}
          onConfirm={setGuardConfirmed}
          onRescan={() => setScanNonce((n) => n + 1)}
          projectDir={projectDir}
          canWriteFiles={canWriteFiles}
          folder={update && output?.file ? output.file.replace(/\\/g, '/').replace(/[^/]*$/, '') : folder}
          maxSpeed={maxSpeed}
          beforeWrite={async () => {
            if (!applied.length) return true;
            const rows = await readBack();
            setReadBacks(rows);
            return !rows.some((r) => r.decision === 'changed');
          }}
          onSaved={async (saved, cls) => {
            if (!output || output.path === 'C' || !output.file) {
              await finishSave(withHubPidf(output, saved) as SaveOutput, [`${cls}.java`]);
              return;
            }
            notify(`Created ${cls}.java. ${className}.java stays as it was.`, 'ok');
          }}
        />
      )}
      {guardOn && !guardActive && scanning && (
        <p className="mx-note" role="status">
          <Icon name="search" size={14} />
          <span>Reading your code for the hub&rsquo;s velocity control on {listText(motorNames)}…</span>
        </p>
      )}

      {!isElectron && (
        <div className="mx-callout mx-callout-warn mx-save-desktop" role="status">
          <Icon name="desktop" size={16} />
          <span>
            Writing to your code needs the Kinetic desktop app. Here you can copy the class and paste it into a new file named {className}.java in{' '}
            <span className="mono mx-save-path">{DEFAULT_FOLDER}</span>, or copy only the values into your own class.
          </span>
        </div>
      )}
      {isElectron && !projectDir && (
        <div className="mx-callout mx-callout-warn" role="status">
          <Icon name="folder" size={16} />
          <span>
            Choose your FTC project folder (the one with TeamCode) first, so Kinetic knows where to write. You can copy the code meanwhile.{' '}
            <button type="button" className="btn small" onClick={() => void chooseProjectDir()} disabled={!!busy}>
              <Icon name="folder" size={14} /> Choose the project folder
            </button>
          </span>
        </div>
      )}

      {canWriteFiles && !update && !pathA && (
        <section className="mx-card" aria-label="Where the class goes">
          <h3 className="mx-card-title">Where the class goes</h3>
          <p className="mx-save-file">
            <Icon name="file" size={14} />
            <span className="mono mx-save-path">{plan.ok ? plan.file : `${folderOrDefault(folder)}${className}.java`}</span>
          </p>
          <div className="mx-actions">
            <button type="button" className="btn small" onClick={() => void chooseFolder()} disabled={!!busy}>
              <Icon name="folder" size={14} /> Choose another folder
            </button>
            {folder !== DEFAULT_FOLDER && (
              <button type="button" className="btn ghost small" onClick={() => setFolder(DEFAULT_FOLDER)} disabled={!!busy}>
                <Icon name="undo" size={14} /> Use the default folder
              </button>
            )}
          </div>
        </section>
      )}
      {canWriteFiles && update && !pathA && (
        <section className="mx-card" aria-label="Saved before">
          <h3 className="mx-card-title">Saved before</h3>
          <p className="mx-save-file">
            <Icon name="file" size={14} />
            <span className="mono mx-save-path">{output!.file}</span>
          </p>
          <p className="mx-note">
            <Icon name="info" size={14} />
            <span>
              Kinetic owns {plural(Object.keys(output!.lastWritten).length, 'value')} in this class{kinetic.savedAt ? `, last written ${fmtDate(kinetic.savedAt)}` : ''}. A value you changed in your code is kept unless you pick Kinetic&rsquo;s.
            </span>
          </p>
        </section>
      )}

      {readBacks && readBacks.length > 0 && (
        <section className="mx-card" aria-label="Values applied on the robot">
          <h3 className="mx-card-title">Read back from the robot</h3>
          <ul className="mx-checks">
            {readBacks.map((r) => (
              <Line key={r.gain} level={r.decision === 'same' ? 'ok' : r.decision === 'changed' ? 'block' : 'warn'}>
                {r.picked !== undefined
                  ? `${r.gain}: Kinetic writes ${javaNumber(r.picked)}, the value you picked (the robot has ${javaNumber(r.readBack as number)}).`
                  : r.decision === 'same'
                  ? `${r.gain} on the robot is ${javaNumber(r.readBack ?? r.applied)}, as Kinetic applied it.`
                  : r.decision === 'unread'
                    ? `${r.gain} could not be read back (the robot is not ready for tests). Kinetic writes the value it applied, ${javaNumber(r.applied)}.`
                    : `${r.gain} changed on the robot: it is ${javaNumber(r.readBack as number)} now; Kinetic applied ${javaNumber(r.applied)}. Pick one to write.`}
                {r.decision === 'changed' && (
                  <span className="mx-actions mx-save-pick">
                    <button type="button" className="btn small" onClick={() => pickReadBack(r.gain, r.readBack as number, r.readBack as number)}>
                      Use the robot&rsquo;s {javaNumber(r.readBack as number)}
                    </button>
                    <button type="button" className="btn small" onClick={() => pickReadBack(r.gain, r.readBack as number, r.applied)}>
                      Use Kinetic&rsquo;s {javaNumber(r.applied)}
                    </button>
                  </span>
                )}
              </Line>
            ))}
          </ul>
        </section>
      )}

      {pathA && tplRead && tplMatch?.ok && projectDir && (
        <PathACard
          key={name}
          name={name}
          kinetic={kinetic}
          read={tplRead}
          match={tplMatch.match}
          projectDir={projectDir}
          blocked={
            blocked || guardBlocks || guardPending
              ? directionsBlock
                ? 'Run Check first: the template gets the motor directions Check confirms.'
                : errors.length
                  ? 'Fix the problems under Ready to save first.'
                  : 'Pick what to save for the hub’s velocity control first.'
              : null
          }
          beforeWrite={async () => {
            if (!applied.length) return true;
            const rows = await readBack();
            setReadBacks(rows);
            return !rows.some((r) => r.decision === 'changed');
          }}
          onWritten={async (out, written) => {
            setPreview(null);
            await finishSave(out as SaveOutput, written);
          }}
        />
      )}

      {!pathA && preview?.kind === 'create' && (
        <section className="mx-card" aria-label="New file">
          <h3 className="mx-card-title">New file: {preview.plan.className}.java</h3>
          {preview.exists ? (
            <>
              <p className="mx-callout mx-callout-warn" role="status">
                <Icon name="alert" size={16} />
                <span>{preview.plan.file} already exists. Kinetic never replaces a file. Pick another folder, or update the values in that file instead.</span>
              </p>
              <div className="mx-actions">
                <button type="button" className="btn small" onClick={() => adoptExistingFile(preview.plan.file)} disabled={!!busy}>
                  <Icon name="pencil" size={14} /> Update the values in that file
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mx-note">
                <Icon name="plus" size={14} />
                <span>
                  {addedLines(preview.plan.text).length} new lines in package {preview.plan.packageName}. Nothing else in your project changes.
                </span>
              </p>
              <pre className="mx-save-code" tabIndex={0} aria-label={`${preview.plan.className}.java`}>
                {preview.plan.text}
              </pre>
            </>
          )}
        </section>
      )}

      {!pathA && preview?.kind === 'update' && (
        <UpdatePreview
          preview={preview}
          choices={choices}
          binds={binds}
          busy={!!busy}
          onChoice={(k, c) => {
            const next = { ...choices, [k]: c };
            setChoices(next);
            void previewUpdate(output, next);
          }}
          onBindText={(k, v) => setBinds((b) => ({ ...b, [k]: v }))}
          onBind={(k) => {
            const f = (binds[k] ?? '').trim();
            const problem = bindingProblem(f);
            if (problem) {
              setError(problem);
              return;
            }
            editOutput(withBinding(output!, k, f));
          }}
          onReplace={(k, expr) => editOutput(withReplaceable(output!, k, expr))}
          onCreateAgain={() => editOutput({ path: 'B', file: null, lastWritten: {} }, false)}
        />
      )}

      {busy && (
        <p className="mx-note" role="status">
          <Icon name="clock" size={14} />
          <span>{busy}</span>
        </p>
      )}
      {error && (
        <p className="mx-note mx-note-err" role="alert">
          <Icon name="stopSign" size={14} />
          <span>{error}</span>
        </p>
      )}

      {!pathA && (
      <div className="mx-actions">
        {canWriteFiles && !preview && (
          <button
            type="button"
            className="btn primary small"
            disabled={!!busy || blocked || guardBlocks || (!update && !plan.ok)}
            onClick={() => void (update ? previewUpdate() : previewCreate())}
            data-mech-preview
          >
            <Icon name="eye" size={14} /> {update ? 'Preview the changes' : 'Preview the new file'}
          </button>
        )}
        {canWriteFiles && preview?.kind === 'create' && !preview.exists && (
          <button type="button" className="btn primary small" disabled={!!busy || blocked || guardBlocks || guardPending} onClick={() => void writeCreate()} data-mech-write>
            <Icon name="file" size={14} /> Create {preview.plan.className}.java
          </button>
        )}
        {canWriteFiles && preview?.kind === 'update' && !preview.missingFile && (
          <button
            type="button"
            className="btn primary small"
            disabled={!!busy || blocked || guardBlocks || guardPending || !preview.rows.some((r) => r.status === 'ok' || r.status === 'unchanged')}
            onClick={() => void writeUpdate()}
            data-mech-write
          >
            <Icon name="pencil" size={14} /> Write the values
          </button>
        )}
        {preview && (
          <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => setPreview(null)}>
            Cancel
          </button>
        )}
        <button type="button" className="btn small" disabled={!plan.ok || directionsBlock || guardBlocks} onClick={() => plan.ok && void copyText(plan.text, `${plan.className}.java`)} data-mech-copy>
          <Icon name="copy" size={14} /> Copy the class
        </button>
        <button type="button" className="btn small" disabled={blocked} onClick={() => void copyText(valuesText(name, kinetic), `the values of ${name}`)}>
          <Icon name="clipboard" size={14} /> Copy the values
        </button>
      </div>
      )}

      {result && (
        <section className="mx-card" aria-label="What was written" role="status">
          <h3 className="mx-card-title">Written</h3>
          <ul className="mx-checks">
            {result.lines.map((l) => (
              <Line key={l} level="ok">
                {l}
              </Line>
            ))}
            {result.backups.map((b) => (
              <Line key={b} level="ok">
                A copy of the file before the change is in <span className="mono mx-save-path">{b}</span>.
              </Line>
            ))}
            {result.manual.map((x) => (
              <Line key={x.constant} level="warn">
                {x.constant} needs you: type <span className="mono mx-save-path">{x.text}</span>
              </Line>
            ))}
          </ul>
        </section>
      )}

      {kinetic.type !== 'servo' && (
        <PathCCard
          key={name}
          name={name}
          kinetic={kinetic}
          projectDir={projectDir}
          canWriteFiles={canWriteFiles}
          beforeWrite={async () => {
            if (!applied.length) return true;
            const rows = await readBack();
            setReadBacks(rows);
            return !rows.some((r) => r.decision === 'changed');
          }}
          onWritten={async (out, written) => {
            if (!output || output.path === 'C') {
              await finishSave(out, written);
              return;
            }
            notify(written.length ? `Wrote ${listText(written)}.` : 'Your code already had these values.', 'ok');
          }}
        />
      )}

      <AfterSave name={name} kinetic={kinetic} applied={applied} appliedAtSave={appliedAtSave} deployed={deployed} connected={connected} units={units} untuned={untuned} />

      <div className="mx-actions mx-actions-end">{footer}</div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ hub velocity guard

/** The most hits the card lists (the rest are counted). */
const GUARD_SHOWN = 6;

/**
 * The warning card for a flywheel or roller whose motors the team's code already runs with the hub's velocity control
 * (mechanisms/hubGuard.ts).  Two choices: save the measured values as constants for the hub's PIDF (a new file,
 * created exclusively, after the same robot read-back as the other writes), or save the Kinetic class anyway after a
 * confirm checkbox (the Save step's own buttons wait for it).
 */
function HubGuardCard({
  name,
  kinetic,
  className,
  hits,
  scanning,
  choice,
  confirmed,
  onChoice,
  onConfirm,
  onRescan,
  projectDir,
  canWriteFiles,
  folder,
  maxSpeed,
  beforeWrite,
  onSaved,
}: {
  name: string;
  kinetic: KineticMechanism;
  className: string;
  hits: HubGuardHit[];
  scanning: boolean;
  choice: 'hub' | 'kinetic';
  confirmed: boolean;
  onChoice: (c: 'hub' | 'kinetic') => void;
  onConfirm: (v: boolean) => void;
  onRescan: () => void;
  projectDir: string | null;
  canWriteFiles: boolean;
  folder: string;
  maxSpeed: MaxSpeedResult | null;
  beforeWrite: () => Promise<boolean>;
  onSaved: (saved: HubPidfSaved, className: string) => Promise<void>;
}) {
  const id = useId();
  const motors = hubHitMotors(hits);
  const motorsText = listText(motors);
  const plan = planHubConstants(name, kinetic, folder, { maxSpeed, motors });
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const type = MECHANISM_TYPE_LABELS[kinetic.type].toLowerCase();
  const more = hits.length - GUARD_SHOWN;

  // a different file (a new setup, folder, or Max speed run) makes the shown file and the result stale; saving the file
  // changes only the output, so the result stays
  const planKey = plan.ok ? `${plan.file}|${plan.text}` : plan.errors.join(' ');
  useEffect(() => {
    setShown(false);
    setDone(null);
    setError(null);
  }, [planKey]);

  async function create() {
    if (!projectDir || !plan.ok) return;
    if (!(await beforeWrite())) {
      setError('A value changed on the robot since Kinetic applied it. Pick which one to write under Read back from the robot, then create the file.');
      return;
    }
    setBusy('Creating the file…');
    setError(null);
    try {
      const res = await native.source.createFile(projectPath(projectDir, plan.file), plan.text);
      if (!res.created) {
        setError(`${plan.className}.java already exists in that folder. Kinetic never replaces a file: rename or delete yours, or copy the values instead.`);
        return;
      }
      setDone(`Created ${plan.file} (${addedLines(plan.text).length} lines). Your velocity code did not change: use the values from there.`);
      setShown(false);
      await onSaved({ file: plan.file, values: plan.values }, plan.className);
    } catch (e) {
      setError(`Could not create the file: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mx-card mx-save-guard" aria-labelledby={`${id}-title`} data-mech-hub-guard>
      <h3 className="mx-card-title" id={`${id}-title`}>
        Your code already uses the hub&rsquo;s velocity control
      </h3>
      <ul className="mx-checks">
        {hits.slice(0, GUARD_SHOWN).map((h) => (
          <Line key={h.kind === 'code' ? `${h.motor}|${h.file}|${h.line}|${h.call}` : `${h.motor}|robot`} level="warn">
            <span className="mx-save-guard-hit">
              <span>{hubHitMessage(h, kinetic.type)}</span>
              {h.kind === 'code' && (
                <span className="mono mx-save-path" title={h.file}>
                  {h.text}
                </span>
              )}
            </span>
          </Line>
        ))}
        {more > 0 && <Line level="warn">{`${plural(more, 'more place')} in your code ${more === 1 ? 'does' : 'do'} the same.`}</Line>}
      </ul>
      <p className="mx-note">
        <Icon name="info" size={14} />
        <span>
          The hub&rsquo;s velocity loop and Kinetic&rsquo;s {type} class each set the motor&rsquo;s power, so they pull against each other. Pick one.
        </span>
      </p>

      <div className="mx-save-options" role="radiogroup" aria-label="What to save">
        <label className="mx-save-option">
          <input type="radio" name={`${id}-choice`} checked={choice === 'hub'} onChange={() => onChoice('hub')} data-mech-guard="hub" />
          <span className="mx-save-option-text">
            <span className="mx-save-option-label">
              Save the values for the hub&rsquo;s PIDF
              <span className="mx-tag">Recommended</span>
            </span>
            <span className="mx-save-option-hint">
              A small class, {plan.ok ? plan.className : 'HubPidf'}.java, with {plan.ok && plan.hub ? 'the hub’s F, P, I, and D starting values from Max speed, ' : ''}the named speeds in ticks per
              second, and Kinetic&rsquo;s measured gains with their units. Your velocity code stays as it is.
            </span>
          </span>
        </label>
        <label className="mx-save-option">
          <input type="radio" name={`${id}-choice`} checked={choice === 'kinetic'} onChange={() => onChoice('kinetic')} data-mech-guard="kinetic" />
          <span className="mx-save-option-text">
            <span className="mx-save-option-label">Save {className}.java anyway</span>
            <span className="mx-save-option-hint">
              Only if you take the hub&rsquo;s velocity control off {motorsText} first: no setVelocity, no velocity PIDF, and RUN_WITHOUT_ENCODER.
            </span>
          </span>
        </label>
      </div>

      {choice === 'kinetic' && (
        <label className="mx-check mx-save-guard-confirm">
          <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} data-mech-guard-confirm />
          <span>
            I will take the hub&rsquo;s velocity control off {motorsText} before I use {className}.
          </span>
        </label>
      )}

      {choice === 'hub' && (
        <div className="mx-save-guard-hub">
          {!plan.ok ? (
            <p className="mx-callout mx-callout-warn" role="status">
              <Icon name="alert" size={16} />
              <span>{plan.errors.join(' ')}</span>
            </p>
          ) : (
            <>
              <ul className="mx-checks">
                <Line level={plan.hub ? 'ok' : 'todo'}>
                  {plan.hub
                    ? `Hub PIDF starting values (hub units): F ${javaNumber(plan.values.HUB_F)}, P ${javaNumber(plan.values.HUB_P)}, I ${javaNumber(plan.values.HUB_I)}, D 0, from Max speed at ${javaNumber(plan.values.MAX_TICKS_PER_SECOND)} ticks/s.`
                    : 'No hub PIDF values yet: run Max speed in Tune (Flywheel tools) for the hub’s F and P starting values, then come back. Without it, the file has the speeds and gains only.'}
                </Line>
                {plan.speedsLeftOut && <Line level="warn">The named speeds are left out: set the ticks per unit in Devices to convert them to ticks per second.</Line>}
                <Line level="ok">Kinetic&rsquo;s gains go in as volts gains with their units, for reference. Kinetic does not convert them into the hub&rsquo;s units.</Line>
              </ul>
              {canWriteFiles && (
                <p className="mx-save-file">
                  <Icon name="file" size={14} />
                  <span className="mono mx-save-path">{plan.file}</span>
                </p>
              )}
              {shown && (
                <pre className="mx-save-code" tabIndex={0} aria-label={`${plan.className}.java`} data-mech-guard-code>
                  {plan.text}
                </pre>
              )}
              <div className="mx-actions">
                {canWriteFiles && !shown && (
                  <button type="button" className="btn small" onClick={() => setShown(true)} disabled={!!busy}>
                    <Icon name="eye" size={14} /> Preview {plan.className}.java
                  </button>
                )}
                {canWriteFiles && shown && (
                  <button type="button" className="btn primary small" onClick={() => void create()} disabled={!!busy} data-mech-guard-write>
                    <Icon name="file" size={14} /> Create {plan.className}.java
                  </button>
                )}
                <button type="button" className="btn small" onClick={() => void copyText(plan.text, `${plan.className}.java`)} disabled={!!busy}>
                  <Icon name="copy" size={14} /> Copy the values class
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {canWriteFiles && (
        <div className="mx-actions">
          <button type="button" className="btn ghost small" onClick={onRescan} disabled={scanning}>
            <Icon name="search" size={14} /> Read my code again
          </button>
        </div>
      )}
      {(busy || scanning) && (
        <p className="mx-note" role="status">
          <Icon name="clock" size={14} />
          <span>{busy ?? 'Reading your code…'}</span>
        </p>
      )}
      {done && (
        <p className="mx-note" role="status">
          <Icon name="check" size={14} />
          <span>{done}</span>
        </p>
      )}
      {error && (
        <p className="mx-note mx-note-err" role="alert">
          <Icon name="stopSign" size={14} />
          <span>{error}</span>
        </p>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ the update preview

function UpdatePreview({
  preview,
  choices,
  binds,
  busy,
  onChoice,
  onBindText,
  onBind,
  onReplace,
  onCreateAgain,
}: {
  preview: Extract<Preview, { kind: 'update' }>;
  choices: Record<string, OwnershipChoice>;
  binds: Record<string, string>;
  busy: boolean;
  onChoice: (constant: string, c: OwnershipChoice) => void;
  onBindText: (constant: string, text: string) => void;
  onBind: (constant: string) => void;
  onReplace: (constant: string, expr: string) => void;
  onCreateAgain: () => void;
}) {
  const id = useId();
  const cls = classOfFile(preview.file);
  if (preview.missingFile) {
    return (
      <section className="mx-card" aria-label="File not found">
        <h3 className="mx-card-title">{cls}.java was not found</h3>
        <p className="mx-callout mx-callout-warn" role="status">
          <Icon name="alert" size={16} />
          <span>
            {preview.results[0]?.error ?? `No file ${preview.file}.`} It may have been moved or renamed. Kinetic never recreates
            a file on its own: create it again (a new file, only when none is there), or bind each value to your renamed class by hand.
          </span>
        </p>
        <div className="mx-actions">
          <button type="button" className="btn small" onClick={onCreateAgain} disabled={busy}>
            <Icon name="plus" size={14} /> Create the class again
          </button>
        </div>
      </section>
    );
  }
  const shown = preview.rows.filter((r) => r.status !== 'unchanged');
  const same = preview.rows.length - shown.length;
  return (
    <section className="mx-card" aria-label={`Changes to ${cls}.java`}>
      <h3 className="mx-card-title">Changes to {cls}.java</h3>
      {preview.git && (
        <p className="mx-callout mx-callout-warn" role="status">
          <Icon name="alert" size={16} />
          <span>{preview.git}</span>
        </p>
      )}
      {shown.length === 0 && (
        <p className="mx-note">
          <Icon name="check" size={14} />
          <span>Your code already has every value. Writing records that it is saved.</span>
        </p>
      )}
      {same > 0 && shown.length > 0 && (
        <p className="mx-note">
          <Icon name="check" size={14} />
          <span>{same === 1 ? 'One value is' : `${same} values are`} already the same.</span>
        </p>
      )}
      <ul className="mx-save-rows">
        {shown.map((r) => {
          const st = ROW_STATUS[r.status];
          return (
            <li key={r.constant} className="mx-save-row">
              <div className="mx-save-row-head">
                <span className="mono mx-save-const">{r.field !== r.constant ? `${r.constant} → ${r.field}` : r.constant}</span>
                <span className={`mx-save-status mx-save-${st.level}`}>
                  <Icon name={st.icon} size={13} /> {st.word}
                </span>
              </div>
              <p className="mx-save-msg">{r.message}</p>
              {r.status === 'ok' && r.before && r.after && r.before !== r.after && (
                <div className="mx-save-diff mono" aria-label={`${r.constant}: before and after`}>
                  <span className="mx-save-del">
                    <span aria-hidden>− </span>
                    <span className="sr-only">Before: </span>
                    {r.before.trim()}
                  </span>
                  <span className="mx-save-add">
                    <span aria-hidden>+ </span>
                    <span className="sr-only">After: </span>
                    {r.after.trim()}
                  </span>
                </div>
              )}
              {r.offer === 'ownership' && (
                <div className="mx-save-options mx-save-inline" role="radiogroup" aria-label={`${r.constant}: which value to keep`}>
                  <label className="mx-check">
                    <input type="radio" name={`${id}-${r.constant}`} checked={(choices[r.constant] ?? 'keepYours') === 'keepYours'} onChange={() => onChoice(r.constant, 'keepYours')} disabled={busy} />
                    <span>Keep yours ({r.current ?? '—'})</span>
                  </label>
                  <label className="mx-check">
                    <input type="radio" name={`${id}-${r.constant}`} checked={choices[r.constant] === 'useKinetic'} onChange={() => onChoice(r.constant, 'useKinetic')} disabled={busy} />
                    <span>Use Kinetic&rsquo;s ({javaNumber(r.next)})</span>
                  </label>
                </div>
              )}
              {r.offer === 'replace' && r.current && (
                <div className="mx-actions">
                  <button type="button" className="btn small" onClick={() => onReplace(r.constant, r.current as string)} disabled={busy}>
                    Let Kinetic replace {r.current} with {javaNumber(r.next)}
                  </button>
                </div>
              )}
              {r.offer === 'rebind' && (
                <div className="mx-actions mx-save-bind">
                  <label className="mx-field">
                    <span>Field in {cls} that holds {r.constant}</span>
                    <input className="input mono" value={binds[r.constant] ?? ''} onChange={(e) => onBindText(r.constant, e.target.value)} spellCheck={false} disabled={busy} />
                  </label>
                  <button type="button" className="btn small" onClick={() => onBind(r.constant)} disabled={busy || !(binds[r.constant] ?? '').trim()}>
                    Bind
                  </button>
                </div>
              )}
              {r.manualText && r.status !== 'ok' && (
                <p className="mx-save-msg">
                  To set it by hand: <span className="mono mx-save-path">{r.manualText}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ path C (values only)

/**
 * What a path C write keeps in `output.pathC` (parseKinetic keeps unknown keys), so the card opens as it was: the
 * settings, the team's file, and the values Kinetic last wrote there (rule 3, by pathCValueId).  The file stays out of
 * `output.file` on purpose: that key means a class Kinetic generated (the Try it card and the removal notice tell the
 * student to call or delete it), and a path C file is the team's own class.
 */
interface PathCSaved {
  library?: PathCLibrary;
  form?: PathCFormId;
  output?: PathCOutput;
  measure?: PathCMeasure;
  maxTicks?: MaxTicks | null;
  className?: string;
  variable?: string;
  method?: string;
  file?: string;
  lastWritten?: Record<string, number>;
}

/** The path C settings of a mechanism's output (path C only), with the file and lastWritten checked. */
function pathCSavedOf(output: MechOutput | null | undefined): PathCSaved {
  const raw = output?.path === 'C' ? (output as SaveOutput & { pathC?: unknown }).pathC : null;
  if (!raw || typeof raw !== 'object') return {};
  const saved = { ...(raw as PathCSaved) };
  if (typeof saved.file !== 'string' || !saved.file) delete saved.file;
  const lw: Record<string, number> = {};
  if (saved.lastWritten && typeof saved.lastWritten === 'object') {
    for (const [k, v] of Object.entries(saved.lastWritten)) if (typeof v === 'number' && Number.isFinite(v)) lw[k] = v;
  }
  saved.lastWritten = lw;
  return saved;
}

type PathCPreview = { edits: TargetEdit[]; results: TargetEditResult[]; git: string | null; file: string };

const JAVA_NAME = /^[A-Za-z_$][\w$]*$/;

/** The class a .java or .kt file holds by default: its name without the extension. */
const classOfSource = (file: string): string => classOfFile(file).replace(/\.kt$/i, '');

/** True when the developer override shows the unverified NextFTC v2 form (off unless set; MECH T34's gate). */
function nextFtcOverride(): boolean {
  try {
    return globalThis.localStorage?.getItem(NEXTFTC_V2_DEV_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Path C (MECHANISM-TOOLS-SPEC §4.2.3, T34): the mechanism's values in the form the team's own code uses.  A library
 * and form picker, the units each form expects, the conversions (ArmFeedforward in radians, the Motor coefficients
 * through the MotorEx's max ticks/s), a sample line with a copy button, and a write into the team's file through the
 * shared writer (codegen.ts pathCTargetEdits): a preview first, the read-back from the robot, a backup copy, and a
 * re-check that the file did not change since the preview.
 */
function PathCCard({
  name,
  kinetic,
  projectDir,
  canWriteFiles,
  beforeWrite,
  onWritten,
}: {
  name: string;
  kinetic: KineticMechanism;
  projectDir: string | null;
  canWriteFiles: boolean;
  beforeWrite: () => Promise<boolean>;
  onWritten: (out: SaveOutput, written: string[]) => Promise<void>;
}) {
  const id = useId();
  const saved = pathCSavedOf(kinetic.output);
  // only libraries with a form for this mechanism (NextFTC has none for a flywheel), so the picker never empties the card
  const libraries = pathCLibraries(nextFtcOverride()).filter((l) => pathCForms(kinetic, l).length > 0);
  const [libraryPick, setLibrary] = useState<PathCLibrary>(saved.library ?? 'solverslib');
  const library: PathCLibrary = libraries.includes(libraryPick) ? libraryPick : libraries[0] ?? 'solverslib';
  const forms = pathCForms(kinetic, library);
  const [formPick, setFormPick] = useState<PathCFormId | null>(saved.form ?? null);
  const formId: PathCFormId | null = formPick && forms.includes(formPick) ? formPick : forms[0] ?? null;
  const [outputUnit, setOutputUnit] = useState<PathCOutput>(saved.output ?? 'power');
  const [measure, setMeasure] = useState<PathCMeasure>(saved.measure ?? 'ticks');
  const catalog = catalogMaxTicks(kinetic, CATALOG_MOTORS);
  const [maxTicks, setMaxTicks] = useState<MaxTicks | null>(saved.maxTicks ?? catalog);
  const [maxText, setMaxText] = useState<string>(maxTicks ? formNumber(maxTicks.value) : '');
  const [file, setFile] = useState<string>(saved.file ?? '');
  const [className, setClassName] = useState<string>(saved.className ?? (saved.file ? classOfSource(saved.file) : ''));
  const [variable, setVariable] = useState<string>(saved.variable ?? '');
  const [method, setMethod] = useState<string>(saved.method ?? '');
  const [preview, setPreview] = useState<PathCPreview | null>(null);
  const [useKinetic, setUseKinetic] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<string | null>(null);
  const [done, setDone] = useState<{ lines: string[]; backups: string[]; manual: { id: string; text: string }[] } | null>(null);

  // any change of the form, its values, or the target makes the preview stale
  useEffect(() => {
    setPreview(null);
  }, [kinetic, library, formId, outputUnit, measure, maxTicks, file, className, variable, method]);
  // a "use Kinetic's" choice belongs to one form in one place; the write's result stays until the next preview
  useEffect(() => {
    setUseKinetic({});
    setDone(null);
  }, [library, formId, file, className, variable, method]);

  if (!formId) return null;
  const form = buildPathCForm(formId, kinetic, {
    library,
    output: outputUnit,
    measure,
    maxTicksPerSecond: maxTicks?.value ?? null,
    variable: variable.trim() || undefined,
  });
  const lib = PATH_C_LIBRARIES[library];
  const measureUnit = kinetic.units === 'ticks' ? null : UNIT_NAMES[kinetic.units];
  /** The Motor forms: setters called on a motor variable (no holder, so no method). */
  const setters = form.calls[0]?.kind === 'setter';
  const gainName = (g: string) => (g === 'kF' ? (isMotorType(kinetic.type) && !isPositionType(kinetic.type) ? 'kV' : 'None (0)') : g);

  function typeMax(text: string) {
    setMaxText(text);
    const v = parseDecimal(text);
    setFound(null);
    if (text.trim() === '') setMaxTicks(catalog);
    else if (Number.isFinite(v) && v > 0) setMaxTicks({ value: v, source: 'typed', from: 'typed' });
    else setMaxTicks(null);
  }

  async function readMaxFromCode() {
    if (!projectDir) return;
    const motorNames = kinetic.motors.map((x) => x.name).filter(Boolean);
    if (!motorNames.length) {
      setFound('Add the motors in Devices first, so Kinetic knows which MotorEx to look for.');
      return;
    }
    setBusy('Reading your code…');
    setError(null);
    try {
      const root = projectPath(projectDir, 'TeamCode/src/main');
      const files = [...(await native.fs.findFiles(root, '*.java').catch(() => [])), ...(await native.fs.findFiles(root, '*.kt').catch(() => []))];
      const lead = encoderMotor(kinetic)?.name ?? motorNames[0];
      let best: { value: number; how: string; file: string; line: number; name: string } | null = null;
      for (const f of files.slice(0, 500)) {
        const text = await native.fs.readText(f).catch(() => '');
        if (!text.includes('Motor')) continue;
        for (const hit of findMotorExMaxTicks(text)) {
          if (!motorNames.includes(hit.name)) continue;
          const rel = relativeToProject(projectDir, f) ?? f;
          if (!best || (hit.name === lead && best.name !== lead)) best = { ...hit, file: rel };
        }
        if (best?.name === lead) break;
      }
      if (!best) {
        setFound(`No MotorEx built with a preset or a CPR and RPM was found for ${listText(motorNames.map((n) => `"${n}"`), 'or')}. Type the max ticks/s instead.`);
        return;
      }
      const v = best.value;
      setMaxTicks({ value: v, source: 'code', from: `${best.how} in ${best.file}, line ${best.line}` });
      setMaxText(formNumber(v));
      setFound(null);
    } catch (e) {
      setError(`Could not read your code: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function chooseFile() {
    if (!projectDir) return;
    const picked = await native.dialog.openFile('Your class with the form', [{ name: 'Java or Kotlin', extensions: ['java', 'kt'] }]).catch(() => null);
    if (!picked) return;
    const rel = relativeToProject(projectDir, picked);
    if (!rel) {
      setError('Pick a file inside your project folder.');
      return;
    }
    setError(null);
    setFile(rel);
    if (!className.trim()) setClassName(classOfSource(rel));
  }

  function targetProblem(): string | null {
    const f = file.trim();
    if (!/\.(java|kt)$/i.test(f)) return 'Choose the .java or .kt file that holds the form.';
    const chain = className.trim().split('.');
    if (!chain.every((c) => JAVA_NAME.test(c))) return 'Type the class name (Outer.Inner for a nested class).';
    if (!JAVA_NAME.test(variable.trim())) return setters ? 'Type the name of the motor variable the setters are called on.' : 'Type the name of the variable that holds it.';
    if (!setters && method.trim() && !JAVA_NAME.test(method.trim())) return 'The method name must be a Java name, or leave it empty.';
    return null;
  }

  const target = (): PathCWriteTarget => ({ file: file.trim(), classChain: className.trim().split('.'), variable: variable.trim(), method: (!setters && method.trim()) || undefined });
  const lastWritten = (): Record<string, number> => (saved.file === file.trim() ? saved.lastWritten ?? {} : {});
  /** A preview row's name as the team's code reads it ("SimpleMotorFeedforward: kS"), not the stored id ("simpleFF.kS"). */
  const argLabel = (valueId: string | undefined): string => {
    for (const c of form.calls) for (const a of c.args) if (pathCValueId(form, a.name) === valueId) return `${c.name}: ${a.name}`;
    return valueId ?? '';
  };
  const editsFor = (choice: Record<string, boolean>): TargetEdit[] =>
    pathCTargetEdits(form, target(), lastWritten()).map((e) => (choice[e.id ?? ''] ? { ...e, ownership: 'useKinetic' as const } : e));

  async function previewWrite(choice: Record<string, boolean> = useKinetic) {
    if (!projectDir) return;
    const problem = targetProblem();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy('Reading your code…');
    setError(null);
    setDone(null);
    try {
      const edits = editsFor(choice);
      const results = await native.source.writeTargets(projectDir, edits, true);
      const status = await native.git.status(projectDir, target().file).catch(() => null);
      setPreview({ edits, results, git: gitWarning(status, target().file), file: target().file });
    } catch (e) {
      setError(`Could not read your code: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function write() {
    if (!projectDir || !preview) return;
    if (!(await beforeWrite())) {
      setError('A value changed on the robot since Kinetic applied it. Pick which one to write under Read back from the robot, then preview again.');
      return;
    }
    if (preview.git && preview.results.some((r) => r.status === 'ok')) {
      const ok = await askConfirm({ title: 'Write to a file with uncommitted changes?', message: preview.git, okLabel: 'Write the values' });
      if (!ok) return;
    }
    setBusy('Writing the values…');
    setError(null);
    try {
      const edits = editsFor(useKinetic);
      const results = await native.source.writeTargets(projectDir, edits, false, { baseHashes: baseHashesOf(preview.results) });
      const w = writeOutcome(edits, results, lastWritten());
      if (w.stale) {
        setError(`${preview.file} changed since the preview, so nothing was written. Look at the new preview, then write again.`);
        await previewWrite();
        return;
      }
      setPreview({ ...preview, edits, results });
      const base = preview.file.split('/').pop() ?? preview.file;
      const lines = [
        w.written.length ? `Wrote ${plural(w.written.length, 'value')} in ${base}.` : `${base} already had these values.`,
        ...(w.kept.length ? [`Kept your ${listText(w.kept)}.`] : []),
      ];
      const manual = edits.flatMap((e, i) => {
        const r = results.find((x) => x.id === e.id) ?? results[i];
        return e.id && r?.manualText && w.needsYou.includes(e.id) ? [{ id: e.id, text: r.manualText }] : [];
      });
      setDone({ lines, backups: w.backups, manual });
      const keep: PathCSaved = {
        library,
        form: formId ?? undefined,
        output: outputUnit,
        measure,
        maxTicks,
        className: className.trim(),
        variable: variable.trim(),
        method: (!setters && method.trim()) || undefined,
        file: preview.file,
        lastWritten: w.lastWritten,
      };
      // a hub PIDF values file saved before (the hub velocity guard) stays on the Written line
      const hubPidf = hubPidfSavedOf(kinetic.output);
      const next = { path: 'C', file: null, lastWritten: {}, pathC: keep, ...(hubPidf ? { hubPidf } : {}) } as SaveOutput;
      await onWritten(next, w.written.length ? [`${plural(w.written.length, 'value')} in ${preview.file.split('/').pop()}`] : []);
    } catch (e) {
      setError(`Could not write the values: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  const sourceLine = !maxTicks
    ? 'No max ticks/s yet: type it, or read it from your code.'
    : maxTicks.source === 'typed'
      ? `Using ${formNumber(maxTicks.value)} ticks/s, as you typed it.`
      : maxTicks.source === 'code'
        ? `Using ${formNumber(maxTicks.value)} ticks/s from your code: ${maxTicks.from}.`
        : `Using ${formNumber(maxTicks.value)} ticks/s, the catalog default for ${maxTicks.from}. Check it against your MotorEx: its preset or CPR and RPM win.`;

  return (
    <section className="mx-card mx-pathc" aria-labelledby={`${id}-title`} data-mech-pathc>
      <h3 className="mx-card-title" id={`${id}-title`}>
        Values only, in your library&rsquo;s form
      </h3>
      <p className="mx-body-hint">
        For teams with their own mechanism code. Kinetic writes numbers only, in the form your code already uses. For @KineticTunable fields, use Copy the values above.
      </p>
      <div className="mx-form-grid">
        <label className="mx-field">
          <span>Library</span>
          <select className="select small" value={library} onChange={(e) => setLibrary(e.target.value as PathCLibrary)} disabled={!!busy} data-pathc-library>
            {libraries.map((l) => (
              <option key={l} value={l}>
                {PATH_C_LIBRARIES[l].label}
              </option>
            ))}
          </select>
        </label>
        <label className="mx-field">
          <span>Form</span>
          <select className="select small" value={formId} onChange={(e) => setFormPick(e.target.value as PathCFormId)} disabled={!!busy} data-pathc-form>
            {forms.map((f) => (
              <option key={f} value={f}>
                {PATH_C_FORM_LABELS[f]}
              </option>
            ))}
          </select>
        </label>
        {formHasOutput(formId) && (
          <label className="mx-field">
            <span>Values in</span>
            <select className="select small" value={outputUnit} onChange={(e) => setOutputUnit(e.target.value as PathCOutput)} disabled={!!busy} data-pathc-output>
              <option value="power">Motor power (at 12 V)</option>
              <option value="volts">Volts</option>
            </select>
          </label>
        )}
        {formHasMeasure(formId) && measureUnit && (
          <label className="mx-field">
            <span>Position your code passes</span>
            <select className="select small" value={measure} onChange={(e) => setMeasure(e.target.value as PathCMeasure)} disabled={!!busy} data-pathc-measure>
              <option value="ticks">Encoder ticks</option>
              <option value="units">{measureUnit.charAt(0).toUpperCase() + measureUnit.slice(1)}</option>
            </select>
          </label>
        )}
        {formNeedsMaxTicks(formId) && (
          <label className="mx-field">
            <span>Max ticks/s of your MotorEx</span>
            <input className="input mono" inputMode="decimal" value={maxText} onChange={(e) => typeMax(e.target.value)} spellCheck={false} disabled={!!busy} data-pathc-maxtps />
          </label>
        )}
      </div>
      {lib.note && library !== 'ftclib' && (
        <p className="mx-note">
          <Icon name="alert" size={14} />
          <span>{lib.note}</span>
        </p>
      )}
      {formNeedsMaxTicks(formId) && (
        <div className="mx-pathc-max">
          <p className="mx-note" role="status">
            <Icon name={maxTicks ? 'info' : 'alert'} size={14} />
            <span>{sourceLine}</span>
          </p>
          {canWriteFiles && (
            <div className="mx-actions">
              <button type="button" className="btn small" onClick={() => void readMaxFromCode()} disabled={!!busy} data-pathc-read>
                <Icon name="search" size={14} /> Read it from my code
              </button>
            </div>
          )}
          {found && (
            <p className="mx-note">
              <Icon name="info" size={14} />
              <span>{found}</span>
            </p>
          )}
        </div>
      )}

      <p className="mx-pathc-sig">
        <span className="mono">{form.signature}</span>
        <span className="mx-pathc-units">{form.unitsLabel}</span>
      </p>
      <div className="mx-table-wrap" tabIndex={0} role="region" aria-label={`${form.label}: values`}>
        <table className="mx-table" data-pathc-args>
          <thead>
            <tr>
              <th scope="col">Argument</th>
              <th scope="col">Kinetic gain</th>
              <th scope="col">Value</th>
              <th scope="col">Units</th>
            </tr>
          </thead>
          <tbody>
            {form.calls.flatMap((c) =>
              c.args.map((a) => (
                <tr key={`${c.name}.${a.name}`}>
                  <th scope="row" className="mono">
                    {form.calls.length > 1 ? `${c.name}: ${a.name}` : a.name}
                  </th>
                  <td className="mono">{gainName(a.gain)}</td>
                  <td className="mono">{a.value == null ? '—' : a.omitted ? `${formNumber(a.value)} (left out)` : formNumber(a.value)}</td>
                  <td className="mono">{a.units}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
      <pre className="mx-save-code" tabIndex={0} aria-label={`${form.label}: sample line`} data-pathc-sample>
        {form.sample}
      </pre>
      {form.problems.map((p) => (
        <p key={p} className="mx-callout mx-callout-warn" role="status">
          <Icon name="alert" size={16} />
          <span>{p}</span>
        </p>
      ))}
      <ul className="mx-pathc-notes">
        <li className="mx-note">
          <Icon name="info" size={14} />
          <span>{form.conversion}</span>
        </li>
        {form.notes.map((n) => (
          <li key={n} className="mx-note">
            <Icon name="info" size={14} />
            <span>{n}</span>
          </li>
        ))}
        {kinetic.type === 'flywheel' && library !== 'nextftc' && (
          <li className="mx-note">
            <Icon name="info" size={14} />
            <span>{LUT_EXPORT_NOTE}</span>
          </li>
        )}
      </ul>
      <div className="mx-actions">
        <button type="button" className="btn small" onClick={() => void copyText(pathCCopyText(name, form), `the ${form.label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())} line`)} data-pathc-copy>
          <Icon name="copy" size={14} /> Copy the line
        </button>
      </div>

      {canWriteFiles && !form.unverified && (
        <fieldset className="mx-pathc-write">
          <legend className="mx-pathc-legend">Write it into your code</legend>
          <div className="mx-form-grid">
            <label className="mx-field mx-field-wide">
              <span>File (in your project folder)</span>
              <input className="input mono" value={file} onChange={(e) => setFile(e.target.value)} spellCheck={false} disabled={!!busy} placeholder="TeamCode/src/main/java/…/Shooter.java" data-pathc-file />
            </label>
            <label className="mx-field">
              <span>Class</span>
              <input className="input mono" value={className} onChange={(e) => setClassName(e.target.value)} spellCheck={false} disabled={!!busy} />
            </label>
            <label className="mx-field">
              <span>{setters ? 'Motor variable' : 'Variable that holds it'}</span>
              <input className="input mono" value={variable} onChange={(e) => setVariable(e.target.value)} spellCheck={false} disabled={!!busy} />
            </label>
            {!setters && (
              <label className="mx-field">
                <span>Assigned in method (optional)</span>
                <input className="input mono" value={method} onChange={(e) => setMethod(e.target.value)} spellCheck={false} disabled={!!busy} />
              </label>
            )}
          </div>
          <div className="mx-actions">
            <button type="button" className="btn small" onClick={() => void chooseFile()} disabled={!!busy}>
              <Icon name="file" size={14} /> Choose the file
            </button>
            <button type="button" className="btn small" onClick={() => void previewWrite()} disabled={!!busy || form.problems.length > 0} data-pathc-preview>
              <Icon name="eye" size={14} /> Preview the changes
            </button>
            {preview && (
              <button
                type="button"
                className="btn primary small"
                onClick={() => void write()}
                disabled={!!busy || !preview.results.some((r) => r.status === 'ok' || r.status === 'unchanged')}
                data-pathc-write
              >
                <Icon name="pencil" size={14} /> Write the values
              </button>
            )}
          </div>
          {preview && (
            <>
              {preview.git && (
                <p className="mx-callout mx-callout-warn" role="status">
                  <Icon name="alert" size={16} />
                  <span>{preview.git}</span>
                </p>
              )}
              <ul className="mx-save-rows" aria-label={`Changes to ${preview.file.split('/').pop()}`}>
                {preview.edits.map((e, i) => {
                  const r = preview.results.find((x) => x.id === e.id) ?? preview.results[i];
                  const st = ROW_STATUS[r?.status ?? 'missing'];
                  return (
                    <li key={e.id ?? i} className="mx-save-row">
                      <div className="mx-save-row-head">
                        <span className="mono mx-save-const">{argLabel(e.id)}</span>
                        <span className={`mx-save-status mx-save-${st.level}`}>
                          <Icon name={st.icon} size={13} /> {st.word}
                        </span>
                      </div>
                      <p className="mx-save-msg">
                        {r?.status === 'yoursChanged'
                          ? `You changed this in code (the code has ${r.current ?? '—'}; Kinetic wrote ${e.lastWritten ?? '—'}). Kinetic keeps yours unless you pick its ${javaNumber(e.value as number)}.`
                          : r?.status === 'ok'
                            ? `${r.current ?? '—'} becomes ${javaNumber(e.value as number)}.`
                            : r?.status === 'unchanged'
                              ? 'Already this value.'
                              : r?.error ?? 'Kinetic cannot write this one: type the value yourself.'}
                      </p>
                      {r?.manualText && r.status !== 'ok' && (
                        <p className="mx-save-msg">
                          To set it by hand: <span className="mono mx-save-path">{r.manualText}</span>
                        </p>
                      )}
                      {r?.status === 'yoursChanged' && (
                        <label className="mx-check">
                          <input
                            type="checkbox"
                            checked={!!useKinetic[e.id ?? '']}
                            onChange={(ev) => {
                              const next = { ...useKinetic, [e.id ?? '']: ev.target.checked };
                              setUseKinetic(next);
                              void previewWrite(next);
                            }}
                            disabled={!!busy}
                          />
                          <span>Use Kinetic&rsquo;s {javaNumber(e.value as number)}</span>
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {done && (
            <ul className="mx-checks" role="status" aria-label="What was written" data-pathc-done>
              {done.lines.map((l) => (
                <Line key={l} level="ok">
                  {l}
                </Line>
              ))}
              {done.backups.map((b) => (
                <Line key={b} level="ok">
                  A copy of the file before the change is in <span className="mono mx-save-path">{b}</span>.
                </Line>
              ))}
              {done.manual.map((x) => (
                <Line key={x.id} level="warn">
                  {x.id} needs you: type <span className="mono mx-save-path">{x.text}</span>
                </Line>
              ))}
            </ul>
          )}
        </fieldset>
      )}
      {busy && (
        <p className="mx-note" role="status">
          <Icon name="clock" size={14} />
          <span>{busy}</span>
        </p>
      )}
      {error && (
        <p className="mx-note mx-note-err" role="alert">
          <Icon name="stopSign" size={14} />
          <span>{error}</span>
        </p>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ after saving (§4.10)

function AfterSave({
  name,
  kinetic,
  applied,
  appliedAtSave,
  deployed,
  connected,
  units,
  untuned,
}: {
  name: string;
  kinetic: KineticMechanism;
  applied: GainKey[];
  appliedAtSave: GainKey[];
  deployed: boolean;
  connected: boolean;
  units: string;
  untuned: boolean;
}) {
  const written = !!kinetic.output?.file && !!kinetic.savedAt;
  const cls = kinetic.output?.file ? classOfFile(kinetic.output.file) : mechanismClassName(name);
  // path C wrote values into the team's own file: a Written line and the deploy box, but no Try it (not Kinetic's class)
  const pathCFile = written ? undefined : pathCSavedOf(kinetic.output).file;
  // the hub PIDF values file of the hub velocity guard: a Written line too, and no Try it (the team's own code runs it)
  const hubFile = written ? undefined : hubPidfSavedOf(kinetic.output)?.file;
  // path A wrote values into the starter template's RobotConstants: a Written line, and a Try it with the template's calls
  const pathA = written ? null : pathASavedOf(kinetic.output);
  const pathAFile = pathA?.file;
  const wroteValues = (!!pathCFile || !!hubFile || !!pathAFile) && !!kinetic.savedAt;
  const anyWritten = written || wroteValues;
  const baseName = (f: string) => f.split('/').pop() ?? f;
  const writtenWhat = written
    ? `${cls}.java`
    : listText([
        ...(pathAFile ? [`the values in ${baseName(pathAFile)}`] : []),
        ...(pathCFile ? [`the values in ${baseName(pathCFile)}`] : []),
        ...(hubFile ? [`the hub PIDF values in ${baseName(hubFile)}`] : []),
      ]);
  const servo = kinetic.type === 'servo';
  const changedSince = anyWritten && !!kinetic.editedAt && Date.parse(kinetic.editedAt) > Date.parse(kinetic.savedAt as string);
  // the named targets path A wrote (a template member); the rest were lines to paste
  const tplWritten = pathA && !!kinetic.savedAt ? pathASetpointsWritten(pathA) : [];
  const tplTargets = kinetic.setpoints.filter((s) => tplWritten.includes(s.name));
  return (
    <>
      <section className="mx-card" aria-label="Save checklist">
        <h3 className="mx-card-title">Checklist</h3>
        <ul className="mx-checks">
          <Line level={applied.length ? 'warn' : appliedAtSave.length ? 'ok' : 'todo'}>
            <strong>Applied on robot:</strong>{' '}
            {applied.length ? (
              <>
                {listText(applied)} applied live this session <span className="badge warn">Not saved</span>
              </>
            ) : appliedAtSave.length ? (
              `${listText(appliedAtSave)} ${appliedAtSave.length === 1 ? 'was' : 'were'} applied live, then saved.`
            ) : (
              // Use these values and the fits change the setup's gains, which the Tune step sends to the robot without a
              // live row (TuneStep useLoadedGains): say only what this line can know, the live rows.
              'No gain was changed in a live gain row this session. Gains set with Use these values or a fit go to the robot while the Tune step is open with Mechanism Tuning running, and Save writes them to your code.'
            )}
          </Line>
          <Line level={anyWritten ? (changedSince ? 'warn' : 'ok') : 'todo'}>
            <strong>Written:</strong>{' '}
            {anyWritten
              ? `${writtenWhat}, ${fmtDate(kinetic.savedAt)}${changedSince ? '. The setup changed since: save again to write it.' : '.'}`
              : 'not yet.'}
          </Line>
          <li className={`mx-check-line mx-save-deploy-line mx-save-${deployed ? 'ok' : 'todo'}`}>
            <span className="mx-save-line-icon" role="img" aria-label={deployed ? LEVEL_WORD.ok : LEVEL_WORD.todo}>
              <Icon name={deployed ? 'check' : 'clock'} size={14} />
            </span>
            <span className="mx-save-deploy">
              <label className="mx-check">
                <input
                  type="checkbox"
                  checked={deployed}
                  disabled={!anyWritten}
                  onChange={(e) => useSaveSession.setState((s) => ({ deployed: { ...s.deployed, [name]: e.target.checked } }))}
                />
                <span>
                  <strong>Deployed:</strong> I built and deployed the code to the robot
                </span>
              </label>
              <button type="button" className="btn small" onClick={() => navigate('code')} title="Code & Deploy: build the project and install it on the robot">
                <Icon name="rocket" size={14} /> Open Code &amp; Deploy
              </button>
            </span>
          </li>
        </ul>
      </section>

      {written && (
        <section className="mx-card mx-save-try" aria-label="Try it">
          <h3 className="mx-card-title">Try it</h3>
          {untuned && (
            <p className="mx-callout mx-callout-warn">
              <Icon name="alert" size={16} />
              <span>The gains in the code are still 0, so {name} will not move to its targets yet. Tune it, save again, and deploy, then try it.</span>
            </p>
          )}
          <p className="mx-body-hint">
            {deployed ? 'Run' : 'After you deploy, run'} an OpMode of yours that makes a new {cls}(), calls its init(hardwareMap) once
            {servo ? '' : ' and its update() every loop'}, then sends it to each named {servo ? 'position' : 'target'} below with goTo(...). Watch the Live
            card{connected ? '' : ' (connect to the robot first)'}: it should {servo ? 'move to' : 'settle at'} each one.
          </p>
          {kinetic.setpoints.length ? (
            <ul className="mx-save-targets">
              {kinetic.setpoints.map((s) => (
                <li key={s.name}>
                  <span className="mono">goTo({cls}.Setpoint.{s.name})</span>
                  <span className="mx-save-target-value">
                    {javaNumber(s.value)} {units}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mx-note">
              <Icon name="info" size={14} />
              <span>No named targets yet: try goTo(value) with a value inside the soft limits, or add named targets in Tune and save again.</span>
            </p>
          )}
        </section>
      )}

      {pathA && !!kinetic.savedAt && (
        <section className="mx-card mx-save-try" aria-label="Try it">
          <h3 className="mx-card-title">Try it</h3>
          {untuned && (
            <p className="mx-callout mx-callout-warn">
              <Icon name="alert" size={16} />
              <span>The gains are not tuned yet, so {name} keeps the starter template's gains. Tune it, save again, and deploy, then try it.</span>
            </p>
          )}
          <p className="mx-body-hint">
            {deployed ? 'Run' : 'After you deploy, run'} the starter template's TeleOp with {pathA.section} turned on (ENABLED = true). Superstructure sends it to its
            named targets; your own code calls them as below. Watch the Live card{connected ? '' : ' (connect to the robot first)'}: it should{' '}
            {servo ? 'move to' : 'settle at'} each one.
          </p>
          {tplTargets.length > 0 && (
            <ul className="mx-save-targets">
              {tplTargets.map((s) => (
                <li key={s.name}>
                  <span className="mono">{templateCall(pathA.section, s.name)}</span>
                  <span className="mx-save-target-value">
                    {javaNumber(s.value)} {units}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
