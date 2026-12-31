// Esc stops the robot's OpMode on every page (robot/autoStop.ts), so a test, a countdown, or Practice stop that ends with
// Esc says that STOP went to the OpMode too and what to press to go on.  Call these while handling the key: the robot reports
// the end a moment later, so the OpMode is still the active one then.
import { DEVICE_TESTER_OPMODE, DRIVE_TUNING_OPMODE, MECHANISM_TUNING_OPMODE } from '@shared/protocol';
import { sayEscStop } from '../robot/autoStop';
import { activeOpModeName } from '../robot/selectors';
import { useRobot } from '../robot/store';
import { CANCELLED_TEXT } from './runModel';

/** The button that starts each tuning OpMode again. */
const AGAIN: Readonly<Record<string, string>> = {
  [DRIVE_TUNING_OPMODE]: 'press INIT Drive Tuning',
  [MECHANISM_TUNING_OPMODE]: 'press INIT Mechanism Tuning',
  [DEVICE_TESTER_OPMODE]: 'press Start Device Tester',
};

const CANCELLED_ESC = 'Canceled with Esc.';

/** `text` and, while an OpMode is in INIT or running, the sentence that this press sent STOP to it and how to go on. */
export function withEndedNote(text: string): string {
  const s = useRobot.getState();
  const name = s.status === 'connected' && s.source === 'live' ? activeOpModeName(s.opModeState) : null;
  return name ? `${text} STOP went to ${name} too: ${AGAIN[name] ?? 'INIT it again'} to go on.` : text;
}

/** The same for Esc, which then shows no notice of its own. */
export function withEscNote(text: string): string {
  const out = withEndedNote(text);
  if (out !== text) sayEscStop();
  return out;
}

/** Why a countdown was canceled: with an OpMode active, Esc did send something to the robot (STOP). */
export function cancelledText(esc: boolean): string {
  if (!esc) return CANCELLED_TEXT;
  const text = withEscNote(CANCELLED_ESC);
  return text === CANCELLED_ESC ? CANCELLED_TEXT : text;
}

/** The person canceled the countdown (not the gate). */
export function isCancelledText(reason: string | null | undefined): boolean {
  return reason === CANCELLED_TEXT || !!reason?.startsWith(CANCELLED_ESC);
}
