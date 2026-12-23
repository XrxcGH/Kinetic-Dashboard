// Layout files and the robot's copy: start a new layout, save a copy as a JSON file, open one (a Kinetic or an Elastic
// layout), open the robot project's own layout (item 9 S17b), and download or upload the layout stored on the robot
// (GET /api/layout, {t:'layoutPut'}).
import type { DashboardLayout } from './types';
import { exportLayoutJson, listLayouts, newLayout, parseLayoutJson, replaceLayout, setLocked, uid, useLayout, validateLayout } from './layoutStore';
import { elasticToKinetic, isElasticLayout, type ElasticImport } from './elastic';
import { widgetDef } from './registry';
import { PROJECT_LAYOUT_PATH } from './projectLayout';
import { freeLayoutName, layoutNameProblem, NEW_LAYOUT_NAME } from './layoutRev';
import { noteLayoutFrom } from './widgetFactory';
import { askConfirm, askText } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { listText, plural } from '../lib/text';
import { fileStamp, openTextFile, saveTextFile } from '../lib/files';
import { robotFiles } from '../robot/files';
import { isElectron, native } from '../lib/ipc';
import { joinPath } from '../lib/paths';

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
    const data = parseLayoutJson(f.text);
    if (isElasticLayout(data)) {
      await openElasticLayout(data);
      return;
    }
    const layout = validateLayout(data);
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

/**
 * The Kinetic layout for parsed layout JSON that is an Elastic layout (item 12 plan S9), with today's widget defaults
 * and app ids; null for any other file.  File > Open, File > Import tabs, and Settings > Layouts all read Elastic
 * layouts through this.
 */
export function elasticImport(data: unknown): ElasticImport | null {
  return isElasticLayout(data) ? elasticToKinetic(data, { makeId: uid, defaults: (type) => widgetDef(type)?.defaultConfig() }) : null;
}

/**
 * An Elastic layout (elastic-layout.json, item 12 plan S9) opened with File > Open from a file: its widgets become
 * Kinetic widgets on the same topics, and the types Kinetic has no widget for yet become placeholder cards.  Asks
 * first; the layout opens unlocked so the placeholders can be replaced.
 */
async function openElasticLayout(data: unknown) {
  const imp = elasticImport(data)!;
  const layout = validateLayout(imp.layout);
  const all = [...new Set(imp.placeholders.map((p) => `"${p.type}"`))];
  const types = all.length > 6 ? [...all.slice(0, 5), `${all.length - 5} other types`] : all;
  const ok = await askConfirm({
    title: 'Open this Elastic layout?',
    message: shortcutLabel(
      `It has ${plural(layout.tabs.length, 'tab')} (${listText(layout.tabs.map((t) => t.name))}). ` +
        (types.length
          ? `Kinetic has no widget yet for ${listText(types)}, so ${imp.placeholders.length === 1 ? 'that card stays as a placeholder' : 'those cards stay as placeholders'} that keep their topics. `
          : '') +
        'It replaces the tabs you have now. Ctrl+Z undoes it.',
    ),
    okLabel: 'Replace my tabs',
  });
  if (!ok) return;
  replaceLayout(layout);
  setLocked(false);
  noteLayoutFrom('file');
  notify('Elastic layout opened.', 'ok');
}

// ------------------------------------------------------------------------------------------------ project layout

/**
 * The layout a robot project keeps in TeamCode/src/main/assets/kinetic/layout.json, validated but not yet fitted
 * (replaceLayout applies today's minimum sizes and says when widgets were enlarged).  null in a plain browser, with no
 * folder, or when the project has no such file; throws when the file is not a Kinetic layout.
 */
export async function readProjectLayout(dir: string): Promise<DashboardLayout | null> {
  if (!dir || !isElectron) return null;
  const path = joinPath(dir, PROJECT_LAYOUT_PATH);
  if (!(await native.fs.exists(path))) return null;
  return validateLayout(parseLayoutJson(await native.fs.readText(path)));
}

/**
 * Asks, then replaces the tabs with the project's layout (Ctrl+Z undoes it).  `layout` is the copy already read (read
 * again when absent).  Returns true when the layout was replaced.
 */
export async function openProjectLayout(dir: string, layout?: DashboardLayout | null): Promise<boolean> {
  try {
    const next = layout ?? (await readProjectLayout(dir));
    if (!next) throw new Error(`This project has no ${PROJECT_LAYOUT_PATH}.`);
    const ok = await askConfirm({
      title: "Use this project's dashboard layout?",
      message: shortcutLabel(
        `It has ${plural(next.tabs.length, 'tab')} (${listText(next.tabs.map((t) => t.name))}). It replaces the tabs you have now. Ctrl+Z undoes it.`,
      ),
      okLabel: 'Replace my tabs',
    });
    if (!ok) return false;
    replaceLayout(next);
    // Like a layout from a file: the side panel closes, and the setup prompts wait until the layout is edited.
    noteLayoutFrom('file');
    notify("Now showing the project's dashboard layout.", 'ok');
    return true;
  } catch (e) {
    notifyError("Could not open the project's layout", e);
    return false;
  }
}

// ------------------------------------------------------------------------------------------------ robot layout

export async function fetchRobotLayout(): Promise<DashboardLayout> {
  let res: Response;
  try {
    res = await robotFiles().getLayout({ cache: 'no-store' });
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
    const r = await robotFiles().putLayout(layout);
    if (!r.ok) throw new Error(r.error || 'The robot refused the layout.');
    notify(shortcutLabel('Layout uploaded to the robot. Other laptops can download it with Ctrl+D.'), 'ok');
  } catch (e) {
    notifyError('Could not upload the layout to the robot', e);
  }
}
