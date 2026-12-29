// Vision target widget (Limelight or any vision code): target valid, big tx with an aim bar (green inside the
// tolerance) over a tick scale, ty, ta, fps, latency, tag distance, and AprilTag chips, with an optional small camera.  It reads
// the camera named by its prefix (default "Limelight/"): each value by role in that group, else "<prefix>tx" and the
// other old names (visionTopics.ts).  Where the card has room it adds a row for each published camera pose (MegaTag 2
// and MegaTag 1, "Field/<camera>" and "Field/<camera> MT1") and one for the std devs (x, y, heading); each row hides
// while its topic is absent.  Poses show in the dashboard's field frame (limelightPose.ts).  With the built-in prefix
// and no Limelight, it finds the robot's other camera.
// With nothing to read it shows the shared WidgetState.
import { Fragment, useMemo } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useOpenSettings, useTopicValues } from '../../dashboard/widgetEnv';
import { CAMERA_DEFAULTS } from './cameraConfig';
import { CameraView, SMALL_VIEW_FPS } from './CameraView';
import { useOpModeSeen, useTopicState, WidgetState, type WidgetStateKind } from '../basic/common';
import { NumberInput, Row } from '../../components/pickers';
import { clamp, fixed, fx, num, signed } from '../../lib/num';
import { Stat } from '../../components/panelKit';
import { useRobot } from '../../robot/store';
import { groupOfPrefix, tagIdList } from '../../robot/roles';
import { autoVisionPrefix, BUILTIN_VISION_PREFIX, megaTagPair, visionLeafTopics, visionSourceGroups, type MegaTagNumber } from './visionTopics';
import { convertPose, frameLabel, posePartsText, rawPoseText } from './limelightPose';
import { useDisplayFrame } from './useDisplayFrame';
import '../../components/panelKit.css';
import './limelight.css';

export interface LimelightConfig {
  prefix: string;
  /** |tx| below this (deg) = aimed (green). */
  tolerance: number;
  /** Aim bar half-width (deg). */
  barRange: number;
  showCamera: boolean;
}

export const LIMELIGHT_DEFAULTS: LimelightConfig = { prefix: BUILTIN_VISION_PREFIX, tolerance: 1.5, barRange: 27, showCamera: false };

function tickLabel(v: number): string {
  const r = Math.round(v * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}°`;
}

/** A number with its unit, or only the dash when it is missing. */
function unit(v: number | undefined, digits: number, u: string): string {
  return v == null ? fx(v) : `${fx(v, digits)}${u}`;
}

/** A finite number array value, or null. */
function numbers(v: unknown): number[] | null {
  if (!Array.isArray(v) && !ArrayBuffer.isView(v)) return null;
  const out = Array.from(v as ArrayLike<unknown>, (x) => Number(x));
  return out.length >= 2 && out.every((x) => Number.isFinite(x)) ? out : null;
}

/** The std devs row's value, in parts: "x 1.2", "y 1.3 in", "heading 2.0°" (inches and radians published), or a dash. */
function stdDevsRowParts(v: unknown): string[] {
  const p = numbers(v);
  if (!p) return ['—'];
  const parts = [`x ${fixed(Math.abs(p[0]), 1)}`, `y ${fixed(Math.abs(p[1]), 1)} in`];
  if (p.length > 2) parts.push(`heading ${fixed(Math.abs((p[2] * 180) / Math.PI), 1)}°`);
  return parts;
}

/** The widest usual form of each row's parts (three-digit values with a sign), for the rows' height budget. */
const ROW_BUDGET = {
  pose: ['x −000.0', 'y −000.0 in', '−000.0°'],
  std: ['x 000.0', 'y 000.0 in', 'heading 000.0°'],
} as const;

/**
 * How many lines a row value takes when it wraps between its parts in `maxChars` characters a line ("a · b · c", each
 * part kept whole, the " · " left at the end of a line).
 */
function rowLines(parts: string[], maxChars: number): number {
  let lines = 1;
  let used = 0;
  parts.forEach((part, i) => {
    const len = part.length + (i < parts.length - 1 ? 2 : 0);
    if (used > 0 && used + 1 + len > maxChars) {
      lines++;
      used = len;
    } else used += (used > 0 ? 1 : 0) + len;
  });
  return lines;
}

/** The label of a camera pose row: "MegaTag 2", "MegaTag 1", or, when the names say neither, "Pose" and "Other pose". */
function poseLabel(n: MegaTagNumber, other: boolean): string {
  return n === 2 ? 'MegaTag 2' : n === 1 ? 'MegaTag 1' : other ? 'Other pose' : 'Pose';
}

/** The state shown instead of the readout when nothing has arrived under the prefix. */
function VisionState({ kind, prefix, compact, onSettings }: { kind: WidgetStateKind; prefix: string; compact?: boolean; onSettings?: () => void }) {
  const cardSettings = useOpenSettings();
  const openSettings = onSettings ?? cardSettings;
  const opModeSeen = useOpModeSeen();
  const settings = openSettings ? { label: 'Change prefix', onClick: openSettings, icon: 'gear' as const } : null;
  if (kind === 'offline') return <WidgetState kind="offline" compact={compact} hint="Connect to the robot, or replay a recording, to see the vision target." />;
  if (kind === 'missing')
    return (
      <WidgetState
        kind="missing"
        compact={compact}
        icon="target"
        title={opModeSeen ? 'No vision topics' : 'No vision topics yet'}
        hint={`Publish ${prefix}valid, tx, and ty from your vision code (Limelight or AprilTag), or change the prefix.`}
        action={settings}
      />
    );
  if (kind === 'unbound') return <WidgetState kind="unbound" compact={compact} icon="target" title="Choose a topic prefix" hint="The readout reads <prefix>valid, tx, and ty." action={settings} />;
  return (
    <WidgetState
      kind="waiting"
      compact={compact}
      icon="target"
      title="No target data yet"
      hint={`Connected. The target shows once the robot publishes ${prefix}tx, usually while an OpMode runs.`}
    />
  );
}

/**
 * The Limelight readout.  `width` / `height` (px) are given by the widget so the layout can drop its extras in a small
 * card; without them (on a page) everything is shown.
 */
export function LimelightReadout({
  config: raw,
  big,
  width,
  height,
  onSettings,
}: {
  config: LimelightConfig;
  big?: boolean;
  width?: number;
  height?: number;
  /** Opens the readout settings (pages); on a dashboard card the card's own settings are used. */
  onSettings?: () => void;
}) {
  const config = { ...LIMELIGHT_DEFAULTS, ...raw };
  // The topic list changes only when topics are announced, so these stay cheap at the data rate.
  const topics = useRobot((s) => s.topics);
  const p = useMemo(() => autoVisionPrefix(topics, config.prefix), [topics, config.prefix]);
  const leaf = useMemo(() => visionLeafTopics(topics, p), [topics, p]);
  const autoGroup = p !== config.prefix ? groupOfPrefix(p) : undefined;
  const sourceCamera = useMemo(() => {
    const g = groupOfPrefix(p)?.toLowerCase();
    return visionSourceGroups(topics).find((s) => s.toLowerCase() === g) ?? 'Limelight';
  }, [topics, p]);
  // One throttled subscription (the widget's update period) for every value the readout shows.
  const [validRaw, txRaw, tyRaw, taRaw, fpsRaw, rangeRaw, tagsRaw, latencyRaw, poseRaw, altRaw, stdRaw] = useTopicValues([
    leaf.valid,
    leaf.tx,
    leaf.ty,
    leaf.ta,
    leaf.fps,
    leaf.range,
    leaf.tags,
    leaf.latency,
    leaf.pose,
    leaf.altPose,
    leaf.stdDevs,
  ]);
  const valid = validRaw === true || validRaw === 1;
  const known = validRaw !== undefined;
  // A camera that says it has no target sends zeros (or its last values) for these: they show as dashes, never as "aimed".
  // Without a valid topic, 0 and 0 mean the same: a real target is never exactly in the center both ways.
  const unsaid = !known && num(txRaw) === 0 && (num(tyRaw) ?? 0) === 0;
  const noTarget = (known && !valid) || unsaid;
  const seen = (v: unknown) => (noTarget ? undefined : num(v));
  const tx = seen(txRaw);
  const ty = seen(tyRaw);
  const ta = seen(taRaw);
  const fps = num(fpsRaw);
  const validHint = `Send ${p}valid to see whether there is a target.`;
  const range = seen(rangeRaw);
  const latency = num(latencyRaw);
  // Something to read: the readout draws (with dashes for what is still missing).
  const st = useTopicState([leaf.valid, leaf.tx, leaf.ty, leaf.tags], known || unsaid || tx != null || ty != null);
  const tags = tagIdList(tagsRaw);
  const aimed = valid && tx != null && Math.abs(tx) < config.tolerance;
  const barRange = config.barRange > 0 ? config.barRange : 27;
  const markerPct = tx != null ? 50 + (clamp(tx, -barRange, barRange) / barRange) * 50 : null;
  const bandPct = clamp((config.tolerance / barRange) * 50, 0, 50);

  // The pose and std-dev rows: one per published topic (MegaTag names from the other pose's name, megaTagPair).
  const hasAlt = topics[leaf.altPose] !== undefined;
  const pair = megaTagPair(hasAlt ? leaf.altPose : undefined);
  // Poses show in the dashboard's field frame, named once in a row of its own; the tooltip has the pose as it was sent.
  const display = useDisplayFrame();
  const poseRow = (key: string, label: string, topic: string, raw: unknown) => {
    const pose = numbers(raw);
    const from = display.frameOf(topics[topic]);
    const parts = posePartsText(pose && convertPose(pose.slice(0, 3), from, display.frame, display.size));
    return { key, label, topic, parts, note: rawPoseText(pose && pose.slice(0, 3), from) };
  };
  const poseRows: { key: string; label: string; topic: string; parts: string[]; note?: string }[] = [];
  // Muted, as last values, only while the camera says it has no target (a robot without a valid topic never mutes them).
  const rowsOld = known && noTarget;
  if (topics[leaf.pose] !== undefined) poseRows.push(poseRow('pose', poseLabel(pair.main, false), leaf.pose, poseRaw));
  if (hasAlt) poseRows.push(poseRow('alt', poseLabel(pair.alt, true), leaf.altPose, altRaw));
  if (poseRows.length) poseRows.push({ key: 'frame', label: 'Frame', topic: '', parts: [frameLabel(display.frame)] });
  if (topics[leaf.stdDevs] !== undefined) poseRows.push({ key: 'std', label: 'Std devs', topic: leaf.stdDevs, parts: stdDevsRowParts(stdRaw) });

  // density: how much fits in the card (the camera takes the rest when it is on)
  const h = height ?? 1000;
  const w = width ?? 1000;
  const spare = config.showCamera ? h - 130 : h;
  // "Found automatically: <camera>" (one 18 px line) only where it leaves the full layout's room.
  const autoNote = !!autoGroup && (height == null || spare >= 236 + 22);
  const validNote = unsaid && (height == null || spare >= 236 + (autoNote ? 66 : 44));
  const baseRoom = spare - (autoNote ? 22 : 0) - (validNote ? 44 : 0);
  // The rows (18 px lines, 2 px apart, after a gap) only where the full layout keeps its room.  A value wraps between
  // its parts where its column is narrow: about 7.2 px a character at 12 px mono, beside the label column (11 px
  // labels with 0.12em letter-spacing, about 7.92 px a character, plus the 10 px gap).  Each row is budgeted at its
  // widest form (ROW_BUDGET), so the layout does not jump as digits and minus signs come and go; a longer value still
  // counts at its own length.
  const labelW = Math.ceil(Math.max(0, ...poseRows.map((r) => r.label.length)) * 7.92) + 10;
  const rowChars = Math.max(1, Math.floor((w - labelW) / 7.2));
  const budget = (r: (typeof poseRows)[number]) =>
    r.key === 'frame' ? r.parts : ROW_BUDGET[r.key === 'std' ? 'std' : 'pose'].map((b, i) => ((r.parts[i] ?? '').length > b.length ? r.parts[i] : b));
  const rowsH = poseRows.length ? poseRows.reduce((sum, r) => sum + rowLines(budget(r), rowChars) * 18 + 2, 8) : 0;
  const showRows = rowsH > 0 && baseRoom - rowsH >= 236;
  const room = showRows ? baseRoom - rowsH : baseRoom;
  const full = room >= 236;
  const showScale = room >= 150;
  const showTags = room >= 190;
  // the big number grows with the spare height, as far as the width allows ("+12.3°" is six characters; a longer one shrinks)
  const txSigned = tx != null ? signed(tx, 1) : '';
  const txText = txSigned ? `${/^\d/.test(txSigned) ? '+' : ''}${txSigned}°` : '—'; // "+0.0°" dead ahead
  const txEm = Math.max(6, txText.length) * 0.625;
  const txMin = txText.length > 6 ? 14 : 26;
  const widthCap = Math.floor((w - 56) / txEm);
  const txSize = big ? 56 : !showScale ? clamp(widthCap, txMin, 26) : Math.round(clamp(Math.min(full ? room - 184 : room - 124, widthCap), txMin, 56));
  const infoInline = !full && w >= 380;
  // The target area leaves first where the line is short (about 7.2 px a character); beside tx it has what tx leaves.
  const infoW = infoInline ? w - txSize * txEm - 40 : w;
  const info = `ty ${unit(ty, 1, '°')}${infoW < 250 ? '' : ` · ta ${unit(ta, 2, '%')}`} · tag ${unit(range, 1, ' in')}`;
  // Latency next to fps, only where the second badge also fits beside both (never at the card's minimum size).
  const showLatency = latency != null && w >= 340;
  // The small camera: the camera group read now (a vision source), else the Limelight as before (a prefix of old names).
  const camera = { ...CAMERA_DEFAULTS, camera: sourceCamera, txTopic: leaf.tx, tyTopic: leaf.ty, validTopic: leaf.valid };

  if (st) {
    const kind = p.trim() ? st : 'unbound';
    if (!config.showCamera)
      // On a page (no size given) the state gets a box of its own; in a card it fills the card.
      return (
        <div className="sp-fill ws-host" style={height == null ? { height: 200 } : undefined}>
          <VisionState kind={kind} prefix={p} onSettings={onSettings} />
        </div>
      );
    return (
      <div className="sp-col sp-fill ws-host" style={{ gap: 8 }}>
        <VisionState kind={kind} prefix={p} compact onSettings={onSettings} />
        <div className="sp-grow" style={{ minHeight: 110 }}>
          <CameraView config={camera} compact maxFps={SMALL_VIEW_FPS} />
        </div>
      </div>
    );
  }

  return (
    <div className="sp-col sp-fill" style={{ gap: full ? 10 : 6 }}>
      {autoNote && (
        <div
          className="hint sp-ellipsis"
          style={{ margin: 0, lineHeight: '18px' }}
          title={`Nothing is published under ${config.prefix}, so the readout shows the ${autoGroup} vision topics. Change the prefix in the settings.`}
        >
          Found automatically: {autoGroup}
        </div>
      )}
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'nowrap', minWidth: 0 }}>
        <span className="row" style={{ gap: 6, minWidth: 0, flexWrap: 'nowrap', overflow: 'hidden' }} aria-live="polite">
          <span className={`badge ${!known ? 'off' : valid ? 'ok' : 'err'}`} title={known ? undefined : validHint}>{!known ? 'No data' : valid ? '✓ Target' : '✕ No target'}</span>
          {/* The second badge only where it fits whole (the tx number and its color say the same in a narrow card). */}
          {aimed && w >= 250 && (
            <span className="badge ok" title={`|tx| is below ${config.tolerance}°`}>
              ✓ Aimed
            </span>
          )}
          {valid && !aimed && tx != null && w >= 250 && <span className="badge warn">{tx > 0 ? 'Right →' : '← Left'}</span>}
        </span>
        {(fps != null || w >= 250) && (
          <span
            className="mono muted"
            style={{ fontSize: 12, whiteSpace: 'nowrap', flex: 'none' }}
            title={showLatency ? 'Camera frames per second, and the latency of the vision result' : 'Camera frames per second'}
          >
            {fx(fps, 0)} fps
            {showLatency && <> · {fx(latency, 0)} ms</>}
          </span>
        )}
      </div>
      {validNote && (
        <div className="hint" style={{ margin: 0, lineHeight: '18px' }}>
          {validHint}
        </div>
      )}
      <div className="sp-tx">
        <span className="label">tx</span>
        <span className={`num-big ${!valid ? 'muted' : aimed ? 'text-go' : 'text-warn'}`} style={{ fontSize: txSize }}>
          {txText}
        </span>
        {infoInline && (
          <span className="mono muted sp-ellipsis" style={{ fontSize: 12, marginLeft: 'auto' }} title={`ty, target area (ta ${unit(ta, 2, '%')}), and the distance from the camera to the tag`}>
            {info}
          </span>
        )}
      </div>
      <div className="sp-aim">
        <div className="sp-aimbar" role="meter" aria-label="Horizontal aim error tx (degrees)" aria-valuemin={-barRange} aria-valuemax={barRange} aria-valuenow={tx ?? 0} aria-valuetext={tx != null ? `${fixed(tx, 1)} degrees${aimed ? ', aimed' : ''}` : noTarget ? 'No target' : 'No value'}>
          <div className="band" style={{ left: `${50 - bandPct}%`, width: `${bandPct * 2}%` }} />
          <div className="center" />
          {markerPct != null && <div className={`marker ${!valid ? 'off' : aimed ? 'ok' : ''}`} style={{ left: `${markerPct}%` }} />}
        </div>
        {showScale && (
          <div className="sp-scale" aria-hidden>
            {Array.from({ length: 17 }, (_, i) => (
              <i key={i} className={i % 4 === 0 ? 'major' : ''} style={{ left: `calc(${(i / 16) * 100}% - ${i === 16 ? 1 : 0}px)` }} />
            ))}
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className={i === 0 ? 'first' : i === 4 ? 'last' : ''} style={{ left: `${i * 25}%` }}>
                {tickLabel(-barRange + (i * barRange) / 2)}
              </span>
            ))}
          </div>
        )}
      </div>
      {!full && !infoInline && (
        <div className="mono muted sp-ellipsis" style={{ fontSize: 12, lineHeight: '16px' }} title={`ty, target area (ta ${unit(ta, 2, '%')}), and the distance from the camera to the tag`}>
          {info}
        </div>
      )}
      {full && (
        <div className="sp-stats dense" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <Stat label="ty">{unit(ty, 1, '°')}</Stat>
          <Stat label="Area">{unit(ta, 2, '%')}</Stat>
          <Stat label={w < 260 ? 'Tag' : 'Tag distance'} title="From the camera to the tag, not the distance to the goal">
            {fx(range)}
            {range != null && <span className="u">in</span>}
          </Stat>
        </div>
      )}
      {(showRows || showTags) && (
        <dl className="sp-ll-rows" aria-label={rowsOld ? 'Camera poses and std devs, last values (no target now)' : 'Camera poses and std devs'}>
          {(showRows ? poseRows : []).map((r) => (
            <div key={r.key} className={`sp-ll-row ${rowsOld ? 'muted' : ''}`}>
              <dt className="label">{r.label}</dt>
              <dd className="mono" title={
                  r.key === 'frame'
                    ? 'The field frame of the poses above, the same as the Field card'
                    : `${r.topic}${rowsOld ? ' (last value; no target now)' : ''}${r.note ? `\n${r.note}` : ''}`
                }>
                {r.parts.map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 && ' '}
                    <span className="sp-ll-part">{i < r.parts.length - 1 ? `${part} ·` : part}</span>
                  </Fragment>
                ))}
              </dd>
            </div>
          ))}
          {showTags && (
            <div className="sp-ll-row">
              <dt className="label">Tags</dt>
              <dd className="sp-ll-tags" title="AprilTags in view">
                {tags.length
                  ? tags.map((t, i) => (
                      <span key={`${t}-${i}`} className="chip pop-in">
                        #{t}
                      </span>
                    ))
                  : 'None in view'}
              </dd>
            </div>
          )}
        </dl>
      )}
      {config.showCamera && (
        <div className="sp-grow" style={{ minHeight: 110 }}>
          <CameraView config={camera} compact maxFps={SMALL_VIEW_FPS} />
        </div>
      )}
    </div>
  );
}

function LimelightWidget({ config, width, height }: WidgetProps<LimelightConfig>) {
  return <LimelightReadout config={config} width={width} height={height} />;
}

/** Buttons that set the prefix to one of the robot's cameras ("<group>/"); the one read now is pressed and checked. */
function VisionSourceChips({ prefix, onPick }: { prefix: string; onPick(prefix: string): void }) {
  const topics = useRobot((s) => s.topics);
  const groups = useMemo(() => visionSourceGroups(topics), [topics]);
  const current = groupOfPrefix(autoVisionPrefix(topics, prefix))?.toLowerCase();
  if (!groups.length) return null;
  return (
    <Row label="Sources" hint="Vision sources on this robot. Pick one to read its topics; the prefix changes to its name.">
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', minWidth: 0 }} role="group" aria-label="Vision sources on this robot">
        {groups.map((g) => {
          const on = g.toLowerCase() === current;
          return (
            <button key={g} type="button" className={`btn small ${on ? '' : 'ghost'}`} aria-pressed={on} onClick={() => onPick(`${g}/`)} title={`Read the ${g} vision topics`}>
              {on && <span aria-hidden>✓</span>}
              {g}
            </button>
          );
        })}
      </div>
    </Row>
  );
}

export function LimelightSettings({ config: raw, setConfig }: WidgetSettingsProps<LimelightConfig>) {
  const config = { ...LIMELIGHT_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row
        label="Topic prefix"
        hint="Reads the vision topics of the camera with this name (found by role), else <prefix>valid, tx, ty, ta, fps, tags, rangeIn, and latencyMs. Any vision code can publish them, such as a Limelight or an AprilTag processor on a webcam."
      >
        <input className="input mono" value={config.prefix} onChange={(e) => setConfig({ prefix: e.target.value })} aria-label="Topic prefix" spellCheck={false} />
      </Row>
      <VisionSourceChips prefix={config.prefix} onPick={(prefix) => setConfig({ prefix })} />
      <Row label="Aim tolerance (deg)" hint="Green when the angle to the target (tx) is smaller than this.">
        <NumberInput value={config.tolerance} onChange={(v) => setConfig({ tolerance: v })} min={0.1} step={0.1} ariaLabel="Aim tolerance (deg)" />
      </Row>
      <Row label="Aim bar range (deg)">
        <NumberInput value={config.barRange} onChange={(v) => setConfig({ barRange: v })} min={1} ariaLabel="Aim bar range (deg)" />
      </Row>
      <Row label="Camera">
        <label className="checkbox">
          <input type="checkbox" checked={config.showCamera} onChange={(e) => setConfig({ showCamera: e.target.checked })} /> Show a small camera picture
        </label>
      </Row>
    </div>
  );
}

export const limelightWidget: WidgetDefinition<LimelightConfig> = {
  type: 'limelight',
  name: 'Vision target (Limelight)',
  category: 'Field & Vision',
  description: 'Target found or not, tx with an aim bar, ty, ta, fps, latency, tag distance, AprilTag IDs, and the MegaTag poses and std devs, from the vision topics of any camera (Limelight/ by default).',
  defaultSize: { w: 5, h: 5 },
  minSize: { w: 3, h: 3 },
  icon: 'target',
  defaultConfig(topic) {
    if (topic) {
      const i = topic.name.lastIndexOf('/');
      if (i > 0) return { ...LIMELIGHT_DEFAULTS, prefix: topic.name.slice(0, i + 1) };
    }
    return { ...LIMELIGHT_DEFAULTS };
  },
  fit: (t) => (/limelight/i.test(t.name) ? 6 : /^(vision|apriltag|camera)\//i.test(t.name) && /\/(tx|ty|valid)$/i.test(t.name) ? 5 : 0),
  component: LimelightWidget,
  settings: LimelightSettings,
};
