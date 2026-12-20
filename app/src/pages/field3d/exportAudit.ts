// UI audit states of lane r3-export (item 8 plan S22; C14): the Export points section with the demo robot's points, each
// dialog open (the Copy as Java preview, Write to tunables with no robot, and the mechanism points preview), and a long
// point name in the mechanism points table. Registered by PoiExportDialog.tsx once the view has started, after the other
// panels' states, through `addField3dAuditStates` (auditStates.ts never changes for them). Only made-up values: points,
// a project, and a tracking offset for this visit; nothing is saved, and the Save button stays off. A no-op outside the
// audit.
import type { KMechanism } from '../../../shared/protocol';
import type { Poi } from '../../../shared/robot3d';
import { usePoiStore } from '../../field/3d/poiStore';
import { addField3dAuditStates, showDemoRobot, type Field3dAuditState } from './auditStates';

/** The export dialogs. */
export type ExportDialogKind = 'java' | 'tunables' | 'mechanisms';

/** What an audit state shows in place of the live points, robot, and Auto Builder project. */
export interface ExportAuditInput {
  open: ExportDialogKind | null;
  pois: Poi[];
  modelName: string;
  /** 'none' shows Write to tunables as with no robot connected. */
  robot?: 'none';
  /** A made-up open project for the mechanism points preview (never saved). */
  project?: { label: string; mechanisms: KMechanism[]; trackingOffset: { xIn: number; yIn: number }; dirty: boolean };
}

export interface ExportAuditHooks {
  /** The panel context's robot model, for showing the demo robot. */
  robot(): { kind: string; loading: boolean };
  /** Shows made-up values and opens a dialog (null: the live values, no dialog). */
  setAudit(input: ExportAuditInput | null): void;
  scrollTo(): void;
}

/** The audit state names, in order. */
export const EXPORT_AUDIT_STATES = [
  'Export points: section',
  'Export points: Copy as Java',
  'Export points: tunables, no robot',
  'Export points: mechanism points',
  'Export points: long name',
] as const;

/** Made-up points: a camera, a shooter exit, and an arm camera on a component. */
export function exportAuditPois(): Poi[] {
  return [
    {
      id: 'audit-camera', name: 'Camera', type: 'camera', color: '#2f80ed', label: '', xIn: -4, yIn: 0, zIn: 12, yawDeg: 180, pitchDeg: 30, rollDeg: 180,
      visible: true, notes: '', camera: { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480], preset: 'limelight3a' },
    },
    { id: 'audit-exit', name: 'Shooter exit', type: 'shooterExit', color: '#eb5757', label: '', xIn: 4.344, yIn: 0, zIn: 10.458, yawDeg: 0, pitchDeg: 25, rollDeg: 0, visible: true, notes: '' },
    {
      id: 'audit-arm', name: 'Arm camera', type: 'camera', color: '#9b51e0', label: '', xIn: 6, yIn: -2.5, zIn: 15, yawDeg: 0, pitchDeg: -20, rollDeg: 0,
      visible: true, notes: '', component: 'Arm', camera: { hfovDeg: 70, vfovDeg: 43, resolution: [1280, 720] },
    },
  ];
}

/** A made-up project: one entry that matches a point (with a `kinetic` block), one that does not. */
function auditProject(dirty: boolean): NonNullable<ExportAuditInput['project']> {
  return {
    label: 'Project folder: TeamCode/src/main/assets/kinetic',
    trackingOffset: { xIn: 1.5, yIn: -0.5 },
    mechanisms: [
      { name: 'Shooter exit', xIn: 5, yIn: 0, headingDeg: 0, kinetic: { type: 'flywheel' } },
      { name: 'Lift', xIn: -3, yIn: 0, headingDeg: 180 },
    ],
    dirty,
  };
}

const LONG_NAME = 'Left side intake roller entry point for the second stage';

/** Registers the states (after the panels' states). Returns the unregister. */
export function addExportAuditStates(h: ExportAuditHooks): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (input: ExportAuditInput | null) => {
    // the point editor and any dialog an earlier state left open are closed first
    usePoiStore.getState().select(null);
    h.setAudit(null);
    for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => ['Cancel', 'Close', 'Done'].includes(b.textContent?.trim() ?? ''))?.click();
    }
    await frames();
    if (!input) await showDemoRobot(h.robot);
    h.setAudit(input);
    await frames();
    if (!input?.open) h.scrollTo();
    await frames();
  };
  const pois = exportAuditPois();
  const long: Poi[] = [{ ...pois[1], id: 'audit-long', name: LONG_NAME, type: 'intake', component: 'Intake slide with a long name' }, ...pois];
  const states: Field3dAuditState[] = [
    { name: EXPORT_AUDIT_STATES[0], enter: () => prepare(null) },
    { name: EXPORT_AUDIT_STATES[1], enter: () => prepare({ open: 'java', pois, modelName: 'Audit robot' }) },
    { name: EXPORT_AUDIT_STATES[2], enter: () => prepare({ open: 'tunables', pois, modelName: 'Audit robot', robot: 'none' }) },
    { name: EXPORT_AUDIT_STATES[3], enter: () => prepare({ open: 'mechanisms', pois, modelName: 'Audit robot', project: auditProject(false) }) },
    { name: EXPORT_AUDIT_STATES[4], enter: () => prepare({ open: 'mechanisms', pois: long, modelName: 'Audit robot with a long model name', project: auditProject(true) }) },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('r3-export', states);
  });
  return () => {
    gone = true;
    off?.();
    h.setAudit(null);
  };
}
