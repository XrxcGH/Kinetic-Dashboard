// Camera widget: MJPEG stream in an <img> (robot proxy /camera/limelight by default, the Limelight port 5800 on the
// robot, or any URL), with reconnect, a crosshair, an optional tx/ty target marker, and PNG snapshots.
import { useEffect, useRef, useState } from 'react';
import { HTTP_ENDPOINTS } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { robotHttpUrl, useRobot, useTopicValue } from '../../robot/store';
import { notify } from '../../components/toast';
import { fileStamp } from '../../components/files';
import { NumberInput, Row, Seg, TopicInput } from '../../special/pickers';
import { num, useElementSize } from '../../special/util';
import '../../special/special.css';

export type CameraSource = 'robot' | 'direct' | 'custom';

export interface CameraConfig {
  source: CameraSource;
  /** custom: absolute URL.  direct: port on the robot (default 5800). */
  url: string;
  directPort: number;
  crosshair: boolean;
  showTarget: boolean;
  txTopic: string;
  tyTopic: string;
  validTopic: string;
  /** Camera field of view (deg), to place the tx/ty marker.  Limelight 3A: 54.5 x 42. */
  hfov: number;
  vfov: number;
}

export const CAMERA_DEFAULTS: CameraConfig = {
  source: 'robot',
  url: '',
  directPort: 5800,
  crosshair: true,
  showTarget: true,
  txTopic: 'Limelight/tx',
  tyTopic: 'Limelight/ty',
  validTopic: 'Limelight/valid',
  hfov: 54.5,
  vfov: 42,
};

function useStreamUrl(c: CameraConfig): string {
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const helloCam = useRobot((s) => s.hello?.cameras?.[0]?.url);
  if (c.source === 'custom') return c.url.trim();
  if (c.source === 'direct') return `http://${host}:${c.directPort || 5800}/`;
  void port;
  return robotHttpUrl(helloCam || HTTP_ENDPOINTS.limelightStream);
}

type Status = 'connecting' | 'live' | 'error';

export function CameraView({ config: raw, compact }: { config: CameraConfig; compact?: boolean }) {
  const config = { ...CAMERA_DEFAULTS, ...raw };
  const url = useStreamUrl(config);
  const connected = useRobot((s) => s.status === 'connected');
  const [nonce, setNonce] = useState(0);
  const [status, setStatus] = useState<Status>('connecting');
  const [cors, setCors] = useState(config.source === 'robot');
  const imgRef = useRef<HTMLImageElement>(null);
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const [natural, setNatural] = useState({ w: 640, h: 480 });

  useEffect(() => {
    setStatus('connecting');
    setCors(config.source === 'robot');
  }, [url, nonce, config.source]);

  // MJPEG <img> fires no reliable load event: poll the decoded size.
  useEffect(() => {
    const id = window.setInterval(() => {
      const img = imgRef.current;
      if (img && img.naturalWidth > 0) {
        setStatus((s) => (s === 'error' ? s : 'live'));
        setNatural((n) => (n.w === img.naturalWidth && n.h === img.naturalHeight ? n : { w: img.naturalWidth, h: img.naturalHeight }));
      }
    }, 500);
    return () => clearInterval(id);
  }, []);

  // retry every 5 s while broken
  useEffect(() => {
    if (status !== 'error') return;
    const id = window.setTimeout(() => setNonce((n) => n + 1), 5000);
    return () => clearTimeout(id);
  }, [status]);

  const src = url ? `${url}${url.includes('?') ? '&' : '?'}k=${nonce}` : '';

  function snapshot() {
    const img = imgRef.current;
    if (!img || !img.naturalWidth) {
      notify('No camera picture to save yet.', 'warn');
      return;
    }
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    try {
      ctx.drawImage(img, 0, 0);
      c.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `camera_${fileStamp()}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        notify('Snapshot saved to your Downloads folder.', 'ok');
      }, 'image/png');
    } catch {
      notify('The camera server does not allow snapshots (no CORS header). Use the robot-proxied stream.', 'err');
    }
  }

  // displayed image rectangle inside the box (object-fit: contain)
  const scale = Math.min(box.width / natural.w, box.height / natural.h) || 0;
  const dw = natural.w * scale;
  const dh = natural.h * scale;
  const ox = (box.width - dw) / 2;
  const oy = (box.height - dh) / 2;

  return (
    <div ref={boxRef} className="sp-camera" role="group" aria-label="Camera stream">
      {src && (
        <img
          key={`${src}-${cors ? 'c' : 'n'}`}
          ref={imgRef}
          src={src}
          alt="Live camera"
          crossOrigin={cors ? 'anonymous' : undefined}
          onLoad={() => setStatus('live')}
          onError={() => {
            if (cors) setCors(false);
            else setStatus('error');
          }}
          style={{ visibility: status === 'error' ? 'hidden' : 'visible' }}
        />
      )}
      {status === 'live' && (
        <svg viewBox={`0 0 ${Math.max(1, box.width)} ${Math.max(1, box.height)}`} aria-hidden>
          {config.crosshair && (
            <g stroke="rgba(255,255,255,0.75)" strokeWidth={1}>
              <line x1={ox + dw / 2} y1={oy} x2={ox + dw / 2} y2={oy + dh} strokeDasharray="4 4" />
              <line x1={ox} y1={oy + dh / 2} x2={ox + dw} y2={oy + dh / 2} strokeDasharray="4 4" />
              <circle cx={ox + dw / 2} cy={oy + dh / 2} r={10} fill="none" />
            </g>
          )}
          {config.showTarget && <TargetMarker config={config} ox={ox} oy={oy} dw={dw} dh={dh} />}
        </svg>
      )}
      {status !== 'live' && (
        <div className="sp-cam-empty">
          {status === 'connecting' ? (
            <>
              <span className="spinner lg" aria-hidden />
              <div>Connecting to the camera…</div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 15, fontWeight: 600 }}>✕ No stream</div>
              <div className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                {url || 'No URL set'}
              </div>
              {!compact && (
                <div style={{ fontSize: 12, maxWidth: 360 }}>
                  {connected ? 'The robot is connected, but the camera does not answer. Is the Limelight plugged in and powered?' : 'Not connected to the robot.'} Retrying every 5
                  seconds.
                </div>
              )}
            </>
          )}
          <button className="btn small" onClick={() => setNonce((n) => n + 1)}>
            ⟳ Reconnect
          </button>
        </div>
      )}
      <div className="sp-cam-status" aria-live="polite">
        <span className={`dot ${status === 'live' ? 'ok' : status === 'error' ? 'err' : 'warn'}`} aria-hidden />
        {status === 'live' ? 'LIVE' : status === 'error' ? 'NO STREAM' : 'CONNECTING'}
      </div>
      <div className="sp-cam-bar">
        <button className="btn small" onClick={() => setNonce((n) => n + 1)} aria-label="Reconnect the stream" title="Reconnect">
          ⟳
        </button>
        <button className="btn small" onClick={snapshot} aria-label="Save a snapshot as PNG" title="Snapshot (PNG)">
          ⧉ Snapshot
        </button>
      </div>
    </div>
  );
}

function TargetMarker({ config, ox, oy, dw, dh }: { config: CameraConfig; ox: number; oy: number; dw: number; dh: number }) {
  const tx = num(useTopicValue(config.txTopic));
  const ty = num(useTopicValue(config.tyTopic));
  const valid = useTopicValue(config.validTopic);
  if (tx == null || ty == null || valid === false) return null;
  const x = ox + dw / 2 + (tx / (config.hfov / 2)) * (dw / 2);
  const y = oy + dh / 2 - (ty / (config.vfov / 2)) * (dh / 2);
  return (
    <g>
      <line x1={ox + dw / 2} y1={oy + dh / 2} x2={x} y2={y} stroke="#22c55e" strokeWidth={1.5} strokeDasharray="3 3" />
      <circle cx={x} cy={y} r={9} fill="none" stroke="#22c55e" strokeWidth={2.5} />
      <text x={x + 12} y={y - 10} fill="#ffffff" fontSize={12} fontFamily="monospace" stroke="#000" strokeWidth={3} paintOrder="stroke">
        tx {tx.toFixed(1)}° ty {ty.toFixed(1)}°
      </text>
    </g>
  );
}

function CameraWidget({ config }: WidgetProps<CameraConfig>) {
  return <CameraView config={config} />;
}

export function CameraSettings({ config: raw, setConfig }: WidgetSettingsProps<CameraConfig>) {
  const config = { ...CAMERA_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row
        label="Source"
        hint={
          config.source === 'robot'
            ? 'Through the robot app (/camera/limelight), works on the robot Wi-Fi.'
            : config.source === 'direct'
              ? 'Straight from the Limelight port on the robot address.'
              : 'Any MJPEG or image URL.'
        }
      >
        <Seg
          value={config.source}
          onChange={(v) => setConfig({ source: v })}
          options={[
            { value: 'robot', label: 'Robot proxy' },
            { value: 'direct', label: 'Direct :5800' },
            { value: 'custom', label: 'Custom URL' },
          ]}
        />
      </Row>
      {config.source === 'custom' && (
        <Row label="URL">
          <input className="input mono" value={config.url} onChange={(e) => setConfig({ url: e.target.value })} placeholder="http://172.29.0.1:5800/" />
        </Row>
      )}
      {config.source === 'direct' && (
        <Row label="Port">
          <NumberInput value={config.directPort} onChange={(v) => setConfig({ directPort: Math.round(v) })} min={1} max={65535} />
        </Row>
      )}
      <Row label="Overlay">
        <div className="row">
          <label className="checkbox">
            <input type="checkbox" checked={config.crosshair} onChange={(e) => setConfig({ crosshair: e.target.checked })} /> Crosshair
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showTarget} onChange={(e) => setConfig({ showTarget: e.target.checked })} /> Target from tx/ty
          </label>
        </div>
      </Row>
      <Row label="tx / ty / valid topics">
        <div className="col">
          <TopicInput value={config.txTopic} onChange={(v) => setConfig({ txTopic: v })} />
          <TopicInput value={config.tyTopic} onChange={(v) => setConfig({ tyTopic: v })} />
          <TopicInput value={config.validTopic} onChange={(v) => setConfig({ validTopic: v })} />
        </div>
      </Row>
      <Row label="Field of view (deg)" hint="Horizontal and vertical. Limelight 3A: 54.5 and 42.">
        <div className="row">
          <NumberInput value={config.hfov} onChange={(v) => setConfig({ hfov: v })} min={10} max={180} /> ×
          <NumberInput value={config.vfov} onChange={(v) => setConfig({ vfov: v })} min={10} max={180} />
        </div>
      </Row>
    </div>
  );
}

export const cameraWidget: WidgetDefinition<CameraConfig> = {
  type: 'camera',
  name: 'Camera',
  category: 'Field & Vision',
  description: 'Live camera (Limelight) stream with a crosshair, the tx/ty target, reconnect, and snapshots.',
  defaultSize: { w: 5, h: 4 },
  minSize: { w: 2, h: 2 },
  defaultConfig: () => ({ ...CAMERA_DEFAULTS }),
  component: CameraWidget,
  settings: CameraSettings,
};
