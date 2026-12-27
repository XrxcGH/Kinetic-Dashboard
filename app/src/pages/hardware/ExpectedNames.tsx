// Expected names card: checks the device names the code uses against the robot configuration (one letter or a capital
// off is the usual mistake).
import { useEffect, useMemo, useState } from 'react';
import type { DeviceInfo } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { expectedDeviceNames } from '../../robot/discover';
import { checkExpectedNames, EXPECTED_NAMES_KEY, pickExpectedNames, scanCodeDeviceNames } from '../../robot/nameCheck';
import { Empty, HeadButton, Icon, PanelCard } from '../../components/panelKit';
import { usePersistentState } from '../../lib/storage';
import { useProjectDir } from '../../lib/appSettings';
import { isElectron, native } from '../../lib/ipc';
import { StateIcon } from '../../widgets/basic/common';

/** Device names found in the project's code (null while scanning, or without a project folder). */
function useCodeDeviceNames(): { names: string[]; files: number } | null {
  const [projectDir] = useProjectDir();
  const [found, setFound] = useState<{ names: string[]; files: number } | null>(null);
  useEffect(() => {
    if (!isElectron || !projectDir) return setFound(null);
    let alive = true;
    scanCodeDeviceNames(projectDir, native.fs).then(
      (r) => alive && setFound(r),
      () => alive && setFound(null),
    );
    return () => {
      alive = false;
    };
  }, [projectDir]);
  return found;
}

export function ExpectedNames({ devices, checked }: { devices: DeviceInfo[]; checked: boolean }) {
  const groups = useRobot((s) => s.tunables);
  const fromTunables = useMemo(() => expectedDeviceNames(groups), [groups]);
  const fromCode = useCodeDeviceNames();
  const [custom, setCustom] = usePersistentState<string[] | null>(EXPECTED_NAMES_KEY, null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // Precedence: your own list, then a Hardware group of text tunables, then the names the code passes to hardwareMap.
  const { expected, autoSource } = pickExpectedNames(custom, fromTunables, fromCode?.names);
  const check = checkExpectedNames(expected, devices.map((d) => d.name));
  const { results, extra } = check;
  const missing = check.missing.length;
  const sourceHint = custom
    ? 'Your own list (saved on this laptop).'
    : autoSource === 'tunables'
      ? 'From the robot: the text constants in Hardware groups of the tunables (for example Constants.Hardware.FRONT_LEFT_MOTOR = "frontLeft").'
      : autoSource === 'code'
        ? `Found in your code: the names passed to hardwareMap in ${fromCode!.files} source file${fromCode!.files === 1 ? '' : 's'} of the project folder.`
        : fromCode
          ? 'No hardwareMap names found in the project folder. Press Edit list to type the names your code uses.'
          : 'Choose the project folder (Code & Deploy) to find the names in your code, or press Edit list to type them.';
  // With no names, the centered empty state carries the hint (one centered block, not a left-aligned line above it).
  const showEmpty = !editing && expected.length === 0;

  return (
    <PanelCard
      icon="clipboard"
      title="Expected names"
      sub="Does the robot configuration have every device the code asks for?"
      actions={
        <HeadButton
          icon={editing ? 'x' : 'pencil'}
          label={editing ? 'Cancel' : 'Edit list'}
          showLabel
          onClick={() => {
            setDraft(expected.join('\n'));
            setEditing(!editing);
          }}
        />
      }
    >
      <div className="sp-col" style={{ gap: 12 }}>
        {!showEmpty && (
          <div className="row" style={{ gap: 10 }}>
            {expected.length > 0 &&
              (!checked ? (
                <span className="badge off" aria-live="polite">
                  ○ {expected.length} name{expected.length === 1 ? '' : 's'}, not checked yet
                </span>
              ) : missing ? (
                <span className="badge err" aria-live="polite">
                  ✕ {missing} missing
                </span>
              ) : (
                <span className="badge ok" aria-live="polite">
                  <span aria-hidden>✓</span> All {expected.length} present
                </span>
              ))}
            <span className="hint" style={{ flex: '1 1 260px', minWidth: 0 }}>
              {sourceHint}
              {!checked && expected.length > 0 && ' Connect to the robot to check them against its configuration.'}
            </span>
          </div>
        )}
        {editing ? (
          <div className="col" style={{ gap: 10 }}>
            <textarea className="textarea mono" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Expected device names, one per line" spellCheck={false} />
            <div className="row">
              <button
                className="btn primary"
                onClick={() => {
                  setCustom(
                    draft
                      .split(/\n|,/)
                      .map((s) => s.trim())
                      .filter(Boolean),
                  );
                  setEditing(false);
                }}
              >
                <Icon name="check" size={15} /> Save list
              </button>
              <button
                className="btn ghost"
                onClick={() => {
                  setCustom(null);
                  setEditing(false);
                }}
              >
                Use the names from the code
              </button>
            </div>
          </div>
        ) : expected.length === 0 ? (
          <Empty icon={<StateIcon name="list" size={24} />} title="No expected names yet" page>
            {custom ? 'Press Edit list and type the device names your code uses, one per line.' : sourceHint}
          </Empty>
        ) : (
          <div className="table-box">
            <table className="table sp-hw-check" aria-label="Expected device names check">
              <thead>
                <tr>
                  <th>Name in the code</th>
                  <th>In the robot configuration?</th>
                  <th>Closest configured name</th>
                </tr>
              </thead>
              <tbody className="stagger">
                {results.map((r) => (
                  <tr key={r.name}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {r.name}
                    </td>
                    <td>
                      {!checked ? (
                        <span className="badge off">○ Not checked</span>
                      ) : r.present ? (
                        <span className="badge ok">
                          <span aria-hidden>✓</span> Present
                        </span>
                      ) : (
                        <span className="badge err">
                          <span aria-hidden>✕</span> Missing
                        </span>
                      )}
                    </td>
                    <td>
                      {!checked ? (
                        ''
                      ) : r.close && r.close.distance <= 4 ? (
                        <span>
                          <span className="mono text-warn">"{r.close.name}"</span> <span className="hint">({r.close.hint}; rename one to match)</span>
                        </span>
                      ) : r.present ? (
                        ''
                      ) : (
                        <span className="hint">Nothing close: add it in Configure Robot</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!editing && extra.length > 0 && devices.length > 0 && (
          <div className="hint">
            Configured but not in the list: <span className="mono">{extra.join(', ')}</span>
          </div>
        )}
      </div>
    </PanelCard>
  );
}
