// The offer of the Pedro AutoTune bridge on Run tests.
import { useId } from 'react';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { bridge, useBridge } from './bridgeStore';

/** The offer at the top of Run tests (pedro3 only): Kinetic's own tests stay the default path. */
export function BridgeOffer({ testActive }: { testActive: boolean }) {
  const phase = useBridge((s) => s.session.state.phase);
  const titleId = useId();
  const live = phase === 'connecting' || phase === 'running';
  return (
    <aside className="dt-bridge-offer" aria-labelledby={titleId} data-bridge-offer>
      <LineIcon className="dt-ic" d={LINE_ICONS.plug} size={18} />
      <div className="dt-bridge-offer-text">
        <h3 id={titleId} className="dt-sub-title">
          Pedro’s own AutoTune
        </h3>
        <p className="dt-small-note">
          Kinetic can also run Pedro Pathing’s AutoTune procedures through Pedro’s tuning server and bring their results to Apply. Kinetic’s tests below stay the default: STOP ends them from here, and they draw graphs.
        </p>
        {live && (
          <p className="dt-inline-note">
            <LineIcon className="dt-ic" d={LINE_ICONS.play} size={14} />
            A Pedro procedure is running.
          </p>
        )}
        {testActive && (
          <p id={`${titleId}-busy`} className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            Stop the running test first.
          </p>
        )}
      </div>
      <button type="button" className="btn small" disabled={testActive} onClick={() => bridge.setOpen(true)} data-bridge-open aria-describedby={testActive ? `${titleId}-busy` : undefined}>
        <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
        Open the AutoTune bridge
      </button>
    </aside>
  );
}
