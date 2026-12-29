// "Send to robot".  When the location is a folder, the files it sends are saved first, so the project folder and the
// robot never hold different unsaved versions.
import { AUTO_TOPICS, type KAuto, type KPath } from '@shared/protocol';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { plural } from '../../lib/text';
import { useRobot } from '../../robot/store';
import { autoIssues, pathIssues } from '../derived';
import { filesForSend } from '../ioCore';
import { sendStoppedText } from '../sendCheck';
import { parseRelPath } from '../model';
import { allPaths, fileKey, type HistoryKey } from '../store';
import { errText, st, withBusy } from './steps';
import { relOf, textOf } from './fileText';
import { robotWrite } from './robotFiles';
import { backendFor } from './storageLocation';
import { refreshRobot } from './robotSync';
import { confirmSend } from './robotConfirm';
import { askDisk } from './diskCheck';
import { writeKeys } from './saveFiles';

/**
 * Before a send from a folder: asks about each file that is not on disk as it is here, also one without edits, then
 * saves what is unsaved or kept, so the folder and the robot get the same version.  False = send nothing.
 */
async function savedForSend(keys: HistoryKey[]): Promise<boolean> {
  if (st().location.kind !== 'project') return true;
  const disk = await askDisk(st().location, keys);
  if (!disk) return false;
  if (disk.loaded) {
    // One loaded from disk is not what the student checked and confirmed.
    notify('Nothing was sent. Check the loaded version, then send it.', 'info');
    return false;
  }
  const write = disk.write.filter((k) => disk.kept.includes(k) || (k === 'project' ? st().projectEntry.dirty : st().files[k]?.dirty));
  return !write.length || (await withBusy('Saving…', 'Could not save', () => writeKeys(backendFor(st().location)!, write))) !== null;
}

/** Conflict action: sends this file as it is now (saving it first when the location is a folder). */
export async function sendThisCopy(key: HistoryKey): Promise<boolean> {
  const current = textOf(key);
  if (current === null || !(await confirmSend('', [{ rel: relOf(key), text: current }]))) return false;
  // An unsaved file is saved with the project settings it was made with.
  const withProject = key !== 'project' && !!st().files[key]?.dirty && st().projectEntry.dirty;
  if (!(await savedForSend(withProject ? ['project', key] : [key]))) return false;
  const text = textOf(key);
  if (text === null) return false;
  const ok = await withBusy('Sending to the robot…', 'Could not send', () => robotWrite(relOf(key), text));
  if (!ok) return false;
  if (st().location.kind === 'robot') st().markSaved(key, text, ok.hash);
  notify(`Sent ${relOf(key)} to the robot.`, 'ok', { timeoutMs: 2500 });
  await refreshRobot({ quiet: true });
  return true;
}

/** Sends the open file and everything it needs (project file, the auto's paths), warning first about problems. */
export async function sendActiveToRobot(): Promise<boolean> {
  const s = st();
  const key = s.active;
  if (!key) {
    notify('Open a path or an auto first.', 'info');
    return false;
  }
  const e = s.files[key];
  const paths = allPaths(s);
  const { rels, missing } = filesForSend(e.kind, e.name, e.doc, new Set(Object.keys(paths)));
  // Problems: collisions, command errors, missing paths.
  const robotNames = useRobot.getState().values[AUTO_TOPICS.commands];
  const known = Array.isArray(robotNames) ? new Set((robotNames as unknown[]).filter((x): x is string => typeof x === 'string')) : null;
  const problems: string[] = [];
  if (e.kind === 'path') for (const i of pathIssues(e.doc as KPath, s.project)) problems.push(i.message);
  else {
    const r = autoIssues(e.doc as KAuto, paths, s.project, known);
    for (const i of r.commands) if (i.level === 'error') problems.push(i.message);
    for (const i of r.collisions) problems.push(i.message);
  }
  for (const m of missing) if (!problems.some((p) => p.includes(m))) problems.push(`Path “${m}” does not exist`);
  if (problems.length) {
    const uniq = [...new Set(problems)];
    const ok = await askConfirm({
      title: 'Send with problems?',
      message: `${uniq.slice(0, 4).join('. ')}${uniq.length > 4 ? `, and ${uniq.length - 4} more` : ''}. The robot runs it as drawn${
        s.project.collisionMode === 'refuse' ? ', or refuses to start it because the project is set to refuse collisions' : ''
      }.`,
      okLabel: 'Send anyway',
    });
    if (!ok) return false;
  }
  // The paths first, then the auto, and the project file last: if the link drops partway, the robot's other autos still
  // have the project file they were made with.
  let files = rels
    .map((rel) => ({ rel, key: relToKey(rel) }))
    .flatMap(({ rel, key: k }) => {
      const text = k && textOf(k);
      return k && text ? [{ rel, key: k, text }] : [];
    })
    .reverse();
  const answer = await confirmSend(e.name, files);
  if (!answer) return false;
  if (answer.keepProject) files = files.filter((f) => f.key !== 'project');
  // Save the files being sent first when the location is a folder (folder and robot stay the same).
  if (!(await savedForSend(files.map((f) => f.key)))) return false;
  let sent = 0;
  st().setBusy('Sending to the robot…');
  try {
    for (const f of files) {
      const r = await robotWrite(f.rel, f.text);
      sent++;
      if (st().location.kind === 'robot') st().markSaved(f.key, f.text, r.hash);
    }
  } catch (err) {
    const all = files.map((f) => f.rel);
    notify(sendStoppedText(errText(err), all.slice(0, sent), all.slice(sent)), 'err', { title: `Could not finish sending ${e.name}`, keep: true });
    void refreshRobot({ quiet: true });
    return false;
  } finally {
    st().setBusy(null);
  }
  notify(`Sent ${e.name} to the robot (${plural(sent, 'file')}).${answer.keepProject ? ' The robot kept its own project file.' : ''} It loads the next time the auto starts.`, 'ok');
  await refreshRobot({ quiet: true });
  return true;
}

function relToKey(rel: string): HistoryKey | null {
  const r = parseRelPath(rel);
  return r === 'project' ? 'project' : r ? fileKey(r.kind, r.name) : null;
}
