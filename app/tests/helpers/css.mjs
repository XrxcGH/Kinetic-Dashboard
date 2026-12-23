// Test helper: the text of a stylesheet with its @import lines replaced by the files they name, in order, as Vite builds
// it.  The large stylesheets (styles/theme.css, dashboard/dashboard.css, ...) are lists of parts, so a test that reads
// one of them as text uses this.  It throws on a missing file and on any @import it cannot resolve, so a test never
// passes on part of a stylesheet.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const COMMENT = /\/\*[\s\S]*?\*\//g;
/** One import on its own line: @import './parts/x.css'; */
const IMPORT = /^@import '(\.{1,2}\/[^']+\.css)';$/gm;

function resolveFile(file, chain) {
  const name = path.relative(SRC, file).replace(/\\/g, '/');
  if (chain.includes(file)) throw new Error(`${name} imports itself`);
  let css;
  try {
    css = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  } catch (e) {
    const from = chain.length ? ` (imported by ${path.relative(SRC, chain.at(-1)).replace(/\\/g, '/')})` : '';
    throw new Error(`stylesheet ${name} cannot be read${from}: ${e.message}`);
  }
  // A browser and Vite honor an @import only before the first rule.
  const rest = css.replace(COMMENT, '').replace(IMPORT, '\0').replace(/^[\s\0]+/, '');
  if (/@import|\0/.test(rest)) throw new Error(`${name} has an @import after a rule, or in a form this helper does not read`);
  return css.replace(IMPORT, (_, rel) => resolveFile(path.resolve(path.dirname(file), rel), [...chain, file]));
}

/** The whole stylesheet at `rel` (a path under app/src), with its imports in place. */
export function readCss(rel) {
  return resolveFile(path.resolve(SRC, rel), []);
}

/** The stylesheets that `rel` imports directly, as paths under app/src. */
export function cssParts(rel) {
  const css = readFileSync(path.join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
  return [...css.matchAll(IMPORT)].map((m) => path.posix.join(path.posix.dirname(rel), m[1]));
}
