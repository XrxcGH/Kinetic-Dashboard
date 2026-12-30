import type { PageStorageStart } from '../../shared/ipc/pageStorage.ts';

const WHERE = 'in the app data folder: Settings > Developer opens it.';

/** What to say about the storage at this start, or null. */
export function storageNotice(start: Pick<PageStorageStart, 'back' | 'kept' | 'later' | 'keptWhy' | 'lost' | 'moved'>): { title: string; text: string } | null {
  const said = notice(start);
  return said && start.moved ? { ...said, text: `${said.text} The start before this one did not finish, so Kinetic moved its storage files to the folder ${start.moved} ${WHERE}` } : said;
}

function notice({ back, kept, later, keptWhy, lost, moved }: Pick<PageStorageStart, 'back' | 'kept' | 'later' | 'keptWhy' | 'lost' | 'moved'>): { title: string; text: string } | null {
  const at = later ? `is still page-storage.json. Kinetic renames it to ${kept} as soon as it can. Settings > Developer opens the app data folder.` : `is kept as ${kept} ${WHERE}`;
  if (lost)
    return {
      title: 'Saved data is missing',
      text: `Kinetic's storage was empty at this start, and there is no copy that Kinetic can use. Layouts, Test Day results, and measured tags may be missing.${kept ? ` The damaged copy ${at}` : ''}`,
    };
  if (keptWhy === 'unread')
    return {
      title: 'Copy of saved data not read',
      text: `Kinetic could not read its copy of your saved data: another program was using it, or it is damaged. If layouts, Test Day results, or measured tags are missing, look in that copy. It ${at}`,
    };
  if (keptWhy === 'session')
    return {
      title: 'Saved data restored',
      text: `Kinetic started without its saved data before. That data is back, also where you changed something since then, such as the results of a checklist or the robot address. What Kinetic had in between ${at}`,
    };
  if (keptWhy === 'damaged')
    return {
      title: 'Saved data restored',
      text: `Part of Kinetic's saved data was damaged. It is back from Kinetic's copy, so a change from the last second before may be missing. What the damaged storage had ${at}`,
    };
  const when = back ? ` from ${new Date(back).toLocaleString()}` : '';
  if (kept)
    return {
      title: 'Two versions of saved data',
      text: `Kinetic's storage and its copy did not match. ${back ? `What was missing is back${when}. ` : ''}Where both had a value, such as the results of one checklist, Kinetic uses the one from its storage. The other version ${at}`,
    };
  // after a start that did not finish, nobody knows whether anything was damaged (electron/lib/startGuard.ts)
  if (back)
    return {
      title: 'Saved data restored',
      text: moved
        ? `Layouts, Test Day results, measured tags, and other data are back from Kinetic's copy${when}.`
        : `Some of Kinetic's saved data could not be read. The missing layouts, Test Day results, measured tags, and other data are back${when}.`,
    };
  return null;
}
