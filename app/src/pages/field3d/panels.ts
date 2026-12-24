// The 3D Field page's side panels (and the ⚠A rule of PARALLEL-SCHEDULE-2 §1.3): an append-only
// registry. The page shows the Robot model card first (the box or the demo robot, built into the view), then these
// panels in order. A later step adds its panel with ONE line at the end of FIELD3D_PANELS, one entry per line, and
// edits no other line: 8 S15 Import CAD (r3-import), then 8 S17 points of interest, and on.
//
// Every panel gets the same context: the layer rows and switch, the robot model state, and the way to show a model in
// place of the box (S15's import calls it with the GLB and its robot3d.json).
import type { ComponentType } from 'react';
import type { IconName } from '../../components/icons';
import type { LayerId, LayerRow } from '../../field/3d/layers';
import type { CameraControlsState } from '../../field/3d/cameraControls';
import LayersPanel from './LayersPanel';
import PoiPanel from './PoiPanel';
import ImportCadPanel from './ImportDialog';
import { OfficialFieldPanel } from './OfficialFieldDialog';
import AlignSavePanel from './AlignStep';
import ObjectsPanel from './ObjectsPanel';
import CameraCheckPanel from './CameraCheckPanel';
import ComponentsPanel from './ComponentsPanel';
import VirtualCameraView from './VirtualCameraView';
import MeasurePanel from './MeasurePanel';
import PoiExportPanel from './PoiExportDialog';
import AdvantageScopePanel from './AdvantageScopeDialog';

/** Which robot the view draws: the box from the robot configuration, the demo robot, or a model shown by a panel. */
export type RobotModelKind = 'box' | 'demo' | 'model';

export interface RobotModelState {
  kind: RobotModelKind;
  /** The model's name ('' for the box). */
  name: string;
  /** Reading a model now. */
  loading: boolean;
  /** Why the box shows in place of the model asked for (a plain message), or ''. */
  fallback: string;
  /** An import just showed this model (`RobotModelInput.imported`). Each show gives a new state object. */
  imported?: boolean;
}

/** A robot model for `setRobotModel`: the GLB bytes and the parsed or raw robot3d.json sidecar. */
export interface RobotModelInput {
  name: string;
  bytes: ArrayBuffer | Uint8Array;
  sidecar: unknown;
  /** A new import, exported into <userData>/cad-preview: Align and save takes it once it is shown. */
  imported?: boolean;
}

/** What every side panel can read and do. */
export interface Field3dPanelContext {
  /** The layers with a builder, in panel order. */
  layers: readonly LayerRow[];
  setLayer(id: LayerId, on: boolean): void;
  robot: RobotModelState;
  /** Shows a model in place of the box (null goes back to the box). Resolves once it is drawn or has fallen back. */
  setRobotModel(model: RobotModelInput | null): Promise<void>;
  /** The camera view now (null before the view starts). */
  camera: CameraControlsState | null;
}

export interface Field3dPanelDef {
  id: string;
  /** The card title (sentence case). */
  title: string;
  icon: IconName;
  component: ComponentType<{ ctx: Field3dPanelContext }>;
}

/** The side panels after the Robot model card, in order. Append only: one line per later step. */
export const FIELD3D_PANELS: readonly Field3dPanelDef[] = [
  { id: 'layers', title: 'Layers', icon: 'eye', component: LayersPanel },
  { id: 'poi', title: 'Points of interest', icon: 'list', component: PoiPanel },
  { id: 'importCad', title: 'Import CAD', icon: 'upload', component: ImportCadPanel },
  { id: 'officialField', title: 'Official field', icon: 'globe', component: OfficialFieldPanel },
  { id: 'alignSave', title: 'Align and save', icon: 'robot', component: AlignSavePanel },
  { id: 'objects', title: 'Objects', icon: 'box', component: ObjectsPanel },
  { id: 'cameraCheck', title: 'Camera check', icon: 'camera', component: CameraCheckPanel },
  { id: 'components', title: 'Components', icon: 'branch', component: ComponentsPanel },
  { id: 'cameraView', title: 'Camera view', icon: 'video', component: VirtualCameraView },
  { id: 'measure', title: 'Measure', icon: 'route', component: MeasurePanel },
  { id: 'poiExport', title: 'Export points', icon: 'code', component: PoiExportPanel },
  { id: 'advantageScope', title: 'AdvantageScope', icon: 'folder', component: AdvantageScopePanel },
];
