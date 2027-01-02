// The match score the 3D Field page shows (pages/field3d/ScoreControl.tsx). Pure and node-importable.

/** A score topic's value, `[red, blue]`: null for a side with no finite number, both for anything but two entries. */
export function readScore(v: unknown): [red: number | null, blue: number | null] {
  const a: unknown[] = Array.isArray(v) || ArrayBuffer.isView(v) ? Array.from(v as ArrayLike<unknown>) : [];
  const side = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return a.length === 2 ? [side(a[0]), side(a[1])] : [null, null];
}
