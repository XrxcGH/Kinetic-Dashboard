// The search of the Help page: every word of the query must be in the page, in any order.  Pages with the words in
// their title come first, then in a heading, then as a phrase in the text.
import { snippet, type DocEntry } from './markdown';

export interface DocHit {
  doc: DocEntry;
  /** Why it matched, for the list: the matching heading or the text around a match; null when the title says it. */
  snip: string | null;
}

/** Lowercase, with straight quotes, so "won't" finds "won’t". */
const fold = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

/** Without hyphens, so "wifi" finds "Wi-Fi". */
const joined = (s: string) => s.replace(/-/g, '');

/** The words of a query, without the punctuation around them ("connect?" finds "connect"). */
export function searchWords(query: string): string[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return [...new Set(words.map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || w))];
}

function headings(text: string): string[] {
  // A # line in a code block is a comment, not a heading.
  const prose = text.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1/gm, '');
  return [...prose.matchAll(/^#{2,6}\s+(.+?)\s*#*\s*$/gm)].map((m) => m[1].replace(/[*_`]/g, ''));
}

/** The pages that hold every word of `query`, best first; the given order breaks ties.  An empty query lists them all. */
export function searchDocs(list: DocEntry[], query: string): DocHit[] {
  const words = searchWords(query);
  if (!words.length) return list.map((doc) => ({ doc, snip: null }));
  const phrase = fold(query.trim());
  const hits: (DocHit & { rank: number })[] = [];
  for (const doc of list) {
    const title = fold(doc.title);
    const text = fold(doc.text);
    const hasAll = (s: string) => {
      const j = joined(s);
      return words.every((w) => s.includes(w) || j.includes(joined(w)));
    };
    if (hasAll(title)) {
      hits.push({ doc, snip: null, rank: 0 });
      continue;
    }
    if (!hasAll(`${title}\n${text}`)) continue;
    const heading = headings(doc.text).find((h) => hasAll(fold(h)));
    if (heading) {
      hits.push({ doc, snip: heading, rank: 1 });
      continue;
    }
    const inPhrase = text.includes(phrase);
    // The longest word says the most about why the page matched.
    const word = [...words].sort((a, b) => b.length - a.length).find((w) => text.includes(w)) ?? '';
    const found = inPhrase ? phrase : word;
    const at = text.indexOf(found);
    hits.push({ doc, snip: snippet(doc.text, doc.text.slice(at, at + found.length), 36), rank: inPhrase ? 2 : 3 });
  }
  return hits.sort((a, b) => a.rank - b.rank).map(({ doc, snip }) => ({ doc, snip }));
}
