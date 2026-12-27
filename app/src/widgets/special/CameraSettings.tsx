// The Camera widget's settings form (the card and the Shooter & Vision page).
import { useMemo } from 'react';
import type { WidgetSettingsProps } from '../../dashboard/types';
import { NumberInput, Row, Seg, TopicInput } from '../../components/pickers';
import { overlaySources, tagLayoutChoices } from '../../components/cameraOverlay';
import { seasonTagLayoutId, useActiveSeason } from '../../lib/season';
import { useRobot } from '../../robot/store';
import { BUILT_IN_TARGET, CAMERA_DEFAULTS, DEFAULT_ROI, type CameraConfig } from './cameraConfig';
import { cameraCandidates, cameraHintOf, useRobotCameras } from './robotCameras';
import { cameraTargetTopics } from './visionTopics';

const ROI_LABELS = { x: 'Region left (%)', y: 'Region top (%)', w: 'Region width (%)', h: 'Region height (%)' } as const;

export function CameraSettings({ config: raw, setConfig }: WidgetSettingsProps<CameraConfig>) {
  const config = { ...CAMERA_DEFAULTS, ...raw };
  const cameras = useRobotCameras(config.source === 'robot');
  const topics = useRobot((s) => s.topics);
  const hint = cameraHintOf(topics, config.txTopic);
  const auto = cameraCandidates(cameras, '', hint)[0];
  const chosen = cameraCandidates(cameras, config.camera, hint)[0];
  const known = !config.camera || cameras.some((c) => c.name.toLowerCase() === config.camera.trim().toLowerCase());
  const sources = useMemo(() => overlaySources(Object.keys(topics)), [topics]);
  const source = (config.overlaySource ?? '').trim();
  const layouts = tagLayoutChoices();
  const autoId = seasonTagLayoutId(useActiveSeason().pack);
  const autoLayout = layouts.find((l) => l.id === autoId)?.name;
  const roi = config.roi ?? DEFAULT_ROI;
  // The topics the card draws the target from: none while the target is off.
  const target = config.showTarget
    ? cameraTargetTopics(topics, config.source === 'robot' ? chosen?.name : undefined, { tx: config.txTopic, ty: config.tyTopic, valid: config.validTopic }, BUILT_IN_TARGET)
    : { tx: '', ty: '', valid: '' };
  return (
    <div className="form-grid">
      <Row
        label="Source"
        hint={
          config.source === 'robot'
            ? `A camera the robot code registers, through the robot app${chosen ? ` (${chosen.url})` : ''}. Works on the robot Wi-Fi.`
            : config.source === 'direct'
              ? 'A port on the robot address, such as 5800 for the Limelight stream.'
              : 'Any MJPEG or image URL.'
        }
      >
        <Seg
          ariaLabel="Camera source"
          value={config.source}
          onChange={(v) => setConfig({ source: v })}
          options={[
            { value: 'robot', label: 'Robot camera' },
            { value: 'direct', label: 'Robot port' },
            { value: 'custom', label: 'Custom URL' },
          ]}
        />
      </Row>
      {config.source === 'robot' && (
        <Row
          label="Camera"
          hint={
            cameras.length
              ? 'Automatic shows the camera your tx topic belongs to, then your own cameras, then the Limelight.'
              : 'No camera list yet: connect to the robot. A Limelight 3A appears by itself; other cameras need Kinetic.camera(...) in the robot code.'
          }
        >
          <select className="select" value={config.camera} onChange={(e) => setConfig({ camera: e.target.value })} aria-label="Robot camera">
            <option value="">{auto ? `Automatic (${auto.name})` : 'Automatic'}</option>
            {cameras.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
            {!known && <option value={config.camera}>{`${config.camera} (not on this robot now)`}</option>}
          </select>
        </Row>
      )}
      {config.source === 'custom' && (
        <Row label="URL">
          <input
            className="input mono"
            value={config.url}
            onChange={(e) => setConfig({ url: e.target.value })}
            placeholder="http://192.168.43.1:8080/stream"
            aria-label="Stream URL"
            spellCheck={false}
          />
        </Row>
      )}
      {config.source === 'direct' && (
        <Row label="Port">
          <NumberInput value={config.directPort} onChange={(v) => setConfig({ directPort: Math.round(v) })} min={1} max={65535} ariaLabel="Port" />
        </Row>
      )}
      <Row label="Overlay">
        <div className="row" style={{ gap: '6px 14px', flexWrap: 'wrap' }}>
          <label className="checkbox">
            <input type="checkbox" checked={config.crosshair} onChange={(e) => setConfig({ crosshair: e.target.checked })} /> Crosshair
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showTarget} onChange={(e) => setConfig({ showTarget: e.target.checked })} /> Target from tx/ty
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showRoi === true} onChange={(e) => setConfig({ showRoi: e.target.checked })} /> Region of interest
          </label>
        </div>
      </Row>
      {config.showRoi === true && (
        <Row label="Region (% of the picture)" hint="Left, top, width, and height, in percent of the camera image. Drawn as a long-dashed rectangle.">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(['x', 'y', 'w', 'h'] as const).map((k) => (
              <NumberInput
                key={k}
                value={roi[k]}
                onChange={(v) => setConfig({ roi: { ...roi, [k]: Math.min(100, Math.max(0, v)) } })}
                min={0}
                max={100}
                ariaLabel={ROI_LABELS[k]}
              />
            ))}
          </div>
        </Row>
      )}
      <Row
        label="Detections"
        hint="Tag outlines with their ids and dashed color-blob boxes, from the camera's det/ and box/ values. Hidden while the camera sees no target or its data is more than a second old."
      >
        <div className="row" style={{ gap: '6px 14px', flexWrap: 'wrap' }}>
          <label className="checkbox">
            <input type="checkbox" checked={config.showTags !== false} onChange={(e) => setConfig({ showTags: e.target.checked })} /> Tag outlines
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showBoxes !== false} onChange={(e) => setConfig({ showBoxes: e.target.checked })} /> Color boxes
          </label>
        </div>
      </Row>
      <Row label="Detections from" hint="Automatic draws the shown camera's own detections, or those of vision code with no camera of its own.">
        <select className="select" value={source} onChange={(e) => setConfig({ overlaySource: e.target.value })} aria-label="Detections from">
          <option value="">Automatic</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
          {source && !sources.includes(source) && <option value={source}>{`${source} (not sent now)`}</option>}
        </select>
      </Row>
      <Row label="Tag layout" hint="Tag sizes for the outlines. A tag that is not in the layout shows a center mark and its id.">
        <select className="select" value={config.tagLayout ?? ''} onChange={(e) => setConfig({ tagLayout: e.target.value })} aria-label="Tag layout">
          <option value="">{autoLayout ? `Automatic (${autoLayout})` : 'Automatic'}</option>
          {layouts.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label="tx / ty / valid topics"
        hint="Angles in degrees from any vision code. Left at the Limelight/ names, the marker reads the shown camera's own vision topics (found by role). A camera's topics are drawn only on its own picture."
      >
        <div className="col">
          <TopicInput value={config.txTopic} onChange={(v) => setConfig({ txTopic: v })} placeholder="tx topic" reads={target.tx} />
          <TopicInput value={config.tyTopic} onChange={(v) => setConfig({ tyTopic: v })} placeholder="ty topic" reads={target.ty} />
          <TopicInput value={config.validTopic} onChange={(v) => setConfig({ validTopic: v })} placeholder="valid topic" reads={target.valid} />
        </div>
      </Row>
      <Row label="Field of view (deg)" hint="Horizontal and vertical, from your camera's specs. Limelight 3A: 54.5 and 42.">
        <div className="row">
          <NumberInput value={config.hfov} onChange={(v) => setConfig({ hfov: v })} min={10} max={180} ariaLabel="Horizontal field of view" /> ×
          <NumberInput value={config.vfov} onChange={(v) => setConfig({ vfov: v })} min={10} max={180} ariaLabel="Vertical field of view" />
        </div>
      </Row>
    </div>
  );
}
