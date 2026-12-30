// New, duplicate, rename, and delete, and the example autos.
import type { KAuto } from '@shared/protocol';
import { askChoice, askConfirm, askText } from '../../components/Modal';
import { notify } from '../../components/toast';
import { osWord } from '../../lib/platform';
import { listText } from '../../lib/text';
import { EXAMPLE_AUTO_NAMES, EXAMPLE_COMMANDS, EXAMPLE_PATH_NAMES, examplePathsAndAutos } from '../examples';
import { autosUsingPath, copyName } from '../ioCore';
import { capped, nameOf } from '../sendCheck';
import { isValidName, parseRelPath, relPathFor, sameButCapitals } from '../model';
import { parseDocText } from '../modelParse';
import { serializeDoc } from '../modelSerialize';
import { fileKey, nameTakenBy, uniqueName, type DocEntry, type FileKey, type FileKind } from '../store';
import { errText, st, withBusy } from './steps';
import { relOf } from './fileText';
import { robotFetch, robotList, seenVersions, versionKey } from './robotFiles';
import { type Backend, backendFor } from './storageLocation';
import { askDisk, diskBeforeDelete } from './diskCheck';
import { writeKeys } from './saveFiles';

/** Adds the example paths and autos (renamed when a name is taken) and opens the first auto. */
export function addExamples(): void {
  const s = st();
  const { paths, autos } = examplePathsAndAutos(s.project);
  const pathNames = new Map<string, string>();
  for (const p of paths) {
    const name = uniqueName(st(), 'path', p.name);
    pathNames.set(p.name, name);
    st().addFile({ kind: 'path', name, doc: { ...p, name }, savedJson: null, origin: 'new' });
  }
  let first: FileKey | null = null;
  for (const a of autos) {
    const name = uniqueName(st(), 'auto', a.name);
    const rename = (n: KAuto['command']): KAuto['command'] =>
      n.type === 'path' ? { type: 'path', path: pathNames.get(n.path) ?? n.path } : 'children' in n ? { type: n.type, children: n.children.map(rename) } : n;
    const key = st().addFile({ kind: 'auto', name, doc: { ...a, name, command: rename(a.command) }, savedJson: null, origin: 'new' });
    first = first ?? key;
  }
  const missing = Object.keys(EXAMPLE_COMMANDS).filter((n) => !s.project.namedCommands?.[n]);
  if (missing.length)
    st().editProject((p) => ({ ...p, namedCommands: { ...(p.namedCommands ?? {}), ...Object.fromEntries(missing.map((n) => [n, EXAMPLE_COMMANDS[n]])) } }));
  if (first) st().setActive(first);
  notify(`Added ${EXAMPLE_PATH_NAMES.length} example paths and ${EXAMPLE_AUTO_NAMES.length} autos to the Examples folder. Save to keep them.`, 'ok');
}

const nameError = (kind: FileKind, current: string | null) => (v: string) => {
  const n = v.trim();
  if (!n) return 'Type a name';
  if (!isValidName(n)) return 'Use letters, digits, spaces, underscores, periods, and hyphens (up to 64 characters), starting with a letter or digit and not ending with a period';
  const other = nameTakenBy(st(), kind, n, current);
  if (other) return other === n ? `A ${kind} with this name already exists` : `“${other}” already exists, and the names differ only by capitals`;
  return null;
};

export async function newFile(kind: FileKind, folder?: string | null): Promise<FileKey | null> {
  const suggested = uniqueName(st(), kind, kind === 'path' ? 'New path' : 'New auto');
  const name = await askText({
    title: kind === 'path' ? 'New path' : 'New auto',
    label: 'Name',
    initial: suggested,
    okLabel: 'Create',
    validate: nameError(kind, null),
  });
  if (name === null) return null;
  const n = name.trim();
  return kind === 'path' ? st().createPath(n, folder ?? null) : st().createAuto(n, folder ?? null);
}

export function duplicateFile(key: FileKey): FileKey | null {
  const e = st().files[key];
  if (!e) return null;
  const name = copyName(e.name, (n) => !!nameTakenBy(st(), e.kind, n) || !isValidName(n));
  const k = st().duplicate(key, name);
  if (k) notify(`Duplicated as ${name}.`, 'ok', { timeoutMs: 2500 });
  return k;
}

/** The robot's own copies, before a rename or delete there: which files it has, and which autos use the path `name`. */
async function robotUses(kind: FileKind, name: string): Promise<{ has: (rel: string) => boolean; asOpened: (rel: string) => boolean; users: string[] } | null> {
  return withBusy('Checking the robot…', 'Could not check the robot, so nothing changed', async () => {
    const hashes = new Map((await robotList()).files.map((f) => [f.path, f.hash]));
    const autos: { name: string; doc: KAuto }[] = [];
    if (kind === 'path')
      for (const rel of hashes.keys()) {
        const at = parseRelPath(rel);
        if (!at || at === 'project' || at.kind !== 'auto') continue;
        const r = parseDocText('auto', await (await robotFetch(rel)).text(), at.name);
        if (r.ok) autos.push({ name: at.name, doc: r.value as KAuto });
      }
    return {
      has: (rel) => [...hashes.keys()].some((r) => r !== relPathFor(kind, name) && r.toLowerCase() === rel.toLowerCase()),
      asOpened: (rel) => !hashes.has(rel) || seenVersions.has(versionKey(rel, hashes.get(rel)!)),
      users: autosUsingPath(autos, name),
    };
  });
}

/** Writes a file and reads it back; throws when the location does not hold exactly this text. */
async function writeChecked(backend: Backend, rel: string, text: string): Promise<string> {
  const hash = await backend.write(rel, text);
  if ((await backend.read(rel)) !== text) throw new Error(`${rel} was not stored as it was written`);
  return hash;
}

/**
 * Renames a stored file; `here` renames it in the editor and returns its new key.  At every moment the location holds a
 * full copy.  An error says what is there.  Unsaved changes stay unsaved, since other files can belong to them (a new
 * route from Optimize), unless `mine`: the student chose to replace the stored file.
 */
async function renameStored(backend: Backend, e: DocEntry, newName: string, cleanAutos: string[], here: () => FileKey, mine: boolean): Promise<void> {
  const from = relPathFor(e.kind, e.name);
  const rel = relPathFor(e.kind, newName);
  const saved = e.dirty && !mine && e.savedJson ? parseDocText(e.kind, e.savedJson, e.name) : null;
  const stored = saved?.ok ? saved.value : e.doc;
  const textAs = (name: string) => serializeDoc(e.kind, { ...stored, name });
  const text = textAs(newName);
  let left = '';
  const discard = async (name: string) => {
    const at = relPathFor(e.kind, name);
    await backend.remove(at).catch(async () => {
      const rels = await backend.list().catch(() => null);
      if (!rels || rels.includes(at)) left = `A copy named “${name}” may still be there`;
    });
  };
  /** A new file next to the old one; one that did not arrive whole is removed again. */
  const writeBeside = async (name: string) => {
    try {
      return await writeChecked(backend, relPathFor(e.kind, name), textAs(name));
    } catch (err) {
      await discard(name);
      throw err;
    }
  };
  const saveAutos = () => writeKeys(backend, cleanAutos.map((a) => fileKey('auto', a)).filter((k) => st().files[k]?.dirty));
  try {
    const rels = await backend.list();
    const has = (r: string) => rels.find((x) => x !== from && x.toLowerCase() === r.toLowerCase());
    const other = has(rel);
    if (other) throw new Error(`“${nameOf(other)}” is already there. Choose another name`);

    if (!sameButCapitals(from, rel) || (backend.rename && !rels.includes(from))) {
      const hash = await writeBeside(newName);
      st().markSaved(here(), text, hash);
      left = `“${newName}” is saved, and “${e.name}” is still there too`;
      await saveAutos();
      // Last, so a rename that stops partway leaves no auto without its path.
      await backend.remove(from);
      return;
    }

    if (backend.rename) {
      const hash = await backend.rename(from, rel);
      const to = here();
      // The renamed file still has its old text.
      st().markSaved(to, e.savedJson ?? '', hash);
      left = `The file is named “${newName}” now, but its new text is not saved. Save to try again`;
      st().markSaved(to, text, await writeChecked(backend, rel, text));
    } else {
      // The robot cannot rename, and one of the two names may replace the other: go through a third one.
      const before = await backend.read(from);
      const copy = copyName(newName, (n) => !!nameTakenBy(st(), e.kind, n) || !isValidName(n) || !!has(relPathFor(e.kind, n)));
      await writeBeside(copy);
      try {
        await backend.remove(from);
      } catch (err) {
        if ((await backend.read(from).catch(() => null)) === before) await discard(copy);
        else {
          here();
          left = `“${newName}” is not saved. A full copy is on the robot as “${copy}”`;
        }
        throw err;
      }
      const to = here();
      left = `“${newName}” is not saved. A full copy is on the robot as “${copy}”. Save to try again`;
      st().markSaved(to, text, await writeChecked(backend, rel, text));
      left = '';
      await discard(copy);
      if (left) notify(`${left}. You can delete it.`, 'warn');
    }
    left = `“${newName}” is saved, but not every auto that uses it. Save to try again`;
    await saveAutos();
  } catch (err) {
    throw new Error(left ? `${errText(err).replace(/\.$/, '')}. ${left}` : errText(err));
  }
}

export async function renameFile(key: FileKey): Promise<FileKey | null> {
  const s = st();
  const e = s.files[key];
  if (!e) return null;
  const name = await askText({ title: `Rename ${e.kind}`, label: 'Name', initial: e.name, okLabel: 'Rename', validate: nameError(e.kind, e.name) });
  if (name === null || name.trim() === e.name) return null;
  const newName = name.trim();
  const wasStored = !!s.savedHashes[key];
  // Autos that use the path and were saved before: saved again with the new reference.
  const cleanAutos =
    e.kind === 'path'
      ? autosUsingPath(
          (Object.values(s.files) as DocEntry[])
            .filter((a) => a.kind === 'auto' && !a.dirty && !!s.savedHashes[fileKey('auto', a.name)])
            .map((a) => ({ name: a.name, doc: a.doc as KAuto })),
          e.name,
        )
      : [];
  if (wasStored && s.location.kind === 'robot') {
    const robot = await robotUses(e.kind, e.name);
    if (!robot) return null;
    if (robot.has(relPathFor(e.kind, newName))) {
      notify(`The robot already has ${e.kind === 'path' ? 'a path' : 'an auto'} named ${newName}. Choose another name.`, 'err');
      return null;
    }
    const newer = [relOf(key), ...cleanAutos.map((a) => relPathFor('auto', a))].filter((rel) => !robot.asOpened(rel));
    if (newer.length) {
      notify(`${listText(newer)} changed on the robot since you opened ${newer.length === 1 ? 'it' : 'them'}. Open the robot's files again, then rename.`, 'err');
      return null;
    }
    const left = robot.users.filter((a) => !cleanAutos.includes(a));
    if (left.length) {
      const one = left.length === 1;
      const ok = await askConfirm({
        title: `Rename ${e.name} on the robot?`,
        message: `On the robot, ${capped(left.map((a) => `“${a}”`))} still ${one ? 'uses' : 'use'} the old name, and would stop working until you save ${one ? 'it' : 'them'} with the new one.`,
        okLabel: 'Rename anyway',
        danger: true,
        focusCancel: true,
      });
      if (!ok) return null;
    }
  }
  let mine = false;
  if (wasStored) {
    const disk = await askDisk(s.location, [key, ...cleanAutos.map((a) => fileKey('auto', a))]);
    // A loaded file is looked at first, before anything is written.
    if (!disk || disk.loaded || disk.allSaved) return null;
    mine = disk.kept.includes(key);
  }
  let to: FileKey | null = null;
  const here = () => {
    to = st().renameFile(key, newName);
    if (!to) throw new Error(`${newName} is taken`);
    return to;
  };
  const backend = backendFor(s.location);
  await withBusy('Renaming…', `Could not finish renaming ${e.name}`, async () => (backend && wasStored ? renameStored(backend, st().files[key] ?? e, newName, cleanAutos, here, mine) : void here()));
  return to;
}

export async function deleteFile(key: FileKey): Promise<boolean> {
  const s = st();
  const e = s.files[key];
  if (!e) return false;
  const open = e.kind === 'path' ? autosUsingPath((Object.values(s.files) as DocEntry[]).filter((a) => a.kind === 'auto').map((a) => ({ name: a.name, doc: a.doc as KAuto })), e.name) : [];
  const stored = !!s.savedHashes[key];
  const onRobot = stored && s.location.kind === 'robot';
  const robot = onRobot ? await robotUses(e.kind, e.name) : null;
  if (onRobot && !robot) return false;
  const users = [...new Set([...open, ...(robot?.users ?? [])])].sort((a, b) => a.localeCompare(b));
  const newer = robot && !robot.asOpened(relOf(key)) ? 'The robot’s copy changed since you opened it. ' : '';
  const folder = stored && s.location.kind === 'project' ? s.location.root : null;
  let disk = folder ? await diskBeforeDelete(folder, key) : null;
  if (folder && !disk) return false;
  const where = () =>
    !stored ? 'It was never saved, so it cannot be restored.' : s.location.kind === 'robot' ? 'It is removed from the robot.' : disk?.state === 'gone' ? 'The file is already gone from the folder, so it cannot be restored.' : `The file goes to the ${osWord('trash')}, where you can restore it.`;
  const title = `Delete ${e.name}?`;
  const message = () => `${users.length ? `Used by ${listText(users)}: ${users.length === 1 ? 'that auto' : 'those autos'} will show a missing path. ` : ''}${newer}${where()}`;
  for (;;) {
    if (disk?.state === 'changed') {
      const pick = await askChoice<'load' | 'delete'>({
        title,
        message: `Another program, such as Git or another editor, changed it on disk after you opened it here. ${message()}`,
        danger: true,
        choices: [
          { id: 'load', label: 'Load from disk' },
          { id: 'delete', label: 'Delete', danger: true },
        ],
      });
      if (pick === 'load') await disk.load();
      if (pick !== 'delete') return false;
    } else if (!(await askConfirm({ title, message: message(), okLabel: 'Delete', danger: true }))) return false;
    if (!folder) break;
    // Changed while the question was open: the answer was about another version.
    const now = await diskBeforeDelete(folder, key);
    if (!now) return false;
    const same = now.state === disk?.state && now.hash === disk.hash;
    disk = now;
    if (same) break;
  }
  const backend = backendFor(s.location);
  if (backend && stored) {
    const r = await withBusy('Deleting…', 'Could not delete', async () => {
      await backend.remove(relOf(key));
      return true;
    });
    if (!r) return false;
  }
  st().removeFile(key);
  return true;
}
