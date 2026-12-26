// The robot-library notice, one message at a time:
//   - a connected robot whose library can keep driving after the laptop gamepad's connection ends (robot/competition.ts
//     holdsLastValues): what can happen and what to do.  It comes back at the next connection until the person closes it,
//     which is remembered per robot and library version.
//   - else, after an app update, when the robot's code or the project has an older library.
import { useEffect, useRef } from 'react';
import { native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { useProjectDir } from '../../lib/appSettings';
import { readJSON, writeJSON } from '../../lib/storage';
import { dismissToast, notify } from '../../components/toast';
import { holdsLastValues, lastValuesText } from '../../robot/competition';
import { useRobot } from '../../robot/store';
import { compareLibrary, updateLibraryInProject } from './libraryCheck';

/** JSON string[]: the robots and library versions whose laptop gamepad notice the person closed, newest first. */
const CLOSED_KEY = 'kinetic.gamepadNoticeClosed';
const CLOSED_MAX = 20;

function closedNotices(): string[] {
  const v = readJSON<unknown>(CLOSED_KEY, []);
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
}

export function useLibraryNotice(updated: boolean) {
  const hello = useRobot((s) => s.hello);
  const live = useRobot((s) => s.source === 'live' && s.status === 'connected');
  const [projectDir] = useProjectDir();
  const told = useRef(new Set<string>());
  const up = useRef<{ id: number; text: string; gamepad: boolean } | null>(null);
  useEffect(() => {
    const old = holdsLastValues(hello);
    // A lost connection leaves the gamepad notice up: that is when it is needed.
    if (!live && (old || up.current?.gamepad)) return;
    const show = (text: string, gamepad: boolean, opts: Parameters<typeof notify>[2]) => {
      if (up.current && up.current.text !== text) dismissToast(up.current.id);
      up.current = { id: notify(text, 'warn', opts), text, gamepad };
    };
    if (!old && up.current?.gamepad) {
      dismissToast(up.current.id);
      up.current = null;
    }
    if (!old && !updated) return;
    let alive = true;
    void (async () => {
      const v = await native.update.libraryVersions(projectDir || undefined).catch(() => null);
      if (!alive) return;
      const c = compareLibrary(v?.bundled ?? null, v?.project ?? null, hello, v?.differs);
      const update = { label: 'Update Kinetic in this project', onClick: () => void updateLibraryInProject(projectDir) };
      const open = { label: 'Open Code & Deploy', onClick: () => navigate('code') };
      if (old) {
        const key = `${hello?.robot?.name ?? ''} ${old}`;
        if (closedNotices().includes(key)) return;
        const ready = !!c.bundled && !!c.project && !c.projectOutdated;
        const how = !projectDir
          ? 'To update the library, choose your project folder on Code & Deploy.'
          : ready
            ? 'Your project already has the new library: build and deploy it.'
            : 'Update the library in your project, then build and deploy.';
        show(`${lastValuesText(old)} ${how}`, true, {
          title: 'Update the robot library',
          action: projectDir && !ready ? update : open,
          onClose: () => writeJSON(CLOSED_KEY, [key, ...closedNotices().filter((k) => k !== key)].slice(0, CLOSED_MAX)),
        });
        return;
      }
      if (!c.message || told.current.has(c.message)) return;
      told.current.add(c.message);
      show(c.message, false, { title: 'Robot library', action: projectDir && c.projectOutdated ? update : !projectDir ? open : undefined, timeoutMs: 15000 });
    })();
    return () => {
      alive = false;
    };
  }, [updated, hello, live, projectDir]);
}
