// The 3D Field page's Official field panel and dialog (Robot 3D, item 8 S29, ROBOT3D-SPEC §3c, plan C9). FIRST publishes
// its field CAD without a license, so Kinetic never includes it: the user downloads it from FIRST (the link opens the
// download page in their browser), imports it here, and it stays on this computer (<userData>/field-cad, through
// cad.importOfficialField). The dialog says how long it takes and how much memory it needs, shows the progress with
// Cancel, turns the official field on or off for the 3D view, and clears it.
//
// OfficialFieldPanel is registered in panels.ts by one line (S3W15 amendment W15-a). The
// import job lives in this module, not in the dialog, so closing the dialog keeps it running and opening it again shows
// its progress. The view reads the same store (field/3d/officialFieldMesh.ts).
//
// QB-G43 and G45: the same import takes the user's own .glb or .gltf field (kept on this computer the same way, with its
// named nodes; officialFieldMesh.ts), with an "Omit game pieces named" pattern. The panel's Field components section
// lists the field components of the preset (the season pack's, plus the local model's sidecar: fieldComponents.ts),
// each with its value now or why it does not move.
//
// States are an icon and words; color is never the only sign. Every control is a native button, switch, or link, so
// Tab reaches it and screen readers read its name; the progress is a labeled progress bar with its stage in words.
import { useEffect, useId, useRef, useState } from 'react';
import { create } from 'zustand';
import type { CadProgressEvent, OfficialFieldInfo } from '../../../shared/ipc';
import { Icon, type IconName } from '../../components/icons';
import { askConfirm, Modal } from '../../components/Modal';
import { Switch } from '../../components/Switch';
import { field3dPreset } from '../../field/3d/fieldModel';
import {
  activeFieldComponents, fieldComponentReadout, fieldComponentTopic, foundKey, readFieldComponent, setSeasonFieldPack, useFieldComponents,
  type FieldComponentDef, type FieldModelKind,
} from '../../field/3d/fieldComponents';
import {
  clearLocalField, importLocalField, localFieldKind, OFFICIAL_FIELD_MESSAGES, officialFieldAvailable, patchOfficialField, refreshOfficialFieldInfo,
  reloadLocalFieldComponents, setLocalFieldInfo, setLocalFieldOmit, setOfficialFieldInfo, setOfficialFieldOn, useOfficialField,
  type LocalFieldInfo, type OfficialFieldPresetState,
} from '../../field/3d/officialFieldMesh';
import { DEFAULT_FIELD_PRESET } from '../../field/presets';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { formatBytes } from '../../lib/format';
import { ipcErrorText, isElectron, native, onNative, openExternal } from '../../lib/ipc';
import { activeSeason, useActiveSeason, useSeason } from '../../lib/season';
import { useRobot } from '../../robot/store';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import type { Field3dPanelContext } from './panels';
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
  choose: 'Choose a file and import',
  chooseAgain: 'Choose a file and import again',
  pickTitle: 'Choose the field CAD zip or STEP file from FIRST, or your own .glb or .gltf field',
  pickFilter: 'Field CAD or model (zip, STEP, glb, or gltf)',
  localImported: (name: string, when: string, size: string) => `${name}, imported on ${when} (${size}).`,
  localInUse: 'The 3D view shows your field model.',
  localOff: 'The 3D view shows Kinetic’s field.',
  localDone: 'Imported. The 3D view can show your field model now.',
  omitted: (n: number) => (n === 1 ? '1 part omitted.' : `${n} parts omitted.`),
  useLocal: 'Use this field model in the 3D view',
  omitLabel: 'Omit game pieces named',
  omitHint: 'For .glb and .gltf models. Separate words with commas; parts whose names contain one are hidden.',
  componentsTitle: 'Field components',
  componentsFrom: (where: string) => `From ${where}.`,
  componentsAnd: (a: string, b: string) => `${a} and ${b}`,
  seasonPack: (name: string) => `the ${name} season pack`,
  noData: 'No data',
  notInModel: 'Not in this field model',
  componentProblems: (first: string, more: number) => (more > 0 ? `${first} (${more} more)` : first),
  reload: 'Reload components',
  cancel: 'Cancel',
  canceled: 'Import canceled. Nothing was saved.',
  use: 'Use the official field in the 3D view',
  clear: 'Clear',
  clearTitle: 'Clear the official field?',
  clearMessage: 'Kinetic deletes it from this computer, and the 3D view shows Kinetic’s field. Import it again to use it.',
  cleared: 'Cleared. The 3D view shows Kinetic’s field.',
  clearLocalTitle: 'Clear your field model?',
  clearLocalMessage: 'Kinetic removes its copy, and the 3D view shows Kinetic’s field. Your own file is not changed.',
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

// the field components' season block follows the active pack, on the page and in every 3D Field widget
setSeasonFieldPack(activeSeason().pack);
useSeason.subscribe(() => setSeasonFieldPack(activeSeason().pack));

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
  /** A local .glb or .gltf import (quick: no progress bar and no Cancel). */
  local: boolean;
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
  local: false,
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
  return native.dialog.openFile(OFFICIAL_FIELD_TEXT.pickTitle, [{ name: OFFICIAL_FIELD_TEXT.pickFilter, extensions: ['zip', 'step', 'stp', 'glb', 'gltf'] }]);
}

/** Imports a file (asks for one when none is given), with progress, for the dialog's preset. */
export async function startOfficialImport(presetId: string, file?: string, allowLowMemory = false, omit = ''): Promise<void> {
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
  if (localFieldKind(path)) {
    // QB-G43: the user's own glTF field, copied as it is (the official import of the preset is cleared)
    set({ phase: 'importing', local: true, presetId, jobId, file: path, started: Date.now(), stage: 'writing', attempt: 0, message: '' });
    try {
      const info = await importLocalField(presetId, path, omit);
      if (useOfficialImport.getState().jobId !== jobId) return;
      setLocalFieldInfo(presetId, info);
      set({ phase: 'done', local: false, message: OFFICIAL_FIELD_TEXT.localDone });
    } catch (e) {
      if (useOfficialImport.getState().jobId === jobId) set({ phase: 'error', local: false, message: ipcErrorText(e) });
    }
    return;
  }
  set({ phase: 'importing', local: false, presetId, jobId, file: path, started: Date.now(), stage: 'reading', attempt: 0, message: '' });
  const off = onNative('cad.progress', (e) => {
    if (e.jobId !== jobId) return;
    set({ stage: e.stage, attempt: e.attempt ?? 0 });
  });
  try {
    const r = await native.cad.importOfficialField(path, presetId, { jobId, allowLowMemory });
    if (useOfficialImport.getState().jobId !== jobId) return;
    if (r.status === 'ok') {
      await clearLocalField(presetId).catch(() => undefined);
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
  if (s.phase === 'importing' && s.local) return;
  if (s.phase === 'importing' && s.jobId) void native.cad.cancel(s.jobId).catch(() => undefined);
  else if (s.phase === 'confirmMemory') set({ phase: 'canceled', message: OFFICIAL_FIELD_TEXT.canceled });
}

async function clearOfficial(presetId: string): Promise<void> {
  const local = !!useOfficialField.getState().presets[presetId]?.local;
  const ok = await askConfirm({
    title: local ? OFFICIAL_FIELD_TEXT.clearLocalTitle : OFFICIAL_FIELD_TEXT.clearTitle,
    message: local ? OFFICIAL_FIELD_TEXT.clearLocalMessage : OFFICIAL_FIELD_TEXT.clearMessage,
    okLabel: OFFICIAL_FIELD_TEXT.clear,
    danger: true,
  });
  if (!ok) return;
  try {
    await native.cad.officialFieldClear(presetId);
    await clearLocalField(presetId);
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
  const local = st.local;
  if (local) {
    const when = OFFICIAL_FIELD_TEXT.localImported(local.sourceName, dateText(local.modified), formatBytes(local.bytes));
    if (!st.on) return { icon: 'check', text: `${when} ${OFFICIAL_FIELD_TEXT.localOff}`, kind: 'ok' };
    if (st.load === 'loading') return { icon: 'refresh', text: `${when} ${OFFICIAL_FIELD_TEXT.loading}`, kind: 'info' };
    const omitted = st.omitted > 0 ? ` ${OFFICIAL_FIELD_TEXT.omitted(st.omitted)}` : '';
    return { icon: 'check', text: `${when} ${OFFICIAL_FIELD_TEXT.localInUse}${omitted}`, kind: 'ok' };
  }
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
  return st ?? { on: false, info: null, checked: false, load: 'idle', message: '', local: null, omitted: 0, localRev: 0 };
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

export function OfficialFieldPanel(_props: { ctx: Field3dPanelContext }) {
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

  const season = useActiveSeason();
  useEffect(() => setSeasonFieldPack(season.pack), [season.pack]);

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
            {st.info?.cached || st.local ? OFFICIAL_FIELD_TEXT.manage : OFFICIAL_FIELD_TEXT.importFirst}
          </button>
        </div>
      )}
      <FieldComponentsSection presetId={presetId} st={st} />
      {open && <OfficialFieldDialog presetId={presetId} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Field components (QB-G43, G47)
// ---------------------------------------------------------------------------------------------------------------

/** How often the section reads the robot values (ms). */
const READ_MS = 250;
const NO_COMPONENTS: readonly FieldComponentDef[] = [];

/** Made-up rows for an audit state (null: the live ones). */
const useComponentsSample = create<{ sample: { list: readonly FieldComponentDef[]; values: Record<string, string> } | null }>(() => ({ sample: null }));

/** Which model the 3D view draws for the preset now. */
export function fieldModelKind(presetId: string, st: OfficialFieldPresetState): FieldModelKind {
  if (!officialFieldAvailable(presetId) || !st.on || st.load !== 'loaded') return 'generic';
  return st.local ? 'local' : st.info?.cached ? 'official' : 'generic';
}

/** Each component's value now as words ('' with no value), read from the robot store a few times a second. */
function useReadouts(list: readonly FieldComponentDef[]): Record<string, string> {
  const [out, setOut] = useState<Record<string, string>>({});
  useEffect(() => {
    let last = '';
    const tick = () => {
      const st = useRobot.getState();
      const next: Record<string, string> = {};
      for (const c of list) {
        const topic = fieldComponentTopic(c, st.topics);
        next[c.name] = topic ? fieldComponentReadout(c, readFieldComponent(c, st.values[topic], st.topics[topic])) : '';
      }
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      setOut(next);
    };
    tick();
    if (!list.length) return;
    const t = window.setInterval(tick, READ_MS);
    return () => window.clearInterval(t);
  }, [list]);
  return out;
}

function FieldComponentsSection({ presetId, st }: { presetId: string; st: OfficialFieldPresetState }) {
  const titleId = useId();
  const season = useFieldComponents((s) => s.season);
  const localSrc = useFieldComponents((s) => s.local[presetId]);
  const model = fieldModelKind(presetId, st);
  const found = useFieldComponents((s) => s.found[foundKey(presetId, model)]);
  const sample = useComponentsSample((s) => s.sample);
  // activeFieldComponents keeps one array while its sources are the same, so the effects below run on a change only
  const live = activeFieldComponents(presetId, model);
  const list = sample?.list ?? live;
  const readouts = useReadouts(sample ? NO_COMPONENTS : list);
  const values = sample?.values ?? readouts;

  const seasonHere = season && season.fieldPreset === presetId ? season : null;
  const localHere = model === 'local' ? localSrc : undefined;
  const where: string[] = [];
  if (seasonHere?.list.length) where.push(OFFICIAL_FIELD_TEXT.seasonPack(seasonHere.packName));
  if (localHere?.name && localHere.list.length) where.push(localHere.name);
  const from = where.length === 2 ? OFFICIAL_FIELD_TEXT.componentsAnd(where[0], where[1]) : where[0];
  const errors = sample ? [] : [...(seasonHere?.errors ?? []), ...(localHere?.errors ?? [])];
  const canReload = !sample && !!st.local && isElectron;
  if (!list.length && !errors.length && !canReload) return null;

  return (
    <section className="of-comp" aria-labelledby={titleId} data-of-components>
      <h3 id={titleId} className="of-comp-title">
        {OFFICIAL_FIELD_TEXT.componentsTitle}
      </h3>
      {from && <p className="hint">{OFFICIAL_FIELD_TEXT.componentsFrom(from)}</p>}
      {list.length > 0 && (
        <ul className="of-comp-list">
          {list.map((c) => {
            const missing = !sample && found?.[c.name] === false;
            const v = missing ? OFFICIAL_FIELD_TEXT.notInModel : values[c.name] || OFFICIAL_FIELD_TEXT.noData;
            return (
              <li key={c.name} className="of-comp-row" data-of-component={c.name}>
                <span className="of-comp-name">{c.label}</span>
                <span className="of-comp-value" data-quiet={missing || !values[c.name] ? '' : undefined}>
                  {v}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {errors.length > 0 && (
        <p className="of-line" data-kind="alert">
          <Icon name="alert" size={15} />
          <span>{OFFICIAL_FIELD_TEXT.componentProblems(errors[0], errors.length - 1)}</span>
        </p>
      )}
      {canReload && (
        <div className="of-actions">
          <button type="button" className="btn small" onClick={() => void reloadLocalFieldComponents(presetId)} data-of-reload>
            <Icon name="refresh" size={14} /> {OFFICIAL_FIELD_TEXT.reload}
          </button>
        </div>
      )}
    </section>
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
  const omitId = useId();
  const omitHintId = useId();
  const local = st.local;
  const cached = !!st.info?.cached || !!local;
  const [omit, setOmit] = useState(() => local?.omit ?? '');
  const seenLocal = useRef(local);
  useEffect(() => {
    if (seenLocal.current === local) return;
    seenLocal.current = local;
    setOmit(local?.omit ?? '');
  }, [local]);
  const applyOmit = () => {
    if (local && omit.trim() !== local.omit) void setLocalFieldOmit(presetId, omit).catch((e) => useOfficialImport.setState({ phase: 'error', message: ipcErrorText(e) }));
  };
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
          {importing && !job.local ? (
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
            {importing && !job.local && (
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
                    onClick={() => void startOfficialImport(presetId, undefined, false, omit)}
                    disabled={!isElectron}
                    data-of-import
                  >
                    <Icon name="upload" size={14} /> {cached ? OFFICIAL_FIELD_TEXT.chooseAgain : OFFICIAL_FIELD_TEXT.choose}
                  </button>
                )}
              </div>
            )}
            {!isElectron && <p className="hint">{OFFICIAL_FIELD_MESSAGES.desktopOnly}</p>}

            <div className="of-omit">
              <label htmlFor={omitId}>{OFFICIAL_FIELD_TEXT.omitLabel}</label>
              <input
                id={omitId}
                className="input"
                type="text"
                value={omit}
                spellCheck={false}
                autoComplete="off"
                disabled={importing}
                aria-describedby={omitHintId}
                onChange={(e) => setOmit(e.currentTarget.value)}
                onBlur={applyOmit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyOmit();
                }}
                data-of-omit
              />
              <span id={omitHintId} className="hint">
                {OFFICIAL_FIELD_TEXT.omitHint}
              </span>
            </div>

            <div className="of-use">
              <Switch
                checked={st.on && cached}
                disabled={!cached || importing}
                onChange={(on) => setOfficialFieldOn(presetId, on)}
                label={local ? OFFICIAL_FIELD_TEXT.useLocal : OFFICIAL_FIELD_TEXT.use}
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
  'Official field: your model',
  'Field components: list',
] as const;

/** Made-up info for the local model state (no path, so no view reads a file). */
function sampleLocal(presetId: string): LocalFieldInfo {
  return {
    presetId, path: '', kind: 'glb', sourceName: 'field-model.glb', sourcePath: '', bytes: 18_874_368, modified: Date.UTC(2026, 11, 14, 17), sidecarPath: '', sidecar: null,
    omit: 'piece, ball*',
  };
}

/** Made-up rows for the Field components state: the preset's own components when it has some, else two samples. */
function sampleComponents(presetId: string): { list: readonly FieldComponentDef[]; values: Record<string, string> } {
  const own = activeFieldComponents(presetId, 'generic');
  const list: readonly FieldComponentDef[] = own.length
    ? own
    : [
        { name: 'gateLeft', label: 'Left gate', parts: ['gate'], kind: 'rotate', pivotIn: [0, 0, 0], axis: [0, 0, 1], topic: '', scale: 1, offset: 0, units: 'rad', frame: 'ftc', drawnAt: 0, source: 'season' },
        { name: 'gateRight', label: 'Right gate', parts: ['gate'], kind: 'rotate', pivotIn: [0, 0, 0], axis: [0, 0, 1], topic: '', scale: 1, offset: 0, units: 'rad', frame: 'ftc', drawnAt: 0, source: 'season' },
      ];
  const values: Record<string, string> = {};
  list.forEach((c, i) => {
    values[c.name] = i === 0 ? '−30.0°' : '';
  });
  return { list, values };
}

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
    useComponentsSample.setState({ sample: null });
    patchOfficialField(presetId, { checked: true, load: 'idle', message: '', local: null, omitted: 0, ...preset });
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
    {
      name: OFFICIAL_FIELD_AUDIT_STATES[4],
      enter: () => show({ phase: 'done', message: OFFICIAL_FIELD_TEXT.localDone }, { info: { presetId, cached: false }, local: sampleLocal(presetId) }),
    },
    {
      name: OFFICIAL_FIELD_AUDIT_STATES[5],
      enter: async () => {
        await show({}, { info: { presetId, cached: false } });
        useOfficialImport.setState({ open: false });
        useComponentsSample.setState({ sample: sampleComponents(presetId) });
        document.querySelector<HTMLElement>('[data-of-panel]')?.scrollIntoView({ block: 'center' });
        await frames();
      },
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
    useComponentsSample.setState({ sample: null });
  };
}
