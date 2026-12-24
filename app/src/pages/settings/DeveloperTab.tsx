// Settings > Developer: automatic-tab test patterns, protocol and versions, the app data folder, and the developer tools.
import { useEffect, useRef, useState } from 'react';
import { PROTOCOL_VERSION } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { buildLabel } from '../../robot/selectors';
import { featureLabel, featureOn, robotCodeText } from './robotInfo';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { notify, notifyError } from '../../components/toast';
import { getAppSetting, setAppSetting } from '../../lib/appSettings';
import { DEFAULT_TESTING_PATTERNS, setTestingPatterns, TESTING_PATTERNS_KEY, type TestingPatterns } from '../../dashboard/robotEvents';
import { Card, IC, Icon, Row } from './blocks';
import { useAppInfo } from '../../lib/hooks';
import { platformName } from '../../lib/platform';
import { browserVersionText } from '../../lib/version';

export function DeveloperTab() {
  return (
    <>
      <div className="settings-banner" role="note">
        <Icon d={IC.warn} size={18} />
        <div>
          <strong>Advanced settings</strong>
          <span>These change how Kinetic decides which tab to show and expose internals for troubleshooting. The defaults are right for most teams.</span>
        </div>
      </div>
      <div className="settings-cards">
        <PatternsCard />
        <VersionsCard />
        <div className="settings-cards-col">
          <DataFolderCard />
          <DevToolsCard />
        </div>
      </div>
    </>
  );
}

function PatternsCard() {
  const [groups, setGroups] = useState(DEFAULT_TESTING_PATTERNS.groups.join(', '));
  const [names, setNames] = useState(DEFAULT_TESTING_PATTERNS.names.join(', '));
  const loadedRef = useRef(false);

  useEffect(() => {
    void getAppSetting<TestingPatterns>(TESTING_PATTERNS_KEY).then((p) => {
      loadedRef.current = true;
      if (p && Array.isArray(p.groups) && Array.isArray(p.names)) {
        setGroups(p.groups.join(', '));
        setNames(p.names.join(', '));
      }
    });
  }, []);

  const split = (s: string) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);

  const save = () => {
    const p: TestingPatterns = { groups: split(groups), names: split(names) };
    setTestingPatterns(p);
    void setAppSetting(TESTING_PATTERNS_KEY, p);
    notify('Testing patterns saved.', 'ok', { timeoutMs: 1800 });
  };

  const reset = () => {
    setGroups(DEFAULT_TESTING_PATTERNS.groups.join(', '));
    setNames(DEFAULT_TESTING_PATTERNS.names.join(', '));
    setTestingPatterns(DEFAULT_TESTING_PATTERNS);
    void setAppSetting(TESTING_PATTERNS_KEY, DEFAULT_TESTING_PATTERNS);
  };

  return (
    <Card
      id="patterns"
      title="Automatic-tab test patterns"
      sub="An OpMode whose group or name has one of these words (whole words) counts as a test or tuning OpMode, and selects the Testing tab."
      icon={IC.tabs}
      wide
    >
      <div className="settings-rows">
        <Row label="Words in the group" htmlFor="set-groups" stack>
          <input id="set-groups" className="input settings-wide-input" value={groups} spellCheck={false} onChange={(e) => setGroups(e.target.value)} onBlur={save} />
        </Row>
        <Row label="Words in the name" htmlFor="set-names" stack>
          <input id="set-names" className="input settings-wide-input" value={names} spellCheck={false} onChange={(e) => setNames(e.target.value)} onBlur={save} />
        </Row>
      </div>
      <p className="hint settings-note">Comma-separated, not case-sensitive, and a plural "s" also matches ("Test" matches "Tests" but not "Contest"). Saved when you leave a box.</p>
      <div className="toolbar settings-actions">
        <button className="btn" onClick={save}>
          Save patterns
        </button>
        <button className="btn" onClick={reset}>
          Reset to defaults
        </button>
      </div>
    </Card>
  );
}

function VersionsCard() {
  const hello = useRobot((s) => s.hello);
  const info = useAppInfo();
  const features = hello ? Object.entries(hello.features as unknown as Record<string, unknown>) : [];
  return (
    <Card id="developer" title="Protocol and versions" icon={IC.code}>
      <div className="kv settings-kv">
        <span>App version</span>
        <span className="mono">{info ? `${info.version}${info.isPackaged ? '' : ' (development)'}` : isElectron ? '…' : browserVersionText()}</span>
        <span>Platform</span>
        <span className="mono">{platformName(info?.platform)}</span>
        <span>App protocol</span>
        <span className="mono">{PROTOCOL_VERSION}</span>
        <span>Robot protocol</span>
        <span className="mono">{hello ? hello.protocol : 'Not connected'}</span>
        <span>Robot server</span>
        <span className="mono">{hello ? hello.server : 'Not connected'}</span>
        <span>Code on the robot</span>
        <span className="mono settings-break">
          {robotCodeText(hello?.build, buildLabel(hello?.build))}
        </span>
      </div>
      {features.length > 0 && (
        <div className="settings-features">
          <span className="label">Robot features</span>
          <div className="settings-feature-list">
            {features.map(([k, v]) => (
              <span key={k} className={`badge ${featureOn(v) ? 'ok' : 'off'}`} title={k}>
                {featureOn(v) ? `✓ ${featureLabel(k)}` : `${featureLabel(k)}: off`}
              </span>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function DataFolderCard() {
  const info = useAppInfo();
  const open = async () => {
    if (!info) return;
    try {
      const err = await native.shell.openPath(info.userDataDir);
      if (err) notify(`Could not open the folder: ${err}`, 'err');
    } catch (e) {
      notifyError('Could not open the folder', e);
    }
  };
  return (
    <Card id="data" title="App data folder" sub="Layouts, settings, and recordings that Kinetic keeps on this laptop." icon={IC.folder}>
      <div className={`settings-path ${info ? '' : 'unset'}`} title={info?.userDataDir}>
        <Icon d={IC.folder} size={18} />
        <span className="mono truncate">{info ? info.userDataDir : isElectron ? 'Loading…' : "This browser's storage"}</span>
      </div>
      <div className="toolbar settings-actions">
        <button className="btn" onClick={() => void open()} disabled={!isElectron || !info}>
          Open the app data folder
        </button>
        {!isElectron && <span className="hint">Needs the Kinetic desktop app.</span>}
      </div>
    </Card>
  );
}

/** A console window with a prompt, for the developer tools card. */
const DEVTOOLS_ICON = 'M4.5 4.5h15A1.5 1.5 0 0 1 21 6v12a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V6a1.5 1.5 0 0 1 1.5-1.5zM7 9.5l3 2.5-3 2.5M12.5 15H17';

/**
 * Open developer tools: Chromium's tools for Kinetic's own page, also in an installed build,
 * which has no Ctrl+Shift+I because the default menu is gone.  The same button closes them again.
 */
function DevToolsCard() {
  const open = async () => {
    try {
      await native.window.toggleDevTools();
    } catch (e) {
      notify(`Could not open the developer tools: ${ipcErrorText(e)}`, 'err');
    }
  };
  return (
    <Card id="devtools" title="Developer tools" sub="The console, network, and page inspector for Kinetic itself. Useful when you report a problem with Kinetic." icon={DEVTOOLS_ICON}>
      <div className="toolbar settings-actions">
        <button className="btn" onClick={() => void open()} disabled={!isElectron}>
          Open developer tools
        </button>
        {isElectron ? <span className="hint">Press it again to close them.</span> : <span className="hint">Needs the Kinetic desktop app.</span>}
      </div>
    </Card>
  );
}
