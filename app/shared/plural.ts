// Counts in messages for code outside the renderer (the main process and shared modules), which does not import
// src/lib.  The same rule as plural() in src/lib/text.ts: "1 file", "2 files", never "file(s)".  No imports, so it runs
// under plain Node in tests.

/** "1 field", "2 fields" (for nouns that take a plain "s"). */
export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
