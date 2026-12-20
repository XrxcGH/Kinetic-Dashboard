// The mechanism codegen backend registry (FRC plan prerequisite P10).  One entry per backend, in picker order; a new
// backend (FRC plan S48: Phoenix 6, REVLib, WPILib) adds its module here and one line to BACKENDS.
import { kineticFtcBackend } from './kinetic.ts';
import type { CodegenBackend } from './types.ts';
import type { ProgramId } from '../../../shared/program/types.ts';

export type { CodegenBackend } from './types.ts';

/** Every backend, in picker order. */
export const CODEGEN_BACKENDS: readonly CodegenBackend[] = [kineticFtcBackend];

/** The backend FTC projects use (path B), and the one a mechanism with no saved choice gets. */
export const DEFAULT_BACKEND_ID = kineticFtcBackend.id;

/** The backend with this id, or null for an unknown id. */
export function codegenBackend(id: string): CodegenBackend | null {
  return CODEGEN_BACKENDS.find((b) => b.id === id) ?? null;
}

/** The backends whose code builds in a project of this program, in picker order. */
export function backendsFor(program: ProgramId): CodegenBackend[] {
  return CODEGEN_BACKENDS.filter((b) => b.programs.includes(program));
}
