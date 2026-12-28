// Curated dictionary of the FTC SDK, Kinetic, and core Java types that TeamCode uses most, for the Code Editor's
// completions, hover docs, and auto-imports.  Data only: no CodeMirror, no React, no I/O, so tests and the language
// modules import it freely.
//
// Each type has its package (the auto-import), its kind, a one-line doc, its supertypes (members are inherited along
// `extends`), and its members.  A member's `returns` is the type name the completion resolver follows for chains
// (`hardwareMap.get(DcMotorEx.class, "x").getVelocity()`); `T` means "the class literal argument" (HardwareMap.get) or
// the receiver's type argument (DeviceMapping<T>.get).  Nested types use a dotted name ("DcMotor.RunMode") and are
// imported through their outer type.
//
// The Kinetic entries mirror the public API in robot/src/com/kinetic (only real members); FTC entries follow SDK 10
// through 12.  Members only in newer SDKs say so in their doc.
import { type ApiMember, m, type ApiType, f } from './apiTypes.ts';
import { FTC_TYPES } from './ftcSdkApi.ts';
import { KINETIC_TYPES } from './kineticApi.ts';

/** Members every object has (java.lang.Object). */
export const OBJECT_MEMBERS: ApiMember[] = [
  m('equals(Object obj): boolean', 'True when the other object is equal to this one.'),
  m('hashCode(): int', 'A hash code consistent with equals.'),
  m('toString(): String', 'A readable text form of this object.'),
  m('getClass(): Class', 'The runtime class of this object.'),
];

// ---------------- Core Java ----------------

const JAVA_TYPES: ApiType[] = [
  {
    name: 'String', package: 'java.lang', kind: 'class', doc: 'Text.',
    members: [
      m('length(): int', 'Number of characters.'),
      m('isEmpty(): boolean', 'True for "".'),
      m('equals(Object other): boolean', 'True for the same characters: compare strings with this, not ==.'),
      m('equalsIgnoreCase(String other): boolean', 'Equal, ignoring case.'),
      m('contains(CharSequence s): boolean', 'True when the text contains s.'),
      m('startsWith(String prefix): boolean', 'True when the text starts with prefix.'),
      m('endsWith(String suffix): boolean', 'True when the text ends with suffix.'),
      m('indexOf(String s): int', 'Where s first appears, or -1.'),
      m('substring(int begin, int end): String', 'Characters from begin up to end.'),
      m('toLowerCase(): String', 'Lowercase copy.'),
      m('toUpperCase(): String', 'Uppercase copy.'),
      m('trim(): String', 'Copy without leading and trailing spaces.'),
      m('split(String regex): String[]', 'Splits around matches.'),
      m('charAt(int index): char', 'One character.'),
      m('static format(String format, Object... args): String', 'Formats like printf: String.format("%.2f", x).'),
      m('static valueOf(Object obj): String', 'Text form of a value.'),
    ],
  },
  {
    name: 'Math', package: 'java.lang', kind: 'class', doc: 'Math functions.',
    members: [
      f('static PI: double', 'Pi.'),
      m('static abs(double a): double', 'Absolute value.'),
      m('static max(double a, double b): double', 'The larger value.'),
      m('static min(double a, double b): double', 'The smaller value.'),
      m('static signum(double d): double', '-1, 0, or 1.'),
      m('static sqrt(double a): double', 'Square root.'),
      m('static pow(double a, double b): double', 'a to the power b.'),
      m('static hypot(double x, double y): double', 'Length of (x, y).'),
      m('static sin(double a): double', 'Sine (radians).'),
      m('static cos(double a): double', 'Cosine (radians).'),
      m('static atan2(double y, double x): double', 'Angle of (x, y) in radians.'),
      m('static toRadians(double deg): double', 'Degrees to radians.'),
      m('static toDegrees(double rad): double', 'Radians to degrees.'),
      m('static round(double a): long', 'Nearest whole number.'),
      m('static floor(double a): double', 'Rounds down.'),
      m('static ceil(double a): double', 'Rounds up.'),
    ],
  },
  {
    name: 'System', package: 'java.lang', kind: 'class', doc: 'System clock and utilities.',
    members: [
      m('static currentTimeMillis(): long', 'Wall-clock milliseconds.'),
      m('static nanoTime(): long', 'Monotonic nanoseconds for timing.'),
    ],
  },
  {
    name: 'Thread', package: 'java.lang', kind: 'class', doc: 'A thread of execution.',
    members: [
      m('static sleep(long millis): void', 'Pauses this thread (throws InterruptedException).'),
      m('static currentThread(): Thread', 'The running thread.'),
      m('static interrupted(): boolean', 'True when this thread was interrupted (clears the flag).'),
      m('interrupt(): void', 'Interrupts the thread.'),
      m('isInterrupted(): boolean', 'True when the thread was interrupted.'),
    ],
  },
  {
    name: 'List', package: 'java.util', kind: 'interface', doc: 'An ordered list.',
    members: [
      m('add(T element): boolean', 'Appends an element.'),
      m('get(int index): T', 'The element at index.'),
      m('set(int index, T element): T', 'Replaces the element at index.'),
      m('remove(int index): T', 'Removes the element at index.'),
      m('size(): int', 'Number of elements.'),
      m('isEmpty(): boolean', 'True with no elements.'),
      m('contains(Object o): boolean', 'True when the list has o.'),
      m('clear(): void', 'Removes every element.'),
    ],
  },
  { name: 'ArrayList', package: 'java.util', kind: 'class', doc: 'A resizable list.', extends: ['List'], members: [] },
  {
    name: 'Map', package: 'java.util', kind: 'interface', doc: 'Keys to values.',
    members: [
      m('put(K key, V value): V', 'Stores a value.'),
      m('get(Object key): V', 'The value for a key, or null.'),
      m('containsKey(Object key): boolean', 'True when the key is present.'),
      m('remove(Object key): V', 'Removes a key.'),
      m('size(): int', 'Number of entries.'),
    ],
  },
  { name: 'HashMap', package: 'java.util', kind: 'class', doc: 'A hash table map.', extends: ['Map'], members: [] },
  {
    name: 'Arrays', package: 'java.util', kind: 'class', doc: 'Array helpers.',
    members: [
      m('static asList(T... a): List<T>', 'A list view of the arguments.'),
      m('static toString(Object[] a): String', 'Text form of an array.'),
      m('static fill(double[] a, double val): void', 'Sets every element.'),
    ],
  },
];

/** Every dictionary type. */
export const FTC_API: ApiType[] = [...FTC_TYPES, ...KINETIC_TYPES, ...JAVA_TYPES];

const BY_NAME = new Map<string, ApiType>();
for (const t of FTC_API) BY_NAME.set(t.name, t);

/** A dictionary type by dotted name ("DcMotor", "DcMotor.RunMode"), also finding nested types through a supertype
 *  ("DcMotor.Direction" is DcMotorSimple.Direction). */
export function apiType(name: string): ApiType | undefined {
  const bare = name.replace(/<.*$/, '').trim();
  const hit = BY_NAME.get(bare);
  if (hit) return hit;
  const dot = bare.lastIndexOf('.');
  if (dot > 0) {
    const outer = apiType(bare.slice(0, dot));
    const leaf = bare.slice(dot + 1);
    const seen = new Set<string>();
    const walk = (t: ApiType | undefined): ApiType | undefined => {
      if (!t || seen.has(t.name)) return undefined;
      seen.add(t.name);
      const own = BY_NAME.get(`${t.name}.${leaf}`);
      if (own) return own;
      for (const s of t.extends ?? []) {
        const r = walk(BY_NAME.get(s));
        if (r) return r;
      }
      return undefined;
    };
    return walk(outer);
  }
  return undefined;
}

/** Members of a dictionary type including inherited ones (own first), without Object's members. */
export function apiMembers(name: string): ApiMember[] {
  const out: ApiMember[] = [];
  const seen = new Set<string>();
  const walk = (t: ApiType | undefined) => {
    if (!t || seen.has(t.name)) return;
    seen.add(t.name);
    out.push(...t.members);
    for (const s of t.extends ?? []) walk(apiType(s));
  };
  walk(apiType(name));
  return out;
}

/** Fully qualified name to import for a dictionary type ("com.qualcomm.robotcore.hardware.DcMotor" for both DcMotor and
 *  DcMotor.RunMode); null for java.lang types, which need no import. */
export function apiImport(t: ApiType): string | null {
  if (t.package === 'java.lang') return null;
  return `${t.package}.${t.name.split('.')[0]}`;
}
