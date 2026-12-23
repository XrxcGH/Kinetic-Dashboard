// The Field widget: the field with every robot pose, paths, routes, overlays, a fading trail, a measure tool, markers, a
// reference point for drift checks ("Zero here"), and the vision ghost. FieldView is also the Autos page's field.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { useOldSince, useRobotLive } from '../../robot/selectors';
import { useRoleGroups, useTopicNames } from '../../robot/discover';
import { truthPoseTopic } from '../../robot/poseRank';
import { trackPose, trailVersion } from '../../robot/poseTrail';
import { cssVar, SERIES_COLORS, useTheme } from '../../lib/theme';
import { fitScaleOf, palette, prepCanvas, useCanvasLoop, useElementSize } from '../../lib/canvas';
import { useInterval } from '../../lib/hooks';
import { numArray } from '../../lib/num';
import { plural } from '../../lib/text';
import { useUiScale } from '../../lib/uiScale';
import { askConfirm, askText } from '../../components/Modal';
import { PopupMenu, type MenuEntry } from '../../components/Menu';
import { Icon } from '../../components/panelKit';
import { ExportPngDialog } from '../../components/export/ExportPngDialog';
import { exportSave } from '../../components/export/exportActions';
import { readExportOptions } from '../../components/export/exportOptions';
import type { SceneColors } from '../../field/fieldScene';
import { frameHeadingToPedro, fromFrame, toField } from '../../field/fieldView';
import { usePathfindText } from '../../field/pathfindDraw';
import { requestFieldProject, useFieldProject } from '../../field/projectInfo';
import { routeColors } from '../../field/routeDraw';
import { fusedDecisionTopic, resolveTagsTopic } from '../../field/routePlan';
import { useOpModeSeen } from '../basic/common';
import {
  FIELD_DEFAULTS, fieldPosePair, fieldSizeOf, fieldToolsMode, fieldToolsShown, keepOutsFit, NEW_FIELD_TOOLS, OVERLAY_LAYER_ROLES, overlayLayerLabel, overlayLayerPrefixes, overlayLayerShown,
  toggleOverlayLayer, topicFrameOf, type FieldConfig,
} from './fieldConfig';
import { useFieldSheetExport } from './fieldExport';
import { FieldFoot, noPoseState } from './FieldFoot';
import { drawFieldFrame, newFrameState, type FieldLayer, type FieldTool } from './fieldFrame';
import { readField, type FieldReadout } from './fieldReadout';
import { FieldCardSettings } from './FieldSettings';
import { splitTools, ZERO_HERE_CONFIRM, type ToolSpec } from './fieldToolbar';
import { FieldToolChips } from './FieldToolChips';
import { fieldToolList } from './fieldToolList';
import { fieldDataChanged, isPoseErrorTopic, useFieldTopics, useResolvedFieldConfig, type LiveTopics } from './fieldTopics';
import { fusedTraceTopics } from './fusedTrace';
import { useAllianceView } from './useAllianceView';
import '../../components/panelKit.css';
import './field.css';

// Dev builds: window.__kineticFieldParity for scripts/ui-audit/field-parity.mjs (left out of production builds).
if (import.meta.env.DEV) void import('../../field/fieldParity.dev');

/** Space (px) between the field (with its tools) and the state line and readout under it (.sp-field gap). */
const FOOT_GAP = 6;
/** The tool plan of a card whose tools are hidden: no chips and no More tools menu. */
const NO_TOOLS: ReturnType<typeof splitTools> = { direct: [], overflow: [], plan: { side: false, iconOnly: false, rows: 0, field: 0 } };
const NO_READOUT: FieldReadout = { rows: [], details: [], status: '', full: '', pair: null };

/** A measured size in screen px, as CSS px (same object while the zoom is 1, so effects keyed on it stay quiet). */
function cssSize(s: { width: number; height: number }, zoom: number): { width: number; height: number } {
  return zoom === 1 ? s : { width: s.width / zoom, height: s.height / zoom };
}

export function FieldView({
  config: raw,
  setConfig,
  compact,
  flush,
  hideTools,
  editTools,
  locked,
  briefState,
  omitTools,
  layers,
}: {
  config: FieldConfig;
  setConfig(p: Partial<FieldConfig>): void;
  compact?: boolean;
  /** Inside a widget card without body padding: the view keeps its own small inset. */
  flush?: boolean;
  /**
   * No tool chips (the card's Tools setting with the layout's lock, fieldToolsShown): they reserve no room, and an
   * active tool and its menus close.  Only the dashboard card sets it; the Autos page keeps its tools.
   */
  hideTools?: boolean;
  /** The tool chips are behind one Edit chip (the card's Tools setting 'edit'). */
  editTools?: boolean;
  /** On a dashboard card while the layout is locked: the empty state shows its title without the hint. */
  locked?: boolean;
  /**
   * A page that explains pose publishing in a card of its own (the Autos page's Robot pose): the no-pose state under
   * the field gives a one-line hint instead of POSE_HINT, so the long paragraph is not shown twice.
   */
  briefState?: boolean;
  /** Tool keys to leave out ('export' on the Autos page, whose header already has Export PNG). */
  omitTools?: readonly string[];
  /** Drawings the page adds (FieldLayer), over the robot's overlays. */
  layers?: readonly FieldLayer[];
}) {
  // the Auto Builder project's robot size and no-go areas, published by autobuilder/fieldBridge.ts
  const fp = useFieldProject();
  const config = useResolvedFieldConfig(raw);
  // Every size below is in CSS px. useElementSize measures screen px, which differ only under the CSS zoom fallback of the
  // UI scale (a plain browser; the desktop app zooms the page itself and cssZoom is 1).
  const zoom = useUiScale((s) => s.cssZoom) || 1;
  const [rootRef, rootPx] = useElementSize<HTMLDivElement>();
  /** The canvas box.  Its size is measured right after layout, not kept in React state (see fitCanvas below). */
  const boxRef = useRef<HTMLDivElement>(null);
  /** The state line and readout under the field, measured (its rows wrap; the tools plan with its real height). */
  const [footRef, footPx] = useElementSize<HTMLDivElement>();
  const root = cssSize(rootPx, zoom);
  const foot = cssSize(footPx, zoom);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fieldTopics = useFieldTopics(config);
  const { poseTopics, pathTopics, overlayTopics, routeTopics, allRouteTopics, compareTopic, targetTopics } = fieldTopics;
  const topicMap = useRobot((s) => s.topics);
  // one toggle per overlay prefix (topics with role fieldOverlay, such as the FTC Dashboard mirror "Field/Dash/Overlay")
  const layerGroups = useRoleGroups(OVERLAY_LAYER_ROLES);
  const overlayLayers = useMemo(() => overlayLayerPrefixes(layerGroups), [layerGroups]);
  const errorTopics = useTopicNames(isPoseErrorTopic);
  const truthTopic = useMemo(() => truthPoseTopic(topicMap), [topicMap]);
  const posePair = fieldPosePair(poseTopics, truthTopic);
  // the estimators' outputs this view does not draw as a robot or the ghost
  const fusedTopics = fusedTraceTopics(topicMap, poseTopics, compareTopic);
  const fusedKey = fusedTopics.join();
  const [tool, setTool] = useState<FieldTool>('none');
  /** With editTools: the Edit chip is on and the tools show. */
  const [editOpen, setEditOpen] = useState(false);
  // the "Export PNG" tool opens the options dialog on first use
  const sheet = useFieldSheetExport(raw);
  const [exportOpen, setExportOpen] = useState(false);
  const exportPng = () => {
    const stored = readExportOptions(sheet.adapter);
    if (!stored.configured) setExportOpen(true);
    else void exportSave(sheet.adapter, stored);
  };
  const [readout, setReadout] = useState(NO_READOUT);
  /** The readout shows under the field, so the info box leaves out what it says. */
  const readoutShown = useRef(false);

  /** The pointer and the measured points, in Pedro inches. */
  const hover = useRef<[number, number] | null>(null);
  const measure = useRef<{ a: [number, number] | null; b: [number, number] | null }>({ a: null, b: null });
  /** What the drawing keeps between frames. */
  const [frame] = useState(newFrameState);
  const lastTrailVersion = useRef(-1);
  const [moreAt, setMoreAt] = useState<{ x: number; y: number } | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreClosedAt = useRef(0);
  /** The "Overlays" menu (one toggle per overlay prefix): where it is open, its chip, and when it last closed. */
  const [layersAt, setLayersAt] = useState<{ x: number; y: number } | null>(null);
  const layersBtnRef = useRef<HTMLButtonElement | null>(null);
  const layersClosedAt = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const cfgRef = useRef(config);
  cfgRef.current = config;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const lists: LiveTopics = { ...fieldTopics, errorTopics, posePair, truthTopic, fusedTopics };
  const listsRef = useRef(lists);
  listsRef.current = lists;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  /** The canvas box in CSS px, as last measured by fitCanvas (the size the canvas is drawn at). */
  const sizeRef = useRef({ width: 0, height: 0 });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  /** Screen px per CSS px of the drawing at `el`: the UI zoom times the Dashboard's Fit to window scale (read now: it
   * changes without a resize). */
  const screenZoom = (el: Element | null) => zoomRef.current * fitScaleOf(el);
  /** The screen zoom the canvas was last drawn at, so a new Fit to window scale redraws it sharp. */
  const drawnZoomRef = useRef(0);
  const projectRef = useRef(fp.project);
  projectRef.current = fp.project;

  // Load the project once a field is shown, and again when the robot connects (the bridge skips repeats).
  const liveConnected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  useEffect(() => {
    requestFieldProject();
  }, [liveConnected]);

  useEffect(() => {
    if (compareTopic) trackPose(compareTopic);
  }, [compareTopic]);

  // the fused poses get a trail even when a robot sends one without kind 'pose'
  useEffect(() => {
    for (const n of listsRef.current.fusedTopics) trackPose(n);
  }, [fusedKey]);

  const mainTopic = poseTopics[0];
  const old = useOldSince(poseTopics) != null;

  const drawFrame = (): boolean | void => {
    const canvas = canvasRef.current;
    const { width: w, height: h } = sizeRef.current;
    if (!canvas || w < 4 || h < 4) return;
    // Backing store at full screen resolution; the context draws in CSS px (the zoom folded into its transform, so the
    // backing store takes the device pixel ratio alone: the Fit to window scale is in z already).
    const z = screenZoom(canvas);
    drawnZoomRef.current = z;
    const ctx = prepCanvas(canvas, w * z, h * z, window.devicePixelRatio || 1);
    if (!ctx) return;
    if (z !== 1) ctx.scale(z, z);
    // the document's colors (an export passes exportPalette's instead)
    const P = palette();
    const colors: SceneColors = { P, read: cssVar, RC: routeColors(P, cssVar, useTheme.getState().theme), series: SERIES_COLORS };
    const { animating, overStep } = drawFieldFrame(
      ctx,
      {
        w,
        h,
        config: cfgRef.current,
        topics: listsRef.current,
        layers: layersRef.current,
        project: projectRef.current,
        tool: toolRef.current,
        hover: hover.current,
        measure: measure.current,
        readoutShown: readoutShown.current,
      },
      colors,
      frame,
    );
    stageRef.current?.classList.toggle('route-hover', overStep);
    return animating;
  };
  const markDirty = useCanvasLoop(drawFrame);

  // The canvas is stretched to its box by CSS, so between a layout change and the next draw the old drawing would show
  // scaled, with labels under the readable size. So the box is measured right after layout and the canvas redrawn at once,
  // before anything is painted: after every commit of this view (its tools and readout move the box), and from a
  // ResizeObserver for anything else (the card or the window resized). Same size: nothing to do.
  const fitCanvas = () => {
    const el = boxRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const z = screenZoom(el);
    const width = r.width / z;
    const height = r.height / z;
    const s = sizeRef.current;
    if (Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 && Math.abs(drawnZoomRef.current - z) < 0.001) return;
    sizeRef.current = { width, height };
    if (drawFrame()) markDirty();
  };
  const fitRef = useRef(fitCanvas);
  fitRef.current = fitCanvas;
  useLayoutEffect(() => fitRef.current());
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => fitRef.current());
    ro.observe(el);
    // A new Fit to window scale is a transform (no resize): redraw at the new screen resolution.
    const grid = el.closest('.grid-wrap');
    const mo = grid && typeof MutationObserver !== 'undefined' ? new MutationObserver(() => fitRef.current()) : null;
    if (grid) mo?.observe(grid, { attributes: true, attributeFilter: ['data-fit-scale'] });
    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, []);

  // Redraw on data, config, and trail changes (a new size is drawn by fitCanvas).
  useEffect(
    () =>
      useRobot.subscribe((s, p) => {
        if (fieldDataChanged(s, p, cfgRef.current, listsRef.current)) markDirty();
      }),
    [markDirty],
  );
  useEffect(markDirty, [
    zoom,
    old,
    JSON.stringify(config),
    poseTopics.join(),
    targetTopics.join(),
    compareTopic,
    pathTopics.join(),
    overlayTopics.join(),
    routeTopics.join(),
    allRouteTopics.join(),
    tool,
    fp.project,
    layers,
    markDirty,
  ]);
  useInterval(() => {
    const v = trailVersion();
    // Odometry only: the uncertainty ring and "s since tags" grow with time even while the robot stands still.  The
    // vision ghost fades with its age and hides once it is 1 s old, also when no new value arrives.
    if (v !== lastTrailVersion.current || cfgRef.current.trailSeconds > 0 || frame.poseSource.src === 'odometry' || frame.ghostShown) {
      lastTrailVersion.current = v;
      markDirty();
    }
  }, 100);

  // the readout, 4 times a second; the same words keep the same object, so nothing renders
  useInterval(() => {
    const next = readField(cfgRef.current, listsRef.current, frame);
    setReadout((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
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

  // The tools hide (the layout was locked, or the Tools setting changed): the active tool stops, its measure line and
  // tip go, and the More tools and Overlays menus close.
  useEffect(() => {
    if (!hideTools) return;
    setEditOpen(false);
    setTool('none');
    measure.current = { a: null, b: null };
    setMoreAt(null);
    setLayersAt(null);
    markDirty();
  }, [hideTools, markDirty]);

  function fieldPoint(e: React.PointerEvent | React.MouseEvent): [number, number] | null {
    const v = frame.view;
    const el = canvasRef.current;
    if (!v || !el) return null;
    const r = el.getBoundingClientRect();
    const z = screenZoom(el); // screen px -> the drawing's CSS px
    return toField(v, (e.clientX - r.left) / z, (e.clientY - r.top) / z);
  }

  function snap(p: [number, number]): [number, number] {
    // snap to a robot center or marker within 3 in (tape-measure checks start from the robot)
    const st = useRobot.getState();
    const S = fieldSizeOf(config);
    const cands: [number, number][] = config.markers.map((m) => [m.x, m.y]);
    for (const name of poseTopics) {
      const pose = numArray(st.values[name]);
      if (pose && pose.length >= 2) cands.push(fromFrame(topicFrameOf(st.topics[name], config.frame), S, pose[0], pose[1]));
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
      const label = await askText({ title: 'Add a marker', label: 'Label (optional)', placeholder: 'For example: start or shot spot 2', okLabel: 'Add marker' });
      if (label === null) return;
      setConfig({ markers: [...config.markers, { x: Math.round(p[0] * 10) / 10, y: Math.round(p[1] * 10) / 10, label: label.trim() }] });
    }
  }

  async function zeroHere() {
    if (!mainTopic) return;
    const posed = () => {
      const p = numArray(useRobot.getState().values[mainTopic]);
      return p && p.length >= 2 ? p : null;
    };
    if (!posed()) return;
    // Asks first (Escape cancels) only when it would replace a reference point, then reads the pose of the moment OK
    // is pressed; the first one is set at once.
    if (config.reference && !(await askConfirm(ZERO_HERE_CONFIRM))) return;
    const st = useRobot.getState();
    const pose = posed();
    if (!pose) return;
    // The Frame setting of now: it can change while the question is open.
    const tf = topicFrameOf(st.topics[mainTopic], cfgRef.current.frame);
    const [x, y] = fromFrame(tf, fieldSizeOf(config), pose[0], pose[1]);
    // stored in the pedro (drawing) frame, like markers
    setConfig({ reference: { x, y, h: frameHeadingToPedro(tf, pose[2] ?? 0) } });
  }

  // Empty state: the field keeps drawing, and a state line under it (never over it) says why there is no robot.
  const live = useRobotLive();
  const hasPose = useRobot((s) =>
    poseTopics.some((n) => {
      const v = s.values[n];
      return Array.isArray(v) && v.length >= 2;
    }),
  );
  const opModeSeen = useOpModeSeen();
  const chip = hasPose ? null : noPoseState(live, mainTopic, opModeSeen, briefState);

  const routeCount = routeTopics.length ? `, ${plural(routeTopics.length, 'planned route')}` : '';
  const enabledKeepOuts = fp.project ? fp.project.keepOuts.filter((k) => k.enabled).length : 0;
  const keepOutsFitHere = !!fp.project && keepOutsFit(fp.project, fieldSizeOf(config));
  const keepOutsShown = config.showKeepOuts && keepOutsFitHere ? enabledKeepOuts : 0;
  const keepOutCount = keepOutsShown ? `, ${plural(keepOutsShown, 'no-go area')} shown` : '';
  const pathfindLine = usePathfindText(fieldSizeOf(config));
  const ariaLabel = `Field view, ${plural(poseTopics.length, 'robot pose')}, ${plural(pathTopics.length, 'path')}${routeCount}${keepOutCount}. ${readout.full}${pathfindLine ? ` ${pathfindLine}.` : ''}${chip ? ` ${chip.hint}` : ''}`;
  const poseSourceAvail = useRobot((s) => {
    if (config.poseSource === 'off' || !mainTopic) return false;
    const p = s.values[mainTopic];
    return (Array.isArray(p) && p.length >= 4) || !!resolveTagsTopic(s.topics, config.tagsTopic, mainTopic) || !!fusedDecisionTopic(s.topics, mainTopic);
  });

  const tools = fieldToolList({
    config,
    setConfig,
    tool,
    setTool,
    clearMeasure: () => {
      measure.current = { a: null, b: null };
    },
    hasMainPose: !!mainTopic,
    hasLegend: routeTopics.length > 0 || poseSourceAvail,
    project: fp.project,
    enabledKeepOuts,
    keepOutsFitHere,
    hasOverlays: overlayLayers.length > 0,
    compact,
    zeroHere,
    openOverlays: () => {
      // A click on the chip while its menu is open closes the menu (mousedown) and must not reopen it.
      if (performance.now() - layersClosedAt.current < 250) return;
      // from the "More tools" menu the chip is not on screen: open under the More tools button
      const r = (layersBtnRef.current?.isConnected ? layersBtnRef.current : moreBtnRef.current)?.getBoundingClientRect();
      if (r) setLayersAt({ x: r.left, y: r.bottom + 4 });
    },
    exportPng: omitTools?.includes('export') ? undefined : exportPng,
  });

  // The Edit chip: closing it also stops the active tool and closes the Overlays menu, like hiding the tools.
  const editTool: ToolSpec = {
    key: 'edit',
    icon: 'pencil',
    label: 'Edit',
    title: editOpen ? 'Hide the field tools' : 'Show the field tools: measure, markers, the reference point, the view, and image export',
    pressed: editOpen,
    onClick: () => {
      setEditOpen(!editOpen);
      if (!editOpen) return;
      setTool('none');
      measure.current = { a: null, b: null };
      setMoreAt(null);
      setLayersAt(null);
      markDirty();
    },
  };
  const shownTools = !editTools ? tools : editOpen ? [editTool, ...tools] : [editTool];

  const pad = flush ? 8 : 0;
  const innerW = Math.max(0, root.width - pad * 2);
  const innerH = Math.max(0, root.height - pad * 2);
  // The readout and the state hint need a large card; the readout can also be turned off in the settings (the screen
  // reader rows below and the canvas's accessible name keep the text either way).
  const roomy = innerH >= 300 && innerW >= 240;
  const showReadout = roomy && config.showReadout !== false;
  // Under the field, across the whole card (also beside a tool rail, so its width never depends on where the tools go).
  // Its lines wrap instead of being cut, and the tools are planned with the height the browser measured.
  readoutShown.current = showReadout;
  const pairShown = !!readout.pair && !!posePair;
  const hasDetails = readout.details.length > 0 || pairShown;
  const detailsOpen = showReadout && !!config.showDetails && hasDetails;
  const barShown = showReadout && (!!readout.status || hasDetails);
  // the pose legend, on all but the smallest cards: in Details, or by itself where there is no readout
  const legendShown = pairShown && innerW >= 180 && innerH >= 180 && (detailsOpen || !showReadout);
  const footShown = !!chip || barShown || legendShown;
  // While the layout is locked an empty state is its title alone; offline and waiting keep the hint (it says what to do).
  const stateHint = !!chip && roomy && innerW >= 320 && !(locked && chip.kind === 'empty');
  const footH = footShown ? Math.ceil(foot.height) + FOOT_GAP : 0;
  const moreTool: ToolSpec = {
    key: 'more',
    icon: 'more',
    label: 'More tools',
    title: 'More field tools',
    onClick: () => {
      // A click on the button while its menu is open closes the menu (mousedown) and must not reopen it.
      if (performance.now() - moreClosedAt.current < 250) return;
      const r = moreBtnRef.current?.getBoundingClientRect();
      if (r) setMoreAt({ x: r.left, y: r.bottom + 4 });
    },
  };
  // Hidden tools are not planned at all: splitTools would still reserve a row (or a rail) for an empty list.
  const { direct, overflow, plan } = hideTools ? NO_TOOLS : splitTools(innerW, innerH - footH, shownTools, moreTool);
  const overflowItems: MenuEntry[] = overflow.map((t) => ({
    label: t.ariaLabel ?? t.label,
    text: t.ariaLabel ?? t.label,
    desc: t.title,
    icon: <Icon name={t.icon} size={15} />,
    disabled: t.disabled,
    checked: t.checkable ? !!t.pressed : undefined,
    onSelect: t.onClick,
  }));
  const hasOverflow = overflow.length > 0;
  useEffect(() => {
    if (!hasOverflow) setMoreAt(null);
  }, [hasOverflow]);
  const closeMore = () => {
    moreClosedAt.current = performance.now();
    setMoreAt(null);
    moreBtnRef.current?.focus();
  };
  const layerItems: MenuEntry[] = overlayLayers.map((g) => ({
    label: overlayLayerLabel(g),
    text: overlayLayerLabel(g),
    checked: overlayLayerShown(config.hiddenOverlays, g),
    onSelect: () => setConfig({ hiddenOverlays: toggleOverlayLayer(config.hiddenOverlays, g) }),
  }));
  const hasLayers = overlayLayers.length > 0;
  useEffect(() => {
    if (!hasLayers) setLayersAt(null);
  }, [hasLayers]);
  const closeLayers = () => {
    layersClosedAt.current = performance.now();
    setLayersAt(null);
    (layersBtnRef.current?.isConnected ? layersBtnRef.current : moreBtnRef.current)?.focus();
  };

  return (
    <div ref={rootRef} className={`sp-field ${plan.side ? 'side' : ''} ${flush ? 'pad' : ''}`}>
      <div className="sp-field-main">
        {!hideTools && (
          <FieldToolChips direct={direct} plan={plan} moreRef={moreBtnRef} moreOpen={!!moreAt} layersRef={layersBtnRef} layersOpen={!!layersAt} editOpen={editOpen} />
        )}
        <div ref={stageRef} className={`sp-field-stage ${tool === 'none' ? '' : 'tool'}`}>
          <div ref={boxRef} className="sp-abs">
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
        </div>
      </div>
      {moreAt && overflowItems.length > 0 && (
        <PopupMenu x={moreAt.x} y={moreAt.y} items={overflowItems} onClose={closeMore} label="More field tools" minWidth={220} />
      )}
      {layersAt && layerItems.length > 0 && (
        <PopupMenu x={layersAt.x} y={layersAt.y} items={layerItems} onClose={closeLayers} label="Overlays" minWidth={220} />
      )}
      <ExportPngDialog adapter={sheet.adapter} open={exportOpen} onClose={() => setExportOpen(false)} />
      <FieldFoot
        footRef={footRef}
        shown={footShown}
        state={chip}
        stateTileOnly={innerW < 150}
        stateHint={stateHint}
        readout={readout}
        barShown={barShown}
        hasDetails={hasDetails}
        detailsOpen={detailsOpen}
        onDetails={(open) => setConfig({ showDetails: open })}
        legendShown={legendShown}
        posePair={posePair}
      />
      {!showReadout && readout.rows.length > 0 && (
        <div className="sp-sr-only" aria-live="off">
          {readout.rows.map((r, i) => (
            <div key={i}>{r}</div>
          ))}
        </div>
      )}
    </div>
  );
}

function FieldWidget({ config: stored, setConfig: setStored, editing }: WidgetProps<FieldConfig>) {
  // The field turns to the match-wide alliance's side unless the card is pinned to a fixed view.
  const [config, setConfig] = useAllianceView(stored, setStored);
  return <FieldView config={config} setConfig={setConfig} compact={false} flush hideTools={!fieldToolsShown(config.tools, !editing)} locked={!editing} editTools={fieldToolsMode(config.tools) === 'edit'} />;
}

export const fieldWidget: WidgetDefinition<FieldConfig> = {
  type: 'field',
  name: 'Field',
  category: 'Field & Vision',
  description:
    'Top view of the field: robot poses (tag fix or odometry), planned auto routes, paths, overlays, a fading trail, a measure tool, markers, and drift checks.',
  defaultSize: { w: 6, h: 6 },
  minSize: { w: 3, h: 3 },
  bodyPadding: 0,
  icon: '🗺️',
  // A new card keeps its tools behind the Edit chip; saved layouts keep their Tools setting (without the key: always).
  defaultConfig(topic) {
    const base: FieldConfig = { ...FIELD_DEFAULTS, tools: NEW_FIELD_TOOLS };
    if (!topic) return base;
    if (topic.kind === 'path') return { ...base, pathTopics: [topic.name] };
    if (topic.kind === 'field') return { ...base, overlayTopics: [topic.name] };
    if (topic.kind === 'route') return { ...base, routeTopics: [topic.name] };
    return { ...base, poseTopics: [topic.name] };
  },
  fit(topic) {
    if (topic.kind === 'pose' || topic.kind === 'path' || topic.kind === 'field' || topic.kind === 'route') return 10;
    return 0;
  },
  component: FieldWidget,
  settings: FieldCardSettings,
};
