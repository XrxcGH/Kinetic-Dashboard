// The 3D Field page's AdvantageScope panel and its dialogs (item 8 plan S25; ROBOT3D-SPEC §3b): a team opens an
// AdvantageScope robot folder in Kinetic, and uses its Kinetic model in AdvantageScope, without writing a config.json
// by hand. The folder work runs in the CAD utility process (cad.importAdvantageScope and cad.exportAdvantageScope;
// electron/cad/advantageScopeFolder.ts), since the renderer's Content-Security-Policy refuses the glTF WebAssembly.
//
// - Import folder: the folder pick, then progress with Cancel, the memory question for a very large folder, and a
//   summary (parts, cameras, and moving parts, which still need a robot value). The model shows in the 3D view the way
//   Import CAD shows one (written into <userData>/cad-preview, read back, and set on the view), placed as Align and save
//   places any import, with the folder's cameras and pivots moved along (shared/cad/advantageScope.ts
//   ascopePreviewPlacement). Saving stays in Align and save.
// - Export for AdvantageScope: says what it writes and from where (the model saved by Align and save), asks for the
//   folder, asks before replacing an existing Robot_<Name> folder, and ends with Done and Show in folder.
// - In a browser (no native API), one line says both work in the desktop app.
//
// States are an icon and words, never color alone; progress is announced in a polite live region. Audit states (made-up
// values only, nothing is read or written) register through addField3dAuditStates at the end of this file.
import { useEffect, useRef, type ReactNode } from 'react';
import { create } from 'zustand';
import { Icon } from '../../components/icons';
import { Modal } from '../../components/Modal';
import { getAppSetting } from '../../lib/appSettings';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { ipcErrorText, isElectron, native, onNative } from '../../lib/ipc';
import { plural } from '../../lib/text';
import { newJobId, PREVIEW_FOLDER, PREVIEW_GLB } from '../../field/3d/import/importClient';
import { joinPath, MODEL_GLB_NAME, MODEL_SIDECAR_NAME, saveFolderFor, sizeText, useModelStore, type SavePlace } from '../../field/3d/modelStore';
import { emptyRobot3d, parseRobot3d, robot3dToJson } from '../../../shared/robot3d';
import { ascopeFolderName, ascopePreviewPlacement, exportCameraPois, shiftSeed } from '../../../shared/cad/advantageScope';
import type { CadProgressEvent } from '../../../shared/ipc';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import type { Field3dPanelContext } from './panels';
import './advantageScope.css';

// ------------------------------------------------------------------------------------------------ words

/** Words (sentence case, American English; the copy lint reads them). */
export const ASCOPE_UI = {
  intro: 'Open an AdvantageScope robot folder here, or use this robot’s model in AdvantageScope.',
  importOpen: 'Import folder…',
  exportOpen: 'Export for AdvantageScope…',
  desktopOnly: 'Import and export AdvantageScope folders in the desktop app.',
  importTitle: 'Import from AdvantageScope',
  importPick: 'Choose an AdvantageScope robot folder',
  exportTitle: 'Export for AdvantageScope',
  exportPick: 'Choose where to put the robot folder',
  stageImport: { reading: 'Reading the folder', building: 'Building parts', simplifying: 'Simplifying', writing: 'Preparing the view', showing: 'Showing it in the view' },
  stageExport: { reading: 'Reading the saved model', building: 'Building the model files', simplifying: 'Building the model files', writing: 'Writing the folder', showing: 'Writing the folder' },
  cancel: 'Cancel',
  canceling: 'Canceling…',
  close: 'Close',
  done: 'Done',
  chooseAnother: 'Choose another folder…',
  chooseFolder: 'Choose a folder…',
  importCanceled: 'Import canceled. The 3D view did not change.',
  exportCanceled: 'Export canceled. Nothing was written.',
  memoryTitle: 'This folder may need more memory than is free',
  memoryText: (need: string, free: string) => `Reading it may use about ${need}, and this computer has ${free} free. Close other programs first if you can.`,
  memoryGo: 'Import anyway',
  shown: (name: string) => `Showing ${name} in the 3D view.`,
  parts: 'Parts',
  cameras: 'Cameras',
  moving: 'Moving parts',
  needValue: 'Each moving part still needs a robot value. Set it under Components.',
  saveNote: 'To keep this model, save it under Align and save.',
  defaults: 'Kinetic used a default for these values in config.json:',
  showFailed: 'Kinetic could not show this model. Try the import again.',
  memoryFailed: 'This folder needs more memory than is free. Close other programs, and try again.',
  writes: (folder: string) => `Writes ${folder}: config.json, model.glb, and a model file for each moving part.`,
  from: (place: SavePlace) =>
    place === 'project' ? 'From the model saved in the project. Choose the folder AdvantageScope reads custom robots from.' : 'From the model saved in Kinetic’s own folder. Choose the folder AdvantageScope reads custom robots from.',
  counts: (cameras: number, components: number) => `${plural(cameras, 'camera')} and ${plural(components, 'moving part')} go with it.`,
  checking: 'Looking for the saved model…',
  noSaved: 'There is no saved model to export. Save the model first in Align and save, then export it.',
  replaceTitle: 'Replace the folder?',
  replaceText: (folder: string) => `${folder} is already in this folder. Kinetic removes it and writes a new one.`,
  replaceKeep: 'Keep it',
  replaceGo: 'Replace',
  wrote: (folder: string, files: number, size: string) => `Wrote ${folder}: ${plural(files, 'file')}, ${size}.`,
  showInFolder: 'Show in folder',
  imported: (name: string) => `Showing ${name} from AdvantageScope.`,
  exported: (folder: string) => `Exported ${folder}.`,
} as const;

// ------------------------------------------------------------------------------------------------ state

type Stage = Exclude<CadProgressEvent['stage'], 'done'> | 'showing';

export interface ImportSummaryView {
  name: string;
  parts: number;
  cameras: number;
  components: number;
  warnings: string[];
}

export type ImportPhase =
  | { kind: 'running'; stage: Stage; canceling: boolean }
  | { kind: 'memory'; estimateBytes: number; freeBytes: number }
  | { kind: 'done'; summary: ImportSummaryView }
  | { kind: 'error'; message: string }
  | { kind: 'canceled' };

/** The saved model an export reads: its folder, where that is, and what it holds. */
export interface ExportSource {
  dir: string;
  place: SavePlace;
  /** False when the folder has no saved model. */
  exists: boolean;
  folderName: string;
  cameras: number;
  components: number;
}

export type ExportPhase =
  | { kind: 'ready'; source: ExportSource | null }
  | { kind: 'running'; stage: Stage; canceling: boolean }
  | { kind: 'replace'; folder: string; dest: string }
  | { kind: 'done'; folder: string; files: number; bytes: number }
  | { kind: 'error'; message: string }
  | { kind: 'canceled' };

interface AscopeView {
  /** The audit's made-up view (null outside the audit): desktop or browser. */
  audit: { desktop: boolean } | null;
  imp: ImportPhase | null;
  exp: ExportPhase | null;
  /** The panel's last result line. */
  status: string;
}

const useAscopeView = create<AscopeView>(() => ({ audit: null, imp: null, exp: null, status: '' }));
const setView = (patch: Partial<AscopeView>) => useAscopeView.setState(patch);

const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** The size in words for the memory question. */
function bytesText(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** The save folder (modelStore.ts saveFolderFor) and what its saved model holds. */
async function exportSource(): Promise<ExportSource> {
  const project = ((await getAppSetting<string>('projectDir')) ?? '').trim();
  const hasTeamCode = project ? await native.fs.exists(joinPath(project, 'TeamCode')).catch(() => false) : false;
  const target = saveFolderFor(project, hasTeamCode, (await native.app.info()).userDataDir);
  const none: ExportSource = { dir: target.dir, place: target.place, exists: false, folderName: '', cameras: 0, components: 0 };
  const [glb, json] = await Promise.all([
    native.fs.exists(joinPath(target.dir, MODEL_GLB_NAME)).catch(() => false),
    native.fs.exists(joinPath(target.dir, MODEL_SIDECAR_NAME)).catch(() => false),
  ]);
  if (!glb || !json) return none;
  const sidecar = parseRobot3d(await native.fs.readText(joinPath(target.dir, MODEL_SIDECAR_NAME)).catch(() => '')).value;
  if (!sidecar) return none;
  return { ...none, exists: true, folderName: ascopeFolderName(sidecar.name), cameras: exportCameraPois(sidecar.pois).length, components: sidecar.components.length };
}

// ------------------------------------------------------------------------------------------------ the panel

export default function AdvantageScopePanel({ ctx }: { ctx: Field3dPanelContext }) {
  const { audit, imp, exp, status } = useAscopeView();
  const desktop = audit ? audit.desktop : isElectron;
  const started = ctx.layers.length > 0;
  const rootRef = useRef<HTMLDivElement>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  /** The running job: its id now (the import runs two jobs) and whether it was canceled. */
  const job = useRef<{ jobId: string; canceled: boolean } | null>(null);
  const memoryAnswer = useRef<((go: boolean) => void) | null>(null);
  const source = useRef<ExportSource | null>(null);
  const busy = imp?.kind === 'running' || imp?.kind === 'memory' || exp?.kind === 'running';

  // a job still running when the page goes away is canceled; audit values go too
  useEffect(
    () => () => {
      const j = job.current;
      if (j && !j.canceled) {
        j.canceled = true;
        if (j.jobId) void native.cad.cancel(j.jobId).catch(() => {});
      }
      memoryAnswer.current?.(false);
      setView({ audit: null, imp: null, exp: null });
    },
    [],
  );

  // UI audit states (a no-op outside the audit), once the 3D view has started
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    return addAscopeAuditStates(() => rootRef.current?.scrollIntoView({ block: 'nearest' }));
  }, [started]);

  const track = (stageOf: (s: Stage) => Partial<AscopeView>) =>
    onNative('cad.progress', (e) => {
      const j = job.current;
      if (j && !j.canceled && e.jobId === j.jobId && e.stage !== 'done') setView(stageOf(e.stage));
    });

  const runImport = async (folder: string) => {
    const j = { jobId: newJobId('ascope'), canceled: false };
    job.current = j;
    setView({ imp: { kind: 'running', stage: 'reading', canceling: false } });
    const off = track((stage) => ({ imp: { kind: 'running', stage, canceling: false } }));
    const canceled = () => setView({ imp: { kind: 'canceled' } });
    try {
      let res = await native.cad.importAdvantageScope(folder, { jobId: j.jobId });
      if (res.status === 'confirmMemory') {
        const { estimateBytes, freeBytes } = res;
        setView({ imp: { kind: 'memory', estimateBytes, freeBytes } });
        const go = await new Promise<boolean>((resolve) => {
          memoryAnswer.current = resolve;
        });
        memoryAnswer.current = null;
        if (!go || j.canceled) return canceled();
        j.jobId = newJobId('ascope');
        setView({ imp: { kind: 'running', stage: 'reading', canceling: false } });
        res = await native.cad.importAdvantageScope(folder, { jobId: j.jobId, allowLowMemory: true });
      }
      if (j.canceled || res.status === 'canceled') return canceled();
      if (res.status !== 'ok') throw new Error(ASCOPE_UI.memoryFailed);
      // placed as Align and save places any import; the cameras and pivots move with the model
      const { alignment, shiftIn } = ascopePreviewPlacement(res.bbox, useModelStore.getState().tracking);
      const seed = shiftSeed(res.seed, shiftIn);
      const dir = joinPath((await native.app.info()).userDataDir, PREVIEW_FOLDER);
      await native.fs.mkdir(dir);
      await native.fs.writeText(joinPath(dir, MODEL_SIDECAR_NAME), robot3dToJson({ ...emptyRobot3d(seed.name), pois: seed.pois, components: seed.components }));
      if (j.canceled) return canceled();
      j.jobId = newJobId('export');
      setView({ imp: { kind: 'running', stage: 'writing', canceling: false } });
      const ex = await native.cad.export(res.key, { jobId: j.jobId, quality: res.quality, fileName: PREVIEW_GLB, alignment }, dir);
      if (j.canceled || ex.status === 'canceled') return canceled();
      if (!ex.glbPath || !ex.jsonPath) throw new Error(ASCOPE_UI.showFailed);
      const [bytes, text] = await Promise.all([native.fs.readBinary(ex.glbPath), native.fs.readText(ex.jsonPath)]);
      if (j.canceled) return canceled();
      setView({ imp: { kind: 'running', stage: 'showing', canceling: false } });
      let sidecar: unknown = null;
      try {
        sidecar = JSON.parse(text);
      } catch {
        sidecar = null;
      }
      await ctxRef.current.setRobotModel({ name: seed.name, bytes, sidecar });
      await frames();
      if (j.canceled) return;
      const robot = ctxRef.current.robot;
      if (robot.kind !== 'model' || robot.fallback) throw new Error(robot.fallback ? `${ASCOPE_UI.showFailed} ${robot.fallback}` : ASCOPE_UI.showFailed);
      setView({
        imp: { kind: 'done', summary: { name: seed.name, parts: res.parts.length, cameras: seed.pois.length, components: seed.components.length, warnings: seed.warnings } },
        status: ASCOPE_UI.imported(seed.name),
      });
    } catch (e) {
      if (!j.canceled) setView({ imp: { kind: 'error', message: ipcErrorText(e) } });
    } finally {
      off();
      if (job.current === j) job.current = null;
    }
  };

  const pickImport = async () => {
    const folder = await native.dialog.openFolder(ASCOPE_UI.importPick).catch(() => null);
    if (folder) void runImport(folder);
  };

  const cancelJob = (which: 'imp' | 'exp') => {
    const j = job.current;
    if (j && !j.canceled) {
      j.canceled = true;
      if (j.jobId) void native.cad.cancel(j.jobId).catch(() => {});
    }
    memoryAnswer.current?.(false);
    setView(which === 'imp' ? { imp: { kind: 'canceled' } } : { exp: { kind: 'canceled' } });
  };

  const closeImport = () => {
    if (imp?.kind === 'running' || imp?.kind === 'memory') cancelJob('imp');
    setView({ imp: null });
  };

  const openExport = async () => {
    source.current = null;
    setView({ exp: { kind: 'ready', source: null } });
    try {
      const s = await exportSource();
      source.current = s;
      if (useAscopeView.getState().exp?.kind === 'ready') setView({ exp: { kind: 'ready', source: s } });
    } catch (e) {
      setView({ exp: { kind: 'error', message: ipcErrorText(e) } });
    }
  };

  const runExport = async (dest: string, replace: boolean) => {
    const s = source.current;
    if (!s) return;
    const j = { jobId: newJobId('ascope-export'), canceled: false };
    job.current = j;
    setView({ exp: { kind: 'running', stage: 'reading', canceling: false } });
    const off = track((stage) => ({ exp: { kind: 'running', stage, canceling: false } }));
    try {
      const res = await native.cad.exportAdvantageScope({ jobId: j.jobId, sourceDir: s.dir, replace }, dest);
      if (j.canceled || res.status === 'canceled') return setView({ exp: { kind: 'canceled' } });
      if (res.status === 'confirmReplace') return setView({ exp: { kind: 'replace', folder: res.folder, dest } });
      setView({ exp: { kind: 'done', folder: res.folder, files: res.files.length, bytes: res.bytes }, status: ASCOPE_UI.exported(baseName(res.folder)) });
    } catch (e) {
      if (!j.canceled) setView({ exp: { kind: 'error', message: ipcErrorText(e) } });
    } finally {
      off();
      if (job.current === j) job.current = null;
    }
  };

  const pickExport = async () => {
    const dest = await native.dialog.openFolder(ASCOPE_UI.exportPick).catch(() => null);
    if (dest) void runExport(dest, false);
  };

  const closeExport = () => {
    if (exp?.kind === 'running') cancelJob('exp');
    setView({ exp: null });
  };

  return (
    <div className="asc" ref={rootRef} data-asc>
      {desktop ? (
        <>
          <p className="hint">{ASCOPE_UI.intro}</p>
          <div className="asc-actions">
            <button type="button" className="btn small" aria-haspopup="dialog" disabled={!started || busy} onClick={() => void pickImport()} data-asc-import>
              <Icon name="upload" size={14} />
              {ASCOPE_UI.importOpen}
            </button>
            <button type="button" className="btn small" aria-haspopup="dialog" disabled={!started || busy} onClick={() => void openExport()} data-asc-export>
              <Icon name="download" size={14} />
              {ASCOPE_UI.exportOpen}
            </button>
          </div>
          <div className="asc-status" role="status" aria-live="polite">
            {status && (
              <p className="asc-line">
                <Icon name="check" size={15} />
                <span>{status}</span>
              </p>
            )}
          </div>
        </>
      ) : (
        <p className="asc-line" data-asc-desktop-only>
          <Icon name="desktop" size={15} />
          <span>{ASCOPE_UI.desktopOnly}</span>
        </p>
      )}
      {imp && (
        <ImportDialog
          phase={imp}
          onCancel={() => cancelJob('imp')}
          onClose={closeImport}
          onMemory={(go) => memoryAnswer.current?.(go)}
          onChoose={() => {
            setView({ imp: null });
            void pickImport();
          }}
        />
      )}
      {exp && (
        <ExportDialog
          phase={exp}
          onCancel={() => cancelJob('exp')}
          onClose={closeExport}
          onChoose={() => void pickExport()}
          onReplace={(go) => {
            if (exp.kind !== 'replace') return;
            if (go) void runExport(exp.dest, true);
            else setView({ exp: { kind: 'ready', source: source.current } });
          }}
          onShow={(folder) => void native.shell.showItemInFolder(folder).catch(() => {})}
        />
      )}
    </div>
  );
}

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

// ------------------------------------------------------------------------------------------------ the dialogs

/**
 * Keeps the focus inside the dialog when its actions change (a stage swaps them, so the focused one can go away): then
 * the last enabled action gets it, else the dialog itself.
 */
function useKeepFocus(phaseKey: string) {
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const modal = bodyRef.current?.closest<HTMLElement>('.modal');
    if (!modal) return;
    const a = document.activeElement as HTMLElement | null;
    const lost = !a || a === document.body || a === modal || (modal.contains(a) && (a as HTMLButtonElement).disabled === true);
    if (!lost) return;
    const buttons = modal.querySelectorAll<HTMLButtonElement>('.modal-actions button:not([disabled])');
    (buttons[buttons.length - 1] ?? modal).focus({ preventScroll: true });
  }, [phaseKey]);
  return bodyRef;
}

function Running({ label }: { label: string }) {
  return (
    <p className="asc-line asc-now" data-asc-running>
      <span className="spinner" aria-hidden />
      <span>{label}</span>
    </p>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div className="asc-error" role="alert" data-asc-error>
      <Icon name="alert" size={16} />
      <span>{message}</span>
    </div>
  );
}

interface ImportDialogProps {
  phase: ImportPhase;
  onCancel(): void;
  onClose(): void;
  onMemory(go: boolean): void;
  onChoose(): void;
}

function ImportDialog({ phase, onCancel, onClose, onMemory, onChoose }: ImportDialogProps) {
  const bodyRef = useKeepFocus(phase.kind === 'running' ? `running-${phase.canceling}` : phase.kind);
  const stayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase.kind === 'memory') stayRef.current?.focus();
  }, [phase.kind]);
  let actions: ReactNode;
  let live = '';
  if (phase.kind === 'running') {
    live = phase.canceling ? ASCOPE_UI.canceling : ASCOPE_UI.stageImport[phase.stage];
    actions = (
      <button type="button" className="btn stop" onClick={onCancel} disabled={phase.canceling || phase.stage === 'showing'} data-asc-cancel>
        <Icon name="stop" size={14} />
        {phase.canceling ? ASCOPE_UI.canceling : ASCOPE_UI.cancel}
      </button>
    );
  } else if (phase.kind === 'memory') {
    live = ASCOPE_UI.memoryTitle;
    actions = (
      <>
        <button type="button" ref={stayRef} className="btn" onClick={() => onMemory(false)}>
          {ASCOPE_UI.cancel}
        </button>
        <button type="button" className="btn warn" onClick={() => onMemory(true)}>
          {ASCOPE_UI.memoryGo}
        </button>
      </>
    );
  } else if (phase.kind === 'done') {
    live = ASCOPE_UI.shown(phase.summary.name);
    actions = (
      <button type="button" className="btn primary" onClick={onClose}>
        {ASCOPE_UI.done}
      </button>
    );
  } else {
    live = phase.kind === 'canceled' ? ASCOPE_UI.importCanceled : '';
    actions = (
      <>
        <button type="button" className="btn" onClick={onClose}>
          {ASCOPE_UI.close}
        </button>
        <button type="button" className="btn primary" onClick={onChoose}>
          <Icon name="upload" size={14} />
          {ASCOPE_UI.chooseAnother}
        </button>
      </>
    );
  }
  return (
    <Modal title={ASCOPE_UI.importTitle} onClose={onClose} width="min(560px, calc(100vw - 32px))" role={phase.kind === 'memory' ? 'alertdialog' : 'dialog'} actions={actions}>
      <div className="asc-dialog" ref={bodyRef} data-asc-dialog="import" data-asc-phase={phase.kind}>
        <p className="sr-only" role="status" aria-live="polite">
          {live}
        </p>
        {phase.kind === 'running' && <Running label={phase.canceling ? ASCOPE_UI.canceling : ASCOPE_UI.stageImport[phase.stage]} />}
        {phase.kind === 'memory' && (
          <div className="asc-warn">
            <p className="asc-title">
              <Icon name="alert" size={16} />
              <span>{ASCOPE_UI.memoryTitle}</span>
            </p>
            <p>{ASCOPE_UI.memoryText(bytesText(phase.estimateBytes), bytesText(phase.freeBytes))}</p>
          </div>
        )}
        {phase.kind === 'done' && <ImportSummary summary={phase.summary} />}
        {phase.kind === 'error' && <ErrorBox message={phase.message} />}
        {phase.kind === 'canceled' && (
          <p className="asc-line">
            <Icon name="info" size={15} />
            <span>{ASCOPE_UI.importCanceled}</span>
          </p>
        )}
      </div>
    </Modal>
  );
}

function ImportSummary({ summary: s }: { summary: ImportSummaryView }) {
  return (
    <div className="asc-summary" data-asc-summary>
      <p className="asc-line asc-ok">
        <Icon name="check" size={15} />
        <span>{ASCOPE_UI.shown(s.name)}</span>
      </p>
      <dl className="kv asc-kv">
        <dt>{ASCOPE_UI.parts}</dt>
        <dd>{s.parts.toLocaleString('en-US')}</dd>
        <dt>{ASCOPE_UI.cameras}</dt>
        <dd>{s.cameras.toLocaleString('en-US')}</dd>
        <dt>{ASCOPE_UI.moving}</dt>
        <dd>{s.components.toLocaleString('en-US')}</dd>
      </dl>
      {s.components > 0 && (
        <p className="asc-line">
          <Icon name="info" size={15} />
          <span>{ASCOPE_UI.needValue}</span>
        </p>
      )}
      {s.warnings.length > 0 && (
        <div className="asc-defaults">
          <p className="hint">{ASCOPE_UI.defaults}</p>
          <ul>
            {s.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="hint">{ASCOPE_UI.saveNote}</p>
    </div>
  );
}

interface ExportDialogProps {
  phase: ExportPhase;
  onCancel(): void;
  onClose(): void;
  onChoose(): void;
  onReplace(go: boolean): void;
  onShow(folder: string): void;
}

function ExportDialog({ phase, onCancel, onClose, onChoose, onReplace, onShow }: ExportDialogProps) {
  const bodyRef = useKeepFocus(phase.kind === 'running' ? `running-${phase.canceling}` : phase.kind === 'ready' ? `ready-${!!phase.source}` : phase.kind);
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase.kind === 'replace') keepRef.current?.focus();
  }, [phase.kind]);
  let actions: ReactNode;
  let live = '';
  if (phase.kind === 'running') {
    live = phase.canceling ? ASCOPE_UI.canceling : ASCOPE_UI.stageExport[phase.stage];
    actions = (
      <button type="button" className="btn stop" onClick={onCancel} disabled={phase.canceling} data-asc-cancel>
        <Icon name="stop" size={14} />
        {phase.canceling ? ASCOPE_UI.canceling : ASCOPE_UI.cancel}
      </button>
    );
  } else if (phase.kind === 'replace') {
    live = ASCOPE_UI.replaceTitle;
    actions = (
      <>
        <button type="button" ref={keepRef} className="btn" onClick={() => onReplace(false)}>
          {ASCOPE_UI.replaceKeep}
        </button>
        <button type="button" className="btn warn" onClick={() => onReplace(true)} data-asc-replace>
          {ASCOPE_UI.replaceGo}
        </button>
      </>
    );
  } else if (phase.kind === 'done') {
    live = ASCOPE_UI.wrote(baseName(phase.folder), phase.files, sizeText(phase.bytes));
    actions = (
      <>
        <button type="button" className="btn" onClick={() => onShow(phase.folder)} data-asc-show>
          <Icon name="folder" size={14} />
          {ASCOPE_UI.showInFolder}
        </button>
        <button type="button" className="btn primary" onClick={onClose}>
          {ASCOPE_UI.done}
        </button>
      </>
    );
  } else {
    const ready = phase.kind === 'ready' && !!phase.source?.exists;
    live = phase.kind === 'canceled' ? ASCOPE_UI.exportCanceled : '';
    actions = (
      <>
        <button type="button" className="btn" onClick={onClose}>
          {ASCOPE_UI.close}
        </button>
        {phase.kind !== 'ready' || ready ? (
          <button type="button" className="btn primary" onClick={onChoose} data-asc-choose>
            <Icon name="folder" size={14} />
            {phase.kind === 'ready' ? ASCOPE_UI.chooseFolder : ASCOPE_UI.chooseAnother}
          </button>
        ) : null}
      </>
    );
  }
  return (
    <Modal title={phase.kind === 'replace' ? ASCOPE_UI.replaceTitle : ASCOPE_UI.exportTitle} onClose={onClose} width="min(560px, calc(100vw - 32px))" role={phase.kind === 'replace' ? 'alertdialog' : 'dialog'} actions={actions}>
      <div className="asc-dialog" ref={bodyRef} data-asc-dialog="export" data-asc-phase={phase.kind}>
        <p className="sr-only" role="status" aria-live="polite">
          {live}
        </p>
        {phase.kind === 'ready' && <ExportReady source={phase.source} />}
        {phase.kind === 'running' && <Running label={phase.canceling ? ASCOPE_UI.canceling : ASCOPE_UI.stageExport[phase.stage]} />}
        {phase.kind === 'replace' && <p className="asc-wrap">{ASCOPE_UI.replaceText(baseName(phase.folder))}</p>}
        {phase.kind === 'done' && (
          <>
            <p className="asc-line asc-ok">
              <Icon name="check" size={15} />
              <span>{ASCOPE_UI.wrote(baseName(phase.folder), phase.files, sizeText(phase.bytes))}</span>
            </p>
            <p className="hint asc-path">{phase.folder}</p>
          </>
        )}
        {phase.kind === 'error' && <ErrorBox message={phase.message} />}
        {phase.kind === 'canceled' && (
          <p className="asc-line">
            <Icon name="info" size={15} />
            <span>{ASCOPE_UI.exportCanceled}</span>
          </p>
        )}
      </div>
    </Modal>
  );
}

function ExportReady({ source }: { source: ExportSource | null }) {
  if (!source) return <Running label={ASCOPE_UI.checking} />;
  if (!source.exists) return <ErrorBox message={ASCOPE_UI.noSaved} />;
  return (
    <>
      <p className="asc-line asc-strong">
        <Icon name="folder" size={15} />
        <span>{ASCOPE_UI.writes(source.folderName)}</span>
      </p>
      <p className="asc-wrap">{ASCOPE_UI.counts(source.cameras, source.components)}</p>
      <p className="hint">{ASCOPE_UI.from(source.place)}</p>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ audit states

/** The audit state names, in order (the last shows the browser line with no dialog). */
export const ASCOPE_AUDIT_STATES = [
  'AdvantageScope: panel',
  'AdvantageScope: import summary',
  'AdvantageScope: replace question',
  'AdvantageScope: export done',
  'AdvantageScope: error',
  'AdvantageScope: desktop only',
] as const;

/** Registers the states (after the other panels' states). Made-up values only. Returns the unregister. */
function addAscopeAuditStates(scrollTo: () => void): () => void {
  const prepare = async (view: Partial<AscopeView>) => {
    // dialogs an earlier state left open are closed first
    setView({ audit: null, imp: null, exp: null, status: '' });
    for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => ['Cancel', 'Close', 'Done'].includes(b.textContent?.trim() ?? ''))?.click();
    }
    await frames();
    setView({ audit: { desktop: true }, ...view });
    await frames();
    if (!view.imp && !view.exp) scrollTo();
    await frames();
  };
  const summary: ImportSummaryView = {
    name: 'Audit robot with a long model name from AdvantageScope',
    parts: 148,
    cameras: 2,
    components: 3,
    warnings: ['config.json cameras[1].fov: Expected a field of view between 0 and 180 degrees. 70 degrees was used.'],
  };
  const folder = 'C:\\Users\\Driver\\Documents\\AdvantageScope assets with a long folder name\\Robot_Audit_robot_with_a_long_model_name';
  const states: Field3dAuditState[] = [
    { name: ASCOPE_AUDIT_STATES[0], enter: () => prepare({ status: ASCOPE_UI.imported('Audit robot') }) },
    { name: ASCOPE_AUDIT_STATES[1], enter: () => prepare({ imp: { kind: 'done', summary } }) },
    { name: ASCOPE_AUDIT_STATES[2], enter: () => prepare({ exp: { kind: 'replace', folder, dest: '' } }) },
    { name: ASCOPE_AUDIT_STATES[3], enter: () => prepare({ exp: { kind: 'done', folder, files: 5, bytes: 3_400_000 } }) },
    {
      name: ASCOPE_AUDIT_STATES[4],
      enter: () =>
        prepare({
          imp: {
            kind: 'error',
            message: 'This folder has no config.json, so it is not an AdvantageScope robot folder. Choose the Robot_ folder that holds config.json and model.glb.',
          },
        }),
    },
    {
      name: ASCOPE_AUDIT_STATES[5],
      enter: async () => {
        await prepare({});
        setView({ audit: { desktop: false } });
        await frames();
      },
    },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  // a microtask later, so they list after the view's own states
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('r3-ascope', states);
  });
  return () => {
    gone = true;
    off?.();
    setView({ audit: null, imp: null, exp: null });
  };
}
