// The direction constants the project's code has now, for a mechanism of a starter template section, and the one
// warning while they differ from the Devices list (mechanisms/templateWriter.ts).  Read with the writer's dry run, so
// nothing is written; read again when the mechanism changes (a Save too) and when the window gets focus again.
import { useEffect, useMemo, useState } from 'react';
import { native } from '../../lib/ipc';
import { useTemplateProject } from '../../lib/useTemplateProject';
import {
  codeDirectionsOf,
  directionProbes,
  directionWarning,
  matchSection,
  templateMapReadOf,
  type CodeDirections,
} from '../../mechanisms/templateWriter';
import type { KineticMechanism } from '../../mechanisms/types';

export function useCodeDirections(name: string, kinetic: KineticMechanism | null): { code: CodeDirections | null; warning: string | null } {
  const { dir, project, loading } = useTemplateProject();
  const match = useMemo(() => {
    const m = project && kinetic ? matchSection(name, { type: kinetic.type, mountedOn: kinetic.mountedOn }, templateMapReadOf(project)) : null;
    return m?.ok ? m.match : null;
  }, [project, name, kinetic?.type, kinetic?.mountedOn]);
  const [read, setRead] = useState<{ match: typeof match; code: CodeDirections } | null>(null);
  const [focused, setFocused] = useState(0);
  useEffect(() => {
    const again = () => setFocused((n) => n + 1);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, []);
  useEffect(() => {
    if (!match) return;
    let live = true;
    const probes = directionProbes(match);
    void native.source
      .writeTargets(dir, probes, true)
      .then((res) => codeDirectionsOf(probes, res))
      // a file that cannot be read compares as unreadable, so the warning says so
      .catch((): CodeDirections => ({}))
      .then((code) => live && setRead({ match, code }));
    return () => {
      live = false;
    };
  }, [dir, match, kinetic, focused]);
  // no section: nothing to compare.  While the project or the file is being read, `code` is null.
  if (!match || !kinetic) return { code: loading ? null : {}, warning: null };
  const code = read && read.match === match ? read.code : null;
  return { code, warning: code ? directionWarning(kinetic, match, code) : null };
}
