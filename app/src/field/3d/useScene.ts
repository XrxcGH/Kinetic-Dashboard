// The 3D view's binding to the robot store (ROBOT3D-SPEC §3 "Time: live data or the existing Logs & Recordings replay
// timeline"; item 8 plan S14, C4, C11). One `SceneBinding` per 3D view holds the layer context (`layers.ts`): the pose
// input (`poseObjects.ts`), the trail source (`robot/poseTrail.ts`, passed in by the page), and the plan input
// (`planObjects.ts`, with the shot arc of `shotArc.ts`).
//
// - Live or replay: the robot store (`robot/store.ts`) holds the live values or the replayed ones in the same fields,
//   and `source` says which, so the view reads one store and the shell ReplayBar drives it in a replay (no second
//   timeline, C4). The robot configuration comes only through `field/projectInfo.ts` `useFieldProject`.
// - No work per frame: `useScene` marks the binding dirty and asks the renderer for one frame when the store or the
//   project changes; the view's frame callback calls `flush()`, which refreshes the context once (at most once per
//   frame, however many messages came in) and returns false on every other frame. The context, its pose and plan
//   inputs, and the route list are made once and refilled in place; a route keeps its input object while its value
//   is unchanged.
// - Rules that live outside `field/` (the Field widget's vision ghost rule and alliance rule, `widgets/special/
//   fieldConfig.ts`) come in from the page as functions, so `field/` never imports widgets.
import { useEffect } from 'react';
import { resolveColorWith, type TokenReader } from '../../lib/canvas';
import type { Poi } from '../../../shared/robot3d';
import type { TopicInfo } from '../../../shared/protocol';
import type { DataSource, RobotStore } from '../../robot/storeTypes';
import { useRobot } from '../../robot/store';
import { opModeKind } from '../../robot/opMode';
import { useFieldProject, type FieldProject } from '../projectInfo';
import { parseRoutePlan, progressTopicName, type RoutePlanView } from '../routePlan';
import type { KeepOutScene } from '../fieldScene';
import type { RouteColors } from '../routeColors';
import type { PlanColors, PlanLayerContext, PlanSceneInput, RouteRibbonInput } from './planObjects';
import { keepOutSceneFor } from './planObjects';
import { poseTopicsOf, readPose, topicFrame, type GhostKind, type GhostShow, type PoseLayerContext, type PoseSceneInput, type PoseTrailSource } from './poseObjects';
import type { ShotArcInput } from './shotArc';
import type { FieldFrame, ScenePose } from './sceneFrame';

/** The context every layer of the 3D page reads (`LayerRegistry<Field3dCtx>`). */
export interface Field3dCtx extends PoseLayerContext, PlanLayerContext {
  pose: PoseSceneInput;
  trails: PoseTrailSource | null;
  plan: PlanSceneInput;
}

type StoreView = Pick<RobotStore, 'topics' | 'values' | 'valueTs' | 'opModeState' | 'opModes' | 'source'>;

/** What the page decides (settings, theme colors, and the rules that live outside `field/`). */
export interface SceneSettings {
  /** The field side (in). */
  S: number;
  /** The 2D field preset id (undefined = the current season's field, 'plain' = none). */
  presetId: string | undefined;
  /** The frame of a pose topic without meta.frame (the app's Field frame; Pedro for 'auto'). */
  frame: FieldFrame;
  /** The robot model's points of interest (the shot arc and the Robot camera view use them). */
  pois: readonly Poi[];
  planColors: PlanColors;
  routeColors: Pick<RouteColors, 'red' | 'blue'>;
  /** The theme's accent (a route without a color) and a token reader for topic colors (`--name` values). */
  accent: string;
  read: TokenReader;
  /** The alliance shown (the Field widget's rule: a route's alliance, then the alliance chooser, then the project's). */
  alliance(st: StoreView, routeTopics: readonly string[], project: FieldProject | null): 'red' | 'blue';
  /** Whether a ghost shows and how solid (the Field widget's vision ghost rule); default shown. */
  ghostState?(st: StoreView, kind: GhostKind, topic: string): GhostShow;
  trails: PoseTrailSource | null;
}

/** What the page shows about the data: live or replay, and the main pose. */
export interface SceneStatus {
  source: DataSource;
  /** A main pose to place the robot at. */
  hasPose: boolean;
  alliance: 'red' | 'blue';
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

interface RouteSlot {
  value: unknown;
  ink: string;
  input: RouteRibbonInput;
}

/** One 3D view's layer context, refilled from the store (see the file comment). */
export class SceneBinding {
  readonly ctx: Field3dCtx;
  private settings: SceneSettings;
  private dirty = true;
  private st: StoreView | null = null;
  private project: FieldProject | null = null;
  private readonly routes: RouteRibbonInput[] = [];
  private readonly routeTopics: string[] = [];
  private readonly routeSlots = new Map<string, RouteSlot>();
  private keepOutKey = '';
  private keepOuts: KeepOutScene | null = null;
  private readonly shot: ShotArcInput;
  private statusNow: SceneStatus = { source: 'live', hasPose: false, alliance: 'red' };
  private main: { pose: ScenePose; frame: FieldFrame } | null = null;
  private readonly ghostFn = (kind: GhostKind, topic: string): GhostShow =>
    this.st && this.settings.ghostState ? this.settings.ghostState(this.st, kind, topic) : { show: true, alpha: 1 };

  constructor(settings: SceneSettings) {
    this.settings = settings;
    this.shot = {
      pose: null,
      frame: settings.frame,
      S: settings.S,
      pois: settings.pois,
      presetId: settings.presetId,
      alliance: null,
      topics: {},
      values: {},
    };
    this.ctx = {
      pose: { topics: {}, values: {}, S: settings.S, frame: settings.frame, ghostState: this.ghostFn },
      trails: settings.trails,
      plan: { S: settings.S, routes: this.routes, keepOuts: null, shot: null, colors: settings.planColors },
    };
  }

  /** New settings (a theme change, another field, the robot model's POIs); the next flush uses them. */
  setSettings(settings: SceneSettings): void {
    this.settings = settings;
    this.routeSlots.clear();
    this.keepOutKey = '';
    this.dirty = true;
  }

  /** Something changed: the next `flush` refreshes the context. */
  markDirty(): void {
    this.dirty = true;
  }

  /** The status as of the last flush. */
  get status(): SceneStatus {
    return this.statusNow;
  }

  /** The main robot pose as of the last flush (the camera's robot views and the shot arc), or null. */
  mainPose(): { pose: ScenePose; frame: FieldFrame } | null {
    return this.main;
  }

  /**
   * Refreshes the context from the store and the project when something changed since the last call; returns whether
   * it did (the view then updates the layers). Call it once per frame.
   */
  flush(): boolean {
    if (!this.dirty) return false;
    this.dirty = false;
    const st = useRobot.getState();
    this.st = st;
    this.project = useFieldProject.getState().project;
    this.fill(st, this.project);
    return true;
  }

  private fill(st: StoreView, project: FieldProject | null) {
    const s = this.settings;
    const { pose, plan } = this.ctx;
    pose.topics = st.topics as Record<string, TopicInfo>;
    pose.values = st.values as Record<string, unknown>;
    pose.S = s.S;
    pose.frame = s.frame;
    this.ctx.trails = s.trails;
    const mainTopic = poseTopicsOf(pose.topics).main;
    const mainPose = mainTopic ? readPose(st.values[mainTopic]) : null;
    this.main = mainTopic && mainPose ? { pose: mainPose, frame: topicFrame(pose.topics[mainTopic], s.frame) } : null;

    // planned routes (kind 'route'), in topic order
    this.routes.length = 0;
    this.routeTopics.length = 0;
    for (const name in st.topics) if (st.topics[name]?.kind === 'route') this.routeTopics.push(name);
    for (const name of this.routeTopics) {
      const value = st.values[name];
      const plan0 = parseRoutePlan(value);
      if (!plan0 || !plan0.steps.length) {
        this.routeSlots.delete(name);
        continue;
      }
      let slot = this.routeSlots.get(name);
      if (!slot || slot.value !== value) {
        slot = { value, ink: this.inkOf(plan0, st.topics[name]), input: { topic: name, plan: plan0, frame: plan0.frame ?? this.frameOf(st.topics[name]), ink: '', current: undefined } };
        slot.input.ink = slot.ink;
        this.routeSlots.set(name, slot);
      }
      slot.input.current = num(st.values[progressTopicName(name)]);
      this.routes.push(slot.input);
    }
    for (const name of [...this.routeSlots.keys()]) if (!(name in st.topics)) this.routeSlots.delete(name);

    const alliance = s.alliance(st, this.routeTopics, project);
    const autoNow = opModeKind(st.opModeState, st.opModes) !== 'teleop';
    const koKey = project ? `${s.S}|${alliance}|${autoNow}` : '';
    if (koKey !== this.keepOutKey || plan.keepOuts?.areas !== project?.keepOuts) {
      this.keepOutKey = koKey;
      this.keepOuts = project ? keepOutSceneFor(project, s.S, alliance, autoNow) : null;
    }
    plan.S = s.S;
    plan.keepOuts = this.keepOuts;
    plan.colors = s.planColors;

    // the shot arc needs a shooter-exit point of interest (the robot model's)
    const shot = this.shot;
    if (s.pois.some((p) => p.type === 'shooterExit')) {
      const main = this.main;
      shot.pose = main?.pose ?? null;
      shot.frame = main?.frame ?? s.frame;
      shot.S = s.S;
      shot.pois = s.pois;
      shot.presetId = s.presetId;
      shot.alliance = alliance;
      shot.topics = st.topics as Record<string, TopicInfo>;
      shot.values = st.values as Record<string, unknown>;
      plan.shot = shot;
    } else plan.shot = null;

    const hasPose = !!this.main;
    const prev = this.statusNow;
    if (prev.source !== st.source || prev.hasPose !== hasPose || prev.alliance !== alliance) this.statusNow = { source: st.source, hasPose, alliance };
  }

  private frameOf(topic: TopicInfo | undefined): FieldFrame {
    const f = topic?.meta?.frame;
    return f === 'pedro' || f === 'ftc' ? f : this.settings.frame;
  }

  private inkOf(plan: RoutePlanView, topic: TopicInfo | undefined): string {
    const s = this.settings;
    const allianceInk = plan.alliance === 'red' ? s.routeColors.red : plan.alliance === 'blue' ? s.routeColors.blue : resolveColorWith(s.read, topic?.meta?.color, s.accent);
    return resolveColorWith(s.read, plan.color, allianceInk);
  }
}

/**
 * Binds a 3D view's `SceneBinding` to the robot store and the Auto Builder project: every change marks it dirty and
 * asks the view for one frame (`invalidate`). Unsubscribes on unmount or when the binding changes.
 */
export function useScene(binding: SceneBinding | null, invalidate: (() => void) | null): void {
  useEffect(() => {
    if (!binding || !invalidate) return;
    const poke = () => {
      binding.markDirty();
      invalidate();
    };
    const offRobot = useRobot.subscribe((s, p) => {
      if (s.values !== p.values || s.topics !== p.topics || s.opModeState !== p.opModeState || s.source !== p.source) poke();
    });
    const offProject = useFieldProject.subscribe((s, p) => {
      if (s.project !== p.project) poke();
    });
    poke();
    return () => {
      offRobot();
      offProject();
    };
  }, [binding, invalidate]);
}
