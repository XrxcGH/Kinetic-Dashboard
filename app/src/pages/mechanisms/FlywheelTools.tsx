// Flywheel tools in the Tune step (T31 app part):
//   BURST (on blocks or into a net, at the power limit you type; start low): the results card (time to the at-speed band, time
//     to the first shot, each ball's dip and recovery, the mean and worst dip, shots per second, the first-shot
//     overshoot, and the suggested at-speed band as the line to paste), Counted versus fed for the burst, and the dip
//     auto-calibration (threshold, time between shots, and the spin-up ignore time, labeled as Kinetic design values), which
//     goes into the team's own @KineticTunable fields through Write to code (tuning/writeCode.tsx: a preview of each
//     line, then the write, which keeps a backup of each file).
//   Counted versus fed: the robot's check (CHECKS with only countedVsFed) after a BURST.
//   EXERCISE: the robot's scripted pattern with the live gains, and the two-target toggle: one button switches between
//     two typed speeds (SETPOINT_RUN alternating them), so a student sees the recovery between a near and a far shot.
//   MAX SPEED and the "F from max speed" card: FIRST Global's hub PIDF starting values in hub units, labeled "Hub PIDF
//     starting point (hub units, not Kinetic volts gains)", with the battery volts and the notes the spec asks for.
// The math is tuning/burst.ts (pure).  Every result line is an icon plus words (TestCard's Verdict).
// One person: a Burst fed by hand is a Walk-up run (a longer countdown, then "feed
// ball 1 of 3 now", one blip and "1 of 3" per counted piece); only the shot speed and the number of game pieces show,
// the rest is under More; a run above the test power cap asks "Allow full power: start" once per app session.
// UI audit: while the audit runs (canvasAuditOn), window.__kineticFlywheelTools.load(runs) shows sample runs in the
// cards (never sent to the robot), so scripts/ui-audit/visits/mechanism-tests.mjs visitFlywheelTools can capture the results parts.
import { useEffect, useId, useMemo, useState } from 'react';
import type { TunableField } from '@shared/protocol';
import { notify } from '../../components/toast';
import { Icon } from '../../components/icons';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { plural } from '../../lib/text';
import { useRobot } from '../../robot/store';
import { useWriteToCode, type CodeChange } from '../../tuning/writeCode';
import {
  DIP_FORM_LABELS,
  THRESHOLD_FORMS,
  TIME_FORMS,
  atSpeedBandJava,
  burstTrace,
  calibrateDips,
  countedVsFed,
  dipValue,
  guessForm,
  hubPidfFromMaxSpeed,
  maxSpeedTps,
  meanRecoveryS,
  nameScore,
  readBurst,
  readMaxSpeed,
  switchTimes,
  twoTargetSetpoints,
  type BurstResult,
  type DipCalibration,
  type DipSetting,
  type DipValueForm,
} from '../../tuning/burst';
import { TEST_POWER_CAP, defaultStepPair, readChecks, readSetpointSteps, testParams } from '../../mechanisms/mechanismStore';
import { CheckList } from './CheckStep';
import { TestCard, Verdict, cardKey, useCardRun, useMechCards, type CardRun, type MechStepProps } from './TestCard';
import { useRunBusy } from '../../tuning/runSettings';

const fmt = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? '—' : String(Number(x.toPrecision(d))));
const secs = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? '—' : `${fmt(x, 3)} s`);
const pct = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? '—' : `${fmt(x, d)}%`);

/** The tools' card ids (data-mech-test and data-mech-open use them). */
export const FLY_TOOL_CARDS = ['ftBurst', 'ftCounted', 'ftExercise', 'ftToggle', 'ftMax'] as const;
export type FlyToolCard = (typeof FLY_TOOL_CARDS)[number];

/** Ticks per wheel turn (1 for ticks), or null. */
const tpuOf = (k: MechStepProps['kinetic']) => (k.units === 'ticks' ? 1 : k.ticksPerUnit && k.ticksPerUnit > 0 ? k.ticksPerUnit : null);

/** The shot speed the tools start from: the first named speed, else the faster default step speed, else 20 units/s. */
export function defaultShotSpeed(k: MechStepProps['kinetic']): number {
  const named = k.setpoints.find((s) => s.value > 0)?.value;
  if (named) return named;
  return defaultStepPair(k)?.[1] ?? (k.units === 'ticks' ? 1500 : 20);
}

/** The Burst's shot speed: as above, or the first negative named speed of a wheel that shoots in reverse. */
export function burstShotSpeed(k: MechStepProps['kinetic']): number {
  const reverse = k.setpoints.some((s) => s.value > 0) ? undefined : k.setpoints.find((s) => s.value < 0);
  return reverse?.value ?? defaultShotSpeed(k);
}

type FeederKind = 'motor' | 'servo' | 'hand';

/** A run that may start only once the person confirmed it is on blocks or aimed into a net (TestCard's ctx). */
const blocksParam = (ctx: { onBlocks: boolean }) => (ctx.onBlocks ? { onBlocks: true } : {});

/** The Burst run view's key number: the pieces counted so far of the ones to feed ("2 of 3"). */
export function burstKeyNumber(live: Record<string, number>, inputs: Record<string, number>): string | null {
  const counted = live.counted;
  const balls = inputs.balls;
  if (typeof counted !== 'number' || !Number.isFinite(counted) || !(balls > 0)) return null;
  return `${Math.round(counted)} of ${Math.round(balls)}`;
}

/** BURST's feeder param: a motor or a servo by name, or none (fed by hand when the progress line says so). */
export function feederParam(kind: FeederKind, name: string | null | undefined, pulseS: number): Record<string, unknown> {
  if (kind === 'hand' || !name) return { kind: 'hand' };
  return kind === 'motor' ? { kind: 'motor', name, power: 1, pulseS } : { kind: 'servo', name, pulseS };
}

// ------------------------------------------------------------------------------------------------ audit hook

/** A sample run for the UI audit: a testSamples table, its params, and its result values. */
export interface AuditFlyRun {
  card: FlyToolCard;
  test: string;
  columns: string[];
  rows: (number | null)[][];
  params: Record<string, unknown>;
  values?: Record<string, unknown>;
}

let auditMechanism: string | null = null;

if (canvasAuditOn()) {
  (globalThis as typeof globalThis & { __kineticFlywheelTools?: { load(runs: AuditFlyRun[]): boolean } }).__kineticFlywheelTools = {
    load: (runs) => {
      if (!auditMechanism) return false;
      const name = auditMechanism;
      const next = { ...useMechCards.getState().runs };
      for (const r of runs) {
        next[cardKey(name, r.card)] = {
          test: r.test,
          phase: 'done',
          ok: true,
          message: null,
          values: r.values ?? {},
          columns: r.columns,
          rows: r.rows.map((row) => row.map((x) => (x == null ? NaN : x))),
          fault: null,
          params: r.params,
        };
      }
      useMechCards.setState({ runs: next });
      return true;
    },
  };
}

// ------------------------------------------------------------------------------------------------ the tools

export function FlywheelTools(p: MechStepProps) {
  const { name, kinetic: k, onBlocks } = p;
  const id = useId();
  const keys = Object.fromEntries(FLY_TOOL_CARDS.map((c) => [c, cardKey(name, c)])) as Record<FlyToolCard, string>;
  const burstRun = useCardRun(keys.ftBurst);
  const tpu = tpuOf(k);
  const units = `${k.units}/s`;
  const shot = defaultShotSpeed(k);
  const [feeder, setFeeder] = useState<FeederKind>(k.feed ? 'motor' : 'hand');

  useEffect(() => {
    auditMechanism = name;
    return () => {
      if (auditMechanism === name) auditMechanism = null;
    };
  }, [name]);

  const noDevices = !k.motors.length ? 'Add the motors in Devices first.' : !tpu ? 'Type the encoder ticks per wheel turn first.' : null;
  const noGains = !(k.gains.kV > 0) && !(k.gains.kP > 0) ? 'Find kV first (the ramp above), so the wheel can hold a speed.' : null;
  const noFeeder = feeder !== 'hand' && !k.feed ? 'Name the feed device in Devices first, or feed by hand.' : null;
  const capInput = { key: 'capPct', label: 'Power limit (start low)', unit: '%', default: Math.round(TEST_POWER_CAP * 100), min: 10, max: 100, step: 5 };
  const runBusy = useRunBusy();
  const byHand = feeder === 'hand';

  return (
    <section className="mx-char" aria-labelledby={`${id}-title`} data-mech-flytools>
      <div className="mx-card">
        <h3 id={`${id}-title`} className="mx-card-title">
          Flywheel tools <span className="mx-optional">(optional)</span>
        </h3>
        <p className="mx-note">
          <span>
            Shoot a burst of game pieces and see how far the wheel dips and how fast it recovers, check that your shot counter counted every piece, watch the wheel move between speeds, and
            find the hub&rsquo;s PIDF starting point from its top speed. BURST and MAX SPEED spin the wheel fast: put the robot on blocks or aim the wheel into a net, and start with a
            low power limit.
          </span>
        </p>
      </div>

      <TestCard
        cardKey={keys.ftBurst}
        id="ftBurst"
        title="Burst (dip, recovery, and shot detection)"
        summary="Holds the shot speed, feeds a few game pieces, and measures each dip and recovery."
        test="BURST"
        mechanism={name}
        kinetic={k}
        powered
        what="The wheel spins up to the shot speed, then the feeder pushes each game piece through it."
        howFar="Until the last piece is shot and the wheel is back at speed, then it coasts down."
        cap={null}
        capText="The power limit you type below"
        onBlocks={onBlocks}
        startLabel="Run the burst"
        blockedReason={noDevices ?? noGains ?? noFeeder}
        inputs={[
          { key: 'setpoint', label: 'Shot speed', unit: units, default: burstShotSpeed(k), min: -1e6, max: 1e6, notZero: true },
          { key: 'balls', label: 'Game pieces', default: 3, min: 1, max: 20, step: 1 },
          { key: 'intervalS', label: 'Time between feeds', unit: 's', default: 1, min: 0.3, max: 5, step: 0.1, more: true },
          { key: 'bandPct', label: 'At-speed band', unit: '±%', default: 5, min: 1, max: 30, step: 0.5, more: true },
          { key: 'pulseS', label: 'Feeder push', unit: 's', default: 0.25, min: 0.05, max: 2, step: 0.05, more: true },
          { ...capInput, more: true },
        ]}
        instruction={byHand ? 'Walk to the robot. Feed each game piece from behind the hopper when it says to. Keep fingers clear of the wheel.' : undefined}
        keyNumber={burstKeyNumber}
        pieceCue="counted"
        params={(v, ctx) =>
          testParams(
            name,
            k,
            {
              setpoint: v.setpoint,
              balls: Math.round(v.balls),
              intervalS: v.intervalS,
              bandFrac: v.bandPct / 100,
              feeder: feederParam(feeder, k.feed, v.pulseS),
              ...blocksParam(ctx),
            },
            v.capPct / 100,
          )
        }
        setup={
          <p className="mx-note">
            <span>
              {byHand
                ? 'Aim into a net. Feed from behind the hopper. Keep fingers clear of the wheel.'
                : 'Load the game pieces, keep hands clear of the wheel and the feeder, and aim into a net.'}
            </span>
          </p>
        }
        result={(run) => <BurstResults run={run} />}
        done={!!burstRun?.ok && !!readBurst(burstRun.values)}
      >
        <fieldset className="mx-inline-choice" disabled={runBusy}>
          <legend>Feeder</legend>
          <label className="mx-check">
            <input type="radio" name={`${id}-feed`} checked={feeder === 'motor'} onChange={() => setFeeder('motor')} />
            <span>Motor{k.feed ? ` (${k.feed})` : ''}</span>
          </label>
          <label className="mx-check">
            <input type="radio" name={`${id}-feed`} checked={feeder === 'servo'} onChange={() => setFeeder('servo')} />
            <span>Servo{k.feed ? ` (${k.feed})` : ''}</span>
          </label>
          <label className="mx-check">
            <input type="radio" name={`${id}-feed`} checked={feeder === 'hand'} onChange={() => setFeeder('hand')} />
            <span>By hand (the progress line says when)</span>
          </label>
        </fieldset>
      </TestCard>

      <TestCard
        cardKey={keys.ftCounted}
        id="ftCounted"
        title="Counted versus fed"
        summary="After a burst, checks that your shot counter counted every game piece fed."
        test="CHECKS"
        mechanism={name}
        kinetic={k}
        powered
        what="Nothing moves: the robot compares the last burst's feeds with your shot counter."
        howFar="No motion."
        cap={null}
        capText="No power: nothing moves"
        onBlocks={onBlocks}
        startLabel="Check the count"
        blockedReason={noDevices ?? (burstRun?.ok ? null : 'Run the burst first: this check compares its feeds with your shot count.')}
        params={() => testParams(name, k, { checks: ['countedVsFed'] })}
        result={(run) => <CheckList lines={readChecks(run.values).lines} />}
      />

      <TestCard
        cardKey={keys.ftExercise}
        id="ftExercise"
        title="Exercise (the scripted pattern)"
        summary="Ramps up, coasts, ramps down, then steps among three speeds with the live gains, timing each move."
        test="EXERCISE"
        mechanism={name}
        kinetic={k}
        powered
        what="The wheel, up to the top speed and between 60%, 80%, and 100% of it."
        howFar="Up to the top speed you type, for about 20 seconds, then it coasts down."
        cap={TEST_POWER_CAP}
        onBlocks={onBlocks}
        startLabel="Exercise"
        blockedReason={noDevices ?? noGains}
        inputs={[
          { key: 'setpoint', label: 'Top speed', unit: units, default: shot, min: 0.01, max: 1e6 },
          { key: 'holdS', label: 'Hold at each', unit: 's', default: 1.5, min: 0.5, max: 5, step: 0.1 },
        ]}
        params={(v) => testParams(name, k, { setpoint: v.setpoint, holdS: v.holdS })}
        setup={
          <p className="mx-note">
            <span>Keep hands and game pieces clear of the wheel. Change a gain between runs and compare the tables.</span>
          </p>
        }
        result={(run) => <MovesTable run={run} units={units} caption="Each step of the pattern" />}
      />

      <TestCard
        cardKey={keys.ftToggle}
        id="ftToggle"
        title="Two targets (near and far shot)"
        summary="One button switches the wheel between two speeds you type, so you see how fast it recovers between a near and a far shot."
        test="SETPOINT_RUN"
        mechanism={name}
        kinetic={k}
        powered
        what="The wheel, back and forth between the two speeds, with the live gains."
        howFar="Up to the faster speed."
        cap={TEST_POWER_CAP}
        onBlocks={onBlocks}
        startLabel="Switch between them"
        blockedReason={noDevices ?? noGains}
        inputs={[
          { key: 'a', label: 'Near shot speed', unit: units, default: Number((shot * 0.75).toPrecision(3)), min: 0.01, max: 1e6 },
          { key: 'b', label: 'Far shot speed', unit: units, default: shot, min: 0.01, max: 1e6 },
          { key: 'holdS', label: 'Hold at each', unit: 's', default: 1.5, min: 0.2, max: 10, step: 0.1 },
          { key: 'switches', label: 'Switches', default: 4, min: 2, max: 8, step: 1 },
        ]}
        params={(v) => testParams(name, k, { setpoints: twoTargetSetpoints(v.a, v.b, v.switches), holdS: v.holdS })}
        result={(run) => <ToggleResult run={run} units={units} />}
      />

      <TestCard
        cardKey={keys.ftMax}
        id="ftMax"
        title="Max speed (hub PIDF starting point)"
        summary="Full power until the speed is steady; the top speed gives the hub's F starting value."
        test="MAX_SPEED"
        mechanism={name}
        kinetic={k}
        powered
        what="The wheel at the power you type until its speed is steady, then it coasts down."
        howFar="A few seconds at that power (at most 5 s)."
        cap={null}
        capText="The power you type below"
        onBlocks={onBlocks}
        startLabel="Find max speed"
        blockedReason={noDevices}
        inputs={[{ ...capInput, label: 'Power (start low)', default: 100 }, { key: 'durationS', label: 'At most', unit: 's', default: 3, min: 0.5, max: 5, step: 0.5 }]}
        params={(v, ctx) => testParams(name, k, { power: Math.min(v.capPct / 100, k.limits?.maxPower ?? 1), durationS: v.durationS, ...blocksParam(ctx) }, v.capPct / 100)}
        setup={
          <p className="mx-note">
            <span>Keep hands and game pieces clear of the wheel, and aim it into a net.</span>
          </p>
        }
        result={(run) => <HubPidfCard run={run} />}
      />
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ BURST results

function BurstResults({ run }: { run: CardRun }) {
  const id = useId();
  const b = useMemo(() => readBurst(run.values), [run.values]);
  const trace = useMemo(() => burstTrace({ columns: run.columns, rows: run.rows }), [run.columns, run.rows]);
  const cal = useMemo(() => (b ? calibrateDips(b, trace) : null), [b, trace]);
  if (!b) {
    return (
      <p className="mx-note">
        <span>The burst did not report its numbers. Run it again; check that the wheel reaches the shot speed first.</span>
      </p>
    );
  }
  const units = `${b.units}/s`;
  const tpu = b.setpoint ? Math.abs(b.setpointTps / b.setpoint) : null;
  const inUnits = (tps: number | null) => (tps == null || !tpu ? null : tps / tpu);
  const cvf = countedVsFed(b);
  const recovery = meanRecoveryS(b);
  return (
    <div className="mx-test-out" data-ft-burst-result>
      <section className="mx-card" aria-labelledby={`${id}-res`}>
        <h4 id={`${id}-res`} className="mx-card-title">
          Burst results
        </h4>
        <dl className="mx-facts" data-ft-burst-facts>
          <div>
            <dt>Time to the at-speed band</dt>
            <dd className="mono">{secs(b.timeToBandS)}</dd>
          </div>
          <div>
            <dt>Time to the first shot</dt>
            <dd className="mono">{secs(b.timeToFirstShotS)}</dd>
          </div>
          <div>
            <dt>Mean dip</dt>
            <dd className="mono">{pct(b.meanDipPct)}</dd>
          </div>
          <div>
            <dt>Worst dip</dt>
            <dd className="mono">{pct(b.worstDipPct)}</dd>
          </div>
          <div>
            <dt>Mean recovery</dt>
            <dd className="mono">{secs(recovery)}</dd>
          </div>
          <div>
            <dt>Shots per second</dt>
            <dd className="mono">{fmt(b.shotsPerSecond)}</dd>
          </div>
          <div>
            <dt>First-shot overshoot</dt>
            <dd className="mono">{pct(b.firstShotOvershootPct)}</dd>
          </div>
          <div>
            <dt>Shot speed</dt>
            <dd className="mono">
              {fmt(b.setpoint, 4)} {units} (±{fmt(b.bandFrac * 100, 3)}% band)
            </dd>
          </div>
        </dl>
        <ul className="mx-verdicts" data-ft-counted>
          <Verdict level={cvf.level}>
            <strong>Counted versus fed:</strong> {cvf.text}
          </Verdict>
          {b.firstShotOvershootPct != null && b.firstShotOvershootPct > 2 * b.bandFrac * 100 && (
            <Verdict level="warn">
              The first shot left over speed. Feed only once the wheel is in the band (feeding during spin-up over-speeds the first piece), or add kP.
            </Verdict>
          )}
        </ul>
        {b.perBall.length > 0 && (
          <div className="mx-table-wrap">
            <table className="mx-table" data-ft-balls>
              <caption className="mx-table-caption">Each dip the encoder saw</caption>
              <thead>
                <tr>
                  <th scope="col">Dip</th>
                  <th scope="col">Dip size</th>
                  <th scope="col">Lowest speed ({units})</th>
                  <th scope="col">Back in band after</th>
                  <th scope="col">Since the last dip</th>
                </tr>
              </thead>
              <tbody>
                {b.perBall.map((x) => (
                  <tr key={x.ball}>
                    <th scope="row" className="mono">
                      {x.ball}
                    </th>
                    <td className="mono">{pct(x.dipPct)}</td>
                    <td className="mono">{fmt(inUnits(x.minTps), 4)}</td>
                    <td className="mono">{x.recoveryS == null ? 'Not back' : secs(x.recoveryS)}</td>
                    <td className="mono">{secs(x.intervalS)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {b.suggestedBand && <BandCard burst={b} />}
      {cal ? (
        <DipCalibrationCard cal={cal} unitsLabel={b.units} />
      ) : (
        <p className="mx-note">
          <span>No game piece made a dip, so there is nothing to calibrate shot detection from. Check the feeder, then run the burst again.</span>
        </p>
      )}
    </div>
  );
}

function BandCard({ burst: b }: { burst: BurstResult }) {
  const id = useId();
  const band = b.suggestedBand!;
  const line = atSpeedBandJava(band);
  const copy = () => {
    void navigator.clipboard?.writeText(line).then(
      () => notify('Copied the at-speed band line.', 'ok', { timeoutMs: 2500 }),
      () => notify('Could not copy: select the line and copy it.', 'warn'),
    );
  };
  return (
    <section className="mx-card" aria-labelledby={`${id}-band`} data-ft-band>
      <h4 id={`${id}-band`} className="mx-card-title">
        Suggested at-speed band
      </h4>
      <dl className="mx-facts">
        <div>
          <dt>Below the target</dt>
          <dd className="mono">{pct(band.belowFrac * 100)}</dd>
        </div>
        <div>
          <dt>Above the target</dt>
          <dd className="mono">{pct(band.aboveFrac * 100)}</dd>
        </div>
        <div>
          <dt>At least</dt>
          <dd className="mono">
            {fmt(band.floor)} {b.units}/s
          </dd>
        </div>
      </dl>
      <p className="mx-note">
        <span>
          Twice the ripple the wheel showed while it held the speed before the first feed, kept to 2% to 15% (Kinetic design values, not sourced). Feed when the wheel is inside it. Add it
          to your KineticMechanismControl:
        </span>
      </p>
      <pre className="mx-save-code" tabIndex={0} aria-label="At-speed band line for your code">
        <code>{line}</code>
      </pre>
      <div className="mx-actions">
        <button type="button" className="btn small" onClick={copy} data-ft-copy-band>
          <Icon name="copy" size={14} /> Copy the line
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ dip calibration

const SETTINGS: { key: DipSetting; label: string }[] = [
  { key: 'threshold', label: 'Dip threshold' },
  { key: 'refractory', label: 'Time between shots' },
  { key: 'ignore', label: 'Ignore shots while it spins up' },
];

const NUMERIC = new Set(['double', 'float', 'int', 'long', 'short']);
const INTEGER = new Set(['int', 'long', 'short']);

/** The team's fields Write to code can put a number into (numeric, not read-only), sorted by name. */
function useNumberFields(): TunableField[] {
  const groups = useRobot((s) => s.tunables);
  return useMemo(
    () =>
      groups
        .flatMap((g) => g.fields)
        .filter((f) => NUMERIC.has(f.type) && !f.readOnly)
        .sort((a, b) => a.id.localeCompare(b.id)),
    [groups],
  );
}

/** The field offered first for a setting: the best clear name match (a score of 2 or more), else none. */
export function bestField(fields: readonly Pick<TunableField, 'id' | 'name'>[], setting: DipSetting): string {
  let best = '';
  let score = 1;
  for (const f of fields) {
    const s = nameScore(setting, f.name);
    if (s > score) {
      score = s;
      best = f.id;
    }
  }
  return best;
}

function DipCalibrationCard({ cal, unitsLabel }: { cal: DipCalibration; unitsLabel: string }) {
  const id = useId();
  const fields = useNumberFields();
  const wc = useWriteToCode();
  // the student's own choices ('' is "Do not write"); a setting with no choice, or whose field is gone, gets the best
  // match from the fields the robot sent (they arrive after it connects), so a later tunables update never undoes a choice
  const [chosen, setChosen] = useState<Partial<Record<DipSetting, string>>>({});
  const [forms, setForms] = useState<Partial<Record<DipSetting, DipValueForm>>>({});
  const byId = useMemo(() => new Map(fields.map((f) => [f.id, f])), [fields]);
  const pick = Object.fromEntries(
    SETTINGS.map(({ key }) => {
      const c = chosen[key];
      return [key, c === '' || (c && byId.has(c)) ? c : bestField(fields, key)];
    }),
  ) as Record<DipSetting, string>;
  const formOf = (s: DipSetting): DipValueForm => {
    const f = byId.get(pick[s]);
    return forms[s] ?? guessForm(s, f?.name ?? '', f?.units);
  };
  const changes: CodeChange[] = SETTINGS.flatMap(({ key }) => {
    const f = byId.get(pick[key]);
    const v = f ? dipValue(cal, key, formOf(key), INTEGER.has(f.type)) : null;
    return f && v != null ? [{ field: f, value: v }] : [];
  });
  const recountOk = cal.recount != null && cal.recount === cal.fed;
  const units = `${unitsLabel}/s`;
  return (
    <section className="mx-card" aria-labelledby={`${id}-cal`} data-ft-dipcal>
      <h4 id={`${id}-cal`} className="mx-card-title">
        Shot detection (dip calibration)
      </h4>
      <p className="mx-note">
        <span>
          {`Kinetic design values, not sourced: the threshold is about half the median dip (${fmt(cal.medianDipPct)}% from ${cal.dipsUsed} of ${plural(cal.fed, 'feed')}), the time between shots is about 0.7 × the time between feeds (${fmt(cal.feedIntervalS)} s), and shots are ignored while it spins up for 1.5 × the time to the band, ending before the first feed. Check them against your own counter.`}
        </span>
      </p>
      <dl className="mx-facts" data-ft-dipcal-values>
        <div>
          <dt>Dip threshold</dt>
          <dd className="mono">
            {fmt(cal.thresholdPct)}% below the shot speed (
            {unitsLabel === 'ticks' ? `${fmt(cal.thresholdTps, 4)} ticks/s` : `${fmt(cal.thresholdUnits)} ${units}, ${fmt(cal.thresholdTps, 4)} ticks/s`})
          </dd>
        </div>
        <div>
          <dt>Time between shots</dt>
          <dd className="mono">{secs(cal.refractoryS)}</dd>
        </div>
        <div>
          <dt>Ignore shots while it spins up</dt>
          <dd className="mono">{secs(cal.ignoreS)}</dd>
        </div>
      </dl>
      <ul className="mx-verdicts">
        {cal.recount != null && (
          <Verdict level={recountOk ? 'ok' : 'warn'}>
            {recountOk
              ? `A shot counter with these values counts ${cal.recount} of ${cal.fed} fed on this burst.`
              : cal.recount > cal.fed
                ? `A shot counter with these values counts ${cal.recount} for ${cal.fed} fed on this burst, more than were fed: space the feeds farther apart so the wheel gets back to speed between them, and run the burst again.`
                : `A shot counter with these values counts ${cal.recount} of ${cal.fed} fed on this burst: look for a feed jam, or space the feeds farther apart, and run the burst again.`}
          </Verdict>
        )}
        {cal.dipsUsed < cal.fed && (
          <Verdict level="warn">{`Only ${cal.dipsUsed} of ${cal.fed} feeds made a dip: look for a feed jam before you trust these values.`}</Verdict>
        )}
      </ul>

      <h5 className="mx-card-title">Write into your code</h5>
      {fields.length === 0 ? (
        <p className="mx-note">
          <span>
            Your @KineticTunable number fields show here once the robot sends them. Mark your shot counter&rsquo;s threshold, time between shots, and spin-up ignore time @KineticTunable, deploy, and
            connect.
          </span>
        </p>
      ) : (
        <>
          <p className="mx-note">
            <span>Pick the field that holds each value and how it is written. Write to code shows each line before anything changes and keeps a backup of the file.</span>
          </p>
          <div className="mx-form-grid" data-ft-dipcal-write>
            {SETTINGS.map(({ key, label }) => {
              const f = byId.get(pick[key]);
              const choices = key === 'threshold' ? THRESHOLD_FORMS : TIME_FORMS;
              const v = f ? dipValue(cal, key, formOf(key), INTEGER.has(f.type)) : null;
              return (
                <div key={key} role="group" aria-labelledby={`${id}-${key}-l`} aria-describedby={`${id}-${key}-v`} className="mx-field" style={{ gap: 'var(--space-1)' }}>
                  <strong id={`${id}-${key}-l`} style={{ fontSize: 13 }}>
                    {label}
                  </strong>
                  <label className="mx-field">
                    <span>Field</span>
                    <select className="select small" value={pick[key]} onChange={(e) => setChosen((c) => ({ ...c, [key]: e.target.value }))} data-ft-field={key}>
                      <option value="">Do not write</option>
                      {fields.map((x) => (
                        <option key={x.id} value={x.id} title={x.id}>
                          {`${x.name} (${x.group.split('.').pop()})`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mx-field">
                    <span>Written as</span>
                    <select className="select small" value={formOf(key)} disabled={!f} onChange={(e) => setForms((c) => ({ ...c, [key]: e.target.value as DipValueForm }))}>
                      {choices.map((x) => (
                        <option key={x} value={x}>
                          {DIP_FORM_LABELS[x]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span id={`${id}-${key}-v`} className="mx-field-range">
                    {f ? (v == null ? 'Not known for this form' : `Writes ${v}`) : 'Not written'}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mx-actions">
            <button type="button" className={`btn primary small${wc.busy ? ' busy' : ''}`} disabled={!changes.length || wc.busy} onClick={() => void wc.start(changes)} data-ft-write>
              <Icon name="code" size={14} /> Write to code
            </button>
          </div>
        </>
      )}
      {wc.dialog}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ EXERCISE and two targets

function MovesTable({ run, units, caption }: { run: CardRun; units: string; caption: string }) {
  const steps = readSetpointSteps(run.values);
  if (!steps.length) {
    return (
      <p className="mx-note">
        <span>No moves were timed. Run it again and let it run to the end.</span>
      </p>
    );
  }
  return (
    <div className="mx-table-wrap">
      <table className="mx-table" data-ft-moves>
        <caption className="mx-table-caption">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Target ({units})</th>
            <th scope="col">Time to target</th>
            <th scope="col">Overshoot ({units})</th>
            <th scope="col">Final error ({units})</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s, i) => (
            <tr key={i}>
              <th scope="row" className="mono">
                {fmt(s.setpoint, 4)}
              </th>
              <td>{s.reached ? secs(s.timeToTarget) : 'Not reached'}</td>
              <td className="mono">{fmt(s.overshoot, 3)}</td>
              <td className="mono">{fmt(s.finalError, 3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ToggleResult({ run, units }: { run: CardRun; units: string }) {
  const steps = readSetpointSteps(run.values);
  const t = switchTimes(steps);
  return (
    <>
      {steps.length > 1 && (
        <ul className="mx-verdicts" data-ft-toggle>
          <Verdict level="info">{`Up to the faster speed: ${secs(t.upS)} on average. Down to the slower speed: ${secs(t.downS)} on average.`}</Verdict>
          {t.missed > 0 && <Verdict level="warn">{`${t.missed} of ${steps.length === 2 ? '1 switch' : `${steps.length - 1} switches`} did not reach the target: raise kP, or hold longer at each speed.`}</Verdict>}
        </ul>
      )}
      <MovesTable run={run} units={units} caption="Each switch" />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ hub PIDF

function HubPidfCard({ run }: { run: CardRun }) {
  const id = useId();
  const m = readMaxSpeed(run.values);
  const pidf = m ? hubPidfFromMaxSpeed(maxSpeedTps(m)) : null;
  if (!m || !pidf) {
    return (
      <p className="mx-note">
        <span>The wheel did not reach a speed. Check the encoder (Check step), then run it again.</span>
      </p>
    );
  }
  const partPower = m.power != null && m.power < 0.999;
  return (
    <section className="mx-card" aria-labelledby={`${id}-pidf`} data-ft-pidf>
      <h4 id={`${id}-pidf`} className="mx-card-title">
        Hub PIDF starting point (hub units, not Kinetic volts gains)
      </h4>
      <dl className="mx-facts">
        <div>
          <dt>F</dt>
          <dd className="mono">{fmt(pidf.F, 4)}</dd>
        </div>
        <div>
          <dt>P (F ÷ 10)</dt>
          <dd className="mono">{fmt(pidf.P, 4)}</dd>
        </div>
        <div>
          <dt>I (P ÷ 10)</dt>
          <dd className="mono">{fmt(pidf.I, 4)}</dd>
        </div>
        <div>
          <dt>D</dt>
          <dd className="mono">0</dd>
        </div>
        <div>
          <dt>Max speed used</dt>
          <dd className="mono">
            {fmt(pidf.maxTps, 5)} ticks/s{m.reachedSteady ? ' (steady)' : ' (peak, not steady)'}
          </dd>
        </div>
        <div>
          <dt>Battery</dt>
          <dd className="mono">{m.batteryVolts == null ? '—' : `${fmt(m.batteryVolts, 4)} V`}</dd>
        </div>
      </dl>
      <ul className="mx-verdicts">
        {partPower && (
          <Verdict level="warn">{`Measured at ${Math.round((m.power ?? 0) * 100)}% power, so F comes out too high. Run it again at 100% power for the real starting point.`}</Verdict>
        )}
        {!m.reachedSteady && <Verdict level="warn">The speed was still rising when the time ran out: run it again for longer.</Verdict>}
        <Verdict level="info">
          FIRST Global&rsquo;s starting values: F is 32,767 ÷ the max ticks per second, as inferred from the guide&rsquo;s worked example (not verified as a formula). Whether the hub&rsquo;s F
          compensates for the battery voltage is not verified either.
        </Verdict>
        <Verdict level="info">Hub PIDF changes do not last through a hub power cycle: set them in every OpMode. Kinetic never turns its volts gains into these.</Verdict>
      </ul>
    </section>
  );
}
