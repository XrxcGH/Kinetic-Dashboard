// Robot Web Apps > "Running alongside": the other dashboards and libraries the robot found in its
// code (hello.coexist), with the ports each uses, what Kinetic does about it, and what the team does.  Live robot only:
// hidden during a replay.  The robot's notes can change after the hello (Panels' LimelightProxy state settles a few
// seconds after start-up, and the hello is not sent again), so the card reads /api/info on mount, after each new hello,
// and with its Refresh button, and shows the hello's copy until then.  The rows come from coexist.ts.
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_PORT, HTTP_ENDPOINTS, type CoexistEntry, type HelloMsg, type ServerPortInfo } from '@shared/protocol';
import { robotHttpUrl } from '../../robot/robotUrls';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { portReasonText } from '../../robot/portProbe';
import { openDoc } from '../../lib/nav';
import { PRODUCT } from '@shared/names';
import { Icon } from '../../components/icons';
import { CardHead } from '../../components/pageKit';
import { coexistState, NOTHING, type CoexistRow } from './coexist';

/** What /api/info said, for the hello it was read under. */
interface InfoRead {
  hello: HelloMsg;
  coexist: CoexistEntry[] | undefined;
  serverPort: ServerPortInfo | undefined;
}

const INFO_TIMEOUT_MS = 3000;

export function RunningAlongside() {
  const status = useRobot((s) => s.status);
  const live = useRobot((s) => s.source === 'live');
  const hello = useRobot((s) => s.hello);
  const blocked = useRobot(robotRequestsBlocked);
  const connected = status === 'connected' && live && !!hello && !blocked;
  const [read, setRead] = useState<InfoRead | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const st = useRobot.getState();
    const h = st.hello;
    if (!h || st.status !== 'connected' || st.source !== 'live' || robotRequestsBlocked(st)) return;
    setBusy(true);
    try {
      const r = await fetch(robotHttpUrl(HTTP_ENDPOINTS.info), { cache: 'no-store', signal: AbortSignal.timeout(INFO_TIMEOUT_MS) });
      if (!r.ok) return;
      const j = (await r.json()) as { coexist?: unknown; serverPort?: unknown };
      if (useRobot.getState().hello !== h) return;
      setRead({
        hello: h,
        coexist: Array.isArray(j?.coexist) ? (j.coexist as CoexistEntry[]) : undefined,
        serverPort: j?.serverPort && typeof j.serverPort === 'object' ? (j.serverPort as ServerPortInfo) : undefined,
      });
    } catch {
      /* a slow network or an older robot library: keep the hello's copy */
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (connected) void refresh();
  }, [connected, hello, refresh]);

  if (!live) return null; // a replay: the recording says nothing about what runs on the robot now

  const fresh = read && read.hello === hello ? read : null;
  const coexist = fresh ? fresh.coexist : hello?.coexist;
  const serverPort = fresh ? fresh.serverPort : hello?.serverPort;
  const state = connected ? coexistState(coexist, { serverPort, server: hello?.server, sim: !!hello?.robot.sim }) : null;
  const reason = connected ? portReasonText(serverPort, DEFAULT_PORT) : null;

  return (
    <section aria-labelledby="alongside-title" className="wa-section">
      <div className="wa-section-head">
        <h2 id="alongside-title">Running alongside</h2>
        <span className="hint">Other dashboards and libraries in this robot&rsquo;s code, and how {PRODUCT} shares the robot with them.</span>
      </div>
      <article className="panel wa-card ra-card" aria-labelledby="alongside-card">
        <CardHead icon="list" title="Tools in the robot code" id="alongside-card" level={3} plain>
          <button
            className={`btn small ${busy ? 'busy' : ''}`}
            onClick={() => void refresh()}
            disabled={!connected || busy}
            aria-label={`Refresh the tools running alongside ${PRODUCT}`}
            title={blocked ? `Competition mode is on, so ${PRODUCT} does not contact the robot` : connected ? 'Ask the robot again' : 'Connect to the robot first'}
          >
            {!busy && <Icon name="refresh" size={14} />} Refresh
          </button>
        </CardHead>
        {blocked ? (
          <p className="wa-desc">Competition mode is on, so {PRODUCT} does not contact the robot.</p>
        ) : !connected ? (
          <p className="wa-desc">Connect to the robot to see which tools run next to {PRODUCT}.</p>
        ) : (
          <>
            {reason && serverPort && (
              <p className="ra-port">
                <Icon name="info" size={14} />
                <span>
                  <strong>
                    {PRODUCT} is on port <span className="mono">{serverPort.port}</span>.
                  </strong>{' '}
                  {reason.tip}
                </span>
              </p>
            )}
            {state?.kind === 'unreported' ? (
              <p className="wa-desc">The robot&rsquo;s {PRODUCT} library is older and does not report this. Update it.</p>
            ) : state?.kind === 'unchecked' ? (
              <p className="wa-desc">
                {state.sim ? (
                  <>
                    The simulator does not check for other tools (start it with <span className="mono">--coexist</span> to try this card).
                  </>
                ) : (
                  'This robot did not report other tools.'
                )}
              </p>
            ) : state?.kind === 'none' ? (
              <p className="wa-desc">No other dashboard or command library found in this robot&rsquo;s code.</p>
            ) : state?.kind === 'rows' ? (
              <CoexistTable rows={state.rows} />
            ) : null}
          </>
        )}
        <div className="cd-actions">
          <button className="btn ghost small wa-lead" onClick={() => void openDoc('integrations.md', 'before-an-event')} title="What to turn off before a competition">
            <Icon name="book" size={14} /> Before an event
          </button>
        </div>
      </article>
    </section>
  );
}

/**
 * The table; below the narrow breakpoint (integrations.css) each row stacks with its column names as labels.  When no
 * row asks the team to change anything, the What to do column goes and one line under the table says so.
 */
function CoexistTable({ rows }: { rows: CoexistRow[] }) {
  const advice = rows.some((r) => r.advice !== NOTHING);
  return (
    <>
      <div className="ra-wrap">
        <table className={`table ra-table ${advice ? '' : 'no-advice'}`} aria-label={`Tools running alongside ${PRODUCT}`}>
          <thead>
            <tr>
              <th scope="col">Tool</th>
              <th scope="col">Ports</th>
              <th scope="col">What {PRODUCT} does</th>
              {advice && <th scope="col">What to do</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">
                  <span className="ra-name">{r.name}</span>
                  {r.found && <span className="ra-found">Found: {r.found}</span>}
                  {r.unknown && <span className="badge off ra-badge">Not known to this app</span>}
                </th>
                <td data-label="Ports" className="ra-ports">
                  {r.ports}
                </td>
                <td data-label={`What ${PRODUCT} does`}>
                  {r.kinetic}
                  {r.notes.map((n, i) => (
                    <span key={i} className="ra-note" title="Reported by the robot">
                      {n}
                    </span>
                  ))}
                </td>
                {advice && <td data-label="What to do">{r.advice}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!advice && <p className="wa-desc">Nothing to change: {PRODUCT} shares the robot with these.</p>}
    </>
  );
}
