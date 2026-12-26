// Unsaved Code Editor text that an earlier run left behind (a Windows sign-out or shutdown, a crash): it is offered when
// Kinetic starts, and the editor brings it back (editorStore.restoreDrafts).  The editor writes the text of this run through
// saveDrafts.  Kept apart from editorStore, which loads with CodeMirror: the start of the app imports this small module.
import type { CodeDraft } from '@shared/ipc';
import { isElectron, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { baseName } from '../../lib/paths';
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

/** Writes this run's unsaved text to disk, beside the drafts that still wait for an answer. */
export async function saveDrafts(own: CodeDraft[]): Promise<void> {
  if (!isElectron) return;
  await load();
  await native.drafts.save([...kept, ...own]).catch(() => undefined);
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
