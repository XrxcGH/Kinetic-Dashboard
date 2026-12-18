// Flywheel extras of Measure automatically (MECHANISM-TOOLS-SPEC §4.4.4; plan item 10 S24), shown under the panel for a
// flywheel:
//   Speed-up (first-order ID): from a finished STEP (the panel's quick step) or MAX_SPEED run of this flywheel, whichever
//     card ran it: K, τ, kV = 1/K, and kA = τ/K (tuning/characterize/flywheelId.ts over firstOrder.ts), the guards' refusals
//     in words, and a kP starting card labeled heuristic (kP = τ·α²/K for a chosen speed-up α).
//   Spin-down (coast-down): a one-click COAST card (spin up, cut the power with FLOAT, record the spin-down), then the
//     through-origin fit d = a·v + b·v² (quadOrigin.ts) and the readout: time to half and to a tenth of the cut speed, the
//     turns on the way, and the measured times beside them.
// Every verdict is an icon plus words (TestCard's Verdict); the gain buttons write the same KineticGains as the other Tune
// cards (setGains).
import { useId, useMemo, useState } from 'react';
import { motorById, parseMotorCatalog } from '@shared/motorCatalog';
import catalogJson from '@shared/motorCatalog.json';
import { Icon } from '../../components/icons';
import { listText } from '../../lib/text';
import { MECHANISM_TYPE_LABELS, type KineticMechanism, type MechGains } from '../../mechanisms/types';
import { gainUnits } from '../../mechanisms/recipes';
import { TEST_POWER_CAP, testParams } from '../../mechanisms/mechanismStore';
import {
  FIRST_ORDER_TESTS,
  KP_ALPHA,
  STEADY_RISE_MAX,
  coastDistanceText,
  flywheelCoast,
  flywheelFirstOrder,
  flywheelKp,
  mechanismRuns,
  type FlyCoast,
  type FlyFirstOrder,
} from '../../tuning/characterize/flywheelId';
import { TestCard, Verdict, cardKey, useCardRun, useMechCards, type CardRun, type MechStepProps } from './TestCard';
import { useRunSettings } from '../../tuning/runSettings';

/** The card id of the COAST test (cardKey(mechanism, FLY_COAST_CARD)). */
export const FLY_COAST_CARD = 'flyCoast';

const CATALOG = parseMotorCatalog(catalogJson);

/** Encoder ticks per wheel turn from the motor model (catalog or typed counts per rev, times the gearing), or null. */
export function catalogTicksPerTurn(k: Pick<KineticMechanism, 'physics'>): number | null {
  const ph = k.physics;
  if (!ph) return null;
  const counts = ph.motor ? motorById(CATALOG, ph.motor)?.encoderCountsPerRev : ph.motorOther?.encoderCountsPerRev;
  return counts && counts > 0 ? counts * (ph.gearing > 0 ? ph.gearing : 1) : null;
}

/** Below this R² the first-order rise or the spin-down model is flagged. */
export const FIT_R2_WARN = 0.95;
export const COAST_R2_WARN = 0.9;

/** The source picker's words for a run: the panel's step cards by name, anything else by its test. */
export function sourceLabel(key: string, test: string): string {
  const card = key.slice(key.indexOf(':') + 1);
  if (card === 'charDynF') return 'Run 2: quick step forward';
  if (card === 'charDynR') return 'Run 3: quick step in reverse';
  return test === 'MAX_SPEED' ? 'Max speed run' : 'Step run';
}

/** The mechanism's ticks per unit (1 for ticks), so every value is in the units its gains are in; null without one. */
export const mechanismTpu = (k: Pick<KineticMechanism, 'units' | 'ticksPerUnit'>): number | null =>
  k.units === 'ticks' ? 1 : k.ticksPerUnit && k.ticksPerUnit > 0 ? k.ticksPerUnit : null;

/** One source of a first-order ID: the run's store key, its words, and the ID. */
export interface FirstOrderSource {
  key: string;
  label: string;
  fo: FlyFirstOrder;
}

/**
 * The first-order IDs of every finished STEP and MAX_SPEED run of a flywheel, the panel's step forward first, then max
 * speed runs, then the rest; and the default pick: the first that reached steady speed, else the first that fitted.
 */
export function firstOrderSources(
  runs: Readonly<Record<string, CardRun>>,
  name: string,
  k: Pick<KineticMechanism, 'units' | 'ticksPerUnit' | 'gains'>,
): { sources: FirstOrderSource[]; pick: string | null } {
  const rank = (key: string, test: string) => (key.endsWith(':charDynF') ? 0 : test === 'MAX_SPEED' ? 1 : 2);
  const found = mechanismRuns(runs, name, FIRST_ORDER_TESTS).sort((x, y) => rank(x.key, x.run.test) - rank(y.key, y.run.test));
  const sources = found.map(({ key, run }) => ({
    key,
    label: sourceLabel(key, run.test),
    fo: flywheelFirstOrder(run, { tpu: mechanismTpu(k), kS: k.gains.kS }),
  }));
  const pick = sources.find((s) => s.fo.ok && s.fo.steady) ?? sources.find((s) => s.fo.ok) ?? sources[0];
  return { sources, pick: pick?.key ?? null };
}

/**
 * The gains the kP button writes.  A heuristic kP from a measured τ and K is a starting point like the fitted gains, so a
 * setup still marked untuned (source 'default', which the Save step and a type change read as nothing measured yet)
 * becomes 'fit'; any other source stays.
 */
export function heuristicKpGains(kP: number, source: MechGains['source']): Partial<MechGains> {
  return { kP, source: source === 'default' ? 'fit' : source };
}

const sig = (x: number, d = 4) => Number(x.toPrecision(d));
const fmt = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? '—' : String(Number(x.toPrecision(d))));
const nowIso = () => new Date().toISOString();

/** The verdicts of a first-order ID, each a level and words. */
export function firstOrderVerdicts(fo: FlyFirstOrder): { id: string; level: 'ok' | 'warn' | 'fail' | 'info'; text: string }[] {
  if (!fo.ok) return [{ id: 'refused', level: 'fail', text: `No values: ${fo.reason ?? 'the fit was refused.'}` }];
  const out: { id: string; level: 'ok' | 'warn' | 'fail' | 'info'; text: string }[] = [];
  const r2 = fo.modelR2;
  out.push(
    r2 >= FIT_R2_WARN
      ? { id: 'fit', level: 'ok', text: `The speed rose like a first-order system: R² ${fmt(r2)} over the run, from ${fo.window.length} samples between 10% and 80% of the steady speed.` }
      : { id: 'fit', level: 'warn', text: `The speed did not follow a first-order rise well (R² ${fmt(r2)}). Check for a slipping belt or a loose wheel, then run it again.` },
  );
  if (!fo.steady) {
    out.push({
      id: 'steady',
      level: 'warn',
      text: Number.isFinite(fo.tailRise)
        ? `Not at steady speed yet: the speed still rose ${Math.round(fo.tailRise * 100)}% at the end (at most ${Math.round(STEADY_RISE_MAX * 100)}% counts as steady), so K reads low, kV reads high, and kA is off. Run the step longer.`
        : 'Too few samples at the end to tell whether it reached steady speed. Run the step longer.',
    });
  }
  if (!(fo.kS > 0)) {
    out.push({
      id: 'ks',
      level: 'info',
      text: 'kS is 0, so K counts the volts friction takes and kV reads high. Measure kS first (Measure automatically), and the values here update.',
    });
  }
  if (fo.test === 'STEP' && !(fo.input > 0.5)) {
    out.push({ id: 'input', level: 'warn', text: `Only ${fmt(fo.input)} V above kS drove the wheel. A step with more volts gives a clearer reading.` });
  }
  return out;
}

/** The verdicts of a coast-down, each a level and words. */
export function coastVerdicts(c: FlyCoast): { id: string; level: 'ok' | 'warn' | 'fail' | 'info'; text: string }[] {
  if (!c.ok) return [{ id: 'refused', level: 'fail', text: `No spin-down values: ${c.reason ?? 'the fit was refused.'}` }];
  const out: { id: string; level: 'ok' | 'warn' | 'fail' | 'info'; text: string }[] = [];
  out.push(
    c.speedR2 >= COAST_R2_WARN
      ? { id: 'fit', level: 'ok', text: `The model follows the measured spin-down: R² ${fmt(c.speedR2)} over ${c.n} samples.` }
      : { id: 'fit', level: 'warn', text: `The model follows the measured spin-down poorly (R² ${fmt(c.speedR2)}). Check that nothing touched the wheel, then run it again.` },
  );
  if (c.measuredTenthS == null) {
    out.push({ id: 'short', level: 'info', text: 'The run ended before the wheel slowed to a tenth of its speed, so only the model gives that time. Coast longer for a measured one.' });
  }
  return out;
}

export interface FlywheelIdCardProps extends Pick<MechStepProps, 'name' | 'kinetic' | 'onBlocks' | 'dispatch'> {
  /** The Tune step's reason no test can run yet, or null. */
  blockedReason: string | null;
}

export function FlywheelIdCard(p: FlywheelIdCardProps) {
  const { name, kinetic: k, dispatch } = p;
  const id = useId();
  const runs = useMechCards((s) => s.runs);
  const coastKey = cardKey(name, FLY_COAST_CARD);
  const coastRun = useCardRun(coastKey);
  const units = k.units;
  const label = MECHANISM_TYPE_LABELS[k.type].toLowerCase();
  const { requireHold } = useRunSettings();

  const { sources, pick } = useMemo(() => firstOrderSources(runs, name, k), [runs, name, k]);
  const [chosen, setChosen] = useState<string | null>(null);
  const source = sources.find((s) => s.key === chosen) ?? sources.find((s) => s.key === pick) ?? null;
  const fo = source?.fo ?? null;

  const [alphaText, setAlphaText] = useState(String(KP_ALPHA.default));
  const alpha = Number(alphaText);
  const alphaOk = alphaText.trim() !== '' && alpha >= KP_ALPHA.min && alpha <= KP_ALPHA.max;
  const kP = fo && alphaOk ? flywheelKp(fo, alpha) : NaN;

  const tpu = mechanismTpu(k);
  const ticksPerTurn = useMemo(() => (units === 'ticks' ? catalogTicksPerTurn(k) : null), [units, k]);
  const coast = useMemo(() => (coastRun?.ok && coastRun.columns ? flywheelCoast(coastRun, { tpu }) : null), [coastRun, tpu]);

  const ffWrite: Partial<MechGains> | null = fo?.ok ? { kV: sig(fo.kV), kA: sig(fo.kA), source: 'fit' } : null;
  const ffInUse = !!ffWrite && Math.abs(k.gains.kV - (ffWrite.kV as number)) < 1e-9 && Math.abs(k.gains.kA - (ffWrite.kA as number)) < 1e-9;
  const kpWrite = Number.isFinite(kP) ? sig(kP, 3) : null;
  const kpInUse = kpWrite != null && Math.abs(k.gains.kP - kpWrite) < 1e-9;
  const capPct = Math.round(TEST_POWER_CAP * 100);
  const vUnits = gainUnits('kV', units, k.type);
  const aUnits = gainUnits('kA', units, k.type);
  const pUnits = gainUnits('kP', units, k.type);

  return (
    <section className="mx-char" aria-label="Flywheel speed-up and spin-down" data-mech-flyid>
      <section className="mx-card" aria-labelledby={`${id}-title`} data-mech-flyid-first>
        <h3 id={`${id}-title`} className="mx-card-title">
          Flywheel speed-up (first order)
        </h3>
        <p className="mx-note">
          <span>
            {`How fast the ${label} gathers speed after a sudden constant push gives kV and kA: K is the steady speed per volt above kS, and τ is the time it takes to get about two thirds of the way there.`}
          </span>
        </p>
        {!sources.length ? (
          <p className="mx-note" data-mech-flyid-empty>
            <span>Not run yet: run the quick step forward above (a 5 s duration lets the wheel reach steady speed), or a max speed run.</span>
          </p>
        ) : (
          <>
            {sources.length > 1 && (
              <div className="mx-form-grid">
                <label className="mx-field">
                  <span>Run to read</span>
                  <select className="select small" value={source?.key ?? ''} onChange={(e) => setChosen(e.target.value)} data-mech-flyid-source>
                    {sources.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {source && sources.length === 1 && (
              <p className="mx-note">
                <span>{`From ${source.label.charAt(0).toLowerCase()}${source.label.slice(1)}.`}</span>
              </p>
            )}
            {fo && (
              <>
                {fo.ok && (
                  <dl className="mx-facts" data-mech-flyid-values>
                    <div>
                      <dt>K (steady speed per volt)</dt>
                      <dd className="mono">{`${fmt(fo.K)} ${units}/s per V`}</dd>
                    </div>
                    <div>
                      <dt>τ (time constant)</dt>
                      <dd className="mono">{`${fmt(fo.tau)} s`}</dd>
                    </div>
                    <div>
                      <dt>kV = 1/K</dt>
                      <dd className="mono">{`${fmt(fo.kV, 4)} ${vUnits}`}</dd>
                    </div>
                    <div>
                      <dt>kA = τ/K</dt>
                      <dd className="mono">{`${fmt(fo.kA, 4)} ${aUnits}`}</dd>
                    </div>
                    <div>
                      <dt>Input</dt>
                      <dd className="mono">{`${fmt(fo.volts)} V less kS ${fmt(fo.kS)} V`}</dd>
                    </div>
                  </dl>
                )}
                <ul className="mx-verdicts" aria-label="Speed-up verdicts" data-mech-flyid-verdicts>
                  {firstOrderVerdicts(fo).map((v) => (
                    <Verdict key={v.id} level={v.level}>
                      {v.text}
                    </Verdict>
                  ))}
                </ul>
                {ffWrite && (
                  <div className="mx-actions">
                    <button
                      type="button"
                      className="btn primary small"
                      disabled={ffInUse}
                      onClick={() => dispatch({ type: 'setGains', name, at: nowIso(), gains: ffWrite })}
                      data-mech-flyid-use
                    >
                      <Icon name="check" size={14} /> {ffInUse ? 'In use' : 'Use kV and kA'}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {fo?.ok && (
          <section className="mx-char" aria-labelledby={`${id}-kp`} data-mech-flyid-kp>
            <h4 id={`${id}-kp`} className="mx-card-title">
              kP starting point (heuristic)
            </h4>
            <p className="mx-note">
              <span>
                {`kP = τ·α²/K, where α is how many times faster than the bare ${label} you want speed errors to close. It is a heuristic to start from, not a measured value: tune kP live with a game piece loaded.`}
              </span>
            </p>
            <div className="mx-form-grid">
              <label className="mx-field">
                <span>Speed-up α</span>
                <input
                  className="input small mono"
                  type="number"
                  inputMode="decimal"
                  min={KP_ALPHA.min}
                  max={KP_ALPHA.max}
                  step={KP_ALPHA.step}
                  value={alphaText}
                  onChange={(e) => setAlphaText(e.target.value)}
                  aria-describedby={`${id}-alpha`}
                  data-mech-flyid-alpha
                />
                <span id={`${id}-alpha`} className="mx-field-range">
                  {`${KP_ALPHA.min} to ${KP_ALPHA.max}, default ${KP_ALPHA.default}`}
                </span>
              </label>
            </div>
            <p className="mx-note" role="status" data-mech-flyid-kp-value>
              <span>{kpWrite != null ? `Heuristic kP: ${fmt(kpWrite)} ${pUnits}.` : `Type a speed-up from ${KP_ALPHA.min} to ${KP_ALPHA.max}.`}</span>
            </p>
            <div className="mx-actions">
              <button
                type="button"
                className="btn small"
                disabled={kpWrite == null || kpInUse}
                onClick={() => kpWrite != null && dispatch({ type: 'setGains', name, at: nowIso(), gains: heuristicKpGains(kpWrite, k.gains.source) })}
                data-mech-flyid-kp-use
              >
                <Icon name="check" size={14} /> {kpInUse ? 'In use' : 'Use this kP'}
              </button>
            </div>
          </section>
        )}
      </section>

      <TestCard
        cardKey={coastKey}
        id={FLY_COAST_CARD}
        title="Spin-down (coast)"
        summary="Spin it up, cut the power, and record how it slows: the spin-down time and how much friction and drag hold it back."
        test="COAST"
        mechanism={name}
        kinetic={k}
        powered
        what={`The ${label} spins up, then the power is cut (the motors float) and it coasts.`}
        howFar={`Up to ${capPct}% of full power, then no power until it stops or the coast time ends.`}
        cap={TEST_POWER_CAP}
        onBlocks={p.onBlocks}
        startLabel="Spin up and coast"
        blockedReason={p.blockedReason}
        inputs={[
          { key: 'volts', label: 'Spin-up volts', unit: 'V', default: 4, min: 1, max: 12, step: 0.1 },
          { key: 'spinUpS', label: 'Spin-up time', unit: 's', default: 3, min: 0.5, max: 6, step: 0.5 },
          { key: 'coastS', label: 'Coast time', unit: 's', default: 10, min: 1, max: 15, step: 0.5 },
        ]}
        params={(v) => testParams(name, k, { volts: v.volts, spinUpS: v.spinUpS, coastS: v.coastS, direction: 1 })}
        setup={
          <p className="mx-note">
            <span>
              {requireHold
                ? 'Keep hands and game pieces clear of the wheel. Keep holding the button while it coasts.'
                : 'Keep hands and game pieces clear of the wheel until it reads Done.'}
            </span>
          </p>
        }
        result={() => (
          <p className="mx-note">
            <span>The values are under Spin-down below.</span>
          </p>
        )}
        done={!!coast?.ok}
      />

      {coast && (
        <section className="mx-card" aria-labelledby={`${id}-coast`} data-mech-flyid-coast>
          <h3 id={`${id}-coast`} className="mx-card-title">
            Spin-down
          </h3>
          {coast.ok && (
            <>
              <p className="mx-note" data-mech-flyid-readout>
                <span>
                  {`From ${fmt(coast.cutSpeed)} ${units}/s with the power off, the model says the ${label} slows to half speed in ${fmt(coast.modelHalfS)} s and to a tenth in ${fmt(coast.modelTenthS)} s, making ${coastDistanceText(coast.modelTenthUnits, units, ticksPerTurn)} on the way.`}
                  {` Measured: ${listText([
                    coast.measuredHalfS == null ? 'half speed not reached' : `half speed in ${fmt(coast.measuredHalfS)} s`,
                    coast.measuredTenthS == null ? 'a tenth not reached' : `a tenth in ${fmt(coast.measuredTenthS)} s`,
                  ])}.`}
                </span>
              </p>
              <dl className="mx-facts" data-mech-flyid-coast-values>
                <div>
                  <dt>Slowing = a·v + b·v²</dt>
                  <dd className="mono">{`a ${fmt(coast.a)} 1/s, b ${fmt(coast.b)} 1/${units}`}</dd>
                </div>
                <div>
                  <dt>Samples fitted</dt>
                  <dd className="mono">{`${coast.n} of ${coast.samples}`}</dd>
                </div>
              </dl>
            </>
          )}
          {!coast.ok && (coast.measuredHalfS != null || coast.measuredTenthS != null) && (
            <p className="mx-note" data-mech-flyid-readout data-mech-flyid-measured>
              <span>
                {`Measured from ${fmt(coast.cutSpeed)} ${units}/s with the power off: ${listText([
                  coast.measuredHalfS == null ? 'half speed not reached' : `half speed in ${fmt(coast.measuredHalfS)} s`,
                  coast.measuredTenthS == null ? 'a tenth not reached' : `a tenth in ${fmt(coast.measuredTenthS)} s`,
                ])}.`}
              </span>
            </p>
          )}
          <ul className="mx-verdicts" aria-label="Spin-down verdicts" data-mech-flyid-coast-verdicts>
            {coastVerdicts(coast).map((v) => (
              <Verdict key={v.id} level={v.level}>
                {v.text}
              </Verdict>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
