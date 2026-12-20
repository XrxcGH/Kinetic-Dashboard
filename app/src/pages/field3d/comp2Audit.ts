// UI audit states of lane r3-comp2 (amendment R02, R03, and R01's K12-03 limit tint; the View cone switch): the demo
// robot with the View cone on, and the Components list with a component held at a limit (tinted in the view, and the
// words "At its highest value" in the list). Registered by ViewToolbar.tsx once the view has started, after the
// panels' states, through `addField3dAuditStates` (auditStates.ts never changes for them). Only made-up values: the
// demo robot's components for this page visit and a Test value, nothing saved. A no-op outside the audit.
import { setViewCone, getViewCone } from '../../field/3d/poiObjects';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import { activeComponents, useComponentsView } from './ComponentsPanel';

/** The audit state names, in order. */
export const COMP2_AUDIT_STATES = ['View cone: on', 'Components: at a limit'] as const;

const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 40));
}

/** Shows the demo robot (the box first when a model is shown), by its buttons on the Robot model card. */
async function showDemo(): Promise<void> {
  if (useComponentsView.getState().owner === 'demo') return;
  const press = async (sel: string) => {
    await until(() => !!document.querySelector<HTMLButtonElement>(`${sel}:not(:disabled)`));
    document.querySelector<HTMLButtonElement>(`${sel}:not(:disabled)`)?.click();
  };
  if (!document.querySelector('[data-f3-use-demo]')) await press('[data-f3-use-box]');
  await press('[data-f3-use-demo]');
  await until(() => useComponentsView.getState().owner === 'demo');
}

/** Registers the states (after two frames, so they list after the panels'). Returns the unregister. */
export function addComp2AuditStates(): () => void {
  let first: { cone: boolean; demo: ReturnType<typeof activeComponents> } | null = null;
  const prepare = async (cone: boolean, limit: boolean) => {
    // a dialog an earlier state left open is cancelled first
    for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => ['Cancel', 'Done'].includes(b.textContent?.trim() ?? ''))?.click();
    }
    await showDemo();
    await frames();
    first ??= { cone: getViewCone(), demo: useComponentsView.getState().demo };
    const demo = first.demo;
    const c = demo[0];
    if (c) {
      const list = limit ? [{ ...c, max: 30 }, ...demo.slice(1)] : demo;
      useComponentsView.setState({ demo: list, test: { [c.name]: limit ? 45 : 35 } });
    }
    setViewCone(cone);
    await frames();
    if (limit) document.querySelector<HTMLElement>('[data-cmp-limit]')?.scrollIntoView({ block: 'nearest' });
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: COMP2_AUDIT_STATES[0], enter: () => prepare(true, false) },
    { name: COMP2_AUDIT_STATES[1], enter: () => prepare(false, true) },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  void frames().then(() => {
    if (!gone) off = addField3dAuditStates('r3-comp2', states);
  });
  return () => {
    gone = true;
    off?.();
    if (first) {
      setViewCone(first.cone);
      useComponentsView.setState({ demo: first.demo, test: {} });
    }
  };
}
