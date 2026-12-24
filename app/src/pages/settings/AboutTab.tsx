// Settings > About: versions, what is connected, and updates, with the Groundwork line at the foot (brand brief 4.6).
import { PROTOCOL_VERSION } from '@shared/protocol';
import { GROUNDWORK_URL } from '@shared/names';
import { useRobot } from '../../robot/store';
import { buildLabel } from '../../robot/selectors';
import { robotCodeText } from './robotInfo';
import { isElectron, openExternal } from '../../lib/ipc';
import { notify } from '../../components/toast';
import { GroundworkEndorsement } from '../../components/brand/GroundworkMark';
import { UpdatesPanel } from '../../shell/update/UpdatesPanel';
import { useUpdate } from '../../shell/update/updateStore';
import { Card, IC } from './blocks';
import { useAppInfo } from '../../lib/hooks';
import { platformName } from '../../lib/platform';
import { browserVersionText } from '../../lib/version';
import { KineticMark } from '../../components/brand/KineticMark';

export function AboutTab() {
  const hello = useRobot((s) => s.hello);
  const info = useAppInfo();
  // A Mac app without a Developer ID cannot install updates itself (status.manualInstall): say so in the subtitle too.
  const manualInstall = useUpdate((s) => !!(s.status?.supported && s.status.manualInstall));
  return (
    <div className="settings-cards">
      <Card id="about" title="About Kinetic" icon={IC.info} wide>
        <div className="settings-about">
          <div className="settings-about-mark" aria-hidden="true">
            <KineticMark tight />
          </div>
          <div className="settings-about-text">
            <div className="settings-about-name">Kinetic</div>
            <div className="settings-about-tag">
              A real-time dashboard for FTC robots: live telemetry on a grid of cards, tuning, OpMode control, and code deploy, built for shop sessions
              and test days.
            </div>
            <div className="settings-about-ver mono">
              {info ? `Version ${info.version}${info.isPackaged ? '' : ' (development)'}` : isElectron ? 'Version …' : `Version ${browserVersionText()}`}
            </div>
          </div>
        </div>
        <div className="kv settings-kv">
          <span>Platform</span>
          <span className="mono">{platformName(info?.platform)}</span>
          <span>Protocol version</span>
          <span className="mono">{PROTOCOL_VERSION}</span>
          <span>Robot server</span>
          <span className="mono">{hello ? `${hello.server} (protocol ${hello.protocol})` : 'Not connected'}</span>
          <span>Robot</span>
          <span>
            {hello ? (
              <>
                <strong>{hello.robot.name}</strong>
                {hello.robot.sim ? ' · Simulator' : ''}
                {hello.robot.sdk ? ` · SDK ${hello.robot.sdk}` : ''}
                {hello.robot.device ? ` · ${hello.robot.device}` : ''}
              </>
            ) : (
              '—'
            )}
          </span>
          <span>Code on the robot</span>
          <span className="mono settings-break">
            {robotCodeText(hello?.build, buildLabel(hello?.build))}
          </span>
          {info && (
            <>
              <span>Data folder</span>
              <span className="mono truncate" title={info.userDataDir}>
                {info.userDataDir}
              </span>
            </>
          )}
        </div>
      </Card>
      <Card id="updates" title="Updates" sub={
          manualInstall
            ? 'New versions come from GitHub Releases; on this Mac, install them by downloading the new DMG.'
            : 'New versions come from GitHub Releases and install when Kinetic restarts.'
        } icon={IC.download} wide>
        <UpdatesPanel />
      </Card>
      <footer className="settings-about-foot">
        <a
          className="gw-endorse"
          href={GROUNDWORK_URL}
          title={GROUNDWORK_URL}
          aria-label="A Groundwork Robotics project: groundworkrobotics.org, opens in your browser"
          onClick={(e) => {
            e.preventDefault();
            openExternal(GROUNDWORK_URL, (err) => notify(String(err), 'err'));
          }}
        >
          <GroundworkEndorsement />
        </a>
      </footer>
    </div>
  );
}
