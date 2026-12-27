// Mechanism code generation: path B writes one self-contained `<Name>Mechanism.java` that
// runs the library's KineticMechanismControl (constants block first, @KineticTunable values, a Setpoint enum, init with
// the directions from Check, homing, goTo, an auto command, and a one-call update).  Its parts are in java/, with path
// C's edits (java/ownedValues.ts: the same values in the team's own fields and library calls) and path A's template
// classes (java/templateClass.ts).  Pure and test-importable (node --test): no React, no IPC.
// app/tests/codegen.golden.test.mjs compares the output with the checked-in robot/examples/mechanisms/*Mechanism.java.
import type { AnyKineticMechanism } from './types.ts';
import { hasErrors, isJavaIdentifier, validateMechanism } from './validate.ts';
import { mechanismClassName } from './java/javaText.ts';
import { UNIT_WORDS } from './java/mechanismShape.ts';
import { constantValues } from './java/ownedValues.ts';
import { motorClass } from './java/motorClass.ts';
import { servoClass } from './java/servoClass.ts';
import { type CodegenOptions, today } from './java/options.ts';

/** Where a generated class goes by default and its package. */
export const DEFAULT_FOLDER = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/';
export const DEFAULT_PACKAGE = 'org.firstinspires.ftc.teamcode.mechanisms';

export type CodegenResult =
  | { ok: true; className: string; fileName: string; text: string; values: Record<string, number> }
  | { ok: false; errors: string[] };

/** Renders path B for a mechanism, or the reasons it cannot (every validation error must be fixed first). */
export function generateMechanism(name: string, m: AnyKineticMechanism, opts: CodegenOptions = {}): CodegenResult {
  const issues = validateMechanism(name, m);
  const errors = issues.filter((i) => i.level === 'error').map((i) => i.message);
  if (!hasErrors(issues) && m.type !== 'servo' && m.units !== 'ticks' && !(m.ticksPerUnit != null && m.ticksPerUnit > 0)) {
    errors.push(`Type the encoder ticks per ${m.units} so the code can convert ${UNIT_WORDS[m.units]} to ticks.`);
  }
  const pkg = opts.packageName ?? DEFAULT_PACKAGE;
  if (!pkg.split('.').every(isJavaIdentifier)) errors.push(`"${pkg}" is not a Java package name.`);
  if (errors.length > 0) return { ok: false, errors };
  const date = opts.date ?? today();
  const className = mechanismClassName(name);
  const values = constantValues(m);
  const body = m.type === 'servo' ? servoClass(name, className, m, values) : motorClass(name, className, m, values, opts);
  const header = `package ${pkg};\n\n`;
  const text = header + body.imports.map((i) => `import ${i};\n`).join('') + '\n' +
    body.lines.join('\n').replace(/@DATE@/g, date) + '\n';
  return { ok: true, className, fileName: `${className}.java`, text, values };
}
