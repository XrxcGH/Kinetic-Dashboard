// The import lines of a Java file: what it imports, and the edit that adds one.
import type { Tree } from '@lezer/common';
import { child, children } from './projectIndex.ts';
import { parseMasked } from './javaTree.ts';

interface ImportFacts {
  pkg: string;
  pkgEnd: number;
  imports: { name: string; isStatic: boolean; from: number; to: number }[];
}

export function importFacts(text: string, tree?: Tree): ImportFacts {
  const t = tree ?? parseMasked(text);
  const facts: ImportFacts = { pkg: '', pkgEnd: -1, imports: [] };
  for (const c of children(t.topNode)) {
    if (c.name === 'PackageDeclaration') {
      const id = child(c, 'ScopedIdentifier', 'Identifier');
      facts.pkg = id ? text.slice(id.from, id.to).replace(/\s+/g, '') : '';
      facts.pkgEnd = c.to;
    } else if (c.name === 'ImportDeclaration') {
      const body = text.slice(c.from, c.to).replace(/^import\s+/, '').replace(/;\s*$/, '').replace(/\s+/g, ' ').trim();
      const isStatic = body.startsWith('static ');
      facts.imports.push({ name: body.replace(/^static\s+/, '').replace(/\s*\.\s*/g, '.'), isStatic, from: c.from, to: c.to });
    }
  }
  return facts;
}

/** True when `fq` must be imported for its simple name to work in this file. */
export function needsImport(facts: ImportFacts, fq: string): boolean {
  const dot = fq.lastIndexOf('.');
  if (dot < 0) return false;
  const pkg = fq.slice(0, dot);
  const simple = fq.slice(dot + 1);
  if (pkg === 'java.lang' || pkg === facts.pkg) return false;
  return !facts.imports.some((i) => !i.isStatic && (i.name === fq || i.name === `${pkg}.*` || i.name.endsWith(`.${simple}`)));
}

/**
 * The edits that add `import X;` lines for the names that need them: sorted among the existing imports, after the
 * package line when there are none, never duplicated.  Positions refer to `text` as given.
 */
export function importEdits(text: string, names: string[], tree?: Tree, packageLine?: string): { from: number; insert: string }[] {
  const facts = importFacts(text, tree);
  const wanted = [...new Set(names)].filter((n) => needsImport(facts, n)).sort();
  const edits: { from: number; insert: string }[] = [];
  const plain = facts.imports.filter((i) => !i.isStatic);
  if (plain.length) {
    for (const fq of wanted) {
      const next = plain.find((i) => i.name > fq);
      if (next) edits.push({ from: lineStartOf(text, next.from), insert: `import ${fq};\n` });
      else edits.push({ from: lineEndOf(text, plain[plain.length - 1].to), insert: `\nimport ${fq};` });
    }
    return edits;
  }
  const block = wanted.map((fq) => `import ${fq};`).join('\n');
  if (facts.imports.length) {
    // Only static imports: put ours above them.
    if (block) edits.push({ from: lineStartOf(text, facts.imports[0].from), insert: `${block}\n` });
  } else if (facts.pkgEnd >= 0) {
    if (block) edits.push({ from: facts.pkgEnd, insert: `\n\n${block}` });
  } else if (packageLine) {
    edits.push({ from: 0, insert: `package ${packageLine};\n\n${block ? `${block}\n\n` : ''}` });
  } else if (block) {
    edits.push({ from: 0, insert: `${block}\n\n` });
  }
  return edits;
}

function lineStartOf(text: string, pos: number): number {
  return text.lastIndexOf('\n', pos - 1) + 1;
}

function lineEndOf(text: string, pos: number): number {
  const nl = text.indexOf('\n', pos);
  return nl < 0 ? text.length : nl;
}

/** Package for a file under src/main/java (or any java/ folder): ".../java/org/firstinspires/ftc/teamcode/A.java". */
export function packageForPath(path: string | null | undefined): string | null {
  if (!path) return null;
  const parts = path.replace(/\\/g, '/').split('/');
  const j = parts.lastIndexOf('java');
  if (j < 0 || j >= parts.length - 2) return null;
  const segs = parts.slice(j + 1, -1);
  return segs.every((s) => /^[A-Za-z_]\w*$/.test(s)) ? segs.join('.') : null;
}
