// The competition mode banner (API-DESIGN 8.6): a strip under the connection bar while the app setting is on, saying
// that Kinetic makes no robot connection and why (FTC rules R704 and R904), with a Turn off button.  A region, never a
// header element: the title bar is the window's one banner landmark.
import { useRobot } from '../robot/store';
import { setCompetitionSetting } from '../robot/competition';
import { competitionBannerText } from '../robot/competitionStatus';
import { useSettingsSaveProblem } from '../lib/settingsSave';
import { focusIsLost, focusMainContent } from '../lib/focus';
import './competitionBanner.css';

export function CompetitionBanner() {
  const on = useRobot((s) => s.competitionLocal);
  const unsaved = useSettingsSaveProblem((s) => s.problem != null);
  if (!on) return null;

  const turnOff = () => {
    // The store follows at once (the banner goes away), and the settings file is saved in the background.
    void setCompetitionSetting(false);
    // Once, at the address in the bar; the reconnect loop takes over from there as usual.
    useRobot.getState().connect();
    // The button that had the focus is gone: give it to the page content, not <body>.
    requestAnimationFrame(() => {
      if (focusIsLost()) focusMainContent();
    });
  };

  return (
    <div className="competition-banner" role="region" aria-label="Competition mode">
      <span className="competition-banner-icon" aria-hidden>
        ⏻
      </span>
      <p className="competition-banner-text">
        {competitionBannerText()}
        {unsaved && <strong> Settings are not saved now, so competition mode may be off again after a restart.</strong>}
      </p>
      <button type="button" className="btn small competition-banner-off" onClick={turnOff} title="Turn competition mode off and connect to the robot">
        Turn off
      </button>
    </div>
  );
}
