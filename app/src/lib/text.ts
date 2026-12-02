// Text helpers shared by pages and widgets: closest-name hints, plurals, Oxford-comma lists, and error messages.

/** Levenshtein edit distance. */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

/** The configured name closest to an expected one, with a human hint about the difference. */
export function closestName(expected: string, candidates: string[]): { name: string; distance: number; hint: string } | null {
  let best: { name: string; distance: number } | null = null;
  for (const c of candidates) {
    const d = editDistance(expected, c);
    if (!best || d < best.distance) best = { name: c, distance: d };
  }
  if (!best) return null;
  let hint: string;
  if (best.name.toLowerCase() === expected.toLowerCase()) hint = 'capital letters differ';
  else if (best.name.trim() === expected.trim()) hint = 'extra space';
  else if (best.distance === 1) hint = 'one letter off';
  else if (best.distance <= 3) hint = `${best.distance} letters off`;
  else hint = 'not close';
  return { ...best, hint };
}

/** "1 field", "2 fields" (for nouns that take a plain "s"). */
export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Joins words with commas and an Oxford "and" ("a", "a and b", "a, b, and c"). */
export function listText(items: string[], conj = 'and'): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} ${conj} ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, ${conj} ${items[items.length - 1]}`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
}
