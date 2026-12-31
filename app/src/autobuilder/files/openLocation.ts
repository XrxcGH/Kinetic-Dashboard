// Opens a location in the editor, or starts a new project.
import { FILE_ALLIANCE_FLIP } from '../model';
import { AUTO_PROJECT_FILE, type KProject } from '@shared/protocol';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { seasonFieldPreset } from '../../field/presets';
import { getAppSetting } from '../../lib/appSettings';
import { isElectron, native } from '../../lib/ipc';
import { activeSeason, loadImportedSeasons } from '../../lib/season';
import { freshProject, parseLoaded, type LoadedText } from '../ioCore';
import { serializeProject } from '../modelSerialize';
import { fileKey, type StorageLocation } from '../store';
import { chooseFolder } from './chooseFolder';
import { errText, st, withBusy } from './steps';
import { hasUnsavedWork } from './fileText';
import { robotConnected } from './robotFiles';
import { backendFor, projectRootInfo, rememberLocation } from './storageLocation';
import { offerDrafts } from './drafts';
import { markAllRobotSame, refreshRobot } from './robotSync';

/** A new project following the app's field defaults (Settings > Project > Field and robot) and the active season's field. */
async function newProjectFromAppDefaults(): Promise<KProject> {
  const d = ((await getAppSetting<Record<string, unknown>>('fieldDefaults').catch(() => undefined)) ?? {}) as {
    preset?: unknown;
    frame?: unknown;
    robotW?: unknown;
    robotL?: unknown;
  };
  await loadImportedSeasons();
  return freshProject({
    preset: typeof d.preset === 'string' && d.preset ? d.preset : seasonFieldPreset(activeSeason().pack),
    frame: d.frame === 'ftc' || d.frame === 'pedro' ? d.frame : undefined,
    robotW: typeof d.robotW === 'number' ? d.robotW : undefined,
    robotL: typeof d.robotL === 'number' ? d.robotL : undefined,
  });
}

async function confirmDiscard(action: string): Promise<boolean> {
  if (!hasUnsavedWork(st())) return true;
  return askConfirm({
    title: 'Discard unsaved changes?',
    message: `Some files have changes that are not saved. ${action} replaces them.`,
    okLabel: 'Discard changes',
    danger: true,
  });
}

/** Loads every file of a location into the editor.  Returns false when canceled or failed. */
export async function openLocation(loc: StorageLocation, opts: { skipConfirm?: boolean; quiet?: boolean } = {}): Promise<boolean> {
  if (!opts.skipConfirm && !(await confirmDiscard('Opening another location'))) return false;
  const backend = backendFor(loc);
  if (!backend) {
    st().loadAll(loc, await newProjectFromAppDefaults(), null, []);
    rememberLocation(loc);
    return true;
  }
  const label = loc.kind === 'robot' ? 'the robot' : 'the folder';
  const ok = await withBusy(loc.kind === 'robot' ? 'Reading the robot…' : 'Opening…', `Could not open ${label}`, async () => {
    const rels = await backend.list();
    const texts: LoadedText[] = [];
    // A handful at a time: the robot serves files one by one.
    for (let i = 0; i < rels.length; i += 6) {
      const chunk = rels.slice(i, i + 6);
      const read = await Promise.all(chunk.map(async (rel) => ({ path: rel, text: await backend.read(rel) })));
      texts.push(...read);
    }
    const r = parseLoaded(texts, loc.kind === 'robot' ? 'robot' : 'project');
    const hashes: Record<string, string> = {};
    if (r.projectHash) hashes.project = r.projectHash;
    for (const e of r.entries) hashes[fileKey(e.kind, e.name)] = e.hash;
    let project = r.project;
    if (!project) {
      project = await newProjectFromAppDefaults();
      // files without a project file are not a new project: the robot runs them with its own flip
      if (r.entries.length) project = { ...project, allianceFlip: FILE_ALLIANCE_FLIP };
    }
    st().loadAll(
      loc,
      project,
      r.project ? r.projectSavedJson : null,
      r.entries.map((e) => ({ kind: e.kind, name: e.name, doc: e.doc, savedJson: e.savedJson, origin: e.origin })),
      { hashes, errors: r.errors },
    );
    if (r.errors.length) notify(`${r.errors.length === 1 ? 'One file' : `${r.errors.length} files`} could not be read. The file list shows why.`, 'warn');
    return true;
  });
  if (!ok) return false;
  rememberLocation(loc);
  if (loc.kind === 'robot') markAllRobotSame();
  else if (robotConnected()) void refreshRobot({ quiet: true });
  if (!opts.quiet) offerDrafts(loc);
  return true;
}

export async function openProjectFolder(): Promise<boolean> {
  const info = await projectRootInfo();
  if (!info) {
    notify('Choose your FTC project folder in Settings first, or open another folder.', 'warn');
    return false;
  }
  return openLocation({ kind: 'project', root: info.root });
}

export async function openOtherFolder(): Promise<boolean> {
  if (!isElectron) {
    notify('Folders can be opened in the Kinetic desktop app.', 'warn');
    return false;
  }
  const cur = st().location;
  const dir = await chooseFolder(cur.kind === 'project' ? cur.root : undefined).catch((e) => {
    notify(`Could not open the folder dialog: ${errText(e)}`, 'err');
    return null;
  });
  if (!dir) return false;
  return openLocation({ kind: 'project', root: dir });
}

export function openRobot(): Promise<boolean> {
  return openLocation({ kind: 'robot' });
}

/** First run: a new project (kinetic.project.json with the field's default no-go areas) saved in a folder. */
export async function createProjectAt(root: string): Promise<boolean> {
  if (!(await confirmDiscard('Creating a project'))) return false;
  // The settings may have arrived since the page looked, for example with a git pull: open them, never replace them.
  const there = await withBusy('Checking the folder…', 'Could not check the folder', () => native.autos.list(root));
  if (!there) return false;
  if (there.length) return openLocation({ kind: 'project', root }, { skipConfirm: true });
  const project = await newProjectFromAppDefaults();
  const text = serializeProject(project);
  const ok = await withBusy('Creating the project…', 'Could not create the project', async () => {
    const entry = await native.autos.write(root, AUTO_PROJECT_FILE, text);
    st().loadAll({ kind: 'project', root }, project, text, [], { hashes: { project: entry.hash } });
    return true;
  });
  if (!ok) return false;
  rememberLocation({ kind: 'project', root });
  notify('Created the Auto Builder project. Add a path to start.', 'ok');
  return true;
}

/** First run without a location: an unsaved project in the editor (Save asks where to put it). */
export async function startUnsaved(): Promise<void> {
  if (!(await confirmDiscard('Starting a new project'))) return;
  st().loadAll({ kind: 'none' }, await newProjectFromAppDefaults(), null, []);
  rememberLocation({ kind: 'none' });
}
