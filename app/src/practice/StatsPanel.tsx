// Season stats (PRACTICE-MATCH-SPEC §4.15; item 11 S23, T20b): public FTCScout numbers for one team, on the Practice
// page.  Optional and read-only.
//
//   - Collapsed at first.  Nothing is fetched until a team number is entered and Load is clicked; Refresh asks again
//     (stats.fetch skips its cache).  One Load asks for the events, the quick stats, and the match details together.
//   - Every request goes through the main process (native.stats.fetch, electron/ipc/stats.ts): never from here.
//   - A failed Refresh keeps what was loaded, with the error beside it; "Fetched <time>" names when the shown data came.
//   - Load is off while competition mode is on (COMPETITION_SETTING_KEY through the robot store; item 11 §7 risk 7), in
//     the browser build, with no season rules, with rules that name no FTCScout season, and with no team number.
//   - The team number is the Public stats setting (Settings > Project), which follows the team number in
//     Settings > Network until it is changed.
// Field names and the season come from the pack (practice/ftcscout.ts); a missing value says "Not available".
import { useId, useMemo, useState } from 'react';
import type { SeasonPack } from '@shared/season';
import { isElectron, native, openExternal } from '../lib/ipc';
import { useAppSetting, useTeamIdentity } from '../lib/appSettings';
import { normalizeTeamNumber } from '../lib/teamIdentity';
import { notifyError } from '../components/toast';
import { Icon } from '../components/icons';
import { useRobot } from '../robot/store';
import {
  FTCSCOUT_SITE,
  NOT_AVAILABLE,
  defaultEvent,
  loadBlock,
  loadSeasonStats,
  practiceAverages,
  scoutFields,
  statText,
  statsErrors,
  statsFetchedAt,
  statsHaveData,
  statsKept,
  statsOffline,
  type ScoutQuickStat,
  type SeasonStats,
} from './ftcscout';
import { metricLabel } from './record';
import { usePracticeLog } from './SessionView';

/** The Public stats team number (app setting).  Unset: the team number of Settings > Network. */
export const PUBLIC_STATS_TEAM_KEY = 'publicStatsTeam';

/** The team number to look up, a setter, and whether it still follows the team number of Settings > Network. */
export function usePublicStatsTeam(): [string, (n: string | null) => void, boolean] {
  const [identity] = useTeamIdentity();
  const [saved, setSaved] = useAppSetting<string | null>(PUBLIC_STATS_TEAM_KEY, null);
  const following = typeof saved !== 'string';
  return [following ? identity.number : normalizeTeamNumber(saved), (n) => setSaved(n === null ? null : normalizeTeamNumber(n)), following];
}

const NOTES =
  'FTCScout updates after events, so the newest matches can be missing for a while. OPR is an estimate made from alliance scores, so it is noisy when a team has played only a few matches.';

function fetchedWords(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function rankWords(q: ScoutQuickStat, count: number | null): string {
  if (q.rank === null) return '';
  return count ? `rank ${q.rank} of ${count}` : `rank ${q.rank}`;
}

function matchName(level: string | null, num: number | null): string {
  if (num === null) return NOT_AVAILABLE;
  return level && level !== 'Quals' ? `${level} ${num}` : `Q${num}`;
}

export function StatsPanel({ pack }: { pack: SeasonPack | null }) {
  const [open, setOpen] = useState(false);
  const [team, setTeam] = usePublicStatsTeam();
  const competition = useRobot((s) => s.competitionLocal);
  const [stats, setStats] = useState<SeasonStats | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [eventCode, setEventCode] = useState<string | null>(null);
  const day = usePracticeLog((s) => s.day);
  const byDay = usePracticeLog((s) => s.byDay);
  const id = useId();
  const bodyId = `${id}-body`;
  const teamId = `${id}-team`;
  const blockId = `${id}-block`;

  const fields = useMemo(() => scoutFields(pack), [pack]);
  const block = loadBlock({ pack, team, competition, desktop: isElectron });
  const practice = useMemo(() => (day ? (byDay[day] ?? []) : []), [day, byDay]);
  const averages = useMemo(() => (pack ? practiceAverages(pack, practice.map((m) => m.result), fields) : new Map<string, number | null>()), [pack, practice, fields]);

  const load = async (refresh: boolean) => {
    if (block || busy) return;
    setBusy(true);
    try {
      const r = await loadSeasonStats((req) => native.stats.fetch(req), { pack, team, refresh, previous: stats });
      if (!r.ok) setReason(r.reason);
      else {
        setReason(null);
        setStats(r.stats);
      }
    } finally {
      setBusy(false);
    }
  };

  const errors = statsErrors(stats);
  const fetchedAt = statsFetchedAt(stats);
  const hasData = statsHaveData(stats);
  const events = stats?.events.value ?? null;
  const shownEvent = events?.find((e) => e.eventCode === eventCode) ?? defaultEvent(events);
  const quick = stats?.quick.value ?? null;
  const matches = stats?.matches?.value ?? null;
  const allCached = !!stats && [stats.events, stats.quick, stats.matches].every((p) => !p || p.value === null || p.fromCache);
  const practiceNote = practice.length ? `Practice average: ${practice.length} saved ${practice.length === 1 ? 'match' : 'matches'} on ${day}.` : 'Practice average: save practice matches to compare them here.';

  return (
    <section className="pm-stats panel" aria-labelledby={`${id}-title`} data-practice-stats>
      <div className="pm-group-head">
        <h2 id={`${id}-title`}>
          <button type="button" className="pm-stats-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
            <Icon name="chevron" size={14} className={`pm-stats-chevron${open ? ' open' : ''}`} />
            Season stats
          </button>
        </h2>
        {!open && <span className="pm-item-note">Public numbers from FTCScout, only when you ask.</span>}
      </div>
      {open && (
        <div id={bodyId} className="pm-stats-body">
          <p className="pm-item-note">Loads one team’s public season numbers from FTCScout. Nothing is fetched until you click Load.</p>
          <div className="pm-save-row">
            <label className="pm-field-label" htmlFor={teamId}>
              Team number
            </label>
            <input
              id={teamId}
              className="input mono pm-stats-team"
              inputMode="numeric"
              autoComplete="off"
              value={team}
              placeholder="Number"
              onChange={(e) => setTeam(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void load(false);
              }}
            />
            <button className="btn primary small" onClick={() => void load(false)} disabled={!!block || busy} aria-describedby={block ? blockId : undefined}>
              <Icon name="download" size={13} /> {busy ? 'Loading…' : 'Load'}
            </button>
            {stats && (
              <button className="btn small" onClick={() => void load(true)} disabled={!!block || busy} title="Ask FTCScout again instead of using the saved copy">
                <Icon name="refresh" size={13} /> Refresh
              </button>
            )}
          </div>
          {block && (
            <p className="pm-item-note" id={blockId} data-practice-stats-block>
              {block}
            </p>
          )}
          {!block && reason && <p className="pm-item-note">{reason}</p>}
          {errors.length > 0 && (
            <div className="pm-stats-errors" role="status" data-practice-stats-error={statsOffline(stats) ? 'offline' : 'error'}>
              {errors.map((e) => (
                <p key={e} className="pm-risk">
                  <Icon name="alert" size={14} /> {e}
                </p>
              ))}
              {statsKept(stats) && fetchedAt !== null && <p className="pm-item-note">{`Still showing the numbers fetched ${fetchedWords(fetchedAt)}.`}</p>}
            </div>
          )}
          {stats && hasData && (
            <>
              <p className="pm-item-note" data-practice-stats-fetched>
                {`Team ${stats.team}, ${stats.season} season. `}
                {fetchedAt !== null && `Fetched ${fetchedWords(fetchedAt)}${allCached ? ' (a saved copy)' : ''}.`}
              </p>
              {quick && (
                <div className="pm-stats-block">
                  <h3>Season OPR</h3>
                  <dl className="pm-session-dl">
                    {(
                      [
                        ['Total', quick.tot],
                        ['AUTO', quick.auto],
                        ['TELEOP', quick.dc],
                      ] as const
                    ).map(([label, q]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd className="mono">
                          {statText(q.value)}
                          {rankWords(q, quick.count) && <span className="pm-stats-rank">{`, ${rankWords(q, quick.count)}`}</span>}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
              {events && (
                <div className="pm-stats-block">
                  <div className="pm-group-head">
                    <h3>OPR by part</h3>
                    {events.length > 1 && (
                      <label className="pm-tier" htmlFor={`${id}-event`}>
                        <span>Event</span>
                        <select id={`${id}-event`} className="select small" value={shownEvent?.eventCode ?? ''} onChange={(e) => setEventCode(e.target.value)}>
                          {events.map((e) => (
                            <option key={e.eventCode} value={e.eventCode}>
                              {e.eventCode}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  {!shownEvent ? (
                    <p className="pm-item-note">FTCScout lists no events for this team this season.</p>
                  ) : (
                    <>
                      <p className="pm-item-note">
                        {`Event ${shownEvent.eventCode}`}
                        {shownEvent.rank !== null ? `, rank ${shownEvent.rank}` : ''}
                        {shownEvent.played !== null ? `, ${shownEvent.played} qualification ${shownEvent.played === 1 ? 'match' : 'matches'}` : ''}
                        {shownEvent.hasStats ? '.' : '. No stats yet for this event.'}
                      </p>
                      {fields.length === 0 ? (
                        <p className="pm-item-note">These season rules map no FTCScout fields.</p>
                      ) : (
                        <div className="pm-session-scroll" tabIndex={0} role="region" aria-label="OPR by part next to the practice average">
                          <table className="pm-events-table pm-stats-table">
                            <thead>
                              <tr>
                                <th scope="col">Part</th>
                                <th scope="col" className="num">
                                  OPR
                                </th>
                                <th scope="col" className="num">
                                  Practice average
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {shownEvent.opr.map((v) => (
                                <tr key={v.field}>
                                  <th scope="row">{metricLabel(pack, v.metric)}</th>
                                  <td className="mono num">{statText(v.value)}</td>
                                  <td className="mono num">{statText(averages.get(v.metric))}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      <p className="pm-item-note">{practiceNote}</p>
                    </>
                  )}
                </div>
              )}
              {stats.matches && matches && (
                <div className="pm-stats-block">
                  <h3>Match details</h3>
                  {matches.length === 0 ? (
                    <p className="pm-item-note">FTCScout lists no matches for this team this season.</p>
                  ) : (
                    <div className="pm-session-scroll" tabIndex={0} role="region" aria-label="Match details">
                      <table className="pm-events-table pm-stats-table pm-stats-matches">
                        <thead>
                          <tr>
                            <th scope="col">Event</th>
                            <th scope="col">Match</th>
                            <th scope="col">Alliance</th>
                            {fields.map((f) => (
                              <th key={f.field} scope="col" className="num">
                                {f.perRobot ? `${metricLabel(pack, f.metric)}, this robot` : metricLabel(pack, f.metric)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {matches.map((m, i) => (
                            <tr key={`${m.eventCode}-${m.level ?? ''}-${m.matchNum ?? i}-${i}`}>
                              <td className="mono">{m.eventCode || NOT_AVAILABLE}</td>
                              <td className="mono">{matchName(m.level, m.matchNum)}</td>
                              <td>{m.alliance ? `${m.alliance === 'red' ? 'Red' : 'Blue'}${m.station !== null ? ` ${m.station}` : ''}` : NOT_AVAILABLE}</td>
                              {m.values.map((v) => (
                                <td key={v.field} className="mono num">
                                  {statText(v.value)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          <p className="pm-item-note">{NOTES}</p>
          <p className="pm-stats-credit">
            <button type="button" className="btn small ghost" onClick={() => openExternal(FTCSCOUT_SITE, (e) => notifyError('Could not open the page', e))} title={FTCSCOUT_SITE}>
              <Icon name="external" size={13} /> Data from FTCScout
            </button>
          </p>
        </div>
      )}
    </section>
  );
}
