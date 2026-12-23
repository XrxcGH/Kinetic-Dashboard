// The Device Tester's card for a motor or a continuous servo: power, or velocity in ticks/s with an RPM view (motors only).
import { useId, useState } from 'react';
import type { DeviceInfo } from '@shared/protocol';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { Seg } from '../../components/pickers';
import { NumberBox, refuseNumber } from '../../components/NumberBox';
import { numberProblem } from '../../lib/num';
import { useRunSettings } from '../../tuning/runSettings';
import { usePersistentState } from '../../lib/storage';
import {
  choiceMotor,
  countsPerRev,
  maxTicksPerSec,
  OTHER_MOTOR,
  parseCountsPerRev,
  rpmText,
  signed,
  snapVelocity,
  VELOCITY_PRESETS,
  velocityStep,
  type MotorChoice,
} from './velocity';
import { gateReason, type CardGate } from './testerCommands';
import { MotorRun, TESTER_RUN_S, testerRunSeconds } from './TesterRun';
import { IdentifyButton, identifyMotor } from './DeviceIdentify';
import { SignCheck } from './TesterChecks';
import { HoldStats, LiveLine, StripChart } from './DeviceReadings';

/** The FTC motor catalog (bad rows are skipped by the parser), for the velocity control's counts per revolution. */
const CATALOG = parseMotorCatalog(catalogJson).motors;

/** The catalog grouped by vendor, for the motor picker. */
const VENDORS: [string, typeof CATALOG][] = [...new Set(CATALOG.map((m) => m.vendor))].map((v) => [v, CATALOG.filter((m) => m.vendor === v)]);

/** Track fill of a .sp-range slider from fraction a to fraction b (0..1), lined up with the thumb's center. */
function rangeFill(a: number, b: number): React.CSSProperties {
  const at = (f: number) => `calc(11px + (100% - 22px) * ${Math.max(0, Math.min(1, f)).toFixed(4)})`;
  return { ['--sp-a' as string]: at(Math.min(a, b)), ['--sp-b' as string]: at(Math.max(a, b)) } as React.CSSProperties;
}

type DriveMode = 'power' | 'velocity';

export function MotorCard({
  d,
  blocked,
  describedBy,
  last,
  onHold,
  gate,
}: {
  d: DeviceInfo;
  blocked: boolean;
  describedBy: string;
  last: boolean;
  onHold(name: string): void;
  gate: CardGate;
}) {
  // velocity control is the hub's (DcMotorEx.setVelocity, RUN_USING_ENCODER): motors only, not continuous servos
  const canVelocity = d.type === 'DcMotor';
  const [savedMode, setMode] = usePersistentState<DriveMode>(`kinetic.hw.driveMode.${d.name}`, 'power');
  const mode: DriveMode = canVelocity && savedMode === 'velocity' ? 'velocity' : 'power';
  const [power, setPower] = useState(0.3);
  const [savedChoice, setChoice] = usePersistentState<MotorChoice>(`kinetic.hw.motorModel.${d.name}`, { motor: '' });
  const choice: MotorChoice = savedChoice && typeof savedChoice.motor === 'string' ? savedChoice : { motor: '' };
  const [cprText, setCprText] = useState(choice.cpr != null ? String(choice.cpr) : '');
  const cpr = countsPerRev(choice, CATALOG);
  const picked = choiceMotor(choice, CATALOG);
  const max = maxTicksPerSec(choice, CATALOG);
  const step = velocityStep(max);
  const lim = Math.floor(max / step) * step;
  const [rawTicks, setTicks] = useState(() => snapVelocity(0.3 * max, max));
  // kept inside the picked motor's range (a slower motor picked after a fast one)
  const ticks = snapVelocity(rawTicks, max);
  const rpm = rpmText(ticks, cpr);
  const [held, setHeld] = useState(false);
  const id = useId();
  const onHeld = (h: boolean) => {
    setHeld(h);
    if (h) onHold(d.name);
  };
  const requireHold = useRunSettings().requireHold;
  const [savedSeconds, setSeconds] = usePersistentState<number>(`kinetic.hw.runSeconds.${d.name}`, TESTER_RUN_S.initial);
  const seconds = testerRunSeconds(savedSeconds);
  const allowed = gate.active && gate.canSend;
  const [gateText, gateId] = gateReason(gate);
  const identifyReason =
    gateText ?? (blocked ? 'The guard stopped the tester: press Clear in the fault message first' : held ? (requireHold ? 'Let go of Hold to run first' : 'Wait for the run to end') : null);
  const identifyDescribedBy = gateText ? gateId : blocked ? describedBy : undefined;
  const commitCpr = () => {
    const why = numberProblem(cprText);
    if (why) {
      refuseNumber(why);
      setCprText(choice.cpr != null ? String(choice.cpr) : '');
      return;
    }
    const n = parseCountsPerRev(cprText);
    setChoice({ motor: OTHER_MOTOR, cpr: n });
    setCprText(n != null ? String(n) : '');
  };
  const pct = (f: number) => `${f > 0 ? '+' : '−'}${Math.round(Math.abs(f) * 100)}%`;
  return (
    <div className={`sp-dev ${held ? 'active' : ''}`}>
      <div className="sp-dev-head">
        <span className="sp-dev-name sp-ellipsis" title={d.name}>
          {d.name}
        </span>
        <span className="badge off">{d.type === 'CRServo' ? 'CR servo' : 'Motor'}</span>
      </div>
      <div className="sp-dev-tools">
        {canVelocity && (
          <Seg<DriveMode>
            ariaLabel={`${d.name} control`}
            value={mode}
            disabled={held}
            onChange={setMode}
            options={[
              { value: 'power', label: 'Power', title: 'Run it at a power from −1 to +1' },
              { value: 'velocity', label: 'Velocity', title: 'Run it at a speed in ticks/s (the hub’s velocity control; the motor’s encoder must be plugged in)' },
            ]}
          />
        )}
        <IdentifyButton name={d.name} reason={identifyReason} describedBy={identifyDescribedBy} run={() => identifyMotor(d.name)} />
      </div>
      {mode === 'power' ? (
        <>
          <div className="sp-dev-head">
            <span className="label">Power</span>
            <span className="sp-dev-value">
              {power > 0 ? '+' : power < 0 ? '−' : ''}
              {Math.abs(power).toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            className="sp-range"
            min={-1}
            max={1}
            step={0.05}
            value={power}
            onChange={(e) => setPower(Number(e.target.value))}
            style={rangeFill(0.5, (power + 1) / 2)}
            aria-label={`${d.name} power`}
          />
          <div className="sp-chiprow" role="group" aria-label={`${d.name} power presets`}>
            {[-1, -0.5, -0.2, 0.2, 0.5, 1].map((p) => (
              <button type="button" key={p} className={`sp-quick ${power === p ? 'on' : ''}`} aria-pressed={power === p} onClick={() => setPower(p)} aria-label={`Set power ${p}`}>
                {p > 0 ? '+' : '−'}
                {Math.abs(p)}
              </button>
            ))}
          </div>
          <MotorRun
            name={d.name}
            value={power}
            valueText={`power ${power.toFixed(2)}`}
            keyText={`Power ${power > 0 ? '+' : power < 0 ? '−' : ''}${Math.abs(power).toFixed(2)}`}
            seconds={seconds}
            allowed={allowed}
            onHeld={onHeld}
            blocked={blocked}
            describedBy={describedBy}
          />
        </>
      ) : (
        <>
          <label className="sp-dev-field" htmlFor={`${id}-motor`}>
            <span className="label">Motor</span>
            <select
              id={`${id}-motor`}
              className="select small"
              value={choice.motor}
              title={picked ? `${picked.vendor} ${picked.model}` : undefined}
              disabled={held}
              onChange={(e) => {
                const v = e.target.value;
                setChoice(v === OTHER_MOTOR ? { motor: v, cpr: parseCountsPerRev(cprText) } : { motor: v });
              }}
            >
              <option value="">Not chosen (no RPM)</option>
              {VENDORS.map(([vendor, motors]) => (
                <optgroup key={vendor} label={vendor}>
                  {motors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.model}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={OTHER_MOTOR}>Other (type the counts)</option>
              {choice.motor && choice.motor !== OTHER_MOTOR && !picked && <option value={choice.motor}>{choice.motor} (not in this version’s motor list)</option>}
            </select>
          </label>
          {choice.motor === OTHER_MOTOR && (
            <label className="sp-dev-field" htmlFor={`${id}-cpr`}>
              <span className="label">Counts per revolution</span>
              <NumberBox
                id={`${id}-cpr`}
                className="input small mono sp-dev-cpr"
                min={0}
                text={cprText}
                placeholder="537.7"
                onText={setCprText}
                onBlur={commitCpr}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </label>
          )}
          <div className="sp-dev-head">
            <span className="label">Velocity</span>
            <span className="sp-dev-value">
              {signed(ticks)} <span className="sp-dev-unit">ticks/s</span>
            </span>
          </div>
          <div className="sp-dev-rpm">
            {rpm ?? (choice.motor === OTHER_MOTOR ? 'Type the counts per revolution to see RPM' : 'Pick the motor to see RPM')}
          </div>
          <input
            type="range"
            className="sp-range"
            min={-lim}
            max={lim}
            step={step}
            value={ticks}
            onChange={(e) => setTicks(Number(e.target.value))}
            style={rangeFill(0.5, (ticks + lim) / (2 * lim))}
            aria-label={`${d.name} velocity in ticks per second`}
            aria-valuetext={`${ticks} ticks per second${rpm ? `, ${rpm}` : ''}`}
          />
          <div className="sp-chiprow" role="group" aria-label={`${d.name} velocity presets, percent of free speed`}>
            {VELOCITY_PRESETS.map((f) => {
              const v = snapVelocity(f * max, max);
              const what = `${pct(f)} of free speed: ${signed(v)} ticks/s${cpr ? ` (${rpmText(v, cpr)})` : ''}`;
              return (
                <button type="button" key={f} className={`sp-quick ${ticks === v ? 'on' : ''}`} aria-pressed={ticks === v} onClick={() => setTicks(v)} aria-label={`Set velocity ${what}`} title={what}>
                  {pct(f)}
                </button>
              );
            })}
          </div>
          <MotorRun
            name={d.name}
            prop="velocity"
            value={ticks}
            valueText={`${ticks} ticks per second${rpm ? ` (${rpm})` : ''}`}
            keyText={`${signed(ticks)} ticks/s${rpm ? ` (${rpm})` : ''}`}
            seconds={seconds}
            allowed={allowed}
            onHeld={onHeld}
            blocked={blocked}
            describedBy={describedBy}
          />
        </>
      )}
      {!requireHold && (
        <details className="sp-details">
          <summary>More</summary>
          <div className="sp-details-body">
            <label className="sp-dev-field" htmlFor={`${id}-seconds`}>
              <span className="label">Run time</span>
              <select id={`${id}-seconds`} className="select small" value={seconds} disabled={held} onChange={(e) => setSeconds(testerRunSeconds(Number(e.target.value)))}>
                {Array.from({ length: TESTER_RUN_S.max - TESTER_RUN_S.min + 1 }, (_, i) => TESTER_RUN_S.min + i).map((n) => (
                  <option key={n} value={n}>
                    {n} s
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
      )}
      {/* the sign check needs an encoder: motors only, not continuous servos */}
      {d.type === 'DcMotor' && <SignCheck name={d.name} reason={identifyReason} describedBy={identifyDescribedBy} />}
      <HoldStats name={d.name} motor={d.type === 'DcMotor'} last={last} />
      <StripChart name={d.name} kind={d.type === 'DcMotor' ? 'motor' : 'crservo'} />
      <LiveLine name={d.name} />
    </div>
  );
}
