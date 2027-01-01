// Mechanisms wizard, step 2: the devices a mechanism uses.
// Motors (or continuous-rotation servos for a roller) with the one whose encoder measures it and any followers, a limit
// switch for position types, the servo for servo positions, an optional feed device for a flywheel, and the motor model
// from the catalog ("Other (type values)" keeps typed numbers, tagged typed).  Names come from the robot's live
// configuration when it is connected (any name can still be typed); a device another mechanism already uses is warned,
// never refused.  Directions are only a starting point here: the Check step confirms them on the robot.  A servo may
// have position feedback (an analog-feedback servo): its feedback wire's analog input is named here.  In a
// project made from the Kinetic starter template, the map's `hardware` names for a matching section
// (`Lift.left`, `Lift.limit`, ...) are offered for the fields still empty, in one undoable edit.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import catalogJson from '@shared/motorCatalog.json';
import { nmToKgCm, parseMotorCatalog, type CatalogMotor } from '@shared/motorCatalog';
import {
  MECHANISM_TYPE_LABELS,
  isPositionType,
  type KineticMechanism,
  type MechMotor,
  type MechPhysics,
  type MotorDirection,
  type Provenance,
} from '../../mechanisms/types';
import type { Issue } from '../../mechanisms/validate';
import { templateDevices } from '../../mechanisms/templateWriter';
import { useTemplateProject } from '../../lib/useTemplateProject';
import { useCodeDirections } from './useCodeDirections';
import { listText } from '../../lib/text';
import { parseDecimal } from '../../lib/num';
import { Icon } from '../../components/icons';
import { NumberBox } from '../../components/NumberBox';

/** The robot's configured devices by kind (null when not connected). */
export interface LiveDevices {
  motors: string[];
  servos: string[];
  crServos: string[];
  digital: string[];
  configName: string | null;
}

/** The catalog, parsed once (bad rows are skipped by the parser). */
const CATALOG = parseMotorCatalog(catalogJson);
const OTHER = '__other';

/** Typed motor values for "Other (type values)" (kept in physics next to the catalog id; unknown keys round-trip). */
export interface TypedMotor {
  freeRpm: number | null;
  encoderCountsPerRev: number | null;
  source: 'typed';
}
type PhysicsWithTyped = MechPhysics & { motorOther?: TypedMotor };

const vendors = (): [string, CatalogMotor[]][] => {
  const map = new Map<string, CatalogMotor[]>();
  for (const m of CATALOG.motors) map.set(m.vendor, [...(map.get(m.vendor) ?? []), m]);
  return [...map.entries()];
};

const fmt = (x: number, d = 2) => String(Number(x.toFixed(d)));

export interface DevicesStepProps {
  name: string;
  kinetic: KineticMechanism;
  /** validateMechanism's issues (without the live checks before Save). */
  issues: Issue[];
  live: LiveDevices | null;
  onEdit(patch: Partial<KineticMechanism>, gesture?: string): void;
  /** Ends a per-keystroke edit (a name typed into a field) when the field loses focus, so the next edit is its own undo step. */
  onEndGesture?(): void;
  footer?: ReactNode;
}

export function DevicesStep({ name, kinetic, issues, live, onEdit, onEndGesture, footer }: DevicesStepProps) {
  const id = useId();
  const k = kinetic;
  const motorType = k.type !== 'servo';
  const position = isPositionType(k.type);
  const roller = k.type === 'roller';
  const label = MECHANISM_TYPE_LABELS[k.type].toLowerCase();
  const fieldIssues = (prefix: string) => issues.filter((i) => i.field === prefix || i.field.startsWith(`${prefix}.`));

  const setMotors = (motors: MechMotor[], gesture?: string) =>
    onEdit({ motors, physics: { ...k.physics, motorCount: Math.max(1, motors.length) } }, gesture);
  const editMotor = (i: number, patch: Partial<MechMotor>, gesture?: string) =>
    setMotors(k.motors.map((m, j) => (j === i ? clean({ ...m, ...patch }) : m)), gesture);
  const setEncoder = (i: number, on: boolean) =>
    setMotors(k.motors.map((m, j) => clean({ ...m, encoder: j === i ? on : false })));
  const addMotor = () => {
    const first = k.motors.length === 0;
    setMotors([...k.motors, clean({ name: '', direction: 'FORWARD', encoder: first && k.type !== 'roller', follower: !first && position })]);
  };
  const removeMotor = (i: number) => {
    const next = k.motors.filter((_, j) => j !== i);
    // the encoder role moves to the first motor left, so a position type keeps exactly one
    if (position && next.length && !next.some((m) => m.encoder)) next[0] = clean({ ...next[0], encoder: true, follower: false });
    setMotors(next);
  };

  const motorList = live ? (roller ? [...live.motors, ...live.crServos] : live.motors) : [];
  const listId = (what: string) => `${id}-${what}`;
  const { project: template } = useTemplateProject();
  const directions = useCodeDirections(name, k);
  const fromTemplate = templateDevices(name, k, template, directions.code ?? undefined);
  const bodyRef = useRef<HTMLDivElement>(null);
  const applyTemplateNames = () => {
    if (!fromTemplate?.patch) return;
    onEdit(fromTemplate.patch);
    // the offer closes once its fields are filled, so keyboard focus moves to the first device field, not the page
    requestAnimationFrame(() => bodyRef.current?.querySelector<HTMLElement>('.mx-card input')?.focus());
  };

  return (
    <div className="mx-step-body" data-mech-body="devices" ref={bodyRef}>
      <div className="mx-body-head">
        <h2 className="mx-body-title">Devices</h2>
        <p className="mx-body-hint">
          {live
            ? `Names come from the robot's configuration${live.configName ? ` (${live.configName})` : ''}. Pick them, or type a name.`
            : 'Not connected: type the names from the robot configuration (Driver Station, Configure Robot). Kinetic checks them when the robot connects.'}
        </p>
      </div>

      {fromTemplate?.patch && (
        <>
          <p className="mx-callout" data-mech-template-devices>
            <Icon name="info" size={16} />
            <span>
              This project&rsquo;s starter template names the {fromTemplate.section.toLowerCase()}&rsquo;s{' '}
              {fromTemplate.names.length === 1 ? 'device' : 'devices'} {listText(fromTemplate.names)}.
            </span>
          </p>
          <div className="mx-actions">
            <button type="button" className="btn small" onClick={applyTemplateNames} disabled={!directions.code} data-mech-template-use>
              {fromTemplate.names.length === 1 ? 'Use this name' : 'Use these names'}
            </button>
          </div>
        </>
      )}

      <Datalist id={listId('motors')} names={motorList} />
      <Datalist id={listId('servos')} names={live?.servos ?? []} />
      <Datalist id={listId('digital')} names={live?.digital ?? []} />
      <Datalist id={listId('feed')} names={live ? [...live.motors, ...live.servos, ...live.crServos] : []} />

      {motorType && (
        <section className="mx-card" aria-labelledby={`${id}-motors`} data-mech-devices="motors">
          <h3 id={`${id}-motors`} className="mx-card-title">
            {roller ? 'Motors or continuous-rotation servos' : 'Motors'}
          </h3>
          <p className="mx-note">
            <span>
              {position
                ? `Mark the one motor whose encoder measures the ${label}. Other motors on the same ${label} are followers: they get the same power.`
                : `Mark the motor whose encoder is plugged in, if any. Followers get the same power as the first motor.`}{' '}
              The direction is a starting point; the Check step confirms it on the robot.
            </span>
          </p>
          {k.motors.length === 0 && <p className="mx-empty">No motors yet.</p>}
          <ul className="mx-motors">
            {k.motors.map((m, i) => (
              <li key={i} className="mx-motor" data-mech-motor={i}>
                <div className="mx-motor-fields">
                  <label className="mx-field mx-field-grow">
                    <span>{roller ? 'Motor or servo' : 'Motor'} {i + 1}</span>
                    <input
                      className="input small mono"
                      list={listId('motors')}
                      value={m.name}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(e) => editMotor(i, { name: e.target.value }, `motor-${i}-name`)}
                      onBlur={onEndGesture}
                    />
                  </label>
                  <label className="mx-field">
                    <span>Direction</span>
                    <select className="select small" value={m.direction} onChange={(e) => editMotor(i, { direction: e.target.value as MotorDirection })}>
                      <option value="FORWARD">Forward</option>
                      <option value="REVERSE">Reverse</option>
                    </select>
                  </label>
                  <label className="mx-check">
                    <input
                      type={position ? 'radio' : 'checkbox'}
                      name={position ? `${id}-encoder` : undefined}
                      checked={!!m.encoder}
                      onChange={(e) => setEncoder(i, position ? true : e.target.checked)}
                    />
                    <span>Encoder</span>
                  </label>
                  <label className="mx-check">
                    <input type="checkbox" checked={!!m.follower} onChange={(e) => editMotor(i, { follower: e.target.checked })} />
                    <span>Follower</span>
                  </label>
                  <button
                    type="button"
                    className="btn ghost small mx-remove"
                    onClick={() => removeMotor(i)}
                    aria-label={`Remove ${m.name || `motor ${i + 1}`}`}
                    title="Remove this motor"
                  >
                    <Icon name="trash" size={14} /> Remove
                  </button>
                </div>
                <Issues list={fieldIssues(`motors[${i}]`)} />
              </li>
            ))}
          </ul>
          <Issues list={fieldIssues('motors')} />
          <div className="mx-actions">
            <button type="button" className="btn small" onClick={addMotor} data-mech-add-motor>
              <Icon name="plus" size={14} /> {roller ? 'Add a motor or servo' : 'Add a motor'}
            </button>
          </div>
        </section>
      )}

      {k.type === 'servo' && (
        <section className="mx-card" aria-labelledby={`${id}-servo`}>
          <h3 id={`${id}-servo`} className="mx-card-title">
            Servo
          </h3>
          <label className="mx-field mx-field-name">
            <span>Servo name</span>
            <input
              className="input small mono"
              list={listId('servos')}
              value={k.servo ?? ''}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => onEdit({ servo: e.target.value || null }, 'servo')}
              onBlur={onEndGesture}
            />
          </label>
          <Issues list={fieldIssues('servo')} />
          <label className="mx-check" data-mech-feedback>
            <input
              type="checkbox"
              role="switch"
              checked={k.hasFeedback === true}
              aria-describedby={`${id}-feedback-note`}
              onChange={(e) => onEdit({ hasFeedback: e.target.checked })}
            />
            <span>Has position feedback</span>
          </label>
          <p id={`${id}-feedback-note`} className="mx-note">
            <span>
              {k.hasFeedback
                ? 'Its feedback wire reports where the servo really is, so the generated code checks the measured position against the target, like a turret.'
                : 'Turn this on for a servo with a fourth wire (analog position feedback) plugged into an analog port.'}
            </span>
          </p>
          {k.hasFeedback === true && (
            <label className="mx-field mx-field-name">
              <span>Feedback analog input</span>
              <input
                className="input small mono"
                value={k.feedbackInput ?? ''}
                spellCheck={false}
                autoComplete="off"
                data-mech-feedback-input
                onChange={(e) => onEdit({ feedbackInput: e.target.value || null }, 'feedbackInput')}
                onBlur={onEndGesture}
              />
            </label>
          )}
          <Issues list={fieldIssues('servoFeedback')} />
        </section>
      )}

      {position && (
        <section className="mx-card" aria-labelledby={`${id}-switch`}>
          <h3 id={`${id}-switch`} className="mx-card-title">
            Limit switch <span className="mx-optional">(optional)</span>
          </h3>
          <p className="mx-note">
            <span>A switch at one end lets the code find zero at every start. Without one, Kinetic uses stall homing.</span>
          </p>
          <div className="mx-form-grid">
            <label className="mx-field">
              <span>Switch name (digital device)</span>
              <input
                className="input small mono"
                list={listId('digital')}
                value={k.limitSwitch ?? ''}
                placeholder="None"
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => onEdit({ limitSwitch: e.target.value || null }, 'limitSwitch')}
                onBlur={onEndGesture}
              />
            </label>
            {k.limitSwitch && (
              <label className="mx-field">
                <span>It reads pressed at</span>
                <select
                  className="select small"
                  value={k.limitSwitchEnd ?? 'min'}
                  onChange={(e) => onEdit({ limitSwitchEnd: e.target.value === 'max' ? 'max' : 'min' })}
                >
                  <option value="min">The zero end ({k.type === 'lift' ? 'bottom' : 'start'})</option>
                  <option value="max">The far end ({k.type === 'lift' ? 'top' : 'end'})</option>
                </select>
              </label>
            )}
          </div>
          <Issues list={fieldIssues('limitSwitch')} />
        </section>
      )}

      {k.type === 'flywheel' && (
        <section className="mx-card" aria-labelledby={`${id}-feed`}>
          <h3 id={`${id}-feed`} className="mx-card-title">
            Feed device <span className="mx-optional">(optional)</span>
          </h3>
          <p className="mx-note">
            <span>The motor or servo that pushes game pieces into the {label}. Kinetic uses it to test several shots in a row.</span>
          </p>
          <label className="mx-field mx-field-name">
            <span>Feed device name</span>
            <input
              className="input small mono"
              list={listId('feed')}
              value={k.feed ?? ''}
              placeholder="None"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => onEdit({ feed: e.target.value || null }, 'feed')}
              onBlur={onEndGesture}
            />
          </label>
          <Issues list={fieldIssues('feed')} />
        </section>
      )}

      {motorType && <MotorModel name={name} kinetic={k} onEdit={onEdit} issues={fieldIssues('physics')} />}

      {footer && <div className="mx-actions mx-actions-end">{footer}</div>}
    </div>
  );
}

/** Drops false and undefined encoder and follower flags (the project file only stores true). */
function clean(m: MechMotor): MechMotor {
  const out: MechMotor = { ...m };
  if (!out.encoder) delete out.encoder;
  if (!out.follower) delete out.follower;
  return out;
}

function Datalist({ id, names }: { id: string; names: readonly string[] }) {
  return (
    <datalist id={id}>
      {[...new Set(names)].map((n) => (
        <option key={n} value={n} />
      ))}
    </datalist>
  );
}

/** A step's problems and warnings, each with a labeled icon (never color alone). */
export function Issues({ list }: { list: Issue[] }) {
  if (!list.length) return null;
  return (
    <ul className="mx-issues">
      {list.map((i, n) => (
        <li key={n} className={`mx-issue mx-issue-${i.level}`}>
          <span className="mx-issue-icon" role="img" aria-label={i.level === 'error' ? 'Problem:' : 'Warning:'}>
            <Icon name={i.level === 'error' ? 'stopSign' : 'alert'} size={14} />
          </span>
          <span>{i.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** Text tag for where a value came from (never color alone). */
export function ProvenanceTag({ source }: { source: Provenance | 'estimate' | null }) {
  if (!source) return null;
  const word = source === 'estimate' ? 'estimated' : source;
  return <span className={`mx-tag mx-tag-${word}`}>{word.charAt(0).toUpperCase() + word.slice(1)}</span>;
}

/**
 * A number field that may be empty (null), unless `required`.  The value is sent on Enter or when the field loses focus;
 * text that is not a usable number (empty when required, not positive when `positive`) puts the field back.
 */
function OptionalNumber({
  value,
  onChange,
  label,
  min,
  positive,
  required,
  step,
  suffix,
}: {
  value: number | null | undefined;
  onChange(v: number | null): void;
  label: string;
  min?: number;
  positive?: boolean;
  required?: boolean;
  step?: number;
  suffix?: ReactNode;
}) {
  const shown = value == null ? '' : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const t = text.trim();
    if (t === '') {
      if (required) setText(shown);
      else if (value != null) onChange(null);
      return;
    }
    const n = parseDecimal(t);
    if (!Number.isFinite(n) || (min != null && n < min) || (positive && n <= 0)) {
      setText(shown);
      return;
    }
    if (n !== value) onChange(n);
  };
  return (
    <label className="mx-field">
      <span>
        {label} {suffix}
      </span>
      <NumberBox
        className="input small mono"
        min={min}
        step={step}
        text={text}
        onText={setText}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
}

function MotorModel({
  name,
  kinetic,
  onEdit,
  issues,
}: {
  name: string;
  kinetic: KineticMechanism;
  onEdit(patch: Partial<KineticMechanism>, gesture?: string): void;
  issues: Issue[];
}) {
  const id = useId();
  const physics = kinetic.physics as PhysicsWithTyped;
  const picked = physics.motor ? CATALOG.motors.find((m) => m.id === physics.motor) ?? null : null;
  const other = !physics.motor && !!physics.motorOther;
  const value = physics.motor ?? (other ? OTHER : '');
  const setPhysics = (patch: Partial<PhysicsWithTyped>) => {
    const next: PhysicsWithTyped = { ...physics, ...patch };
    if (next.motorOther === undefined) delete next.motorOther;
    onEdit({ physics: next });
  };
  const pick = (v: string) => {
    if (v === OTHER) setPhysics({ motor: null, motorOther: physics.motorOther ?? { freeRpm: null, encoderCountsPerRev: null, source: 'typed' } });
    else setPhysics({ motor: v || null, motorOther: undefined });
  };
  const typed = physics.motorOther;
  const lift = kinetic.type === 'lift';

  return (
    <section className="mx-card" aria-labelledby={`${id}-model`} data-mech-devices="model">
      <h3 id={`${id}-model`} className="mx-card-title">
        Motor model <span className="mx-optional">(optional)</span>
      </h3>
      <p className="mx-note">
        <span>
          The motor and gearing let Kinetic estimate {name || 'the mechanism'}&rsquo;s top speed and check the tuned values. Pick it from
          the list, or choose Other to type the numbers.
        </span>
      </p>
      <div className="mx-form-grid">
        <label className="mx-field mx-field-wide">
          <span>Motor</span>
          <select className="select small" value={value} onChange={(e) => pick(e.target.value)} data-mech-motor-model>
            <option value="">Not chosen</option>
            {vendors().map(([vendor, motors]) => (
              <optgroup key={vendor} label={vendor}>
                {motors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.model}
                  </option>
                ))}
              </optgroup>
            ))}
            <option value={OTHER}>Other (type values)</option>
            {physics.motor && !picked && <option value={physics.motor}>{physics.motor} (not in this Kinetic&rsquo;s list)</option>}
          </select>
        </label>
        <label className="mx-field">
          <span>Motors on it</span>
          <input className="input small mono" value={String(physics.motorCount)} readOnly aria-readonly="true" title="Counted from the motor list" />
        </label>
      </div>

      {picked && (
        <dl className="mx-facts">
          <div>
            <dt>Free speed</dt>
            <dd>
              {fmt(picked.freeRpm, 0)} RPM <ProvenanceTag source={picked.provenance === 'datasheet' ? 'datasheet' : 'estimate'} />
            </dd>
          </div>
          <div>
            <dt>Stall torque</dt>
            <dd>
              {fmt(nmToKgCm(picked.stallTorqueNm), 1)} kg·cm <ProvenanceTag source={picked.provenance === 'datasheet' ? 'datasheet' : 'estimate'} />
            </dd>
          </div>
          <div>
            <dt>Encoder</dt>
            <dd>
              {fmt(picked.encoderCountsPerRev, 1)} ticks per output turn <ProvenanceTag source={picked.provenance === 'datasheet' ? 'datasheet' : 'estimate'} />
            </dd>
          </div>
        </dl>
      )}

      {other && typed && (
        <div className="mx-form-grid">
          <OptionalNumber
            label="Free speed (RPM)"
            min={0}
            positive
            value={typed.freeRpm}
            suffix={<ProvenanceTag source="typed" />}
            onChange={(v) => setPhysics({ motorOther: { ...typed, freeRpm: v } })}
          />
          <OptionalNumber
            label="Encoder ticks per output turn"
            min={0}
            positive
            value={typed.encoderCountsPerRev}
            suffix={<ProvenanceTag source="typed" />}
            onChange={(v) => setPhysics({ motorOther: { ...typed, encoderCountsPerRev: v } })}
          />
        </div>
      )}

      <div className="mx-form-grid">
        <OptionalNumber
          label={`Gearing after the motor (motor turns per ${lift ? 'spool' : 'output'} turn)`}
          min={0}
          positive
          required
          value={physics.gearing}
          onChange={(v) => {
            if (v != null) setPhysics({ gearing: v });
          }}
        />
        {lift && (
          <OptionalNumber
            label="Spool or pulley diameter (in)"
            min={0}
            positive
            value={physics.spoolDiameterIn ?? null}
            onChange={(v) => setPhysics({ spoolDiameterIn: v })}
          />
        )}
      </div>
      <Issues list={issues} />
    </section>
  );
}
