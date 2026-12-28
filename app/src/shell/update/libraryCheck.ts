// Robot library compatibility after an app update: the app ships a robot library (KineticCore.VERSION); the robot's
// code and the project on this laptop may hold an older copy.  Kinetic only tells the user and offers the existing
// "install into project" step; it never changes a project by itself.
import { createElement, useEffect, useState } from 'react';
import type { LibraryVersions } from '@shared/ipc';
import type { HelloMsg } from '@shared/protocol';
import { LIB_BACKUP_DIR, LIB_GRADLE, LIB_JAVA_PATH } from '@shared/names';
import { plural } from '@shared/plural';
import { compareVersions, extractVersion } from '@shared/semver';
import { native } from '../../lib/ipc';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';

export interface LibraryCompare {
  bundled: string | null;
  project: string | null;
  robot: string | null;
  /** The sentence to show, or null when nothing is older than the bundled library. */
  message: string | null;
  /** The project's copy is older, not whole, or missing while the robot's is older, so "Update Kinetic in this project" helps. */
  projectOutdated: boolean;
  /** The project's copy has this version, but some of its files are missing or different. */
  projectMixed: boolean;
}

/** "A.java, B.java, and 4 more", with at most `max` names. */
const firstFiles = (files: string[], max: number) => (files.length > max ? `${files.slice(0, max).join(', ')}, and ${files.length - max} more` : files.join(', '));

/** Compares the bundled library with the robot's (hello.server "kinetic-robot/1.0.0") and the project's copy. */
export function compareLibrary(bundled: string | null, project: string | null, hello: HelloMsg | null, differs: string[] = []): LibraryCompare {
  const robot = extractVersion(hello?.server ?? null);
  const older = (v: string | null) => !!bundled && !!v && compareVersions(v, bundled) < 0;
  // Updating the project helps when its copy is older, or when the robot's is older and the project's is unknown.
  const projectMixed = differs.length > 0;
  const projectOutdated = older(project) || projectMixed || (older(robot) && project == null);
  let message: string | null = null;
  if (older(robot)) {
    message = `Your robot code has Kinetic ${robot}; this app ships ${bundled}.`;
    if (!projectOutdated && project) message += ' The project already has it: build and deploy to put it on the robot.';
  } else if (older(project)) message = `Your project has Kinetic ${project}; this app ships ${bundled}.`;
  if (projectMixed) {

    const mixed = `${plural(differs.length, 'file')} of Kinetic in the project ${differs.length === 1 ? 'is' : 'are'} missing or not the same as in Kinetic ${bundled}: ${firstFiles(differs, 3)}. Updating replaces them, also changes your team made on purpose, and keeps a copy of the old files.`;
    message = message ? `${message} ${mixed}` : mixed;
  }
  return { bundled, project, robot, message, projectOutdated, projectMixed };
}

/** The bundled and this project's library versions, read again when `refresh` changes; undefined until read, null when unreadable. */
export function useLibraryVersions(projectDir: string, refresh: unknown): LibraryVersions | null | undefined {
  const [read, setRead] = useState<{ dir: string; v: LibraryVersions | null }>();
  useEffect(() => {
    let alive = true;
    native.update
      .libraryVersions(projectDir || undefined)
      .then((v) => alive && setRead({ dir: projectDir, v }))
      .catch(() => alive && setRead({ dir: projectDir, v: null }));
    return () => {
      alive = false;
    };
  }, [projectDir, refresh]);
  return read?.dir === projectDir ? read.v : undefined;
}

/** The "Update Kinetic in this project" action: asks first, then runs the same install as Code & Deploy. */
export async function updateLibraryInProject(projectDir: string): Promise<boolean> {
  const v = await native.update.libraryVersions(projectDir).catch(() => null);
  const old = v?.replaces?.map((f) => f.replace(`${LIB_JAVA_PATH}/`, '').replace(/^TeamCode\//, ''));
  // Without a list (the files could not be read), it still says that changes are replaced.
  const what = old ? `${plural(old.length, 'file')} will be replaced: ${firstFiles(old, 5)}` : 'The files of the older copy will be replaced';
  const it = old?.length === 1 ? ['it', 'file'] : ['them', 'files'];
  const replaced =
    old?.length === 0 ? '' : ` ${what}. Any change your team made in ${it[0]} is replaced, too. Kinetic first puts a copy of the old ${it[1]} in the project's ${LIB_BACKUP_DIR} folder.`;
  // As the install does it (electron/ipc/project.ts gradleEdit).
  const applied = await native.project.info(projectDir).then((i) => i.hasKineticGradle).catch(() => true);
  const outside = applied ? 'Your code outside com/kinetic is not touched.' : `It also adds the line that applies ${LIB_GRADLE} to the end of the build file in TeamCode. Your other code outside com/kinetic is not touched.`;
  const text = `Copies this app's robot library into ${projectDir} (TeamCode/src/main/java/com/kinetic and TeamCode/kinetic.gradle).${replaced} ${outside} Build and deploy afterward so the robot runs the new library, and commit the change like any other.`;
  const all =
    old && old.length > 5
      ? createElement(
          'details',
          { key: 'all', className: 'sp-details', style: { marginTop: 8 } },
          createElement('summary', null, `Show all ${old.length} files`),
          createElement('ul', { className: 'sp-details-body', style: { margin: 0, paddingInlineStart: 20 } }, old.map((f) => createElement('li', { key: f }, f))),
        )
      : null;
  const ok = await askConfirm({
    title: 'Update Kinetic in this project?',
    message: all ? [text, all] : text,
    okLabel: 'Update Kinetic',
  });
  if (!ok) return false;
  const r = await native.project.installKinetic(projectDir);
  if (r.ok) notify(`${r.stdout}\nBuild and deploy to put it on the robot.`, 'ok', { title: 'Kinetic updated in the project', keep: /not part of this version/.test(r.stdout) });
  else notify(`${r.stderr}\n${r.stdout}`.trim(), 'err', { title: 'Update failed' });
  return r.ok;
}
