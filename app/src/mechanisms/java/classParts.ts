// The parts that the motor and servo classes share.
import type { AnyKineticMechanism } from '../types.ts';
import { javaNumber } from './javaText.ts';
import { setpointField } from './mechanismShape.ts';

export interface ClassText {
  imports: string[];
  lines: string[];
}

export function setpointEnum(m: AnyKineticMechanism, what: string): string[] {
  const field = setpointField(m);
  const items = m.setpoints.map((s) => `${s.name}(${javaNumber(s.value)})`);
  const out = [`    /** Named ${what}. */`, '    public enum Setpoint {'];
  if (items.length === 0) out.push('        ; // add named positions on the Mechanisms page');
  else {
    const one = `        ${items.join(', ')};`;
    if (one.length <= 120) out.push(one);
    else items.forEach((it, i) => out.push(`        ${it}${i === items.length - 1 ? ';' : ','}`));
  }
  out.push(
    '',
    `        public final double ${field};`,
    '',
    `        Setpoint(double ${field}) {`,
    `            this.${field} = ${field};`,
    '        }',
    '    }',
  );
  return out;
}

export function commandMethod(orStuck = false): string[] {
  return [
    orStuck
      ? '    /** For autos: starts the move and finishes at the target, or when stuck (register it with KineticNamedCommands). */'
      : '    /** For autos: starts the move and finishes at the target (register it with KineticNamedCommands). */',
    '    public KineticCommand command(final Setpoint s) {',
    '        return new KineticCommand() {',
    '            @Override public void initialize() { goTo(s); }',
    orStuck
      ? '            @Override public void execute() { } // the servo moves on its own'
      : '            @Override public void execute() { } // the OpMode loop calls update()',
    `            @Override public boolean isFinished() { return ${orStuck ? 'atTarget() || stuck()' : 'atTarget()'}; }`,
    '            @Override public void end(boolean interrupted) { }',
    '        };',
    '    }',
  ];
}

/** `a.b().c().d()` as one line, or wrapped with the dots aligned 8 spaces in when it passes 120 columns. */
export function chain(indent: string, parts: string[]): string[] {
  const one = `${indent}${parts.join('')};`;
  if (one.length <= 120) return [one];
  const out: string[] = [];
  let line = indent + parts[0];
  for (const p of parts.slice(1)) {
    if ((line + p).length > 118) {
      out.push(line);
      line = `${indent}        ${p}`;
    } else line += p;
  }
  out.push(line + ';');
  return out;
}
