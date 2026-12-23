// Finds code that already runs a flywheel's or roller's motors with the hub's velocity control (mechanisms/hubGuard.ts),
// and keeps what the student chose to save instead (HubGuardCard.tsx).
import { useEffect, useMemo, useState } from 'react';
import { native } from '../../lib/ipc';
import { HUB_SCAN_MAX_FILES, hubGuardApplies, isGuardSource, robotModeHits, scanSourceForHub, sortHubHits, type HubGuardHit } from '../../mechanisms/hubGuard';
import { readChecks } from '../../mechanisms/mechanismStore';
import { projectPath, relativeToProject } from '../../mechanisms/ownership';
import type { KineticMechanism } from '../../mechanisms/types';
import { readMaxSpeed } from '../../tuning/burst';
import { cardKey, useCardRun } from './TestCard';

/** `file`: the class Kinetic wrote for the mechanism (its own code is not a hit). */
export function useHubGuard(name: string, kinetic: KineticMechanism, projectDir: string | null, file: string | null | undefined) {
  const guardOn = hubGuardApplies(kinetic.type);
  const motorNames = kinetic.motors.map((x) => x.name).filter(Boolean);
  const scanKey = `${projectDir ?? ''}|${name}|${motorNames.join('|')}|${file ?? ''}`;
  const [codeHits, setCodeHits] = useState<{ key: string; hits: HubGuardHit[] } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanNonce, setScanNonce] = useState(0);
  const [guardChoice, setGuardChoice] = useState<'hub' | 'kinetic'>('hub');
  const [guardConfirmed, setGuardConfirmed] = useState(false);
  const modeRun = useCardRun(cardKey(name, 'runMode'));
  const checksRun = useCardRun(cardKey(name, 'checks'));
  const maxRun = useCardRun(cardKey(name, 'ftMax'));
  const maxValues = guardOn ? maxRun?.values : undefined;
  // memoized: the card resets its preview when this changes, so a new object each render would close it at once
  const maxSpeed = useMemo(() => (maxValues ? readMaxSpeed(maxValues) : null), [maxValues]);

  // Reads the project's code for the hub's velocity control on this mechanism's motors (Electron, with a project only).
  useEffect(() => {
    if (!guardOn || !projectDir || !motorNames.length) {
      setCodeHits(null);
      setScanning(false);
      return;
    }
    let live = true;
    const key = scanKey;
    const own = file ? file.replace(/\\/g, '/').toLowerCase() : null;
    setScanning(true);
    void (async () => {
      const hits: HubGuardHit[] = [];
      try {
        const root = projectPath(projectDir, 'TeamCode/src/main');
        const files = [...(await native.fs.findFiles(root, '*.java').catch(() => [] as string[])), ...(await native.fs.findFiles(root, '*.kt').catch(() => [] as string[]))];
        let read = 0;
        for (const f of files) {
          if (!live || read >= HUB_SCAN_MAX_FILES) break;
          const rel = relativeToProject(projectDir, f) ?? f;
          if (!isGuardSource(rel) || (own && rel.replace(/\\/g, '/').toLowerCase() === own)) continue;
          read++;
          const text = await native.fs.readText(f).catch(() => '');
          hits.push(...scanSourceForHub(rel, text, motorNames));
        }
      } finally {
        if (live) {
          setCodeHits({ key, hits });
          setScanning(false);
        }
      }
    })();
    return () => {
      live = false;
    };
    // motorNames and file are in scanKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guardOn, scanKey, scanNonce]);

  // a different mechanism starts the choice over
  useEffect(() => {
    setGuardChoice('hub');
    setGuardConfirmed(false);
  }, [name]);

  const robotHits = guardOn
    ? robotModeHits([...(modeRun?.values ? readChecks(modeRun.values).lines : []), ...(checksRun?.values ? readChecks(checksRun.values).lines : [])], motorNames)
    : [];
  const guardHits = sortHubHits([...(codeHits?.key === scanKey ? codeHits.hits : []), ...robotHits]);
  const guardActive = guardOn && guardHits.length > 0;
  /** The Kinetic class waits until the student picks it anyway and confirms. */
  const guardBlocks = guardActive && !(guardChoice === 'kinetic' && guardConfirmed);
  /** The first read of the code has not finished: creating or writing the Kinetic class waits for it. */
  const guardPending = guardOn && !!projectDir && motorNames.length > 0 && codeHits?.key !== scanKey;

  return {
    applies: guardOn,
    motorNames,
    hits: guardHits,
    active: guardActive,
    blocks: guardBlocks,
    pending: guardPending,
    scanning,
    rescan: () => setScanNonce((n) => n + 1),
    maxSpeed,
    choice: guardChoice,
    confirmed: guardConfirmed,
    setChoice: (c: 'hub' | 'kinetic') => {
      setGuardChoice(c);
      if (c === 'hub') setGuardConfirmed(false);
    },
    setConfirmed: setGuardConfirmed,
  };
}
