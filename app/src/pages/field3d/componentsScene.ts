// Moves the parts of the robot model in the 3D view with their components (see ComponentsPanel.tsx).
import { useEffect } from 'react';
import type { Object3D } from 'three';
import type { Component } from '../../../shared/robot3d';
import {
  ComponentRig, ComponentSmoother, componentPlan, poseComponents, type ComponentPlan, type ComponentValue,
  type RigNode,
} from '../../field/3d/components';
import { useModelStore } from '../../field/3d/modelStore';
import { useRobot } from '../../robot/store';
import type { Field3dScene } from './Field3dScene';
import { useComponentsView, activeComponents, valueNow } from './componentsView';

/**
 * Moves the model's parts in one 3D view (see the file comment): on each frame, when the robot values, the components,
 * a test value, or the smoothing changed, it poses every component and writes the nodes' matrices. With smoothing still
 * on its way, it asks for another frame.
 */
class ComponentSceneBinding {
  private readonly scene: Field3dScene;
  private readonly offFrame: () => void;
  private readonly offStores: (() => void)[] = [];
  private readonly smoother = new ComponentSmoother();
  private robotGroup: Object3D | null = null;
  private modelFrame: Object3D | null = null;
  private list: Component[] | null = null;
  private plan: ComponentPlan<Component> | null = null;
  private rig: ComponentRig | null = null;
  private last: { values: unknown; test: unknown; smooth: boolean; source: string } | null = null;
  private disposed = false;

  constructor(scene: Field3dScene) {
    this.scene = scene;
    const poke = () => scene.invalidate();
    this.offStores.push(useComponentsView.subscribe(poke), useModelStore.subscribe((s, p) => s.sidecar !== p.sidecar && poke()));
    this.offFrame = scene.renderer.onFrame((_dt, now) => this.frame(now));
    poke();
  }

  private frame(now: number) {
    if (this.disposed) return;
    this.robotGroup ??= this.scene.renderer.scene.getObjectByName('robot3d.robot') ?? null;
    const modelFrame = this.robotGroup?.children[0]?.getObjectByName('robot3d.modelFrame') ?? null;
    const view = useComponentsView.getState();
    const list = activeComponents(view);
    if (modelFrame !== this.modelFrame || list !== this.list) {
      if (modelFrame === this.modelFrame) this.rig?.reset();
      this.modelFrame = modelFrame;
      this.list = list;
      this.plan = componentPlan(list);
      this.rig = modelFrame && list.length ? new ComponentRig(modelFrame as unknown as RigNode, list) : null;
      this.smoother.reset();
      this.last = null;
    }
    const rig = this.rig;
    const plan = this.plan;
    if (!rig || !plan) return;
    const st = useRobot.getState();
    const l = this.last;
    if (l && l.values === st.values && l.test === view.test && l.smooth === view.smooth && l.source === st.source && !this.smoother.moving) return;
    this.last = { values: st.values, test: view.test, smooth: view.smooth, source: st.source };
    const values = st.values as Record<string, unknown>;
    const now0 = new Map<string, ComponentValue>();
    const targets = new Map<string, number | null>();
    for (const c of list) {
      const v = valueNow(c, values, view.test);
      now0.set(c.name, v);
      // a test value shows at once; smoothing is for live robot values only, never a replay
      targets.set(c.name, v.value);
    }
    const anyTest = Object.keys(view.test).length > 0;
    const shown = this.smoother.step(targets, now, view.smooth && st.source === 'live' && !anyTest);
    rig.apply(poseComponents(list, (c) => ({ value: shown.get(c.name) ?? null, atLimit: now0.get(c.name)?.atLimit ?? null }), plan));
    this.scene.invalidate();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.offFrame();
    for (const off of this.offStores) off();
    this.rig?.reset();
    this.scene.invalidate();
  }
}

/** Moves the components of the robot model in the page's 3D view (one call in Field3dView.tsx, like useObjectsInScene). */
export function useComponentsInScene(scene: Field3dScene | null): void {
  useEffect(() => {
    if (!scene) return;
    const b = new ComponentSceneBinding(scene);
    return () => b.dispose();
  }, [scene]);
}
