// Pure helpers for the @KineticTunable metadata of a tunable field (label, units, range, step, whileRunning) and for
// the robot's live-tuning lock.  No React and type-only imports, so node tests load it directly
// (tests/tunableMeta.test.mjs).  The robot enforces a declared range itself; the app uses it only to refuse a value
// before sending it, to clamp the step buttons, and to draw a slider.  An undeclared field (no @KineticTunable, or
// `declared === false` because its range is invalid) behaves exactly as before: no range, the app's own step.
import type { OpModeRunState, TopicInfo, TunableField } from '@shared/protocol';

type MetaField = Pick<TunableField, 'name' | 'type' | 'label' | 'units' | 'min' | 'max' | 'step' | 'declared' | 'whileRunning'>;

const INT_TYPES = new Set<string>(['int', 'long', 'short', 'byte']);

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** A number as people read it: no float noise (0.1 + 0.2 shows as 0.3). */
function num(n: number): string {
  return String(parseFloat(n.toPrecision(12)));
}

/** The declared range of a field: only when `declared === true`, and only the bounds that are finite numbers. */
export function tunableRange(f: MetaField): { min?: number; max?: number; step?: number } {
  if (f.declared !== true) return {};
  const out: { min?: number; max?: number; step?: number } = {};
  if (finite(f.min)) out.min = f.min;
  if (finite(f.max)) out.max = f.max;
  if (finite(f.step) && f.step > 0) out.step = f.step;
  return out;
}

/** Step of the +/- buttons and the slider from the declaration: its step when > 0, else 1 for a declared whole-number field. */
export function declaredStep(f: MetaField): number | undefined {
  if (f.declared !== true) return undefined;
  if (finite(f.step) && f.step > 0) return f.step;
  return INT_TYPES.has(f.type) ? 1 : undefined;
}

/** The name people see: the declared label, else the Java field name. */
export function tunableTitle(f: Pick<TunableField, 'name' | 'label'>): string {
  const label = typeof f.label === 'string' ? f.label.trim() : '';
  return label || f.name;
}

/** The units text, trimmed ('' when none).  Microseconds sent as "us" read "µs", not the English word. */
export function unitsOf(f: Pick<TunableField, 'units'>): string {
  const u = typeof f.units === 'string' ? f.units.trim() : '';
  return u === 'us' ? 'µs' : u;
}

/** Name endings that state a unit (checked in order, so IN_PER_SEC wins over SEC), for fields that send no units. */
const NAME_UNITS: [RegExp, string][] = [
  [/_(IN_PER_SEC|IN_S|IPS)$/, 'in/s'],
  [/_(DEG_PER_SEC|DEG_S)$/, 'deg/s'],
  [/_(RAD_PER_SEC|RAD_S)$/, 'rad/s'],
  [/_(TICKS_PER_SEC|TPS)$/, 'ticks/s'],
  [/_RPM$/, 'rpm'],
  [/_(MS|MILLIS)$/, 'ms'],
  [/_(SEC|SECS|SECONDS)$/, 's'],
  [/_(IN|INCHES)$/, 'in'],
  [/_(DEG|DEGREES)$/, 'deg'],
  [/_(RAD|RADIANS)$/, 'rad'],
  [/_MM$/, 'mm'],
  [/_CM$/, 'cm'],
];

/**
 * The unit an UPPER_SNAKE field name ends in (AIM_SPINUP_SEC -> "s", DRIVE_SPEED_IN_PER_SEC -> "in/s"), or '' when
 * the field sends its own units or the name states none.  Only for numbers and lists of numbers.
 */
export function unitFromName(f: Pick<TunableField, 'name' | 'type' | 'units'>): string {
  if (unitsOf(f) || !/^(double|float|int|long|short|byte)(\[\])*$/.test(f.type)) return '';
  for (const [re, unit] of NAME_UNITS) if (re.test(f.name)) return unit;
  return '';
}

/** true when the robot refuses a change to this field right now: `whileRunning = false` and an OpMode is running. */
export function whileRunningBlocked(f: Pick<TunableField, 'whileRunning'>, opState: OpModeRunState | string | null | undefined): boolean {
  return f.whileRunning === false && opState === 'RUNNING';
}

/** The field has a min or max that the robot ignores (`declared === false`: the declaration's range is invalid). */
export function rangeIgnored(f: MetaField): boolean {
  return f.declared === false && (f.min !== undefined || f.max !== undefined);
}

/**
 * The declared range as words: "0 to 2 in, step 0.05", "At least 0 in", "At most 2 in", "Step 0.25".  Units follow
 * the bounds when `withUnits` is true (default).  '' when the field declares no range.
 */
export function rangeText(f: MetaField, withUnits = true): string {
  const r = tunableRange(f);
  const u = withUnits && unitsOf(f) ? ` ${unitsOf(f)}` : '';
  let bounds = '';
  if (r.min !== undefined && r.max !== undefined) bounds = `${num(r.min)} to ${num(r.max)}${u}`;
  else if (r.min !== undefined) bounds = `at least ${num(r.min)}${u}`;
  else if (r.max !== undefined) bounds = `at most ${num(r.max)}${u}`;
  const step = r.step !== undefined ? `step ${num(r.step)}` : '';
  const text = [bounds, step].filter(Boolean).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Why a typed number is refused before it is sent ("Must be between 0 and 2 in."), or null when it is in range. */
export function rangeError(f: MetaField, value: number): string | null {
  const r = tunableRange(f);
  if (!Number.isFinite(value)) return null;
  const u = unitsOf(f) ? ` ${unitsOf(f)}` : '';
  const below = r.min !== undefined && value < r.min;
  const above = r.max !== undefined && value > r.max;
  if (!below && !above) return null;
  if (r.min !== undefined && r.max !== undefined) return `Must be between ${num(r.min)} and ${num(r.max)}${u}.`;
  if (below) return `Must be at least ${num(r.min as number)}${u}.`;
  return `Must be at most ${num(r.max as number)}${u}.`;
}

/** A value kept inside the declared range (unchanged when the field declares none). */
export function clampToRange(f: MetaField, value: number): number {
  const r = tunableRange(f);
  let v = value;
  if (r.min !== undefined && v < r.min) v = r.min;
  if (r.max !== undefined && v > r.max) v = r.max;
  return v;
}

/** A slider needs a declared range with both bounds, and max above min. */
export function sliderRange(f: MetaField): { min: number; max: number; step?: number } | null {
  const r = tunableRange(f);
  if (r.min === undefined || r.max === undefined || !(r.max > r.min)) return null;
  return { min: r.min, max: r.max, step: declaredStep(f) };
}

/** A number with its units for screen readers and tooltips ("12.5 in"). */
export function valueWithUnits(value: number, units: string): string {
  return units ? `${num(value)} ${units}` : num(value);
}

/**
 * true when the robot code locked live tuning (Kinetic.liveTuning(false)): the Kinetic/LiveTuning topic is false, or,
 * before that topic arrives, the hello's `features.liveTuning` is false.
 */
export function liveTuningLocked(topicValue: unknown, helloLiveTuning: boolean | undefined): boolean {
  if (typeof topicValue === 'boolean') return !topicValue;
  return helloLiveTuning === false;
}

export const LOCK_REASON = {
  running: 'Can change only while no OpMode is running',
  liveTuning: 'Live tuning is locked by the robot code',
} as const;

/** Why an editor is locked right now, or null: the live-tuning lock first, then the field's whileRunning rule. */
export function tunableLockReason(
  f: Pick<TunableField, 'whileRunning'>,
  opState: OpModeRunState | string | null | undefined,
  locked: boolean,
): string | null {
  if (locked) return LOCK_REASON.liveTuning;
  if (whileRunningBlocked(f, opState)) return LOCK_REASON.running;
  return null;
}

const GAIN_ORDER = ['kP', 'kI', 'kD', 'kF'];

/**
 * Writable topics with role 'gain' (Kinetic.pidf(...) live gains), ordered by group, then kP, kI, kD, kF
 * (`meta.gain`), then name.
 */
export function liveGainTopics(topics: Record<string, TopicInfo>): TopicInfo[] {
  const gains = Object.values(topics).filter((t) => t && t.writable && t.meta?.role === 'gain');
  const rank = (t: TopicInfo) => {
    const g = typeof t.meta?.gain === 'string' ? GAIN_ORDER.indexOf(t.meta.gain) : -1;
    return g < 0 ? GAIN_ORDER.length : g;
  };
  const groupOf = (t: TopicInfo) => (typeof t.meta?.group === 'string' && t.meta.group) || t.name.split('/')[0] || '';
  return gains.sort((a, b) => groupOf(a).localeCompare(groupOf(b)) || rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/**
 * The robot's paste-ready snapshot text (Tunables.snapshotText() in the library), rebuilt from the current fields so it
 * follows every live change: a two-line header, then "<id> = <value>   (code <default>[, saved on the robot])" for
 * each field whose value differs from the code.  '' when nothing differs.
 */
export function tunableSnapshot(groups: readonly { fields: readonly Pick<TunableField, 'id' | 'value' | 'defaultValue' | 'modified' | 'saved'>[] }[]): string {
  const json = (v: unknown) => {
    try {
      return JSON.stringify(v) ?? 'null';
    } catch {
      return String(v);
    }
  };
  const lines: string[] = [];
  for (const g of groups) {
    for (const f of g.fields) {
      if (!f.modified) continue;
      lines.push(`${f.id} = ${json(f.value)}   (code ${json(f.defaultValue)}${f.saved ? ', saved on the robot' : ''})`);
    }
  }
  if (!lines.length) return '';
  return [
    '# Kinetic tuning snapshot: values on the robot that differ from the code.',
    '# Type each one into the named constant and redeploy. Kinetic never edits your Java on its own.',
    ...lines,
  ].join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ source badge

/** Where a tunable field was found (the field's `source` key). */
export type TunableSource = 'kinetic' | 'ftcDashboard' | 'panels';

/** The badge text of each source. */
export const SOURCE_LABEL: Record<TunableSource, string> = {
  kinetic: 'Kinetic',
  ftcDashboard: 'FTC Dashboard @Config',
  panels: 'Panels @Configurable',
};

/** The badge tooltip of each source: where the robot found the field. */
export const SOURCE_HINT: Record<TunableSource, string> = {
  kinetic: 'Registered with Kinetic in your robot code.',
  ftcDashboard: 'Found in a class with the FTC Dashboard @Config annotation.',
  panels: 'Found in a class with the Panels @Configurable annotation.',
};

/** The note under a field that FTC Dashboard can change too. */
export const FTC_DASHBOARD_NOTE = 'Also editable in FTC Dashboard. The last change wins.';

/** The field's source: 'ftcDashboard' or 'panels' as sent, anything else (absent included) 'kinetic'. */
export function tunableSource(f: Pick<TunableField, 'source'>): TunableSource {
  const s = f.source as unknown;
  return s === 'ftcDashboard' || s === 'panels' ? s : 'kinetic';
}

/** The note for a field ("Also editable in FTC Dashboard. The last change wins."), or '' when it needs none. */
export function sourceNote(f: Pick<TunableField, 'source'>): string {
  return tunableSource(f) === 'ftcDashboard' ? FTC_DASHBOARD_NOTE : '';
}
