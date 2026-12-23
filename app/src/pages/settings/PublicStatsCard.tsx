// Settings > Project > Public stats (PRACTICE-MATCH-SPEC §4.15; item 11 S23, T20b): the team number the Practice
// page's Season stats looks up on FTCScout, the saved copies of its answers, and the credit.  The team number follows
// the team number of Settings > Network (empty by default; any team) until it is changed here or on the Practice page.
// Nothing is fetched from this card.  Item 11 S24 adds an Advanced section (the FTC Events API with the user's own key)
// at the marked spot below.
import { useState } from 'react';
import { isElectron, native, openExternal } from '../../lib/ipc';
import { useTeamIdentity } from '../../lib/appSettings';
import { TEAM_NUMBER_MAX_DIGITS } from '../../lib/teamIdentity';
import { notify, notifyError } from '../../components/toast';
import { FTCSCOUT_SITE } from '../../practice/ftcscout';
import { usePublicStatsTeam } from '../../practice/StatsPanel';
import { Card, IC, Row } from './blocks';

export function PublicStatsCard() {
  const [team, setTeam, following] = usePublicStatsTeam();
  const [identity] = useTeamIdentity();
  const [clearing, setClearing] = useState(false);

  const clearSaved = async () => {
    setClearing(true);
    try {
      await native.stats.cacheClear();
      notify('Saved season stats cleared.', 'ok');
    } catch (e) {
      notifyError('Could not clear the saved season stats', e);
    } finally {
      setClearing(false);
    }
  };

  return (
    <Card id="public-stats" title="Public stats" sub="Optional, read-only season numbers from FTCScout for the Practice page." icon={IC.grid} wide>
      <div className="settings-rows">
        <Row
          label="Team number"
          hint={following ? 'Follows the team number in Settings > Network. Change it here to look up another team.' : `The team the Practice page looks up, up to ${TEAM_NUMBER_MAX_DIGITS} digits.`}
          htmlFor="set-public-stats-team"
        >
          <input
            id="set-public-stats-team"
            className="input mono settings-port"
            inputMode="numeric"
            autoComplete="off"
            value={team}
            placeholder="Number"
            onChange={(e) => setTeam(e.target.value)}
          />
          {!following && identity.number && team !== identity.number && (
            <button type="button" className="btn ghost small" onClick={() => setTeam(null)}>
              Use {identity.number} from Settings &gt; Network
            </button>
          )}
        </Row>
        <Row label="Saved answers" hint="Each Load keeps a copy on this computer, so the numbers show again without asking. Refresh on the Practice page asks again.">
          <button type="button" className="btn small" disabled={!isElectron || clearing} onClick={() => void clearSaved()}>
            Clear saved stats
          </button>
        </Row>
      </div>
      <p className="hint settings-note">
        Kinetic asks FTCScout only when you click Load or Refresh in Season stats on the Practice page, never during competition mode.{' '}
        <button type="button" className="btn small ghost" onClick={() => openExternal(FTCSCOUT_SITE, (e) => notifyError('Could not open the page', e))} title={FTCSCOUT_SITE}>
          Data from FTCScout
        </button>
      </p>
      {/* Item 11 S24: the Advanced section (FTC Events API, the user's own key) goes here. */}
    </Card>
  );
}
