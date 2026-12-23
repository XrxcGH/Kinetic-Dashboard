// The "not connected" empty state shared by the robot pages (Drive Station, Tunables, Hardware, Test Day...).
//
//   <NotConnected icon="robot" what="its OpModes" />        page-sized empty state (the shared .empty look)
//   <NotConnected icon="list" what="telemetry" compact />   smaller, for a card
//
// Four cases:
//   - competition mode keeps Kinetic off the robot on purpose (API-DESIGN 8.6): say that competition mode is on and
//     where to turn it off (Settings > Network for the app setting; the Driver Station OpMode or the flag file when
//     the robot announced it), like the banner and the connection bar.  This case wins over the other two;
//   - the robot app runs without the Kinetic library (the store's `noLibrary`, set when a failed connection finds the
//     Robot Controller app answering on port 8080 but nothing on the Kinetic port; plain telemetry, Blocks, OnBot
//     Java): say so, and offer to install it (Code & Deploy), how to add it (Help), and the Robot Controller console;
//   - connecting (a connection is being tried, or the reconnect loop runs; robot/connStatus.ts): "Connecting to the
//     robot", with the full Kinetic loader in the icon tile (it shows after its 300 ms wait, in the same box, so
//     nothing moves).  The words and the setup button keep the plain case's places (each of the two cases holds the
//     other's words, hidden, so the box is the same height in both).  After a while with no answer (robot/reach.ts) the
//     words say that Kinetic can't reach the robot and what to check, as on the connection bar;
//   - not reachable: "Not connected", connect from the top bar, and the robot code needs the Kinetic library.
// A robot that has the library (and connects) never sees the no-library case.
import type { ReactNode } from 'react';
import { navigate, openDoc, SETUP_DOC } from '../lib/nav';
import { isConnecting, useRobot } from '../robot/store';
import { competitionWaysBack } from '../robot/competitionStatus';
import { reachChecks, useUnreachable } from '../robot/reach';
import { Icon, type IconName } from './icons';
import { KineticLoader } from './brand/KineticMark';
import { LINE_ICONS, LineIcon } from './LineIcon';
import { SimulatorButton, SimulatorConnect } from './SimulatorButton';
import { PRODUCT } from '@shared/names';
import './pageKit.css';

export interface NotConnectedText {
  /** The robot app answers, but its code has no Kinetic library (false while competition mode is on). */
  noLibrary: boolean;
  /** Competition mode keeps Kinetic off the robot: 'local' (the app setting), 'robot' (the robot announced it). */
  competition: CompetitionOff;
  /** A connection is being tried (connecting or reconnecting; false in the competition and no-library cases). */
  connecting: boolean;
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

/** The connecting case's title. */
export const CONNECTING_TITLE = 'Connecting to the robot';

/** The connecting case's hint, for a page that would show `what`. */
export function connectingHint(what: string): string {
  return `${PRODUCT} shows ${what} as soon as the robot answers.`;
}

/** The connecting case's title once the robot has not answered for a while. */
export const UNREACHABLE_TITLE = "Can't reach the robot";

/** The plain case's title. */
export const NOT_CONNECTED_TITLE = 'Not connected';

/** The plain case's hint, for a page that would show `what`. */
export function notConnectedHint(what: string): string {
  return `Connect to the robot from the top bar to see ${what}. The robot's code needs the ${PRODUCT} robot library.`;
}

/** Title and hint for "not connected" on a page that would show `what` ("its OpModes", "its tunables"). */
export function useNotConnectedText(what: string): NotConnectedText {
  const competition = useCompetitionOffKind();
  const host = useRobot((s) => s.host);
  const link = useRobot((s) => s.link);
  const unreachable = useUnreachable();
  const noLibrary = useRobot((s) => s.noLibrary && s.status !== 'connected' && s.source !== 'replay') && !competition;
  const connecting = useRobot((s) => isConnecting(s.status) && s.source !== 'replay') && !competition && !noLibrary;
  if (competition === 'local')
    return {
      noLibrary,
      competition,
      connecting,
      title: 'Competition mode is on',
      hint:
        `${PRODUCT} does not connect to the robot while competition mode is on, so ${what} can't show here. ` +
        `Turn it off in ${COMPETITION_SETTINGS_PLACE}, or with “Turn off” on the banner above.`,
    };
  if (competition === 'robot')
    return {
      noLibrary,
      competition,
      connecting,
      title: 'Competition mode is on',
      hint: `The robot turned ${PRODUCT} off for competition mode, so ${what} can't show here. ${competitionWaysBack(host)} Then press Connect.`,
    };
  if (connecting && unreachable) return { noLibrary, competition, connecting, title: UNREACHABLE_TITLE, hint: `${reachChecks(host, link)} ${PRODUCT} keeps trying.` };
  if (connecting) return { noLibrary, competition, connecting, title: CONNECTING_TITLE, hint: connectingHint(what) };
  return noLibrary
    ? {
        noLibrary,
        competition,
        connecting,
        title: `${PRODUCT} isn't in the robot's code`,
        hint:
          `The Control Hub answers, but its code doesn't include the ${PRODUCT} robot library, so ${what} can't show here. ` +
          'Install it into your Android Studio project, then build and deploy. Plain telemetry, Blocks, and OnBot Java still show on the Driver Station.',
      }
    : {
        noLibrary,
        competition,
        connecting,
        title: NOT_CONNECTED_TITLE,
        hint: notConnectedHint(what),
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
      <>
        <button className={`btn ghost${sz}`} onClick={() => void openDoc(SETUP_DOC)} title={`How to put the ${PRODUCT} robot library in your robot code`}>
          <Icon name="book" size={14} /> Robot setup
        </button>
        <SimulatorConnect className={sz.trim()} />
        <SimulatorButton className={`ghost${sz}`} />
      </>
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

/** A line of words that also holds the space of `held` (hidden, in the same grid cell), so the taller of the two sets the height. */
function HeldText({ className, text, held }: { className: string; text: string; held: string | null }) {
  if (held == null) return <div className={className}>{text}</div>;
  return (
    <div className={`${className} nc-held`}>
      <span>{text}</span>
      <span className="nc-ghost" aria-hidden>
        {held}
      </span>
    </div>
  );
}

/** Page-level "not connected" empty state in the shared .empty look. */
export function NotConnected({
  icon = 'robot',
  iconNode,
  what,
  title,
  hint,
  compact,
  className,
  loader = true,
}: {
  icon?: IconName;
  /** A page's own icon drawing, used instead of `icon` while the state is plain "not connected". */
  iconNode?: ReactNode;
  /** What the page would show, as an object phrase: "its OpModes", "telemetry". */
  what: string;
  /** Overrides the "Not connected" title (not the no-library one). */
  title?: string;
  /** Overrides the "Not connected" hint (not the no-library one). */
  hint?: string;
  compact?: boolean;
  className?: string;
  /**
   * The connecting case shows the full loader in the icon tile.  false keeps the page's icon there, for a second
   * not-connected state on a page that already shows one loader (one loader per page).
   */
  loader?: boolean;
}) {
  const t = useNotConnectedText(what);
  // The page's own title and hint are for plain "not connected"; the other cases keep theirs.
  const own = !t.noLibrary && !t.competition && !t.connecting;
  const sz = compact ? 18 : 24;
  const pageIcon = iconNode ?? <Icon name={icon} size={sz} />;
  // Keyed by case, so a change of case fades the new words in (the box keeps its size: same tile, same button row).
  const mode = t.competition ? 'competition' : t.noLibrary ? 'nolib' : t.connecting ? 'connecting' : 'plain';
  const plainTitle = title ?? NOT_CONNECTED_TITLE;
  const plainHint = hint ?? notConnectedHint(what);
  // Connecting and plain hold each other's words (hidden) in the same place, so a page that centers this state keeps
  // the tile and the title still when the case changes and the hints wrap to different line counts.
  const heldTitle = mode === 'connecting' ? plainTitle : mode === 'plain' ? CONNECTING_TITLE : null;
  const heldHint = mode === 'connecting' ? plainHint : mode === 'plain' ? connectingHint(what) : null;
  return (
    <div key={mode} className={`empty fade-in ${compact ? 'pg-compact' : ''} ${t.noLibrary ? 'nc-nolib' : ''} ${className ?? ''}`}>
      <span className="empty-icon" aria-hidden>
        {t.competition ? (
          <LineIcon d={LINE_ICONS.power} size={sz} className="nc-power" />
        ) : t.noLibrary ? (
          <Icon name="alert" size={sz} />
        ) : t.connecting && loader ? (
          // The full loader: 24 px in a compact tile, 26 px (the Drive Station's waiting size) in a page tile.
          <KineticLoader size={compact ? 24 : 26} />
        ) : (
          pageIcon
        )}
      </span>
      <HeldText className="empty-title" text={own ? plainTitle : t.title} held={heldTitle} />
      <HeldText className="empty-hint" text={own ? plainHint : t.hint} held={heldHint} />
      {t.competition !== 'robot' && (
        <div className="empty-actions">
          <SetupActions noLibrary={t.noLibrary} competition={t.competition} small={compact} />
        </div>
      )}
    </div>
  );
}
