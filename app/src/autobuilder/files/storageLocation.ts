// Where the Auto Builder's files are: a project folder (the autos.* IPC), another chosen folder, or the robot.  How each
// one lists, reads, writes, and removes files, and which one was open last.
import { create } from 'zustand';
import { notify } from '../../components/toast';
import { getAppSetting } from '../../lib/appSettings';
import { isElectron, native } from '../../lib/ipc';
import { nameOf } from '../sendCheck';
import { sameButCapitals } from '../model';
import type { StorageLocation } from '../store';
import { robotDelete, robotList, robotRead, robotWrite } from './robotFiles';

/** Shell flags: started = the user opened or started something this session (the first-run screen is done). */
export const useShell = create<{ started: boolean }>(() => ({ started: false }));

const LAST_LOCATION_KEY = 'kinetic.autoBuilder.location';

export function locationLabel(loc: StorageLocation): string {
  if (loc.kind === 'robot') return 'Robot';
  if (loc.kind === 'project') return loc.root;
  return 'Not saved yet';
}

export interface Backend {
  list(): Promise<string[]>;
  read(rel: string): Promise<string>;
  /** Returns the hash of the stored bytes. */
  write(rel: string, text: string): Promise<string>;
  remove(rel: string): Promise<void>;
  /** Changes a name by its capitals alone in one step; missing = the location cannot. */
  rename?(from: string, to: string): Promise<string>;
}

export function backendFor(loc: StorageLocation): Backend | null {
  if (loc.kind === 'project') {
    const root = loc.root;
    return {
      list: async () => (await native.autos.list(root)).map((f) => f.path),
      read: (rel) => native.autos.read(root, rel),
      write: async (rel, text) => (await native.autos.write(root, rel, text)).hash,
      remove: (rel) => native.autos.remove(root, rel),
      rename: async (from, to) => (await native.autos.rename(root, from, to)).hash,
    };
  }
  if (loc.kind === 'robot') {
    return {
      list: async () => (await robotList()).files.map((f) => f.path),
      read: robotRead,
      write: async (rel, text) => (await robotWrite(rel, text)).hash,
      remove: async (rel) => {
        // The robot's storage ignores capitals, so this delete would take the other file.
        const { files } = await robotList();
        const me = files.find((f) => f.path === rel);
        const other = files.find((f) => f.sdcard && sameButCapitals(f.path, rel));
        if (other && (!me || (me.apk && !other.apk))) throw new Error(`The robot has “${nameOf(other.path)}”, which differs from “${nameOf(rel)}” only by capitals. Open the robot’s files again`);
        const r = await robotDelete(rel);
        if (r.apkCopy) notify(`${rel} is also built into the robot app, so that copy stays until the next deploy.`, 'info');
      },
    };
  }
  return null;
}

export function rememberLocation(loc: StorageLocation) {
  useShell.setState({ started: true });
  try {
    if (loc.kind === 'none') localStorage.removeItem(LAST_LOCATION_KEY);
    else localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify(loc));
  } catch {
    /* storage blocked: nothing to remember */
  }
}

export function lastLocation(): StorageLocation | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_LOCATION_KEY) || 'null');
    if (v && v.kind === 'robot') return { kind: 'robot' };
    if (v && v.kind === 'project' && typeof v.root === 'string' && v.root) return { kind: 'project', root: v.root };
  } catch {
    /* ignore */
  }
  return null;
}

/** The project folder's assets/kinetic folder (Settings > Project folder), or null when no project folder is set. */
export async function projectRootInfo(): Promise<{ root: string; exists: boolean; projectDir: string } | null> {
  if (!isElectron) return null;
  const dir = await getAppSetting<string>('projectDir');
  if (!dir) return null;
  try {
    const info = await native.autos.projectRoot(dir);
    return { root: info.root, exists: info.exists, projectDir: dir };
  } catch {
    return null;
  }
}
