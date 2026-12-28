// The Auto Builder's files as text: each one's path and what Save writes, and whether any work would be lost.
// savedJson is the CANONICAL text of the parsed document, so a hand-formatted file does not show as unsaved;
// store.savedHashes holds the hash of the bytes actually stored, and robot sync compares those hashes.
import { AUTO_PROJECT_FILE } from '@shared/protocol';
import { projectUnsaved } from '../ioCore';
import { relPathFor } from '../model';
import { serializeDoc, serializeProject } from '../modelSerialize';
import { parseFileKey, type AutoBuilderState, type DocEntry, type HistoryKey } from '../store';
import { st } from './steps';

/** Project settings that would be lost (ioCore.projectUnsaved); the Mechanisms page's badge reads the same rule. */
export function hasUnsavedProject(s: AutoBuilderState): boolean {
  return projectUnsaved(s.projectEntry, s.project);
}

/**
 * Work that would be lost: an unsaved file, or project settings that were saved before or edited since (a fresh
 * default project that nobody touched does not count, nor one whose edits put it back as it started: a mechanism set
 * up and removed again on the Mechanisms page).
 */
export function hasUnsavedWork(s: AutoBuilderState): boolean {
  if ((Object.values(s.files) as DocEntry[]).some((e) => e.dirty)) return true;
  return hasUnsavedProject(s);
}

export function relOf(key: HistoryKey): string {
  if (key === 'project') return AUTO_PROJECT_FILE;
  const { kind, name } = parseFileKey(key);
  return relPathFor(kind, name);
}

/** Current text of a document (what Save writes). */
export function textOf(key: HistoryKey): string | null {
  const s = st();
  if (key === 'project') return serializeProject(s.project);
  const e = s.files[key];
  if (!e) return null;
  return serializeDoc(e.kind, e.doc);
}
