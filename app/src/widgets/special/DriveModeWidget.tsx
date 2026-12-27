// The Drive mode card (FIVE-FEATURES-DECISIONS section 3): field-centric or robot-centric as a segmented control, and
// Reset heading.  The control always shows the mode the robot reports (Kinetic.driveMode() publishes the mode the
// team's TeleOp really uses, so a gamepad toggle shows too); a press asks for a mode through the request topic, and the
// asked-for option waits with a dashed outline until the robot code applies it.  Team code still drives.
//
// Switching is allowed at any time, except in competition mode, which keeps the dashboard off the robot.  The rules are
// pure in driveMode.ts.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { useCompetitionOff, useRobotLive } from '../../robot/selectors';
import { notify, notifyError } from '../../components/toast';
import { Icon } from '../../components/icons';
import { CARD_HELP } from '../../dashboard/slotHelp';
import { WidgetState } from '../basic/common';
import { DRIVE_MODES, driveModeLabel, driveModeTopics, driveModeView, type DriveMode } from './driveMode';
import '../../components/panelKit.css';
import './driveMode.css';

/** Below this content width the options say "Field" and "Robot" (the card title says what they are). */
const SHORT_LABELS_BELOW = 400;

function DriveModeWidget({ width }: WidgetProps<Record<string, never>>) {
  const competition = useCompetitionOff();
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const writable = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const replay = useRobot((s) => s.source === 'replay');
  const allTopics = useRobot((s) => s.topics);
  const t = useMemo(() => driveModeTopics(allTopics), [allTopics]);
  const modeValue = useRobot((s) => (t.mode ? s.values[t.mode] : undefined));
  const requestValue = useRobot((s) => (t.request ? s.values[t.request] : undefined));
  const view = driveModeView(t, { [t.mode ?? '']: modeValue, [t.request ?? '']: requestValue });
  const [sending, setSending] = useState(false);

  if (competition)
    return (
      <WidgetState
        kind="offline"
        title="Competition mode is on"
        hint="The dashboard cannot switch the drive mode in competition mode. Use the gamepad button your TeleOp maps."
        action={null}
      />
    );
  if (!live) return <WidgetState kind="offline" hint="Connect to the robot to switch between field-centric and robot-centric driving." />;
  if (!t.mode)
    return listed || replay ? (
      <WidgetState kind="empty" icon="robot" title={CARD_HELP.driveMode.notFound} hint={CARD_HELP.driveMode.hint} action={null} />
    ) : (
      <WidgetState kind="waiting" icon="robot" title="Looking for the drive mode" hint="Connected. Waiting for the robot's list of topics." />
    );

  const why = replay
    ? 'A recording plays: it shows the drive mode but cannot change it.'
    : !writable
      ? 'Connect to the robot to switch the drive mode.'
      : !t.request
        ? 'The robot code does not accept drive mode requests. Update the Kinetic library.'
        : '';
  const ask = async (m: DriveMode) => {
    if (why || sending || !t.request || m === (view.pending ?? view.reported)) return;
    setSending(true);
    try {
      const r = await useRobot.getState().setTopic(t.request, m);
      if (!r.ok) throw new Error(r.error || 'refused');
    } catch (e) {
      notifyError(`Could not ask the robot to drive ${driveModeLabel(m).toLowerCase()}`, e);
    } finally {
      setSending(false);
    }
  };
  const short = width > 0 && width < SHORT_LABELS_BELOW;
  const resetWhy = replay
    ? 'A recording plays: Reset heading is off.'
    : !writable
      ? 'Connect to the robot to reset the heading.'
      : !t.reset
        ? 'The robot code has no Reset heading yet: it appears once the TeleOp calls Kinetic.driveHeading(...).'
        : '';
  const status = view.pending
    ? `${driveModeLabel(view.pending)} sent. The robot switches when its TeleOp next reads the drive mode.`
    : view.reported
      ? `The robot drives ${driveModeLabel(view.reported).toLowerCase()}.`
      : '';
  return (
    <div className="sp-bleed dm-card">
      <div className="dm-row">
        {/* Toggle buttons, not radios: each press is a request to the robot, so arrow keys must not send one. */}
        <div className="seg dm-seg" role="group" aria-label="Drive mode" aria-busy={sending || undefined}>
          {DRIVE_MODES.map((o) => {
            const active = view.reported === o.mode;
            const pending = view.pending === o.mode;
            return (
              <button
                type="button"
                key={o.mode}
                className={`${active ? 'active' : ''}${pending ? ' pending' : ''}`}
                aria-pressed={active}
                aria-label={o.label}
                aria-disabled={sending || undefined}
                disabled={!!why}
                title={why || (active ? `The robot drives ${o.label.toLowerCase()}` : pending ? 'Sent. Waiting for the TeleOp to apply it.' : `Ask the robot to drive ${o.label.toLowerCase()}`)}
                onClick={() => void ask(o.mode)}
              >
                {short ? o.short : o.label}
              </button>
            );
          })}
        </div>
        <ResetHeadingButton topic={t.reset} why={resetWhy} />
      </div>
      {view.pending && (
        <p className="dm-note" aria-hidden>
          Sent. Applies when the TeleOp reads it.
        </p>
      )}
      <span className="sr-only" role="status">
        {status}
      </span>
    </div>
  );
}

/**
 * Reset heading: one press of the robot's button topic.  The mark before the word turns into a check for a moment once
 * the robot took the press (a glyph change, not color alone), so the button never changes width.
 */
function ResetHeadingButton({ topic, why }: { topic: string | undefined; why: string }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const press = async () => {
    if (!topic || busy) return;
    setBusy(true);
    try {
      const r = await useRobot.getState().setTopic(topic, true);
      if (!r.ok) notify(r.error || 'The robot refused Reset heading', 'err');
      else {
        setDone(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setDone(false), 1200);
      }
    } catch (e) {
      notifyError('Could not reset the heading', e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={`btn dm-reset${busy ? ' busy' : ''}${done ? ' done' : ''}`}
      disabled={!topic || !!why}
      aria-disabled={busy || undefined}
      title={why || "Make the robot's heading now field forward"}
      onClick={() => void press()}
    >
      <span className="dm-reset-mark" aria-hidden>
        <Icon name={done ? 'check' : 'refresh'} size={15} />
      </span>
      Reset heading
      <span className="sr-only" role="status">
        {done ? 'Heading reset' : ''}
      </span>
    </button>
  );
}

export const driveModeWidget: WidgetDefinition<Record<string, never>> = {
  type: 'driveMode',
  name: 'Drive mode',
  category: 'Inputs',
  description: 'Switch between field-centric and robot-centric driving, and reset the heading. Shows the mode the robot uses.',
  defaultSize: { w: 5, h: 2 },
  minSize: { w: 3, h: 2 },
  icon: 'compass',
  defaultConfig: () => ({}),
  fit: (t) => (t.meta?.role === 'driveMode' ? 9 : 0),
  topicsOf: () => [],
  component: DriveModeWidget,
};
