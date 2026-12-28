// The saved files compared with the robot's copies: the marks, conflicts, and files that only the robot has.
import { autoFileHash, type KAuto, type KPath, type RobotAutoList } from '@shared/protocol';
import { notify } from '../../components/toast';
import { useRobot } from '../../robot/store';
import { compareWithRobot } from '../ioCore';
import { parseDocText, parseProjectText } from '../modelParse';
import { serializeDoc, serializeProject } from '../modelSerialize';
import { fileKey, nameTakenBy, parseFileKey, type DocEntry, type FileKey, type FileKind, type HistoryKey, type RobotSync } from '../store';
import { errText, st, withBusy } from './steps';
import { relOf, textOf } from './fileText';
import { robotLinkKey, robotList, robotRead } from './robotFiles';

export function markAllRobotSame() {
  const s = st();
  const map: Partial<Record<HistoryKey, RobotSync>> = { project: s.projectEntry.savedJson === null ? 'local-only' : 'same' };
  for (const [k, e] of Object.entries(s.files) as [FileKey, DocEntry][]) map[k] = e.savedJson === null ? 'local-only' : 'same';
  st().setRobotSyncMany(map);
}

/** Nothing is known about the robot's copies any more. */
function forgetRobotFiles() {
  const map: Partial<Record<HistoryKey, RobotSync>> = { project: 'unknown' };
  for (const k of Object.keys(st().files) as FileKey[]) map[k] = 'unknown';
  st().setRobotSyncMany(map);
  st().setRobotFiles(null);
}
useRobot.subscribe((r, prev) => {
  if (robotLinkKey(r) !== robotLinkKey(prev)) forgetRobotFiles();
});

let listRun = 0;
/** Lists the robot's files and updates the marks from that list; without an answer, no mark stays. */
export async function listAndMark(): Promise<RobotAutoList> {
  const run = ++listRun;
  const link = robotLinkKey();
  // An answer from an earlier connection, or one that a newer list has overtaken, says nothing about the robot now.
  const current = () => run === listRun && link === robotLinkKey();
  try {
    const list = await robotList();
    if (current()) {
      st().setRobotFiles(list);
      markFromList(list);
    }
    return list;
  } catch (e) {
    if (current()) forgetRobotFiles();
    throw e;
  }
}

/** Lists the robot's files and compares them with the saved local copies (conflicts, robot-only files). */
export async function refreshRobot(opts: { quiet?: boolean } = {}): Promise<RobotAutoList | null> {
  try {
    return await listAndMark();
  } catch (e) {
    if (!opts.quiet) notify(`Could not list the robot's autos: ${errText(e)}`, 'err');
    return null;
  }
}

export function markFromList(list: RobotAutoList) {
  const s = st();
  if (s.location.kind === 'robot') {
    markAllRobotSame();
    return;
  }
  const keys: HistoryKey[] = ['project', ...(Object.keys(s.files) as FileKey[])];
  const robotHash = new Map(list.files.map((f) => [f.path, f.hash]));
  const { sync } = compareWithRobot(
    keys.map((k) => {
      // Kinetic sends its own formatting, so the robot's copy may match that and not the bytes in the folder; a file that
      // was never saved has only its current text.
      const text = (k === 'project' ? s.projectEntry.savedJson : s.files[k]?.savedJson) ?? textOf(k);
      const hash = text === null ? null : autoFileHash(text);
      const rel = relOf(k);
      return { rel, hash: hash !== null && robotHash.get(rel) === hash ? hash : (s.savedHashes[k] ?? null) };
    }),
    list,
  );
  const map: Partial<Record<HistoryKey, RobotSync>> = {};
  for (const k of keys) map[k] = sync[relOf(k)] ?? 'unknown';
  st().setRobotSyncMany(map);
}

/** Robot files that have no local file (shown in the browser with a "Get" action). */
export function robotOnlyFiles(list: RobotAutoList | null, files: Record<FileKey, DocEntry>): { rel: string; kind: FileKind; name: string }[] {
  if (!list) return [];
  const out: { rel: string; kind: FileKind; name: string }[] = [];
  for (const f of list.files) {
    const m = /^(paths|autos)\/(.+)\.(kpath|kauto)$/.exec(f.path);
    if (!m) continue;
    const kind: FileKind = m[1] === 'paths' ? 'path' : 'auto';
    if (!files[fileKey(kind, m[2])]) out.push({ rel: f.path, kind, name: m[2] });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Robot's copy of a file as canonical text (raw text when it cannot be parsed). */
export async function robotCanonical(key: HistoryKey): Promise<{ raw: string; canonical: string; error: string | null }> {
  const rel = relOf(key);
  const raw = await robotRead(rel);
  if (key === 'project') {
    const r = parseProjectText(raw);
    return r.ok ? { raw, canonical: serializeProject(r.value), error: null } : { raw, canonical: raw, error: r.error };
  }
  const { kind, name } = parseFileKey(key);
  const r = parseDocText(kind, raw, name);
  if (!r.ok) return { raw, canonical: raw, error: r.error };
  return { raw, canonical: serializeDoc(kind, r.value), error: null };
}

/** Conflict action: replaces the local document with the robot's copy (one undoable edit; Save keeps it). */
export async function takeRobotCopy(key: HistoryKey): Promise<boolean> {
  const rel = relOf(key);
  const r = await withBusy('Reading the robot copy…', 'Could not read the robot copy', async () => {
    const raw = await robotRead(rel);
    if (key === 'project') {
      const p = parseProjectText(raw);
      if (!p.ok) throw new Error(p.error);
      st().replaceProject(p.value);
      return true;
    }
    const { kind, name } = parseFileKey(key);
    const p = parseDocText(kind, raw, name);
    if (!p.ok) throw new Error(p.error);
    if (kind === 'path') st().editPath(name, () => p.value as KPath, { select: { kind: 'none' }, replace: true });
    else st().editAuto(name, () => p.value as KAuto, { select: { kind: 'none' } });
    return true;
  });
  if (!r) return false;
  const where = st().location.kind === 'project' ? ' Save to keep it in the project folder.' : '';
  notify(`Loaded the robot's copy of ${rel}.${where} Undo brings your copy back.`, 'ok');
  return true;
}

/** Downloads a file that only the robot has into the editor (unsaved here until Save). */
export async function getFromRobot(rel: string): Promise<boolean> {
  const m = /^(paths|autos)\/(.+)\.(kpath|kauto)$/.exec(rel);
  if (!m) return false;
  const kind: FileKind = m[1] === 'paths' ? 'path' : 'auto';
  const name = m[2];
  const other = nameTakenBy(st(), kind, name, name);
  if (other) {
    notify(`This project already has “${other}”, which differs from “${name}” only by capitals. Rename one of them first.`, 'err');
    return false;
  }
  const r = await withBusy('Reading the robot copy…', `Could not get ${rel}`, async () => {
    const raw = await robotRead(rel);
    const p = parseDocText(kind, raw, name);
    if (!p.ok) throw new Error(p.error);
    return st().addFile({ kind, name, doc: p.value, savedJson: null, origin: 'robot' }, { activate: true });
  });
  if (!r) return false;
  st().setRobotSync(r, 'differs');
  notify(`Got ${name} from the robot. Save to keep it in the project.`, 'ok');
  return true;
}
