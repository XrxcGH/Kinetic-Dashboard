// The source of the in-page checks: frame.js with each part file in place of its "@part" line.  The parts share the
// scope they are put in (most run inside run()), so their order in frame.js matters and none works alone.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Joins the checks in `dir`.  Throws when a part is missing, named twice, or not named in frame.js. */
export function joinChecks(dir) {
  const used = new Set();
  const source = fs.readFileSync(path.join(dir, 'frame.js'), 'utf8').replace(/^[ \t]*\/\/ @part (.+)$/gm, (_, name) => {
    if (used.has(name)) throw new Error(`UI audit checks: frame.js names ${name} twice`);
    used.add(name);
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) throw new Error(`UI audit checks: ${file} is missing (frame.js names it)`);
    return fs.readFileSync(file, 'utf8');
  });
  const unused = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'frame.js' && !used.has(f));
  if (unused.length) throw new Error(`UI audit checks: frame.js has no "@part" line for ${unused.join(', ')}`);
  return source;
}

export const CHECKS = joinChecks(path.dirname(fileURLToPath(import.meta.url)));
