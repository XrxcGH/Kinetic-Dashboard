// The 3D Field page's Camera check panel (ROBOT3D-SPEC §2 "Camera check"; item 8 plan S20, C5): pick a camera point of
// interest, and for each AprilTag in its view at the robot's pose see the tx and ty the camera should report
// (predicted), what the robot reports (measured), and the difference, with a plain-words hint for a large one. The math
// is field/3d/cameraCheck.ts (pure); this panel gathers its inputs: the POIs (field/3d/poiStore.ts), the main robot
// pose and the measured values from the robot store (live or replayed; read four times a second, not on every message),
// the 3D field's tags (field/3d/fieldModel.ts) and the active tag layout with the team's measured tags
// (field/tagLayouts.ts).
//
// A large difference shows the alert icon and the word "Large", never color alone. The C5 note says the convention is
// the simulator's and is not yet checked against a real Limelight (VISION V2(g)).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/icons';
import type { Poi } from '../../../shared/robot3d';
import {
  CAMERA_CHECK_TEXT, cameraAtPose, cameraCheck, cameraGroupFor, cameraPois, fieldCheckTags, layoutCheckTags, mergeCheckTags, predictVisibleTags, readMeasured,
  type CameraCheckRow, type CheckPose, type CheckTag, type Measured,
} from '../../field/3d/cameraCheck';
import { cameraPoiNow } from '../../field/3d/components';
import { fieldScene3d, type Tag3d } from '../../field/3d/fieldModel';
import { poseTopicsOf, readPose, topicFrame } from '../../field/3d/poseObjects';
import { usePoiStore } from '../../field/3d/poiStore';
import { DEFAULT_FIELD_PRESET, fieldPreset } from '../../field/presets';
import { TEAM_TAGS_KEY, defaultTagLayoutId, readTeamTags, tagLayout, withTeamTags } from '../../field/tagLayouts';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { useActiveSeason } from '../../lib/season';
import { readJSON } from '../../lib/storage';
import { listText } from '../../lib/text';
import { useRobot } from '../../robot/store';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import { activeComponents } from './ComponentsPanel';
import type { Field3dPanelContext } from './panels';
import './cameraCheck.css';

export const CAMERA_CHECK_PANEL_TEXT = {
  intro: 'Compares the tx and ty the camera should report for each AprilTag in view with what the robot reports.',
  pick: 'Camera point',
  addCamera: 'Add a camera point',
  caption: 'Predicted and measured tx and ty for each tag in view',
  notInView: 'Not in view',
  seen: 'Seen',
  none: 'None',
  large: 'Large',
  note: 'Not yet checked against a real Limelight. The angles use the simulator’s convention: tx right positive, ty up positive, in degrees.',
  topics: (names: string[]) => `Measured from ${listText(names)}.`,
} as const;

/** The audit state names, in order. */
export const CAMERA_CHECK_AUDIT_STATES = ['Camera check: no camera point', 'Camera check: matching values', 'Camera check: mismatch with a hint'] as const;

/** How often the panel reads the robot store (ms). */
const READ_MS = 250;

/** Inputs that replace the live ones in the UI audit's states (made-up values; nothing is saved). */
interface AuditInput {
  pois: Poi[];
  pose: CheckPose | null;
  measured: Measured;
}

const NO_MEASURED: Measured = { txDeg: null, tyDeg: null, tagIds: [], primaryId: null, valid: null, topics: {} };

/** A degree value to a tenth (halves away from zero, as the Large flag reads them; no -0), with the degree sign; `signed` adds + to a positive difference. */
function deg(v: number, signed = false): string {
  const r = Math.sign(v) * (Math.round(Math.abs(v) * 10) / 10) + 0;
  return `${signed && r > 0 ? '+' : ''}${r.toFixed(1)}°`;
}

function Angles({ tx, ty, signed, flagTx, flagTy }: { tx: number; ty: number; signed?: boolean; flagTx?: boolean; flagTy?: boolean }) {
  const line = (axis: 'tx' | 'ty', v: number, flag?: boolean) => (
    <span className={flag ? 'cc-val cc-large' : 'cc-val'}>
      <span className="cc-axis">{axis}</span> {deg(v, signed)}
      {flag && (
        <span className="cc-flag">
          <Icon name="alert" size={12} /> {CAMERA_CHECK_PANEL_TEXT.large}
        </span>
      )}
    </span>
  );
  return (
    <>
      {line('tx', tx, flagTx)}
      {line('ty', ty, flagTy)}
    </>
  );
}

function Row({ r }: { r: CameraCheckRow }) {
  return (
    <tr className={r.matched ? 'cc-matched' : undefined} data-cc-row={r.id}>
      <th scope="row">{r.id}</th>
      <td>{r.predicted ? <Angles tx={r.predicted.txDeg} ty={r.predicted.tyDeg} /> : CAMERA_CHECK_PANEL_TEXT.notInView}</td>
      <td>{r.measured ? <Angles tx={r.measured.txDeg} ty={r.measured.tyDeg} /> : r.seen ? CAMERA_CHECK_PANEL_TEXT.seen : CAMERA_CHECK_PANEL_TEXT.none}</td>
      <td>{r.diff ? <Angles tx={r.diff.txDeg} ty={r.diff.tyDeg} signed flagTx={r.flagTx} flagTy={r.flagTy} /> : CAMERA_CHECK_PANEL_TEXT.none}</td>
    </tr>
  );
}

/** The live inputs, read from the robot store (the main pose and the measured values for a camera group). */
function readLive(poiName: string, fallbackFrame: 'pedro' | 'ftc'): { pose: CheckPose | null; measured: Measured } {
  const st = useRobot.getState();
  const topics = st.topics;
  const values = st.values as Record<string, unknown>;
  const main = poseTopicsOf(topics).main;
  const p = main ? readPose(values[main]) : null;
  const pose = main && p ? { x: p.x, y: p.y, headingRad: p.heading ?? 0, frame: topicFrame(topics[main], fallbackFrame) } : null;
  return { pose, measured: readMeasured(topics, values, cameraGroupFor(topics, poiName)) };
}

export default function CameraCheckPanel({ ctx }: { ctx: Field3dPanelContext }) {
  const id = useId();
  const livePois = usePoiStore((s) => s.pois);
  const poiModel = usePoiStore((s) => s.modelKey);
  const [defaults] = useFieldAppDefaults();
  const season = useActiveSeason();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditInput | null>(null);
  const [tick, setTick] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const presetId = defaults.preset ?? DEFAULT_FIELD_PRESET;
  const fallbackFrame = defaults.frame === 'ftc' ? 'ftc' : 'pedro';
  const scene = useMemo(() => fieldScene3d(presetId, 'pedro'), [presetId]);
  const layoutId = defaultTagLayoutId(season.pack?.tagLayout, fieldPreset(presetId)?.tagLayout);
  // the team's measured tags are read again every two seconds, so a tag added in the Tag map shows up here
  const teamTick = Math.floor(tick / 8);
  const tags: CheckTag[] = useMemo(() => {
    void teamTick;
    const layout = tagLayout(layoutId);
    const team = readTeamTags(readJSON<unknown>(TEAM_TAGS_KEY, null), layoutId);
    const fromLayout = layout ? layoutCheckTags(withTeamTags(layout, team), scene.size) : [];
    const fromField = fieldCheckTags(scene.primitives.filter((p): p is Tag3d => p.kind === 'tag'));
    return mergeCheckTags(fromLayout, fromField);
  }, [layoutId, scene, teamTick]);

  useEffect(() => {
    if (audit) return;
    const t = window.setInterval(() => setTick((n) => n + 1), READ_MS);
    return () => window.clearInterval(t);
  }, [audit]);

  const pois = audit ? audit.pois : livePois;
  const cams = cameraPois(pois);
  // where the robot has the camera now: its reported cameraPose, else on the component it rides on (K12-25, QB-G5)
  const poi = cameraPoiNow(cams.find((p) => p.id === pickedId) ?? cams[0] ?? null, activeComponents(), audit ? null : useRobot.getState());
  const poiName = poi?.name ?? '';
  const live = useMemo(() => {
    void tick; // read the store again on every tick
    return audit ? null : readLive(poiName, fallbackFrame);
  }, [audit, poiName, fallbackFrame, tick]);
  const pose = audit ? audit.pose : live?.pose ?? null;
  const measured = audit ? audit.measured : live?.measured ?? NO_MEASURED;
  const result = useMemo(() => cameraCheck({ poi, pose, fieldSizeIn: scene.size, tags, measured }), [poi, pose, scene.size, tags, measured]);

  // UI audit states (a no-op outside the audit), once the 3D view has started
  const started = ctx.layers.length > 0;
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const sizeRef = useRef(scene.size);
  sizeRef.current = scene.size;
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    return addCameraCheckAuditStates({
      setAudit,
      tags: () => tagsRef.current,
      fieldSizeIn: () => sizeRef.current,
      scrollTo: () => rootRef.current?.scrollIntoView({ block: 'nearest' }),
    });
  }, [started]);

  const topicNames = [measured.topics.tx, measured.topics.ty, measured.topics.tagIds].filter((n): n is string => !!n);

  return (
    <div className="cc" ref={rootRef} data-cc>
      <p className="hint">{CAMERA_CHECK_PANEL_TEXT.intro}</p>
      {cams.length > 0 ? (
        <div className="cc-field">
          <label htmlFor={`${id}-poi`}>{CAMERA_CHECK_PANEL_TEXT.pick}</label>
          <select id={`${id}-poi`} className="select small" value={poi?.id ?? ''} onChange={(e) => setPickedId(e.currentTarget.value)} data-cc-poi>
            {cams.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <button
          type="button"
          className="btn small cc-add"
          disabled={!poiModel}
          onClick={() => {
            const p = usePoiStore.getState().add('camera');
            setPickedId(p.id);
          }}
          data-cc-add
        >
          <Icon name="plus" /> {CAMERA_CHECK_PANEL_TEXT.addCamera}
        </button>
      )}
      <p className="cc-line" role="status" data-cc-reason={result.reason ?? 'compared'}>
        {result.message && (
          <>
            <Icon name={result.reason === 'noCameraPoi' ? 'camera' : 'info'} /> <span>{result.message}</span>
          </>
        )}
      </p>
      {result.rows.length > 0 && (
        <table className="cc-table" data-cc-table>
          <caption className="sp-sr-only">{CAMERA_CHECK_PANEL_TEXT.caption}</caption>
          <thead>
            <tr>
              <th scope="col">Tag</th>
              <th scope="col">Predicted</th>
              <th scope="col">Measured</th>
              <th scope="col">Difference</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </tbody>
        </table>
      )}
      {result.hints.length > 0 && (
        <ul className="cc-hints" data-cc-hints>
          {result.hints.map((h) => (
            <li key={h} className="cc-line">
              <Icon name="alert" /> <span>{h}</span>
            </li>
          ))}
        </ul>
      )}
      {topicNames.length > 0 && <p className="hint cc-topics">{CAMERA_CHECK_PANEL_TEXT.topics(topicNames)}</p>}
      <p className="cc-line cc-note" data-cc-note>
        <Icon name="info" /> <span>{CAMERA_CHECK_PANEL_TEXT.note}</span>
      </p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ UI audit states

interface CameraCheckAuditHooks {
  setAudit(input: AuditInput | null): void;
  tags(): readonly CheckTag[];
  fieldSizeIn(): number;
  scrollTo(): void;
}

/**
 * A made-up camera point with the simulator demo robot's mount (DemoConstants.Vision: 4 in behind the tracking point,
 * 12 in up, yaw 180, pitch 30, rolled 180) and the Limelight 3A's field of view.
 */
function auditCamera(): Poi {
  return {
    id: 'audit-camera', name: 'Camera', type: 'camera', color: '#2f80ed', label: '', xIn: -4, yIn: 0, zIn: 12, yawDeg: 180, pitchDeg: 30, rollDeg: 180,
    visible: true, notes: '', camera: { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480], preset: 'limelight3a' },
  };
}

/** The red start pose of the simulator (pedro inches, facing the audience wall). */
const AUDIT_POSE: CheckPose = { x: 57.924, y: 9, headingRad: -Math.PI / 2, frame: 'pedro' };

/** Measured values made from the prediction for the nearest tag in view, moved by (dTx, dTy). */
function auditMeasured(h: CameraCheckAuditHooks, dTx: number, dTy: number): Measured {
  const cam = cameraAtPose(auditCamera(), AUDIT_POSE, h.fieldSizeIn());
  const seen = cam ? predictVisibleTags(cam, h.tags()) : [];
  const first = seen[0];
  if (!first) return { ...NO_MEASURED, topics: { tx: 'Limelight/tx', ty: 'Limelight/ty' } };
  return {
    txDeg: first.predicted.txDeg + dTx,
    tyDeg: first.predicted.tyDeg + dTy,
    tagIds: seen.slice(0, 4).map((s) => s.tag.id),
    primaryId: first.tag.id,
    valid: true,
    topics: { tx: 'Limelight/tx', ty: 'Limelight/ty', tagIds: 'Limelight/tags', tagId: 'Limelight/tagId' },
  };
}

/** Registers the Camera check states (a no-op outside the audit), after the view's and the other panels'. Returns the unregister. */
function addCameraCheckAuditStates(h: CameraCheckAuditHooks): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (input: AuditInput) => {
    // a confirmation an earlier state left open (the Objects panel's Clear all) is cancelled first
    for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel')?.click();
    }
    await frames();
    h.setAudit(input);
    await frames();
    h.scrollTo();
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: CAMERA_CHECK_AUDIT_STATES[0], enter: () => prepare({ pois: [], pose: AUDIT_POSE, measured: NO_MEASURED }) },
    { name: CAMERA_CHECK_AUDIT_STATES[1], enter: () => prepare({ pois: [auditCamera()], pose: AUDIT_POSE, measured: auditMeasured(h, 0.1, -0.1) }) },
    { name: CAMERA_CHECK_AUDIT_STATES[2], enter: () => prepare({ pois: [auditCamera()], pose: AUDIT_POSE, measured: auditMeasured(h, 0.2, 2.1) }) },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s20-camera-check', states);
  });
  return () => {
    gone = true;
    off?.();
    h.setAudit(null);
  };
}
