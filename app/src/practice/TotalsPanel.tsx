// The Practice Match page's totals and ranking point progress (PRACTICE-MATCH-SPEC 4.7, item 7b plan S6).
//
//   Totals  The live total (points without fouls plus fouls credited to us), split AUTO, TELEOP, and fouls credited,
//           with the fouls we gave away shown apart.  Screen readers get one polite summary at most every 2 s.
//   RP      A bar with numbers per metric ranking point against the chosen event tier; met shows ✓ and the word
//           "met", an unannounced threshold shows "TBA".  WIN and TIE need an opponent, so a note says they are not
//           counted.  Every number is a practice estimate.
import { useEffect, useId, useRef, useState } from 'react';
import type { EventTier, SeasonPack } from '@shared/season';
import { EVENT_TIERS } from '@shared/season';
import type { ScoreResult } from './score';
import { Icon } from '../components/icons';
import { outcomeRpNote, rpRows, totalsSummary, type MatchMode } from './match';
import { setEventTier } from './matchStore';

const TIER_LABEL: Record<EventTier, string> = { default: 'Default', regional: 'Regional', championship: 'Championship' };

/** The summary sentence, updated at most once per `ms` (the last value always lands). */
function useThrottled(text: string, ms: number): string {
  const [shown, setShown] = useState(text);
  const last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, last.current + ms - Date.now());
    const t = setTimeout(() => {
      last.current = Date.now();
      setShown(text);
    }, wait);
    return () => clearTimeout(t);
  }, [text, ms]);
  return shown;
}

export function TotalsPanel({ result, big }: { result: ScoreResult; big?: boolean }) {
  const summary = useThrottled(totalsSummary(result), 2000);
  return (
    <section className={`pm-totals ${big ? 'full' : 'panel'}`} aria-label="Totals">
      <div className="pm-total">
        <span className="pm-total-num mono">{result.total}</span>
        <span className="pm-total-label">total points (estimate)</span>
      </div>
      {!big && (
        <dl className="pm-split">
          <div>
            <dt>AUTO</dt>
            <dd className="mono">{result.auto}</dd>
          </div>
          <div>
            <dt>TELEOP</dt>
            <dd className="mono">{result.teleop}</dd>
          </div>
          <div>
            <dt>Fouls credited to us</dt>
            <dd className="mono">{result.foulsReceived}</dd>
          </div>
          <div>
            <dt>Fouls we gave away</dt>
            <dd className="mono">{result.foulsCommitted}</dd>
          </div>
        </dl>
      )}
      {!big && result.notes.length > 0 && (
        <ul className="pm-notes">
          {result.notes.map((n) => (
            <li key={n}>
              <Icon name="info" size={14} /> {n}
            </li>
          ))}
        </ul>
      )}
      <p className="sr-only" aria-live="polite">
        {summary}
      </p>
    </section>
  );
}

export function RpPanel({ pack, result, mode, tier }: { pack: SeasonPack; result: ScoreResult; mode: MatchMode; tier: EventTier }) {
  const rows = rpRows(pack, result, mode);
  const note = outcomeRpNote(pack);
  const tierId = useId();
  return (
    <section className="pm-rp panel" aria-label="Ranking points">
      <div className="pm-group-head">
        <h2>Ranking points</h2>
        <label className="pm-tier" htmlFor={tierId}>
          <span>Event</span>
          <select id={tierId} className="select small" value={tier} onChange={(e) => setEventTier(e.target.value as EventTier)}>
            {EVENT_TIERS.map((t) => (
              <option key={t} value={t}>
                {TIER_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {rows.length === 0 && <p className="pm-item-note">These rules have no ranking points with a target.</p>}
      <ul className="pm-rp-list">
        {rows.map((r) => (
          <li key={r.id} className={`pm-rp-row ${r.met ? 'met' : ''}`}>
            <div className="pm-rp-top">
              <span className="pm-rp-name">
                {r.label} <span className="muted">({r.rp} RP)</span>
              </span>
              <span className="pm-rp-num mono">{r.text}</span>
              <span className={`badge ${r.met ? 'ok' : r.tba ? 'off' : ''}`}>
                {r.met && <Icon name="check" size={12} />} {r.status}
              </span>
            </div>
            <div className="pm-rp-bar" aria-hidden>
              <span style={{ width: `${Math.round(r.share * 1000) / 10}%` }} />
            </div>
            {r.note && <div className="pm-item-note">{r.note}</div>}
          </li>
        ))}
      </ul>
      {note && <p className="pm-item-note">{note}</p>}
    </section>
  );
}
