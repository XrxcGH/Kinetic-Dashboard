// The mechanism codegen backend contract (FRC plan prerequisite P10; MECHANISM-TOOLS-SPEC §4.2.3, FRC-SPEC §3.15).
// A backend turns one mechanism setup into one source file for one robot library: today the FTC Kinetic library's
// path B class (kinetic.ts, the code codegen.ts has always written); later the FRC Phoenix 6, REVLib, and WPILib
// backends (FRC plan S48).  The registry (index.ts) lists them; pages pick one by id.
//
// Pure and test-importable (node --test): no React, no IPC.
import type { CodegenOptions, CodegenResult } from '../codegen.ts';
import type { AnyKineticMechanism } from '../types.ts';
import type { ProgramId } from '../../../shared/program/types.ts';

/** One codegen backend: what it targets, where its file goes by default, and the generator. */
export interface CodegenBackend {
  /** Stable id, saved with a mechanism's last generate choice: `kinetic-ftc`, later `phoenix6`, `revlib`, `wpilib`. */
  readonly id: string;
  /** As shown in a backend picker (sentence case). */
  readonly label: string;
  /** The programs whose projects this backend's code builds in (FRC plan P9). */
  readonly programs: readonly ProgramId[];
  /** The language of the generated file. */
  readonly language: 'java';
  /** Default folder from the project root (forward slashes, trailing slash). */
  readonly defaultFolder: string;
  /** Default package of the generated class. */
  readonly defaultPackage: string;
  /** Renders the file, or the reasons it cannot (every validation error must be fixed first). */
  generate(name: string, m: AnyKineticMechanism, opts?: CodegenOptions): CodegenResult;
}
