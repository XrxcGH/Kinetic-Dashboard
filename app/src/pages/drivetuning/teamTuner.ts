// The team's Pedro Quickstart tuner copy, read once per project folder (item 11 S44; DRIVE-TUNING-SPEC §3.6, §5.3 item
// 8): the ForesightTuner.java (or HeadingTuner.java) in TeamCode, by its upstream file name as the drift check finds it,
// gives its ALPHA and fingerprint (pedroAutoTune.ts teamTunerIdentity).  The Foresight results and the Pedro AutoTune
// bridge pick the follower constants from it (estimators.ts resolveFollowerConstants).  Desktop app only; in a plain
// browser, or with no copy, the identity is null and the current Quickstart constants apply with a note.
import { useEffect } from 'react';
import { create } from 'zustand';
import { isElectron, native } from '../../lib/ipc';
import { joinPath } from '../../lib/paths';
import type { TunerIdentity } from '../../tuning/drive/estimators';
import { TEAM_TUNER_FILES, teamTunerIdentity } from '../../tuning/drive/pedroAutoTune';
import { useDrivePage } from './pageStore';

interface TeamTunerState {
  /** The project folder the identity was read for. */
  dir: string | null;
  tuner: TunerIdentity | null;
}

const useTeamTunerStore = create<TeamTunerState>(() => ({ dir: null, tuner: null }));

async function readTuner(dir: string): Promise<TunerIdentity | null> {
  const teamCode = joinPath(dir, 'TeamCode');
  if (!(await native.fs.exists(teamCode))) return null;
  const files = await native.fs.findFiles(teamCode, '*.java').catch(() => [] as string[]);
  const names = new Set(TEAM_TUNER_FILES);
  const read: { path: string; text: string }[] = [];
  for (const f of files) {
    const base = (f.split(/[\\/]/).pop() ?? '').replace(/\.java$/i, '');
    if (!names.has(base)) continue;
    try {
      read.push({ path: f, text: await native.fs.readText(f) });
    } catch {
      // unreadable: treated as not found
    }
  }
  return teamTunerIdentity(read);
}

/** The team's tuner copy for the open project (null until read, in a browser, or when there is none). */
export function useTeamTuner(): TunerIdentity | null {
  const dir = useDrivePage((p) => p.project?.dir ?? null);
  const s = useTeamTunerStore();
  useEffect(() => {
    if (!isElectron || !dir || s.dir === dir) return;
    let gone = false;
    void readTuner(dir)
      .then((tuner) => {
        if (!gone) useTeamTunerStore.setState({ dir, tuner });
      })
      .catch(() => {
        if (!gone) useTeamTunerStore.setState({ dir, tuner: null });
      });
    return () => {
      gone = true;
    };
  }, [dir, s.dir]);
  return s.dir === dir ? s.tuner : null;
}
