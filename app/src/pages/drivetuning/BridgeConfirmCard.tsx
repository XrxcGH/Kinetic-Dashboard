// The step card before a Pedro step runs.  A step Pedro cannot stop from here (canStop false) first gets a red card the
// student must acknowledge before Continue, with Kinetic's own Top speed and Coast deceleration tests offered instead.
import { useId, useRef } from 'react';
import type { DriveTestKind } from '@shared/protocol';
import type { PedroRequestId } from '@shared/ipc';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { CANCELLED_TEXT, REFUSE_FOCUS, startFocusOk } from '../../tuning/runModel';
import { TEST_LABELS } from '../../tuning/drive/order';
import type { PedroCard } from '../../tuning/drive/pedroAutoTune';
import { BRIDGE_KINETIC_INSTEAD, BRIDGE_NO_STOP_ACK, BRIDGE_NO_STOP_TEXT, BRIDGE_NO_STOP_TITLE, bridgeContinueBlocked } from './bridgeModel';
import { useContinueCountdown } from './bridgeCountdown';

export function ConfirmCard({
  card,
  acked,
  disabled,
  blockedReason,
  onAck,
  onContinue,
  onKinetic,
}: {
  card: Extract<PedroCard, { kind: 'confirm' }>;
  acked: boolean;
  disabled: boolean;
  /** Why sending is blocked now (competition mode, not the desktop app); null while only a send is in flight. */
  blockedReason: string | null;
  onAck(on: boolean): void;
  onContinue(id: PedroRequestId): void;
  onKinetic(test: DriveTestKind): void;
}) {
  const id = useId();
  const reason = bridgeContinueBlocked(card, acked ? card.requestId : null);
  const cd = useContinueCountdown();
  const counting = cd.snap.state === 'counting';
  // The latest props for the countdown, which outlives the render that started it: the gate (every second and at 0)
  // and the send read these, never the values captured at the click.
  const latest = useRef({ acked, disabled, blockedReason, onContinue });
  latest.current = { acked, disabled, blockedReason, onContinue };
  // Continue starts the step's OpMode 3 s later: nothing is sent until 0, and any key, a
  // click, or leaving the window cancels it first.  Every second and at 0 the robot gate (competition mode, the desktop
  // block, a send in flight), the card's reason, and the focus are asked again.
  const startContinue = (startKey: string | null) => {
    const gate = () => {
      const now = latest.current;
      if (now.disabled) return now.blockedReason ?? CANCELLED_TEXT;
      const why = bridgeContinueBlocked(card, now.acked ? card.requestId : null);
      if (why) return why;
      return startFocusOk(document) ? null : REFUSE_FOCUS;
    };
    cd.start(gate, () => latest.current.onContinue(card.requestId), startKey);
    // The countdown sits beside Continue, which can be at the bottom edge of the window: bring it into view.
    requestAnimationFrame(() => document.querySelector('[data-bridge-countdown]')?.scrollIntoView({ block: 'nearest' }));
  };
  return (
    <article className="dt-card dt-bridge-card" aria-labelledby={`${id}-t`} data-bridge-card={card.cannotStop ? 'noStop' : 'confirm'}>
      <h3 id={`${id}-t`} className="dt-card-title">
        {card.title || 'Next step'}
      </h3>
      {card.message && <p className="dt-bridge-message">{card.message}</p>}
      {card.cannotStop && (
        <section className={`dt-bridge-danger ${acked ? 'dt-bridge-danger-ok' : ''}`} aria-labelledby={`${id}-d`} data-bridge-nostop>
          <div className="dt-bridge-danger-head">
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={18} />
            <h4 id={`${id}-d`} className="dt-space-title">
              {BRIDGE_NO_STOP_TITLE}
            </h4>
            <span className={`badge ${acked ? 'ok' : 'err'}`}>{acked ? 'Acknowledged' : 'Not acknowledged'}</span>
          </div>
          <p className="dt-bridge-danger-text">{BRIDGE_NO_STOP_TEXT}</p>
          <label className="dt-checkline">
            <input type="checkbox" checked={acked} onChange={(e) => onAck(e.target.checked)} data-bridge-ack />
            <span>{BRIDGE_NO_STOP_ACK}</span>
          </label>
          <p className="dt-small-note">Kinetic’s own tests measure the same values, and STOP ends them from here:</p>
          <div className="dt-actions">
            {BRIDGE_KINETIC_INSTEAD.map((t) => (
              <button key={t} type="button" className="btn small" onClick={() => onKinetic(t)} data-bridge-kinetic={t}>
                <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
                Use Kinetic’s {TEST_LABELS[t]} test
              </button>
            ))}
          </div>
        </section>
      )}
      <p className="dt-small-note">The step’s OpMode starts 3 seconds after Continue. Any key or a click cancels it before then.</p>
      <div className="dt-actions">
        <button
          type="button"
          className="btn small primary"
          onClick={(e) => startContinue(e.detail === 0 ? 'Enter' : null)}
          disabled={disabled || !!reason || counting}
          data-bridge-continue
        >
          <LineIcon className="dt-ic" d={LINE_ICONS.play} size={14} />
          Continue
        </button>
        {counting && (
          <span className="dt-inline-note dt-bridge-countdown" role="status" aria-live="polite" data-bridge-countdown>
            <LineIcon className="dt-ic" d={LINE_ICONS.clock} size={14} />
            {`Starting in ${cd.snap.secondsLeft}`}
          </span>
        )}
        {cd.snap.state === 'cancelled' && cd.snap.reason && (
          <span className="dt-inline-note dt-note-warn" role="status">
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
            {cd.snap.reason}
          </span>
        )}
        {reason && (
          <span className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            {reason}
          </span>
        )}
      </div>
    </article>
  );
}
