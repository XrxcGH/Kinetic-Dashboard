// Field widget: the 144 x 144 in field with every robot pose, paths, overlays, a fading trail, a measure tool,
// markers, a "zero here" reference (drift checks), the start-pose ghost, and odometry vs vision comparison.
import { useEffect, useRef, useState } from 'react';
import type { FieldOverlay, TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { robotNowMs, useRobot } from '../../robot/store';
import { cssVar, SERIES_COLORS } from '../../lib/theme';
import { askText } from '../../components/Modal';
import { pick, useTopicNamesOfKind } from '../../special/discover';
import {
  drawField, drawInfoBox, drawOp, drawRobot, fromFrame, makeView, poly, speedColor, tileName, toField, toFrame, toScreen,
  type Frame, type Rotation, type View,
} from '../../special/fieldView';
import { DEFAULT_FIELD_PRESET, FIELD_PRESETS, fieldPreset } from '../../special/fields';
import { clearTrails, getStartPose, getTrail, trackPose, trailVersion } from '../../special/poseTrail';
import { NumberInput, Row, Seg, TopicInput, TopicListInput } from '../../special/pickers';
import { deg, fx, numArray, prepCanvas, resolveColor, useCanvasLoop, useElementSize, useInterval, wrapDeg } from '../../special/util';
import '../../special/special.css';

export interface FieldMarker {
  x: number; // pedro inches
  y: number;
  label: string;
}

export interface FieldConfig {
  /** null = every topic of kind 'pose'. */
  poseTopics: string[] | null;
  /** null = every topic of kind 'path'. */
  pathTopics: string[] | null;
  /** null = every topic of kind 'field'. */
  overlayTopics: string[] | null;
  /** A second pose (e.g. the vision estimate) drawn as a ghost with its distance to the main pose. '' = none. */
  compareTopic: string;
  /** Frame for the readouts and for topics that do not say their frame. */
  frame: Frame;
  rotation: Rotation;
  mirror: boolean;
  robotW: number;
  robotL: number;
  /** Built-in field drawing (special/fields), or 'plain' for a plain tile field of fieldSize. */
  preset?: string;
  fieldSize: number;
  tiles: number;
  trailSeconds: number;
  trailBySpeed: boolean;
  showStartGhost: boolean;
  showLabels: boolean;
  smooth: boolean;
  markers: FieldMarker[];
  reference: { x: number; y: number; h: number } | null;
}

/** Field side length in inches: the preset's, else the configured size. */
export function fieldSizeOf(c: Pick<FieldConfig, 'preset' | 'fieldSize'>): number {
  const p = fieldPreset(c.preset);
  if (p) return p.size;
  return c.fieldSize > 0 ? c.fieldSize : 144;
}

export const FIELD_DEFAULTS: FieldConfig = {
  poseTopics: null,
  pathTopics: null,
  overlayTopics: null,
  compareTopic: 'Field/Vision',
  frame: 'pedro',
  rotation: 0,
  mirror: false,
  robotW: 17.62,
  robotL: 17.8,
  preset: DEFAULT_FIELD_PRESET,
  fieldSize: 144,
  tiles: 6,
  trailSeconds: 10,
  trailBySpeed: true,
  showStartGhost: true,
  showLabels: true,
  smooth: true,
  markers: [],
  reference: null,
};

type Tool = 'none' | 'measure' | 'marker';

interface Shown {
  x: number;
  y: number;
  h: number;
}

function shortName(name: string) {
  const parts = name.split('/');
  return parts.length > 1 && parts[parts.length - 1].toLowerCase() === 'robot' ? parts.slice(-2).join('/') : parts[parts.length - 1];
}

export function FieldView({ config: raw, setConfig, compact }: { config: FieldConfig; setConfig(p: Partial<FieldConfig>): void; compact?: boolean }) {
  const config = { ...FIELD_DEFAULTS, ...raw };
  const [boxRef, size] = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const autoPoses = useTopicNamesOfKind('pose');
  const autoPaths = useTopicNamesOfKind('path');
  const autoOverlays = useTopicNamesOfKind('field');
  const poseTopics = pick(config.poseTopics, autoPoses).filter((n) => n !== config.compareTopic);
  const pathTopics = pick(config.pathTopics, autoPaths);
  const overlayTopics = pick(config.overlayTopics, autoOverlays);
  const [tool, setTool] = useState<Tool>('none');
  const [readout, setReadout] = useState('');

  const hover = useRef<[number, number] | null>(null);
  const measure = useRef<{ a: [number, number] | null; b: [number, number] | null }>({ a: null, b: null });
  const shown = useRef(new Map<string, Shown>());
  const lastFrame = useRef(performance.now());
  const lastTrailVersion = useRef(-1);
  const viewRef = useRef<View | null>(null);
  const cfgRef = useRef(config);
  cfgRef.current = config;
  const listsRef = useRef({ poseTopics, pathTopics, overlayTopics });
  listsRef.current = { poseTopics, pathTopics, overlayTopics };
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const sizeRef = useRef(size);
  sizeRef.current = size;

  useEffect(() => {
    if (config.compareTopic) trackPose(config.compareTopic);
  }, [config.compareTopic]);

  const mainTopic = poseTopics[0];

  function frameOf(topic: TopicInfo | undefined): Frame {
    const f = topic?.meta?.frame;
    return f === 'ftc' || f === 'pedro' ? f : cfgRef.current.frame;
  }

  const markDirty = useCanvasLoop(() => {
    const canvas = canvasRef.current;
    const { width: w, height: h } = sizeRef.current;
    if (!canvas || w < 4 || h < 4) return;
    const ctx = prepCanvas(canvas, w, h);
    if (!ctx) return;
    const c = cfgRef.current;
    const { poseTopics: poses, pathTopics: paths, overlayTopics: overlays } = listsRef.current;
    const S = fieldSizeOf(c);
    const v = makeView(w, h, S, c.rotation, c.mirror);
    viewRef.current = v;
    const st = useRobot.getState();
    ctx.clearRect(0, 0, w, h);
    const preset = fieldPreset(c.preset);
    drawField(ctx, v, Math.max(1, Math.round(preset ? preset.tiles : c.tiles)));
    if (preset) {
      // Labels only where they are readable (about 500 px of field or more); shapes always.
      const labels = v.scale >= 3.5;
      for (const op of preset.ops) if (labels || op.op !== 'text') drawOp(ctx, v, op, 'pedro', c.robotW, c.robotL);
    }

    // overlays
    for (const name of overlays) {
      const val = st.values[name] as FieldOverlay | string | undefined;
      let ov: FieldOverlay | undefined;
      if (typeof val === 'string') {
        try {
          ov = JSON.parse(val);
        } catch {
          ov = undefined;
        }
      } else ov = val;
      if (!ov || !Array.isArray(ov.ops)) continue;
      const frame = ov.frame ?? frameOf(st.topics[name]);
      for (const op of ov.ops) drawOp(ctx, v, op, frame, c.robotW, c.robotL);
    }

    // paths
    paths.forEach((name, i) => {
      const pts = numArray(st.values[name]);
      if (!pts || pts.length < 4) return;
      const info = st.topics[name];
      const frame = frameOf(info);
      const conv: number[] = [];
      for (let k = 0; k + 1 < pts.length; k += 2) conv.push(...fromFrame(frame, S, pts[k], pts[k + 1]));
      ctx.save();
      ctx.strokeStyle = resolveColor(info?.meta?.color, SERIES_COLORS[(i + 1) % SERIES_COLORS.length]);
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 5]);
      poly(ctx, v, conv, false);
      ctx.stroke();
      ctx.restore();
    });

    // markers
    const accent = cssVar('--accent');
    const text = cssVar('--text');
    for (const m of c.markers) {
      const [sx, sy] = toScreen(v, m.x, m.y);
      ctx.fillStyle = cssVar('--warn');
      ctx.strokeStyle = cssVar('--bg');
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - 5, sy - 11);
      ctx.lineTo(sx + 5, sy - 11);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (m.label) {
        ctx.font = '600 11px ' + (cssVar('--font-ui') || 'sans-serif');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = text;
        ctx.fillText(m.label, sx, sy - 13);
      }
    }

    // reference ("zero here")
    if (c.reference) {
      const [rx, ry] = toScreen(v, c.reference.x, c.reference.y);
      ctx.strokeStyle = cssVar('--info');
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rx - 9, ry);
      ctx.lineTo(rx + 9, ry);
      ctx.moveTo(rx, ry - 9);
      ctx.lineTo(rx, ry + 9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rx, ry, 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // trails + robots
    const now = robotNowMs();
    const trailMs = Math.max(0, c.trailSeconds) * 1000;
    let animating = false;
    const tNow = performance.now();
    const dt = Math.min(0.2, (tNow - lastFrame.current) / 1000);
    lastFrame.current = tNow;
    const info: { text: string; color?: string }[] = [];
    let mainShown: Shown | null = null;

    poses.forEach((name, i) => {
      const topic = st.topics[name];
      const frame = frameOf(topic);
      const color = resolveColor(topic?.meta?.color, SERIES_COLORS[i % SERIES_COLORS.length]);
      if (trailMs > 0) {
        const trail = getTrail(name);
        const ref = now > 0 ? now : trail.length ? trail[trail.length - 1].t : 0;
        ctx.save();
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        for (let k = trail.length - 1; k > 0; k--) {
          const p1 = trail[k];
          const age = ref - p1.t;
          if (age > trailMs) break;
          const p0 = trail[k - 1];
          const a = 1 - age / trailMs;
          const [x0, y0] = fromFrame(frame, S, p0.x, p0.y);
          const [x1, y1] = fromFrame(frame, S, p1.x, p1.y);
          const segDt = (p1.t - p0.t) / 1000;
          const speed = segDt > 0 ? Math.hypot(x1 - x0, y1 - y0) / segDt : 0;
          ctx.strokeStyle = c.trailBySpeed ? speedColor(speed, 60) : color;
          ctx.globalAlpha = Math.max(0.05, a * 0.9);
          const [s0x, s0y] = toScreen(v, x0, y0);
          const [s1x, s1y] = toScreen(v, x1, y1);
          ctx.beginPath();
          ctx.moveTo(s0x, s0y);
          ctx.lineTo(s1x, s1y);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (c.showStartGhost && i === 0) {
        const sp = getStartPose(name);
        if (sp) {
          const [gx, gy] = fromFrame(frame, S, sp.x, sp.y);
          drawRobot(ctx, v, gx, gy, sp.h, { color: cssVar('--muted'), w: c.robotW, l: c.robotL, ghost: true, label: c.showLabels ? 'start' : undefined, labelBelow: true });
        }
      }
      const pose = numArray(st.values[name]);
      if (!pose || pose.length < 2) return;
      const [tx, ty] = fromFrame(frame, S, pose[0], pose[1]);
      const th = pose[2] ?? 0;
      let sh = shown.current.get(name);
      if (!sh || !c.smooth || Math.hypot(sh.x - tx, sh.y - ty) > 30) {
        sh = { x: tx, y: ty, h: th };
      } else {
        const k = 1 - Math.exp(-dt / 0.045);
        let dh = th - sh.h;
        while (dh > Math.PI) dh -= 2 * Math.PI;
        while (dh < -Math.PI) dh += 2 * Math.PI;
        sh = { x: sh.x + (tx - sh.x) * k, y: sh.y + (ty - sh.y) * k, h: sh.h + dh * k };
        if (Math.hypot(sh.x - tx, sh.y - ty) > 0.02 || Math.abs(dh) > 0.001) animating = true;
      }
      shown.current.set(name, sh);
      if (i === 0) mainShown = sh;
      drawRobot(ctx, v, sh.x, sh.y, sh.h, { color, w: c.robotW, l: c.robotL, label: c.showLabels ? shortName(name) : undefined });
    });

    // vision / second pose comparison
    if (c.compareTopic) {
      const cp = numArray(st.values[c.compareTopic]);
      if (cp && cp.length >= 2) {
        const frame = frameOf(st.topics[c.compareTopic]);
        const [cx, cy] = fromFrame(frame, S, cp[0], cp[1]);
        const ch = cp[2] ?? 0;
        const col = cssVar('--info');
        drawRobot(ctx, v, cx, cy, ch, { color: col, w: c.robotW, l: c.robotL, ghost: true, label: c.showLabels ? shortName(c.compareTopic) : undefined, labelBelow: true });
        const main = mainTopic ? numArray(st.values[mainTopic]) : undefined;
        if (main && main.length >= 2) {
          const [mx, my] = fromFrame(frameOf(st.topics[mainTopic!]), S, main[0], main[1]);
          const [a0, a1] = toScreen(v, mx, my);
          const [b0, b1] = toScreen(v, cx, cy);
          ctx.save();
          ctx.strokeStyle = col;
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(a0, a1);
          ctx.lineTo(b0, b1);
          ctx.stroke();
          ctx.restore();
          const d = Math.hypot(cx - mx, cy - my);
          const dh = wrapDeg(deg(ch - (main[2] ?? 0)));
          info.push({ text: `${shortName(c.compareTopic)} vs ${shortName(mainTopic!)}: ${d.toFixed(1)} in, ${dh.toFixed(1)}°`, color: col });
        }
      }
    }

    if (c.reference && mainShown) {
      const m = mainShown as Shown;
      const dx = m.x - c.reference.x;
      const dy = m.y - c.reference.y;
      info.push({
        text: `From reference: ${Math.hypot(dx, dy).toFixed(1)} in (dx ${dx.toFixed(1)}, dy ${dy.toFixed(1)}), ${wrapDeg(deg(m.h - c.reference.h)).toFixed(1)}°`,
        color: cssVar('--info'),
      });
    }

    // measure tool
    const ms = measure.current;
    const b = ms.b ?? (toolRef.current === 'measure' ? hover.current : null);
    if (ms.a) {
      const [ax, ay] = toScreen(v, ms.a[0], ms.a[1]);
      ctx.save();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(ax, ay, 4, 0, Math.PI * 2);
      ctx.fill();
      if (b) {
        const [bx, by] = toScreen(v, b[0], b[1]);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.setLineDash(ms.b ? [] : [5, 4]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(bx, by, 4, 0, Math.PI * 2);
        ctx.fill();
        const dx = b[0] - ms.a[0];
        const dy = b[1] - ms.a[1];
        const d = Math.hypot(dx, dy);
        const ang = deg(Math.atan2(dy, dx));
        ctx.font = '700 13px ' + (cssVar('--font-mono') || 'monospace');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const label = `${d.toFixed(1)} in`;
        const mxp = (ax + bx) / 2;
        const myp = (ay + by) / 2 - 6;
        ctx.lineWidth = 4;
        ctx.strokeStyle = cssVar('--bg');
        ctx.setLineDash([]);
        ctx.strokeText(label, mxp, myp);
        ctx.fillStyle = text;
        ctx.fillText(label, mxp, myp);
        info.push({ text: `Measure: ${d.toFixed(2)} in, angle ${ang.toFixed(1)}° (dx ${dx.toFixed(1)}, dy ${dy.toFixed(1)})`, color: accent });
      }
      ctx.restore();
    }

    // hover readout
    const hp = hover.current;
    if (hp && hp[0] >= 0 && hp[1] >= 0 && hp[0] <= S && hp[1] <= S) {
      const [fx0, fy0] = toFrame(c.frame, S, hp[0], hp[1]);
      info.push({ text: `x ${fx0.toFixed(1)}  y ${fy0.toFixed(1)} in  ${tileName(S, Math.round(c.tiles), hp[0], hp[1])}` });
    }
    drawInfoBox(ctx, info, w - 6, h - 6, 'br');
    if (toolRef.current !== 'none') {
      drawInfoBox(
        ctx,
        [{ text: toolRef.current === 'measure' ? 'Measure: click two points (Esc to stop)' : 'Marker: click to add, click a marker to remove', color: accent }],
        w - 6,
        6,
        'tr',
      );
    }
    return animating;
  });

  // redraw on data, size, config, and trail changes
  useEffect(
    () =>
      useRobot.subscribe((s, p) => {
        if (s.values !== p.values || s.topics !== p.topics) markDirty();
      }),
    [markDirty],
  );
  useEffect(markDirty, [size.width, size.height, JSON.stringify(config), poseTopics.join(), pathTopics.join(), overlayTopics.join(), tool, markDirty]);
  useInterval(() => {
    const v = trailVersion();
    if (v !== lastTrailVersion.current || cfgRef.current.trailSeconds > 0) {
      lastTrailVersion.current = v;
      markDirty();
    }
  }, 100);

  // text readout for screen readers and quick reading (4 Hz)
  useInterval(() => {
    const st = useRobot.getState();
    const parts: string[] = [];
    for (const name of listsRef.current.poseTopics.slice(0, 3)) {
      const p = numArray(st.values[name]);
      if (!p || p.length < 2) continue;
      const S = fieldSizeOf(cfgRef.current);
      const [x, y] = toFrame(cfgRef.current.frame, S, ...fromFrame(frameOf(st.topics[name]), S, p[0], p[1]));
      parts.push(`${shortName(name)}: x ${fx(x)}, y ${fx(y)}, heading ${fx(wrapDeg(deg(p[2] ?? 0)))}°`);
    }
    const text = parts.length ? parts.join(' · ') : 'No robot pose yet';
    setReadout((r) => (r === text ? r : text));
  }, 250);

  // Escape stops the active tool
  useEffect(() => {
    if (tool === 'none') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTool('none');
        measure.current = { a: null, b: null };
        markDirty();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, markDirty]);

  function fieldPoint(e: React.PointerEvent | React.MouseEvent): [number, number] | null {
    const v = viewRef.current;
    const el = canvasRef.current;
    if (!v || !el) return null;
    const r = el.getBoundingClientRect();
    return toField(v, e.clientX - r.left, e.clientY - r.top);
  }

  function snap(p: [number, number]): [number, number] {
    // snap to a robot center or marker within 3 in (tape-measure checks start from the robot)
    const st = useRobot.getState();
    const S = fieldSizeOf(config);
    const cands: [number, number][] = config.markers.map((m) => [m.x, m.y]);
    for (const name of poseTopics) {
      const pose = numArray(st.values[name]);
      if (pose && pose.length >= 2) cands.push(fromFrame(frameOf(st.topics[name]), S, pose[0], pose[1]));
    }
    for (const c of cands) if (Math.hypot(c[0] - p[0], c[1] - p[1]) < 3) return c;
    return p;
  }

  async function onClick(e: React.MouseEvent) {
    const p = fieldPoint(e);
    if (!p) return;
    if (tool === 'measure') {
      const m = measure.current;
      const q = snap(p);
      if (!m.a || m.b) measure.current = { a: q, b: null };
      else measure.current = { a: m.a, b: q };
      markDirty();
    } else if (tool === 'marker') {
      const near = config.markers.findIndex((m) => Math.hypot(m.x - p[0], m.y - p[1]) < 3);
      if (near >= 0) {
        setConfig({ markers: config.markers.filter((_, i) => i !== near) });
        return;
      }
      const label = await askText({ title: 'Add a marker', label: 'Label (optional)', placeholder: 'e.g. start, shot spot 2', okLabel: 'Add marker' });
      if (label === null) return;
      setConfig({ markers: [...config.markers, { x: Math.round(p[0] * 10) / 10, y: Math.round(p[1] * 10) / 10, label: label.trim() }] });
    }
  }

  function zeroHere() {
    const st = useRobot.getState();
    if (!mainTopic) return;
    const pose = numArray(st.values[mainTopic]);
    if (!pose || pose.length < 2) return;
    const [x, y] = fromFrame(frameOf(st.topics[mainTopic]), fieldSizeOf(config), pose[0], pose[1]);
    setConfig({ reference: { x, y, h: pose[2] ?? 0 } });
  }

  const ariaLabel = `Field view, ${poseTopics.length} robot pose${poseTopics.length === 1 ? '' : 's'}, ${pathTopics.length} path${pathTopics.length === 1 ? '' : 's'}. ${readout}`;

  return (
    <div className="sp-col sp-fill" style={{ gap: 6 }}>
      <div className="sp-toolbar" role="toolbar" aria-label="Field tools">
        <button
          className={`btn small ${tool === 'measure' ? 'sp-btn-on' : ''}`}
          aria-pressed={tool === 'measure'}
          onClick={() => {
            setTool(tool === 'measure' ? 'none' : 'measure');
            measure.current = { a: null, b: null };
          }}
          title="Measure: click two points for the distance (inches) and angle; Esc stops"
        >
          ⟷ Measure
        </button>
        <button
          className={`btn small ${tool === 'marker' ? 'sp-btn-on' : ''}`}
          aria-pressed={tool === 'marker'}
          onClick={() => setTool(tool === 'marker' ? 'none' : 'marker')}
          title="Markers: click the field to drop a labeled marker; click a marker to remove it"
        >
          ⚑ Marker
        </button>
        <button className="btn small" onClick={zeroHere} disabled={!mainTopic} title="Remember the robot's pose now; the readout shows how far it is from here (drift check)">
          ⌖ Zero here
        </button>
        {config.reference && (
          <button className="btn small ghost" onClick={() => setConfig({ reference: null })} title="Forget the reference point">
            Clear ref
          </button>
        )}
        <button className="btn small" onClick={() => clearTrails()} title="Clear the trail of every robot">
          Clear trail
        </button>
        {!compact && (
          <>
            <span className="spacer" />
            <button
              className="btn small"
              onClick={() => setConfig({ rotation: (((config.rotation + 90) % 360) as Rotation) })}
              title="Rotate the view 90°"
              aria-label={`Rotate view (now ${config.rotation}°)`}
            >
              ⟳ {config.rotation}°
            </button>
            <button
              className={`btn small ${config.mirror ? 'sp-btn-on' : ''}`}
              aria-pressed={config.mirror}
              onClick={() => setConfig({ mirror: !config.mirror })}
              title="Mirror the view left/right"
            >
              ⇋ Mirror
            </button>
          </>
        )}
      </div>
      <div ref={boxRef} className="sp-grow" style={{ cursor: tool === 'none' ? 'default' : 'crosshair' }}>
        <canvas
          ref={canvasRef}
          className="sp-canvas"
          tabIndex={0}
          role="img"
          aria-label={ariaLabel}
          onPointerMove={(e) => {
            hover.current = fieldPoint(e);
            markDirty();
          }}
          onPointerLeave={() => {
            hover.current = null;
            markDirty();
          }}
          onClick={onClick}
        />
      </div>
      <div className="hint sp-ellipsis mono" title={readout} aria-live="off">
        {readout}
      </div>
    </div>
  );
}

function FieldWidget({ config, setConfig }: WidgetProps<FieldConfig>) {
  return <FieldView config={config} setConfig={setConfig} compact={false} />;
}

export function FieldSettings({ config: raw, setConfig }: WidgetSettingsProps<FieldConfig>) {
  const config = { ...FIELD_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row label="Robots (pose topics)">
        <TopicListInput value={config.poseTopics} onChange={(v) => setConfig({ poseTopics: v })} autoText="Automatic: every pose topic" filter={(t) => t.kind === 'pose' || t.type === 'double[]'} />
      </Row>
      <Row label="Paths">
        <TopicListInput value={config.pathTopics} onChange={(v) => setConfig({ pathTopics: v })} autoText="Automatic: every path topic" filter={(t) => t.kind === 'path' || t.type === 'double[]'} />
      </Row>
      <Row label="Overlays">
        <TopicListInput value={config.overlayTopics} onChange={(v) => setConfig({ overlayTopics: v })} autoText="Automatic: every field overlay topic" filter={(t) => t.kind === 'field' || t.type === 'json'} />
      </Row>
      <Row label="Compare with" hint="A second pose, e.g. the vision estimate, drawn dashed with its distance to the first robot. Empty = off.">
        <TopicInput value={config.compareTopic} onChange={(v) => setConfig({ compareTopic: v })} placeholder="Field/Vision" />
      </Row>
      <Row label="Frame" hint="Pedro: origin in a corner, 0 to 144 in. FTC: origin at the center, -72 to 72 in. Topics that state their frame use it.">
        <Seg value={config.frame} onChange={(v) => setConfig({ frame: v })} options={[{ value: 'pedro', label: 'Pedro (corner)' }, { value: 'ftc', label: 'FTC (center)' }]} />
      </Row>
      <Row label="View" hint="Rotate and mirror to look at the field from the red or blue driver side.">
        <div className="row">
          <Seg
            value={config.rotation}
            onChange={(v) => setConfig({ rotation: v })}
            options={[0, 90, 180, 270].map((r) => ({ value: r as Rotation, label: `${r}°` }))}
          />
          <label className="checkbox">
            <input type="checkbox" checked={config.mirror} onChange={(e) => setConfig({ mirror: e.target.checked })} /> Mirror
          </label>
        </div>
      </Row>
      <Row label="Robot size (in)" hint="Width (side to side) and length (front to back).">
        <div className="row">
          <NumberInput value={config.robotW} onChange={(v) => setConfig({ robotW: v })} min={1} max={40} step={0.1} /> ×
          <NumberInput value={config.robotL} onChange={(v) => setConfig({ robotL: v })} min={1} max={40} step={0.1} />
        </div>
      </Row>
      <Row label="Field drawing" hint="The season field is drawn from the robot code's own field model (exact positions).">
        <select className="select" value={config.preset ?? DEFAULT_FIELD_PRESET} onChange={(e) => setConfig({ preset: e.target.value })} aria-label="Field drawing">
          {FIELD_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Plain field size">
        <div className="row">
          <NumberInput value={config.fieldSize} onChange={(v) => setConfig({ fieldSize: v })} min={24} max={400} /> in,
          <NumberInput value={config.tiles} onChange={(v) => setConfig({ tiles: Math.round(v) })} min={1} max={20} width={60} /> tiles per side
        </div>
      </Row>
      <Row label="Trail">
        <div className="row">
          <NumberInput value={config.trailSeconds} onChange={(v) => setConfig({ trailSeconds: v })} min={0} max={120} width={70} /> s
          <label className="checkbox">
            <input type="checkbox" checked={config.trailBySpeed} onChange={(e) => setConfig({ trailBySpeed: e.target.checked })} /> Color by speed
          </label>
        </div>
      </Row>
      <Row label="Show">
        <div className="row">
          <label className="checkbox">
            <input type="checkbox" checked={config.showStartGhost} onChange={(e) => setConfig({ showStartGhost: e.target.checked })} /> Start-pose ghost
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showLabels} onChange={(e) => setConfig({ showLabels: e.target.checked })} /> Labels
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.smooth} onChange={(e) => setConfig({ smooth: e.target.checked })} /> Smooth motion
          </label>
        </div>
      </Row>
      <Row label="Markers">
        <div className="row">
          <span className="muted">{config.markers.length} marker(s)</span>
          <button className="btn small" disabled={!config.markers.length} onClick={() => setConfig({ markers: [] })}>
            Remove all
          </button>
        </div>
      </Row>
    </div>
  );
}

export const fieldWidget: WidgetDefinition<FieldConfig> = {
  type: 'field',
  name: 'Field',
  category: 'Field & Vision',
  description: 'Top view of the field: robot poses, paths, overlays, a fading trail, a measure tool, markers, and drift checks.',
  defaultSize: { w: 6, h: 6 },
  minSize: { w: 3, h: 3 },
  defaultConfig(topic) {
    if (!topic) return { ...FIELD_DEFAULTS };
    if (topic.kind === 'path') return { ...FIELD_DEFAULTS, pathTopics: [topic.name] };
    if (topic.kind === 'field') return { ...FIELD_DEFAULTS, overlayTopics: [topic.name] };
    return { ...FIELD_DEFAULTS, poseTopics: [topic.name] };
  },
  fit(topic) {
    if (topic.kind === 'pose' || topic.kind === 'path' || topic.kind === 'field') return 10;
    return 0;
  },
  component: FieldWidget,
  settings: FieldSettings,
};
