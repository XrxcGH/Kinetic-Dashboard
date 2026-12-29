// The 3D Field page's Import CAD panel and dialog. The panel opens the
// dialog; the dialog lists the formats (STEP and IGES in the desktop app, STL, OBJ, glTF, and 3MF anywhere) with the
// STEP export steps for Onshape, SolidWorks, and Fusion, the quality preset, staged progress with elapsed time, an
// estimate, and Cancel, the memory question for a large STEP, errors with their next steps, and, once the model shows in
// the view, its triangles before and after with a way to try another quality. field/3d/import/importClient.ts runs
// the import (the cad channels in the desktop app, a Web Worker in a browser); importProgress.ts holds the reducer.
// Saving into the project, alignment, and parts are in AlignStep.tsx.
//
// States are an icon and words, never color alone. Every control is a native button or radio group with a name, the
// stage changes are announced in a polite live region, and the spinner stops under reduced motion (theme tokens).
import { Fragment, useEffect, useId, useReducer, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../../components/icons';
import { Modal } from '../../components/Modal';
import { Seg } from '../../components/pickers';
import { formatCount } from '../../lib/format';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { usePoiStore } from '../../field/3d/poiStore';
import {
  canImportStep, formatBytes, IDLE_STATE, ImportFailure, IMPORT_ERROR_TEXT, importReducer, isActive, pickImportSource, QUALITY_ORDER,
  QUALITY_TEXT, runImport, STAGE_TEXT, stageMarks, timeText, type ImportAction, type ImportJob, type ImportSource, type ImportState,
} from '../../field/3d/import/importClient';
import type { CadQuality } from '../../../shared/ipc';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import type { Field3dPanelContext } from './panels';
import './import.css';

// Words (sentence case, American English; the copy lint reads them)
export const IMPORT_TEXT = {
  title: 'Import CAD',
  open: 'Import CAD…',
  panelDesktop: 'Show your robot’s CAD model in place of the box: STEP, IGES, STL, OBJ, glTF, or 3MF.',
  panelBrowser: 'Show your robot’s CAD model in place of the box: STL, OBJ, glTF, or 3MF here, and STEP or IGES in the desktop app.',
  intro: 'Choose a robot model file. Kinetic simplifies it so the 3D view stays fast, and leaves the file as it is.',
  formatsTitle: 'Formats',
  desktopApp: 'Desktop app',
  desktopOnly: 'Desktop app only',
  anywhere: 'Anywhere',
  browserNote:
    'STEP and IGES files import in the Kinetic desktop app, where a separate process reads them. In this browser, export the model as STL, OBJ, glTF, or 3MF.',
  sideFiles: 'Choose an OBJ with its .mtl files, or a glTF with its .bin file, in the same pick.',
  qualityTitle: 'Quality',
  howTo: 'How to export a STEP file',
  howToBrowser: 'In this browser, choose STL in the same menu instead of STEP.',
  howToTip: 'For a faster import, hide fasteners and small hardware before you export.',
  choose: 'Choose a file…',
  chooseAnother: 'Import another file…',
  close: 'Close',
  done: 'Done',
  cancel: 'Cancel import',
  canceling: 'Canceling…',
  cancelHint: 'Cancel stops the import at any stage. Closing this dialog cancels it too.',
  canceled: 'Import canceled. The 3D view did not change.',
  memoryTitle: 'This file may need more memory than is free',
  memoryNext: 'Close other programs first if you can. Or cancel, and export the robot without fasteners or as STL.',
  memoryGo: 'Import anyway',
  memoryCancel: 'Cancel',
  shown: (name: string) => `Showing ${name} in the 3D view.`,
  sessionNote: 'The model shows in this view until you choose another robot.',
  trianglesBefore: 'Triangles in the file',
  trianglesAfter: 'Triangles shown',
  parts: 'Parts',
  fromCache: 'Read from the cache, so it was quick.',
  applyQuality: 'Apply quality',
  stageDone: 'Done',
  stageNow: 'In progress',
  stageWaiting: 'Waiting',
} as const;

/** The memory question's numbers in words. */
export function memoryText(estimateBytes: number, freeBytes: number): string {
  return `Reading it may use about ${formatBytes(estimateBytes)}, and this laptop has ${formatBytes(freeBytes)} free. Kinetic may slow down, or the import may stop.`;
}

/** The STEP export steps (generic, for any team's CAD program). */
export const HOW_TO: readonly { program: string; steps: readonly string[] }[] = [
  {
    program: 'Onshape',
    steps: [
      'Right-click the assembly’s tab at the bottom of the document, and choose Export.',
      'Set the format to STEP, keep the other options, and select Export.',
      'Save the file your browser downloads.',
    ],
  },
  {
    program: 'SolidWorks',
    steps: ['Open the robot assembly.', 'Choose File, then Save As.', 'Set the file type to STEP AP214, and select Save.'],
  },
  {
    program: 'Fusion',
    steps: ['Open the robot design.', 'Choose File, then Export.', 'Set the type to STEP, and select Export.'],
  },
];

/** The format rows: STEP and IGES need the desktop app; the rest import anywhere. */
const FORMAT_ROWS: readonly { name: string; desktopOnly: boolean }[] = [
  { name: 'STEP (.step, .stp) and IGES (.iges, .igs)', desktopOnly: true },
  { name: 'STL (.stl)', desktopOnly: false },
  { name: 'OBJ (.obj), with colors from its .mtl file', desktopOnly: false },
  { name: 'glTF (.gltf, .glb)', desktopOnly: false },
  { name: '3MF (.3mf)', desktopOnly: false },
];

const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

// ------------------------------------------------------------------------------------------------ the panel

export default function ImportCadPanel({ ctx }: { ctx: Field3dPanelContext }) {
  const desktop = canImportStep();
  const [state, dispatch] = useReducer(importReducer, IDLE_STATE);
  const [open, setOpen] = useState(false);
  const jobRef = useRef<ImportJob | null>(null);
  const sourceRef = useRef<ImportSource | null>(null);
  const memoryAnswer = useRef<((go: boolean) => void) | null>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const rootRef = useRef<HTMLDivElement>(null);
  const started = ctx.layers.length > 0;
  const active = isActive(state.stage);

  // the elapsed time moves while a job runs
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => dispatch({ type: 'tick', at: Date.now() }), 500);
    return () => clearInterval(t);
  }, [active]);

  // a job still running when the page goes away is canceled
  useEffect(
    () => () => {
      jobRef.current?.cancel();
      memoryAnswer.current?.(false);
    },
    [],
  );

  const start = async (source: ImportSource, quality: CadQuality, key?: string) => {
    jobRef.current?.cancel();
    dispatch({ type: 'start', jobId: '', fileName: source.name, format: source.format, quality, fileBytes: source.bytes, at: Date.now(), stage: key ? 'building' : 'reading' });
    const job = runImport(
      source,
      quality,
      {
        onProgress: (event) => dispatch({ type: 'progress', event, at: Date.now() }),
        onJob: (jobId, stage) => dispatch({ type: 'job', jobId, stage, at: Date.now() }),
        onConfirmMemory: (estimateBytes, freeBytes) =>
          new Promise<boolean>((resolve) => {
            memoryAnswer.current = resolve;
            dispatch({ type: 'confirmMemory', estimateBytes, freeBytes });
          }),
        onImported: (summary) => dispatch({ type: 'imported', summary }),
      },
      key,
    );
    jobRef.current = job;
    try {
      const out = await job.promise;
      if (jobRef.current !== job) return;
      if (out.status === 'canceled') {
        dispatch({ type: 'canceled' });
        return;
      }
      dispatch({ type: 'show' });
      await ctxRef.current.setRobotModel({ ...out.model, imported: true });
      await frames();
      if (jobRef.current !== job) return;
      const robot = ctxRef.current.robot;
      if (robot.kind !== 'model' || robot.fallback) {
        const next = IMPORT_ERROR_TEXT.showFailed.next;
        dispatch({ type: 'error', error: new ImportFailure('showFailed', IMPORT_ERROR_TEXT.showFailed.message, robot.fallback ? `${robot.fallback} ${next}` : next) });
      } else dispatch({ type: 'done', at: Date.now() });
    } catch (e) {
      if (jobRef.current === job) dispatch({ type: 'error', error: e });
    } finally {
      if (jobRef.current === job) jobRef.current = null;
    }
  };

  const choose = async () => {
    try {
      const source = await pickImportSource();
      if (!source) return;
      sourceRef.current = source;
      void start(source, state.quality);
    } catch (e) {
      dispatch({ type: 'error', error: e });
    }
  };

  const cancel = () => {
    if (state.stage === 'showing') return;
    dispatch({ type: 'cancel' });
    jobRef.current?.cancel();
    memoryAnswer.current?.(false);
    memoryAnswer.current = null;
  };

  const answerMemory = (go: boolean) => {
    if (!go) dispatch({ type: 'cancel' });
    memoryAnswer.current?.(go);
    memoryAnswer.current = null;
  };

  const close = () => {
    if (active || state.stage === 'confirmMemory') cancel();
    else if (state.stage === 'error' || state.stage === 'canceled') dispatch({ type: 'reset' });
    setOpen(false);
  };

  const applyQuality = () => {
    const source = sourceRef.current;
    if (source) void start(source, state.quality, state.summary?.key);
  };

  // UI audit states (a no-op outside the audit), once the 3D view has started: made-up progress, never a real file.
  const auditRef = useRef({ dispatch, setOpen, root: rootRef });
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    const states = importAuditStates(auditRef.current);
    let off: (() => void) | null = null;
    let gone = false;
    // a microtask later, so they list after the view's own states (the parent's effect registers those after this one)
    queueMicrotask(() => {
      if (!gone) off = addField3dAuditStates('s15-import', states);
    });
    return () => {
      gone = true;
      off?.();
    };
  }, [started]);

  return (
    <div className="imp-panel" ref={rootRef} data-imp-panel>
      <p className="hint imp-wrap">{desktop ? IMPORT_TEXT.panelDesktop : IMPORT_TEXT.panelBrowser}</p>
      {active && (
        <p className="imp-line">
          <span className="spinner" aria-hidden />
          <span>{STAGE_TEXT[state.stage as keyof typeof STAGE_TEXT]}</span>
        </p>
      )}
      {state.stage === 'done' && state.summary && (
        <p className="imp-line">
          <Icon name="check" size={15} />
          <span>{IMPORT_TEXT.shown(state.summary.name)}</span>
        </p>
      )}
      <div className="imp-panel-actions">
        <button type="button" className="btn small" aria-haspopup="dialog" disabled={!started} onClick={() => setOpen(true)} data-imp-open>
          <Icon name="upload" size={14} />
          {IMPORT_TEXT.open}
        </button>
      </div>
      {open && (
        <ImportDialog
          state={state}
          desktop={desktop}
          onChoose={() => void choose()}
          onCancel={cancel}
          onClose={close}
          onQuality={(quality) => dispatch({ type: 'quality', quality })}
          onApply={applyQuality}
          onMemory={answerMemory}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the dialog

export interface ImportDialogProps {
  state: ImportState;
  /** The desktop app (STEP and IGES import). */
  desktop: boolean;
  onChoose(): void;
  onCancel(): void;
  onClose(): void;
  onQuality(q: CadQuality): void;
  /** Runs the last import again at the chosen quality. */
  onApply(): void;
  /** The memory question's answer: true goes on. */
  onMemory(go: boolean): void;
}

export function ImportDialog({ state, desktop, onChoose, onCancel, onClose, onQuality, onApply, onMemory }: ImportDialogProps) {
  const active = isActive(state.stage);
  const memoryId = useId();
  // the memory question starts on Cancel, so a repeated Enter cannot start a risky read at once
  const stayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (state.stage === 'confirmMemory') stayRef.current?.focus();
  }, [state.stage]);
  // Each stage swaps the action buttons, so the focused one (Choose a file, or Cancel import once it is disabled) can
  // go away. Then the focus moves to the new stage's main action (the dialog itself while every action is disabled),
  // so Tab stays in the dialog and a screen reader keeps its place.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.stage === 'confirmMemory') return;
    const modal = bodyRef.current?.closest<HTMLElement>('.modal');
    if (!modal) return;
    const a = document.activeElement as HTMLElement | null;
    const lost = !a || a === document.body || a === modal || (modal.contains(a) && (a as HTMLButtonElement).disabled === true);
    if (!lost) return;
    const buttons = modal.querySelectorAll<HTMLButtonElement>('.modal-actions button:not([disabled])');
    (buttons[buttons.length - 1] ?? modal).focus({ preventScroll: true });
  }, [state.stage, state.canceling]);

  let actions: ReactNode;
  if (active) {
    actions = (
      <button key="cancel" type="button" className="btn stop" onClick={onCancel} disabled={state.canceling || state.stage === 'showing'} data-imp-cancel>
        <Icon name="stop" size={14} />
        {state.canceling ? IMPORT_TEXT.canceling : IMPORT_TEXT.cancel}
      </button>
    );
  } else if (state.stage === 'confirmMemory') {
    actions = (
      <Fragment key="memory">
        <button type="button" ref={stayRef} className="btn" onClick={() => onMemory(false)}>
          {IMPORT_TEXT.memoryCancel}
        </button>
        <button type="button" className="btn warn" onClick={() => onMemory(true)} data-imp-memory-go>
          {IMPORT_TEXT.memoryGo}
        </button>
      </Fragment>
    );
  } else if (state.stage === 'done') {
    actions = (
      <Fragment key="done">
        <button type="button" className="btn" onClick={onChoose}>
          <Icon name="upload" size={14} />
          {IMPORT_TEXT.chooseAnother}
        </button>
        <button type="button" className="btn primary" onClick={onClose}>
          {IMPORT_TEXT.done}
        </button>
      </Fragment>
    );
  } else {
    actions = (
      <Fragment key={state.stage}>
        <button type="button" className="btn" onClick={onClose}>
          {IMPORT_TEXT.close}
        </button>
        <button type="button" className="btn primary" onClick={onChoose} data-imp-choose>
          <Icon name="upload" size={14} />
          {IMPORT_TEXT.choose}
        </button>
      </Fragment>
    );
  }

  return (
    <Modal
      title={IMPORT_TEXT.title}
      onClose={onClose}
      width="min(620px, calc(100vw - 32px))"
      role={state.stage === 'confirmMemory' ? 'alertdialog' : 'dialog'}
      describedBy={state.stage === 'confirmMemory' ? memoryId : undefined}
      actions={actions}
    >
      <div className="imp" ref={bodyRef} data-imp-stage={state.stage}>
        <LiveStage state={state} />
        {active && <Progress state={state} />}
        {state.stage === 'confirmMemory' && state.memory && (
          <div className="imp-box imp-warn" id={memoryId}>
            <p className="imp-box-title">
              <Icon name="alert" size={16} />
              <span>{IMPORT_TEXT.memoryTitle}</span>
            </p>
            <p>{memoryText(state.memory.estimateBytes, state.memory.freeBytes)}</p>
            <p>{IMPORT_TEXT.memoryNext}</p>
          </div>
        )}
        {state.stage === 'done' && state.summary && <Summary state={state} onQuality={onQuality} onApply={onApply} />}
        {state.stage === 'error' && state.error && (
          <div className="imp-box imp-error" role="alert" data-imp-error={state.error.kind}>
            <p className="imp-box-title">
              <Icon name="alert" size={16} />
              <span>{state.error.message}</span>
            </p>
            {state.error.next && <p>{state.error.next}</p>}
          </div>
        )}
        {state.stage === 'canceled' && (
          <p className="imp-line">
            <Icon name="info" size={15} />
            <span>{IMPORT_TEXT.canceled}</span>
          </p>
        )}
        {(state.stage === 'idle' || state.stage === 'error' || state.stage === 'canceled') && (
          <Choose state={state} desktop={desktop} onQuality={onQuality} howToOpen={state.error?.kind === 'desktopOnly'} />
        )}
      </div>
    </Modal>
  );
}

/** The polite announcement of the stage (not the ticking time). */
function LiveStage({ state }: { state: ImportState }) {
  let text = '';
  if (isActive(state.stage)) {
    text = state.canceling ? IMPORT_TEXT.canceling : stageLabel(state);
  } else if (state.stage === 'done' && state.summary) text = IMPORT_TEXT.shown(state.summary.name);
  else if (state.stage === 'canceled') text = IMPORT_TEXT.canceled;
  else if (state.stage === 'confirmMemory') text = IMPORT_TEXT.memoryTitle;
  return (
    <p className="sr-only" role="status" aria-live="polite">
      {text}
    </p>
  );
}

function stageLabel(state: Pick<ImportState, 'stage' | 'attempt'>): string {
  if (!isActive(state.stage)) return '';
  const base = STAGE_TEXT[state.stage];
  return state.stage === 'simplifying' && state.attempt > 0 ? `${base} (try ${state.attempt})` : base;
}

const MARK_ICON: Record<'done' | 'current' | 'waiting', IconName> = { done: 'check', current: 'refresh', waiting: 'clock' };

function Progress({ state }: { state: ImportState }) {
  const time = timeText(state);
  const marks = stageMarks(state);
  const words = { done: IMPORT_TEXT.stageDone, current: IMPORT_TEXT.stageNow, waiting: IMPORT_TEXT.stageWaiting };
  return (
    <div className="imp-progress" data-imp-progress>
      <p className="imp-file">
        <Icon name="file" size={15} />
        <span className="imp-wrap">
          {state.fileName}, {QUALITY_TEXT[state.quality].label.toLowerCase()} quality
        </span>
      </p>
      <ol className="imp-stages" aria-label="Import stages">
        {marks.map((m) => (
          <li key={m.stage} className={`imp-stage is-${m.mark}`} aria-current={m.mark === 'current' ? 'step' : undefined}>
            {m.mark === 'current' ? <span className="spinner" aria-hidden /> : <Icon name={MARK_ICON[m.mark]} size={15} />}
            <span className="imp-stage-name">{m.mark === 'current' ? stageLabel(state) : m.label}</span>
            <span className="imp-stage-state">{words[m.mark]}</span>
          </li>
        ))}
      </ol>
      <p className="imp-time">
        <Icon name="clock" size={15} />
        <span>{time.elapsed}</span>
      </p>
      {time.estimate && <p className="hint imp-wrap">{time.estimate}</p>}
      <p className="hint imp-wrap">{IMPORT_TEXT.cancelHint}</p>
    </div>
  );
}

function QualityPicker({ value, onChange }: { value: CadQuality; onChange(q: CadQuality): void }) {
  return (
    <div className="imp-quality">
      <p className="imp-section-title">{IMPORT_TEXT.qualityTitle}</p>
      <Seg<CadQuality>
        value={value}
        ariaLabel={IMPORT_TEXT.qualityTitle}
        options={QUALITY_ORDER.map((q) => ({ value: q, label: QUALITY_TEXT[q].label, title: QUALITY_TEXT[q].hint }))}
        onChange={onChange}
      />
      <p className="hint imp-wrap">{QUALITY_TEXT[value].hint}</p>
    </div>
  );
}

function Choose({ state, desktop, onQuality, howToOpen }: { state: ImportState; desktop: boolean; onQuality(q: CadQuality): void; howToOpen: boolean }) {
  return (
    <>
      <p className="imp-wrap">{IMPORT_TEXT.intro}</p>
      <div className="imp-block">
        <p className="imp-section-title">{IMPORT_TEXT.formatsTitle}</p>
        <ul className="imp-formats" data-imp-formats>
          {FORMAT_ROWS.map((f) => {
            const ok = desktop || !f.desktopOnly;
            return (
              <li key={f.name} className={ok ? '' : 'is-off'}>
                <Icon name={ok ? 'check' : 'desktop'} size={15} />
                <span className="imp-format-name">{f.name}</span>
                <span className={`badge ${ok ? 'ok' : 'off'}`}>{f.desktopOnly ? (desktop ? IMPORT_TEXT.desktopApp : IMPORT_TEXT.desktopOnly) : IMPORT_TEXT.anywhere}</span>
              </li>
            );
          })}
        </ul>
        {!desktop && (
          <p className="imp-line">
            <Icon name="info" size={15} />
            <span>{IMPORT_TEXT.browserNote}</span>
          </p>
        )}
        {!desktop && <p className="hint imp-wrap">{IMPORT_TEXT.sideFiles}</p>}
      </div>
      <QualityPicker value={state.quality} onChange={onQuality} />
      <details className="imp-howto" open={howToOpen || undefined}>
        <summary>{IMPORT_TEXT.howTo}</summary>
        <div className="imp-howto-body">
          {HOW_TO.map((h) => (
            <section key={h.program}>
              <h3>{h.program}</h3>
              <ol>
                {h.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </section>
          ))}
          {!desktop && <p className="hint imp-wrap">{IMPORT_TEXT.howToBrowser}</p>}
          <p className="hint imp-wrap">{IMPORT_TEXT.howToTip}</p>
        </div>
      </details>
    </>
  );
}

function Summary({ state, onQuality, onApply }: { state: ImportState; onQuality(q: CadQuality): void; onApply(): void }) {
  const s = state.summary;
  if (!s) return null;
  return (
    <div className="imp-summary" data-imp-summary>
      <p className="imp-line imp-ok">
        <Icon name="check" size={15} />
        <span>{IMPORT_TEXT.shown(s.name)}</span>
      </p>
      <dl className="kv imp-kv">
        <dt>{IMPORT_TEXT.trianglesBefore}</dt>
        <dd>{formatCount(s.originalTriangles)}</dd>
        <dt>{IMPORT_TEXT.trianglesAfter}</dt>
        <dd>
          {formatCount(s.triangles)} ({QUALITY_TEXT[s.quality].label.toLowerCase()})
        </dd>
        <dt>{IMPORT_TEXT.parts}</dt>
        <dd>{formatCount(s.parts)}</dd>
      </dl>
      {s.fromCache && <p className="hint imp-wrap">{IMPORT_TEXT.fromCache}</p>}
      {s.warnings.length > 0 && (
        <ul className="imp-warnings">
          {s.warnings.map((w) => (
            <li key={w}>
              <Icon name="alert" size={15} />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}
      <QualityPicker value={state.quality} onChange={onQuality} />
      <div className="imp-apply">
        <button type="button" className="btn small" onClick={onApply} disabled={state.quality === s.quality} data-imp-apply>
          <Icon name="refresh" size={14} />
          {IMPORT_TEXT.applyQuality}
        </button>
      </div>
      <p className="hint imp-wrap">{IMPORT_TEXT.sessionNote}</p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ audit states

/** The Import CAD state names, in order (the last closes the dialog, so later states see the page). */
export const IMPORT_AUDIT_STATES = [
  'Import CAD: choose a file',
  'Import CAD: reading',
  'Import CAD: simplifying',
  'Import CAD: memory warning',
  'Import CAD: error',
  'Import CAD: done',
  'Import CAD: panel',
] as const;

interface AuditHooks {
  dispatch(a: ImportAction): void;
  setOpen(open: boolean): void;
  root: { current: HTMLDivElement | null };
}

/** The audit states: each puts the dialog in one made-up state (no file is read). */
function importAuditStates(h: AuditHooks): Field3dAuditState[] {
  const MB = 1024 * 1024;
  const run = async (steps: ImportAction[], open = true) => {
    // the same page whichever state ran before: the POI editor (the state before these) closes first
    usePoiStore.getState().select(null);
    h.dispatch({ type: 'reset' });
    for (const a of steps) h.dispatch(a);
    h.setOpen(open);
    await frames();
    if (!open) h.root.current?.scrollIntoView({ block: 'nearest' });
    await frames();
  };
  const now = () => Date.now();
  const startStl = (): ImportAction => ({ type: 'start', jobId: 'audit', fileName: 'robot.stl', format: 'stl', quality: 'medium', fileBytes: 48 * MB, at: now() - 42_000 });
  const startStep = (): ImportAction => ({ type: 'start', jobId: 'audit', fileName: 'robot.step', format: 'step', quality: 'medium', fileBytes: 160 * MB, at: now() - 3_000 });
  return [
    { name: IMPORT_AUDIT_STATES[0], enter: () => run([]) },
    {
      name: IMPORT_AUDIT_STATES[1],
      enter: () => run([startStl(), { type: 'progress', event: { jobId: 'audit', stage: 'reading', elapsedMs: 42_000, estimateMs: 150_000 }, at: now() }]),
    },
    {
      name: IMPORT_AUDIT_STATES[2],
      enter: () =>
        run([
          startStl(),
          { type: 'progress', event: { jobId: 'audit', stage: 'building', elapsedMs: 40_000 }, at: now() },
          { type: 'progress', event: { jobId: 'audit', stage: 'simplifying', elapsedMs: 42_000, attempt: 2 }, at: now() },
        ]),
    },
    { name: IMPORT_AUDIT_STATES[3], enter: () => run([startStep(), { type: 'confirmMemory', estimateBytes: 160 * MB * 60, freeBytes: 6 * 1024 * MB }]) },
    {
      name: IMPORT_AUDIT_STATES[4],
      enter: () =>
        run([
          startStep(),
          {
            type: 'error',
            error: new Error('This file is over 200 MB, too big to import. Export the robot without fasteners and small hardware, or export it as STL, and try again.'),
          },
        ]),
    },
    {
      name: IMPORT_AUDIT_STATES[5],
      enter: () =>
        run([
          startStl(),
          {
            type: 'imported',
            summary: {
              name: 'Robot',
              triangles: 149_872,
              originalTriangles: 1_204_388,
              parts: 14,
              quality: 'medium',
              fromCache: false,
              warnings: ['A material file was not found, so its parts are gray: robot.mtl.'],
            },
          },
          { type: 'show' },
          { type: 'done', at: now() },
        ]),
    },
    { name: IMPORT_AUDIT_STATES[6], enter: () => run([], false) },
  ];
}
