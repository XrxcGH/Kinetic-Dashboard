// Settings > Network > Competition mode (app setting `competitionMode`, API-DESIGN 8.6).  While it is on, the app makes
// no robot connection (connect() refuses and robot/store.ts robotRequestsBlocked() stops every robot HTTP request), and
// the banner under the connection bar says so.  Turning it on while connected asks first, then tells the robot once.
import { COMPETITION_OPMODE, MATCH_RULES } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { askRobotForCompetition, setCompetitionSetting } from '../../robot/competition';
import { COMPETITION_NOT_TOLD, COMPETITION_UNSUPPORTED } from '../../robot/competitionStatus';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { openExternal } from '../../lib/ipc';
import { Card, IC, Row, Toggle } from './blocks';

/** The Competition Manual (the same address docs/getting-started.md links). */
const MANUAL_URL = 'https://ftc-resources.firstinspires.org/ftc/game/manual';

export function CompetitionCard() {
  const on = useRobot((s) => s.competitionLocal);

  const turnOn = async () => {
    const s = useRobot.getState();
    if (s.status === 'connected' && s.source === 'live') {
      const ok = await askConfirm({
        title: 'Turn on competition mode?',
        message: 'Kinetic tells the robot to turn its Kinetic server off, then disconnects. Only the Driver Station can turn it back on.',
        okLabel: 'Turn on',
      });
      if (!ok) return;
      const r = await askRobotForCompetition();
      await setCompetitionSetting(true);
      if (r === 'sent') notify(`The robot turned its Kinetic server off. The Driver Station OpMode "${COMPETITION_OPMODE}" turns it back on.`, 'ok');
      else if (r === 'unsupported') notify(COMPETITION_UNSUPPORTED, 'warn');
      else if (r === 'refused') notify(`The robot did not confirm. Turn it on there with the Driver Station OpMode "${COMPETITION_OPMODE}".`, 'warn');
      else notify(COMPETITION_NOT_TOLD, 'info');
      return;
    }
    await setCompetitionSetting(true);
    notify(COMPETITION_NOT_TOLD, 'info');
  };

  return (
    <Card
      id="competition"
      title="Competition mode"
      sub={`For events: FTC rules ${MATCH_RULES.telemetry} and ${MATCH_RULES.wireless} allow only the Driver Station on the robot's network during matches.`}
      icon={IC.power}
      wide
    >
      <div className="settings-rows">
        <Row
          label="Competition mode"
          hint="While it is on, Kinetic does not connect to the robot or open its web pages, and a banner says so. Replays of recordings still work."
        >
          <Toggle name="Competition mode" checked={on} onChange={(v) => void (v ? turnOn() : setCompetitionSetting(false))} />
        </Row>
      </div>
      <p className="hint settings-note">
        Kinetic is a practice and pit tool. Turn this on before every event, and check the current{' '}
        <button type="button" className="settings-link" onClick={() => openExternal(MANUAL_URL, (e) => notify(String(e), 'err'))}>
          Competition Manual
        </button>
        . The robot keeps its own competition mode: turning this off does not turn it off on the robot (use
        the Driver Station OpMode &quot;{COMPETITION_OPMODE}&quot; for that).
      </p>
    </Card>
  );
}
