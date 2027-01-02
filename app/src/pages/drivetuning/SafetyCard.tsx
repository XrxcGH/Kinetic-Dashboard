// The Setup step's safety card: what
// must be true before any drive test, each line with an icon and words (never color alone), and the student's proof that
// they can stop a test.  In click mode (the default) that proof is Practice stop, once per app session and shared by
// every page: passing it checks this card (onCheck(true)), and a drill already passed on another page checks it too.
// "Require holding the button" keeps today's checkbox.  Hub firmware is not a row here: the firmware line beside this
// card (SetupStep's FirmwareHandoff) says it once, with the REV Hardware Client hand-off.  The robot enforces its own
// guards; this card and the start gate keep the Start control honest.
import { useEffect, useId } from 'react';
import { DRIVE_TUNING_OPMODE } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import type { HubFirmwareStatus } from '../../robot/hubs';
import { PracticeStop } from '../../tuning/PracticeStop';
import { legendText, POWER_OFF, WAKE_FALLBACK } from '../../tuning/runModel';
import { robotRulesOn, soloRunLevel } from '../../tuning/soloRun';
import { useRemoteStatus } from '../../tuning/useGamepadRemote';
import { useRobot } from '../../robot/store';
import { wakeLockAvailable } from '../../tuning/RunOverlay';
import { useRunSession, useRunSettings } from '../../tuning/runSettings';
import { useBatteryStatus } from '../../robot/selectors';
import { BATTERY_START_LIMIT, batteryNote, type DriveGate } from './pageState';

type Level = 'ok' | 'warn' | 'block' | 'unknown';
const ICON: Record<Level, string> = { ok: LINE_ICONS.check, warn: LINE_ICONS.warn, block: LINE_ICONS.warn, unknown: LINE_ICONS.info };

export function SafetyCard({
  gate,
  batteryV,
  checked,
  onCheck,
}: {
  gate: DriveGate;
  batteryV: number | undefined;
  /** Shown beside the card (SetupStep's firmware line), not in it. */
  firmware: HubFirmwareStatus | null;
  checked: boolean;
  onCheck(v: boolean): void;
}) {
  const id = useId();
  const requireHold = useRunSettings().requireHold;
  const padStops = useRemoteStatus().stops;
  const robotRules = useRobot((s) => robotRulesOn(soloRunLevel(s.hello)));
  const practiced = useRunSession((s) => s.practicedThisSession);
  // A drill passed on another page this session counts here too.
  useEffect(() => {
    if (!requireHold && practiced && !checked) onCheck(true);
  }, [requireHold, practiced, checked, onCheck]);
  const batteryStatus = useBatteryStatus()?.status;
  const battery = batteryNote(gate.kind === 'disconnected' || gate.kind === 'replay' ? undefined : batteryV, batteryStatus);
  const rows: { level: Level; text: string }[] = [
    gate.kind === 'competition'
      ? { level: 'block', text: 'Competition mode is on: Kinetic sends no test commands. Drive Tuning is a practice and pit tool.' }
      : { level: 'ok', text: 'Competition mode is off.' },
    { level: gate.ready ? 'ok' : 'warn', text: gate.ready ? `${DRIVE_TUNING_OPMODE} is ready.` : `${DRIVE_TUNING_OPMODE} is not ready yet. ${gate.title.replace(/\.$/, '')}.` },
    { level: battery.level, text: battery.text.endsWith(BATTERY_START_LIMIT) ? battery.text : `${battery.text} ${BATTERY_START_LIMIT}` },
    { level: 'unknown', text: 'Each test shows the floor space it needs. Clear it, and keep people, bags, and cables out.' },
    ...(requireHold
      ? [
          { level: 'unknown' as Level, text: 'One person stays at the laptop with a hand near STOP or Esc for every test. Space never stops a test.' },
          { level: 'unknown' as Level, text: 'Powered tests run only while you hold the run button; letting go stops the robot.' },
        ]
      : [
          { level: 'unknown' as Level, text: `${legendText('powered', padStops || robotRules, robotRules)} ${POWER_OFF}` },
          {
            level: 'warn' as Level,
            text: 'A test you start keeps running until it ends, you stop it, or its time limit runs out (at most 60 seconds for the loop tests). Walking away does not stop it, so stay where you can see the robot.',
          },
          {
            level: 'unknown' as Level,
            text: 'If the wheels turn but the position does not change, Kinetic stops the test. It cannot do this in the Directions test, in a test you do by hand, or in a test through your own follower when Kinetic cannot read the drive encoders. In those tests, watch the robot and stop it yourself.',
          },
          ...(wakeLockAvailable() ? [] : [{ level: 'unknown' as Level, text: WAKE_FALLBACK }]),
        ]),
  ];
  const checkbox = (
    <label className="dt-checkline">
      <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} data-safety-check />
      <span>I read the safety card, and a teammate knows where STOP is.</span>
    </label>
  );
  return (
    <section className="dt-card" aria-labelledby={`${id}-t`} data-safety-card>
      <h3 id={`${id}-t`} className="dt-card-title">
        Safety card
      </h3>
      <ul className="dt-checks">
        {rows.map((r) => (
          <li key={r.text} className={`dt-check dt-check-${r.level}`}>
            <LineIcon className="dt-ic" d={ICON[r.level]} size={16} />
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      {requireHold ? checkbox : <PracticeStop onPass={() => onCheck(true)} />}
    </section>
  );
}
