// source.* : write live-tuned values back into the Java source; read each field's Javadoc; scan for gamepad uses.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ControlScanHit, FieldDoc, SourceEdit, TunableChange } from '../../shared/ipc';
import { scanProjectControls } from '../lib/controlScan';
import { applyTunablesToSource, fieldDocsInSource, splitClassName } from '../lib/javaSource';
import { findFiles } from './files';
import { TEAMCODE_JAVA } from './project';
import { absPath, errText, exists, str } from './util';

/** Resolves the .java file declaring a JVM class name (top-level class = the part before '$'). */
export async function resolveClassFile(projectDir: string, className: string, cache: Map<string, string | null>): Promise<string | null> {
  const { pkg, chain } = splitClassName(className);
  const outer = chain[0];
  if (!outer) return null;
  const key = `${pkg}.${outer}`;
  if (cache.has(key)) return cache.get(key)!;
  const root = path.join(projectDir, TEAMCODE_JAVA);
  let found: string | null = null;
  const direct = path.join(root, ...pkg.split('.').filter(Boolean), `${outer}.java`);
  if (exists(direct)) found = direct;
  else {
    // Fallback: a file declaring `class Outer` (top-level classes need not match the file name if not public).
    const re = new RegExp(`\\b(class|interface|enum|record)\\s+${outer.replace(/\$/g, '\\$')}\\b`);
    for (const f of await findFiles(root, '*.java', 5000)) {
      const text = await fsp.readFile(f, 'utf8').catch(() => '');
      if (re.test(text) && (!pkg || new RegExp(`^\\s*package\\s+${pkg.replace(/\./g, '\\.')}\\s*;`, 'm').test(text))) {
        found = f;
        break;
      }
    }
  }
  cache.set(key, found);
  return found;
}

/** A failed edit for one requested change. */
function failed(file: string, c: TunableChange, error: string): SourceEdit {
  return { file, field: c.field, className: c.className, line: 0, before: '', after: '', ok: false, error };
}

function checkChanges(v: unknown): TunableChange[] {
  if (!Array.isArray(v)) throw new Error('changes must be an array');
  return v.map((c, i) => {
    if (!c || typeof c !== 'object') throw new Error(`changes[${i}] is not an object`);
    const o = c as TunableChange;
    return { className: str(o.className, `changes[${i}].className`), field: str(o.field, `changes[${i}].field`), type: String(o.type ?? ''), value: o.value };
  });
}

export async function writeTunables(dirArg: unknown, changesArg: unknown, dryRunArg: unknown): Promise<SourceEdit[]> {
  const dir = absPath(dirArg, 'projectDir');
  const changes = checkChanges(changesArg);
  const dryRun = dryRunArg !== false;
  const cache = new Map<string, string | null>();
  const byFile = new Map<string, TunableChange[]>();
  const edits: SourceEdit[] = [];
  for (const c of changes) {
    const file = await resolveClassFile(dir, c.className, cache);
    if (!file) {
      edits.push(failed('', c, `No .java file for ${c.className} under ${path.join(dir, TEAMCODE_JAVA)}`));
      continue;
    }
    byFile.set(file, [...(byFile.get(file) ?? []), c]);
  }
  for (const [file, list] of byFile) {
    let text: string;
    try {
      text = await fsp.readFile(file, 'utf8');
    } catch (e) {
      for (const c of list) edits.push(failed(file, c, `Cannot read ${file}: ${e}`));
      continue;
    }
    try {
      const res = applyTunablesToSource(text, file, list);
      edits.push(...res.edits);
      if (!dryRun && res.text !== text) await fsp.writeFile(file, res.text, 'utf8');
    } catch (e) {
      for (const c of list) edits.push(failed(file, c, errText(e)));
    }
  }
  // Same order as the request.
  const order = new Map(changes.map((c, i) => [`${c.className}#${c.field}`, i]));
  return edits.sort((a, b) => (order.get(`${a.className}#${a.field}`) ?? 0) - (order.get(`${b.className}#${b.field}`) ?? 0));
}

export async function fieldDocs(dirArg: unknown, namesArg: unknown): Promise<FieldDoc[]> {
  const dir = absPath(dirArg, 'projectDir');
  if (!Array.isArray(namesArg)) throw new Error('classNames must be an array');
  const cache = new Map<string, string | null>();
  const texts = new Map<string, string>();
  const out: FieldDoc[] = [];
  for (const n of new Set(namesArg.map((x, i) => str(x, `classNames[${i}]`)))) {
    const file = await resolveClassFile(dir, n, cache);
    if (!file) continue;
    if (!texts.has(file)) texts.set(file, await fsp.readFile(file, 'utf8').catch(() => ''));
    out.push(...fieldDocsInSource(texts.get(file)!, file, n));
  }
  return out;
}

/**
 * Best-effort scan of TeamCode/src/main/java for gamepad uses (Controllers page suggestions; electron/lib/controlScan.ts).
 * Hit files are project-relative with '/' separators.  [] when the folder has no TeamCode sources.
 */
export async function scanControls(dirArg: unknown): Promise<ControlScanHit[]> {
  const dir = absPath(dirArg, 'projectDir');
  return (await scanProjectControls(dir)).hits;
}
