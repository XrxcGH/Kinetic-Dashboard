// Vision target widget (Limelight or any vision code): target valid, big tx with an aim bar (green inside the
// tolerance) over a tick scale, ty, ta, fps, latency, range, and AprilTag chips, with an optional small camera.  It reads
// the camera named by its prefix (default "Limelight/"): each value by role in that group, else "<prefix>tx" and the
// other old names (visionTopics.ts).  With the built-in prefix and no Limelight, it finds the robot's other camera.
// With nothing to read it shows the shared WidgetState.
import { useMemo } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useOpenSettings, useTopicValues } from '../../dashboard/widgetEnv';
import { CameraView, CAMERA_DEFAULTS } from './CameraWidget';
import { useOpModeSeen, useTopicState, WidgetState, type WidgetStateKind } from '../basic/common';
import { NumberInput, Row } from '../../components/pickers';
import { clamp, fx, num } from '../../lib/num';
import { Stat } from '../../components/panelKit';
import { useRobot } from '../../robot/store';
import { groupOfPrefix, tagIdList } from '../../robot/roles';
import { autoVisionPrefix, BUILTIN_VISION_PREFIX, visionLeafTopics, visionSourceGroups } from './visionTopics';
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
  const [validRaw, txRaw, tyRaw, taRaw, fpsRaw, rangeRaw, tagsRaw, latencyRaw] = useTopicValues([
    leaf.valid,
    leaf.tx,
    leaf.ty,
    leaf.ta,
    leaf.fps,
    leaf.range,
    leaf.tags,
    leaf.latency,
  ]);
  const tx = num(txRaw);
  const ty = num(tyRaw);
  const ta = num(taRaw);
  const fps = num(fpsRaw);
  const range = num(rangeRaw);
  const latency = num(latencyRaw);
  const valid = validRaw === true || validRaw === 1;
  const known = validRaw !== undefined;
  // Something to read: the readout draws (with dashes for what is still missing).
  const st = useTopicState([leaf.valid, leaf.tx, leaf.ty, leaf.tags], known || tx != null || ty != null);
  const tags = tagIdList(tagsRaw);
  const aimed = valid && tx != null && Math.abs(tx) < config.tolerance;
  const barRange = config.barRange > 0 ? config.barRange : 27;
  const markerPct = tx != null ? 50 + (clamp(tx, -barRange, barRange) / barRange) * 50 : 50;
  const bandPct = clamp((config.tolerance / barRange) * 50, 0, 50);

  // density: how much fits in the card (the camera takes the rest when it is on)
  const h = height ?? 1000;
  const w = width ?? 1000;
  const spare = config.showCamera ? h - 130 : h;
  // "Found automatically: <camera>" (one 18 px line) only where it leaves the full layout's room.
  const autoNote = !!autoGroup && (height == null || spare >= 236 + 22);
  const room = autoNote ? spare - 22 : spare;
  const full = room >= 236;
  const showScale = room >= 150;
  const showTags = room >= 190;
  // the big number grows with the spare height, as far as the width allows ("+12.3°" is six characters)
  const widthCap = Math.floor((w - 56) / 3.75);
  const txSize = big ? 56 : !showScale ? 26 : Math.round(clamp(Math.min(full ? room - 184 : room - 124, widthCap), 26, 56));
  const info = w < 200 ? `ty ${fx(ty)}° · ${fx(range)} in` : `ty ${fx(ty)}° · ta ${fx(ta, 2)}% · ${fx(range)} in`;
  const infoInline = !full && w >= 380;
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
          <CameraView config={camera} compact />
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
          <span className={`badge ${!known ? 'off' : valid ? 'ok' : 'err'}`}>{!known ? 'No data' : valid ? '✓ Target' : '✕ No target'}</span>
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
      <div className="sp-tx">
        <span className="label">tx</span>
        <span className={`num-big ${!valid ? 'muted' : aimed ? 'text-go' : 'text-warn'}`} style={{ fontSize: txSize }}>
          {tx != null ? `${tx >= 0 ? '+' : '−'}${Math.abs(tx).toFixed(1)}°` : '—'}
        </span>
        {infoInline && (
          <span className="mono muted sp-ellipsis" style={{ fontSize: 12, marginLeft: 'auto' }} title="ty, target area, and range">
            {info}
          </span>
        )}
      </div>
      <div className="sp-aim">
        <div className="sp-aimbar" role="meter" aria-label="Horizontal aim error tx (degrees)" aria-valuemin={-barRange} aria-valuemax={barRange} aria-valuenow={tx ?? 0} aria-valuetext={tx != null ? `${tx.toFixed(1)} degrees${aimed ? ', aimed' : ''}` : 'no value'}>
          <div className="band" style={{ left: `${50 - bandPct}%`, width: `${bandPct * 2}%` }} />
          <div className="center" />
          <div className={`marker ${!valid ? 'off' : aimed ? 'ok' : ''}`} style={{ left: `${markerPct}%` }} />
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
        <div className="mono muted sp-ellipsis" style={{ fontSize: 12, lineHeight: '16px' }} title="ty, target area, and range">
          {info}
        </div>
      )}
      {full && (
        <div className="sp-stats dense" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <Stat label="ty">{fx(ty)}°</Stat>
          <Stat label="Area">{fx(ta, 2)}%</Stat>
          <Stat label="Range">
            {fx(range)}
            <span className="u">in</span>
          </Stat>
        </div>
      )}
      {showTags && (
        <div className="row" style={{ gap: 6, minWidth: 0 }} aria-label="AprilTags in view">
          <span className="label">Tags</span>
          {tags.length ? (
            tags.map((t, i) => (
              <span key={`${t}-${i}`} className="chip pop-in">
                #{t}
              </span>
            ))
          ) : (
            <span className="muted" style={{ fontSize: 12.5 }}>
              None in view
            </span>
          )}
        </div>
      )}
      {config.showCamera && (
        <div className="sp-grow" style={{ minHeight: 110 }}>
          <CameraView config={camera} compact />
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
      <Row label="Aim tolerance (deg)" hint="Green when |tx| is below this.">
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
  description: 'Target found or not, tx with an aim bar, ty, ta, fps, latency, range, and AprilTag IDs, from the vision topics of any camera (Limelight/ by default).',
  defaultSize: { w: 5, h: 5 },
  minSize: { w: 3, h: 3 },
  icon: '🎯',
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
