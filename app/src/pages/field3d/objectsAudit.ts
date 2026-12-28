// The UI audit's states of the Objects panel (only while the audit runs).
import { OBJECT_PALETTE, useObjectStore, type ObjectEntry } from '../../field/3d/objectStore';
import { fittingTopics, type ObjectIconName } from '../../field/3d/objectTypes';
import type { PieceElement } from '../../field/3d/extraObjects';
import { activeSeason } from '../../lib/season';
import { useRobot } from '../../robot/store';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import { OBJECTS_TEXT } from './objectsText';
import { defaultObjectColor, elementsOf } from './objectsScene';

/** The Objects state names, in order. */
export const OBJECT_AUDIT_STATES = ['Objects: empty list', 'Objects: robot, ghost, and trajectory', 'Objects: help open', 'Objects: Clear all confirmation'] as const;

export interface ObjectAuditHooks {
  showDemo(): Promise<void>;
  allLayers(): void;
  setHelp(open: boolean): void;
  closeEditor(): void;
  scrollTo(part: 'panel' | 'help'): void;
}

/** A list over the demo robot from the topics the robot has now: a robot, a ghost, and a trajectory (made-up names when it has none). */
export function auditObjectList(topics: Parameters<typeof fittingTopics>[1], values: Parameters<typeof fittingTopics>[2]): ObjectEntry[] {
  const poses = fittingTopics('robot', topics, values);
  const paths = fittingTopics('trajectory', topics, values);
  const robot = poses[0] ?? 'Field/Robot';
  // the ghost on another pose where the robot has one (a pose that only repeats the main one would hide under it)
  const same = (t: string) => JSON.stringify(values[t]) === JSON.stringify(values[robot]);
  const ghost = poses.find((t) => t !== robot && !same(t)) ?? poses.find((t) => t !== robot) ?? robot;
  const path = paths[0] ?? 'Field/Auto';
  return [
    { id: 'obj-1', type: 'robot', topic: robot, label: 'Robot copy', color: OBJECT_PALETTE[0].hex, icon: 'robot', visible: true, robotId: null },
    { id: 'obj-2', type: 'ghost', topic: ghost, label: 'Ghost pose', color: OBJECT_PALETTE[1].hex, icon: 'box', visible: true, robotId: null },
    { id: 'obj-3', type: 'trajectory', topic: path, label: 'Planned path', color: OBJECT_PALETTE[2].hex, icon: 'route', visible: true, robotId: null },
  ];
}

/** Cancels Clear all's confirmation when it is open (a later state reads as before). */
function closeClearConfirm() {
  for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
    if (!d.textContent?.includes(OBJECTS_TEXT.clearTitle)) continue;
    const cancel = [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel');
    cancel?.click();
  }
}

/** Registers the Objects states (a no-op outside the audit), after the view's and the other panels'. Returns the unregister. */
export function addObjectAuditStates(h: ObjectAuditHooks): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (list: 'empty' | 'three', help: boolean) => {
    closeClearConfirm();
    await h.showDemo();
    h.allLayers();
    h.closeEditor();
    const st = useRobot.getState();
    useObjectStore.getState().replace(list === 'empty' ? [] : auditObjectList(st.topics, st.values));
    document.querySelector<HTMLButtonElement>('[data-f3-reset]')?.click();
    h.setHelp(help);
    await frames();
    h.scrollTo(help ? 'help' : 'panel');
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: OBJECT_AUDIT_STATES[0], enter: () => prepare('empty', false) },
    { name: OBJECT_AUDIT_STATES[1], enter: () => prepare('three', false) },
    { name: OBJECT_AUDIT_STATES[2], enter: () => prepare('three', true) },
    {
      name: OBJECT_AUDIT_STATES[3],
      enter: async () => {
        await prepare('three', false);
        document.querySelector<HTMLButtonElement>('[data-obj-clear]')?.click();
        await frames();
      },
    },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s26-objects', states);
  });
  return () => {
    gone = true;
    off?.();
    closeClearConfirm();
  };
}

// ------------------------------------------------------------------------------------------------ UI audit states

/** The audit state names of the extraObjects.ts types, in order (after the list's own states). */
export const EXTRA_OBJECT_AUDIT_STATES = ['Objects: game pieces, 3D trajectory, and more', 'Objects: game piece settings'] as const;

interface ExtraObjectAuditHooks extends ObjectAuditHooks {
  openEditor(objectId: string | null): void;
  scrollToEditor(): void;
}

/** One object of each extraObjects.ts type, on the robot's topics where one fits by name, else made-up names (the season's first piece). */
export function auditExtraObjectList(topics: Parameters<typeof fittingTopics>[1], elements: readonly PieceElement[]): ObjectEntry[] {
  const names = Object.keys(topics).sort();
  const named = (re: RegExp, fallback: string) => names.find((n) => re.test(n)) ?? fallback;
  const pieceId = elements[0]?.id ?? 'piece';
  const pieces = named(/(^|\/)Pieces\//i, `Field/Pieces/${pieceId}`);
  const pose = fittingTopics('robot', topics, {})[0] ?? 'Field/Robot';
  const row = (n: number, type: string, topic: string, label: string, icon: ObjectIconName): ObjectEntry => ({
    id: `obj-${n}`,
    type,
    topic,
    label,
    color: type === 'gamePieces' ? defaultObjectColor(type, topic) ?? OBJECT_PALETTE[6].hex : OBJECT_PALETTE[(n - 1) % OBJECT_PALETTE.length].hex,
    icon,
    visible: true,
    robotId: null,
  });
  return [
    row(1, 'gamePieces', pieces, 'Pieces', 'record'),
    row(2, 'trajectory3d', named(/(^|\/)Shots\//i, 'Field/Shots/Shot'), 'Shot path', 'rocket'),
    row(3, 'visionTargets', named(/\/tags$/i, 'Camera/tags'), 'Camera lines', 'camera'),
    row(4, 'aprilTags', 'Field/Tags', 'Moving tags', 'grid'),
    row(5, 'heatmap', pose, 'Where it drove', 'chart'),
    row(6, 'axes', pose, 'Robot axes', 'globe'),
  ];
}

/** Registers the extraObjects.ts states (a no-op outside the audit), after the list's own. Returns the unregister. */
export function addExtraObjectAuditStates(h: ExtraObjectAuditHooks): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (editor: boolean) => {
    closeClearConfirm();
    await h.showDemo();
    h.allLayers();
    h.openEditor(null);
    useObjectStore.getState().replace(auditExtraObjectList(useRobot.getState().topics, elementsOf(activeSeason().pack)));
    document.querySelector<HTMLButtonElement>('[data-f3-reset]')?.click();
    h.setHelp(false);
    await frames();
    if (editor) {
      h.openEditor('obj-1');
      await frames();
      h.scrollToEditor();
    } else h.scrollTo('panel');
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: EXTRA_OBJECT_AUDIT_STATES[0], enter: () => prepare(false) },
    { name: EXTRA_OBJECT_AUDIT_STATES[1], enter: () => prepare(true) },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s27-objects', states);
  });
  return () => {
    gone = true;
    off?.();
  };
}
