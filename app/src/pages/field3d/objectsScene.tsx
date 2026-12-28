// Draws the objects of the Objects panel in the 3D view, and the chips with their values (see ObjectsPanel.tsx).
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Object3D } from 'three';
import { create } from 'zustand';
import { Icon } from '../../components/icons';
import { placedKey, viewProjection, type PlacedLabel } from '../../field/3d/labels';
import { DEFAULT_ROBOT_SHAPE, ObjectList, layoutObjectLabels, robotShapeOf, type RobotShape } from '../../field/3d/objectObjects';
import { useObjectStore } from '../../field/3d/objectStore';
import { objectType } from '../../field/3d/objectTypes';
import {
  cameraPoints, elementColor, extraObjectContext, pieceRefFromTopic, usePieceSettings, type ExtraObjectContext,
  type ExtraSceneInput, type PieceElement,
} from '../../field/3d/extraObjects';
import { fieldCheckTags, layoutCheckTags, mergeCheckTags } from '../../field/3d/cameraCheck';
import { fieldScene3d, type Tag3d } from '../../field/3d/fieldModel';
import { usePoiStore } from '../../field/3d/poiStore';
import { readableInk } from '../../field/fieldInk';
import { Placer } from '../../field/placer';
import { DEFAULT_FIELD_PRESET } from '../../field/presets';
import { TEAM_TAGS_KEY, readTeamTags, tagLayout, withTeamTags } from '../../field/tagLayouts';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { activeSeason, seasonTagLayoutId, useActiveSeason } from '../../lib/season';
import { readJSON } from '../../lib/storage';
import { getTrail, trackPose } from '../../robot/poseTrail';
import { palette, uiFont, useStyleVersion } from '../../lib/canvas';
import type { Field3dScene } from './Field3dScene';

/** The season pack's elements as piece objects read them (none without a pack). */
export function elementsOf(pack: { elements?: readonly { id: string; label: string; diameterIn?: number; colorName: string }[] } | null | undefined): PieceElement[] {
  return (pack?.elements ?? []).map((e) => ({ id: e.id, label: e.label, diameterIn: e.diameterIn, colorName: e.colorName }));
}

/** A new object's color: a game-pieces object whose topic names a season element takes the element's color. */
export function defaultObjectColor(type: string, topic: string): string | undefined {
  if (objectType(type)?.draw !== 'pieces') return undefined;
  const elements = elementsOf(activeSeason().pack);
  const ref = pieceRefFromTopic(topic, elements);
  return elementColor(elements.find((e) => e.id === ref.elementId), ref.alliance) ?? undefined;
}

// ------------------------------------------------------------------------------------------------ the 3D view

/** The object labels laid out now, and the element they go in (the binding's), for the chips below. */
const useObjectChips = create<{ host: HTMLElement | null; placed: PlacedLabel[] }>(() => ({ host: null, placed: [] }));

/** The object labels as DOM chips over the 3D view: the object's icon and name. */
export function ObjectChips() {
  const host = useObjectChips((s) => s.host);
  const placed = useObjectChips((s) => s.placed);
  const objects = useObjectStore((s) => s.objects);
  if (!host) return null;
  return createPortal(
    placed.map((p) => {
      const e = objects.find((o) => `obj:${o.id}` === p.id);
      return (
        <span
          key={p.id}
          className="f3-label f3-obj-label"
          data-kind={p.kind}
          style={{ transform: `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`, width: p.w, height: p.h, color: p.ink, background: p.bg, borderColor: p.border }}
        >
          {e && <Icon name={e.icon} size={12} />}
          <span>{p.text}</span>
        </span>
      );
    }),
    host,
  );
}

/** Label text size (px) and chip padding, as the view's own labels; the icon and its gap. */
const LABEL_PX = 12;
const LABEL_PAD_X = 6;
const LABEL_PAD_Y = 3;
const LABEL_ICON_PX = 12 + 4;

/** Binds the Objects list to one page scene (see the file comment). */
class ObjectSceneBinding {
  private readonly list = new ObjectList();
  private readonly labelsEl: HTMLDivElement;
  private readonly placer = new Placer(1, 1);
  private readonly placed: PlacedLabel[] = [];
  private readonly vp: number[] = new Array<number>(16).fill(0);
  private readonly measureCtx: CanvasRenderingContext2D | null;
  private readonly sizeCache = new Map<string, { w: number; h: number }>();
  private readonly offFrame: () => void;
  private readonly offStore: () => void;
  private robotGroup: Object3D | null = null;
  private robotRoot: Object3D | null | undefined = undefined;
  private shape: RobotShape = DEFAULT_ROBOT_SHAPE;
  private dirty = true;
  private last: { values: unknown; topics: unknown; frame: unknown; S: number; entries: unknown; main: unknown; extra: unknown } | null = null;
  private extra: ExtraObjectContext | undefined;
  private labelsKey = 'stale';
  private bg = '';
  private ink = '';
  private font = '';
  private disposed = false;

  private readonly scene: Field3dScene;
  private readonly host: HTMLElement;

  constructor(scene: Field3dScene, host: HTMLElement) {
    this.scene = scene;
    this.host = host;
    scene.renderer.scene.add(this.list.root);
    const el = document.createElement('div');
    el.className = 'f3-labels f3-obj-labels';
    el.setAttribute('aria-hidden', 'true');
    el.dataset.f3ObjectLabels = '';
    host.appendChild(el);
    this.labelsEl = el;
    this.measureCtx = document.createElement('canvas').getContext('2d');
    this.restyle();
    useObjectChips.setState({ host: el, placed: [] });
    this.offStore = useObjectStore.subscribe((s, p) => {
      if (s.objects !== p.objects) this.poke();
    });
    // after the view's own frame callback: the pose is fresh and the view's labels are written
    this.offFrame = scene.renderer.onFrame(() => this.frame());
    this.poke();
  }

  private poke() {
    this.dirty = true;
    this.scene.invalidate();
  }

  /** The context of extraObjects.ts's drawers (camera points, tags, elements, piece settings, and pose history). */
  setExtra(extra: ExtraObjectContext) {
    if (extra === this.extra) return;
    this.extra = extra;
    this.poke();
  }

  /** The theme changed: new label colors and font. */
  restyle() {
    const P = palette();
    this.bg = P.panel;
    this.ink = P.text;
    this.font = uiFont(LABEL_PX, 600);
    this.sizeCache.clear();
    this.labelsKey = 'stale';
    this.poke();
  }

  private frame() {
    if (this.disposed) return;
    const robotRoot = this.currentRobotRoot();
    if (robotRoot !== this.robotRoot) {
      this.robotRoot = robotRoot;
      this.shape = robotShapeOf(robotRoot) ?? DEFAULT_ROBOT_SHAPE;
      this.dirty = true;
    }
    const pose = this.scene.binding.ctx.pose;
    const main = this.scene.binding.mainPose();
    const entries = useObjectStore.getState().objects;
    const l = this.last;
    const extra = this.extra;
    if (this.dirty || !l || l.values !== pose.values || l.topics !== pose.topics || l.frame !== pose.frame || l.S !== pose.S || l.entries !== entries || l.main !== main || l.extra !== extra) {
      this.dirty = false;
      this.last = { values: pose.values, topics: pose.topics, frame: pose.frame, S: pose.S, entries, main, extra };
      const input: ExtraSceneInput = { topics: pose.topics, values: pose.values, S: pose.S, frame: pose.frame ?? 'pedro', main, extra };
      this.list.sync(entries, input, this.shape);
    }
    this.drawLabels();
  }

  /** The robot shown now (the box or a model): the root under the view's robot group, or null. */
  private currentRobotRoot(): Object3D | null {
    if (!this.robotGroup) this.robotGroup = this.scene.renderer.scene.getObjectByName('robot3d.robot') ?? null;
    return this.robotGroup?.children[0] ?? null;
  }

  private measure = (text: string): { w: number; h: number } => {
    const hit = this.sizeCache.get(text);
    if (hit) return hit;
    let tw = text.length * LABEL_PX * 0.6;
    const ctx = this.measureCtx;
    if (ctx) {
      ctx.font = this.font;
      tw = ctx.measureText(text).width;
    }
    // the border on each side, the icon and its gap, and a little slack (the DOM may lay text out a hair wider)
    const size = { w: Math.ceil(tw) + 2 * LABEL_PAD_X + LABEL_ICON_PX + 6, h: Math.round(LABEL_PX * 1.3) + 2 * LABEL_PAD_Y + 2 };
    if (this.sizeCache.size > 200) this.sizeCache.clear();
    this.sizeCache.set(text, size);
    return size;
  };

  private labelsOn(): boolean {
    return this.scene.layerRows().find((r) => r.id === 'labels')?.on !== false;
  }

  private drawLabels() {
    const w = this.labelsEl.clientWidth;
    const h = this.labelsEl.clientHeight;
    let placed: PlacedLabel[] = this.placed;
    if (!this.labelsOn() || !(w > 0) || !(h > 0)) placed.length = 0;
    else {
      const cam = this.scene.renderer.camera;
      cam.updateMatrixWorld();
      viewProjection(cam.projectionMatrix.elements, cam.matrixWorldInverse.elements, this.vp);
      this.placer.reset(w, h);
      // the view's own labels are placed first: ours keep clear of them
      for (const el of this.host.querySelectorAll<HTMLElement>('.f3-labels:not([data-f3-object-labels]) > .f3-label')) {
        if (el.hidden) continue;
        const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(el.style.transform);
        const bw = parseFloat(el.style.width);
        const bh = parseFloat(el.style.height);
        if (m && bw > 0 && bh > 0) this.placer.box({ x: Number(m[1]), y: Number(m[2]), w: bw, h: bh });
      }
      placed = layoutObjectLabels(this.list.labels(), this.vp, w, h, { placer: this.placer, readableInk, measure: this.measure, bg: this.bg, ink: this.ink, em: LABEL_PX }, this.placed);
    }
    const key = placedKey(placed);
    if (key === this.labelsKey) return;
    this.labelsKey = key;
    useObjectChips.setState({ placed: placed.map((p) => ({ ...p })) });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.offFrame();
    this.offStore();
    this.list.dispose();
    this.labelsEl.remove();
    if (useObjectChips.getState().host === this.labelsEl) useObjectChips.setState({ host: null, placed: [] });
    this.scene.invalidate();
  }
}

/**
 * Draws the Objects list in the page's 3D view (one call in Field3dView.tsx): made when the
 * page's scene starts, recolored on a theme change, and freed with the view.
 */
export function useObjectsInScene(scene: Field3dScene | null, viewRef: RefObject<HTMLDivElement | null>): void {
  const styleVersion = useStyleVersion();
  const bound = useRef<ObjectSceneBinding | null>(null);
  const extra = useExtraObjectContext();
  const extraRef = useRef(extra);
  extraRef.current = extra;
  useEffect(() => {
    bound.current?.setExtra(extra);
  }, [extra]);
  useEffect(() => {
    const host = viewRef.current;
    if (!scene || !host) return;
    const b = new ObjectSceneBinding(scene, host);
    b.setExtra(extraRef.current);
    bound.current = b;
    return () => {
      b.dispose();
      if (bound.current === b) bound.current = null;
    };
  }, [scene, viewRef]);
  const seen = useRef(styleVersion);
  useEffect(() => {
    if (seen.current === styleVersion) return;
    seen.current = styleVersion;
    bound.current?.restyle();
  }, [styleVersion]);
}

/** A heatmap's pose history: the trail of robot/poseTrail.ts (a topic without kind 'pose' is tracked from now on). */
function trailOf(topic: string) {
  trackPose(topic);
  return getTrail(topic);
}

/**
 * The context the drawers of field/3d/extraObjects.ts read: the robot model's camera points, the field's tags (the
 * Camera check's list: the tag layout with the team's measured tags, then the 3D field model's), the season's
 * elements, the piece settings, and the pose history.
 */
function useExtraObjectContext(): ExtraObjectContext {
  const pois = usePoiStore((s) => s.pois);
  const [defaults] = useFieldAppDefaults();
  const season = useActiveSeason();
  const pieceSettings = usePieceSettings((s) => s.byId);
  const presetId = defaults.preset ?? DEFAULT_FIELD_PRESET;
  const layoutId = seasonTagLayoutId(season.pack, presetId);
  const tags = useMemo(() => {
    const field = fieldScene3d(presetId, 'pedro');
    const layout = tagLayout(layoutId);
    const fromLayout = layout ? layoutCheckTags(withTeamTags(layout, readTeamTags(readJSON<unknown>(TEAM_TAGS_KEY, null), layout.id)), field.size) : [];
    return mergeCheckTags(fromLayout, fieldCheckTags(field.primitives.filter((p): p is Tag3d => p.kind === 'tag')));
  }, [presetId, layoutId]);
  const elements = useMemo(() => elementsOf(season.pack), [season.pack]);
  const cameras = useMemo(() => cameraPoints(pois), [pois]);
  return useMemo(
    () => extraObjectContext({ cameras, tags: tags.map((t) => ({ id: t.id, center: t.center })), tagSizeIn: tags[0]?.sizeIn, elements, pieceSettings, trail: trailOf }),
    [cameras, tags, elements, pieceSettings],
  );
}
