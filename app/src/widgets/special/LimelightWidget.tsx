// Limelight widget: target valid, big tx with an aim bar (green inside the tolerance), ty, ta, fps, range, and
// AprilTag chips, read from topics under a prefix (default "Limelight/"), with an optional small camera picture.
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useTopicValue } from '../../robot/store';
import { CameraView, CAMERA_DEFAULTS } from './CameraWidget';
import { NumberInput, Row } from '../../special/pickers';
import { clamp, fx, num, useElementSize } from '../../special/util';
import '../../special/special.css';

export interface LimelightConfig {
  prefix: string;
  /** |tx| below this (deg) = aimed (green). */
  tolerance: number;
  /** Aim bar half-width (deg). */
  barRange: number;
  showCamera: boolean;
}

export const LIMELIGHT_DEFAULTS: LimelightConfig = { prefix: 'Limelight/', tolerance: 1.5, barRange: 27, showCamera: false };

export function LimelightReadout({ config: raw, big }: { config: LimelightConfig; big?: boolean }) {
  const config = { ...LIMELIGHT_DEFAULTS, ...raw };
  const p = config.prefix;
  const validRaw = useTopicValue(p + 'valid');
  const tx = num(useTopicValue(p + 'tx'));
  const ty = num(useTopicValue(p + 'ty'));
  const ta = num(useTopicValue(p + 'ta'));
  const fps = num(useTopicValue(p + 'fps'));
  const range = num(useTopicValue(p + 'rangeIn'));
  const tagsRaw = useTopicValue(p + 'tags');
  const [ref, size] = useElementSize<HTMLDivElement>();
  const valid = validRaw === true || validRaw === 1;
  const known = validRaw !== undefined;
  const tags = Array.isArray(tagsRaw) ? tagsRaw.map(String) : typeof tagsRaw === 'string' && tagsRaw ? tagsRaw.split(/[,\s]+/) : [];
  const aimed = valid && tx != null && Math.abs(tx) < config.tolerance;
  const markerPct = tx != null ? 50 + (clamp(tx, -config.barRange, config.barRange) / config.barRange) * 50 : 50;
  const bandPct = (config.tolerance / config.barRange) * 50;
  const narrow = size.width < 300;
  const txSize = big ? 56 : narrow ? 30 : 40;

  return (
    <div ref={ref} className="sp-col sp-fill" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className={`badge ${!known ? 'off' : valid ? 'ok' : 'err'}`} aria-live="polite">
          {!known ? 'No data' : valid ? '✓ TARGET' : '✕ NO TARGET'}
        </span>
        {aimed && <span className="badge ok">✓ AIMED (|tx| &lt; {config.tolerance}°)</span>}
        {valid && !aimed && tx != null && <span className="badge warn">{tx > 0 ? 'Target right →' : '← Target left'}</span>}
        <span className="mono muted" title="Camera frames per second">
          {fx(fps, 0)} fps
        </span>
      </div>
      <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
        <span className="label">tx</span>
        <span className={`num-big ${!valid ? 'muted' : aimed ? 'text-go' : 'text-warn'}`} style={{ fontSize: txSize }}>
          {tx != null ? `${tx >= 0 ? '+' : ''}${tx.toFixed(1)}°` : '—'}
        </span>
      </div>
      <div className="sp-aimbar" role="meter" aria-label="Horizontal aim error tx" aria-valuemin={-config.barRange} aria-valuemax={config.barRange} aria-valuenow={tx ?? 0}>
        <div className="band" style={{ left: `${50 - bandPct}%`, width: `${bandPct * 2}%` }} />
        <div className="center" />
        <div className={`marker ${!valid ? 'off' : aimed ? 'ok' : ''}`} style={{ left: `${markerPct}%` }} />
      </div>
      <div className="row muted" style={{ justifyContent: 'space-between', fontSize: 11, marginTop: -4 }}>
        <span>−{config.barRange}° left</span>
        <span>right +{config.barRange}°</span>
      </div>
      <div className="sp-stats">
        <div className="sp-stat">
          <span className="label">ty</span>
          <span className="v">{fx(ty)}°</span>
        </div>
        <div className="sp-stat">
          <span className="label">ta (area)</span>
          <span className="v">{fx(ta, 2)}%</span>
        </div>
        <div className="sp-stat">
          <span className="label">Range</span>
          <span className="v">{fx(range)} in</span>
        </div>
      </div>
      <div className="row" style={{ gap: 4 }} aria-label="AprilTags in view">
        <span className="label">Tags</span>
        {tags.length ? (
          tags.map((t, i) => (
            <span key={`${t}-${i}`} className="chip pop-in">
              #{t}
            </span>
          ))
        ) : (
          <span className="muted" style={{ fontSize: 12 }}>
            none in view
          </span>
        )}
      </div>
      {config.showCamera && (
        <div className="sp-grow" style={{ minHeight: 120 }}>
          <CameraView config={{ ...CAMERA_DEFAULTS, txTopic: p + 'tx', tyTopic: p + 'ty', validTopic: p + 'valid' }} compact />
        </div>
      )}
    </div>
  );
}

function LimelightWidget({ config }: WidgetProps<LimelightConfig>) {
  return <LimelightReadout config={config} />;
}

export function LimelightSettings({ config: raw, setConfig }: WidgetSettingsProps<LimelightConfig>) {
  const config = { ...LIMELIGHT_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row label="Topic prefix" hint="Reads <prefix>valid, tx, ty, ta, fps, tags, and rangeIn.">
        <input className="input mono" value={config.prefix} onChange={(e) => setConfig({ prefix: e.target.value })} />
      </Row>
      <Row label="Aim tolerance (deg)" hint="Green when |tx| is below this.">
        <NumberInput value={config.tolerance} onChange={(v) => setConfig({ tolerance: v })} min={0.1} step={0.1} />
      </Row>
      <Row label="Aim bar range (deg)">
        <NumberInput value={config.barRange} onChange={(v) => setConfig({ barRange: v })} min={1} />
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
  name: 'Limelight',
  category: 'Field & Vision',
  description: 'Target valid, tx with an aim bar, ty, ta, fps, range, and AprilTag IDs.',
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 3 },
  defaultConfig(topic) {
    if (topic) {
      const i = topic.name.lastIndexOf('/');
      if (i > 0) return { ...LIMELIGHT_DEFAULTS, prefix: topic.name.slice(0, i + 1) };
    }
    return { ...LIMELIGHT_DEFAULTS };
  },
  fit: (t) => (/limelight/i.test(t.name) ? 6 : 0),
  component: LimelightWidget,
  settings: LimelightSettings,
};
