// Copy lint rule engine (item 6 S0; plan .claude/handoff/plans/item6-copy.md §2.2). Pure: no file system access,
// no TypeScript, no type checking. The extractors (extract.mjs) turn sources into text items and the CLI (lint.mjs)
// passes each one here with its kind, file, line, and the proper nouns (the nav page labels from
// app/src/pages/index.ts); the word lists come from spelling.json and terms.json next to this file.
//
//   checkText(text, ctx) -> Finding[]
//   ctx     = { kind: 'label' | 'sentence' | 'prose' | 'heading' | 'javadoc', file, line, properNouns, program }
//   Finding = { rule, level, col, text, suggestion, line, index }
//
// `col` is 1-based within the line of `text` that holds the match (for one-line text, within `text`); `line` is
// ctx.line (default 1) plus the newlines before the match, and `index` is the 0-based offset into `text`. `text` is
// the snippet that broke the rule and `suggestion` its fix. The checker never rewrites anything: an agent reads every
// finding in context and may add an allow entry with a reason instead.
//
// Rules and the kinds they read (unknown kinds are read as 'sentence'):
//   us-spelling     error    every kind      British spellings from spelling.json, whole words only (no -ise regex)
//   oxford-comma    error    not javadoc     three or more short items joined by and/or need a comma before it;
//                                            in code, build such lists with listText() from app/src/lib/text.ts
//   sentence-case   error    label, heading  only the first word and proper nouns capitalized
//   no-exclamation  error    not javadoc     no ! ending a word ("Saved!"); a lone ! badge glyph, !=, ![image], and
//                                            code are fine
//   terms           error    every kind      banned variants of the canonical terms in terms.json
//   vs-period       warning  not javadoc     "vs" needs a period; prose may prefer "versus" or "or"
//   double-space    warning  label, sentence two spaces inside a UI string
//   ellipsis        warning  label, sentence "..." should be "…"
//   plain-latin     warning  not javadoc     "e.g." and "i.e." read as "for example" and "that is"
//   capital-first   error    label           a label starts with a capital (the 1.9.4 rule); code, units, numbers,
//                                            and camelCase names (kP, goBILDA) may start it; only for ctx.program
//                                            'frc' for now (on shared and FTC code it would flag composed fragments)
//   program-noun    error    label, sentence a program noun (FTC, OpMode, Control Hub, Driver Hub) written into
//                                            shared UI text instead of vocab(key) (app/src/lib/vocab.ts); only for
//                                            ctx.program 'shared' (the lint passes it for app code)
//
// Word lists are keyed by program (FRC plan P11): terms.json `programs.<id>` adds terms, proper nouns, and program
// nouns to the shared lists.  ctx.program picks them: 'ftc' or 'frc' reads the shared lists plus that program's,
// 'shared' (code both programs run) reads every program's, and no program reads the shared lists alone.
import spellingData from './spelling.json' with { type: 'json' };
import termsData from './terms.json' with { type: 'json' };

const ALL = ['label', 'sentence', 'prose', 'heading', 'javadoc'];
const NOT_JAVADOC = ['label', 'sentence', 'prose', 'heading'];

/** Rule id -> level, the kinds it reads, and a one-line description (for the CLI and README). */
export const RULES = {
  'us-spelling': { level: 'error', kinds: ALL, desc: 'American spelling (spelling.json, whole words)' },
  'oxford-comma': {
    level: 'error',
    kinds: NOT_JAVADOC,
    desc: 'Comma before and/or in a list of three or more (listText in app/src/lib/text.ts)',
  },
  'sentence-case': {
    level: 'error',
    kinds: ['label', 'heading'],
    desc: 'Labels and headings: only the first word and proper nouns capitalized',
  },
  'no-exclamation': { level: 'error', kinds: NOT_JAVADOC, desc: 'No exclamation points in visible text' },
  terms: { level: 'error', kinds: ALL, desc: 'Canonical terms (terms.json)' },
  'vs-period': { level: 'warning', kinds: NOT_JAVADOC, desc: '"vs." with a period; prose may prefer "versus" or "or"' },
  'double-space': { level: 'warning', kinds: ['label', 'sentence'], desc: 'One space between words in UI strings' },
  ellipsis: { level: 'warning', kinds: ['label', 'sentence'], desc: 'Use "…", not "..."' },
  'plain-latin': { level: 'warning', kinds: NOT_JAVADOC, desc: '"for example" and "that is" instead of "e.g." and "i.e."' },
  'capital-first': { level: 'error', kinds: ['label'], desc: 'Labels start with a capital letter' },
  'program-noun': {
    level: 'error',
    kinds: ['label', 'sentence'],
    desc: 'Shared UI text names the program through vocab(key) (app/src/lib/vocab.ts), not a hard-coded noun',
  },
};

// ------------------------------------------------------------------------------------------------ word lists

const SPELLING = new Map(Object.entries(spellingData.words).map(([k, v]) => [k.toLowerCase(), v]));

/** The programs with word lists of their own (terms.json `programs`): ftc, frc. */
export const PROGRAMS = Object.freeze(Object.keys(termsData.programs ?? {}).filter((k) => !k.startsWith('$')));
const programLists = (program) =>
  program === 'shared' ? PROGRAMS.map((p) => termsData.programs[p]) : PROGRAMS.includes(program) ? [termsData.programs[program]] : [];

// A term is fine as written canonically, as its plural, in all caps (a mono caps header such as "LIMELIGHT (SIM)"),
// or as one of its extra allowed forms.
function buildTerms(list) {
  const terms = list.map((t) => {
    const forms = [t.canonical, ...(t.plural ? [t.plural] : [])];
    return { ...t, allow: new Set([...forms, ...forms.map((f) => f.toUpperCase()), ...(t.allow ?? [])]) };
  });
  // One pass for every term: group i + 1 is terms[i] (the patterns have no capture groups of their own).
  const re = new RegExp(`(?<![A-Za-z0-9_])(?:${terms.map((t) => `(${t.pattern})`).join('|')})(?![A-Za-z0-9_])`, 'gi');
  return { terms, re };
}
const termsCache = new Map();
/** The terms for a program: the shared ones plus the program's own (cached). */
function termsFor(program) {
  const key = program ?? '';
  if (!termsCache.has(key)) termsCache.set(key, buildTerms([...termsData.terms, ...programLists(program).flatMap((p) => p.terms ?? [])]));
  return termsCache.get(key);
}

/** The program nouns shared UI text must take from vocab(key): every program's, longest first, as one RegExp. */
export const PROGRAM_NOUNS = Object.freeze([...new Set(PROGRAMS.flatMap((p) => termsData.programs[p].programNouns ?? []))]);

const THIRD_PARTY = termsData.thirdPartyNames.names;

/** The proper nouns the sentence-case rule knows for a program: terms.json properNouns and the capitalized terms. */
function properNounsFor(program) {
  const lists = programLists(program);
  return [
    ...new Set([
      ...termsData.properNouns,
      ...lists.flatMap((p) => p.properNouns ?? []),
      ...[...termsData.terms, ...lists.flatMap((p) => p.terms ?? [])].flatMap((t) => [t.canonical, t.plural]).filter((s) => s && /^\p{Lu}/u.test(s)),
    ]),
  ];
}
/** The proper nouns the sentence-case rule knows without ctx: terms.json properNouns and the capitalized terms. */
export const DEFAULT_PROPER_NOUNS = Object.freeze(properNounsFor(undefined));

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-phrase alternation, longest first (so "Build > Make Project" wins over "Make Project"); null for none. */
const phrasesRe = (list, flags) => {
  const sorted = [...new Set(list)].sort((a, b) => b.length - a.length);
  return sorted.length ? new RegExp(`(?<![A-Za-z0-9_])(?:${sorted.map(escapeRe).join('|')})(?![A-Za-z0-9_])`, flags) : null;
};
const THIRD_PARTY_RE = phrasesRe(THIRD_PARTY, 'gi');

/** Proper-noun data per program and ctx.properNouns list (cached: the CLI passes the same array for every item). */
const nounCaches = new Map();
const defaultNouns = new Map();
function buildNouns(extra, program) {
  const singles = new Set();
  const phrases = [];
  for (const n of [...(program === undefined ? DEFAULT_PROPER_NOUNS : properNounsFor(program)), ...extra]) {
    const s = String(n).trim();
    if (!s) continue;
    if (/^[\p{L}\p{N}'’]+$/u.test(s)) singles.add(s);
    else phrases.push(s);
  }
  return { singles, phraseRe: phrasesRe(phrases, 'g') };
}
function nounsFor(list, program) {
  const key = program ?? '';
  if (!defaultNouns.has(key)) defaultNouns.set(key, buildNouns([], program));
  if (!list) return defaultNouns.get(key);
  const arr = list instanceof Set ? [...list] : Array.isArray(list) ? list : [];
  if (!arr.length) return defaultNouns.get(key);
  if (!nounCaches.has(key)) nounCaches.set(key, new WeakMap());
  const cache = nounCaches.get(key);
  if (typeof list === 'object' && cache.has(list)) return cache.get(list);
  const built = buildNouns(arr, program);
  if (typeof list === 'object') cache.set(list, built);
  return built;
}

// ------------------------------------------------------------------------------------------------ masking
// Every mask keeps the text's length in UTF-16 units (so columns stay right) and its newlines; masked characters
// become 'x', which no rule flags and which still reads as a word for the Oxford comma rule ("`a`, `b` and `c`" is
// still a list).

function maskRange(chars, start, end) {
  for (let i = start; i < end; i++) if (chars[i] !== '\n') chars[i] = 'x';
}
function maskMatches(chars, re, text, { keepEnds = false } = {}) {
  re.lastIndex = 0;
  for (let m; (m = re.exec(text)); ) {
    if (!m[0].length) {
      re.lastIndex++;
      continue;
    }
    const lead = m.groups?.lead?.length ?? 0;
    const s = m.index + lead;
    const e = m.index + m[0].length;
    if (keepEnds) maskRange(chars, s + 1, e - 1);
    else maskRange(chars, s, e);
  }
}

const JAVADOC_CODE_RE = /\{@(?:code|link|linkplain|literal|value)\b[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|<code>[\s\S]*?<\/code>|<pre>[\s\S]*?<\/pre>/g;

/** Markdown link targets: the "(docs/x.md#y)" of "[text](docs/x.md#y)" (the link text stays). */
const LINK_TARGET_RE = /(?<lead>\])\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*\)/g;

/** Backtick code spans (and a lone unclosed backtick to the end of the line), Markdown link targets, and Javadoc
 *  {@code ...}, {@link ...}, <code>...</code>, and <pre>...</pre>. */
function maskCode(text) {
  const tick = text.includes('`');
  const link = text.includes('](');
  const jd = /\{@|<code>|<pre>/.test(text);
  if (!tick && !link && !jd) return text;
  const chars = text.split('');
  if (tick) maskMatches(chars, /`+[^`\n]*`+|`[^`\n]*$/gm, text);
  if (link) maskMatches(chars, LINK_TARGET_RE, text);
  if (jd) maskMatches(chars, JAVADOC_CODE_RE, text);
  return chars.join('');
}

const QUOTE_RES = [
  /"[^"\n]+"/g,
  /“[^”\n]+”/g,
  /‘[^’\n]+’(?![A-Za-z])/g,
  /(?<lead>^|[\s([{])'[^'\n]+?'(?=$|[\s.,;:!?)\]}…])/gm,
];
/** Quoted text keeps the quote marks; its content is masked (other software's names, quoted messages). */
function maskQuotes(text) {
  if (!/["“‘']/.test(text)) return text;
  const chars = text.split('');
  for (const re of QUOTE_RES) maskMatches(chars, re, chars.join(''), { keepEnds: true });
  return chars.join('');
}

/** Whitespace-separated chunks that read as code: paths, URLs, file names, identifiers with _ or =, [tags]. */
function isCodeLike(chunk) {
  if (!/[A-Za-z0-9]/.test(chunk)) return false; // a lone ">", "|", or "=" is punctuation
  if (/:\/\/|^[("'“‘[]*[~.]?\/|\\|[_=<>{}@#|]|\((?:\.\.\.|…)?\)|::|\$/.test(chunk)) return true; // /path, f(), goTo(...)
  if (/[A-Za-z0-9_]\((?!s\))[A-Za-z0-9_"']/.test(chunk)) return true; // limelight(cam, ...), not robot(s)
  if (/\/.*\//.test(chunk)) return true; // Sim/Fault/..., a/b/c (one slash, as in in/s or Drive/Heading, is text)
  // file.ts, a.b, Constants.Arm.kP; not e.g. or U.S.
  if (/[A-Za-z0-9]\.[A-Za-z]/.test(chunk) && !/^(?:[A-Za-z]\.){2,}[,;:)]*$/.test(chunk.replace(/^[("'“‘[]+/, ''))) return true;
  if (/\/.*\.[A-Za-z0-9]+$/.test(chunk.replace(/[)\],.;:]+$/, ''))) return true; // docs/README.md
  if (/^\(?\[[^\]\s]+\][)\],.;:]*$/.test(chunk)) return true; // [opmode]
  return false;
}
const CODE_CHAR = /[:/\\_=<>{}@#|().$[]/;
function maskCodeChunks(text) {
  if (!CODE_CHAR.test(text)) return text; // no chunk can look like code
  let chars = null;
  for (const m of text.matchAll(/\S+/g)) {
    if (!CODE_CHAR.test(m[0]) || !isCodeLike(m[0])) continue;
    chars ??= text.split('');
    maskRange(chars, m.index, m.index + m[0].length);
  }
  return chars ? chars.join('') : text;
}

function maskThirdParty(text) {
  if (!THIRD_PARTY_RE) return text;
  THIRD_PARTY_RE.lastIndex = 0;
  if (!THIRD_PARTY_RE.test(text)) return text;
  const chars = text.split('');
  maskMatches(chars, THIRD_PARTY_RE, text);
  return chars.join('');
}

// ------------------------------------------------------------------------------------------------ helpers

function keepCase(word, repl) {
  if (word.length > 1 && word === word.toUpperCase()) return repl.toUpperCase();
  if (word[0] === word[0].toUpperCase() && word[0] !== word[0].toLowerCase()) return repl[0].toUpperCase() + repl.slice(1);
  return repl;
}

function finding(rule, text, index, snippet, suggestion, ctx) {
  let line = typeof ctx.line === 'number' ? ctx.line : 1;
  let lineStart = 0;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) {
    line++;
    lineStart = i + 1;
  }
  return { rule, level: RULES[rule].level, col: index - lineStart + 1, text: snippet, suggestion, line, index };
}

const wordsIn = (s) => (s.match(/\S+/g) ?? []).length;

// ------------------------------------------------------------------------------------------------ rules

function usSpelling(text, masked, ctx, out) {
  for (const m of masked.matchAll(/[A-Za-z]+/g)) {
    const w = m[0];
    const repl = SPELLING.get(w.toLowerCase());
    if (!repl) continue;
    const before = masked[m.index - 1] ?? '';
    const after = masked[m.index + w.length] ?? '';
    if (/[0-9_]/.test(before) || /[0-9_]/.test(after)) continue;
    out.push(finding('us-spelling', text, m.index, w, keepCase(w, repl), ctx));
  }
}

function terms(text, masked, ctx, out) {
  const { terms: TERMS, re } = termsFor(ctx.program);
  for (const m of masked.matchAll(re)) {
    const t = TERMS[m.findIndex((g, i) => i > 0 && g !== undefined) - 1];
    const w = m[0];
    if (t.allow.has(w)) continue;
    if (/^[a-z]+[A-Z][A-Za-z]*$/.test(w)) continue; // lower camelCase identifier: opMode, aprilTag
    const plural = /s$/i.test(w) && !/s$/i.test(t.canonical);
    const suggestion = plural ? (t.plural ?? t.canonical) : (t.suggest ?? t.canonical);
    out.push(finding('terms', text, m.index, w, suggestion, ctx));
  }
}

/**
 * An exclamation point that ends a word ("Saved!", "Done!!", "the "Go"!"). A lone ! glyph is a symbol, not
 * punctuation, and is fine: the amber "!" badge, (!), [!], **!**, "! No internet". So are !=, ![image](...),
 * !flag, and the non-null x!.y of code that reached the text.
 */
function noExclamation(text, masked, ctx, out) {
  for (let i = masked.indexOf('!'); i !== -1; i = masked.indexOf('!', i + 1)) {
    const next = masked[i + 1] ?? '';
    const prev = masked[i - 1] ?? '';
    const ends = /[\p{L}\p{N}]/u.test(prev) || (/[)"'”’\]?]/.test(prev) && /[\p{L}\p{N}.]/u.test(masked[i - 2] ?? '')); // "Go"!, Ready?!
    if (!ends) continue;
    if (next && !/[\s"'”’)\]*_,;:?!]/.test(next)) continue;
    const start = masked.slice(0, i).search(/\S*$/);
    out.push(finding('no-exclamation', text, i, text.slice(start, i + 1), `${text.slice(start, i)}.`, ctx));
  }
}

function vsPeriod(text, masked, ctx, out) {
  for (const m of masked.matchAll(/(?<![A-Za-z0-9_.])[Vv]s(?![A-Za-z0-9_.])/g)) {
    const prose = ctx.kind === 'prose' || ctx.kind === 'heading';
    out.push(finding('vs-period', text, m.index, m[0], prose ? `${m[0]}. (or "versus" or "or")` : `${m[0]}.`, ctx));
  }
}

/** Two or more spaces between words. Spaces next to a printf format (%d, %6.2f, %s) align telemetry columns. */
function doubleSpace(text, masked, ctx, out) {
  for (const m of masked.matchAll(/(?<=\S)[ \t]{2,}(?=\S)/g)) {
    const a = text.slice(0, m.index).search(/\S+$/);
    const endM = text.slice(m.index + m[0].length).match(/^\S+/);
    const b = m.index + m[0].length + (endM ? endM[0].length : 0);
    const snippet = text.slice(a, b);
    const printf = /^%[-+0#]*\d*(?:\.\d+)?[a-zA-Z]$/;
    if (printf.test(text.slice(a, m.index)) || printf.test(endM ? endM[0] : '')) continue;
    out.push(finding('double-space', text, m.index, snippet, snippet.replace(/[ \t]{2,}/, ' '), ctx));
  }
}

function ellipsis(text, masked, ctx, out) {
  for (const m of masked.matchAll(/(?<!\.)\.\.\.(?!\.)/g)) {
    const start = masked.slice(0, m.index).search(/\S*$/);
    const snippet = text.slice(start, m.index + 3);
    out.push(finding('ellipsis', text, m.index, snippet, `${text.slice(start, m.index)}…`, ctx));
  }
}

function plainLatin(text, masked, ctx, out) {
  for (const m of masked.matchAll(/(?<![A-Za-z])(e\.g|i\.e)\.?,?(?![A-Za-z])/gi)) {
    out.push(finding('plain-latin', text, m.index, m[0], /^e/i.test(m[1]) ? 'for example' : 'that is', ctx));
  }
}

// Oxford comma ------------------------------------------------------------------------------------------------

/** A first segment that starts with one of these is an introductory clause or phrase, not a list item. */
const INTRO = new Set(
  (
    'if when whenever while once after before until unless because since although though as where wherever whether ' +
    'so then now here there however otherwise also instead meanwhile finally first second third next last later today ' +
    'still again yes no ok okay note tip optionally alternatively usually typically sometimes often normally ideally ' +
    'in on at from with without for by during under over through inside outside within to per between across along ' +
    'against around behind beyond near toward towards upon unlike besides despite regardless hence thus therefore ' +
    'similarly likewise afterward afterwards sure please'
  ).split(' '),
);
/** A middle segment (or the one before the conjunction) that starts with one of these is a modifier or a new clause
 *  ("Telemetry, with graphs and alerts"; "Pick a file, then press Open and wait"), not a list item. */
const PREPOSITIONS =
  'with without for from by to in on at of into onto over under through during before after since until toward ' +
  'towards about across along around behind between inside outside near per via against within beyond upon';
const BLOCK = new Set(
  (
    'then but so which who whose whom where when while because if unless until since although though yet otherwise ' +
    'including such like except as and or nor not instead however that than whether once even never always only also ' +
    'each both either neither every plus ' +
    PREPOSITIONS
  ).split(' '),
);
/** The word right after the conjunction: "1 or more", "live and in code", "one at a time and then in patterns". */
const AFTER_BLOCK = new Set(
  ('then so not more less fewer later earlier also even never only back out again else ' + PREPOSITIONS).split(' '),
);
const LEAD_IN = /^(?:e\.g\.,?|i\.e\.,?|for example,?|for instance,?|such as|like|including|namely|say)\s+/i;

const firstWord = (s) => (s.trim().replace(/^[^\p{L}\p{N}]+/u, '').match(/^[\p{L}\p{N}'’.-]+/u)?.[0] ?? '').toLowerCase();
const hasConj = (s) => /\s(?:and|or)\s/.test(` ${s} `);
const isIntro = (seg) => {
  const fw = firstWord(seg);
  return INTRO.has(fw) || (/ing$/.test(fw) && wordsIn(seg) > 1);
};

/**
 * "drive, intake and shooter" and "A, B, C or D" need a comma before the conjunction. To stay quiet on the many
 * sentences that only look like lists, a candidate is skipped when:
 *  - the first segment is an introductory clause or phrase ("If it stalls, stop and check"; "When ready, ...");
 *  - the list would have only three items and its first segment is longer than five words (a main clause with a
 *    trailing modifier: "Puts back what the robot had, live and in code");
 *  - a later item or the item before the conjunction is longer than five words or starts with a preposition,
 *    subordinator, or adverb ("a target, with KineticVision or the Limelight adapter");
 *  - the conjunction is followed by a preposition or "more"/"then" ("a whole number, 1 or more");
 *  - a comma follows later in the same clause (the conjunction is inside an item: "address, appearance and theme
 *    colors, layouts, and shortcuts").
 * In code, build lists with listText() from app/src/lib/text.ts, which always writes the Oxford comma.
 */
function oxfordComma(text, masked, ctx, out) {
  // Clauses end at sentence punctuation (before a space or the end, after closing marks), parentheses, braces,
  // dashes, " | " (a table cell or label separator), and newlines. Square brackets do not: they are Markdown link
  // text ("[Auto Builder] project").
  const re = /[.;:?!][*_"'”’)\]]*(?=\s|$)|[(){}—–]|\s[-|]\s|\n/g;
  let start = 0;
  const clauses = [];
  for (let m; (m = re.exec(masked)); ) {
    clauses.push([start, m.index]);
    start = m.index + m[0].length;
  }
  clauses.push([start, masked.length]);
  for (const [cs, ce] of clauses) {
    const clause = masked.slice(cs, ce);
    if (!clause.includes(',')) continue;
    for (const m of clause.matchAll(/(?<=\S)(\s+)(and|or)\s+(?=[\p{L}\p{N}"“‘'`$(*_])/gu)) {
      const before = clause.slice(0, m.index);
      if (/,\s*$/.test(before) || !before.includes(',')) continue;
      const after = clause.slice(m.index + m[0].length);
      if (after.includes(',') || AFTER_BLOCK.has(firstWord(after))) continue;
      let segs = before.split(/,\s+/);
      if (segs.length < 2 || segs.some((s) => !s.trim())) continue;
      segs[0] = segs[0].replace(LEAD_IN, '');
      // Drop introductory segments ("then, for a few widgets, a name pattern or the main pose").
      while (segs.length > 1 && isIntro(segs[0])) segs = segs.slice(1);
      if (segs.length < 2) continue;
      if (hasConj(segs[0])) continue; // "red and blue, green and gold"
      if (segs.length === 2 && wordsIn(segs[0]) > 5) continue;
      const items = segs.slice(1);
      if (items.some((s) => wordsIn(s) > 5 || BLOCK.has(firstWord(s)) || hasConj(s))) continue;
      const last = items[items.length - 1];
      const lastStart = before.length - last.length;
      const idx = cs + m.index;
      const snippet = text.slice(cs + lastStart, idx) + m[1] + m[2];
      out.push(finding('oxford-comma', text, idx, snippet, `${text.slice(cs + lastStart, idx)},${m[1]}${m[2]}`, ctx));
    }
  }
}

// Sentence case ------------------------------------------------------------------------------------------------

const BOUNDARY_CHUNK = /^(?:[·|—–•→>›/]|-)$/;

/**
 * Labels and headings: only the first word of each sentence and proper nouns start with a capital. Allowed capitals:
 * the first word, the word after ". ", ": ", "? ", "! ", a path separator (">", "›", "→"), a lone "·", "|", "/", or
 * dash, or a newline; a word right after "(" (key and button names: "Close (Esc)", "Back (View)"); leading symbols
 * ("✓ Ready", "● Running") do not count as the first word. Proper nouns: ctx.properNouns (page labels), terms.json
 * properNouns and canonical terms, all-caps words (INIT, PNG, IDs), single letters (A, X), and words with digits,
 * dots, slashes, or camelCase (v1.6, in/s, OpMode). Quoted text, backticks, code-like tokens, bold UI paths
 * (**A > B**), and third-party names are skipped.
 */
function sentenceCase(text, masked, ctx, out) {
  // Only a capital after the first letter can break the rule, so most labels stop here, before any masking.
  const first = masked.search(/[\p{L}\p{N}]/u);
  if (first === -1 || !/\p{Lu}/u.test(masked.slice(first + 1))) return;
  const nouns = nounsFor(ctx.properNouns, ctx.program);
  const chars = masked.split('');
  // UI paths in bold (**Settings > Appearance**) keep their names' case.
  maskMatches(chars, /\*\*[^*\n]*>[^*\n]*\*\*/g, masked);
  let m2 = chars.join('');
  // Multi-word proper nouns and page names (Auto Builder, Control Hub, Shooter & Vision).
  if (nouns.phraseRe) maskMatches(chars, nouns.phraseRe, m2);
  m2 = chars.join('');
  const hashes = text.match(/^\s*#+\s+/)?.[0].length ?? 0; // "## Title" from raw Markdown
  if (hashes) m2 = ' '.repeat(hashes) + m2.slice(hashes);

  const flagged = [];
  let atStart = true;
  let prevEnd = 0;
  for (const m of m2.matchAll(/\S+/g)) {
    const chunk = m[0];
    const start = atStart || m2.slice(prevEnd, m.index).includes('\n');
    prevEnd = m.index + chunk.length;
    if (BOUNDARY_CHUNK.test(chunk)) {
      atStart = true;
      continue;
    }
    if (!/[\p{L}\p{N}]/u.test(chunk)) continue; // a symbol (✓, ●, …) keeps the sentence start where it is
    atStart = /[.:?!>›→]["'”’)*_]*$/.test(chunk); // the next chunk starts a sentence or a path segment
    const lead = chunk.search(/[\p{L}\p{N}]/u);
    const core = chunk.slice(lead).replace(/[^\p{L}\p{N}]+$/u, '');
    if (!/\p{Lu}/u.test(core)) continue;
    if (chunk[lead - 1] === '(') continue; // "Close (Esc)", "Pedro Pathing 3 (Foresight)"
    if (/[\p{N}./\\@#+=&]/u.test(core)) continue; // digits, dots, slashes: version numbers, paths, units
    if (/\p{Ll}\p{Lu}/u.test(core) || /^\p{Lu}{2,}\p{Ll}+\p{Lu}/u.test(core)) continue; // camelCase: OpMode, goBILDA
    if (nouns.singles.has(core) || nouns.singles.has(core.replace(/['’]s$/, ''))) continue;
    const parts = core.split(/[-‐]/);
    let off = lead;
    parts.forEach((p, i) => {
      const at = m.index + off;
      off += p.length + 1;
      if (i === 0 && start) return;
      const base = p.replace(/['’]s$/, '');
      if (!/^\p{Lu}/u.test(base)) return;
      // A, X, INIT, IDs, HH:MM:SS, I'm
      if (base.length === 1 || /^[^\p{Ll}]+s?$/u.test(base) || /^I['’]\p{Ll}+$/u.test(p)) return;
      if (nouns.singles.has(base) || (/s$/.test(base) && nouns.singles.has(base.slice(0, -1)))) return;
      flagged.push({ at, len: p.length });
    });
  }
  if (!flagged.length) return;
  let fixed = text;
  for (const f of flagged) fixed = fixed.slice(0, f.at) + fixed[f.at].toLowerCase() + fixed.slice(f.at + 1);
  const lo = text.search(/\S/);
  const hi = text.length - (text.match(/\s*$/)[0].length);
  out.push(finding('sentence-case', text, flagged[0].at, text.slice(lo, hi), fixed.slice(lo, hi), ctx));
}

// Capital first ------------------------------------------------------------------------------------------------

/** Lowercase words a label may start with: units and unit-like readouts ("in/s" and "ms" are code-like already). */
const LOWER_STARTS = new Set(['s', 'ms', 'm', 'mm', 'cm', 'in', 'ft', 'deg', 'rad', 'rpm', 'rps', 'tps', 'mph', 'x', 'vs']);

/**
 * A label starts with a capital letter (the 1.9.4 rule: "Not on robot", "(Automatic)", "Then TeleOp:"). Leading
 * symbols, punctuation, and numbers are skipped to the first word; a first word that is code (masked), a number, a
 * camelCase or mixed-case name (kP, goBILDA, macOS, iPhone), or a unit (LOWER_STARTS) is fine.
 */
function capitalFirst(text, masked, ctx, out) {
  if (ctx.program !== 'frc') return;
  const m = /[\p{L}\p{N}]/u.exec(masked);
  if (!m || !/\p{Ll}/u.test(m[0])) return;
  const word = (/^[\p{L}\p{N}'’-]+/u.exec(masked.slice(m.index)) ?? [''])[0];
  if (/x{2,}/.test(word) && /^x+$/.test(word)) return; // masked code or quote
  if (/\p{Lu}/u.test(word) || /\p{N}/u.test(word)) return; // kP, goBILDA, macOS, v2
  if (LOWER_STARTS.has(word.toLowerCase())) return;
  const i = m.index;
  const fixed = text.slice(0, i) + text[i].toUpperCase() + text.slice(i + 1);
  out.push(finding('capital-first', text, i, text.trim(), fixed.trim(), ctx));
}

// Program nouns -------------------------------------------------------------------------------------------------

const PROGRAM_NOUN_RE = phrasesRe(PROGRAM_NOUNS.flatMap((n) => [n, `${n}s`]), 'g');

/**
 * Shared UI text (code both programs run: ctx.program 'shared') names the program, its controller, and its OpModes
 * through vocab(key) in app/src/lib/vocab.ts, so FRC shows its own words (FRC plan P24). A computed part reads as X,
 * so routed text is never flagged. Quotes, code, and third-party names are skipped. The match is the noun as written;
 * the suggestion names the vocab key.
 */
function programNoun(text, masked, ctx, out) {
  if (ctx.program !== 'shared' || !PROGRAM_NOUN_RE) return;
  PROGRAM_NOUN_RE.lastIndex = 0;
  for (const m of masked.matchAll(PROGRAM_NOUN_RE)) {
    const noun = PROGRAM_NOUNS.includes(m[0]) ? m[0] : m[0].slice(0, -1);
    out.push(finding('program-noun', text, m.index, m[0], `vocab(...) for "${noun}" (app/src/lib/vocab.ts)`, ctx));
  }
}

// ------------------------------------------------------------------------------------------------ entry point

/**
 * Checks one piece of visible text. Returns the findings in text order (rules interleaved by position).
 * @param {string} text
 * @param {{kind?: 'label'|'sentence'|'prose'|'heading'|'javadoc', file?: string, line?: number,
 *          properNouns?: string[]|Set<string>, rules?: string[], program?: 'ftc'|'frc'|'shared'}} [ctx]
 *   `properNouns`: extra proper nouns, such as the nav page labels (pass the same array or Set every call: it is
 *   cached). `rules` (optional) limits the check to these rule ids. `program` picks the word lists (see the top of
 *   this file) and turns on program-noun for 'shared'. The rules never read ctx.file.
 */
export function checkText(text, ctx = {}) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const kind = ALL.includes(ctx.kind) ? ctx.kind : 'sentence';
  const c = { ...ctx, kind };
  const on = (rule) => RULES[rule].kinds.includes(kind) && (!ctx.rules || ctx.rules.includes(rule));

  const code = maskCode(text);
  const codeChunks = maskCodeChunks(code);
  let quoted = null;
  const quotes = () => (quoted ??= maskQuotes(codeChunks));
  const out = [];
  if (on('us-spelling')) usSpelling(text, maskThirdParty(codeChunks), c, out);
  if (on('terms')) terms(text, quotes(), c, out);
  if (on('no-exclamation')) noExclamation(text, code, c, out);
  if (on('oxford-comma')) oxfordComma(text, code, c, out);
  if (on('sentence-case')) sentenceCase(text, maskThirdParty(quotes()), c, out);
  if (on('vs-period')) vsPeriod(text, code, c, out);
  if (on('double-space')) doubleSpace(text, code, c, out);
  if (on('ellipsis')) ellipsis(text, codeChunks, c, out);
  if (on('plain-latin')) plainLatin(text, code, c, out);
  if (on('capital-first')) capitalFirst(text, maskThirdParty(quotes()), c, out);
  if (on('program-noun')) programNoun(text, maskThirdParty(quotes()), c, out);
  return out.sort((a, b) => a.index - b.index);
}

/** "file:line:col rule text → suggestion" (the CLI's line format, §2.2). */
export function formatFinding(f, file = '') {
  return `${file ? `${file}:` : ''}${f.line}:${f.col} ${f.rule} ${f.text} → ${f.suggestion}`;
}
