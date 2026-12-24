// The controller diagram on the Controllers page: inline SVG made by mapping the
// primitives of buildDiagramScene() (the same ones the PNG sheet paints) to SVG elements.  The scene is memoized; live
// values arrive through update() on the handle (laptop: every animation frame; robot: on every snapshot change), which
// sets attributes and classes on the elements of the controls whose state changed.  There is no React render per frame.
//
// Colors: each primitive's style role is a CSS variable name (diagramStyle.ts), written as var(--…), so both themes and
// the team color apply by themselves.  Pressed: the primary-button pair (fill and glyph), plus the drawn ring, plus the
// "Pressed now" text line in the pad card, plus the control's aria-label ("A, pressed. …"): never color alone.
//
// Keyboard: the callouts are one roving tab stop (left column top to bottom, then the right column); arrows move,
// Home and End jump, Enter or Space opens the editor.  The focus ring is a drawn rect (.ctl-focus), shown on
// :focus-visible.  In compact mode (the smallest callout text would be under 11 px on screen) the callout columns are
// hidden: bound controls get numbered badges and the list under the diagram is the roving set instead.
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ControlId } from '@shared/protocol';
import type { Binding, PadInput } from '../types';
import type { FamilyDef } from '../families.ts';
import { comboName, controlName, drawnControl } from '../families.ts';
import { buildDiagramScene, LABEL_MIN_PX, TEXT_SIZE, type DiagramScene, type Primitive } from '../diagramScene.ts';
import { styleVar, type StyleRole } from '../diagramStyle.ts';
import { isPressed } from '../checks.ts';
import { actionText, fmtValue } from '../text.ts';
import { rovingTabIndex } from '../../lib/a11y';
import { useElementSize } from '../../lib/canvas';
import { useUiScale } from '../../lib/uiScale';
import { measureUi, useFontsReady } from './measure';
import { ROVING_ITEM, rovingKeys } from './roving';

/** The diagram is never wider than this (CSS px), so 4K screens do not get huge art. */
export const DIAGRAM_MAX_W = 1100;
/** Stick trail length (ms); off under reduced motion. */
const TRAIL_MS = 500;

const CALLOUT_PARTS = new Set(['leader', 'callout', 'name', 'action', 'more']);
const OVERLAY_PARTS = new Set(['crosshair', 'deadzone', 'dot', 'ring']);
const DECOR_PARTS = new Set(['badge', 'modifier']);

type GroupKind = 'body' | 'base' | 'overlay' | 'callout' | 'decor';
interface Group {
  kind: GroupKind;
  control?: ControlId;
  prims: Primitive[];
}

function kindOf(p: Primitive): GroupKind {
  const part = p.part ?? '';
  if (part === 'body') return 'body';
  if (CALLOUT_PARTS.has(part)) return 'callout';
  if (OVERLAY_PARTS.has(part)) return 'overlay';
  if (DECOR_PARTS.has(part)) return 'decor';
  return 'base';
}

/** Runs of primitives with the same kind and control, in drawing order (so the stacking order stays the scene's). */
function groupPrims(prims: readonly Primitive[]): Group[] {
  const out: Group[] = [];
  for (const p of prims) {
    const kind = kindOf(p);
    const last = out[out.length - 1];
    if (last && last.kind === kind && last.control === p.control) last.prims.push(p);
    else out.push({ kind, control: p.control, prims: [p] });
  }
  return out;
}

const v = (role: StyleRole | undefined) => (role ? `var(${styleVar(role)})` : 'none');

/** One primitive as an SVG element.  data-c / data-p name the control and part, for the live layers and the CSS. */
function Prim({ p }: { p: Primitive }) {
  const common = {
    'data-c': p.control,
    'data-p': p.part,
    className: p.hidden ? 'ctl-hidden' : undefined,
  };
  switch (p.k) {
    case 'path':
      return <path d={p.d} fill={v(p.fill)} stroke={v(p.stroke)} strokeWidth={p.width} strokeDasharray={p.dash?.join(' ')} strokeLinecap="round" strokeLinejoin="round" {...common} />;
    case 'circle':
      return <circle cx={p.cx} cy={p.cy} r={p.r} fill={v(p.fill)} stroke={v(p.stroke)} strokeWidth={p.width} strokeDasharray={p.dash?.join(' ')} {...common} />;
    case 'rect':
      return <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={p.rx} fill={v(p.fill)} stroke={v(p.stroke)} strokeWidth={p.width} strokeDasharray={p.dash?.join(' ')} {...common} />;
    case 'line':
      return <polyline points={p.pts.map((q) => q.join(',')).join(' ')} fill="none" stroke={v(p.stroke)} strokeWidth={p.width} strokeDasharray={p.dash?.join(' ')} {...common} />;
    case 'text': {
      const anchor = p.align === 'left' ? 'start' : p.align === 'right' ? 'end' : 'middle';
      return (
        <text x={p.x} fontSize={p.size} fontWeight={p.weight} fill={v(p.role)} textAnchor={anchor} dominantBaseline="central" {...common}>
          {p.lines.map((line, i) => (
            <tspan key={i} x={p.x} y={p.y + p.lineH * (i + 0.5)}>
              {line}
            </tspan>
          ))}
        </text>
      );
    }
  }
}

export interface DiagramHandle {
  /** Shows a live sample (null = idle: nothing pressed, sticks centered). */
  update(input: PadInput | null): void;
}

export interface ControllerDiagramProps {
  family: FamilyDef;
  /** The pad's bindings as the page shows them (the merged view). */
  bindings: readonly Binding[];
  /** The stick deadzone drawn as the dashed ring (0..1). */
  deadzone: number;
  /** Controls the checklist has seen (a small check badge on each). */
  seen?: ReadonlySet<string>;
  /** The drift check is sampling: a stick dot outside the deadzone turns amber (the test panel says it in words). */
  driftCheck?: boolean;
  /** Accessible name of the diagram ("Gamepad 1 diagram"). */
  label: string;
  /** No trail and no transitions. */
  reducedMotion: boolean;
  onEdit(control: ControlId): void;
}

/** "Reverse intake (hold)" lines per drawn control, for aria-labels (with the combo when the binding has modifiers). */
function actionsByControl(family: FamilyDef, bindings: readonly Binding[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const b of bindings) {
    const g = drawnControl(family, b.control);
    if (!g) continue;
    const text = b.with?.length ? `${comboName(family, b.control, b.with)}: ${actionText(b)}` : actionText(b);
    const list = out.get(g.id) ?? [];
    list.push(text);
    out.set(g.id, list);
  }
  return out;
}

function controlLabel(family: FamilyDef, id: string, pressed: boolean, actions: readonly string[] | undefined): string {
  const name = controlName(family, id);
  const a = actions?.length ? `Action: ${actions.join('; ')}.` : 'No label yet.';
  return `${name}${pressed ? ', pressed' : ''}. ${a}`;
}

interface SceneSvgProps {
  scene: DiagramScene;
  family: FamilyDef;
  actions: Map<string, string[]>;
  label: string;
  compact: boolean;
  focusIndex: number;
  setFocusIndex(i: number): void;
  onEdit(control: ControlId): void;
  seen?: ReadonlySet<string>;
}

/** The static SVG (memoized: it renders again only when the scene, the labels, or the roving tab stop change). */
const SceneSvg = memo(
  forwardRef<SVGSVGElement, SceneSvgProps>(function SceneSvg({ scene, family, actions, label, compact, focusIndex, setFocusIndex, onEdit, seen }, ref) {
    const groups = useMemo(() => groupPrims(scene.prims), [scene]);
    const callouts = scene.callouts;
    const ids = callouts.map((c) => c.control);
    const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) =>
      rovingKeys(e, callouts.length, focusIndex, setFocusIndex, (i) => {
        const c = callouts[i];
        if (c) onEdit(c.control);
      });
    let calloutIndex = -1;
    const nodes: ReactNode[] = groups.map((g, gi) => {
      const kids = g.prims.map((p, i) => <Prim key={i} p={p} />);
      if (g.kind === 'base' && g.control) {
        const c = g.control;
        return (
          // with callouts, the callout button names the control and its action, so the drawing is hidden from screen
          // readers (no second copy of every control); in compact mode the drawing is the named image
          <g
            key={gi}
            {...(compact ? { role: 'img', 'aria-label': controlLabel(family, c, false, actions.get(c)) } : { 'aria-hidden': true })}
            data-ctl={c}
            className="ctl-ctrl"
            onClick={() => onEdit(c)}
          >
            <title>{controlName(family, c)}</title>
            {kids}
          </g>
        );
      }
      if (g.kind === 'callout' && g.control) {
        calloutIndex++;
        const ci = calloutIndex;
        const sc = callouts[ci];
        const c = g.control;
        const bound = !!sc?.bindings.length;
        const box = sc?.box;
        const name = sc?.name ?? controlName(family, c);
        return (
          <g
            key={gi}
            role="button"
            className="ctl-callout"
            data-ctl={c}
            {...{ [ROVING_ITEM]: '' }}
            tabIndex={rovingTabIndex(ids, ids[focusIndex] ?? ids[0], ci)}
            aria-label={`${bound ? 'Edit' : 'Add'} label for ${name}${bound ? `: ${sc!.full.join('; ')}` : ''}`}
            onClick={() => {
              setFocusIndex(ci);
              onEdit(c);
            }}
            onFocus={() => setFocusIndex(ci)}
          >
            <title>{bound ? `${name}: ${sc!.full.join('; ')}` : `${name}: add a label`}</title>
            {kids}
            {box && <rect className="ctl-focus" x={box.x - 4} y={box.y - 4} width={box.w + 8} height={box.h + 8} rx={9} fill="none" vectorEffect="non-scaling-stroke" />}
          </g>
        );
      }
      return (
        <g key={gi} aria-hidden="true" className={g.kind === 'overlay' ? 'ctl-overlay' : undefined}>
          {kids}
        </g>
      );
    });
    // the checklist's "seen" check badges: top right of each control (decorative; the checklist says it in words)
    const checks = seen?.size
      ? family.controls
          .filter((g) => seen.has(g.id))
          .map((g) => {
            const x = g.box.x + g.box.w + scene.bodyX - 2;
            const y = g.box.y + scene.bodyY + 2;
            return (
              <g key={g.id} transform={`translate(${x} ${y})`}>
                <circle r={8} fill={v('badge')} />
                <path d="M-3.6 0.2 L-1 2.8 L3.8 -2.6" fill="none" stroke={v('badgeText')} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              </g>
            );
          })
      : null;
    return (
      <svg
        ref={ref}
        className={`ctl-svg ${compact ? 'compact' : ''}`}
        viewBox={`0 0 ${scene.width} ${scene.height}`}
        role="group"
        aria-label={label}
        onKeyDown={callouts.length ? onKeyDown : undefined}
      >
        {nodes}
        <g aria-hidden="true">
          {scene.prims
            .filter((p) => p.part === 'well' && p.control)
            .map((p) => (
              <polyline key={p.control} className="ctl-trail" data-trail={p.control} points="" />
            ))}
        </g>
        {checks && <g aria-hidden="true">{checks}</g>}
      </svg>
    );
  }),
);

interface LiveRefs {
  /** Elements per control id (every element with data-c). */
  byControl: Map<string, Element[]>;
  pressed: Map<string, boolean>;
  bars: Map<string, { el: SVGRectElement; x: number; y: number; w: number; h: number }>;
  values: Map<string, Element>;
  dots: Map<string, { el: SVGCircleElement; cx: number; cy: number; r: number; trail: SVGPolylineElement | null }>;
  trails: Map<string, { t: number; x: number; y: number }[]>;
  last: string;
}

const STICK_AXES: Record<string, (i: PadInput) => [number, number]> = {
  left_stick: (i) => [i.axes.lx, i.axes.ly],
  right_stick: (i) => [i.axes.rx, i.axes.ry],
};

export const ControllerDiagram = forwardRef<DiagramHandle, ControllerDiagramProps>(function ControllerDiagram(
  { family, bindings, deadzone, seen, driftCheck, label, reducedMotion, onEdit },
  ref,
) {
  const [wrapRef, size] = useElementSize<HTMLDivElement>();
  const uiScale = useUiScale((s) => s.scale);
  const fonts = useFontsReady();
  const actions = useMemo(() => actionsByControl(family, bindings), [family, bindings]);
  // the full (callout) scene decides compact mode; it is also what the page shows when not compact
  const full = useMemo(
    () => buildDiagramScene(family, bindings, { showUnbound: true, compact: false, screen: true }, measureUi),
    // fonts: measure again once the bundled fonts are ready
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [family, bindings, fonts],
  );
  const shownW = Math.min(size.width || DIAGRAM_MAX_W, DIAGRAM_MAX_W);
  const compact = size.width > 0 && (shownW * uiScale * TEXT_SIZE.name) / full.width < LABEL_MIN_PX;
  const scene = useMemo(
    () => (compact ? buildDiagramScene(family, bindings, { showUnbound: true, compact: true, screen: true }, measureUi) : full),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [compact, full],
  );

  const [focusIndex, setFocusIndex] = useState(0);
  const [listIndex, setListIndex] = useState(0);
  useEffect(() => {
    if (focusIndex >= scene.callouts.length) setFocusIndex(0);
    if (listIndex >= scene.compactItems.length) setListIndex(0);
  }, [scene, focusIndex, listIndex]);

  const svgRef = useRef<SVGSVGElement>(null);
  const live = useRef<LiveRefs>({ byControl: new Map(), pressed: new Map(), bars: new Map(), values: new Map(), dots: new Map(), trails: new Map(), last: '' });
  const lastInput = useRef<PadInput | null>(null);
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;
  const driftRef = useRef(!!driftCheck);
  driftRef.current = !!driftCheck;
  const deadzoneRef = useRef(deadzone);
  deadzoneRef.current = deadzone;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const apply = useCallback(
    (input: PadInput | null) => {
      lastInput.current = input;
      const L = live.current;
      const svg = svgRef.current;
      if (!svg) return;
      for (const g of family.controls) {
        const on = !!input && isPressed(input, g.id);
        if ((L.pressed.get(g.id) ?? false) !== on) {
          L.pressed.set(g.id, on);
          for (const el of L.byControl.get(g.id) ?? []) el.classList.toggle('ctl-on', on);
          const host = svg.querySelector(`g.ctl-ctrl[data-ctl="${g.id}"]`);
          if (host?.getAttribute('role') === 'img') host.setAttribute('aria-label', controlLabel(family, g.id, on, actionsRef.current.get(g.id)));
        }
      }
      for (const [id, b] of L.bars) {
        const val = !input ? 0 : id === 'left_trigger' ? input.triggers.lt : input.triggers.rt;
        const h = Math.max(0, Math.min(1, val)) * b.h;
        b.el.setAttribute('y', String(b.y + b.h - h));
        b.el.setAttribute('height', String(h));
        b.el.classList.toggle('ctl-hidden', h <= 0.01);
        const t = L.values.get(id);
        const text = fmtValue(val);
        const span = t?.firstElementChild ?? t;
        if (span && span.textContent !== text) span.textContent = text;
      }
      const now = performance.now();
      for (const [id, d] of L.dots) {
        const [x, y] = input ? STICK_AXES[id]?.(input) ?? [0, 0] : [0, 0];
        const cx = d.cx + Math.max(-1, Math.min(1, x)) * d.r;
        // screen y = SDK y: pushing up (negative) moves the dot up
        const cy = d.cy + Math.max(-1, Math.min(1, y)) * d.r;
        d.el.setAttribute('cx', cx.toFixed(1));
        d.el.setAttribute('cy', cy.toFixed(1));
        d.el.classList.toggle('ctl-drift', driftRef.current && Math.hypot(x, y) >= deadzoneRef.current);
        if (d.trail) {
          if (reducedRef.current) {
            if (d.trail.getAttribute('points')) d.trail.setAttribute('points', '');
          } else {
            const pts = (L.trails.get(id) ?? []).filter((p) => now - p.t <= TRAIL_MS);
            const lastPt = pts[pts.length - 1];
            if (!lastPt || lastPt.x !== cx || lastPt.y !== cy) pts.push({ t: now, x: cx, y: cy });
            L.trails.set(id, pts);
            d.trail.setAttribute('points', pts.length > 1 ? pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') : '');
          }
        }
      }
    },
    [family],
  );

  // After every render of the SVG: find the live elements again and re-apply the last sample.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const L: LiveRefs = { byControl: new Map(), pressed: new Map(), bars: new Map(), values: new Map(), dots: new Map(), trails: live.current.trails, last: '' };
    for (const el of svg.querySelectorAll('[data-c]')) {
      const c = el.getAttribute('data-c')!;
      const list = L.byControl.get(c) ?? [];
      list.push(el);
      L.byControl.set(c, list);
    }
    for (const p of scene.prims) {
      if (!p.control) continue;
      if (p.part === 'bar' && p.k === 'rect') {
        const el = svg.querySelector<SVGRectElement>(`rect[data-c="${p.control}"][data-p="bar"]`);
        if (el) L.bars.set(p.control, { el, x: p.x, y: p.y, w: p.w, h: p.h });
      } else if (p.part === 'value') {
        const el = svg.querySelector(`text[data-c="${p.control}"][data-p="value"]`);
        if (el) L.values.set(p.control, el);
      } else if (p.part === 'dot' && p.k === 'circle') {
        const el = svg.querySelector<SVGCircleElement>(`circle[data-c="${p.control}"][data-p="dot"]`);
        const well = scene.prims.find((q) => q.control === p.control && q.part === 'well' && q.k === 'circle');
        if (el && well && well.k === 'circle') {
          const trail = svg.querySelector<SVGPolylineElement>(`polyline.ctl-trail[data-trail="${p.control}"]`);
          L.dots.set(p.control, { el, cx: well.cx, cy: well.cy, r: well.r, trail });
        }
      }
    }
    // the deadzone ring: radius = deadzone x the well radius
    for (const p of scene.prims) {
      if (p.part !== 'deadzone' || p.k !== 'circle' || !p.control) continue;
      const well = scene.prims.find((q) => q.control === p.control && q.part === 'well' && q.k === 'circle');
      const el = svg.querySelector(`circle[data-c="${p.control}"][data-p="deadzone"]`);
      if (el && well && well.k === 'circle') el.setAttribute('r', String(Math.max(1, deadzone * well.r)));
    }
    // another drawing puts the sticks elsewhere: the old trail does not belong to it
    for (const [id, d] of L.dots) {
      const was = live.current.dots.get(id);
      if (was && (was.cx !== d.cx || was.cy !== d.cy)) L.trails.delete(id);
    }
    live.current = L;
    apply(lastInput.current);
  });

  useImperativeHandle(ref, () => ({ update: apply }), [apply]);

  const editItem = (i: number) => {
    const item = scene.compactItems[i];
    if (item) onEdit(item.control);
  };
  const itemIds = scene.compactItems.map((c) => c.n);

  return (
    <div className="ctl-diagram" ref={wrapRef}>
      <SceneSvg
        ref={svgRef}
        scene={scene}
        family={family}
        actions={actions}
        label={label}
        compact={compact}
        focusIndex={focusIndex}
        setFocusIndex={setFocusIndex}
        onEdit={onEdit}
        seen={seen}
      />
      {compact && (
        <div className="ctl-compact">
          {scene.compactItems.length ? (
            <ul
              className="ctl-compact-list"
              aria-label={`${label}: labels`}
              onKeyDown={(e) => rovingKeys(e, scene.compactItems.length, listIndex, setListIndex, editItem)}
            >
              {scene.compactItems.map((item, i) => (
                <li key={item.control}>
                  <button
                    type="button"
                    className="ctl-compact-row"
                    {...{ [ROVING_ITEM]: '' }}
                    tabIndex={rovingTabIndex(itemIds, itemIds[listIndex] ?? itemIds[0], i)}
                    onFocus={() => setListIndex(i)}
                    onClick={() => {
                      setListIndex(i);
                      onEdit(item.control);
                    }}
                    aria-label={`Edit label for ${item.lines.join('; ')}`}
                  >
                    <span className="ctl-compact-n" aria-hidden="true">
                      {item.n}
                    </span>
                    <span className="ctl-compact-text">
                      {item.lines.map((l, k) => (
                        <span key={k}>{l}</span>
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint ctl-compact-empty">No labels yet. Click a button on the diagram, or press Add label below.</p>
          )}
        </div>
      )}
    </div>
  );
});
