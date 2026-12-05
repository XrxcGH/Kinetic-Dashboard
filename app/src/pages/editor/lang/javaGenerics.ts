// @lezer/java 1.2 reads the closing `>>` or `>>>` of nested generics (Map<String, List<Integer>>) as a shift operator in
// most type positions (fields, parameters, return types, casts, `new`, for-each, extends, bounds), and puts an error
// node there, so valid code got a red "Syntax error".  splitGenericClosers inserts a space between the `>`s of each
// such run before parsing (`> >`, which reads the same to Java), and mapBack moves positions in the split text back to
// the original.  Spaces never add a line, so line numbers are the same in both texts.  Pure, for unit tests.

/** The text with each generic `>>` / `>>>` split by spaces, and the positions of those spaces in the new text. */
export interface SplitText {
  text: string;
  /** Indexes of the inserted spaces in `text`, ascending. */
  spaces: number[];
  /** Each type-argument list that was (or, when left out, would have been) split: its `<` and the index after it. */
  groups: { from: number; to: number }[];
}

/**
 * Characters a type-argument list may hold (names, `?`, `,`, `.`, arrays, `&` bounds, annotations, nesting).  Comments
 * and an annotation's (arguments) are skipped separately.
 */
const TYPE_ARG_CHAR = /[\p{L}\p{N}\p{M}_$.,?&@[\]\s<>]/u;

/**
 * Index after the balanced (...) group that starts at `i` (string literals and comments skipped, and {...} array values
 * such as @Foo({1, 2}) balanced), or -1.
 */
function skipParens(text: string, i: number): number {
  let depth = 0;
  let braces = 0;
  for (let j = i; j < text.length; ) {
    const skip = skipLiteral(text, j);
    if (skip !== j) {
      j = skip;
      continue;
    }
    const c = text[j];
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return j + 1;
    else if (c === '{') braces++;
    else if (c === '}') {
      if (braces === 0) return -1;
      braces--;
    } else if (c === ';' && braces === 0) return -1;
    j++;
  }
  return -1;
}

/**
 * Where the type-argument list opened by the `<` at `i` ends (index after its last `>`), and the starts of its `>`
 * runs of two or more, or null when it is not one (a `<` comparison or shift).  `a < b && c >> 2` and `i < n >> 1`
 * are not: `&&` cannot appear in a type, and a `>` run longer than the open depth closes more than it opened.
 */
function scanTypeArgs(text: string, i: number): { end: number; runs: { at: number; len: number }[] } | null {
  let j = i + 1;
  while (j < text.length && /\s/.test(text[j])) j++;
  // A type argument starts with a name (in any language's letters), `?` (wildcard), or `@` (an annotation); `<>` (the
  // diamond) has nothing to split.
  if (!/[\p{L}_$?@]/u.test(text[j] ?? '')) return null;
  let depth = 1;
  const runs: { at: number; len: number }[] = [];
  for (; j < text.length; j++) {
    const c = text[j];
    // A comment between type arguments (Map<String /* key */, List<Integer>>).
    if (c === '/' && (text[j + 1] === '*' || text[j + 1] === '/')) {
      j = skipLiteral(text, j) - 1;
      continue;
    }
    // A type annotation with arguments (List<@SuppressWarnings("x") String>): its (...) group is skipped whole.
    if (c === '@') {
      let k = j + 1;
      while (k < text.length && /[\p{L}\p{N}\p{M}_$.]/u.test(text[k])) k++;
      let p = k;
      while (p < text.length && /\s/.test(text[p])) p++;
      if (text[p] === '(') {
        const e = skipParens(text, p);
        if (e < 0) return null;
        j = e - 1;
      } else j = k - 1;
      continue;
    }
    if (!TYPE_ARG_CHAR.test(c)) return null;
    if (c === '&' && text[j + 1] === '&') return null;
    if (c === '<') {
      if (text[j + 1] === '<' || text[j + 1] === '=') return null;
      depth++;
    } else if (c === '>') {
      let k = 1;
      while (text[j + k] === '>') k++;
      if (text[j + k] === '=') return null; // >>= or >= : an operator
      if (k > depth) return null;
      if (k >= 2) runs.push({ at: j, len: k });
      depth -= k;
      j += k - 1;
      if (depth === 0) {
        // A type is never followed by a number, a literal, or a unary operator: `g(a < b, c < d, e >> 2)` is two
        // comparisons and a shift, not a type.
        let n = j + 1;
        while (n < text.length && /\s/.test(text[n])) n++;
        if (/[0-9"'!~+-]/.test(text[n] ?? '')) return null;
        return { end: j + 1, runs };
      }
    }
  }
  return null;
}

/** Index after a string, char, or text block literal, or a comment, starting at `i`; i when there is none there. */
function skipLiteral(text: string, i: number): number {
  const c = text[i];
  if (c === '/' && text[i + 1] === '/') {
    const e = text.indexOf('\n', i);
    return e < 0 ? text.length : e;
  }
  if (c === '/' && text[i + 1] === '*') {
    const e = text.indexOf('*/', i + 2);
    return e < 0 ? text.length : e + 2;
  }
  if (c === '"' && text.startsWith('"""', i)) {
    const e = textBlockEnd(text, i);
    return e < 0 ? text.length : e + 3;
  }
  if (c === '"' || c === "'") {
    let j = i + 1;
    while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
    return Math.min(j + 1, text.length);
  }
  return i;
}

/** Index of the `"""` that closes the text block opened at `i` (a backslash escapes the next character), or -1. */
function textBlockEnd(text: string, i: number): number {
  for (let j = i + 3; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text.startsWith('"""', j)) return j;
  }
  return -1;
}

/**
 * In a file with an escaped quote before two more (`\"""`), every escaped quote `\"` inside a text block written as
 * `\'` (same length, so positions stay).  @lezer/java 1.2 ends a text block at an escaped triple quote and then reports
 * "expected ';'" on valid code.  Only the string's content changes, which no check reads, and only two characters at a
 * time, so a block that ends right after an escaped quote (`\""""`) keeps its closing delimiter.
 */
export function maskTextBlockEscapes(text: string): string {
  if (!text.includes('\\"""')) return text;
  let out = '';
  let last = 0;
  for (let i = 0; i < text.length; ) {
    if (text.startsWith('"""', i)) {
      const e = textBlockEnd(text, i);
      const stop = e < 0 ? text.length : e;
      for (let j = i + 3; j < stop; j++) {
        if (text[j] !== '\\') continue;
        if (text[j + 1] === '"') {
          out += text.slice(last, j) + "\\'";
          last = j + 2;
        }
        j++;
      }
      i = e < 0 ? text.length : e + 3;
      continue;
    }
    const skip = skipLiteral(text, i);
    i = skip !== i ? skip : i + 1;
  }
  return out + text.slice(last);
}

/**
 * Splits every generic closer run.  `leave` holds the `<` of lists to leave as written (lintJava, when a split turned a
 * comparison and a shift into a syntax error).
 */
export function splitGenericClosers(text: string, leave?: ReadonlySet<number>): SplitText {
  if (!text.includes('>>')) return { text, spaces: [], groups: [] };
  const cuts: number[] = []; // original indexes to put a space before
  const groups: { from: number; to: number }[] = [];
  for (let i = 0; i < text.length; ) {
    const skip = skipLiteral(text, i);
    if (skip !== i) {
      i = skip;
      continue;
    }
    if (text[i] === '<' && text[i + 1] !== '<' && text[i + 1] !== '=' && text[i - 1] !== '<') {
      const r = scanTypeArgs(text, i);
      if (r) {
        if (r.runs.length) groups.push({ from: i, to: r.end });
        if (!leave?.has(i)) for (const run of r.runs) for (let k = 1; k < run.len; k++) cuts.push(run.at + k);
        i = r.end;
        continue;
      }
    }
    i++;
  }
  if (!cuts.length) return { text, spaces: [], groups };
  let out = '';
  let last = 0;
  const spaces: number[] = [];
  for (const c of cuts) {
    out += text.slice(last, c);
    spaces.push(out.length);
    out += ' ';
    last = c;
  }
  out += text.slice(last);
  return { text: out, spaces, groups };
}

/** A position in the split text, as a position in the original (an inserted space maps to the `>` after it). */
export function mapBack(pos: number, spaces: number[]): number {
  let n = 0;
  while (n < spaces.length && spaces[n] < pos) n++;
  return pos - n;
}

/**
 * The module-declaration words.  @lezer/java 1.2 reads them as keywords everywhere, but outside module-info.java they
 * are ordinary identifiers (`moveSeconds(Pose2 from, Pose2 to)`), so valid code got a red "Syntax error" and the
 * outline lost the members after it.
 */
const MODULE_WORDS = new Set(['to', 'with', 'uses', 'requires', 'exports', 'opens', 'provides', 'transitive']);
const IDENT_PART = /[\p{L}\p{N}\p{M}_$]/u;
/** `module a.b {`: the file is a module declaration (module-info.java), where the words are keywords. */
const MODULE_DECL = /^module\s+[\p{L}_$][\p{L}\p{N}\p{M}_$]*(?:\s*\.\s*[\p{L}_$][\p{L}\p{N}\p{M}_$]*)*\s*\{/u;

/**
 * Each module word used as a name, outside literals and comments, with its last letter written as `$` (to -> t$,
 * with -> wit$): the same length, so positions stay, and not a keyword.  A module declaration is left as it is.
 * unmaskModuleWords turns names read from the masked text back.
 */
export function maskModuleWords(text: string): string {
  if (!/\b(?:to|with|uses|requires|exports|opens|provides|transitive)\b/.test(text)) return text;
  const cuts: number[] = []; // index of the last letter of each word to mask
  for (let i = 0; i < text.length; ) {
    const skip = skipLiteral(text, i);
    if (skip !== i) {
      i = skip;
      continue;
    }
    if (!IDENT_PART.test(text[i])) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < text.length && IDENT_PART.test(text[j])) j++;
    const word = text.slice(i, j);
    if (word === 'module' && MODULE_DECL.test(text.slice(i, i + 400))) return text;
    if (MODULE_WORDS.has(word)) cuts.push(j - 1);
    i = j;
  }
  if (!cuts.length) return text;
  let out = '';
  let last = 0;
  for (const c of cuts) {
    out += text.slice(last, c) + '$';
    last = c + 1;
  }
  return out + text.slice(last);
}

const UNMASK: Record<string, string> = { t$: 'to', wit$: 'with', use$: 'uses', require$: 'requires', export$: 'exports', open$: 'opens', provide$: 'provides', transitiv$: 'transitive' };
/** A name or type read from maskModuleWords' text, with the module words written back. */
export function unmaskModuleWords(s: string): string {
  return s.includes('$') ? s.replace(/(?<![\p{L}\p{N}\p{M}_$])(?:t|wit|use|require|export|open|provide|transitiv)\$(?![\p{L}\p{N}\p{M}_$])/gu, (m) => UNMASK[m]) : s;
}
