// Code files in a project's com.kinetic folder that the library being installed does not have: a class the library
// dropped, which can break the team's build, or a class the team put there.  Kinetic cannot tell which, so it only
// names them.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { plural } from '../../shared/plural.ts';

/** Named one by one; the message stays open until it is closed, so it has room for more than a glance. */
const SHOWN = 10;

/** The .java and .kt files below `root`, as paths with forward slashes. */
export async function codeFiles(root: string, sub = ''): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fsp.readdir(path.join(root, sub), { withFileTypes: true }).catch(() => [])) {
    const rel = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await codeFiles(root, rel)));
    else if (e.isFile() && /\.(java|kt)$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** Paths inside the library folder, with forward slashes, in A-Z order. */
export async function libLeftovers(libDir: string, projectLibDir: string): Promise<string[]> {
  const current = new Set(await codeFiles(libDir));
  return (await codeFiles(projectLibDir)).filter((f) => !current.has(f)).sort();
}

export function leftoversText(files: string[]): string {
  const more = files.length > SHOWN ? `, and ${files.length - SHOWN} more` : '';
  return `${plural(files.length, 'file')} in com/kinetic ${files.length === 1 ? 'is' : 'are'} not part of this version: ${files.slice(0, SHOWN).join(', ')}${more}. If the build fails there and your team did not add them, delete them.`;
}
