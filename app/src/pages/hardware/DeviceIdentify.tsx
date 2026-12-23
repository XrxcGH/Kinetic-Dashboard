// Identify: moves one motor or servo a little, so a person can see which device has the name.
import { useState } from 'react';
import { useRobot } from '../../robot/store';
import { notify } from '../../components/toast';
import { Icon } from '../../components/panelKit';
import { errorText } from '../../lib/text';
import { IDENTIFY, servoWiggle } from './velocity';
import { sendSet } from './testerCommands';

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/**
 * Identifies a motor or continuous servo: IDENTIFY.power for IDENTIFY.ms, then 0 (twice, as a release does).  The stop
 * is timed from the send, not from the robot's answer; a refusal shows as an error toast.
 */
export async function identifyMotor(name: string) {
  const answer = useRobot
    .getState()
    .request({ t: 'hwSet', name, prop: 'power', value: IDENTIFY.power }, 2000)
    .then(
      (r) => (r.ok ? null : (r.error ?? 'refused')),
      (e) => errorText(e),
    );
  await sleep(IDENTIFY.ms);
  sendSet(name, 'power', 0);
  window.setTimeout(() => sendSet(name, 'power', 0), 120);
  const error = await answer;
  if (error) notify(`Identify ${name}: ${error}`, 'err');
}

/** Identifies a positional servo: a small wiggle around its commanded position and back (servoWiggle). */
export async function identifyServo(name: string, from: number): Promise<number> {
  const steps = servoWiggle(from);
  try {
    const r = await useRobot.getState().request({ t: 'hwSet', name, prop: 'position', value: steps[0] }, 2000);
    if (!r.ok) {
      notify(`Identify ${name}: ${r.error ?? 'refused'}`, 'err');
      return from;
    }
  } catch (e) {
    notify(`Identify ${name}: ${errorText(e)}`, 'err');
    return from;
  }
  for (const p of steps.slice(1)) {
    await sleep(IDENTIFY.servoStepMs);
    sendSet(name, 'position', p);
  }
  return steps[steps.length - 1];
}

/**
 * The Identify button: disabled with the reason (title, and aria-describedby the text that explains it) when it cannot
 * run.  Busy while the nudge runs.
 */
export function IdentifyButton({ name, reason, describedBy, run }: { name: string; reason: string | null; describedBy?: string; run(): Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`btn small sp-identify ${busy ? 'busy' : ''}`}
      disabled={!!reason}
      aria-disabled={busy || undefined}
      aria-describedby={reason ? describedBy : undefined}
      aria-label={`Identify ${name}`}
      title={reason ?? 'Moves it a little, so you can see which device has this name'}
      onClick={async () => {
        // busy stays focusable (aria-disabled), so a keyboard user keeps their place while the nudge runs
        if (busy) return;
        setBusy(true);
        try {
          await run();
        } finally {
          setBusy(false);
        }
      }}
    >
      <Icon name="target" size={14} /> Identify
    </button>
  );
}
