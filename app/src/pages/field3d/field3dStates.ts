// The 3D Field view's states for the UI audit (auditStates.ts), added only while the audit runs.
import type { LayerRow } from '../../field/3d/layers';
import { usePoiStore } from '../../field/3d/poiStore';
import { VIEW_PRESETS, type DriverStationChoice, type ViewKind } from '../../field/3d/views';
import type { Field3dAuditState } from './auditStates';
import { closeOfficialFieldDialog } from './OfficialFieldDialog';
import { Field3dScene } from './Field3dScene';

/** The view's audit states (box robot, demo robot, each view, and the layers panel). */
export function field3dAuditStates(scene: Field3dScene, rows: () => LayerRow[]): Field3dAuditState[] {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  // the same page whichever state ran before: the official field dialog (its states come first) closes, or it would
  // cover the view in every capture; every state but the layers one shows all the layers (the layers state leaves only
  // the field on for its capture)
  const allLayers = () => {
    closeOfficialFieldDialog();
    for (const r of rows()) if (!r.on) scene.setLayer(r.id, true);
  };
  const view = async (kind: ViewKind, station?: DriverStationChoice) => {
    allLayers();
    scene.controls.setView(kind, station ? { station } : {});
    scene.invalidate();
    await frames();
  };
  const states: Field3dAuditState[] = [
    {
      name: 'Box robot',
      enter: async () => {
        allLayers();
        await scene.setRobot('box');
        scene.controls.reset();
        await frames();
      },
    },
    {
      name: 'Demo robot',
      enter: async () => {
        allLayers();
        await scene.setRobot('demo');
        scene.controls.reset();
        await frames();
      },
    },
    ...VIEW_PRESETS.map((v) => ({ name: `View: ${v.label}`, enter: () => view(v.id) })),
    { name: 'View: Alliance station, blue alliance, station 2', enter: () => view('driverStation', { alliance: 'blue', station: 2 }) },
    {
      name: 'Layers panel: only the field',
      enter: async () => {
        closeOfficialFieldDialog();
        scene.controls.reset();
        for (const r of rows()) scene.setLayer(r.id, r.id === 'field');
        document.querySelector('[data-f3-layers]')?.scrollIntoView({ block: 'nearest' });
        // captured like this; the next state switches the layers back on
        await frames();
      },
    },
  ];
  return states;
}

/** The names of the "Place on the model" states (place mode, the placed point's ray, a camera's view cone, a snap marker, off). */
export const PLACE_AUDIT_STATES = [
  'Place on the model: on',
  'Place on the model: selected point and its ray',
  'Place on the model: camera view cone',
  'Place on the model: snap marker',
  'Place on the model: off',
] as const;

/**
 * The "Place on the model" states: each shows the demo robot, every layer, no editor, and a view of
 * the robot, then turns "Place on the model" on for a point; the last turns it off again, so later states read as before.
 */
export function placeAuditStates(scene: Field3dScene, rows: () => LayerRow[]): Field3dAuditState[] {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (pick: 'other' | 'camera' | 'first') => {
    // the same page whichever state ran before: the official field dialog closes first
    closeOfficialFieldDialog();
    await scene.setRobot('demo');
    for (const r of rows()) if (!r.on) scene.setLayer(r.id, true);
    const st = usePoiStore.getState();
    st.select(null);
    const list = st.pois;
    const poi = pick === 'camera' ? list.find((p) => p.type === 'camera') : pick === 'other' ? list.find((p) => p.type === 'shooterExit') ?? list.find((p) => p.type !== 'camera') : list[0];
    st.setPlace({ on: true, id: poi?.id ?? null, snap: false, note: '' });
    if (!scene.controls.setView('orbitRobot').ok) scene.controls.reset();
    scene.invalidate();
    await frames();
    document.querySelector('[data-poi-place]')?.scrollIntoView({ block: 'nearest' });
    await frames();
  };
  return [
    { name: PLACE_AUDIT_STATES[0], enter: () => prepare('first') },
    { name: PLACE_AUDIT_STATES[1], enter: () => prepare('other') },
    { name: PLACE_AUDIT_STATES[2], enter: () => prepare('camera') },
    {
      name: PLACE_AUDIT_STATES[3],
      enter: async () => {
        await prepare('other');
        scene.auditSnap();
        await frames();
      },
    },
    {
      name: PLACE_AUDIT_STATES[4],
      enter: async () => {
        usePoiStore.getState().setPlace({ on: false, note: '' });
        scene.controls.reset();
        await frames();
      },
    },
  ];
}
