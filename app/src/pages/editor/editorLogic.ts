// Pure helpers of the Code Editor (no React, no IPC), so tests can import them.

export function relPath(root: string, p: string): string {
  return p.toLowerCase().startsWith(root.toLowerCase()) ? p.slice(root.length).replace(/^[\\/]/, '') : p;
}

/** Fuzzy match for quick open: every query character in order; score favors the file name and runs. */
export function fuzzyScore(query: string, rel: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return 0;
  const s = rel.toLowerCase().replace(/\\/g, '/');
  const nameStart = s.lastIndexOf('/') + 1;
  let qi = 0;
  let score = 0;
  let run = 0;
  for (let i = 0; i < s.length && qi < q.length; i++) {
    if (s[i] === q[qi]) {
      qi++;
      run++;
      score += 1 + run * 2 + (i >= nameStart ? 3 : 0) + (i === nameStart || s[i - 1] === '/' || s[i - 1] === '.' ? 5 : 0);
    } else run = 0;
  }
  if (qi < q.length) return null;
  return score - s.length * 0.05;
}
