// The tunables the color tuner reads and writes: which ones are bound, their text, and the first guesses by name.
import type { TunableField } from '@shared/protocol';
import { arrayLength } from '../../lib/visionColor';

/** The chosen tunable ids ('' = none): the lower and upper bound of up to two ranges, and the region. */
export interface Binding {
  lower: [string, string];
  upper: [string, string];
  roi: string;
}

export const INT_ARRAY = /^(int|long|short|byte)\[\]$/;
export const valuesText = (v: unknown) => (Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? String(Math.round(x * 1000) / 1000) : String(x))).join(', ') : '');

/** "Sim/Color.lower (double[3])": the tunable's id and its type with its length. */
export function fieldOption(f: TunableField): string {
  const n = arrayLength(f);
  return `${f.id} (${f.type.replace('[]', `[${n}]`)})`;
}

/** The first candidate whose id ends with one of the words (after a dot, slash, or underscore), or ''. */
export function guessField(list: TunableField[], re: RegExp, not: string[] = []): string {
  return list.find((f) => re.test(f.id) && !not.includes(f.id))?.id ?? '';
}
