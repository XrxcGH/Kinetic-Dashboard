// The search of the Help page: every word of the query must be in the page, in any order.  Pages with the words in
// their title come first, then in a heading, then as a phrase in the text.  A question about a problem ("robot won't
// connect") lists Troubleshooting before all of them.
import { slugify, snippetAt, type DocEntry } from './markdown';

export interface DocHit {
  doc: DocEntry;
  /** Why it matched, for the list: the matching heading or the text around a match; null when the title says it. */
  snip: string | null;
  /** The anchor of the section that matched; undefined opens the page at the top. */
  hash?: string;
}

/** Lowercase, with straight quotes, so "won't" finds "won’t". */
const fold = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

/** Every way to say no ("won't", "wont", "cannot", "does not"), as the one word "not". */
const NOT = "(?:cannot|not|(?:ca|wo|do|does|did|is|are|was|were|has|have|could|should|would)n'?t)(?![\\p{L}\\p{N}])";
const IS_NOT = new RegExp(`^${NOT}$`, 'u');
/** Words a question has and a guide may not.  They count only when there is nothing else. */
const SMALL = new Set(['a', 'an', 'the', 'my', 'i', 'it', 'is', 'to', 'do', 'does', 'why', 'how']);
/** Words that mean the same in the guides. */
const SAME = [
  ['backward', 'reverse'],
  ['rookie', 'beginner', 'first time'],
  ['migrate', 'coming from'],
  ['widget', 'card'],
];
/** Plain questions whose words are everywhere in the guides, and the section that answers each: it is listed first. */
const ASKED: [question: RegExp, file: string, hash: string][] = [
  [/\brobot (?:just )?keeps? (?:on )?(?:driving|moving|going|running|spinning)|\bstop(?:ping)? (?:the |my )?robot$|\brobot (?:not|doesn't|does not|won'?t|will not) stop|\bemergency stop/, 'troubleshooting.md', 'the-robot-keeps-driving-or-does-not-stop'],
  [/^(?:how (?:do i|do we|can i|to) )?connect(?:ing)? (?:to )?(?:the |a |my )?robot$/, 'getting-started.md', '3-connect'],
  [/^(?:the )?simulator$|^(?:i have )?no robot$/, 'getting-started.md', '5-try-it-without-a-robot'],
  [/\bbattery (?:is |too )*low$|\blow battery\b/, 'troubleshooting.md', 'possible-brownout'],
  [/\b(?:tune|tuning) (?:a |my |the )?pid\b|\bpid tuning\b/, 'tuning.md', 'a-good-tuning-loop'],
];
/** A page's old name: its guide is listed first, with a note that says so. */
const RENAMED: [question: RegExp, file: string, note: string][] = [[/\bdrive[ -]?station\b/, 'opmode-control.md', 'New name of the "Drive Station" page']];
const PROBLEM = /^(not$|fail|error|problem|broken|stuck|wrong|crash|firewall)/;

/** The words of a query, without the punctuation around them ("connect?" finds "connect"). */
export function searchWords(query: string): string[] {
  const words = fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || w)
    .map((w) => (IS_NOT.test(w) ? 'not' : w));
  const main = words.filter((w) => !SMALL.has(w));
  return [...new Set(main.length ? main : words)];
}

/** Without its ending, so "connecting" finds "connect" and "spinning" finds "spin". */
function stem(w: string): string {
  const m = /^(.{4,}?)(?:ing|ed|es|s)$/.exec(w.replace(/'s$/, ''));
  return m ? m[1].replace(/([bdgmnprt])\1$/, '$1') : w;
}

/** What finds `word` in folded text: at the start of a word, with or without hyphens ("wifi" finds "Wi-Fi"). */
function pattern(word: string): string {
  if (word === 'not') return `(?<![\\p{L}\\p{N}])${NOT}`;
  const literal = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  if (!/[\p{L}\p{N}]/u.test(word)) return literal(word);
  const root = stem(word);
  const same = SAME.find((g) => g.some((w) => w === root || (root.length > 5 && w.startsWith(root)))) ?? [];
  const forms = [root, ...same].map((s) => [...s.replace(/-/g, '')].map((c) => (c === ' ' ? '\\s+' : literal(c))).join('-?'));
  return `(?<![\\p{L}\\p{N}])(?:${forms.join('|')})`;
}

interface Section {
  /** null before the first heading under the title. */
  heading: string | null;
  hash?: string;
  /** Where it starts and ends in the page's text. */
  from: number;
  to: number;
}

interface Page {
  text: string;
  folded: string;
  sections: Section[];
}

/** What a reader sees of the Markdown: no HTML tags and no link addresses. */
const plain = (md: string) =>
  md.replace(/<!--[\s\S]*?-->|<\/?(?:a|b|br|code|details|div|em|i|img|kbd|p|span|strong|sub|summary|sup)(?:\s[^<>]*)?\/?>/gi, '').replace(/\]\([^)\s]*\)/g, ']');

const pages = new WeakMap<DocEntry, Page>();
function pageOf(doc: DocEntry): Page {
  const known = pages.get(doc);
  if (known) return known;
  const text = plain(doc.text);
  const sections: Section[] = [{ heading: null, from: 0, to: text.length }];
  const used = new Map<string, number>();
  // A code block is skipped whole: a # line in it is a comment, not a heading.
  for (const m of text.matchAll(/^\s*(```|~~~)[\s\S]*?^\s*\1|^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)) {
    if (!m[3]) continue;
    const heading = m[3].replace(/[*`[\]]/g, '');
    // The same anchors as renderMarkdown gives.
    const base = slugify(heading) || 'section';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    if (m[2].length === 1) continue;
    sections[sections.length - 1].to = m.index;
    sections.push({ heading, hash: n ? `${base}-${n}` : base, from: m.index, to: text.length });
  }
  const page = { text, folded: fold(text), sections };
  pages.set(doc, page);
  return page;
}

/** The pages that hold every word of `query`, best first; the given order breaks ties.  An empty query lists them all. */
export function searchDocs(list: DocEntry[], query: string): DocHit[] {
  const words = searchWords(query);
  if (!words.length) return list.map((doc) => ({ doc, snip: null }));
  const finds = words.map((w) => new RegExp(pattern(w), 'u'));
  const phrase = new RegExp(words.map(pattern).join("[\\p{L}\\p{N}']*[^\\p{L}\\p{N}]+"), 'u');
  const count = (s: string) => finds.filter((r) => r.test(s)).length;
  // The longest word says the most about why the page matched.
  const telling = finds.map((find, i) => ({ find, size: words[i].length })).sort((a, b) => b.size - a.size);
  const problem = words.some((w) => PROBLEM.test(w));

  const hits: (DocHit & { rank: number })[] = [];
  for (const doc of list) {
    const first = problem && /(^|[\\/])troubleshooting\.md$/i.test(doc.path);
    const add = (rank: number, snip: string | null, hash?: string) => hits.push({ doc, snip, hash, rank: first ? -1 : rank });
    const title = fold(doc.title);
    if (count(title) === words.length) {
      add(0, null);
      continue;
    }
    const { text, folded, sections } = pageOf(doc);
    if (count(`${title}\n${folded}`) < words.length) continue;
    const scored = sections.map((s) => ({ ...s, inHeading: s.heading ? count(fold(s.heading)) : 0, inAll: count(folded.slice(s.from, s.to)) }));
    const whole = scored.find((s) => s.inHeading === words.length);
    if (whole) {
      add(1, whole.heading, whole.hash);
      continue;
    }
    const best = scored.reduce((a, b) => (b.inAll > a.inAll || (b.inAll === a.inAll && b.inHeading > a.inHeading) ? b : a));
    const together = phrase.exec(folded);
    const rank = together ? 2 : 3;
    if (best.inAll === words.length && best.inHeading * 2 > words.length) {
      add(rank, best.heading, best.hash);
      continue;
    }
    let at = together?.index ?? -1;
    let found = together?.[0] ?? '';
    if (!together)
      for (const { find } of telling) {
        const m = find.exec(folded.slice(best.from, best.to));
        if (!m) continue;
        at = best.from + m.index;
        found = m[0];
        break;
      }
    const section = sections.find((s) => at >= s.from && at < s.to);
    add(rank, at < 0 ? null : snippetAt(text, at, found.length, 36), section?.hash);
  }
  const asked = fold(query).trim().replace(/\s+/g, ' ').replace(/[?.!]+$/, '');
  for (const [question, file, hash] of ASKED) {
    if (!question.test(asked)) continue;
    const doc = list.find((d) => d.group === 'app' && d.path.split(/[\\/]/).pop() === file);
    const section = doc && pageOf(doc).sections.find((s) => s.hash === hash);
    if (!section) continue;
    const answer = { doc, snip: section.heading, hash, rank: -2 };
    const at = hits.findIndex((h) => h.doc === doc);
    if (at < 0) hits.push(answer);
    else hits[at] = answer;
  }
  for (const [question, file, note] of RENAMED) {
    if (!question.test(asked)) continue;
    const doc = list.find((d) => d.group === 'app' && d.path.split(/[\\/]/).pop() === file);
    if (!doc) continue;
    const at = hits.findIndex((h) => h.doc === doc);
    if (at >= 0) hits.splice(at, 1);
    hits.push({ doc, snip: note, rank: -2 });
  }
  return hits.sort((a, b) => a.rank - b.rank).map(({ doc, snip, hash }) => ({ doc, snip, hash }));
}
