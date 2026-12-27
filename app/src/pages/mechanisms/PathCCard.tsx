// The Save step's values-only card (path C): the gains in the form the team's own code uses, to copy or write.
import { useEffect, useId, useRef, useState } from 'react';
import type { TargetEdit, TargetEditResult } from '@shared/ipc';
import { Icon } from '../../components/icons';
import { askConfirm } from '../../components/Modal';
import { useFocusAfterWork } from '../../lib/hooks';
import { ipcErrorText, native } from '../../lib/ipc';
import { parseDecimal } from '../../lib/num';
import { listText, plural } from '../../lib/text';
import { javaNumber } from '../../mechanisms/java/javaText';
import { pathCTargetEdits, pathCValueId, type PathCWriteTarget } from '../../mechanisms/java/ownedValues';
import { hubPidfSavedOf } from '../../mechanisms/hubGuard';
import { baseHashesOf, classOfFile, gitWarning, projectPath, relativeToProject, writeOutcome, type SaveOutput } from '../../mechanisms/ownership';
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
import { UNIT_NAMES, encoderMotor, isMotorType, isPositionType, type KineticMechanism, type MechOutput } from '../../mechanisms/types';
import { CATALOG_MOTORS, copyText, Line, ROW_STATUS } from './saveParts';

/**
 * What a path C write keeps in `output.pathC` (parseKinetic keeps unknown keys), so the card opens as it was: the
 * settings, the team's file, and the values Kinetic last wrote there (by pathCValueId). The file stays out of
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
export function pathCSavedOf(output: MechOutput | null | undefined): PathCSaved {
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

/** True when the developer override shows the unverified NextFTC v2 form (off unless set). */
function nextFtcOverride(): boolean {
  try {
    return globalThis.localStorage?.getItem(NEXTFTC_V2_DEV_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * A library and form picker, the units each form expects, the conversions (ArmFeedforward in radians, the Motor
 * coefficients through the MotorEx's max ticks/s), a sample line with a copy button, and a write into the team's file
 * through the shared writer: a preview first, the read-back from the robot, a backup copy, and a re-check that the file
 * did not change since the preview.
 */
export function PathCCard({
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

  const actions = useRef<HTMLDivElement>(null);
  useFocusAfterWork(actions, !!busy, '[data-pathc-preview]');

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
      setError(`Could not read your code: ${ipcErrorText(e)}`);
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
      setError(`Could not read your code: ${ipcErrorText(e)}`);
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
      setError(`Could not write the values: ${ipcErrorText(e)}`);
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
          <div className="mx-actions" ref={actions}>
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
                onClick={() => !busy && void write()}
                aria-disabled={!!busy || undefined}
                disabled={!preview.results.some((r) => r.status === 'ok' || r.status === 'unchanged')}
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
