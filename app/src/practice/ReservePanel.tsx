// The Practice Match page's reserve counter and tip assist.
//
//   Reserve      The human player's staged pieces (BIOBUZZ G426): how many may be entered now, how many are still
//                staged, the Ref Tablet minimum still out of play, and "+1 entered".  Entering more than allowed shows
//                "risk of G426".  The formula is Kinetic's reading of the manual, and the card says so.
//   Tip assist   Launches into the CELL (shot-log results that feed an achievement) since the last tip, against the
//                team's measured counts from Season rules.  It never adds a tip by itself.
// Both cards appear only when the season pack has them.
import type { SeasonPack } from '@shared/season';
import { Icon } from '../components/icons';
import { navigate } from '../lib/nav';
import { TIP_ASSIST_UNSET, type ReserveView, type TipAssist } from './match';
import { applyMatchChange } from './matchStore';

export function ReservePanel({ pack, reserve, assist }: { pack: SeasonPack; reserve: ReserveView | null; assist: TipAssist | null }) {
  if (!reserve && !assist) return null;
  return (
    <section className="pm-reserve panel" aria-label={reserve ? 'Reserve and tip assist' : 'Tip assist'}>
      {reserve && (
        <div className="pm-reserve-block">
          <div className="pm-group-head">
            <h2 title={`Rule ${reserve.rule}`}>{`${reserve.element} reserve`}</h2>
          </div>
          <p className="pm-reserve-now">
            <span>
              May enter now: <strong className="mono">{reserve.mayEnter}</strong>
            </span>
            <span className="muted">
              (still staged: <span className="mono">{reserve.stillStaged}</span>)
            </span>
          </p>
          <p className="pm-item-note">
            {reserve.allIn ? (
              'Every staged piece may be entered now.'
            ) : (
              <>
                At least <span className="mono">{reserve.minOutOfPlay}</span> must still be out of play (the minimum on the Ref Tablet).
              </>
            )}
          </p>
          <div className="row">
            <button className="btn small" onClick={() => applyMatchChange({ kind: 'reserve', delta: 1 })} disabled={reserve.stillStaged <= 0}>
              <Icon name="plus" size={13} /> {`1 ${reserve.element} entered`}
            </button>
            <span className="pm-item-sub">
              Entered: <span className="mono">{reserve.entered}</span> of {reserve.staged}
            </span>
          </div>
          {reserve.risk && (
            <p className="pm-risk" role="status">
              <Icon name="alert" size={14} /> {`More than allowed so far: ${reserve.risk}.`}
            </p>
          )}
          {reserve.derived && <p className="pm-item-note" title={`Derived from rule ${reserve.rule}`}>Kinetic worked this out from the manual. The manual has no formula for it.</p>}
        </div>
      )}
      {assist && (
        <div className="pm-reserve-block">
          <div className="pm-group-head">
            <h2>Tip assist</h2>
          </div>
          <p className="pm-assist">{assist.text}</p>
          {assist.need === null ? (
            <>
              <p className="pm-item-note">{TIP_ASSIST_UNSET}</p>
              <button className="btn small pm-reserve-open" onClick={() => navigate('settings', { section: 'season' })}>
                Open Season rules
              </button>
            </>
          ) : (
            <p className="pm-item-note">{`From the Shot session card or the robot’s launch count. It never adds a ${pack.achievements.find((a) => a.id === assist.achievement)?.label ?? 'tip'} by itself.`}</p>
          )}
        </div>
      )}
    </section>
  );
}
