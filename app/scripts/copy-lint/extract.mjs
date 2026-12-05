// Copy lint text extractors (item 6 S1): turn one source file into the user-visible text items the copy rules check.
//
//   extractTs(path, source)        .ts, .tsx (also .js, .jsx, .mjs) in app/src, app/electron, app/shared
//   extractJava(path, source)      .java in robot/src, robot/sim/src
//   extractMarkdown(path, source)  docs/**, README.md, DESIGN.md, robot/README.md, robot/sdkstubs/README.md
//   extractHtml(path, source)      app/index.html
//   extractPackageJson(path, source)  app/package.json "description"
//   extractFile(path, source)      picks one of the above by file name ([] for anything else)
//
// Every extractor returns items {file, line, col, kind, text, symbol}:
//   file    the path as given, with forward slashes
//   line    1-based line of the first character of the text
//   col     1-based column (UTF-16 code units, like the TypeScript compiler) of that character
//   kind    'label' | 'sentence' | 'prose' | 'heading' | 'javadoc' (the ctx.kind of rules.mjs checkText)
//   text    the visible text, trimmed; anything computed (a ${} part, a variable in a + chain, inline code, a URL,
//           {@code ...}) is the single letter X, so the words around it still read as one sentence
//   symbol  where the text lives, as a dotted path, or null:
//           TypeScript: the enclosing declarations and object keys, outer to inner (const, function, class, method,
//             property), without the visible-text key itself: `buildDashMenus.items` for a menu item's label,
//             `PATHFIND_ERRORS.nan` for a value of that constant, `NotConnected` for JSX text in that component.
//           Java: the type names, then the field, method, or enum constant: `KineticDeviceTester.NO_CHANGE`,
//             `KineticCore.rootPage`; a Javadoc item names the member it documents.
//           Markdown, HTML: null.
//   Lane 6-wire (S2) tags the twin constants of item 6 C8 by {file, symbol}: a symbol matches a constant NAME when it
//   is NAME or starts with NAME + '.' (symbolMatches below).
// Each item also carries a non-enumerable `segments` map, so positionAt(item, offset) turns a rule's column inside
// item.text back into a source line and column (a Markdown paragraph or a Javadoc block spans several lines).
//
// What is visible text (item 6 plan §2.1; C2 lists the code that a raw grep confuses with copy):
//   TypeScript (ts.createSourceFile only: no program, no type check, so the whole repo extracts in well under 5 s)
//     - JSX text, with the JSX whitespace rule; inline children (b, strong, em, a, span, ...) join their parent's text
//       (with a space where an element starts or ends a line: React drops that line break, and the layout shows the
//       parts apart; not before closing punctuation or after a slash or an opening bracket, where the text attaches),
//       {expressions} read as X, <code>, <kbd>, <pre>, <samp>, <script>, and <style> are never text; an aria-hidden
//       inline child is left out of the run (a glyph is dropped, words are an item of their own);
//     - JSX attributes and object properties (and destructuring or parameter defaults) named title, aria-label,
//       aria-description, placeholder, alt, label, text, desc, description, hint, help, message, fix, empty, tooltip,
//       sub (a card subtitle), detail, info (these three not when the value is one lowercase identifier or SVG path
//       data, as in icon maps), and name (name only when the value contains a space), and camelCase keys
//       ending in Label, Title, Hint, Message, Tooltip, Desc, Description, Help, or Text (okLabel, emptyText); a title
//       attribute on a DOM element is a tooltip (sentence);
//     - the first argument of toast*, notify*, askText, askConfirm, confirm, and setError, and every argument of fail
//       (fail(id, message)); `throw new Error(...)` in IPC handlers (files under electron/ipc/);
//     - named copy constants: a SCREAMING_CASE const whose string (or the strings in its object or array) starts with a
//       capital letter and has a space ('Not reported by this SDK'), not SVG path data or code;
//     - string literals, template literals (each ${} part is X), `+` chains of them, and both branches of ?: , ||, ??
//       (the right side of &&) in those places.
//     Never: imports, types and type literals (so union values), enums, className, id, key, aria-labelledby, data-*,
//     comments, conditions, keys, and topic names.
//   Java: string literals with at least one space and one letter, outside annotations (a `+` chain of literals and
//     values is one item, values as X); HTML in a string (KineticCore rootPage) reads as its text; Javadoc of public
//     classes and members (interface members and enum constants count as public). Skipped: topic names (a '/' and no
//     space), format-only strings ('%.2f, %d'), MIME types, and code (CSS, JSON).
//   Markdown: headings (ATX and setext), prose (one item per paragraph or list item), and table cells. Dropped: fenced
//     code (also indented inside list items) and indented code, inline code and <code>, <kbd>, or <samp> (X), URLs (X),
//     link targets (the link text stays), reference definitions, HTML tags, and HTML comments. Emphasis markers stay in the text (`**Settings > Network**`), so the rules can skip bold UI paths (C13).
//     Trailing spaces (a Markdown line break) are not part of the text.
//   HTML: the <title>, the meta description, the title, alt, aria-label, and placeholder attributes, and body text
//     outside <script>, <style>, <code>, and <pre>.
// Every extractor drops an item with no letter outside its X parts, and an item that is a topic name or a bare URL.
// Nothing here reads the file system: callers pass the source.
import ts from 'typescript';

export const KINDS = Object.freeze(['label', 'sentence', 'prose', 'heading', 'javadoc']);

/** True when an item's symbol is the constant `name` or lies inside it (`name.key`, `name.method`). */
export function symbolMatches(symbol, name) {
  return symbol != null && (symbol === name || symbol.startsWith(name + '.'));
}

// ------------------------------------------------------------------------------------------------ shared helpers

/** Builds one item's text from source pieces; each piece keeps its source line and column. */
class TextBuilder {
  constructor() {
    this.parts = [];
  }
  /** A piece of real text at (line, col). */
  add(text, line, col) {
    if (text) this.parts.push({ text, line, col, ph: false });
    return this;
  }
  /** A computed value: the placeholder X at (line, col). */
  ph(line, col) {
    this.parts.push({ text: 'X', line, col, ph: true });
    return this;
  }
  /** A synthetic piece (a space between joined lines) that maps to (line, col). */
  join(text, line, col) {
    const last = this.parts[this.parts.length - 1];
    if (!last || /\s$/.test(last.text)) return this; // never doubles a space, never leads
    if (text) this.parts.push({ text, line, col, ph: false, synthetic: true });
    return this;
  }
  append(other) {
    if (other) this.parts.push(...other.parts);
    return this;
  }
  get text() {
    return this.parts.map((p) => p.text).join('');
  }
}

const FORMAT_SPEC = /%(?:\d+\$)?[-#+ 0,(<]*\d*(?:\.\d+)?[a-zA-Z%]/g;

/** True when the text has a letter outside its X placeholders and format specifiers. */
function hasLetter(parts) {
  return parts.some((p) => !p.ph && /\p{L}/u.test(p.text.replace(FORMAT_SPEC, '')));
}

const TOPIC_LIKE = (t) => t.includes('/') && !/\s/.test(t);
const URL_ONLY = (t) => /^(?:https?:|mailto:|www\.)\S*$/i.test(t);

function wordCount(t) {
  return t.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
}

/**
 * The item kind for a text found in a slot. hint: 'label' (buttons, titles, menu items), 'sentence' (hints, messages,
 * tooltips), 'auto' (JSX text, constants: short is a label), or 'heading' / 'prose' / 'javadoc' (kept as is). A text
 * that ends a sentence ('.', '?', '!') or has two sentences is always a sentence.
 */
export function classify(text, hint) {
  if (hint === 'heading' || hint === 'prose' || hint === 'javadoc') return hint;
  const end = text.replace(/["'\u201d\u2019)\]]+$/u, '');
  if (/[.?!]$/.test(end) || /[.?!]\s+\p{Lu}/u.test(text)) return 'sentence';
  if (hint === 'sentence') return 'sentence';
  if (hint === 'label') return 'label';
  return wordCount(text) <= 6 ? 'label' : 'sentence';
}

/**
 * Turns a builder into an item, or null when it is not text a person reads. extraSkip(text) drops more (Java code).
 */
function finish(builder, file, hint, symbol, extraSkip) {
  const segs = [];
  let full = '';
  // a joining space never doubles the space the next piece starts with (<span className="sr-only"> of </span>), and
  // the space between elements on lines of their own is left out where the text attaches: before closing punctuation
  // (Locked, then <span className="sr-only">: {reason}</span>) or after a slash or an opening bracket (Alt+→/ ←)
  const parts = builder.parts.filter((p, i, all) => {
    if (!p.synthetic || !/^\s+$/.test(p.text)) return true;
    const next = all[i + 1]?.text ?? '';
    if (/^\s/.test(next)) return false;
    return !(p.elementGap && (/^[.,:;!?)\]%]/.test(next) || /[/([]$/.test(all[i - 1]?.text ?? '')));
  });
  for (const p of parts) {
    segs.push({ start: full.length, length: p.text.length, line: p.line, col: p.col, exact: !p.ph && !p.synthetic });
    full += p.text;
  }
  const lead = full.length - full.trimStart().length;
  const text = full.trim();
  if (!text || !hasLetter(builder.parts)) return null;
  if (TOPIC_LIKE(text) || URL_ONLY(text)) return null;
  if (extraSkip && extraSkip(text)) return null;
  const rebased = [];
  for (const s of segs) {
    const start = s.start - lead;
    const end = start + s.length;
    if (end <= 0 || start >= text.length) continue;
    const cut = start < 0 ? -start : 0;
    rebased.push({ start: Math.max(0, start), length: Math.min(end, text.length) - Math.max(0, start), line: s.line, col: s.col + (s.exact ? cut : 0), exact: s.exact });
  }
  const first = rebased[0] ?? { line: 1, col: 1 };
  const item = { file: file.split('\\').join('/'), line: first.line, col: first.col, kind: classify(text, hint), text, symbol: symbol ?? null };
  Object.defineProperty(item, 'segments', { value: rebased, enumerable: false });
  return item;
}

/** The source line and column of character `offset` of item.text (a rule's col - 1). */
export function positionAt(item, offset) {
  const segs = item.segments;
  if (!segs || !segs.length) return { line: item.line, col: item.col };
  let seg = segs[0];
  for (const s of segs) if (s.start <= offset) seg = s;
  const into = Math.min(Math.max(offset - seg.start, 0), Math.max(seg.length - 1, 0));
  return { line: seg.line, col: seg.exact ? seg.col + into : seg.col };
}

/** Line and column (1-based) of an offset in a source. */
function lineCols(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (c === 10) starts.push(i + 1);
    else if (c === 13 && source.charCodeAt(i + 1) !== 10) starts.push(i + 1);
  }
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, col: offset - starts[lo] + 1 };
  };
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '\u2026', mdash: '\u2014', ndash: '\u2013',
  rarr: '\u2192', larr: '\u2190', times: '\u00d7', deg: '\u00b0', middot: '\u00b7', copy: '\u00a9', rsquo: '\u2019',
  lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', bull: '\u2022', micro: '\u00b5', plusmn: '\u00b1',
};
/** Decodes the HTML entities a person would see as characters. */
function decodeEntities(text) {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// ------------------------------------------------------------------------------------------------ TypeScript

/** Slot keys: object properties, JSX attributes, and destructuring defaults whose value a person reads. */
const KEY_HINTS = {
  label: 'label', title: 'label', text: 'auto', name: 'label',
  desc: 'sentence', description: 'sentence', hint: 'sentence', help: 'sentence', message: 'sentence', fix: 'sentence',
  empty: 'sentence', tooltip: 'sentence', sub: 'sentence', detail: 'sentence', info: 'sentence',
  'aria-label': 'label', 'aria-description': 'sentence', placeholder: 'label', alt: 'label',
};
const KEY_SUFFIX_HINTS = [
  [/[a-z0-9](?:Label|Title)$/, 'label'],
  [/[a-z0-9](?:Hint|Message|Tooltip|Desc|Description|Help)$/, 'sentence'],
  [/[a-z0-9]Text$/, 'auto'],
];
/** The kind hint of a slot key (the same keys count on objects, as JSX attributes, and as defaults), or null. */
function keyHint(key) {
  if (key == null) return null;
  if (Object.prototype.hasOwnProperty.call(KEY_HINTS, key)) return KEY_HINTS[key];
  for (const [re, hint] of KEY_SUFFIX_HINTS) if (re.test(key)) return hint;
  return null;
}

const CALLS = /^(?:toast\w*|notify\w*|askText|askConfirm|confirm|fail|setError)$/;
const SCREAMING = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
const SVG_PATH = /^[MmLlHhVvCcSsQqTtAaZz][\d\s.,eE+\-MmLlHhVvCcSsQqTtAaZz]*$/;
const CODE_LIKE = (t) => (/[{}]/.test(t) && /[:;=]/.test(t)) || /=>|===|!==|&&|\|\||^\s*[.#]?[a-z-]+\s*\{/.test(t);

/** A constant's string that reads as copy: a capital first letter, a space, two words, not SVG or code. */
function constProse(text) {
  const t = text.replace(/^["'\u201c\u2018(]+/u, '');
  return /^\p{Lu}/u.test(t) && /\s/.test(t) && wordCount(t) >= 2 && !SVG_PATH.test(t) && !CODE_LIKE(t);
}

const INLINE_TAGS = new Set(['b', 'strong', 'em', 'i', 'a', 'span', 'abbr', 'mark', 'small', 'sub', 'sup', 'u', 's', 'q', 'cite', 'time', 'var', 'bdi', 'bdo', 'data', 'dfn', 'ins', 'del']);
const CODE_TAGS = new Set(['code', 'kbd', 'pre', 'samp', 'script', 'style']);
const LABEL_TAGS = new Set(['button', 'label', 'option', 'optgroup', 'th', 'dt', 'legend', 'summary', 'caption', 'title']);
const SENTENCE_TAGS = new Set(['p', 'dd', 'blockquote', 'figcaption']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function scriptKind(path) {
  if (/\.tsx$/i.test(path)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(path)) return ts.ScriptKind.JSX;
  if (/\.(?:m|c)?js$/i.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** Peels parentheses, `as`, `satisfies`, `!`, and <T> casts. */
function strip(e) {
  for (;;) {
    if (!e) return e;
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
    else if (ts.isSatisfiesExpression && ts.isSatisfiesExpression(e)) e = e.expression;
    else return e;
  }
}

function isPlus(e) {
  return ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken;
}

function isLiteralText(e) {
  return ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e);
}

/** The parts of a + chain, left to right (parentheses kept, so `'a' + (b + c)` is two parts). */
function plusParts(e, out = []) {
  if (isPlus(e)) {
    plusParts(e.left, out);
    plusParts(e.right, out);
  } else out.push(e);
  return out;
}

/** True for an expression that is text: a literal, a template, or a + chain with a literal in it. */
function isStringish(e) {
  e = strip(e);
  if (!e) return false;
  if (isLiteralText(e)) return true;
  if (isPlus(e)) return plusParts(e).some((p) => isLiteralText(strip(p)) || (ts.isParenthesizedExpression(p) && isStringish(p)));
  return false;
}

function propName(name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
}

export function extractTs(path, source) {
  const file = path.split('\\').join('/');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
  const items = [];
  const seen = new Set();
  const consumed = new Set();
  const ipc = /(?:^|\/)electron\/ipc\//.test(file);

  const at = (pos) => {
    const lc = sf.getLineAndCharacterOfPosition(pos);
    return { line: lc.line + 1, col: lc.character + 1 };
  };

  /** Dotted path of the enclosing declarations and object keys; slot keys (label, title, ...) are left out. */
  function symbolOf(node) {
    const names = [];
    for (let p = node.parent; p; p = p.parent) {
      let n = null;
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) n = p.name.text;
      else if (ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) || ts.isClassExpression(p) || ts.isFunctionExpression(p)) n = propName(p.name);
      else if (ts.isPropertyAssignment(p)) {
        const k = propName(p.name);
        if (keyHint(k) == null) n = k;
      }
      if (n) names.unshift(n);
    }
    return names.length ? names.join('.') : null;
  }

  function emit(builder, node, hint, extraSkip) {
    const key = `${node.pos}:${node.end}`;
    if (seen.has(key)) return;
    seen.add(key);
    const item = finish(builder, file, hint, symbolOf(node), extraSkip);
    if (item) items.push(item);
  }

  /** The text of a stringish expression; strings inside its computed parts are emitted as their own items. */
  function textOf(e, hint) {
    e = strip(e);
    const b = new TextBuilder();
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) {
      const p = at(e.getStart(sf) + 1);
      b.add(e.text, p.line, p.col);
      seen.add(`${e.pos}:${e.end}`);
    } else if (ts.isTemplateExpression(e)) {
      let p = at(e.head.getStart(sf) + 1);
      b.add(e.head.text, p.line, p.col);
      for (const span of e.templateSpans) {
        p = at(span.expression.getStart(sf));
        b.ph(p.line, p.col);
        leaves(span.expression, hint);
        p = at(span.literal.getStart(sf) + 1);
        b.add(span.literal.text, p.line, p.col);
      }
      seen.add(`${e.pos}:${e.end}`);
    } else if (isPlus(e)) {
      for (const part of plusParts(e)) {
        const s = strip(part);
        if (isLiteralText(s) || (ts.isParenthesizedExpression(part) && isStringish(part))) b.append(textOf(s, hint));
        else {
          const p = at(part.getStart(sf));
          b.ph(p.line, p.col);
          leaves(part, hint);
        }
      }
      seen.add(`${e.pos}:${e.end}`);
    }
    return b;
  }

  /** Emits every text an expression can evaluate to: literals, templates, + chains, and ?: / || / ?? / && branches. */
  function leaves(e, hint, extraSkip) {
    e = strip(e);
    if (!e) return;
    if (isStringish(e)) {
      const key = `${e.pos}:${e.end}`;
      if (seen.has(key)) return;
      const b = textOf(e, hint);
      seen.delete(key);
      emit(b, e, hint, extraSkip);
    } else if (ts.isConditionalExpression(e)) {
      leaves(e.whenTrue, hint, extraSkip);
      leaves(e.whenFalse, hint, extraSkip);
    } else if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) leaves(e.right, hint, extraSkip);
      else if (k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken) {
        leaves(e.left, hint, extraSkip);
        leaves(e.right, hint, extraSkip);
      }
    }
  }

  const needsSpace = (t) => !/\s/.test(t.trim());
  // sub, detail, and info also key icon maps and tone tables ({ info: 'info' }, { info: 'M12 3a9 ...' }): a single
  // lowercase identifier or SVG path data there is not text
  const notSlotText = (t) => /^[a-z][A-Za-z0-9]*$/.test(t.trim()) || (SVG_PATH.test(t.trim()) && /\d/.test(t));
  const slotSkip = (key) => (key === 'name' ? needsSpace : key === 'sub' || key === 'detail' || key === 'info' ? notSlotText : undefined);

  /** A SCREAMING_CASE constant: its strings that read as copy (in objects, arrays, and branches too). */
  function constLeaves(e) {
    e = strip(e);
    if (!e) return;
    if (ts.isObjectLiteralExpression(e)) {
      // a slot key (label, desc, ...) belongs to the property rule, with its own kind hint
      for (const p of e.properties) if (ts.isPropertyAssignment(p) && keyHint(propName(p.name)) == null) constLeaves(p.initializer);
    } else if (ts.isArrayLiteralExpression(e)) {
      for (const el of e.elements) constLeaves(el);
    } else if (ts.isCallExpression(e) && e.arguments.length === 1 && /^(?:Object\.)?freeze$/.test(e.expression.getText(sf))) {
      constLeaves(e.arguments[0]);
    } else if (isStringish(e)) {
      leaves(e, 'auto', (t) => !constProse(t));
    } else if (ts.isConditionalExpression(e)) {
      constLeaves(e.whenTrue);
      constLeaves(e.whenFalse);
    }
  }

  function tagOf(el) {
    if (ts.isJsxFragment(el)) return '';
    const open = ts.isJsxElement(el) ? el.openingElement : el;
    return open.tagName.getText(sf);
  }
  const isDomTag = (tag) => /^[a-z][a-z0-9-]*$/.test(tag);
  /** True when an expression renders JSX ({cond && <b/>}): an element boundary, not an X in the sentence. */
  const hasJsx = (e) => {
    let found = false;
    const look = (n) => {
      if (found) return;
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) found = true;
      else ts.forEachChild(n, look);
    };
    look(e);
    return found;
  };
  const ariaHidden = (el) =>
    el.openingElement.attributes.properties.some(
      (a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'aria-hidden' && (!a.initializer || !/false/.test(a.initializer.getText(sf))),
    );
  /** True when an element's own text or string children have a letter (words, not a glyph like ● or «). */
  const hasWords = (el) =>
    el.children.some(
      (c) => (ts.isJsxText(c) && /\p{L}/u.test(c.text)) || (ts.isJsxExpression(c) && c.expression && isLiteralText(strip(c.expression)) && /\p{L}/u.test(c.expression.getText(sf).replace(/\$\{[^}]*\}/g, ''))),
    );

  /** Adds JSX text to a run with React's whitespace rule (lines trimmed, blank lines dropped, joined by a space). */
  function addJsxText(b, node) {
    const raw = source.slice(node.pos, node.end);
    const lines = [];
    const re = /\r\n|\n|\r/g;
    let last = 0;
    let m;
    while ((m = re.exec(raw))) {
      lines.push({ text: raw.slice(last, m.index), off: last });
      last = m.index + m[0].length;
    }
    lines.push({ text: raw.slice(last), off: last });
    let lastNonEmpty = 0;
    lines.forEach((l, i) => {
      if (/[^ \t]/.test(l.text)) lastNonEmpty = i;
    });
    lines.forEach((l, i) => {
      let t = l.text.replace(/\t/g, ' ');
      let off = l.off;
      if (i !== 0) {
        const lead = t.length - t.replace(/^ +/, '').length;
        t = t.slice(lead);
        off += lead;
      }
      if (i !== lines.length - 1) t = t.replace(/ +$/, '');
      if (!t) return;
      const p = at(node.pos + off);
      b.add(decodeEntities(t), p.line, p.col);
      if (i !== lastNonEmpty) b.join(' ', p.line, p.col + t.length);
    });
  }

  /** One element's text runs: text and inline children join; a block child or component ends the run. */
  function jsxRuns(el) {
    const tag = tagOf(el);
    const hint = HEADING_TAGS.has(tag) ? 'heading' : LABEL_TAGS.has(tag) ? 'label' : SENTENCE_TAGS.has(tag) ? 'sentence' : 'auto';
    let b = new TextBuilder();
    const flush = () => {
      if (b.parts.some((p) => !p.ph && p.text.trim())) {
        const item = finish(b, file, hint, symbolOf(el));
        if (item) items.push(item);
      }
      b = new TextBuilder();
    };
    // Elements on lines of their own (<span>3</span>, then <span>steps done</span> on the next line) render with no
    // space between them, and the layout (flex, a block, a gap) shows them apart, so their text joins with a space.
    // Text that touches an element on one line (<b>Bold</b>.) joins as it renders. lastEl: the last content was an
    // inline element; gap: whitespace with a line break (which React drops) came after the last content.
    let lastEl = false;
    let gap = false;
    const space = (node) => {
      const p = at(node.getStart(sf));
      const n = b.parts.length;
      b.join(' ', p.line, p.col);
      if (b.parts.length > n) b.parts[n].elementGap = true;
    };
    const walk = (children) => {
      for (const c of children) {
        if (ts.isJsxText(c)) {
          const raw = source.slice(c.pos, c.end);
          if (!/\S/.test(raw)) {
            if (/[\r\n]/.test(raw)) gap = true;
            else addJsxText(b, c);
            continue;
          }
          if (lastEl && (gap || /^\s*[\r\n]/.test(raw))) space(c);
          addJsxText(b, c);
          lastEl = false;
          gap = /[\r\n]\s*$/.test(raw);
        } else if (ts.isJsxExpression(c)) {
          if (!c.expression) continue;
          if (!isStringish(c.expression) && hasJsx(c.expression)) {
            flush();
            lastEl = gap = false;
            continue;
          }
          if (lastEl && gap) space(c);
          if (isStringish(c.expression)) b.append(textOf(c.expression, hint));
          else {
            const p = at(c.expression.getStart(sf));
            b.ph(p.line, p.col);
          }
          lastEl = gap = false;
        } else if (ts.isJsxFragment(c)) {
          consumed.add(c);
          walk(c.children);
        } else if (ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c)) {
          const t = tagOf(c);
          if (CODE_TAGS.has(t)) {
            consumed.add(c);
            if (gap) space(c);
            const p = at(c.getStart(sf));
            b.ph(p.line, p.col);
            lastEl = true;
            gap = false;
          } else if (INLINE_TAGS.has(t)) {
            if (ts.isJsxElement(c) && ariaHidden(c)) {
              // aria-hidden decoration is not part of the sentence: a glyph (● ✓ «) is left out, and words (a visual
              // label beside an sr-only one, a unit, a key hint) are still on screen, so they are an item of their own
              if (hasWords(c)) {
                flush();
                lastEl = gap = false;
              } else consumed.add(c);
            } else {
              consumed.add(c);
              if (gap) space(c);
              lastEl = gap = false;
              if (ts.isJsxElement(c)) walk(c.children);
              lastEl = true;
              gap = false;
            }
          } else {
            flush();
            lastEl = gap = false;
          }
        }
      }
    };
    walk(el.children);
    flush();
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) return;
    if (ts.isExportDeclaration(node)) return;
    if (ts.isTypeNode(node)) return;

    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      const tag = tagOf(node);
      if (CODE_TAGS.has(tag)) {
        visit(node.openingElement);
        return;
      }
      if (!consumed.has(node)) jsxRuns(node);
    } else if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      const tag = tagOf(node.parent.parent);
      let hint = keyHint(name);
      if (name === 'title' && isDomTag(tag)) hint = 'sentence';
      const init = node.initializer;
      if (hint && init) {
        const skip = slotSkip(name);
        if (ts.isStringLiteral(init)) leaves(init, hint, skip);
        else if (ts.isJsxExpression(init) && init.expression) leaves(init.expression, hint, skip);
      }
    } else if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      if (!isStringish(node.expression)) leaves(node.expression, 'auto');
    } else if (ts.isPropertyAssignment(node)) {
      const key = propName(node.name);
      const hint = keyHint(key);
      if (hint) leaves(node.initializer, hint, slotSkip(key));
    } else if ((ts.isBindingElement(node) || ts.isParameter(node)) && node.initializer) {
      const key = ts.isBindingElement(node) ? propName(node.propertyName ?? node.name) : propName(node.name);
      const hint = keyHint(key);
      if (hint) leaves(node.initializer, hint, slotSkip(key));
    } else if (ts.isCallExpression(node) && node.arguments.length) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
      if (name === 'fail') for (const a of node.arguments) leaves(a, 'sentence');
      else if (name && CALLS.test(name)) leaves(node.arguments[0], 'sentence');
    } else if (ipc && ts.isThrowStatement(node) && node.expression) {
      const e = strip(node.expression);
      if (ts.isNewExpression(e) && ts.isIdentifier(e.expression) && /Error$/.test(e.expression.text) && e.arguments?.length) leaves(e.arguments[0], 'sentence');
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && SCREAMING.test(node.name.text) && node.initializer) {
      constLeaves(node.initializer);
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  items.sort((a, b) => a.line - b.line || a.col - b.col);
  return items;
}

// ------------------------------------------------------------------------------------------------ Java

const JAVA_TYPE_KW = new Set(['class', 'interface', 'enum', '@interface']);
const JAVA_MODIFIERS = new Set(['public', 'protected', 'private', 'static', 'final', 'abstract', 'synchronized', 'native', 'transient', 'volatile', 'strictfp', 'default']);
const TWO_CHAR = new Set(['+=', '++', '==', '!=', '<=', '>=', '&&', '||', '->', '::', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '--']);

function cookJava(body) {
  return body.replace(/\\(u+[0-9a-fA-F]{4}|[0-7]{1,3}|.)/g, (m, e) => {
    if (e[0] === 'u') return String.fromCharCode(parseInt(e.replace(/^u+/, ''), 16));
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8));
    return { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', s: ' ' }[e] ?? e;
  });
}

/** Java tokens: str, chr, id, num, p (punctuation), doc (Javadoc), ann (an annotation name). */
function tokenizeJava(src) {
  const toks = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f') {
      i++;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      if (src[i + 2] === '*' && src[i + 3] !== '/') toks.push({ t: 'doc', start: i, end: stop, v: src.slice(i, stop) });
      i = stop;
    } else if (c === '"' && src.startsWith('"""', i)) {
      const end = src.indexOf('"""', i + 3);
      const stop = end < 0 ? n : end + 3;
      let body = src.slice(i + 3, end < 0 ? n : end);
      body = body.replace(/^[ \t]*\r?\n/, '');
      toks.push({ t: 'str', start: i, end: stop, v: cookJava(body), bodyStart: i + 3 });
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      toks.push({ t: c === '"' ? 'str' : 'chr', start: i, end: j + 1, v: cookJava(src.slice(i + 1, j)), bodyStart: i + 1 });
      i = j + 1;
    } else if (c === '@') {
      let j = i + 1;
      while (j < n && /\s/.test(src[j])) j++;
      const m = /^[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*/.exec(src.slice(j, j + 200));
      if (m && m[0] === 'interface') toks.push({ t: 'id', start: i, end: j + m[0].length, v: '@interface' });
      else toks.push({ t: 'ann', start: i, end: j + (m ? m[0].length : 0), v: m ? m[0] : '' });
      i = j + (m ? m[0].length : 0);
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(src[j])) j++;
      toks.push({ t: 'id', start: i, end: j, v: src.slice(i, j) });
      i = j;
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i + 1;
      while (j < n && /[\w.]/.test(src[j])) j++;
      toks.push({ t: 'num', start: i, end: j, v: src.slice(i, j) });
      i = j;
    } else {
      const two = src.slice(i, i + 2);
      const v = TWO_CHAR.has(two) ? two : c;
      toks.push({ t: 'p', start: i, end: i + v.length, v });
      i += v.length;
    }
  }
  // Annotations and their arguments are not text: drop `@Name` and a following (...) group.
  const out = [];
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    if (tk.t !== 'ann') {
      out.push(tk);
      continue;
    }
    if (toks[k + 1] && toks[k + 1].t === 'p' && toks[k + 1].v === '(') {
      let depth = 0;
      let j = k + 1;
      for (; j < toks.length; j++) {
        if (toks[j].t === 'p' && toks[j].v === '(') depth++;
        else if (toks[j].t === 'p' && toks[j].v === ')' && --depth === 0) break;
      }
      k = j;
    }
  }
  return out;
}

/** Javadoc text: one builder per paragraph and per block tag (@param, @return, @throws keep their description). */
function javadocParts(tok, lc) {
  const raw = tok.v;
  const blocks = [];
  let cur = null;
  const start = () => {
    cur = new TextBuilder();
    blocks.push(cur);
  };
  const lineRe = /[^\r\n]*(?:\r\n|\n|\r|$)/g;
  let off = 0;
  let inPre = false;
  let m;
  let first = true;
  let carry = 0;
  while (off < raw.length && (m = lineRe.exec(raw)) && m[0].length) {
    let line = m[0].replace(/[\r\n]+$/, '');
    let col = 0;
    if (first) {
      col = 3;
      line = line.slice(3);
      first = false;
    }
    const lead = /^[ \t]*\*?(?!\/)[ ]?/.exec(line)[0];
    if (/^[ \t]*\*\/?$/.test(line) && line.trim() === '*/') break;
    col += lead.length;
    line = line.slice(lead.length);
    const close = line.indexOf('*/');
    if (close >= 0) line = line.slice(0, close);
    const abs = tok.start + m.index + col;
    off = m.index + m[0].length;
    if (/<pre\b/i.test(line)) inPre = true;
    if (inPre) {
      if (/<\/pre>/i.test(line)) inPre = false;
      continue;
    }
    if (!line.trim()) {
      cur = null;
      continue;
    }
    let text = line;
    let shift = 0;
    const tag = /^\s*@(\w+)\s*/.exec(text);
    if (tag) {
      const name = tag[1];
      if (!['param', 'return', 'throws', 'exception', 'deprecated'].includes(name)) {
        cur = { skip: true, parts: [] };
        continue;
      }
      shift = tag[0].length;
      text = text.slice(shift);
      if (name === 'param' || name === 'throws' || name === 'exception') {
        const w = /^\S+\s*/.exec(text);
        if (w) {
          shift += w[0].length;
          text = text.slice(w[0].length);
        }
      }
      start();
    } else if (/^\s*<p>/i.test(text) || !cur) {
      start();
    } else if (cur.skip) {
      continue;
    }
    if (cur.skip) continue;
    const p = lc(abs + shift);
    if (cur.parts.length && !carry) cur.join(' ', p.line, p.col);
    carry = javadocInline(cur, text, p.line, p.col, carry);
  }
  return blocks.filter((b) => !b.skip);
}

/**
 * Inline Javadoc: {@code x} and {@value} are X, {@link ref label} is its label, HTML tags are dropped. carry is the
 * brace depth of an inline tag left open on the previous line (its rest is skipped); returns the depth left open here.
 */
function javadocInline(b, text, line, col, carry = 0) {
  let i = 0;
  if (carry > 0) {
    for (; i < text.length && carry > 0; i++) {
      if (text[i] === '{') carry++;
      else if (text[i] === '}') carry--;
    }
    if (carry > 0) return carry;
  }
  let buf = '';
  let bufAt = 0;
  const flush = () => {
    if (buf) b.add(decodeEntities(buf), line, col + bufAt);
    buf = '';
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '{' && text[i + 1] === '@') {
      let depth = 0;
      let j = i;
      for (; j < text.length; j++) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}' && --depth === 0) break;
      }
      if (j >= text.length) {
        flush();
        b.ph(line, col + i);
        return depth;
      }
      const inner = text.slice(i + 2, j);
      const m = /^(\w+)\s*([\s\S]*)$/.exec(inner) ?? ['', '', ''];
      flush();
      if (m[1] === 'literal') b.add(m[2], line, col + i);
      else if ((m[1] === 'link' || m[1] === 'linkplain') && /\s/.test(m[2].trim())) {
        const label = m[2].trim().replace(/^\S+\s+/, '');
        b.add(label, line, col + i);
      } else if (m[1] !== 'inheritDoc') b.ph(line, col + i);
      i = j + 1;
      continue;
    }
    if (c === '<') {
      const tag = /^<\/?[A-Za-z][\w-]*(?:\s[^>]*)?\/?>/.exec(text.slice(i));
      if (tag) {
        flush();
        if (/^<\/?(?:p|br|li|ul|ol)\b/i.test(tag[0]) && b.parts.length) b.join(' ', line, col + i);
        i += tag[0].length;
        continue;
      }
    }
    if (!buf) bufAt = i;
    buf += c;
    i++;
  }
  flush();
  return 0;
}

/** Drops HTML from a Java string (KineticCore rootPage): style and script blocks go, <code> is X, tags go. */
function htmlText(text) {
  return decodeEntities(
    text
      .replace(/<(style|script)\b[\s\S]*?(?:<\/\1>|$)/gi, ' ')
      .replace(/<code>[\s\S]*?<\/code>/gi, 'X')
      .replace(/<!doctype[^>]*>/gi, ' ')
      // inline tags join the words around them; any other tag is a break
      .replace(/<\/?(?:b|strong|em|i|a|span|abbr|small|sub|sup|u|mark)(?:\s[^>]*)?>/gi, '')
      .replace(/<\/?[A-Za-z][\w-]*(?:\s[^>]*)?\/?>/g, ' ')
      // a tag cut by the + chain or by append(): `<a href="` at the end, `">` at the start
      .replace(/<[A-Za-z][\w-]*\s[^>]*$/, ' ')
      .replace(/^[^<>]*?"\s*\/?>/, ' '),
  )
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const JAVA_SKIP = (t) => {
  const plain = t.replace(FORMAT_SPEC, '').replace(/\bX\b/g, '');
  if (!/\p{L}/u.test(plain)) return true;
  if (/^[a-z]+\/[\w.+-]+(?:\s*;.*)?$/i.test(t)) return true;
  return CODE_LIKE(t);
};

export function extractJava(path, source) {
  const file = path.split('\\').join('/');
  const lc = lineCols(source);
  const toks = tokenizeJava(source);
  const items = [];

  // Pass 1: structure. Frames: type {name, tkind, api, decl}, member {name}, expr {name} (a field's initializer
  // braces, an anonymous class in a field), block {}. Declarations are parsed only directly in a type body.
  const stack = [];
  const newDecl = (frame) => ({ frame, mods: new Set(), sawEq: false, declName: null, paren: 0, angle: 0, typeKw: null, typeName: null, doc: null, prev: null });
  const top = newDecl(null);
  const levelDecl = () => (stack.length === 0 ? top : stack[stack.length - 1].kind === 'type' ? stack[stack.length - 1].decl : null);
  const typePath = () => stack.filter((f) => f.kind === 'type').map((f) => f.name);
  const symbolNow = () => {
    const names = [];
    let member = null;
    for (const f of stack) {
      if (f.kind === 'type') {
        names.push(f.name);
        member = null;
      } else if ((f.kind === 'member' || f.kind === 'expr') && member == null) member = f.name;
    }
    const d = levelDecl();
    if (d && stack.length) member = d.declName;
    if (member) names.push(member);
    return names.length ? names.join('.') : null;
  };
  const isPublicDecl = (d) => {
    const f = d.frame;
    if (d.mods.has('public')) return true;
    if (f && (f.tkind === 'interface' || f.tkind === '@interface') && !d.mods.has('private')) return true;
    if (f && f.tkind === 'enum' && f.inConsts && d.mods.size === 0 && !d.typeKw) return true;
    return false;
  };
  const resolveDoc = (d) => {
    if (!d.doc) return;
    const doc = d.doc;
    d.doc = null;
    const name = d.typeName ?? d.declName;
    const api = isPublicDecl(d) && (d.frame ? d.frame.api : true);
    if (!api || !name) return;
    const symbol = [...typePath(), name].join('.');
    for (const b of javadocParts(doc, lc)) {
      const item = finish(b, file, 'javadoc', symbol);
      if (item) items.push(item);
    }
  };
  const reset = (d) => {
    const fresh = newDecl(d.frame);
    Object.assign(d, fresh);
  };

  const code = [];
  for (const tk of toks) {
    if (tk.t === 'doc') {
      const d = levelDecl();
      if (d) {
        reset(d);
        d.doc = tk;
      }
      continue;
    }
    tk.sym = symbolNow();
    code.push(tk);
    const d = levelDecl();
    const isP = (v) => tk.t === 'p' && tk.v === v;
    if (isP('{')) {
      if (d && d.typeName && d.paren === 0 && !d.sawEq) {
        resolveDoc(d);
        const parent = d.frame;
        const api = (d.mods.has('public') || (parent != null && (parent.tkind === 'interface' || parent.tkind === '@interface'))) && (parent ? parent.api : true);
        const frame = { kind: 'type', name: d.typeName, tkind: d.typeKw, api, inConsts: d.typeKw === 'enum' };
        frame.decl = newDecl(frame);
        reset(d);
        stack.push(frame);
      } else if (d && (d.sawEq || d.paren > 0)) {
        stack.push({ kind: 'expr', name: d.declName });
      } else if (d) {
        resolveDoc(d);
        stack.push({ kind: 'member', name: d.declName, owner: d });
      } else {
        stack.push({ kind: 'block' });
      }
      continue;
    }
    if (isP('}')) {
      const f = stack.pop();
      if (f && (f.kind === 'type' || f.kind === 'member')) {
        const pd = levelDecl();
        if (pd) reset(pd);
      }
      continue;
    }
    if (!d) continue;
    if (isP('(')) {
      if (d.paren === 0 && !d.sawEq && d.prev && d.prev.t === 'id' && !JAVA_MODIFIERS.has(d.prev.v)) {
        d.declName = d.prev.v;
        resolveDoc(d);
      }
      d.paren++;
    } else if (isP(')')) {
      d.paren = Math.max(0, d.paren - 1);
    } else if ((isP('<') || isP('>')) && !d.sawEq && d.paren === 0) {
      d.angle = Math.max(0, (d.angle ?? 0) + (tk.v === '<' ? 1 : -1)); // generics: Map<String, String> is one type
    } else if (d.angle > 0 && !d.sawEq && d.paren === 0) {
      // inside <...>: type names, not the declaration's name
    } else if (isP('=') && d.paren === 0) {
      if (!d.sawEq && d.prev && d.prev.t === 'id') {
        d.declName = d.prev.v;
        resolveDoc(d);
      }
      d.sawEq = true;
    } else if (isP(',') && d.paren === 0) {
      if (!d.sawEq && d.prev && d.prev.t === 'id') {
        d.declName = d.prev.v;
        resolveDoc(d);
      }
      d.sawEq = false;
    } else if (isP(';') && d.paren === 0) {
      if (!d.sawEq && d.prev && d.prev.t === 'id') {
        d.declName = d.prev.v;
        resolveDoc(d);
      }
      if (d.frame && d.frame.tkind === 'enum') d.frame.inConsts = false;
      reset(d);
      continue;
    } else if (tk.t === 'id' && d.paren === 0 && !d.sawEq) {
      if (JAVA_TYPE_KW.has(tk.v) && !(d.prev && d.prev.t === 'p' && d.prev.v === '.')) d.typeKw = tk.v;
      else if (d.typeKw && !d.typeName) {
        d.typeName = tk.v;
        resolveDoc(d);
      } else if (JAVA_MODIFIERS.has(tk.v)) d.mods.add(tk.v);
    }
    d.prev = tk;
  }

  // Pass 2: string literals, a `+` chain of literals and values as one item (values as X).
  const match = new Array(code.length).fill(-1);
  const open = [];
  for (let k = 0; k < code.length; k++) {
    const tk = code[k];
    if (tk.t !== 'p') continue;
    if (tk.v === '(' || tk.v === '[' || tk.v === '{') open.push(k);
    else if (tk.v === ')' || tk.v === ']' || tk.v === '}') {
      const o = open.pop();
      if (o != null) {
        match[o] = k;
        match[k] = o;
      }
    }
  }
  const isP = (k, v) => code[k] && code[k].t === 'p' && code[k].v === v;
  /** Postfix .name, (args), [index] after an operand. */
  const postfix = (k) => {
    let any = false;
    for (;;) {
      if (isP(k, '.') && code[k + 1] && code[k + 1].t === 'id') {
        k += 2;
        any = true;
      } else if ((isP(k, '(') || isP(k, '[')) && match[k] > k) {
        k = match[k] + 1;
        any = true;
      } else return { k, any };
    }
  };
  /** One operand starting at k: {end, literal} (literal = a plain string token), or null. */
  const operand = (k) => {
    const tk = code[k];
    if (!tk) return null;
    if (tk.t === 'str' || tk.t === 'chr' || tk.t === 'num') {
      const pf = postfix(k + 1);
      return { end: pf.k, literal: tk.t === 'str' && !pf.any };
    }
    if (tk.t === 'id') {
      let j = k + 1;
      if (tk.v === 'new') {
        while (code[j] && (code[j].t === 'id' || isP(j, '.'))) j++;
        if (isP(j, '<')) {
          let depth = 0;
          for (; j < code.length; j++) {
            if (isP(j, '<')) depth++;
            else if (isP(j, '>') && --depth === 0) break;
          }
          j++;
        }
      }
      return { end: postfix(j).k, literal: false };
    }
    if (tk.t === 'p' && tk.v === '(' && match[k] > k) {
      const close = match[k];
      const inner = code.slice(k + 1, close);
      const cast = inner.length > 0 && inner.every((t) => t.t === 'id' || (t.t === 'p' && (t.v === '.' || t.v === '[' || t.v === ']' || t.v === '<' || t.v === '>')));
      if (cast && code[close + 1] && (code[close + 1].t !== 'p' || code[close + 1].v === '(')) {
        const o = operand(close + 1);
        if (o) return { end: o.end, literal: false };
      }
      return { end: postfix(close + 1).k, literal: false };
    }
    if (tk.t === 'p' && (tk.v === '-' || tk.v === '!' || tk.v === '~')) {
      const o = operand(k + 1);
      return o ? { end: o.end, literal: false } : null;
    }
    return null;
  };

  const used = new Set();
  for (let k = 0; k < code.length; k++) {
    if (code[k].t === 'str' && used.has(k)) continue;
    const ops = [];
    let o = operand(k);
    if (!o) continue;
    ops.push({ start: k, ...o });
    while (o && isP(o.end, '+')) {
      const next = operand(o.end + 1);
      if (!next) break;
      ops.push({ start: o.end + 1, ...next });
      o = next;
    }
    const lits = ops.filter((op) => op.literal && !used.has(op.start));
    if (!lits.length) continue;
    const b = new TextBuilder();
    let literalText = '';
    for (const op of ops) {
      const tk = code[op.start];
      if (op.literal) {
        used.add(op.start);
        const p = lc(tk.bodyStart);
        b.add(tk.v, p.line, p.col);
        literalText += tk.v;
      } else {
        const p = lc(tk.start);
        b.ph(p.line, p.col);
      }
    }
    if (!/\s/.test(literalText) || !/\p{L}/u.test(literalText)) continue;
    const symbol = code[ops.find((op) => op.literal).start].sym;
    let builder = b;
    if (/<\/?[A-Za-z][\w-]*(?:\s[^>]*)?\/?>|<!doctype|<[A-Za-z][\w-]*\s[^>]*=\s*"?$|^"\s*\/?>/i.test(b.text)) {
      const first = b.parts.find((p) => !p.ph) ?? b.parts[0];
      builder = new TextBuilder().add(htmlText(b.text), first.line, first.col);
      if (!/[A-Za-z]/.test(builder.text.replace(/\bX\b/g, ''))) continue;
    }
    const item = finish(builder, file, 'sentence', symbol, JAVA_SKIP);
    if (item) items.push(item);
    k = ops[ops.length - 1].start;
  }

  items.sort((a, b) => a.line - b.line || a.col - b.col);
  return items;
}

// ------------------------------------------------------------------------------------------------ Markdown

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** In a list item a fence is indented with the item's content, often 4 or more spaces. */
const LIST_FENCE = /^[ \t]*(`{3,}|~{3,})/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})\s*$/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)/;
const REF_DEF = /^ {0,3}\[[^\]]+\]:\s*\S/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$|^\s*\|\s*:?-+:?\s*\|?\s*$/;

/** Inline Markdown into a builder: code spans and URLs are X, links keep their text, tags go, escapes resolve. */
function mdInline(b, text, line, col) {
  let i = 0;
  let buf = '';
  let bufAt = 0;
  const flush = () => {
    if (buf) b.add(buf, line, col + bufAt);
    buf = '';
  };
  const put = (s, at) => {
    if (!buf) bufAt = at;
    buf += s;
  };
  const closeBracket = (from, openCh, closeCh) => {
    let depth = 0;
    for (let j = from; j < text.length; j++) {
      const c = text[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '`') {
        const run = /^`+/.exec(text.slice(j))[0];
        const end = text.indexOf(run, j + run.length);
        if (end > 0) j = end + run.length - 1;
        continue;
      }
      if (c === openCh) depth++;
      else if (c === closeCh && --depth === 0) return j;
    }
    return -1;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|<>~"']/.test(text[i + 1])) {
      put(text[i + 1], i + 1);
      i += 2;
      continue;
    }
    if (c === '`') {
      const run = /^`+/.exec(text.slice(i))[0];
      let end = -1;
      for (let j = i + run.length; j < text.length; j++) {
        if (text[j] !== '`') continue;
        const r = /^`+/.exec(text.slice(j))[0];
        if (r.length === run.length) {
          end = j;
          break;
        }
        j += r.length - 1;
      }
      if (end >= 0) {
        flush();
        b.ph(line, col + i);
        i = end + run.length;
        continue;
      }
      put(run, i);
      i += run.length;
      continue;
    }
    if (c === '[' || (c === '!' && text[i + 1] === '[')) {
      const s = c === '!' ? i + 1 : i;
      const close = closeBracket(s, '[', ']');
      if (close > s) {
        const after = text[close + 1];
        let end = -1;
        if (after === '(') end = closeBracket(close + 1, '(', ')');
        else if (after === '[') end = closeBracket(close + 1, '[', ']');
        if (end > close) {
          flush();
          mdInline(b, text.slice(s + 1, close), line, col + s + 1);
          i = end + 1;
          continue;
        }
      }
    }
    if (c === '<') {
      const auto = /^<(?:https?:|mailto:)[^>\s]+>/i.exec(text.slice(i));
      if (auto) {
        flush();
        b.ph(line, col + i);
        i += auto[0].length;
        continue;
      }
      // <code>, <kbd>, and <samp> are code, like a code span
      const codeTag = /^<(code|kbd|samp)\b[^>]*>[\s\S]*?<\/\1\s*>/i.exec(text.slice(i));
      if (codeTag) {
        flush();
        b.ph(line, col + i);
        i += codeTag[0].length;
        continue;
      }
      const tag =/^<\/?[A-Za-z][\w-]*(?:\s[^>]*)?\/?>/.exec(text.slice(i));
      if (tag) {
        flush();
        i += tag[0].length;
        continue;
      }
    }
    if ((c === 'h' || c === 'w') && (i === 0 || /[\s(]/.test(text[i - 1]))) {
      const url = /^(?:https?:\/\/|www\.)[^\s<>()[\]]*[^\s<>()[\].,;:!?'"]/i.exec(text.slice(i));
      if (url) {
        flush();
        b.ph(line, col + i);
        i += url[0].length;
        continue;
      }
    }
    if (c === '&') {
      const ent = /^&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.exec(text.slice(i));
      if (ent) {
        put(decodeEntities(ent[0]), i);
        i += ent[0].length;
        continue;
      }
    }
    put(c, i);
    i++;
  }
  flush();
}

/** Table cells of one row: [{text, col}] (0-based col), split on unescaped pipes outside code spans. */
function tableCells(line) {
  const cells = [];
  let start = 0;
  for (let j = 0; j < line.length; j++) {
    const c = line[j];
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '`') {
      const run = /^`+/.exec(line.slice(j))[0];
      const end = line.indexOf(run, j + run.length);
      if (end > 0) j = end + run.length - 1;
      continue;
    }
    if (c === '|') {
      cells.push({ text: line.slice(start, j), col: start });
      start = j + 1;
    }
  }
  cells.push({ text: line.slice(start), col: start });
  if (/^\s*\|/.test(line)) cells.shift();
  if (/\|\s*$/.test(line) && !/\\\|\s*$/.test(line)) cells.pop();
  return cells;
}

export function extractMarkdown(path, source) {
  const file = path.split('\\').join('/');
  const lines = source.split(/\r\n|\n|\r/);
  const items = [];
  let para = null;
  let paraKind = 'prose';
  const flush = () => {
    if (para) {
      const item = finish(para, file, paraKind, null);
      if (item) items.push(item);
    }
    para = null;
    paraKind = 'prose';
  };
  const emitLine = (text, lineNo, col, kind) => {
    const b = new TextBuilder();
    mdInline(b, text, lineNo, col);
    const item = finish(b, file, kind, null);
    if (item) items.push(item);
  };
  const addToPara = (text, lineNo, col) => {
    const t = text.replace(/[ \t]+$/, '');
    const lead = t.length - t.trimStart().length;
    if (!para) para = new TextBuilder();
    else {
      const last = para.parts[para.parts.length - 1];
      para.join(' ', last ? last.line : lineNo, last ? last.col + last.text.length : col);
    }
    mdInline(para, t.slice(lead), lineNo, col + lead);
  };

  let fence = null;
  let inComment = false;
  let inTable = false;
  let inList = false;
  let prevBlank = true;
  let frontMatter = lines[0] === '---';

  for (let n = 0; n < lines.length; n++) {
    const lineNo = n + 1;
    let line = lines[n];
    if (frontMatter) {
      if (n > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) frontMatter = false;
      continue;
    }
    if (fence) {
      const m = FENCE_CLOSE.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      continue;
    }
    // HTML comments, which may span lines: blanked (columns stay where they were).
    let scan = 0;
    for (;;) {
      if (inComment) {
        const end = line.indexOf('-->', scan);
        if (end < 0) {
          line = line.slice(0, scan) + ' '.repeat(line.length - scan);
          break;
        }
        line = line.slice(0, scan) + ' '.repeat(end + 3 - scan) + line.slice(end + 3);
        inComment = false;
        scan = end + 3;
      } else {
        const startC = line.indexOf('<!--', scan);
        if (startC < 0) break;
        inComment = true;
        scan = startC;
      }
    }
    // Block quotes: the content reads like any other line.
    let col0 = 0;
    const bq = /^(?: {0,3}>[ ]?)+/.exec(line);
    if (bq) {
      col0 = bq[0].length;
      line = line.slice(bq[0].length);
    }
    const blank = !line.trim();
    if (blank) {
      flush();
      inTable = false;
      prevBlank = true;
      continue;
    }
    const f = (inList ? LIST_FENCE : FENCE).exec(line);
    if (f) {
      flush();
      fence = f[1];
      prevBlank = false;
      continue;
    }
    if (prevBlank && !inList && /^(?: {4}|\t)/.test(line) && !para) {
      continue; // indented code block
    }
    prevBlank = false;
    const h = HEADING.exec(line);
    if (h) {
      flush();
      inList = false;
      const content = (h[2] ?? '').replace(/[ \t]+#+$/, '');
      if (content) emitLine(content, lineNo, col0 + line.indexOf(content, h[1].length) + 1, 'heading');
      continue;
    }
    if (para && SETEXT.test(line)) {
      // a setext underline: the paragraph above is a heading (in a list item, a --- line is a rule)
      if (!inList) paraKind = 'heading';
      flush();
      continue;
    }
    if (HR.test(line) && !para) {
      flush();
      continue;
    }
    if (REF_DEF.test(line)) {
      flush();
      continue;
    }
    const next = lines[n + 1] ?? '';
    if (line.includes('|') && TABLE_SEP.test(line)) {
      flush();
      inTable = true;
      continue;
    }
    if (/^\s*\|/.test(line) || (line.includes('|') && (inTable || TABLE_SEP.test(next)))) {
      flush();
      inTable = true;
      for (const cell of tableCells(line)) {
        const lead = cell.text.length - cell.text.trimStart().length;
        const text = cell.text.trim();
        if (text) emitLine(text, lineNo, col0 + cell.col + lead + 1, 'prose');
      }
      continue;
    }
    inTable = false;
    const li = LIST_ITEM.exec(line);
    if (li) {
      flush();
      inList = true;
      let rest = line.slice(li[0].length);
      let at = li[0].length;
      const task = /^\[[ xX]\][ \t]+/.exec(rest);
      if (task) {
        rest = rest.slice(task[0].length);
        at += task[0].length;
      }
      addToPara(rest, lineNo, col0 + at + 1);
      continue;
    }
    if (!/^\s/.test(line)) inList = inList && !!para;
    addToPara(line, lineNo, col0 + 1);
  }
  flush();
  return items;
}

// ------------------------------------------------------------------------------------------------ HTML

export function extractHtml(path, source) {
  const file = path.split('\\').join('/');
  const lc = lineCols(source);
  const items = [];
  const blankOut = (re) => {
    source = source.replace(re, (m) => m.replace(/[^\r\n]/g, ' '));
  };
  blankOut(/<!--[\s\S]*?-->/g);
  // script and style bodies are not text (the tags stay so their offsets hold)
  source = source.replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi, (m, a, _t, body, z) => a + body.replace(/[^\r\n]/g, ' ') + z);

  const push = (text, offset, hint) => {
    const lead = text.length - text.trimStart().length;
    const p = lc(offset + lead);
    const t = decodeEntities(text.trim().replace(/\s+/g, ' '));
    const item = finish(new TextBuilder().add(t, p.line, p.col), file, hint, null);
    if (item) items.push(item);
  };

  const tagRe = /<(\/?)([A-Za-z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g;
  const attrRe = /([^\s=>/]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  const bodyAt = source.search(/<body\b/i);
  let skipDepth = 0; // inside code, pre, script, style, title
  let last = 0;
  let m;
  while ((m = tagRe.exec(source))) {
    const textStart = last;
    const between = source.slice(textStart, m.index);
    if (skipDepth === 0 && (bodyAt < 0 || textStart >= bodyAt) && between.trim()) push(between, textStart, 'auto');
    last = m.index + m[0].length;
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (['code', 'pre', 'script', 'style', 'title'].includes(tag)) skipDepth = Math.max(0, skipDepth + (closing ? -1 : 1));
    if (closing) continue;
    const attrsAt = m.index + 1 + m[2].length;
    const attrs = {};
    let a;
    attrRe.lastIndex = 0;
    while ((a = attrRe.exec(m[3]))) {
      const value = a[3] ?? a[4] ?? a[5];
      if (value == null) continue;
      const valueAt = attrsAt + a.index + a[0].indexOf(a[2]) + (a[5] != null ? 0 : 1);
      attrs[a[1].toLowerCase()] = { value, at: valueAt };
    }
    if (tag === 'title') {
      const end = source.toLowerCase().indexOf('</title>', last);
      if (end > last) push(source.slice(last, end), last, 'label');
    }
    if (tag === 'meta' && attrs.name && /^(?:description|og:description)$/i.test(attrs.name.value) && attrs.content) {
      push(attrs.content.value, attrs.content.at, 'sentence');
    }
    for (const key of ['title', 'alt', 'aria-label', 'placeholder']) {
      if (attrs[key]) push(attrs[key].value, attrs[key].at, key === 'title' ? 'sentence' : 'label');
    }
  }
  items.sort((x, y) => x.line - y.line || x.col - y.col);
  return items;
}

// ------------------------------------------------------------------------------------------------ package.json, dispatch

/** app/package.json: its "description" (the installer and About text). */
export function extractPackageJson(path, source) {
  const file = path.split('\\').join('/');
  let pkg;
  try {
    pkg = JSON.parse(source);
  } catch {
    return [];
  }
  if (typeof pkg.description !== 'string') return [];
  const m = /"description"\s*:\s*"/.exec(source);
  const lc = lineCols(source);
  const p = m ? lc(m.index + m[0].length) : { line: 1, col: 1 };
  const item = finish(new TextBuilder().add(pkg.description, p.line, p.col), file, 'sentence', 'description');
  return item ? [item] : [];
}

/** The extractor for a file by its name, or [] for a file the copy lint does not read. */
export function extractFile(path, source) {
  const p = path.split('\\').join('/');
  if (/\.(?:tsx?|jsx?|mjs|cjs|mts|cts)$/i.test(p) && !/\.d\.ts$/i.test(p)) return extractTs(p, source);
  if (/\.java$/i.test(p)) return extractJava(p, source);
  if (/\.md$/i.test(p)) return extractMarkdown(p, source);
  if (/\.html?$/i.test(p)) return extractHtml(p, source);
  if (/(?:^|\/)package\.json$/i.test(p)) return extractPackageJson(p, source);
  return [];
}
