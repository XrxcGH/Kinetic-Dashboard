// Unsaved Code Editor text that an earlier run left behind (a Windows sign-out or shutdown, a crash): it is offered when
// Kinetic starts, and the editor brings it back (editorStore.restoreDrafts).  The editor writes the text of this run through
// saveDrafts.  Kept apart from editorStore, which loads with CodeMirror: the start of the app imports this small module.
import type { CodeDraft } from '@shared/ipc';
import { isElectron, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { baseName, dirName } from '../../lib/paths';
import { listText } from '../../lib/text';
import { dismissToast, notify } from '../../components/toast';

/** Drafts of an earlier run that wait for an answer. */
let kept: CodeDraft[] = [];
let loading: Promise<void> | null = null;
let offer: number | null = null;

function load(): Promise<void> {
  loading ??= (async () => {
    kept = ((await native.drafts.load()) ?? []).map((x) => ({ ...x, kept: true }));
    // Marked on disk, too: closing Kinetic before an answer keeps them.
    if (kept.length) await native.drafts.save(kept);
  })().catch(() => undefined);
  return loading;
}

/** The drafts of an earlier run that nobody has answered yet. */
export async function keptDrafts(): Promise<CodeDraft[]> {
  if (!isElectron) return [];
  await load();
  return kept;
}

/** What is left of them after an answer. */
export function setKeptDrafts(rest: CodeDraft[]): void {
  kept = rest;
  if (offer != null) dismissToast(offer);
  offer = null;
}

/** The message that the copy could not be written, while that is so. */
let failed: number | null = null;

/** Writes this run's unsaved text to disk, beside the drafts that still wait for an answer. */
export async function saveDrafts(own: CodeDraft[]): Promise<void> {
  if (!isElectron) return;
  await load();
  const ok = await native.drafts.save([...kept, ...own]).then(
    () => true,
    () => false,
  );
  if (ok || !own.length) {
    if (failed != null) dismissToast(failed);
    failed = null;
  } else
    failed ??= notify('Kinetic cannot keep a copy of your unsaved code on this computer, so a crash or a shutdown would lose it. Save your files often, and check that the disk is not full.', 'warn', {
      title: 'No copy of unsaved code',
      timeoutMs: 0,
    });
}

const fileKey = (d: CodeDraft) => d.path.replace(/\//g, '\\').toLowerCase();

/** The newest copy of each file, and the older ones that differ from it.  A copy without a time is from an older version. */
export function splitDrafts(drafts: CodeDraft[]): { newest: CodeDraft[]; older: CodeDraft[] } {
  const newest = new Map<string, CodeDraft>();
  for (const d of drafts) {
    const other = newest.get(fileKey(d));
    if (!other || (d.at ?? 0) >= (other.at ?? 0)) newest.set(fileKey(d), d); // of two without a time, the later one is newer
  }
  return { newest: [...newest.values()], older: drafts.filter((d) => newest.get(fileKey(d))!.text !== d.text) };
}

const when = (d: CodeDraft): string =>
  d.at == null ? 'an unknown time' : new Date(d.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** One line per file for the question: from when, from which project unless it is the open one, and what became of the file. */
export async function draftLines(drafts: CodeDraft[], root: string): Promise<string[]> {
  const { newest, older } = splitDrafts(drafts);
  const base = `${root.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()}\\`;
  return Promise.all(
    newest.map(async (d) => {
      const st = await native.fs.stat(d.path).catch(() => null);
      const others = older.filter((o) => fileKey(o) === fileKey(d));
      const inOpen = fileKey(d).startsWith(base);
      const project = /^(.+?)[\\/]TeamCode[\\/]/i.exec(d.path)?.[1] ?? dirName(d.path);
      return [
        `${baseName(d.path)}: your text from ${when(d)}.`,
        inOpen ? '' : `It belongs to another project, ${project}.`,
        !st ? (d.mtime == null ? '' : 'The file is no longer on disk.') : d.mtime != null && st.modified > d.mtime + 1 ? 'The file on disk has changed since.' : '',
        others.length ? `There is also an older copy, from ${listText(others.map(when))}. If you bring this one back, Kinetic asks about the older one the next time you open the Code Editor.` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }),
  );
}

export const draftNames = (drafts: CodeDraft[]): string => listText([...new Set(drafts.map((d) => baseName(d.path)))]);

/** Called once when the app starts. */
export async function offerDrafts(): Promise<void> {
  const drafts = await keptDrafts();
  if (!drafts.length) return;
  offer = notify(`Kinetic closed before your changes to ${draftNames(drafts)} were saved, and kept a copy. Open the Code Editor to bring them back.`, 'warn', {
    title: 'Unsaved code',
    timeoutMs: 0,
    action: { label: 'Open Code Editor', onClick: () => navigate('editor') },
  });
}
