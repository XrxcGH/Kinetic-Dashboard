import { askChoice } from '../../components/Modal';
import { native } from '../../lib/ipc';

/** The folder dialog.  The top of a robot project is not where its files belong: asks before a second set is made there. */
export async function chooseFolder(from?: string): Promise<string | null> {
  const dir = await native.autos.chooseFolder(from);
  const right = dir && (await native.autos.folderInside(dir));
  if (!right) return dir;
  const pick = await askChoice<'right' | 'chosen'>({
    title: 'Use the folder for Kinetic files?',
    message: `The Auto Builder files of this project belong in ${right}. In ${dir} itself, they would be a second set.`,
    choices: [
      { id: 'right', label: 'Use that folder' },
      { id: 'chosen', label: 'Use the one I chose' },
    ],
  });
  return pick && (pick === 'right' ? right : dir);
}
