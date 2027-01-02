// The Mechanisms wizard's Save step. It works from the mechanism's stored setup, so it reads honestly before Tune exists
// (gains may still be the defaults).
//
// - First save: one new `<Name>Mechanism.java` in a folder the student picks, shown in full first. An existing file is
//   never replaced (native.source.createFile is exclusive).
// - Later saves: only the values in the class's constants block, through native.source.writeTargets: a preview first, a
//   backup copy before the write, a re-check that the file has not changed since the preview, and a warning about
//   uncommitted changes. mechanisms/ownership.ts decides whose value wins.
// - Before an applied gain is written it is read back from the robot; a value that changed there is shown with Kinetic's
//   and the student picks. output.lastWritten is kept in kinetic.project.json through the page's saveProject, never a
//   second writer.
// - Path A: when the project holds the starter template's map and the mechanism matches one of its sections, the values
//   can go into the template in place (PathACard.tsx). Otherwise path B (the class) and path C (PathCCard.tsx), with one
//   line saying why.
// - The browser build cannot write files: it says so and offers the clipboard.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { Icon } from '../../components/icons';
import { chooseProjectDir, useProjectDir } from '../../lib/appSettings';
import { useFocusAfterWork } from '../../lib/hooks';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { listText, plural } from '../../lib/text';
import { useRobot } from '../../robot/store';
import { testGateReason, testSession } from '../../robot/testSession';
import { constantValues } from '../../mechanisms/java/ownedValues';
import { javaNumber, mechanismClassName } from '../../mechanisms/java/javaText';
import { DEFAULT_FOLDER } from '../../mechanisms/codegen';
import {
  addedLines,
  appliedGains,
  baseHashesOf,
  classOfFile,
  createOutcome,
  fileMissing,
  folderOrDefault,
  folderProblem,
  gainTarget,
  gitWarning,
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
  type OwnershipChoice,
  type ReadBack,
  type SaveOutput,
} from '../../mechanisms/ownership';
import { UNIT_NAMES, isMotorType, isPositionType, type GainKey, type KineticMechanism, type MechOutput } from '../../mechanisms/types';
import { validateMechanism, type Issue, type ValidateContext } from '../../mechanisms/validate';
import type { MechanismAction, SessionFlags } from '../../mechanisms/mechanismStore';
import { withHubPidf } from '../../mechanisms/hubGuard';
import { TEMPLATE_MAP_FILE, matchSection, readTemplateMap, templateMapNotice, type TemplateMapRead } from '../../mechanisms/templateWriter';
import { AfterSave, useSaveSession } from './AfterSave';
import { HubGuardCard } from './HubGuardCard';
import { PathACard } from './PathACard';
import { useCodeDirections } from './useCodeDirections';
import { PathCCard } from './PathCCard';
import { CreatePreview, gainsUntuned, HomingCard, ReadBackCard, ReadyCard, SavePathCard, WrittenCard, type CreatePreviewData, type ReadBackRow, type WrittenResult } from './SaveCards';
import { CATALOG_MOTORS, copyText, fmtDate } from './saveParts';
import { UpdatePreview, type UpdatePreviewData } from './UpdatePreview';
import { useHubGuard } from './useHubGuard';

/** The values for the clipboard, as `public static double` lines for the team's own class. */
function valuesText(name: string, m: KineticMechanism): string {
  const lines = Object.entries(constantValues(withHoming(m))).map(([k, v]) => `public static double ${k} = ${javaNumber(v)};`);
  return [`// ${name}: values from Kinetic Mechanism Setup`, ...lines].join('\n') + '\n';
}

export interface SaveStepProps {
  name: string;
  kinetic: KineticMechanism;
  session: SessionFlags;
  /** Validation context from the page (other mechanisms, sweeps, live devices); the Save step adds the session checks. */
  context: ValidateContext;
  /** The page's wizard dispatch (writes the change into the project). */
  dispatch: (action: MechanismAction, gesture?: string) => void;
  /** Saves kinetic.project.json alone (autobuilder/files/saveFiles.ts saveProject). */
  saveProject: () => Promise<boolean>;
  footer: ReactNode;
}

type Preview = CreatePreviewData | UpdatePreviewData;

const nowIso = () => new Date().toISOString();

export function SaveStep({ name, kinetic, session, context, dispatch, saveProject, footer }: SaveStepProps) {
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
  /** The read-back answers, per gain: the robot value seen and the value picked, so a new preview does not ask again. */
  const [picks, setPicks] = useState<Partial<Record<GainKey, { robot: number; value: number }>>>({});
  const [result, setResult] = useState<WrittenResult | null>(null);
  const deployed = useSaveSession((s) => !!s.deployed[name]);
  const appliedAtSave = useSaveSession((s) => s.appliedAtSave[name] ?? []);
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');

  // path A: the starter template's map (Electron, with a project)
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

  const guard = useHubGuard(name, kinetic, projectDir, output?.file);
  const directions = useCodeDirections(name, kinetic);

  // a different mechanism, or a new setup, starts the step over
  useEffect(() => {
    setPreview(null);
    setError(null);
    setResult(null);
    setReadBacks(null);
    setChoices({});
    setBinds({});
    setPicks({});
    setPathPick(null);
  }, [name]);
  // any edit of the setup, or another project folder, makes the preview stale
  useEffect(() => {
    setPreview(null);
  }, [kinetic, projectDir]);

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
  const untuned = gainsUntuned(kinetic);
  const applied = appliedGains(session.applied);
  const notRun = kinetic.setpoints.filter((s) => !session.setpointsRun.includes(s.name)).map((s) => s.name);
  const units = kinetic.type === 'servo' ? 'servo position' : motor && !position ? `${UNIT_NAMES[kinetic.units]} per second` : UNIT_NAMES[kinetic.units];

  /** The applied gains as the robot has them now (null when it cannot be read). */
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

  /** Reads the applied gains back before another card writes; false when one changed on the robot (the student picks). */
  async function confirmReadBack(): Promise<boolean> {
    if (!applied.length) return true;
    const rows = await readBack();
    setReadBacks(rows);
    return !rows.some((r) => r.decision === 'changed');
  }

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
      setError(`Could not prepare the preview: ${ipcErrorText(e)}`);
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
      setError(`Could not read your code: ${ipcErrorText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  /** Applies the read-back choices and the homing shown; returns false when a choice is still open. */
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
    if (!preview || preview.kind !== 'create' || guard.blocks || guard.pending || !settleBeforeWrite()) return;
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
      setResult({ lines: [`Created ${p.file} (${addedLines(p.text).length} lines).`], manual: [], backups: [] });
      setPreview(null);
      await finishSave({ path: 'B', file: p.file, lastWritten: p.values }, [`${p.className}.java`]);
    } catch (e) {
      setError(`Could not create the file: ${ipcErrorText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function writeUpdate() {
    if (!projectDir || !output?.file || !preview || preview.kind !== 'update' || guard.blocks || guard.pending || !settleBeforeWrite()) return;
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
        lines,
        manual: rows.filter((r) => w.needsYou.includes(r.constant) && r.manualText).map((r) => ({ constant: r.constant, text: r.manualText as string })),
        backups: w.backups,
      });
      setPreview(null);
      await finishSave({ ...output, lastWritten: w.lastWritten }, w.written.length ? [`${plural(w.written.length, 'value')} in ${classOfFile(output.file)}.java`] : []);
    } catch (e) {
      setError(`Could not write the values: ${ipcErrorText(e)}`);
    } finally {
      setBusy(null);
    }
  }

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

  const canWriteFiles = isElectron && !!projectDir;
  const actions = useRef<HTMLDivElement>(null);
  useFocusAfterWork(actions, !!busy, '[data-mech-preview]');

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

      <ReadyCard name={name} className={className} kinetic={kinetic} issues={issues} checkedThisSession={checkedThisSession} notRun={notRun} guard={guard} />

      {directions.warning && (
        <p className="mx-callout mx-callout-warn" role="status" data-mech-direction-warning>
          <Icon name="alert" size={16} />
          {/* this is the Save step, so the warning does not name it */}
          <span>{directions.warning.replace(' on the Save step (Starter template)', '')}</span>
        </p>
      )}

      {position && <HomingCard kinetic={kinetic} homing={m.homing} onPick={(h) => dispatch({ type: 'edit', name, patch: { homing: h }, at: nowIso() })} />}

      {offerA && tplMatch?.ok && (
        <SavePathCard
          section={tplMatch.match.section}
          path={pathA ? 'A' : 'B'}
          className={className}
          update={update}
          onPick={(p) => {
            setPathPick(p);
            setPreview(null);
          }}
        />
      )}

      {guard.active && (
        <HubGuardCard
          name={name}
          kinetic={kinetic}
          className={className}
          hits={guard.hits}
          scanning={guard.scanning}
          choice={guard.choice}
          confirmed={guard.confirmed}
          onChoice={guard.setChoice}
          onConfirm={guard.setConfirmed}
          onRescan={guard.rescan}
          projectDir={projectDir}
          canWriteFiles={canWriteFiles}
          folder={update && output?.file ? output.file.replace(/\\/g, '/').replace(/[^/]*$/, '') : folder}
          maxSpeed={guard.maxSpeed}
          beforeWrite={confirmReadBack}
          onSaved={async (saved, cls) => {
            if (!output || output.path === 'C' || !output.file) {
              await finishSave(withHubPidf(output, saved) as SaveOutput, [`${cls}.java`]);
              return;
            }
            notify(`Created ${cls}.java. ${className}.java stays as it was.`, 'ok');
          }}
        />
      )}
      {guard.applies && !guard.active && guard.scanning && (
        <p className="mx-note" role="status">
          <Icon name="search" size={14} />
          <span>Reading your code for the hub&rsquo;s velocity control on {listText(guard.motorNames)}…</span>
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

      {readBacks && readBacks.length > 0 && <ReadBackCard rows={readBacks} onPick={pickReadBack} />}

      {pathA && tplRead && tplMatch?.ok && projectDir && (
        <PathACard
          key={name}
          name={name}
          kinetic={kinetic}
          read={tplRead}
          match={tplMatch.match}
          projectDir={projectDir}
          blocked={
            blocked || guard.blocks || guard.pending
              ? directionsBlock
                ? 'Run Check first: the template gets the motor directions Check confirms.'
                : errors.length
                  ? 'Fix the problems under Ready to save first.'
                  : 'Pick what to save for the hub’s velocity control first.'
              : null
          }
          beforeWrite={confirmReadBack}
          onWritten={async (out, written) => {
            setPreview(null);
            await finishSave(out as SaveOutput, written);
          }}
        />
      )}

      {!pathA && preview?.kind === 'create' && <CreatePreview preview={preview} busy={!!busy} onAdopt={adoptExistingFile} />}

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
        <div className="mx-actions" ref={actions}>
          {canWriteFiles && !preview && (
            <button
              type="button"
              className="btn primary small"
              disabled={!!busy || blocked || guard.blocks || (!update && !plan.ok)}
              onClick={() => void (update ? previewUpdate() : previewCreate())}
              data-mech-preview
            >
              <Icon name="eye" size={14} /> {update ? 'Preview the changes' : 'Preview the new file'}
            </button>
          )}
          {canWriteFiles && preview?.kind === 'create' && !preview.exists && (
            <button
              type="button"
              className="btn primary small"
              disabled={blocked || guard.blocks || guard.pending}
              aria-disabled={!!busy || undefined}
              onClick={() => !busy && void writeCreate()}
              data-mech-write
            >
              <Icon name="file" size={14} /> Create {preview.plan.className}.java
            </button>
          )}
          {canWriteFiles && preview?.kind === 'update' && !preview.missingFile && (
            <button
              type="button"
              className="btn primary small"
              disabled={blocked || guard.blocks || guard.pending || !preview.rows.some((r) => r.status === 'ok' || r.status === 'unchanged')}
              // Not `disabled` while busy: the question it can ask gives the focus back to it.
              aria-disabled={!!busy || undefined}
              onClick={() => !busy && void writeUpdate()}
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
          <button type="button" className="btn small" disabled={!plan.ok || directionsBlock || guard.blocks} onClick={() => plan.ok && void copyText(plan.text, `${plan.className}.java`)} data-mech-copy>
            <Icon name="copy" size={14} /> Copy the class
          </button>
          <button type="button" className="btn small" disabled={blocked} onClick={() => void copyText(valuesText(name, kinetic), `the values of ${name}`)}>
            <Icon name="clipboard" size={14} /> Copy the values
          </button>
        </div>
      )}

      {result && <WrittenCard result={result} />}

      {kinetic.type !== 'servo' && (
        <PathCCard
          key={name}
          name={name}
          kinetic={kinetic}
          projectDir={projectDir}
          canWriteFiles={canWriteFiles}
          beforeWrite={confirmReadBack}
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
