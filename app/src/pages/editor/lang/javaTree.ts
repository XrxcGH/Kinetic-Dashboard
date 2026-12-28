// The Java parse that completions read, and whether a position is inside a comment or a string.
import { syntaxTree } from '@codemirror/language';
import type { EditorState, Text } from '@codemirror/state';
import type { SyntaxNode, Tree } from '@lezer/common';
import { parser } from '@lezer/java';
import { maskModuleWords } from './javaGenerics.ts';

/** Masked parses by document (a Text is immutable), so the several reads in one request scan and parse once. */
const maskedTrees = new WeakMap<Text, Tree | null>();

/**
 * The editor's own parse when it covers the document (lang-java uses the same grammar), else a fresh parse.  When the
 * document uses a module word as a name (`Pose2 to`), which the grammar misreads as a keyword (javaGenerics.ts), it is
 * a parse of moduleWordMask's text instead: the same length, so every node's offsets are the document's as they are,
 * and a name read from the document through it comes out as written (`to`, not the masked spelling).
 */
export function treeOf(state: EditorState): Tree {
  const doc = state.doc;
  let masked = maskedTrees.get(doc);
  if (masked === undefined) {
    masked = maskedParse(doc.toString());
    maskedTrees.set(doc, masked);
  }
  if (masked) return masked;
  const t = syntaxTree(state);
  if (t.type.name === 'Program' && t.length >= doc.length) return t;
  return parser.parse(doc.toString());
}

/** A parse of `text` with its module-word names masked, or null when it has none (the fast path). */
function maskedParse(text: string): Tree | null {
  const masked = maskModuleWords(text);
  return masked === text ? null : parser.parse(masked);
}

/** `text` parsed, with its module-word names masked (same offsets; see treeOf). */
export function parseMasked(text: string): Tree {
  return maskedParse(text) ?? parser.parse(text);
}

const NO_COMPLETE = new Set(['LineComment', 'BlockComment', 'StringLiteral', 'CharacterLiteral', 'TextBlock']);

/** True when pos is inside a comment, string, or character literal. */
export function inCommentOrString(tree: Tree, text: string, pos: number): boolean {
  for (let n: SyntaxNode | null = tree.resolveInner(pos, -1); n; n = n.parent) {
    if (!NO_COMPLETE.has(n.name)) continue;
    if (pos > n.from && pos < n.to) return true;
    if (pos === n.to) {
      const body = text.slice(n.from, n.to);
      if (n.name === 'LineComment') return true;
      if (n.name === 'BlockComment') return !(body.length >= 4 && body.endsWith('*/'));
      // An unterminated literal runs to the cursor; a closed one ends before it.
      const q = n.name === 'CharacterLiteral' ? "'" : '"';
      return !(body.length >= 2 && body.endsWith(q) && body[body.length - 2] !== '\\');
    }
  }
  return lineOpenLiteral(tree, text, pos);
}

/**
 * Fix: error recovery splits an unterminated literal (`addData("abc|`) into an error token and identifiers, so no
 * StringLiteral node covers the cursor and the tree walk above misses it.  Scan the line before the cursor instead
 * (Java strings and character literals cannot span lines), starting after any text block or block comment that
 * closes on this line.
 */
function lineOpenLiteral(tree: Tree, text: string, pos: number): boolean {
  let start = text.lastIndexOf('\n', pos - 1) + 1;
  tree.iterate({
    from: start,
    to: pos,
    enter: (n) => {
      if ((n.name === 'TextBlock' || n.name === 'BlockComment') && n.to <= pos && n.to > start) start = n.to;
    },
  });
  let quote: string | null = null;
  for (let i = start; i < pos; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '/' && text[i + 1] === '/') return true;
    else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0 || end + 2 > pos) return true;
      i = end + 1;
    }
  }
  return quote !== null;
}
