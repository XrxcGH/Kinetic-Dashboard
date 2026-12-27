// The Distances list: the distances a person shoots from, set once.  Each new row starts with the current one as its
// taped distance.


/** The longest distance the list takes (in): about the diagonal of a field. */
export const MAX_DISTANCE_IN = 250;

/** The Distances list: positive numbers in the order typed, without repeats; problems are plain sentences. */
export function parseDistances(text: string): { values: number[]; problems: string[] } {
  const values: number[] = [];
  const problems: string[] = [];
  for (const part of String(text ?? '').split(/[\s,;]+/).filter((p) => p !== '')) {
    const n = Number(part);
    if (!Number.isFinite(n)) problems.push(`"${part}" is not a number.`);
    else if (n <= 0 || n > MAX_DISTANCE_IN) problems.push(`A distance must be more than 0 and at most ${MAX_DISTANCE_IN} in; ${part} is not.`);
    else if (!values.includes(n)) values.push(n);
  }
  return { values, problems };
}

/** The index in use, kept inside the list (0 for an empty list). */
export function distanceIndex(count: number, at: number): number {
  if (count <= 0 || !Number.isFinite(at)) return 0;
  return Math.min(count - 1, Math.max(0, Math.floor(at)));
}

/** "Next distance": the one after, and back to the first after the last. */
export function nextDistanceIndex(count: number, at: number): number {
  if (count <= 0) return 0;
  return (distanceIndex(count, at) + 1) % count;
}

/** The distance a new row pre-fills as its taped distance, or null with no list. */
export function currentDistance(values: readonly number[], at: number): number | null {
  return values.length ? values[distanceIndex(values.length, at)] : null;
}
