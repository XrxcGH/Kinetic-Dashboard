// The 3D Field page's Official field panel and dialog (Robot 3D, item 8 S29, ROBOT3D-SPEC §3c, plan C9). FIRST publishes
// its field CAD without a license, so Kinetic never includes it: the user downloads it from FIRST (the link opens the
// download page in their browser), imports it here, and it stays on this computer (<userData>/field-cad, through
// cad.importOfficialField). The dialog says how long it takes and how much memory it needs, shows the progress with
// Cancel, turns the official field on or off for the 3D view, and clears it.
//
// OFFICIAL_FIELD_PANEL is a Field3dPanelDef for panels.ts (registered there by one line; S3W15 amendment W15-a). The
// import job lives in this module, not in the dialog, so closing the dialog keeps it running and opening it again shows
// its progress. The view reads the same store (field/3d/officialFieldMesh.ts).
//
// States are an icon and words; color is never the only sign. Every control is a native button, switch, or link, so
// Tab reaches it and screen readers read its name; the progress is a labeled progress bar with its stage in words.
import { useEffect, useId, useState } from 'react';
import { create } from 'zustand';
import type { CadProgressEvent, OfficialFieldInfo } from '../../../shared/ipc';
import { Icon, type IconName } from '../../components/icons';
import { askConfirm, Modal } from '../../components/Modal';
import { Switch } from '../../components/Switch';
import { field3dPreset } from '../../field/3d/fieldModel';
import {
  OFFICIAL_FIELD_MESSAGES, officialFieldAvailable, patchOfficialField, refreshOfficialFieldInfo, setOfficialFieldInfo, setOfficialFieldOn,
  useOfficialField, type OfficialFieldPresetState,
} from '../../field/3d/officialFieldMesh';
import { DEFAULT_FIELD_PRESET } from '../../field/presets';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { formatBytes } from '../../lib/format';
import { ipcErrorText, isElectron, native, onNative, openExternal } from '../../lib/ipc';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import type { Field3dPanelContext, Field3dPanelDef } from './panels';
import './officialField.css';

// ---------------------------------------------------------------------------------------------------------------
// Words (sentence case, American English; the copy lint reads them)
// ---------------------------------------------------------------------------------------------------------------

export const OFFICIAL_FIELD_TEXT = {
  panelTitle: 'Official field',
  dialogTitle: 'Official field CAD',
  notice: 'FIRST publishes this CAD without a license, so Kinetic does not include it. Download it from FIRST, then import it here; it stays on this computer.',
  download: 'Open the FIRST download page',
  downloadHint: (version: string) => `Download the STEP version (${version}). The zip works as it is.`,
  cost: 'For this season’s field the import takes about 1.5 minutes and 2 GB of memory.',
  noPreset: 'This field preset has no official field CAD, so the 3D view shows Kinetic’s field. Pick a season field in Settings, under Project.',
  notImported: 'Not imported on this computer. The 3D view shows Kinetic’s field.',
  imported: (when: string, size: string) => `Imported on ${when} (${size}).`,
  inUse: 'The 3D view shows the official field.',
  off: 'The 3D view shows Kinetic’s field.',
  loading: 'Loading the official field into the 3D view…',
  manage: 'Manage the official field',
  importFirst: 'Import the official field',
  choose: 'Choose the zip and import',
  chooseAgain: 'Choose a file and import again',
  pickTitle: 'Choose the field CAD zip or STEP file from FIRST',
  pickFilter: 'Field CAD (zip or STEP)',
  cancel: 'Cancel',
  canceled: 'Import canceled. Nothing was saved.',
  use: 'Use the official field in the 3D view',
  clear: 'Clear',
  clearTitle: 'Clear the official field?',
  clearMessage: 'Kinetic deletes it from this computer, and the 3D view shows Kinetic’s field. Import it again to use it.',
  cleared: 'Cleared. The 3D view shows Kinetic’s field.',
  done: 'Imported. The 3D view can show the official field now.',
  close: 'Close',
  memoryAsk: (need: string, free: string) =>
    `The import needs about ${need} of memory, and this computer has ${free} free. Close other programs, then import, or import anyway.`,
  importAnyway: 'Import anyway',
  progressName: 'Import progress',
  elapsed: (elapsed: string, estimate: string) => `${elapsed} so far, about ${estimate} in all.`,
  stages: {
    reading: 'Reading the field CAD',
    building: 'Building the parts',
    simplifying: 'Simplifying the model',
    writing: 'Saving the field model',
    done: 'Finishing',
  } as Record<CadProgressEvent['stage'], string>,
  attempt: (n: number) => `try ${n}`,
} as const;

/** The import time to show (the field run: about 1.5 minutes, plan C3). */
export const OFFICIAL_FIELD_ESTIMATE_MS = 90_000;

// ---------------------------------------------------------------------------------------------------------------
// The import job (module state, so it outlives the dialog)
// ---------------------------------------------------------------------------------------------------------------

export type OfficialImportPhase = 'idle' | 'importing' | 'confirmMemory' | 'done' | 'canceled' | 'error';

export interface OfficialImportState {
  open: boolean;
  phase: OfficialImportPhase;
  presetId: string;
  jobId: string;
  /** The chosen file (kept for Import anyway). */
  file: string;
  started: number;
  stage: CadProgressEvent['stage'];
  attempt: number;
  /** For confirmMemory. */
  estimateBytes: number;
  freeBytes: number;
  message: string;
}

const IDLE: OfficialImportState = {
  open: false,
  phase: 'idle',
  presetId: '',
  jobId: '',
  file: '',
  started: 0,
  stage: 'reading',
  attempt: 0,
  estimateBytes: 0,
  freeBytes: 0,
  message: '',
};

export const useOfficialImport = create<OfficialImportState>(() => ({ ...IDLE }));

let jobCount = 0;

function set(patch: Partial<OfficialImportState>) {
  useOfficialImport.setState(patch);
}

/** Opens the dialog for a preset (a finished job's message stays until the next one). */
export function openOfficialFieldDialog(presetId: string): void {
  const s = useOfficialImport.getState();
  if (s.phase === 'importing' || s.phase === 'confirmMemory') set({ open: true });
  else set({ ...IDLE, open: true, presetId });
  void refreshOfficialFieldInfo(presetId);
}

export function closeOfficialFieldDialog(): void {
  set({ open: false });
}

async function chooseFile(): Promise<string | null> {
  return native.dialog.openFile(OFFICIAL_FIELD_TEXT.pickTitle, [{ name: OFFICIAL_FIELD_TEXT.pickFilter, extensions: ['zip', 'step', 'stp'] }]);
}

/** Imports a file (asks for one when none is given), with progress, for the dialog's preset. */
export async function startOfficialImport(presetId: string, file?: string, allowLowMemory = false): Promise<void> {
  if (useOfficialImport.getState().phase === 'importing') return;
  let path = file ?? null;
  if (!path) {
    try {
      path = await chooseFile();
    } catch (e) {
      set({ phase: 'error', message: ipcErrorText(e) });
      return;
    }
  }
  if (!path) return;
  const jobId = `official-field-${Date.now()}-${++jobCount}`;
  set({ phase: 'importing', presetId, jobId, file: path, started: Date.now(), stage: 'reading', attempt: 0, message: '' });
  const off = onNative('cad.progress', (e) => {
    if (e.jobId !== jobId) return;
    set({ stage: e.stage, attempt: e.attempt ?? 0 });
  });
  try {
    const r = await native.cad.importOfficialField(path, presetId, { jobId, allowLowMemory });
    if (useOfficialImport.getState().jobId !== jobId) return;
    if (r.status === 'ok') {
      setOfficialFieldInfo(presetId, r.info);
      set({ phase: 'done', message: OFFICIAL_FIELD_TEXT.done });
    } else if (r.status === 'confirmMemory') {
      set({ phase: 'confirmMemory', estimateBytes: r.estimateBytes, freeBytes: r.freeBytes });
    } else {
      set({ phase: 'canceled', message: OFFICIAL_FIELD_TEXT.canceled });
    }
  } catch (e) {
    if (useOfficialImport.getState().jobId === jobId) set({ phase: 'error', message: ipcErrorText(e) });
  } finally {
    off();
  }
}

/** Cancels the running import (its call then ends as canceled). */
export function cancelOfficialImport(): void {
  const s = useOfficialImport.getState();
  if (s.phase === 'importing' && s.jobId) void native.cad.cancel(s.jobId).catch(() => undefined);
  else if (s.phase === 'confirmMemory') set({ phase: 'canceled', message: OFFICIAL_FIELD_TEXT.canceled });
}

async function clearOfficial(presetId: string): Promise<void> {
  const ok = await askConfirm({ title: OFFICIAL_FIELD_TEXT.clearTitle, message: OFFICIAL_FIELD_TEXT.clearMessage, okLabel: OFFICIAL_FIELD_TEXT.clear, danger: true });
  if (!ok) return;
  try {
    await native.cad.officialFieldClear(presetId);
    setOfficialFieldInfo(presetId, { presetId, cached: false });
    set({ phase: 'idle', message: OFFICIAL_FIELD_TEXT.cleared });
  } catch (e) {
    set({ phase: 'error', message: ipcErrorText(e) });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------------------------

/** Bytes as MB or GB with one decimal ("2.1 GB"). */
export function memoryText(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** A duration as "1 min 5 s" or "40 s". */
export function durationText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}

/** The progress bar's share (0 to 0.99): the time so far over the estimate, held under 1 until the import ends. */
export function progressShare(elapsedMs: number, estimateMs = OFFICIAL_FIELD_ESTIMATE_MS): number {
  if (!(estimateMs > 0)) return 0;
  return Math.min(0.99, Math.max(0, elapsedMs / estimateMs));
}

/** The import date as the user's locale writes it. */
function dateText(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return new Date(ms).toDateString();
  }
}

/** The status line of a preset: an icon and words. */
export function officialStatusLine(available: boolean, st: OfficialFieldPresetState): { icon: IconName; text: string; kind: 'ok' | 'info' | 'alert' } {
  if (!available) return { icon: 'info', text: OFFICIAL_FIELD_TEXT.noPreset, kind: 'info' };
  if (st.load === 'error' && st.message) return { icon: 'alert', text: st.message, kind: 'alert' };
  const info = st.info;
  if (!info?.cached) return { icon: 'info', text: st.checked || !isElectron ? OFFICIAL_FIELD_TEXT.notImported : OFFICIAL_FIELD_TEXT.off, kind: 'info' };
  const when = OFFICIAL_FIELD_TEXT.imported(dateText(info.modified ?? Date.now()), formatBytes(info.bytes ?? 0));
  if (!st.on) return { icon: 'check', text: `${when} ${OFFICIAL_FIELD_TEXT.off}`, kind: 'ok' };
  if (st.load === 'loading') return { icon: 'refresh', text: `${when} ${OFFICIAL_FIELD_TEXT.loading}`, kind: 'info' };
  return { icon: 'check', text: `${when} ${OFFICIAL_FIELD_TEXT.inUse}`, kind: 'ok' };
}

function usePresetId(): string {
  const [defaults] = useFieldAppDefaults();
  return defaults.preset ?? DEFAULT_FIELD_PRESET;
}

function usePresetState(presetId: string): OfficialFieldPresetState {
  const st = useOfficialField((s) => s.presets[presetId]);
  return st ?? { on: false, info: null, checked: false, load: 'idle', message: '' };
}

function StatusLine({ line }: { line: ReturnType<typeof officialStatusLine> }) {
  return (
    <p className="of-line" data-kind={line.kind}>
      <Icon name={line.icon} size={15} />
      <span>{line.text}</span>
    </p>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------------------------------------------

function OfficialFieldPanel(_props: { ctx: Field3dPanelContext }) {
  const presetId = usePresetId();
  const available = officialFieldAvailable(presetId);
  const st = usePresetState(presetId);
  const open = useOfficialImport((s) => s.open);
  const phase = useOfficialImport((s) => s.phase);
  const stage = useOfficialImport((s) => s.stage);

  useEffect(() => {
    if (available) void refreshOfficialFieldInfo(presetId);
  }, [available, presetId]);

  useEffect(() => addOfficialFieldAuditStates(presetId), [presetId]);

  return (
    <div className="of" data-of-panel>
      <StatusLine line={officialStatusLine(available, st)} />
      {phase === 'importing' && !open && (
        <p className="of-line" role="status">
          <Icon name="clock" size={15} />
          <span>{OFFICIAL_FIELD_TEXT.stages[stage]}…</span>
        </p>
      )}
      {available && (
        <div className="of-actions">
          <button type="button" className="btn small" onClick={() => openOfficialFieldDialog(presetId)} data-of-open>
            {st.info?.cached ? OFFICIAL_FIELD_TEXT.manage : OFFICIAL_FIELD_TEXT.importFirst}
          </button>
        </div>
      )}
      {open && <OfficialFieldDialog presetId={presetId} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------------------------------------------

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

export function OfficialFieldDialog({ presetId }: { presetId: string }) {
  const job = useOfficialImport();
  const st = usePresetState(presetId);
  const preset = field3dPreset(presetId);
  const available = !!preset?.officialCad;
  const importing = job.phase === 'importing';
  const now = useNow(importing);
  const elapsed = importing ? Math.max(0, now - job.started) : 0;
  const share = progressShare(elapsed);
  const descId = useId();
  const progressId = useId();
  const cached = !!st.info?.cached;
  const stage = OFFICIAL_FIELD_TEXT.stages[job.stage] ?? OFFICIAL_FIELD_TEXT.stages.reading;
  const stageText = job.stage === 'simplifying' && job.attempt > 0 ? `${stage} (${OFFICIAL_FIELD_TEXT.attempt(job.attempt)})` : stage;

  const finished: { icon: IconName; kind: 'ok' | 'info' | 'alert' } | null =
    job.phase === 'done'
      ? { icon: 'check', kind: 'ok' }
      : job.phase === 'canceled' || (job.phase === 'idle' && job.message)
        ? { icon: 'info', kind: 'info' }
        : job.phase === 'error'
          ? { icon: 'alert', kind: 'alert' }
          : null;

  return (
    <Modal
      title={OFFICIAL_FIELD_TEXT.dialogTitle}
      onClose={closeOfficialFieldDialog}
      width={560}
      describedBy={descId}
      actions={
        <>
          {cached && !importing && (
            <button type="button" className="btn stop" onClick={() => void clearOfficial(presetId)} data-of-clear>
              <Icon name="trash" size={14} /> {OFFICIAL_FIELD_TEXT.clear}
            </button>
          )}
          <span className="of-spacer" />
          {importing ? (
            <button type="button" className="btn" onClick={cancelOfficialImport} data-of-cancel>
              {OFFICIAL_FIELD_TEXT.cancel}
            </button>
          ) : (
            <button type="button" className="btn" onClick={closeOfficialFieldDialog}>
              {OFFICIAL_FIELD_TEXT.close}
            </button>
          )}
        </>
      }
    >
      <div className="of-dialog" data-of-dialog={job.phase}>
        <p id={descId} className="of-notice">
          {OFFICIAL_FIELD_TEXT.notice}
        </p>
        {preset?.officialCad && (
          <div className="of-download">
            <a
              href={preset.officialCad.downloadUrl}
              className="of-link"
              onClick={(e) => {
                e.preventDefault();
                openExternal(preset.officialCad.downloadUrl);
              }}
              data-of-download
            >
              <Icon name="external" size={14} />
              <span>{OFFICIAL_FIELD_TEXT.download}</span>
            </a>
            <span className="hint">{OFFICIAL_FIELD_TEXT.downloadHint(preset.officialCad.version)}</span>
          </div>
        )}
        <p className="of-line">
          <Icon name="clock" size={15} />
          <span>{OFFICIAL_FIELD_TEXT.cost}</span>
        </p>

        {!available ? (
          <StatusLine line={officialStatusLine(false, st)} />
        ) : (
          <>
            {/* The live region holds the stage and the messages only: the elapsed time ticks every second outside it, so a
                screen reader announces each stage once, not every tick. */}
            <div className="of-status" role="status" aria-live="polite">
              {importing ? (
                <p className="of-line" id={progressId}>
                  <Icon name="refresh" size={15} />
                  <span>{stageText}</span>
                </p>
              ) : job.phase === 'confirmMemory' ? (
                <p className="of-line" data-kind="alert">
                  <Icon name="alert" size={15} />
                  <span>{OFFICIAL_FIELD_TEXT.memoryAsk(memoryText(job.estimateBytes), memoryText(job.freeBytes))}</span>
                </p>
              ) : finished && job.message ? (
                <p className="of-line" data-kind={finished.kind}>
                  <Icon name={finished.icon} size={15} />
                  <span>{job.message}</span>
                </p>
              ) : null}
              {!importing && <StatusLine line={officialStatusLine(true, st)} />}
            </div>
            {importing && (
              <div className="of-progress">
                <div
                  className="of-bar"
                  role="progressbar"
                  aria-label={OFFICIAL_FIELD_TEXT.progressName}
                  aria-describedby={progressId}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(share * 100)}
                  aria-valuetext={`${stageText}. ${OFFICIAL_FIELD_TEXT.elapsed(durationText(elapsed), durationText(OFFICIAL_FIELD_ESTIMATE_MS))}`}
                >
                  <span className="of-bar-fill" style={{ width: `${Math.round(share * 100)}%` }} />
                </div>
                <p className="hint">{OFFICIAL_FIELD_TEXT.elapsed(durationText(elapsed), durationText(OFFICIAL_FIELD_ESTIMATE_MS))}</p>
              </div>
            )}

            {!importing && (
              <div className="of-actions">
                {job.phase === 'confirmMemory' ? (
                  <>
                    <button type="button" className="btn primary small" onClick={() => void startOfficialImport(presetId, job.file, true)} data-of-anyway>
                      {OFFICIAL_FIELD_TEXT.importAnyway}
                    </button>
                    <button type="button" className="btn small" onClick={cancelOfficialImport}>
                      {OFFICIAL_FIELD_TEXT.cancel}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className={`btn small ${cached ? '' : 'primary'}`}
                    onClick={() => void startOfficialImport(presetId)}
                    disabled={!isElectron}
                    data-of-import
                  >
                    <Icon name="upload" size={14} /> {cached ? OFFICIAL_FIELD_TEXT.chooseAgain : OFFICIAL_FIELD_TEXT.choose}
                  </button>
                )}
              </div>
            )}
            {!isElectron && <p className="hint">{OFFICIAL_FIELD_MESSAGES.desktopOnly}</p>}

            <div className="of-use">
              <Switch
                checked={st.on && cached}
                disabled={!cached || importing}
                onChange={(on) => setOfficialFieldOn(presetId, on)}
                label={OFFICIAL_FIELD_TEXT.use}
              />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Audit states (8 S29; registered through auditStates.ts while the UI audit runs, from the panel)
// ---------------------------------------------------------------------------------------------------------------

/** The state names, in order. */
export const OFFICIAL_FIELD_AUDIT_STATES = [
  'Official field: dialog',
  'Official field: importing',
  'Official field: imported',
  'Official field: error',
] as const;

/** Made-up info for the imported state (no file is read: the official field stays off). */
function sampleInfo(presetId: string): OfficialFieldInfo {
  return { presetId, cached: true, glbPath: '', bytes: 3_456_789, modified: Date.UTC(2026, 11, 6, 15), triangles: 149_872, sourceName: 'field-cad.zip', sha8: '0123abcd' };
}

/**
 * Registers the dialog's states (a no-op outside the audit), a microtask later so they list after the view's own and
 * the earlier panels' states. Each state opens the dialog with made-up values; nothing is imported and the 3D view
 * keeps Kinetic's field. Returns the unregister.
 */
export function addOfficialFieldAuditStates(presetId: string): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const show = async (job: Partial<OfficialImportState>, preset: Partial<OfficialFieldPresetState>) => {
    patchOfficialField(presetId, { checked: true, load: 'idle', message: '', ...preset });
    useOfficialImport.setState({ ...IDLE, open: true, presetId, ...job });
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: OFFICIAL_FIELD_AUDIT_STATES[0], enter: () => show({}, { info: { presetId, cached: false } }) },
    {
      name: OFFICIAL_FIELD_AUDIT_STATES[1],
      enter: () => show({ phase: 'importing', jobId: 'audit', started: Date.now() - 41_000, stage: 'simplifying', attempt: 2 }, { info: { presetId, cached: false } }),
    },
    { name: OFFICIAL_FIELD_AUDIT_STATES[2], enter: () => show({ phase: 'done', message: OFFICIAL_FIELD_TEXT.done }, { info: sampleInfo(presetId) }) },
    {
      name: OFFICIAL_FIELD_AUDIT_STATES[3],
      enter: () =>
        show(
          { phase: 'error', message: 'This zip has no STEP file. Download the STEP version of the field CAD from FIRST, then try again.' },
          { info: { presetId, cached: false } },
        ),
    },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s29-official-field', states);
  });
  return () => {
    gone = true;
    off?.();
  };
}

/** The panel for panels.ts (one line there: S3W15 amendment W15-a). */
export const OFFICIAL_FIELD_PANEL: Field3dPanelDef = {
  id: 'officialField',
  title: OFFICIAL_FIELD_TEXT.panelTitle,
  icon: 'globe',
  component: OfficialFieldPanel,
};
