// Excerpt of app/src/components/notConnected.tsx on main eb87cf9 (lines 15-129).
import type { ReactNode } from 'react';
import { navigate, openDoc, SETUP_DOC } from '../lib/nav';
import { useRobot } from '../robot/store';
import { competitionWaysBack } from '../robot/competitionStatus';
import { Icon, type IconName } from './icons';
import { LINE_ICONS, LineIcon } from './LineIcon';
import { PRODUCT } from '@shared/names';
import './pageKit.css';

export interface NotConnectedText {
  /** The robot app answers, but its code has no Kinetic library (false while competition mode is on). */
  noLibrary: boolean;
  /** Competition mode keeps Kinetic off the robot: 'local' (the app setting), 'robot' (the robot announced it). */
  competition: CompetitionOff;
  title: string;
  hint: string;
}

/** Why competition mode keeps Kinetic off the robot right now, or null when it does not. */
export type CompetitionOff = 'local' | 'robot' | null;

/** Where the app setting is turned off (the banner's Turn off button does the same). */
export const COMPETITION_SETTINGS_PLACE = 'Settings > Network';
/** The short line for status rows (the status bar, the Drive Station). */
export const COMPETITION_ON_LINE = `Competition mode is on: turn it off in ${COMPETITION_SETTINGS_PLACE}`;
/** The short line when the robot, not the app, turned Kinetic off. */
export const COMPETITION_ROBOT_LINE = 'The robot has competition mode on';

/** The competition-mode case: the app setting wins, then the robot's announcement (live only, while not connected). */
export function useCompetitionOffKind(): CompetitionOff {
  return useRobot((s) =>
    s.source === 'replay' ? null : s.competitionLocal ? 'local' : s.competitionRobot != null && s.status !== 'connected' ? 'robot' : null,
  );
}

/** The one-line status for competition mode (status bar, Drive Station), or null when it is off. */
export function competitionLine(kind: CompetitionOff): string | null {
  return kind === 'local' ? COMPETITION_ON_LINE : kind === 'robot' ? COMPETITION_ROBOT_LINE : null;
}

/** Title and hint for "not connected" on a page that would show `what` ("its OpModes", "its tunables"). */
export function useNotConnectedText(what: string): NotConnectedText {
  const competition = useCompetitionOffKind();
  const host = useRobot((s) => s.host);
  const noLibrary = useRobot((s) => s.noLibrary && s.status !== 'connected' && s.source !== 'replay') && !competition;
  if (competition === 'local')
    return {
      noLibrary,
      competition,
      title: 'Competition mode is on',
      hint:
        `${PRODUCT} does not connect to the robot while competition mode is on, so ${what} can't show here. ` +
        `Turn it off in ${COMPETITION_SETTINGS_PLACE}, or with Turn off on the banner above.`,
    };
  if (competition === 'robot')
    return {
      noLibrary,
      competition,
      title: 'Competition mode is on',
      hint: `The robot turned ${PRODUCT} off for competition mode, so ${what} can't show here. ${competitionWaysBack(host)} Then press Connect.`,
    };
  return noLibrary
    ? {
        noLibrary,
        competition,
        title: `${PRODUCT} isn't in the robot's code`,
        hint:
          `The Control Hub answers, but its code doesn't include the ${PRODUCT} robot library, so ${what} can't show here. ` +
          'Install it into your Android Studio project, then build and deploy. Plain telemetry, Blocks, and OnBot Java still show on the Driver Station.',
      }
    : {
        noLibrary,
        competition,
        title: 'Not connected',
        hint: `Connect to the robot from the bar above to see ${what}. The robot's code needs the ${PRODUCT} robot library.`,
      };
}

/** The buttons under a "not connected" state. */
export function SetupActions({ noLibrary, competition = null, small }: { noLibrary: boolean; competition?: CompetitionOff; small?: boolean }) {
  const sz = small ? ' small' : '';
  if (competition === 'local') {
    return (
      <button
        className={`btn${sz}`}
        onClick={() => navigate('settings', { section: 'competition' })}
        title={`${COMPETITION_SETTINGS_PLACE}: turn competition mode off`}
      >
        <Icon name="wifi" size={14} /> Open {COMPETITION_SETTINGS_PLACE}
      </button>
    );
  }
  if (competition === 'robot') return null;
  if (!noLibrary) {
    return (
      <button className={`btn ghost${sz}`} onClick={() => void openDoc(SETUP_DOC)} title={`How to put the ${PRODUCT} robot library in your robot code`}>
        <Icon name="book" size={14} /> Robot setup
      </button>
    );
  }
  return (
    <>
      <button className={`btn primary${sz}`} onClick={() => navigate('code')} title={`Code & Deploy: install the ${PRODUCT} library into your project`}>
        <Icon name="download" size={14} /> Install {PRODUCT}
      </button>
      <button className={`btn${sz}`} onClick={() => void openDoc(SETUP_DOC)} title={`Help: put ${PRODUCT} in your robot code`}>
        <Icon name="book" size={14} /> How to add it
      </button>
      <button className={`btn ghost${sz}`} onClick={() => navigate('integrations')} title="Robot Web Apps: the Robot Controller console, OnBot Java, and Blocks">
        <Icon name="external" size={14} /> Robot Controller console
      </button>
    </>
  );
}

