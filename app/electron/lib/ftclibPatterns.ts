// FTCLib and SolversLib writer patterns.  The two libraries share these member names (packages com.arcrobotics.ftclib and
// com.seattlesolvers.solverslib), so one entry serves both.  Each entry is a shape javaPatterns.ts already writes:
// ftclibTarget builds the TargetEdit for source.writeTargets.  InterpLUT's get() throws at the table ends, so Kinetic only
// writes lut.add rows and never calls get().
import type { TargetEdit, TargetShape } from '../../shared/ipc';
import type { CallArgsShape } from './javaPatternShapes.ts';

/** The ids of the FTCLib and SolversLib writer patterns. */
export type FtcLibPatternId = 'setVeloCoefficients' | 'setFeedforwardCoefficients' | 'setPositionCoefficient' | 'pidfController' | 'lutAdd';

export interface FtcLibPattern {
  id: FtcLibPatternId;
  /** How the code reads (Java; Kotlin drops `new`). */
  form: string;
  /** The libraries whose classes use these names. */
  libraries: readonly ('ftclib' | 'solverslib')[];
  /** The value names in argument order; lutAdd's x is the row key (opts.key), and only y is written. */
  args: readonly string[];
}

const BOTH = ['ftclib', 'solverslib'] as const;

export const FTCLIB_PATTERNS: readonly FtcLibPattern[] = [
  { id: 'setVeloCoefficients', form: 'motor.setVeloCoefficients(kP, kI, kD)', libraries: BOTH, args: ['kP', 'kI', 'kD'] },
  { id: 'setFeedforwardCoefficients', form: 'motor.setFeedforwardCoefficients(kS, kV, kA)', libraries: BOTH, args: ['kS', 'kV', 'kA'] },
  { id: 'setPositionCoefficient', form: 'motor.setPositionCoefficient(kP)', libraries: BOTH, args: ['kP'] },
  { id: 'pidfController', form: 'new PIDFController(kP, kI, kD, kF)', libraries: BOTH, args: ['kP', 'kI', 'kD', 'kF'] },
  { id: 'lutAdd', form: 'lut.add(x, y)', libraries: BOTH, args: ['x', 'y'] },
];

/** Where an FTCLib value is and what to write there. */
export interface FtcLibTargetOptions {
  /** The .java or .kt file, relative to the project folder or absolute inside it. */
  file: string;
  /** Outer class first. */
  classChain: string[];
  /** Which value of the pattern (one of its args; lutAdd writes only y). */
  arg: string;
  value: number;
  /** The motor variable of a setter, or the table variable of lut.add (absent: a call with no receiver). */
  receiver?: string;
  /** pidfController: the field (or the variable assigned in `method`) that holds the controller. */
  holder?: string;
  /** pidfController: the method or constructor that assigns the holder (absent: the field's own initializer). */
  method?: string;
  /** lutAdd: the row's x, which picks the one lut.add(x, ...) call to change. */
  key?: number;
  id?: string;
  lastWritten?: number;
  comment?: string;
  ownership?: TargetEdit['ownership'];
}

/** The pattern entry with this id. */
export function ftclibPattern(id: FtcLibPatternId): FtcLibPattern {
  const p = FTCLIB_PATTERNS.find((x) => x.id === id);
  if (!p) throw new Error(`No FTCLib pattern ${JSON.stringify(id)}`);
  return p;
}

/** A TargetEdit for one value of an FTCLib or SolversLib pattern (for source.writeTargets). */
export function ftclibTarget(id: FtcLibPatternId, o: FtcLibTargetOptions): TargetEdit {
  const p = ftclibPattern(id);
  const index = p.args.indexOf(o.arg);
  if (index < 0 || (id === 'lutAdd' && o.arg !== 'y')) {
    throw new Error(`${p.form}: the value must be ${id === 'lutAdd' ? 'y (x is the row key)' : p.args.join(', ')}`);
  }
  let member: string;
  let shape: TargetShape;
  if (id === 'pidfController') {
    if (!o.holder) throw new Error(`${p.form}: holder (the field or variable that holds the controller) is required`);
    member = o.holder;
    shape = { kind: 'constructorArgs', site: o.method ? { at: 'assignment', method: o.method } : { at: 'field' }, path: [{ call: 'new PIDFController', index }] };
  } else if (id === 'lutAdd') {
    if (o.key === undefined || !Number.isFinite(o.key)) throw new Error(`${p.form}: key (the row's x) is required`);
    member = 'add';
    const s: CallArgsShape = { kind: 'callArgs', receiver: o.receiver, index, match: { index: 0, value: o.key } };
    shape = s;
  } else {
    member = id;
    shape = { kind: 'callArgs', receiver: o.receiver, index };
  }
  const edit: TargetEdit = { file: o.file, classChain: [...o.classChain], member, shape, value: o.value };
  if (o.id !== undefined) edit.id = o.id;
  if (o.lastWritten !== undefined) edit.lastWritten = o.lastWritten;
  if (o.comment !== undefined) edit.comment = o.comment;
  if (o.ownership !== undefined) edit.ownership = o.ownership;
  return edit;
}
