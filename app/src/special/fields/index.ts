// Built-in field drawings (like Elastic's game field images).  The field widget draws the chosen one under the
// robot's own overlays.  'plain' is a generic 6 x 6 tile field whose size comes from the widget settings.
import type { FieldOp } from '@shared/protocol';
import { BIOBUZZ_2026 } from './biobuzz2026';

export interface FieldPreset {
  id: string;
  name: string;
  /** Field side length in inches (wall to wall). */
  size: number;
  tiles: number;
  ops: FieldOp[];
}

export const FIELD_PRESETS: FieldPreset[] = [BIOBUZZ_2026, { id: 'plain', name: 'Plain tiles (size below)', size: 0, tiles: 6, ops: [] }];

/** The current season's field, used by new field widgets. */
export const DEFAULT_FIELD_PRESET = BIOBUZZ_2026.id;

/** The preset for an id; undefined (old layouts) means the current season field; 'plain' means none. */
export function fieldPreset(id: string | undefined): FieldPreset | undefined {
  const want = id ?? DEFAULT_FIELD_PRESET;
  return FIELD_PRESETS.find((p) => p.id === want && p.size > 0);
}
