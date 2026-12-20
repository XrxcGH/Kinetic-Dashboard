// The FTC Kinetic library backend: path B's self-contained `<Name>Mechanism.java` on KineticMechanismControl, exactly
// as codegen.ts generateMechanism writes it (the golden files in robot/examples/mechanisms/ check it byte for byte).
import { DEFAULT_FOLDER, DEFAULT_PACKAGE, generateMechanism } from '../codegen.ts';
import type { CodegenBackend } from './types.ts';

export const kineticFtcBackend: CodegenBackend = {
  id: 'kinetic-ftc',
  label: 'Kinetic library',
  programs: ['ftc'],
  language: 'java',
  defaultFolder: DEFAULT_FOLDER,
  defaultPackage: DEFAULT_PACKAGE,
  generate: (name, m, opts) => generateMechanism(name, m, opts),
};
