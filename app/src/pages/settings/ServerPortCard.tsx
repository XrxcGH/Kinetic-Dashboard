// Settings > Network > Robot server port: the port the robot's Kinetic server is on and why, and its
// saved port settings (server.json on the robot: port, fallback port, and what to do when NextFTC is in the robot code).
// Shown only while connected live to a robot that reports hello.serverPort.  "Save on robot" sends the serverConfig
// command; the robot uses the new settings when the Robot Controller app restarts.  The robot refuses while an OpMode
// runs, so the form is disabled then, with the reason on screen.
import { useEffect, useState } from 'react';
import { DEFAULT_PORT, FALLBACK_PORT, type ServerConfigInfo, type ServerPortInfo } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { portFieldValue, portReasonText, SERVER_PORT_SAVED, serverConfigOrDefaults, serverConfigProblem } from '../../robot/portProbe';
import { notify } from '../../components/toast';
import { Card, IC, Icon, Row } from './blocks';

export function ServerPortCard() {
  const status = useRobot((s) => s.status);
  const source = useRobot((s) => s.source);
  const info = useRobot((s) => s.hello?.serverPort);
  const running = useRobot((s) => s.opModeState?.state === 'RUNNING');
  if (status !== 'connected' || source !== 'live' || !info || typeof info.port !== 'number') return null;
  return <ServerPortForm info={info} running={running} />;
}

type NextFtc = ServerConfigInfo['nextFtc'];

const NEXTFTC_CHOICES: { value: NextFtc; label: string }[] = [
  { value: 'yield', label: 'Move Kinetic to the fallback port' },
  { value: 'keep', label: "Keep Kinetic on this port (NextFTC's server will not start)" },
];

/**
 * What this card last saved, for the robot (address and the hello's copy of its settings) it saved on.  The robot does
 * not send hello again after a save, so without it the form would show the old settings after leaving Settings.  A new
 * hello (a reconnect, or a restart that uses the new settings) has another key.
 */
let savedHere: { key: string; cfg: ServerConfigInfo } | null = null;

function ServerPortForm({ info, running }: { info: ServerPortInfo; running: boolean }) {
  const host = useRobot((s) => s.host);
  const robotCfg = serverConfigOrDefaults(info, DEFAULT_PORT, FALLBACK_PORT);
  const key = `${host}|${info.port}|${robotCfg.port}|${robotCfg.fallbackPort}|${robotCfg.nextFtc}`;
  const start = savedHere?.key === key ? savedHere.cfg : robotCfg;
  // What the robot has saved: the hello's copy, then what this card saved.
  const [saved, setSaved] = useState<ServerConfigInfo>(start);
  const [port, setPort] = useState(String(start.port));
  const [fallback, setFallback] = useState(String(start.fallbackPort));
  const [nextFtc, setNextFtc] = useState<NextFtc>(start.nextFtc);
  const [busy, setBusy] = useState(false);
  const [robotError, setRobotError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(start !== robotCfg);

  // Another robot, or a new hello with other saved settings (a reconnect after a restart), fills the form again.
  useEffect(() => {
    const [p, f, n] = key.split('|').slice(-3);
    const fromHere = savedHere?.key === key ? savedHere.cfg : null;
    const cfg = fromHere ?? { port: Number(p), fallbackPort: Number(f), nextFtc: n as NextFtc };
    setSaved(cfg);
    setPort(String(cfg.port));
    setFallback(String(cfg.fallbackPort));
    setNextFtc(cfg.nextFtc);
    setRobotError(null);
    setSavedNote(fromHere != null);
  }, [key]);

  const want = { port: portFieldValue(port), fallbackPort: portFieldValue(fallback), nextFtc };
  const problem = serverConfigProblem(want);
  const dirty = want.port !== saved.port || want.fallbackPort !== saved.fallbackPort || want.nextFtc !== saved.nextFtc;
  const isDefault = want.port === DEFAULT_PORT && want.fallbackPort === FALLBACK_PORT && want.nextFtc === 'yield';
  const reason = portReasonText(info, DEFAULT_PORT);
  const errId = 'set-srv-err';

  const edited = () => {
    setRobotError(null);
    setSavedNote(false);
  };

  const save = async () => {
    if (problem || running || busy) return;
    setBusy(true);
    setRobotError(null);
    const cfg: ServerConfigInfo = { port: want.port, fallbackPort: want.fallbackPort, nextFtc };
    try {
      const r = await useRobot.getState().setServerConfig(cfg);
      if (r.ok) {
        savedHere = { key, cfg };
        setSaved(cfg);
        setSavedNote(true);
        notify(SERVER_PORT_SAVED, 'ok');
      } else {
        const msg = r.error || 'The robot did not save the settings.';
        setRobotError(msg);
        notify(msg, 'err');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setRobotError(msg);
      notify(msg, 'err');
    } finally {
      setBusy(false);
    }
  };

  const fieldProps = (field: 'port' | 'fallbackPort') => {
    const bad = problem?.field === field;
    return { 'aria-invalid': bad || undefined, 'aria-describedby': bad ? errId : undefined } as const;
  };

  return (
    <Card id="server-port" title="Robot server port" sub="Where the robot's Kinetic server listens. These settings are saved on the robot." icon={IC.plug} wide>
      <div className="settings-rows">
        <Row label="Now on port" hint={reason ? reason.tip : 'The usual port.'}>
          <span className="mono settings-srv-now">{info.port}</span>
        </Row>
        <Row label="Port" hint="The port the robot tries first." htmlFor="set-srv-port">
          <input
            id="set-srv-port"
            className="input mono settings-port"
            inputMode="numeric"
            maxLength={5}
            autoComplete="off"
            spellCheck={false}
            disabled={running}
            value={port}
            onChange={(e) => {
              setPort(e.target.value.replace(/\D/g, ''));
              edited();
            }}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
            {...fieldProps('port')}
          />
        </Row>
        <Row label="Fallback port" hint="Used when the port is in use, or when Kinetic makes room for NextFTC." htmlFor="set-srv-fallback">
          <input
            id="set-srv-fallback"
            className="input mono settings-port"
            inputMode="numeric"
            maxLength={5}
            autoComplete="off"
            spellCheck={false}
            disabled={running}
            value={fallback}
            onChange={(e) => {
              setFallback(e.target.value.replace(/\D/g, ''));
              edited();
            }}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
            {...fieldProps('fallbackPort')}
          />
        </Row>
        <Row
          label="When NextFTC is in the robot code"
          labelId="set-srv-nextftc-label"
          hint={`NextFTC's telemetry server also uses ${DEFAULT_PORT}.`}
          stack
        >
          <div className="settings-srv-choices" role="radiogroup" aria-labelledby="set-srv-nextftc-label">
            {NEXTFTC_CHOICES.map((c) => (
              <label key={c.value} className="checkbox settings-srv-choice">
                <input
                  type="radio"
                  name="set-srv-nextftc"
                  value={c.value}
                  checked={nextFtc === c.value}
                  disabled={running}
                  onChange={() => {
                    setNextFtc(c.value);
                    edited();
                  }}
                />
                <span>{c.label}</span>
              </label>
            ))}
          </div>
        </Row>
      </div>

      {problem && (
        <p id={errId} className="settings-srv-msg text-stop" aria-live="polite">
          <span aria-hidden>✕ </span>
          {problem.message}
        </p>
      )}
      {!problem && robotError && (
        <p className="settings-srv-msg text-stop" role="alert">
          <span aria-hidden>✕ </span>
          {robotError}
        </p>
      )}
      {running && (
        <p className="settings-srv-msg hint">
          <Icon d={IC.lock} size={13} /> Stop the OpMode to change these. The robot saves them only while no OpMode runs.
        </p>
      )}
      {savedNote && !dirty && (
        <p className="settings-srv-msg text-go" role="status">
          <span aria-hidden>✓ </span>
          Saved on the robot. Restart the Robot Controller app to use the new settings.
        </p>
      )}

      <div className="toolbar settings-actions">
        <button className="btn primary" onClick={() => void save()} disabled={running || busy || !!problem || !dirty}>
          <Icon d={IC.save} size={15} /> {busy ? 'Saving…' : 'Save on robot'}
        </button>
        <button
          className="btn"
          disabled={running || busy || isDefault}
          title={`Port ${DEFAULT_PORT}, fallback port ${FALLBACK_PORT}, and make room for NextFTC`}
          onClick={() => {
            setPort(String(DEFAULT_PORT));
            setFallback(String(FALLBACK_PORT));
            setNextFtc('yield');
            edited();
          }}
        >
          Reset to defaults
        </button>
      </div>
    </Card>
  );
}
