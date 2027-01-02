// What the Components panel, its editor, and the 3D view share: whose components are shown, the changes to them, and the
// test values.
import { create } from 'zustand';
import demoSidecar from '../../assets/robot3d/demo-robot3d.json';
import {
  parseRobot3d, robot3dToJson, uniqueComponentName, type Component, type ComponentUnits,
} from '../../../shared/robot3d';
import {
  clampComponentValue, componentInput, componentModelValue, componentUnitText, type ComponentValue,
} from '../../field/3d/components';
import { useModelStore } from '../../field/3d/modelStore';
import { readJSON } from '../../lib/storage';

export const SMOOTH_KEY = 'kinetic.field3d.smoothLive';

const DEMO = parseRobot3d(demoSidecar).value;
export const DEMO_COMPONENTS: Component[] = DEMO?.components ?? [];
/** The demo robot's parts, for the editor's parts list. */
export const DEMO_PARTS: { name: string; color: string }[] = (DEMO?.parts ?? []).map((x) => ({ name: x.name, color: x.color }));

// ------------------------------------------------------------------------------------------------ the shared state

export type Owner = 'box' | 'demo' | 'model';

interface ComponentsViewState {
  /** Whose components the panel and the view show: the box (none), the demo robot, or the model store's model. */
  owner: Owner;
  /** The demo robot's components for this page visit. */
  demo: Component[];
  /** Test values by component name (model units), shown in place of the robot value; never saved. */
  test: Record<string, number>;
  /** "Smooth live motion" (kept on this computer). */
  smooth: boolean;
}

export const useComponentsView = create<ComponentsViewState>(() => ({
  owner: 'box',
  demo: DEMO_COMPONENTS,
  test: {},
  smooth: readJSON<unknown>(SMOOTH_KEY, false) === true,
}));

export const NONE: Component[] = [];

/** The components shown now (the same list object until one changes). */
export function activeComponents(view: Pick<ComponentsViewState, 'owner' | 'demo'> = useComponentsView.getState()): Component[] {
  if (view.owner === 'demo') return view.demo;
  if (view.owner === 'model') return useModelStore.getState().sidecar?.components ?? NONE;
  return NONE;
}

/**
 * Replaces the components of the robot shown. A model's go into the model store's robot3d.json (not saved until Save;
 * the store marks the model changed the same way its own setters do).
 */
function setComponents(next: Component[]): void {
  const view = useComponentsView.getState();
  if (view.owner === 'demo') {
    useComponentsView.setState({ demo: next });
    return;
  }
  if (view.owner !== 'model') return;
  const s = useModelStore.getState();
  if (!s.sidecar) return;
  const sidecar = { ...s.sidecar, components: next };
  useModelStore.setState({ sidecar, dirty: !s.saved || robot3dToJson(sidecar) !== s.saved.sidecarText });
}

/** Changes one component; a new name carries over to the components that ride on it and to its test value. */
export function editComponent(name: string, patch: Partial<Component>): void {
  const list = activeComponents();
  const renamed = patch.name !== undefined && patch.name !== name ? patch.name : null;
  setComponents(
    list.map((c) => {
      if (c.name === name) return dropEmpty({ ...c, ...patch });
      if (renamed && c.parent === name) return { ...c, parent: renamed };
      return c;
    }),
  );
  if (renamed) {
    const test = { ...useComponentsView.getState().test };
    if (name in test) {
      test[renamed] = test[name];
      delete test[name];
      useComponentsView.setState({ test });
    }
  }
}

/** Optional keys set to undefined are removed, so the file never gets a null or an empty key. */
function dropEmpty(c: Component): Component {
  const out = { ...c };
  for (const k of ['speed', 'parent', 'min', 'max'] as const) if (out[k] === undefined) delete out[k];
  return out;
}

export function addComponent(): Component {
  const list = activeComponents();
  const c: Component = { name: uniqueComponentName(list, 'Component'), parts: [], kind: 'rotate', pivotIn: [0, 0, 0], axis: [0, 0, 1], topic: '', scale: 1, offset: 0, units: 'deg' };
  setComponents([...list, c]);
  return c;
}

/** Removes a component; the ones that rode on it ride on its parent. */
export function removeComponent(name: string): void {
  const list = activeComponents();
  const gone = list.find((c) => c.name === name);
  if (!gone) return;
  setComponents(list.filter((c) => c !== gone).map((c) => (c.parent === name ? dropEmpty({ ...c, parent: gone.parent }) : c)));
  setTest(name, null);
}

export function setTest(name: string, value: number | null): void {
  const test = { ...useComponentsView.getState().test };
  if (value === null) delete test[name];
  else test[name] = value;
  useComponentsView.setState({ test });
}

/** The value a component shows now: its test value, else its robot value (both held inside its limits). */
export function valueNow(c: Component, values: Record<string, unknown>, test: Record<string, number>): ComponentValue {
  const t = test[c.name];
  if (t !== undefined) return clampComponentValue(c, t);
  return componentModelValue(c, componentInput(c, (topic) => values[topic]));
}

export function fmt(v: number, units: ComponentUnits): string {
  const digits = units === 'rad' || units === 'm' ? 3 : units === 'in' ? 2 : 1;
  const r = Math.round(v * 10 ** digits) / 10 ** digits + 0;
  return `${r.toFixed(digits)}${componentUnitText(units)}`;
}

export const plain = (v: number) => String(Math.round(v * 1000) / 1000);
