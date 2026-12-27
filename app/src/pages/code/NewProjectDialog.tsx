// Code & Deploy, "New robot project from the Kinetic template" (TPL-10 UI): the Project card's Template tab
// body (TemplateSummary) and the New project dialog.  The dialog fills in a TemplateCreateRequest (newProjectModel.ts:
// defaults, inline problems with the main process's own sentences, and the "What Kinetic will do" list), calls
// native.template.create once (one call, no progress events, and no cancel: Close and Escape wait while it runs), and
// shows the result's log and what to open next.
//
// The UI audit lays out every state in a plain browser through newProjectAuditSeed.dev.ts (dev builds, only while the
// audit runs), which sets a preview here; NewProjectPreviewHost renders it.  A preview is a layout only: every native
// call goes through LIVE_OPS, and a preview never reaches it.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import type { TemplateCreateRequest, TemplateCreateResult, TemplateInfo } from '@shared/ipc';
import { PRODUCT } from '@shared/names';
import { ipcErrorText, native } from '../../lib/ipc';
import { useTeamIdentity } from '../../lib/appSettings';
import { Modal } from '../../components/Modal';
import { Switch } from '../../components/Switch';
import { Seg } from '../../components/pickers';
import { notify } from '../../components/toast';
import { Icon, type IconName } from '../../components/icons';
import { CardHead, Callout, PathText } from '../../components/pageKit';
import { navigate } from '../../lib/nav';
import '../../components/panelKit.css';
import {
  buildRequest,
  chosenKit,
  defaults,
  docPaths,
  driveMotorGroups,
  driveMotorHint,
  drivetrainWord,
  editDrive,
  editForm,
  firstProblem,
  hasProblems,
  localizerHint,
  localizerOptions,
  pickKit,
  planLines,
  problems as formProblems,
  resultActions,
  TEMPLATE_MISSING_TEXT,
  visibleProblems,
  type NewProjectField,
  type NewProjectForm,
  type PlanLine,
} from './newProjectModel';

// ------------------------------------------------------------------------------------------------ native calls

/** Everything the dialog asks of the desktop app. */
interface NewProjectOps {
  chooseFolder(current: string): Promise<string | null>;
  create(req: TemplateCreateRequest): Promise<TemplateCreateResult>;
  exists(path: string): Promise<boolean>;
  openInAndroidStudio(dir: string): Promise<void>;
}

const LIVE_OPS: NewProjectOps = {
  chooseFolder: (current) => native.dialog.openFolder('Choose the folder the new project goes in', current || undefined),
  create: (req) => native.template.create(req),
  exists: (p) => native.fs.exists(p).catch(() => false),
  openInAndroidStudio: async (dir) => {
    const r = await native.tools.openInAndroidStudio(dir);
    if (r.ok) notify('Opening Android Studio…', 'ok');
    else notify(r.stderr || 'Could not start Android Studio.', 'err');
  },
};
// --- end LIVE_OPS ---

// ------------------------------------------------------------------------------------------------ audit preview

/** One layout the audit seed asks for (newProjectAuditSeed.dev.ts). */
export interface NewProjectPreview {
  /** The seed state's name: a new key lays the dialog out from scratch. */
  key: string;
  /** The Template tab's look, or the dialog. */
  kind: 'tab' | 'dialog';
  info: TemplateInfo;
  currentDir: string;
  tools: { git: boolean; androidStudio: boolean };
  form?: NewProjectForm;
  /** Shows every field's problems, as after the student left each field. */
  touchedAll?: boolean;
  advancedOpen?: boolean;
  phase?: Phase;
  result?: TemplateCreateResult | null;
  docs?: { startHere: boolean; readme: boolean };
}

const usePreview = create<{ preview: NewProjectPreview | null }>(() => ({ preview: null }));

/** Sets the audit's layout (null clears it). */
export function newProjectPreview(preview: NewProjectPreview | null): void {
  usePreview.setState({ preview });
}

/** The audit seed's layout in the plain browser's Code & Deploy page (CodePage.tsx mounts it in dev builds only). */
export function NewProjectPreviewHost() {
  const preview = usePreview((s) => s.preview);
  if (!preview) return null;
  if (preview.kind === 'tab') {
    return (
      <section className="panel pg-card cd-card np-preview-tab" aria-labelledby="np-preview-title" data-np-preview="tab">
        <CardHead icon="box" title="Template" id="np-preview-title" plain />
        <TemplateSummary info={preview.info} onNew={() => {}} />
      </section>
    );
  }
  return (
    <NewProjectDialog
      key={preview.key}
      info={preview.info}
      currentDir={preview.currentDir}
      tools={preview.tools}
      preview={preview}
      onOpenProject={() => {}}
      onClose={() => newProjectPreview(null)}
    />
  );
}

// ------------------------------------------------------------------------------------------------ Template tab body

/** The Template tab: what the template is, its version, and New project (disabled while this copy has no template). */
export function TemplateSummary({ info, onNew }: { info: TemplateInfo | null; onNew(): void }) {
  const available = !!info?.available;
  return (
    <>
      <p className="np-lead">A ready-to-build FTC project with your team number and robot name set, and the {PRODUCT} robot library in it.</p>
      {info && !available && <Callout kind="info">{TEMPLATE_MISSING_TEXT}</Callout>}
      {available && info.version && (
        <dl className="cd-kv">
          <dt>Template</dt>
          <dd>{[info.name || 'Starter template', info.version].filter(Boolean).join(' ')}</dd>
        </dl>
      )}
      <div className="cd-actions">
        <button type="button" className="btn primary" onClick={onNew} disabled={!available} aria-busy={info === null} data-np-new>
          <Icon name="plus" /> New project…
        </button>
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ the dialog

type Phase = 'form' | 'running' | 'done';

export interface NewProjectDialogProps {
  info: TemplateInfo;
  /** The open project (its parent folder is the default place for the new one), or ''. */
  currentDir: string;
  /** Which tools were found; null while they are still being looked for. */
  tools: { git: boolean; androidStudio: boolean } | null;
  onClose(): void;
  /** "Open as project": opens the new project in Code & Deploy. */
  onOpenProject(dir: string): void;
  /** The audit's layout: no native call is made. */
  preview?: NewProjectPreview | null;
}

/** The kit row's hint before a kit is picked. */
const KIT_HINT = 'Optional. A kit fills in the choices below.';

const RUNNING_TITLE = 'Creating the project cannot be stopped partway, so this dialog stays open until it finishes';

export function NewProjectDialog({ info, currentDir, tools, onClose, onOpenProject, preview }: NewProjectDialogProps) {
  const id = useId();
  const [identity] = useTeamIdentity();
  const gitMissing = !!tools && !tools.git;
  const [form, setForm] = useState<NewProjectForm>(() => {
    const f = preview?.form ?? defaults(identity, currentDir, info.newProject);
    return gitMissing ? { ...f, gitInit: false } : f;
  });
  const [touched, setTouched] = useState<Partial<Record<NewProjectField, boolean>>>(() =>
    preview?.touchedAll ? { folderName: true, teamNumber: true, teamName: true, robotName: true, javaPackage: true } : {},
  );
  const [phase, setPhase] = useState<Phase>(preview?.phase ?? 'form');
  const [result, setResult] = useState<TemplateCreateResult | null>(preview?.result ?? null);
  const [docs, setDocs] = useState(preview?.docs ?? { startHere: false, readme: false });
  const [advanced, setAdvanced] = useState(!!preview?.advancedOpen);
  const createRef = useRef<HTMLButtonElement>(null);

  // Settings loads after the dialog opens on a cold start: fill the team in then, unless the student typed already.
  useEffect(() => {
    if (preview) return;
    setForm((f) => (!f.teamNumber && !f.teamName && (identity.number || identity.name) ? editForm(f, { teamNumber: identity.number, teamName: identity.name }) : f));
  }, [identity.number, identity.name, preview]);

  const all = formProblems(form);
  const shown = visibleProblems(all, form, touched);
  const blocked = hasProblems(all);
  const running = phase === 'running';
  const set = (patch: Partial<NewProjectForm>) => setForm((f) => editForm(f, patch));
  const drive = info.newProject ?? null;
  const kit = chosenKit(form, drive);
  const leave = (field: NewProjectField) => setTouched((t) => (t[field] ? t : { ...t, [field]: true }));
  const close = () => {
    if (!running) onClose();
  };

  const choose = async () => {
    if (preview) return;
    const d = await LIVE_OPS.chooseFolder(form.parentDir);
    if (d) set({ parentDir: d });
  };

  const submit = async () => {
    if (preview || running || blocked) return;
    // Enter in a field: the fields lock while it runs, so the focus waits on Create (busy) instead of being lost.
    createRef.current?.focus();
    setPhase('running');
    let r: TemplateCreateResult;
    try {
      // The request matches the plan: Git off when this laptop has no Git (tools can arrive after the dialog opened).
      r = await LIVE_OPS.create(buildRequest({ ...form, gitInit: form.gitInit && !gitMissing }));
    } catch (e) {
      r = { ok: false, projectDir: '', git: 'off', log: [], error: ipcErrorText(e) };
    }
    if (r.ok) {
      const paths = docPaths(r.projectDir);
      const [startHere, readme] = await Promise.all([LIVE_OPS.exists(paths.startHere), LIVE_OPS.exists(paths.readme)]);
      setDocs({ startHere, readme });
    }
    setResult(r);
    setPhase(r.ok ? 'done' : 'form');
  };

  const ok = phase === 'done' && !!result?.ok;
  const actions = ok && result ? resultActions(result, docs, { androidStudio: !!tools?.androidStudio }) : null;
  const status = running ? 'Creating the project…' : ok ? 'Created the project.' : result?.error ? 'The project was not created.' : '';

  const fieldIds = (field: NewProjectField) => ({
    id: `${id}-${field}`,
    'aria-invalid': shown[field]?.length ? true : undefined,
    'aria-describedby': shown[field]?.length ? `${id}-${field}-problems` : undefined,
  });

  const footer = actions ? (
    <>
      <button type="button" className="btn" onClick={close}>
        Close
      </button>
      {actions.androidStudio && (
        <button type="button" className="btn" onClick={() => void (preview ? null : LIVE_OPS.openInAndroidStudio(actions.projectDir))} data-np-studio>
          <Icon name="external" /> Open in Android Studio
        </button>
      )}
      {actions.doc && (
        <button
          type="button"
          className="btn"
          title="Opens the new project and shows its guide on the Help page"
          data-np-doc
          onClick={() => {
            if (preview || !actions.doc) return;
            onOpenProject(actions.projectDir);
            onClose();
            navigate('docs', { path: actions.doc.path });
          }}
        >
          <Icon name="book" /> {actions.doc.label}
        </button>
      )}
      <button
        type="button"
        className="btn primary"
        autoFocus
        data-np-open
        onClick={() => {
          if (preview) return;
          onOpenProject(actions.projectDir);
          onClose();
        }}
      >
        <Icon name="folder" /> Open as project
      </button>
    </>
  ) : (
    <>
      <button type="button" className="btn" onClick={close} disabled={running} title={running ? RUNNING_TITLE : undefined}>
        Cancel
      </button>
      <button
        ref={createRef}
        type="submit"
        form={`${id}-form`}
        className={`btn primary${running ? ' busy' : ''}`}
        disabled={blocked}
        aria-disabled={running || undefined}
        aria-busy={running}
        title={running ? RUNNING_TITLE : blocked ? (firstProblem(all) ?? undefined) : undefined}
        data-np-create
      >
        {running ? 'Creating…' : 'Create project'}
      </button>
    </>
  );

  return (
    <Modal title="New robot project" onClose={close} width={600} actions={footer}>
      <div className="np-dialog" data-np-dialog={phase}>
        <span className="sr-only" role="status" aria-live="polite">
          {status}
        </span>
        {actions && result ? (
          <ResultView result={result} gitText={actions.gitText} />
        ) : (
          <form
            id={`${id}-form`}
            className="np-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {result && !result.ok && (
              <div className="np-error" data-np-error>
                <Callout kind="err" role="alert">
                  {result.error || 'The project was not created.'}
                </Callout>
                {result.log.length > 0 && <LogDetails log={result.log} />}
              </div>
            )}
            <fieldset className="np-fields" disabled={running}>
              <div className="cd-field">
                <span className="cd-field-label" id={`${id}-parent-label`}>
                  Parent folder
                </span>
                <div className="cd-path np-parent" role="group" aria-labelledby={`${id}-parent-label`}>
                  <Icon name="folder" />
                  <PathText path={form.parentDir} placeholder="No folder chosen yet" />
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => void choose()}
                    aria-label="Choose the parent folder"
                    autoFocus={!form.parentDir}
                    data-np-choose
                  >
                    Choose…
                  </button>
                </div>
              </div>
              <TextField label="Folder name" ids={fieldIds('folderName')} problems={shown.folderName}>
                <input
                  {...fieldIds('folderName')}
                  className="input mono"
                  value={form.folderName}
                  spellCheck={false}
                  autoComplete="off"
                  autoFocus={!!form.parentDir}
                  onChange={(e) => set({ folderName: e.target.value })}
                  onBlur={() => leave('folderName')}
                />
              </TextField>
              <div className="np-row np-row-team">
                <TextField label="Team number" ids={fieldIds('teamNumber')} problems={shown.teamNumber}>
                  <input
                    {...fieldIds('teamNumber')}
                    className="input mono"
                    inputMode="numeric"
                    placeholder="12345"
                    value={form.teamNumber}
                    autoComplete="off"
                    onChange={(e) => set({ teamNumber: e.target.value })}
                    onBlur={() => leave('teamNumber')}
                  />
                </TextField>
                <TextField label="Team name" ids={fieldIds('teamName')} problems={shown.teamName}>
                  <input
                    {...fieldIds('teamName')}
                    className="input"
                    value={form.teamName}
                    autoComplete="off"
                    onChange={(e) => set({ teamName: e.target.value })}
                    onBlur={() => leave('teamName')}
                  />
                </TextField>
              </div>
              <TextField label="Robot name" ids={fieldIds('robotName')} problems={shown.robotName}>
                <input
                  {...fieldIds('robotName')}
                  className="input"
                  value={form.robotName}
                  autoComplete="off"
                  onChange={(e) => set({ robotName: e.target.value })}
                  onBlur={() => leave('robotName')}
                />
              </TextField>
              {drive && (
                <>
                  {drive.chassisPresets.length > 0 && (
                    // The hint sits between the label and the list (it says what picking a kit does, then what the kit is).
                    <div className="cd-field np-field">
                      <label htmlFor={`${id}-kit`}>Start from a kit</label>
                      <span className="hint" id={`${id}-kit-hint`} data-np-kit-hint>
                        {kit?.description ?? KIT_HINT}
                      </span>
                      <select
                        id={`${id}-kit`}
                        className="select"
                        value={form.chassisPreset}
                        aria-describedby={`${id}-kit-hint`}
                        onChange={(e) => setForm((f) => pickKit(f, drive, e.target.value))}
                        data-np-kit
                      >
                        <option value="">No kit</option>
                        {drive.chassisPresets.map((p) => (
                          <option key={p.name} value={p.name}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="cd-field np-field">
                    <span className="cd-field-label" aria-hidden="true">
                      Drivetrain
                    </span>
                    <div className="np-seg" data-np-drivetrain>
                      <Seg
                        value={form.drivetrain}
                        ariaLabel="Drivetrain"
                        options={drive.drivetrains.map((d) => ({ value: d, label: d === 'xdrive' ? drivetrainWord(d) : d.charAt(0).toUpperCase() + d.slice(1) }))}
                        onChange={(v) => setForm((f) => editDrive(f, { drivetrain: v }, drive))}
                        disabled={running}
                      />
                    </div>
                  </div>
                  {drive.driveMotor && (
                    <TextField label="Drive motor" ids={{ id: `${id}-motor` }} hint={driveMotorHint(form.driveMotor)}>
                      <select
                        id={`${id}-motor`}
                        className="select"
                        value={form.driveMotor}
                        aria-describedby={driveMotorHint(form.driveMotor) ? `${id}-motor-hint` : undefined}
                        onChange={(e) => setForm((f) => editDrive(f, { driveMotor: e.target.value }, drive))}
                        data-np-motor
                      >
                        {driveMotorGroups(drive).map((g) => (
                          <optgroup key={g.label} label={g.label}>
                            {g.options.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </TextField>
                  )}
                  {drive.localizer && (
                    <TextField label="Where the robot's position comes from" ids={{ id: `${id}-localizer` }} hint={localizerHint(form.localizer, drive)}>
                      <select
                        id={`${id}-localizer`}
                        className="select"
                        value={form.localizer}
                        aria-describedby={localizerHint(form.localizer, drive) ? `${id}-localizer-hint` : undefined}
                        onChange={(e) => set({ localizer: e.target.value })}
                        data-np-localizer
                      >
                        {localizerOptions(drive).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </TextField>
                  )}
                </>
              )}
              <details className="sp-details np-advanced" open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)} data-np-advanced>
                <summary>Advanced</summary>
                <div className="sp-details-body np-advanced-body">
                  <TextField
                    label="Java package"
                    ids={fieldIds('javaPackage')}
                    problems={shown.javaPackage}
                    hint="Blank keeps org.firstinspires.ftc.teamcode. The Android namespace stays the same either way."
                  >
                    <input
                      {...fieldIds('javaPackage')}
                      aria-describedby={[fieldIds('javaPackage')['aria-describedby'], `${id}-javaPackage-hint`].filter(Boolean).join(' ')}
                      className="input mono"
                      placeholder="org.example.robot"
                      value={form.javaPackage}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(e) => set({ javaPackage: e.target.value })}
                      onBlur={() => leave('javaPackage')}
                    />
                  </TextField>
                  <div className="np-git">
                    <Switch checked={form.gitInit && !gitMissing} onChange={(v) => set({ gitInit: v })} disabled={gitMissing} label="Start a Git repository" />
                    {gitMissing && <span className="hint">Git is not installed on this laptop.</span>}
                  </div>
                </div>
              </details>
            </fieldset>
            <Plan lines={planLines({ ...form, gitInit: form.gitInit && !gitMissing }, info)} />
          </form>
        )}
      </div>
    </Modal>
  );
}

/** A labeled input with its problems (and an optional one-line hint) under it. */
function TextField({
  label,
  ids,
  problems,
  hint,
  children,
}: {
  label: string;
  ids: { id: string };
  problems?: string[];
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="cd-field np-field">
      <label htmlFor={ids.id}>{label}</label>
      {children}
      {hint && (
        <span className="hint" id={`${ids.id}-hint`}>
          {hint}
        </span>
      )}
      {!!problems?.length && (
        <ul className="np-problems" id={`${ids.id}-problems`} data-np-problem>
          {problems.map((p) => (
            <li key={p}>
              <Icon name="alert" size={13} />
              <span>{p}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const PLAN_ICONS: Record<PlanLine['id'], IconName> = {
  target: 'folder',
  template: 'box',
  placeholders: 'pencil',
  drive: 'robot',
  localizer: 'route',
  package: 'code',
  library: 'download',
  git: 'branch',
};

/** "What Kinetic will do", from the request the form makes. */
function Plan({ lines }: { lines: PlanLine[] }) {
  const id = useId();
  return (
    <section className="np-plan" aria-labelledby={id} data-np-plan>
      <h3 id={id} className="np-plan-title">
        What {PRODUCT} will do
      </h3>
      <ul className="np-plan-list">
        {lines.map((l) => (
          <li key={l.id}>
            <Icon name={PLAN_ICONS[l.id]} size={14} />
            <span>
              {l.text}
              {l.code && (
                <>
                  {' '}
                  <span className="mono np-code">{l.code}</span>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The success view: where the project is, the git result in words, and the log. */
function ResultView({ result, gitText }: { result: TemplateCreateResult; gitText: string }) {
  return (
    <div className="np-result" data-np-result={result.git}>
      <Callout kind="ok">
        <div className="np-result-head">
          <strong>Created the project</strong>
          <PathText path={result.projectDir} />
        </div>
        <span>{gitText}</span>
      </Callout>
      {/* Until the app has a template that notices it (tests/template/templatePresets.test.mjs). */}
      <Callout kind="warn">
        <strong>If a hub loses power, turn the whole robot off and on</strong>
        <span>
          Its encoders count from 0 again, and a lift or an arm does not notice: it can drive into its end stop. Press STOP, lower the mechanism, then turn the robot off and on. <b>Restart Robot</b> is not enough. A turret must face forward
          when you switch the robot on.
        </span>
      </Callout>
      {result.log.length > 0 && (
        <div className="cd-field">
          <span className="cd-field-label">Log</span>
          <LogList log={result.log} />
        </div>
      )}
    </div>
  );
}

function LogList({ log }: { log: string[] }) {
  return (
    <ol className="np-log mono" tabIndex={0} aria-label="Log">
      {log.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ol>
  );
}

function LogDetails({ log }: { log: string[] }) {
  return (
    <details className="sp-details">
      <summary>Log</summary>
      <div className="sp-details-body">
        <LogList log={log} />
      </div>
    </details>
  );
}
