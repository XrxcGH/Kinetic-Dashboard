// The Setup step's safety card (item 7 plan S11b; DRIVE-TUNING-SPEC §5.8, §9; SOLO-TESTING-SPEC §2.11, §2.12): what
// must be true before any drive test, each line with an icon and words (never color alone), and the student's proof that
// they can stop a test.  In click mode (the default) that proof is Practice stop, once per app session and shared by
// every page: passing it checks this card (onCheck(true)), and a drill already passed on another page checks it too.
// "Require holding the button" keeps today's checkbox.  The UI audit (dev builds only) also gets the checkbox, because
// its script ticks [data-safety-check] (removed in Phase B).  The robot enforces its own guards; this card and the start
// gate keep the Start control honest.
import { useEffect, useId } from 'react';
import { DRIVE_TUNING_OPMODE } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import type { HubFirmwareStatus } from '../../robot/hubs';
import { PracticeStop } from '../../tuning/PracticeStop';
import { WAKE_FALLBACK } from '../../tuning/runModel';
import { wakeLockAvailable } from '../../tuning/RunOverlay';
import { useRunSession, useRunSettings } from '../../tuning/runSettings';
import { batteryNote, DRIVE_BATTERY_BLOCK_V, type DriveGate } from './pageState';

type Level = 'ok' | 'warn' | 'block' | 'unknown';
const ICON: Record<Level, string> = { ok: LINE_ICONS.check, warn: LINE_ICONS.warn, block: LINE_ICONS.warn, unknown: LINE_ICONS.info };

const FIRMWARE_TEXT: Record<HubFirmwareStatus['worst'], { level: Level; text: string }> = {
  ok: { level: 'ok', text: 'Hub firmware is current and the same on every hub.' },
  old: { level: 'warn', text: 'A hub has firmware older than 1.8.2. Update it with the REV Hardware Client: encoder velocity reads are wrong on old firmware.' },
  mismatch: { level: 'warn', text: 'The hubs have different firmware versions. Update them to the same version with the REV Hardware Client.' },
  unknown: { level: 'unknown', text: 'Hub firmware unknown (connect to check it).' },
};

export function SafetyCard({
  gate,
  batteryV,
  firmware,
  checked,
  onCheck,
}: {
  gate: DriveGate;
  batteryV: number | undefined;
  firmware: HubFirmwareStatus | null;
  checked: boolean;
  onCheck(v: boolean): void;
}) {
  const id = useId();
  const requireHold = useRunSettings().requireHold;
  const practiced = useRunSession((s) => s.practicedThisSession);
  // A drill passed on another page this session counts here too.
  useEffect(() => {
    if (!requireHold && practiced && !checked) onCheck(true);
  }, [requireHold, practiced, checked, onCheck]);
  const battery = batteryNote(gate.kind === 'disconnected' || gate.kind === 'replay' ? undefined : batteryV);
  const fw = FIRMWARE_TEXT[firmware?.worst ?? 'unknown'];
  const rows: { level: Level; text: string }[] = [
    gate.kind === 'competition'
      ? { level: 'block', text: 'Competition mode is on: Kinetic sends no test commands. Drive Tuning is a practice and pit tool.' }
      : { level: 'ok', text: 'Competition mode is off.' },
    { level: gate.ready ? 'ok' : 'warn', text: gate.ready ? `${DRIVE_TUNING_OPMODE} is ready.` : `${DRIVE_TUNING_OPMODE} is not ready yet. ${gate.title.replace(/\.$/, '')}.` },
    { level: battery.level, text: `${battery.text} Tests do not start below ${DRIVE_BATTERY_BLOCK_V.toFixed(1)} V.` },
    fw,
    { level: 'unknown', text: 'Each test shows the floor space it needs. Clear it, and keep people, bags, and cables out.' },
    ...(requireHold
      ? [
          { level: 'unknown' as Level, text: 'One person stays at the laptop with a hand near STOP or Esc for every test. Space never stops a test.' },
          { level: 'unknown' as Level, text: 'Powered tests run only while you hold the run button; letting go stops the robot.' },
        ]
      : [
          { level: 'unknown' as Level, text: 'To stop a test: any key, a click, STOP, gamepad X, or STOP on the Driver Hub.' },
          {
            level: 'warn' as Level,
            text: 'A test you start keeps running until it ends, you stop it, or its time limit runs out (at most 60 seconds for the loop tests). Walking away does not stop it, so stay where you can see the robot.',
          },
          {
            level: 'unknown' as Level,
            text: 'If the wheels turn but the position does not change, Kinetic stops the test. Directions and the tests you do by hand have no such check, and neither has a run through your own follower when Kinetic cannot read the drive encoders.',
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
      {requireHold ? checkbox : <PracticeStop onPass={() => onCheck(true)} auditCheckbox={checkbox} />}
    </section>
  );
}
