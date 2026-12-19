// Layout files and the robot's copy: start a new layout, save a copy as a JSON file, open one, and download or upload
// the layout stored on the robot (GET /api/layout, {t:'layoutPut'}).
import type { DashboardLayout } from './types';
import { exportLayoutJson, listLayouts, newLayout, parseLayoutJson, replaceLayout, useLayout, validateLayout } from './layoutStore';
import { freeLayoutName, layoutNameProblem, NEW_LAYOUT_NAME } from './layoutRev';
import { noteLayoutFrom } from './widgetFactory';
import { askConfirm, askText } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { plural } from '../lib/text';
import { fileStamp, openTextFile, saveTextFile } from '../lib/files';
import { robotHttpUrl, useRobot } from '../robot/store';

/**
 * File > New layout… (Ctrl+N): asks for a name ("New layout", or "New layout 2" and so on when it is taken), then starts
 * a blank layout under it (layoutStore.newLayout).  The current layout is saved and stays in Settings > Layouts.
 */
export async function promptNewLayout() {
  try {
    const taken = (await listLayouts()).map((e) => e.name);
    taken.push(useLayout.getState().name);
    const name = await askText({
      title: 'New layout',
      label: 'Layout name',
      initial: freeLayoutName(NEW_LAYOUT_NAME, taken),
      okLabel: 'Create layout',
      validate: (v) => layoutNameProblem(v, taken),
    });
    if (name) await newLayout(name.trim());
  } catch (e) {
    notifyError('Could not start a new layout', e);
  }
}

export async function exportLayoutFile() {
  try {
    const path = await saveTextFile(`kinetic-layout-${fileStamp()}.json`, exportLayoutJson(), [{ name: 'Layout JSON', extensions: ['json'] }], 'application/json');
    if (path) notify(path === 'download' ? 'Layout downloaded.' : `Layout exported to ${path}.`, 'ok');
  } catch (e) {
    notifyError('Export failed', e);
  }
}

export async function openLayoutFile() {
  try {
    const f = await openTextFile([{ name: 'Layout JSON', extensions: ['json'] }]);
    if (!f) return;
    const layout = validateLayout(parseLayoutJson(f.text));
    const ok = await askConfirm({
      title: 'Open this layout?',
      message: shortcutLabel(
        `It has ${plural(layout.tabs.length, 'tab')} (${layout.tabs.map((t) => t.name).join(', ')}). It replaces the tabs you have now. Ctrl+Z undoes it.`,
      ),
      okLabel: 'Replace my tabs',
    });
    if (ok) {
      replaceLayout(layout);
      // The side panel closes, and the setup prompts wait until the layout is edited.
      noteLayoutFrom('file');
      notify('Layout opened.', 'ok');
    }
  } catch (e) {
    notifyError('Could not open the layout', e);
  }
}

// ------------------------------------------------------------------------------------------------ robot layout

export async function fetchRobotLayout(): Promise<DashboardLayout> {
  let res: Response;
  try {
    res = await fetch(robotHttpUrl('/api/layout'), { cache: 'no-store' });
  } catch {
    // The browser's own text here is "Failed to fetch".
    throw new Error('Could not reach the robot to ask for its layout.');
  }
  if (res.status === 404) throw new Error('No layout is stored on the robot yet. Use "Upload to robot" in the File menu first.');
  if (!res.ok) throw new Error(`The robot answered ${res.status} ${res.statusText}.`);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new Error('The robot sent a layout this version of Kinetic cannot read.');
  }
  return validateLayout(data);
}

export async function saveLayoutToRobot() {
  const layout = useLayout.getState().layout;
  try {
    const r = await useRobot.getState().request({ t: 'layoutPut', layout });
    if (!r.ok) throw new Error(r.error || 'The robot refused the layout.');
    notify(shortcutLabel('Layout uploaded to the robot. Other laptops can download it with Ctrl+D.'), 'ok');
  } catch (e) {
    notifyError('Could not upload the layout to the robot', e);
  }
}
