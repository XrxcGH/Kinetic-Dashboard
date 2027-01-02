// The 3D Field page's view, loaded on demand by Field3dPage.tsx (three.js stays out of the app's first chunk).
//
// The scene is Field3dScene.ts, the toolbar ViewToolbar.tsx, and the side panels are panels.ts's registry after the Robot
// model card. Saved views, the layer switches, and the robot choice are kept on this computer. While the UI audit runs,
// auditStates.ts gets the states of field3dStates.ts and a frame sampler.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelCard, InlineState } from '../../components/panelKit';
import { Icon } from '../../components/icons';
import type { CameraControlsState } from '../../field/3d/cameraControls';
import { fieldColors } from '../../field/3d/fieldMesh';
import type { LayerId, LayerRow } from '../../field/3d/layers';
import { createFieldRenderer, type RendererFailure } from '../../field/3d/renderer';
import { useScene, type SceneStatus } from '../../field/3d/useScene';
import { parseSavedViews, savedViewsToJson, type SavedView } from '../../field/3d/views';
import { requestFieldProject, useFieldProject } from '../../field/projectInfo';
import { useFieldDefaults } from '../../lib/season';
import { useStyleVersion } from '../../lib/canvas';
import { readJSON, writeJSON } from '../../lib/storage';
import { addField3dAuditStates, setField3dSampler } from './auditStates';
import { FIELD3D_PANELS, type Field3dPanelContext, type RobotModelInput, type RobotModelKind, type RobotModelState } from './panels';
import { useObjectsInScene } from './objectsScene';
import { useComponentsInScene } from './componentsScene';
import { useMeasureInScene } from './MeasurePanel';
import ViewToolbar from './ViewToolbar';
import PoseSourceControl from './PoseSourceControl';
import ScoreControl from './ScoreControl';
import { FIELD3D_TEXT } from './field3dText';
import { Field3dScene, fieldChoice, ROBOT_KEY, savedRobotKind } from './Field3dScene';
import { field3dAuditStates, placeAuditStates } from './field3dStates';
import { RobotCard } from './RobotCard';

/** The 3D Field card (widgets/special/Field3dWidget.tsx) loads this module on demand and takes the page's scene from it. */
export { Field3dScene, fieldChoice, savedRobotKind } from './Field3dScene';

const LAYERS_KEY = 'kinetic.field3d.layers';
const VIEWS_KEY = 'kinetic.field3d.views';

export default function Field3dView() {
  const viewRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Field3dScene | null>(null);
  const [failure, setFailure] = useState<{ reason: RendererFailure; message: string } | null>(null);
  const [camera, setCamera] = useState<CameraControlsState | null>(null);
  const [status, setStatus] = useState<SceneStatus | null>(null);
  const [robot, setRobot] = useState<RobotModelState>({ kind: 'box', name: '', loading: false, fallback: '' });
  const [layers, setLayers] = useState<LayerRow[]>([]);
  const [saved, setSaved] = useState<SavedView[]>(() => parseSavedViews(readJSON<unknown>(VIEWS_KEY, null)).views);
  const defaults = useFieldDefaults();
  const project = useFieldProject((s) => s.project);
  const styleVersion = useStyleVersion();
  const field = useMemo(() => fieldChoice(defaults.preset, defaults.frame), [defaults.preset, defaults.frame]);
  const first = useRef({ field, project });
  first.current = { field, project };

  useEffect(() => {
    requestFieldProject();
  }, []);

  // the scene: made once, freed on unmount
  useEffect(() => {
    const host = viewRef.current;
    const labels = labelsRef.current;
    if (!host || !labels) return;
    const made = createFieldRenderer({ container: host, background: fieldColors().background });
    if (!made.ok) {
      setFailure({ reason: made.reason, message: made.message });
      return setField3dSampler(() => ({ status: made.reason, distinct: 0, samples: 0, calls: 0 }));
    }
    const s = new Field3dScene(made.renderer, labels, first.current.field, first.current.project, readJSON<unknown>(LAYERS_KEY, null), {
      onCamera: setCamera,
      onStatus: setStatus,
      onRobot: setRobot,
      onLayers: setLayers,
    }, { page: true });
    setScene(s);
    void s.setRobot(savedRobotKind());
    const offSampler = setField3dSampler(() => s.sample());
    return () => {
      offSampler();
      s.dispose();
      setScene(null);
    };
  }, []);

  useEffect(() => scene?.setField(field), [scene, field]);
  useEffect(() => scene?.setProject(project), [scene, project]);
  const styleSeen = useRef(styleVersion);
  useEffect(() => {
    if (styleSeen.current === styleVersion) return;
    styleSeen.current = styleVersion;
    scene?.recolor();
  }, [scene, styleVersion]);
  useScene(scene?.binding ?? null, scene?.invalidate ?? null);
  // the Objects list (objectsScene.tsx) drawn in this page's scene only, outside the layer registry, updated with the live or replayed values, and freed with the view
  useObjectsInScene(scene, viewRef);
  // The robot model's components move with their robot values in this page's scene
  useComponentsInScene(scene);
  // The Measure panel's dimension line and manual pose in this page's scene
  useMeasureInScene(scene, viewRef);

  useEffect(() => {
    if (!scene) return;
    return addField3dAuditStates('s14', field3dAuditStates(scene, () => scene.layerRows()));
  }, [scene]);
  useEffect(() => {
    if (!scene) return;
    return addField3dAuditStates('s18-place', placeAuditStates(scene, () => scene.layerRows()));
  }, [scene]);

  const chooseRobot = useCallback(
    async (kind: RobotModelKind, model?: RobotModelInput | null) => {
      if (!scene) return;
      if (kind !== 'model') writeJSON(ROBOT_KEY, kind);
      await scene.setRobot(kind, model);
    },
    [scene],
  );

  const setLayer = useCallback(
    (id: LayerId, on: boolean) => {
      if (!scene) return;
      scene.setLayer(id, on);
      writeJSON(LAYERS_KEY, scene.layerVisibility());
    },
    [scene],
  );

  const storeViews = (next: SavedView[]) => {
    setSaved(next);
    try {
      localStorage.setItem(VIEWS_KEY, savedViewsToJson(next));
    } catch {
      /* private mode: kept for this session */
    }
  };

  const panelCtx: Field3dPanelContext = {
    layers,
    setLayer,
    robot,
    setRobotModel: (model) => chooseRobot(model ? 'model' : 'box', model),
    camera,
  };

  const notes: { icon: 'alert' | 'info' | 'clock'; text: string }[] = [];
  if (camera && !camera.availability.ok) notes.push({ icon: 'alert', text: camera.availability.message });
  if (status && !status.hasPose) notes.push({ icon: 'info', text: FIELD3D_TEXT.noPose });
  if (status?.source === 'replay') notes.push({ icon: 'clock', text: FIELD3D_TEXT.replay });

  return (
    <div className="f3-body">
      <PanelCard icon="grid" title="3D view" className="f3-view-card" pad={12} bodyClassName="f3-view-body">
        {failure ? (
          <div className="f3-missing" data-f3-missing={failure.reason}>
            <InlineState kind="error" title={FIELD3D_TEXT.missingTitle} hint={failure.message} />
            <ul className="f3-steps">
              {FIELD3D_TEXT.missingSteps.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <ViewToolbar
              state={camera}
              saved={saved}
              onView={(k) => scene?.controls.setView(k)}
              onStation={(c) => scene?.controls.setStation(c)}
              onFov={(d) => scene?.controls.setFov(d)}
              onReset={() => scene?.controls.reset()}
              onSave={(name) => {
                if (!scene) return;
                const v = scene.controls.captureView(name);
                storeViews([...saved.filter((x) => x.name !== v.name), v]);
              }}
              onApply={(v) => scene?.controls.applySavedView(v)}
              onDelete={(name) => storeViews(saved.filter((x) => x.name !== name))}
            />
            <div className="f3-notes" role="status" aria-live="polite">
              {notes.map((n) => (
                <p key={n.text} className="f3-note">
                  <Icon name={n.icon} size={15} />
                  <span>{n.text}</span>
                </p>
              ))}
            </div>
            <PoseSourceControl scene={scene} viewRef={viewRef} />
            <ScoreControl />
          </>
        )}
        <div className="f3-view" ref={viewRef} hidden={!!failure} data-f3-view>
          <div className="f3-labels" ref={labelsRef} aria-hidden="true" />
        </div>
      </PanelCard>
      <div className="f3-side">
        <PanelCard icon="robot" title="Robot model" className="f3-robot-card">
          <RobotCard robot={robot} ready={!!scene} onChoose={chooseRobot} />
        </PanelCard>
        {FIELD3D_PANELS.map((p) => (
          <PanelCard key={p.id} icon={p.icon} title={p.title}>
            <p.component ctx={panelCtx} />
          </PanelCard>
        ))}
      </div>
    </div>
  );
}
