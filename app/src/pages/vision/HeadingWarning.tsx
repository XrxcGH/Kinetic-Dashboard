// The warning of the Vision page's Limelight and MegaTag cards while the robot heading does not reach the camera.
import { Callout } from '../../components/pageKit';
import { useThrottledRobot } from '../../dashboard/widgetEnv';
import { robotNowMs } from '../../robot/store';
import { headingNotTaken } from './megaTag';

/** True while a Limelight accepts no robot heading, though the robot code sends it. */
export function useHeadingNotTaken(): boolean {
  return useThrottledRobot((s) => headingNotTaken(s, robotNowMs()));
}

export function HeadingWarning() {
  return (
    <Callout kind="warn" role="status">
      <strong>The Limelight does not accept the robot heading in time.</strong> Its MegaTag 2 pose can be wrong, so do not aim with it now. Check the Limelight's
      cable and power. After a request that hangs, new headings can take up to 15 s to reach the camera again. If this message stays, turn the robot off and on.
    </Callout>
  );
}