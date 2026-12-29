// New, renamed, and saved-as layouts, and the names they can have.
import type { DashboardLayout } from './types';
import { ipcErrorText } from '../lib/ipc';
import { OPMODE_PICK_KEY, readLS, writeLS } from '../lib/storage';
import { blankLayout, layoutNameProblem, newLayoutRecord } from './layoutRev';
import { changedInOtherWindow, deleteLayout, listLayouts, readLayout, readLayoutAutoRecord, uid, writeLayout, writeLayoutAutoRecord } from './layoutPersistence';
import { get, LS_CURRENT, set } from './layoutState';
import { keepUnsaved, saveNow, scheduleSave, stopSaveTimer, switchLayout } from './layoutSaving';
import { setLocked } from './layoutLock';
import { withNewIds } from './layoutParts';

/**
 * File > New layout…: stores a blank layout named `name` (one empty tab, FIRST_TAB_NAME) and opens it unlocked, set up
 * from blank, so with Show grid on Automatic the faint grid shows until its first lock (layoutRev.newLayoutRecord).
 * Like every layout switch, the current layout is saved first and stays in Settings > Layouts, and the new one starts
 * a fresh undo history.  Its record keeps the robot features the current layout knows, as Clear layout… does, so no
 * "Cards for this robot" note comes for them.  `name` must be free (layoutRev.layoutNameProblem).
 */
export async function newLayout(name: string): Promise<boolean> {
  if (get().dirty) await saveNow(true);
  await writeLayout(name, blankLayout(uid('tab')));
  writeLayoutAutoRecord(name, newLayoutRecord(readLayoutAutoRecord(get().name)?.features));
  if (!(await switchLayout(name, `Started the new layout "${name}".`))) return false;
  setLocked(false);
  return true;
}

/** The names a new or renamed layout cannot have without replacing one; `except`: the layout that is renamed. */
export async function takenLayoutNames(except?: string): Promise<string[]> {
  const names = (await listLayouts()).map((e) => e.name);
  const { name } = get();
  // The open layout may not be stored yet.
  if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
  return names.filter((n) => n !== except);
}

/** Saves the open layout as `name` and goes on with that one.  A layout that has the name is replaced: ask first. */
export async function saveLayoutAs(name: string): Promise<void> {
  const over = name !== get().name;
  writeLS(LS_CURRENT, name);
  set({ name });
  if (over) ownCards();
  await saveNow(false, over);
}

/** The copy gets card ids of its own, and with them its own OpMode picks, which start as they are in the original. */
function ownCards() {
  const s = get();
  const ids = new Map<string, string>();
  const own = (l: DashboardLayout) => withNewIds(l, ids);
  set({
    layout: own(s.layout),
    undoStack: s.undoStack.map(own),
    redoStack: s.redoStack.map(own),
    activeTabId: ids.get(s.activeTabId) ?? s.activeTabId,
    selection: s.selection.map((id) => ids.get(id) ?? id),
  });
  for (const [from, to] of ids) {
    const pick = readLS(OPMODE_PICK_KEY + from);
    if (pick != null) writeLS(OPMODE_PICK_KEY + to, pick);
  }
}

/** Why a rename failed.  The messages about a file that is in use speak of reading or deleting it, not of a rename. */
export function renameFailedText(name: string, e: unknown): string {
  const why = ipcErrorText(e);
  if (!/another program is using it/.test(why)) return why;
  return `"${name}" keeps its name, because another program is using its file, or access is denied. Close any program that has ${name}.json open, then rename the layout again.`;
}

/** Renames a layout.  Throws, with nothing changed, when another layout has the name (also in other capitals). */
export async function renameLayout(oldName: string, newName: string): Promise<void> {
  const problem = layoutNameProblem(newName, await takenLayoutNames(oldName));
  if (problem) throw new Error(problem);
  // Before the first load the store's layout is still the empty one (renameOldDefault runs then), so it is read.
  const shown = oldName === get().name && get().loaded;
  const layout = shown ? get().layout : await readLayout(oldName);
  if (!layout) throw new Error(`Layout "${oldName}" could not be read.`);
  // A rename deletes the old one, and with it what the other window saved.
  if (shown && changedInOtherWindow(oldName)) throw new Error(`Another window changed the layout "${oldName}". Save yours under another name instead, or reload this page.`);
  // A save that waits would write the old file again.
  if (shown) stopSaveTimer();
  // The generated-layout record follows the layout (deleteLayout removes the old one).
  const auto = readLayoutAutoRecord(oldName);
  try {
    if (oldName.toLowerCase() === newName.toLowerCase()) {
      // A change of case only: on Windows and macOS both names are the same file, so writing first and then deleting
      // the old name would delete the layout.  Delete first; the layout is in memory.
      await deleteLayout(oldName);
      try {
        await writeLayout(newName, layout);
      } catch (e) {
        // The old file is gone.
        const kept = keepUnsaved(oldName, layout);
        if (auto) writeLayoutAutoRecord(oldName, auto);
        if (shown) set({ dirty: true, saveFailed: true, notKept: !kept });
        throw e;
      }
    } else {
      await writeLayout(newName, layout);
      try {
        await deleteLayout(oldName);
      } catch (e) {
        // The old file stays, so the new one goes: never two copies of one layout.
        await deleteLayout(newName).catch(() => {});
        throw e;
      }
    }
  } catch (e) {
    if (shown && get().dirty) scheduleSave();
    throw e;
  }
  if (auto) writeLayoutAutoRecord(newName, auto);
  if (get().name === oldName) {
    writeLS(LS_CURRENT, newName);
    set({ name: newName });
    if (shown && get().dirty) scheduleSave();
  }
}

export async function readNamedLayout(name: string): Promise<DashboardLayout | null> {
  return name === get().name ? get().layout : readLayout(name);
}
