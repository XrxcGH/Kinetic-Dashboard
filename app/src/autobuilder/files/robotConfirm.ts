// Reads the robot before a send or a save there, and asks when it would change something the user did not choose.
import { autoFileHash, type RobotAutoFile } from '@shared/protocol';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { askSend } from '../SendDialog';
import { addsProject, capitalsProblem, reviewSend, sameMeaning, type SendFile, type SendReview } from '../sendCheck';
import { errText, st } from './steps';
import { robotAddress, robotFetch, seenVersions, versionKey } from './robotFiles';
import { listAndMark } from './robotSync';

/** 'save-opened' = a save while the robot's own files are open here; 'save' = any other save to the robot. */
type WriteKind = 'send' | 'save' | 'save-opened';

/**
 * What sending these files would change on the robot (null = nothing to ask).  `stamp` is the robot's file list; when it
 * is still `answered`, the user already answered for exactly these files.
 */
async function checkRobot(
  name: string,
  sending: SendFile[],
  kind: WriteKind,
  answered: string | null,
): Promise<{ review: SendReview | null; stamp: string; files: RobotAutoFile[]; problem?: string }> {
  const { files } = await listAndMark();
  const problem = capitalsProblem(sending.map((f) => f.rel), files);
  if (problem) return { review: null, stamp: '', files, problem };
  const stamp = JSON.stringify([robotAddress(), files.map((f) => [f.path, f.hash])]);
  if (stamp === answered) return { review: null, stamp, files };
  const newProject = addsProject(sending, files.map((f) => f.path));
  // Every file is as it was opened here: the save holds only the user's own edits.
  if (kind === 'save-opened' && !newProject && files.every((f) => seenVersions.has(versionKey(f.path, f.hash)))) return { review: null, stamp, files };
  const hashes = new Map(files.map((f) => [f.path, f.hash]));
  const robotTexts: Record<string, string> = {};
  // A handful at a time, as in openLocation.
  const read = async (rels: string[]) => {
    for (let i = 0; i < rels.length; i += 6)
      await Promise.all(rels.slice(i, i + 6).map(async (rel) => void (robotTexts[rel] = await (await robotFetch(rel)).text())));
  };
  await read(sending.filter((f) => hashes.has(f.rel) && hashes.get(f.rel) !== autoFileHash(f.text)).map((f) => f.rel));
  if (!newProject && Object.entries(robotTexts).every(([rel, text]) => sameMeaning(rel, text, sending.find((f) => f.rel === rel)!.text))) return { review: null, stamp, files };
  // Something changes: which autos it reaches depends on the robot's other files.
  const sent = new Set(sending.map((f) => f.rel));
  await read([...hashes.keys()].filter((rel) => !sent.has(rel)));
  const seen = (rel: string, text: string) => seenVersions.has(versionKey(rel, autoFileHash(text)));
  const isOpen = kind === 'save-opened' ? (rel: string) => seenVersions.has(versionKey(rel, hashes.get(rel) ?? '')) : undefined;
  return { review: reviewSend({ name, sending, robotRels: [...hashes.keys()], robotTexts, seen, isOpen }), stamp, files };
}

/**
 * Asks before a send changes anything the user did not choose to change.  Returns whether the robot keeps its own
 * project file, or null when the user canceled.  The robot is checked again after an answer, in case it changed.
 */
export async function confirmSend(name: string, sending: SendFile[], kind: WriteKind = 'send'): Promise<{ keepProject: boolean } | null> {
  let answered: string | null = null;
  let keepProject = false;
  const save = kind !== 'send';
  for (;;) {
    let check: Awaited<ReturnType<typeof checkRobot>>;
    st().setBusy('Checking the robot…');
    try {
      check = await checkRobot(name, sending, kind, answered);
    } catch (e) {
      st().setBusy(null);
      const retry = await askConfirm({
        title: 'Could not check the robot',
        message: `${errText(e)}. Kinetic reads the robot's files first, so it does not change other autos without asking. Nothing was ${save ? 'saved' : 'sent'}.`,
        okLabel: 'Try again',
      });
      if (!retry) return null;
      continue;
    } finally {
      st().setBusy(null);
    }
    if (check.problem) {
      notify(check.problem, 'err', { title: save ? 'Nothing was saved' : 'Nothing was sent', keep: true });
      return null;
    }
    if (!check.review) {
      // The robot is the open location after a save: what the user just agreed to is not asked about on the next one.
      if (save && check.stamp === answered) for (const f of check.files) seenVersions.add(versionKey(f.path, f.hash));
      return { keepProject: keepProject && check.stamp === answered };
    }
    const pick = await askSend(check.review, save);
    if (pick === null) return null;
    keepProject = pick === 'keep';
    answered = check.stamp;
  }
}
