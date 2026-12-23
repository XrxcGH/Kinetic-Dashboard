// Settings > Network: the team (number and name), the robot address and port, Connect over (Wi-Fi or a USB cable,
// ConnectOver.tsx) and the laptop adapter on the robot network, auto-reconnect, the robot's own server
// port settings (ServerPortCard.tsx, while connected), competition mode (CompetitionCard.tsx), robot health (hub
// readings, the motor current warning, and the Device Tester's starting current limit), and the widget and graph update
// periods.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { DEFAULT_PORT, DEFAULT_ROBOT_HOST, FALLBACK_PORT } from '@shared/protocol';
import { NOT_RESPONDING, useNotResponding, useUnreachable } from '../../robot/reach';
import { isConnecting, useRobot } from '../../robot/store';
import { addressProblem, parseAddress } from '../../robot/portProbe';
import { ROBOT_HOSTS } from '../../robot/selectors';
import { DIAG_SETTING_DEFAULTS, MOTOR_WARN_AMPS_RANGE, setDiagSetting, TESTER_LIMIT_AMPS_RANGE, useAppSetting, useDiagSettings, useTeamIdentity } from '../../lib/appSettings';
import { normalizeTeamName, normalizeTeamNumber, TEAM_NAME_MAX_LENGTH, TEAM_NUMBER_MAX_DIGITS } from '../../lib/teamIdentity';
import { DEFAULT_GRAPH_PERIOD_KEY, DEFAULT_GRAPH_PERIOD_MS, DEFAULT_UPDATE_PERIOD_KEY, DEFAULT_UPDATE_PERIOD_MS } from '../../dashboard/widgetEnv';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { Card, IC, Icon, num, Row, Toggle } from './blocks';
import { CompetitionCard } from './CompetitionCard';
import { ConnectOverRows } from './ConnectOver';
import { usbLinkTip } from '../../robot/link';
import { ServerPortCard } from './ServerPortCard';
import { SimulatorButton, SimulatorConnect } from '../../components/SimulatorButton';
import { useSimulatorApart } from '../../robot/simulator';
import { notify } from '../../components/toast';
import { isElectron } from '../../lib/ipc';
import { numberProblem, parseDecimal } from '../../lib/num';
import { NumberBox, refuseNumber } from '../../components/NumberBox';

export function NetworkTab() {
  return (
    <div className="settings-cards">
      <TeamCard />
      <ConnectionCard />
      <ServerPortCard />
      <CompetitionCard />
      <RobotHealthCard />
      <RatesCard />
    </div>
  );
}

// The team number and name (app setting `teamIdentity`): shown in the status bar ("Team 12345") and on exported
// images.  Both are empty by default; Kinetic works for any FTC team and never assumes a number.
function TeamCard() {
  const [team, setTeam] = useTeamIdentity();
  const numberRef = useRef<HTMLInputElement>(null);
  const empty = !team.number && !team.name;
  // A robot named the FTC way ("12345-RC") offers its digits, filled in only on click.
  const robotName = useRobot((s) => s.hello?.robot.name);
  const suggested = !team.number ? /^(\d{1,6})-RC$/.exec(robotName ?? '')?.[1] : undefined;
  return (
    <Card id="team" title="Team" sub="Shown in the status bar and on exported images." icon={IC.robot} wide>
      <div className="settings-rows">
        <Row label="Team number" hint={`Your FTC team number, up to ${TEAM_NUMBER_MAX_DIGITS} digits.`} htmlFor="set-team-number">
          <TeamField
            id="set-team-number"
            inputRef={numberRef}
            className="input mono settings-port"
            inputMode="numeric"
            value={team.number}
            // no maxLength here: it would cut a pasted "Team 12345" to "Team 1" before the digits are picked out
            clean={normalizeTeamNumber}
            normalize={normalizeTeamNumber}
            onCommit={(number) => setTeam({ number })}
          />
          {suggested && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                setTeam({ number: normalizeTeamNumber(suggested) });
                // the button goes away, so the focus moves to the filled field instead of getting lost
                numberRef.current?.focus();
              }}
            >
              Use {suggested} from the robot name
            </button>
          )}
        </Row>
        <Row label="Team name" hint={`Optional, up to ${TEAM_NAME_MAX_LENGTH} characters.`} htmlFor="set-team-name">
          <TeamField
            id="set-team-name"
            className="input settings-host"
            maxLength={TEAM_NAME_MAX_LENGTH}
            value={team.name}
            normalize={normalizeTeamName}
            onCommit={(name) => setTeam({ name })}
          />
          {!empty && (
            <button
              type="button"
              className="btn ghost small"
              title="Clear the team number and name"
              onClick={() => {
                setTeam({ number: '', name: '' });
                // the button goes away, so the focus moves to the first field instead of getting lost
                numberRef.current?.focus();
              }}
            >
              Clear
            </button>
          )}
        </Row>
      </div>
    </Card>
  );
}

/** A text field that commits on blur and Enter (normalized); Escape restores the saved value. */
function TeamField({
  id,
  inputRef,
  className,
  inputMode,
  maxLength,
  value,
  clean = (v) => v,
  normalize,
  onCommit,
}: {
  id: string;
  inputRef?: RefObject<HTMLInputElement>;
  className: string;
  inputMode?: 'numeric' | 'text';
  maxLength?: number;
  value: string;
  clean?(v: string): string;
  normalize(v: string): string;
  onCommit(v: string): void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const v = normalize(draft);
    // shows the saved form right away, also when it equals the stored value (only spaces typed, say)
    setDraft(v);
    if (v !== value) onCommit(v);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') commit();
    else if (e.key === 'Escape' && draft !== value) {
      e.stopPropagation();
      setDraft(value);
    }
  };
  return (
    <input
      id={id}
      ref={inputRef}
      className={className}
      inputMode={inputMode}
      maxLength={maxLength}
      spellCheck={false}
      autoComplete="off"
      value={draft}
      onChange={(e) => setDraft(clean(e.target.value))}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
}

function ConnectionCard() {
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const portAuto = useRobot((s) => s.portAuto);
  const status = useRobot((s) => s.status);
  const unreachable = useUnreachable();
  const quiet = useNotResponding();
  const autoReconnect = useRobot((s) => s.autoReconnect);
  const lastError = useRobot((s) => s.lastError);
  const source = useRobot((s) => s.source);
  const link = useRobot((s) => s.link);
  // An empty Port field is automatic: Kinetic tries 5810, then 5812 (robot/portProbe.ts).
  const shownPort = portAuto ? '' : String(port);
  const [h, setH] = useState(host);
  const [p, setP] = useState(shownPort);
  const [customMode, setCustomMode] = useState(false);
  const simApart = useSimulatorApart();
  const hostRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setH(host);
    setP(shownPort);
  }, [host, shownPort]);

  // The Port field wins; else a port typed after the address ("localhost:5812"); else automatic (null).
  const typed = parseAddress(h, DEFAULT_PORT);
  const fieldPort = p.trim() ? parseInt(p, 10) : NaN;
  const wantHost = typed.host || DEFAULT_ROBOT_HOST;
  const wantPort = Number.isInteger(fieldPort) && fieldPort >= 1 && fieldPort <= 65535 ? fieldPort : typed.port;
  const connect = () => {
    const problem = addressProblem(h);
    if (problem) notify(problem, 'warn');
    else useRobot.getState().connect(wantHost, wantPort);
  };
  const active = customMode ? 'custom' : ROBOT_HOSTS.find((x) => x.addr === h.trim())?.id ?? 'custom';
  const presetIds = [...ROBOT_HOSTS.map((x) => x.id), 'custom'];
  const dirty = wantHost !== host || (wantPort == null ? !portAuto : portAuto || wantPort !== port);

  return (
    <Card id="connection" title="Robot connection" sub="The laptop talks to the robot over Wi-Fi or a USB cable." icon={IC.network} wide>
      <div
        className="settings-presets"
        role="radiogroup"
        aria-label="Robot address presets"
        onKeyDown={(e) =>
          rovingKeyDown(e, presetIds, active, (id) => {
            const p = ROBOT_HOSTS.find((x) => x.id === id);
            setCustomMode(!p);
            if (p) setH(p.addr);
          })
        }
      >
        {ROBOT_HOSTS.map((x, i) => (
          <button
            key={x.id}
            role="radio"
            aria-checked={active === x.id}
            tabIndex={rovingTabIndex(presetIds, active, i)}
            className={`settings-preset ${active === x.id ? 'active' : ''}`}
            onClick={() => {
              setCustomMode(false);
              setH(x.addr);
            }}
          >
            <span className="settings-preset-check" aria-hidden="true">
              {active === x.id && <Icon d={IC.check} size={13} />}
            </span>
            <span className="settings-preset-text">
              <span className="settings-preset-label">{x.label}</span>
              <span className="settings-preset-addr mono">{x.addr}</span>
            </span>
          </button>
        ))}
        <button
          role="radio"
          aria-checked={active === 'custom'}
          tabIndex={rovingTabIndex(presetIds, active, presetIds.length - 1)}
          className={`settings-preset ${active === 'custom' ? 'active' : ''}`}
          onClick={() => {
            setCustomMode(true);
            hostRef.current?.focus();
            hostRef.current?.select();
          }}
        >
          <span className="settings-preset-check" aria-hidden="true">
            {active === 'custom' && <Icon d={IC.check} size={13} />}
          </span>
          <span className="settings-preset-text">
            <span className="settings-preset-label">Custom</span>
            <span className="settings-preset-addr">Type any address</span>
          </span>
        </button>
      </div>

      <div className="settings-rows">
        <Row
          label="Simulator"
          hint={
            simApart
              ? 'The simulator is running, but Kinetic is not connected to it.'
              : isElectron
                ? 'A demo robot on this laptop, to try Kinetic without a robot. It needs Java. Stopping it brings your robot address back.'
                : 'A demo robot on this laptop, to try Kinetic without a robot. Starting it needs the Kinetic desktop app.'
          }
        >
          <SimulatorConnect className="primary" />
          <SimulatorButton />
        </Row>
        <Row label="Robot address" hint="An IP address or a host name. Over USB, Kinetic reaches the robot through the cable instead." htmlFor="set-host">
          <input
            id="set-host"
            ref={hostRef}
            className="input mono settings-host"
            value={h}
            spellCheck={false}
            onChange={(e) => {
              setCustomMode(false);
              setH(e.target.value);
            }}
            onKeyDown={(e) => e.key === 'Enter' && connect()}
          />
        </Row>
        <Row
          label="Port"
          hint={`Leave empty to try ${DEFAULT_PORT}, then ${FALLBACK_PORT}. Type a port only if your robot uses another one.`}
          htmlFor="set-port"
        >
          <input
            id="set-port"
            className="input mono settings-port"
            inputMode="numeric"
            placeholder="Automatic"
            value={p}
            onChange={(e) => setP(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && connect()}
          />
        </Row>
        <ConnectOverRows />
        <Row label="Reconnect automatically" hint="Keep trying when the connection drops, for example after a robot restart.">
          <Toggle name="Reconnect automatically" checked={autoReconnect} onChange={(v) => useRobot.getState().setAutoReconnect(v)} />
        </Row>
        <Row label="Status">
          <span role="status" aria-live="polite" className="settings-status">
            {source === 'replay' ? (
              <span className="badge info">⟲ Replaying a recording</span>
            ) : quiet ? (
              <span className="badge warn">! {NOT_RESPONDING}</span>
            ) : status === 'connected' ? (
              <span className="badge ok" title={link?.kind === 'usb' ? `Connected ${usbLinkTip(link)}` : undefined}>
                ✓ Connected{link?.kind === 'usb' ? ' over USB' : ''}
              </span>
            ) : isConnecting(status) ? (
              <span className="badge warn">
                <span className="spinner" /> {unreachable ? "Can't reach the robot" : 'Connecting'}
                {link?.kind === 'usb' ? ' over USB' : ''}
              </span>
            ) : (
              <span className="badge err">✕ Not connected</span>
            )}
            {lastError && status !== 'connected' && <span className="hint settings-status-err">{lastError}</span>}
          </span>
        </Row>
      </div>

      <div className="toolbar settings-actions">
        <button className={`btn ${status === 'connected' && !dirty ? '' : 'primary'}`} onClick={connect} disabled={source === 'replay'}>
          <Icon d={IC.plug} size={15} /> {status === 'connected' && dirty ? 'Connect to this address' : 'Connect'}
        </button>
        <button className="btn" onClick={() => useRobot.getState().disconnect()} disabled={status === 'disconnected'}>
          Disconnect
        </button>
        {source === 'replay' && <span className="hint">Stop the replay to connect to a robot.</span>}
      </div>
    </Card>
  );
}

// Robot health: hub-only readings at 1 Hz while a Hubs card or Hub health
// widget is on screen, the current above which a motor is flagged (the Motor current marker and the app-side
// over-current fault), and the current limit the Device Tester starts each session with (the tester's own field changes
// it for that session only).  App settings diag.autoHubSampling, diag.motorWarnAmps, and diag.testerLimitAmps.
function RobotHealthCard() {
  const diag = useDiagSettings();
  const isDefault =
    diag.autoHubSampling === DIAG_SETTING_DEFAULTS.autoHubSampling &&
    diag.motorWarnAmps === DIAG_SETTING_DEFAULTS.motorWarnAmps &&
    diag.testerLimitAmps === DIAG_SETTING_DEFAULTS.testerLimitAmps;
  return (
    <Card id="robothealth" title="Robot health" sub="The Hubs card and the Device Tester card on the Hardware page, and the Hub health widget." icon={IC.power} wide>
      <div className="settings-rows">
        <Row
          label="Read hub health automatically"
          hint="While a Hubs card or Hub health widget is on screen, read each hub's voltage, current, and temperature once a second. Each reading costs a few hub commands during your OpMode."
        >
          <Toggle name="Read hub health automatically" checked={diag.autoHubSampling} onChange={(v) => void setDiagSetting('autoHubSampling', v)} />
        </Row>
        <Row
          label="Warn above (A)"
          hint={`A motor above this current on two readings in a row is flagged as over-current. ${MOTOR_WARN_AMPS_RANGE.min} to ${MOTOR_WARN_AMPS_RANGE.max} A; REV rates a motor port for 10 A continuous.`}
          htmlFor="set-motor-warn"
        >
          <AmpsField id="set-motor-warn" value={diag.motorWarnAmps} range={MOTOR_WARN_AMPS_RANGE} onCommit={(v) => void setDiagSetting('motorWarnAmps', v)} />
        </Row>
        <Row
          label="Device Tester current limit (A)"
          hint={`The Device Tester stops a motor that stays above this current for 0.3 s. Each tester session starts here. ${TESTER_LIMIT_AMPS_RANGE.min} to ${TESTER_LIMIT_AMPS_RANGE.max} A; below 2 A only for checking the guard on a free-spinning motor.`}
          htmlFor="set-tester-limit"
        >
          <AmpsField id="set-tester-limit" value={diag.testerLimitAmps} range={TESTER_LIMIT_AMPS_RANGE} onCommit={(v) => void setDiagSetting('testerLimitAmps', v)} />
        </Row>
      </div>
      <div className="toolbar settings-actions">
        <button
          className="btn ghost"
          disabled={isDefault}
          title={`Read hub health on, warn above ${DIAG_SETTING_DEFAULTS.motorWarnAmps} A, and a tester limit of ${DIAG_SETTING_DEFAULTS.testerLimitAmps} A`}
          onClick={() => {
            void setDiagSetting('autoHubSampling', DIAG_SETTING_DEFAULTS.autoHubSampling);
            void setDiagSetting('motorWarnAmps', DIAG_SETTING_DEFAULTS.motorWarnAmps);
            void setDiagSetting('testerLimitAmps', DIAG_SETTING_DEFAULTS.testerLimitAmps);
          }}
        >
          Reset to the defaults
        </button>
      </div>
    </Card>
  );
}

/** An amps field (one decimal) that commits on blur and Enter, clamped to its range; Escape restores the saved value. */
function AmpsField({ id, value, range, onCommit }: { id: string; value: number; range: { readonly min: number; readonly max: number }; onCommit(v: number): void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = parseDecimal(text);
    if (!Number.isFinite(n)) {
      if (text.trim()) refuseNumber(numberProblem(text));
      setText(String(value));
      return;
    }
    const v = Math.round(Math.min(range.max, Math.max(range.min, n)) * 10) / 10;
    setText(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <span className="settings-unit-wrap">
      <NumberBox
        id={id}
        className="input mono settings-period-input"
        min={range.min}
        max={range.max}
        text={text}
        onText={setText}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') setText(String(value));
        }}
      />
      <span className="settings-unit" aria-hidden="true">
        A
      </span>
    </span>
  );
}

function PeriodField({ id, value, onChange, presets, min = 10, max = 2000 }: { id: string; value: number; onChange(v: number): void; presets: number[]; min?: number; max?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.round(parseDecimal(text));
    if (!Number.isFinite(n)) {
      if (text.trim()) refuseNumber(numberProblem(text));
      setText(String(value));
      return;
    }
    const v = Math.max(min, Math.min(max, n));
    setText(String(v));
    if (v !== value) onChange(v);
  };
  const hz = 1000 / value;
  return (
    <div className="settings-period">
      <div className="settings-period-top">
        <span className="settings-unit-wrap">
          <NumberBox
            id={id}
            className="input mono settings-period-input"
            min={min}
            max={max}
            text={text}
            onText={setText}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') setText(String(value));
            }}
            aria-describedby={`${id}-hz`}
          />
          <span className="settings-unit" aria-hidden="true">
            ms
          </span>
        </span>
        <span className="settings-period-hz mono" id={`${id}-hz`}>
          ≈ {hz >= 10 ? hz.toFixed(0) : hz.toFixed(1)} per second
        </span>
      </div>
      <div className="seg settings-seg" role="group" aria-label="Common values in milliseconds">
        {presets.map((x) => (
          <button key={x} className={value === x ? 'active' : ''} aria-pressed={value === x} onClick={() => onChange(x)}>
            {x}
          </button>
        ))}
      </div>
    </div>
  );
}

function RatesCard() {
  const [widgetRaw, setWidget] = useAppSetting<number>(DEFAULT_UPDATE_PERIOD_KEY, DEFAULT_UPDATE_PERIOD_MS);
  const [graphRaw, setGraph] = useAppSetting<number>(DEFAULT_GRAPH_PERIOD_KEY, DEFAULT_GRAPH_PERIOD_MS);
  const widget = num(widgetRaw, 50);
  const graph = num(graphRaw, 33);
  return (
    <Card id="rates" title="Update rates" sub="How often widgets redraw. Shorter periods look smoother and use more of the laptop's CPU." icon={IC.clock} wide>
      <div className="settings-rows">
        <Row label="Default widget period" hint="Used by every widget that does not set its own update period." htmlFor="set-period" stack>
          <PeriodField id="set-period" value={widget} onChange={setWidget} presets={[20, 33, 50, 100, 200, 500]} />
        </Row>
        <Row label="Default graph period" hint="Used by every graph that does not set its own update period." htmlFor="set-graph-period" stack>
          <PeriodField id="set-graph-period" value={graph} onChange={setGraph} presets={[16, 33, 50, 100, 200]} />
        </Row>
      </div>
      <div className="toolbar settings-actions">
        <button
          className="btn ghost"
          disabled={widget === 50 && graph === 33}
          onClick={() => {
            setWidget(50);
            setGraph(33);
          }}
        >
          Reset to 50 ms and 33 ms
        </button>
      </div>
    </Card>
  );
}
