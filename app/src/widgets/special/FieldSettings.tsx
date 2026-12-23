// The Field widget's settings form (also on the Autos page): topics and overlay layers, frame, field drawing, robot
// size, view, tools, trail, what shows (readout, pose box, and more), markers, the vision ghost, and the Auto Builder
// project's no-go areas.
import { useMemo, useState } from 'react';
import type { WidgetSettingsProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { pick, useRankedPoseTopics, useRoleGroups, useTopicNamesOfKind } from '../../robot/discover';
import type { Rotation } from '../../field/fieldView';
import { DEFAULT_FIELD_PRESET, FIELD_PRESETS, fieldPreset } from '../../field/presets';
import { NumberInput, Row, Seg, TopicInput, TopicListInput } from '../../components/pickers';
import { useAppSetting, useFieldAppDefaults } from '../../lib/appSettings';
import { plural } from '../../lib/text';
import { useFieldProject } from '../../field/projectInfo';
import {
  COMPARE_AUTO, compareModeOf, effectiveCompareTopic, FIELD_DEFAULTS, fieldPoseTopics, fieldSizeOf, fieldToolsMode, keepOutHint, normalizeRobotExtents,
  OVERLAY_LAYER_ROLES, overlayLayerChoices, overlayLayerLabel, overlayLayerShown, projectFootprint, resolveFieldConfig, ROBOT_EXTENTS_SETTING, robotSizeOf,
  robotSizeText, toggleOverlayLayer, ALLIANCE_VIEWS, fieldViewMode,
  type CompareMode, type FieldConfig, type FieldToolsMode, type FieldViewMode, type FrameSetting, type SourcedFootprint,
} from './fieldConfig';
import type { RobotExtents, RobotFootprint } from '../../field/routePlan';
import { useMatchAlliance } from '../../robot/alliance';

const FRAME_OPTIONS: { value: FrameSetting; label: string }[] = [
  { value: 'auto', label: 'Automatic: the frame the robot code names, else Pedro' },
  { value: 'pedro', label: 'Pedro: origin in the red audience corner, 0 to 144 in' },
  { value: 'ftc', label: 'FTC field frame: origin at the center, -72 to 72 in' },
];

/**
 * The default robot's per-side distances from its turning point (Settings > Project > Field and robot), or undefined
 * when the default robot is centered.  The Field widget and this form pass it to resolveFieldConfig.
 */
export function useAppRobotExtents(): RobotExtents | undefined {
  const [v] = useAppSetting<unknown>(ROBOT_EXTENTS_SETTING, null);
  return useMemo(() => normalizeRobotExtents(v), [v]);
}

/** The robot size the field would use without its own override (for the settings hint), from the poses it draws. */
function useAutoRobotSize(
  appRobot: RobotFootprint | undefined,
  poseSetting: string[] | null,
  routeSetting: string[] | null,
  projectRobot: RobotFootprint | undefined,
  compareTopic: string | undefined,
): SourcedFootprint {
  const rankedPoses = useRankedPoseTopics();
  const topicMap = useRobot((s) => s.topics);
  const autoRoutes = useTopicNamesOfKind('route');
  const poses = fieldPoseTopics(poseSetting, rankedPoses, compareTopic, topicMap);
  const routes = pick(routeSetting, autoRoutes);
  // a string, so the selector result compares by value
  const key = useRobot((s) => JSON.stringify(robotSizeOf({ appRobot, projectRobot }, s, poses, routes)));
  return useMemo(() => JSON.parse(key) as SourcedFootprint, [key]);
}

/**
 * The topic the vision ghost draws now (effectiveCompareTopic on the live topics), re-resolved only when topics are
 * announced or removed or the settings change; never written into the config.  The Field widget uses it too.
 */
export function useCompareTopic(setting: string, poseSetting: string[] | null): string | undefined {
  const topics = useRobot((s) => s.topics);
  // keyed on the pose list's names, not its identity (the config is a new object on every render)
  const poseKey = poseSetting ? JSON.stringify(poseSetting) : '';
  return useMemo(() => effectiveCompareTopic(setting, topics, poseKey ? (JSON.parse(poseKey) as string[]) : null), [setting, topics, poseKey]);
}

/** The vision ghost's settings hint: what each choice draws, and the topic it draws now. */
function ghostHint(mode: CompareMode, topic: string | undefined): string {
  const how = 'drawn dashed with its distance to the first robot; it fades with its age and hides 1 s after the last pose or when the camera sees no target.';
  if (mode === 'off') return 'Off: no vision ghost on this field.';
  if (mode === 'topic') return `Topic: this pose, ${how}`;
  return topic
    ? `Automatic: the vision pose (now ${topic}), ${how}`
    : `Automatic: the vision pose, ${how} None now: the robot publishes no vision pose besides its main one.`;
}

/**
 * `card`: the form of a dashboard card (FieldCardSettings), with the Tools setting.  Without it (the Autos page, which
 * always shows its tools) the Tools row is left out.
 */
export function FieldSettings({ config: raw, setConfig, card = false }: WidgetSettingsProps<FieldConfig> & { card?: boolean }) {
  const [app] = useFieldAppDefaults();
  const config = { ...FIELD_DEFAULTS, ...raw };
  // One switch per overlay layer, the same as the Overlays tool's menu (so a card without tools loses none of them).
  const layerGroups = useRoleGroups(OVERLAY_LAYER_ROLES);
  const layers = overlayLayerChoices(layerGroups, config.hiddenOverlays);
  // the Auto Builder project (published by autobuilder/fieldBridge.ts): its robot size and no-go areas
  const fp = useFieldProject();
  const appExtents = useAppRobotExtents();
  const resolved = resolveFieldConfig(raw, app, projectFootprint(fp.project), appExtents);
  // The vision ghost: Automatic (the built-in default name), Topic, or Off ('').  Choosing Topic writes nothing until a
  // name is typed (a resolved name is never stored), so the choice is kept here meanwhile.
  const ghostTopic = useCompareTopic(config.compareTopic, config.poseTopics);
  const [topicChosen, setTopicChosen] = useState(false);
  // What was typed in the Topic box (null = nothing yet): typing the built-in name 'Field/Vision' stores automatic, and
  // the box must not empty itself while the user types.
  const [typed, setTyped] = useState<string | null>(null);
  const storedMode = compareModeOf(config.compareTopic);
  const ghostMode: CompareMode = topicChosen ? 'topic' : storedMode;
  const autoSize = useAutoRobotSize(resolved.appRobot, config.poseTopics, config.routeTopics, resolved.projectRobot, ghostTopic);
  const customSize = !!(config.robotW && config.robotL);
  const appPresetName = FIELD_PRESETS.find((p) => p.id === (app.preset ?? DEFAULT_FIELD_PRESET))?.name ?? 'Plain tiles';
  const appFrameName = { auto: 'Automatic', pedro: 'Pedro', ftc: 'FTC field frame' }[app.frame ?? 'auto'];
  const overridden = config.frame !== undefined || config.preset !== undefined || customSize;
  // A dashboard card follows the match-wide alliance unless pinned to a fixed view (the Autos page has its own views).
  const alliance = useMatchAlliance();
  const viewMode = fieldViewMode(config);
  return (
    <div className="form-grid">
      <Row
        label="Robots (pose topics)"
        hint="Automatic draws the odometry pose as the first robot. A camera's vision pose is the vision ghost, not a robot, unless it is the only pose."
      >
        <TopicListInput value={config.poseTopics} onChange={(v) => setConfig({ poseTopics: v })} autoText="Automatic: every pose topic" filter={(t) => t.kind === 'pose' || t.type === 'double[]'} />
      </Row>
      <Row label="Paths">
        <TopicListInput value={config.pathTopics} onChange={(v) => setConfig({ pathTopics: v })} autoText="Automatic: every path topic" filter={(t) => t.kind === 'path' || t.type === 'double[]'} />
      </Row>
      <Row label="Overlays">
        <TopicListInput value={config.overlayTopics} onChange={(v) => setConfig({ overlayTopics: v })} autoText="Automatic: every field overlay topic" filter={(t) => t.kind === 'field' || t.type === 'json'} />
        {layers.length > 0 && (
          <div className="row" role="group" aria-label="Overlay layers" style={{ gap: 14, flexWrap: 'wrap' }}>
            {layers.map((g) => (
              <label key={g} className="checkbox">
                <input
                  type="checkbox"
                  checked={overlayLayerShown(config.hiddenOverlays, g)}
                  onChange={() => setConfig({ hiddenOverlays: toggleOverlayLayer(config.hiddenOverlays, g) })}
                />{' '}
                {overlayLayerLabel(g)}
              </label>
            ))}
          </div>
        )}
      </Row>
      <Row
        label="Routes"
        hint="Planned autonomous routes (topic kind route): drive lines, intake and score spots, waits, park, and the end pose. The robot's progress topic (the route name plus Step) dims finished steps and highlights the current one."
      >
        <TopicListInput value={config.routeTopics} onChange={(v) => setConfig({ routeTopics: v })} autoText="Automatic: every route topic" filter={(t) => t.kind === 'route' || t.type === 'json'} />
      </Row>
      <Row label="Route display" hint="Labels and the legend are left out when the field is too small to read them; the shapes stay.">
        <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
          <label className="checkbox">
            <input type="checkbox" checked={config.showRoute} onChange={(e) => setConfig({ showRoute: e.target.checked })} /> Show routes
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.routeLabels} onChange={(e) => setConfig({ routeLabels: e.target.checked })} /> Step labels
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showLegend} onChange={(e) => setConfig({ showLegend: e.target.checked })} /> Legend
          </label>
        </div>
      </Row>
      <Row
        label="Pose source"
        hint="Tag fix: the first robot is drawn green and solid with a tag glyph while AprilTags confirm its pose. Odometry only: amber and dashed, with a ring that grows with the distance and time since the last fix. The tag count comes from the pose's fourth value, else the tags topic (automatic: Limelight/tagCount, else Limelight/valid)."
      >
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Seg
            ariaLabel="Pose source"
            value={config.poseSource}
            onChange={(v) => setConfig({ poseSource: v })}
            options={[
              { value: 'auto', label: 'Show' },
              { value: 'off', label: 'Off' },
            ]}
          />
          <TopicInput value={config.tagsTopic} onChange={(v) => setConfig({ tagsTopic: v })} placeholder="Tags topic: automatic" reads={config.poseSource === 'off' ? '' : undefined} />
        </div>
      </Row>
      <Row label="Vision ghost" hint={ghostHint(ghostMode, ghostTopic)}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Seg
            ariaLabel="Vision ghost"
            value={ghostMode}
            onChange={(v) => {
              setTopicChosen(v === 'topic');
              setTyped(null);
              if (v === 'auto') setConfig({ compareTopic: COMPARE_AUTO });
              else if (v === 'off') setConfig({ compareTopic: '' });
            }}
            options={[
              { value: 'auto', label: 'Automatic' },
              { value: 'topic', label: 'Topic' },
              { value: 'off', label: 'Off' },
            ]}
          />
          {ghostMode === 'topic' && (
            <TopicInput
              value={typed ?? (storedMode === 'topic' ? config.compareTopic : '')}
              onChange={(v) => {
                setTopicChosen(true);
                setTyped(v);
                setConfig({ compareTopic: v });
              }}
              placeholder="Pose topic"
              filter={(t) => t.kind === 'pose' || t.type === 'double[]'}
            />
          )}
        </div>
      </Row>
      <Row
        label="Frame"
        hint="Topics whose robot code names a frame (Kinetic.setFieldFrame) always use it; this frame is for the others and for the readouts. The FTC field frame is the official one (Road Runner, SparkFun OTOS, and SDK AprilTag poses): +y from the red wall toward blue, turned 90° from Pedro."
      >
        <select
          className="select"
          value={config.frame ?? ''}
          onChange={(e) => setConfig({ frame: (e.target.value || undefined) as FrameSetting | undefined })}
          aria-label="Frame"
          style={{ maxWidth: '100%' }}
        >
          <option value="">App default ({appFrameName})</option>
          {FRAME_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label="View"
        hint={
          card && viewMode === 'alliance'
            ? `Follows the alliance chip in the connection bar: the field turns to the ${alliance} drivers' side. Choose Fixed to keep one view.`
            : 'Rotate and mirror to look at the field from the red or blue driver side.'
        }
      >
        <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
          {card && (
            <Seg
              ariaLabel="View follows"
              value={viewMode}
              onChange={(v: FieldViewMode) => setConfig(v === 'fixed' ? { view: v, ...ALLIANCE_VIEWS[alliance] } : { view: v })}
              options={[
                { value: 'alliance', label: 'Alliance side' },
                { value: 'fixed', label: 'Fixed' },
              ]}
            />
          )}
          {(!card || viewMode === 'fixed') && (
            <>
              <Seg
                ariaLabel="View rotation"
                value={config.rotation}
                onChange={(v) => setConfig({ rotation: v })}
                options={[0, 90, 180, 270].map((r) => ({ value: r as Rotation, label: `${r}°` }))}
              />
              <label className="checkbox">
                <input type="checkbox" checked={config.mirror} onChange={(e) => setConfig({ mirror: e.target.checked })} /> Mirror
              </label>
            </>
          )}
        </div>
      </Row>
      {card && (
        <Row label="Tools" hint="Tools button keeps the tools in one menu. Measure, Marker, Zero here, Clear, and Export PNG are only on the tools.">
          <Seg
            ariaLabel="Tools"
            value={fieldToolsMode(config.tools)}
            onChange={(v: FieldToolsMode) => setConfig({ tools: v })}
            options={[
              { value: 'edit', label: 'Tools button' },
              { value: 'always', label: 'Always' },
              { value: 'unlocked', label: 'While unlocked' },
              { value: 'off', label: 'Off' },
            ]}
          />
        </Row>
      )}
      <Row
        label="Robot size (in)"
        hint={
          customSize
            ? 'Width (side to side) and length (front to back), for this field only, centered on the pose.'
            : `Automatic: ${robotSizeText(autoSize)}. The robot code can publish its size with Kinetic.setRobotSize(width, length), or with Kinetic.setRobotExtents(front, rear, left, right) when it turns about a point off the center.`
        }
      >
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Seg
            ariaLabel="Robot size"
            value={customSize ? 'custom' : 'auto'}
            onChange={(v) => {
              if (v === 'auto') setConfig({ robotW: undefined, robotL: undefined });
              else setConfig({ robotW: autoSize.w, robotL: autoSize.l });
            }}
            options={[
              { value: 'auto', label: 'Automatic' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
          {customSize && (
            <span className="row" style={{ gap: 6 }}>
              <NumberInput value={config.robotW!} onChange={(v) => setConfig({ robotW: v })} min={1} max={40} step={0.1} width={80} ariaLabel="Robot width (in)" /> ×
              <NumberInput value={config.robotL!} onChange={(v) => setConfig({ robotL: v })} min={1} max={40} step={0.1} width={80} ariaLabel="Robot length (in)" />
            </span>
          )}
        </div>
      </Row>
      <Row
        label="Field drawing"
        hint="BIOBUZZ 2026-27 is a built-in drawing measured from the official field CAD (dimensions only; the CAD is not distributed), in the Pedro frame. Your code's coordinates place the robot, so check a known start pose against it. Choose Plain tiles for another season or a practice field."
      >
        <select
          className="select"
          value={config.preset ?? ''}
          onChange={(e) => setConfig({ preset: e.target.value || undefined })}
          aria-label="Field drawing"
          style={{ maxWidth: '100%' }}
        >
          <option value="">App default ({appPresetName})</option>
          {FIELD_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Row>
      {!fieldPreset(resolved.preset) && (
        <Row label="Plain field size">
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <NumberInput value={config.fieldSize} onChange={(v) => setConfig({ fieldSize: v })} min={24} max={400} ariaLabel="Field size (in)" /> in,
            <NumberInput value={config.tiles} onChange={(v) => setConfig({ tiles: Math.round(v) })} min={1} max={20} width={72} ariaLabel="Tiles per side" /> tiles per side
          </div>
        </Row>
      )}
      <Row label="Defaults" hint="The app defaults are in Settings > Project > Field and robot.">
        <div className="row">
          <button
            className="btn small"
            disabled={!overridden}
            onClick={() => setConfig({ frame: undefined, preset: undefined, robotW: undefined, robotL: undefined })}
          >
            Use the app defaults
          </button>
        </div>
      </Row>
      <Row label="Trail">
        <div className="row" style={{ gap: 10 }}>
          <NumberInput value={config.trailSeconds} onChange={(v) => setConfig({ trailSeconds: v })} min={0} max={120} width={76} ariaLabel="Trail length (s)" /> s
          <label className="checkbox">
            <input type="checkbox" checked={config.trailBySpeed} onChange={(e) => setConfig({ trailBySpeed: e.target.checked })} /> Color by speed
          </label>
        </div>
      </Row>
      <Row label="Show" hint={keepOutHint(fp, fieldSizeOf(resolved))}>
        <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
          <label className="checkbox">
            <input type="checkbox" checked={config.showStartGhost} onChange={(e) => setConfig({ showStartGhost: e.target.checked })} /> Start-pose ghost
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showLabels} onChange={(e) => setConfig({ showLabels: e.target.checked })} /> Labels
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.smooth} onChange={(e) => setConfig({ smooth: e.target.checked })} /> Smooth motion
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showKeepOuts} onChange={(e) => setConfig({ showKeepOuts: e.target.checked })} /> No-go areas
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showReadout !== false} onChange={(e) => setConfig({ showReadout: e.target.checked })} /> Text readout
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showPoseBox !== false} onChange={(e) => setConfig({ showPoseBox: e.target.checked })} /> Pose box
          </label>
        </div>
      </Row>
      <Row label="Markers">
        <div className="row">
          <span className="muted">
            {plural(config.markers.length, 'marker')}
          </span>
          <button className="btn small" disabled={!config.markers.length} onClick={() => setConfig({ markers: [] })}>
            Remove all
          </button>
        </div>
      </Row>
    </div>
  );
}

/** The Field card's settings (the widget's settings dialog): the form with the Tools setting. */
export function FieldCardSettings(props: WidgetSettingsProps<FieldConfig>) {
  return <FieldSettings {...props} card />;
}
