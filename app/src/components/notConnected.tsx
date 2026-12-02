// The "not connected" empty state shared by the robot pages (Drive Station, Tunables, Hardware, Test Day...), and
// the helper that opens one of the app's guides on the Help page.
//
//   <NotConnected icon="robot" what="its OpModes" />        page-sized empty state (the shared .empty look)
//   <NotConnected icon="list" what="telemetry" compact />   smaller, for a card
//   openDoc('robot-setup.md', 'recommended-make-your-constants-tunable')
//
// Two cases, told apart by the robot store's `noLibrary` (set when a failed connection finds the Robot Controller
// app answering on port 8080 but nothing on the Kinetic port):
//   - not reachable: "Not connected", connect from the bar above, and the robot code needs the Kinetic library;
//   - the robot app runs without the Kinetic library (plain telemetry, Blocks, OnBot Java): say so, and offer to
//     install it (Code & Deploy), how to add it (Help), and the Robot Controller console (Robot Web Apps).
// A robot that has the library (and connects) never sees the second case.
import type { ReactNode } from 'react';
import { isElectron, native } from '../lib/ipc';
import { navigate } from '../lib/nav';
import { useRobot } from '../robot/store';
import { Icon, type IconName } from './icons';
import { PRODUCT } from '@shared/names';
import './pageKit.css';

/** The guide that explains how to add the robot library. */
export const SETUP_DOC = 'robot-setup.md';

/** Opens one of the guides shipped with the app (docs/<file>) on the Help page, at a heading when `hash` is given. */
export async function openDoc(file: string, hash?: string) {
  if (isElectron) {
    try {
      const info = await native.app.info();
      const sep = info.docsDir.includes('\\') ? '\\' : '/';
      navigate('docs', { path: `${info.docsDir}${sep}${file}`, ...(hash ? { hash } : {}) });
      return;
    } catch {
      /* fall through to the Help page */
    }
  }
  navigate('docs');
}

export interface NotConnectedText {
  /** The robot app answers, but its code has no Kinetic library. */
  noLibrary: boolean;
  title: string;
  hint: string;
}

/** Title and hint for "not connected" on a page that would show `what` ("its OpModes", "its tunables"). */
export function useNotConnectedText(what: string): NotConnectedText {
  const noLibrary = useRobot((s) => s.noLibrary && s.status !== 'connected' && s.source !== 'replay');
  return noLibrary
    ? {
        noLibrary,
        title: `${PRODUCT} isn't in the robot's code`,
        hint:
          `The Control Hub answers, but its code doesn't include the ${PRODUCT} robot library, so ${what} can't show here. ` +
          'Install it into your Android Studio project, then build and deploy. Plain telemetry, Blocks, and OnBot Java still show on the Driver Station.',
      }
    : {
        noLibrary,
        title: 'Not connected',
        hint: `Connect to the robot from the bar above to see ${what}. The robot's code needs the ${PRODUCT} robot library.`,
      };
}

/** The buttons under a "not connected" state. */
export function SetupActions({ noLibrary, small }: { noLibrary: boolean; small?: boolean }) {
  const sz = small ? ' small' : '';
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

/** Page-level "not connected" empty state in the shared .empty look. */
export function NotConnected({
  icon = 'robot',
  iconNode,
  what,
  title,
  hint,
  compact,
  className,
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
}) {
  const t = useNotConnectedText(what);
  return (
    <div className={`empty fade-in ${compact ? 'pg-compact' : ''} ${t.noLibrary ? 'nc-nolib' : ''} ${className ?? ''}`}>
      <span className="empty-icon" aria-hidden>
        {t.noLibrary ? <Icon name="alert" size={compact ? 18 : 24} /> : (iconNode ?? <Icon name={icon} size={compact ? 18 : 24} />)}
      </span>
      <div className="empty-title">{t.noLibrary ? t.title : (title ?? t.title)}</div>
      <div className="empty-hint">{t.noLibrary ? t.hint : (hint ?? t.hint)}</div>
      <div className="empty-actions">
        <SetupActions noLibrary={t.noLibrary} small={compact} />
      </div>
    </div>
  );
}
