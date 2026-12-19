// Mechanisms wizard, step 1 (MECHANISM-TOOLS-SPEC §4.1, §4.2.1; item 7a plan A3b): the mechanism's name (a Java name:
// it becomes <Name>Mechanism.java), its type (lift, arm, turret, flywheel, roller, or servo positions), its units, and
// for lifts and arms whether gravity pulls on it.  Used for a new mechanism (a draft: Create adds it to the project),
// for a project mechanism the wizard has not set up yet (picking a type sets it up), and for a set-up one (changing the
// type clears what was measured for the old type, after a confirmation).  An arm or a servo can be mounted on another
// arm (a wrist, item 11 S46): the "Mounted on" picker lists the project's arms, read from the Auto Builder project.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import type { KMechanism } from '@shared/protocol';
import { useAutoBuilder } from '../../autobuilder/store';
import {
  GRAVITY_BY_TYPE,
  MECHANISM_TYPES,
  MECHANISM_TYPE_LABELS,
  UNIT_NAMES,
  canMountOnArm,
  isPositionType,
  type GravityKind,
  type KineticMechanism,
  type MechanismType,
  type MechanismUnits,
} from '../../mechanisms/types';
import { mechanismClassName } from '../../mechanisms/codegen';
import type { Issue } from '../../mechanisms/validate';
import { Icon } from '../../components/icons';
import { Issues } from './DevicesStep';

/** One sentence per type: what it is, in a student's words. */
export const TYPE_HINTS: Record<MechanismType, string> = {
  lift: 'Moves up and down, or slides out, on a string, belt, or chain. A vertical lift holds against gravity.',
  arm: 'Swings on a pivot. Gravity pulls hardest when the arm is level.',
  turret: 'Turns on a vertical axis between two end stops. Gravity does not pull on it.',
  flywheel: 'Spins up to a speed and holds it, for launching game pieces.',
  roller: 'Spins an intake, a conveyor, or a feeder at a set power or speed.',
  servo: 'A servo that moves between named positions, like a claw, a wrist, or a gate.',
};

/** Small line drawings, one per type (16 px grid, currentColor, decorative). */
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const TYPE_ICONS: Record<MechanismType, ReactNode> = {
  lift: (
    <>
      <path {...S} d="M4 14V2M12 14V2" />
      <rect {...S} x="5.5" y="6" width="5" height="3.2" rx="0.8" />
      <path {...S} d="M8 3v3" />
    </>
  ),
  arm: (
    <>
      <circle {...S} cx="4" cy="11.5" r="1.6" />
      <path {...S} d="M5.3 10.6l7.2-5.2" />
      <path {...S} d="M12.5 5.4l1.3 1.6M12.5 5.4l.4-1.9" />
      <path {...S} d="M2 14h5" />
    </>
  ),
  turret: (
    <>
      <ellipse {...S} cx="8" cy="11" rx="5.5" ry="2" />
      <path {...S} d="M8 11V5.5M8 5.5l4-2" />
      <path {...S} d="M3.6 6.2a5 5 0 0 1 2-2" />
    </>
  ),
  flywheel: (
    <>
      <circle {...S} cx="8" cy="8" r="5.6" />
      <circle {...S} cx="8" cy="8" r="1.3" />
      <path {...S} d="M8 2.4v2.2M8 11.4v2.2M2.4 8h2.2M11.4 8h2.2" />
    </>
  ),
  roller: (
    <>
      <rect {...S} x="2" y="5.5" width="12" height="5" rx="2.5" />
      <path {...S} d="M5 5.5v5M8 5.5v5M11 5.5v5" />
    </>
  ),
  servo: (
    <>
      <rect {...S} x="2.5" y="5" width="8" height="7" rx="1.2" />
      <circle {...S} cx="8" cy="6.8" r="1.2" />
      <path {...S} d="M8 6.8l5.5-3" />
    </>
  ),
};

export function TypeIcon({ type, size = 22 }: { type: MechanismType; size?: number }) {
  return (
    <svg className="mx-type-svg" width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false">
      {TYPE_ICONS[type]}
    </svg>
  );
}

/** Units a type may use (the library's KineticMechanismControl units), with the default first. */
const UNITS_BY_TYPE: Record<MechanismType, readonly MechanismUnits[]> = {
  lift: ['in', 'ticks'],
  arm: ['deg', 'rev', 'ticks'],
  turret: ['deg', 'rev', 'ticks'],
  flywheel: ['ticks', 'rev'],
  roller: ['ticks', 'rev'],
  servo: [],
};

const GRAVITY_TEXT: Partial<Record<MechanismType, Partial<Record<GravityKind, string>>>> = {
  lift: { STATIC: 'Vertical: gravity pulls it down', NONE: 'Horizontal slide: no gravity' },
  arm: { COSINE: 'Gravity pulls it down (most when level)', NONE: 'Counterbalanced or on a vertical axis: no gravity' },
};

export interface TypeStepProps {
  /** The name shown (a draft's text, or the mechanism's project name). */
  name: string;
  /** Why the name cannot be used, or null. */
  nameProblem: string | null;
  /** draft: every keystroke calls onName; rename: onName runs on Enter or when the field loses focus. */
  nameMode: 'draft' | 'rename';
  onName(name: string): void;
  /** The chosen type, or null before one is picked. */
  type: MechanismType | null;
  onType(type: MechanismType): void;
  /** The set-up mechanism, for units and gravity; null for a draft or a mechanism that is not set up yet. */
  kinetic: KineticMechanism | null;
  onEdit?(patch: Partial<KineticMechanism>): void;
  /** validateMechanism's issues about the units and gravity (shown under them). */
  issues?: Issue[];
  /** Buttons under the form (Create, Next). */
  footer?: ReactNode;
}

export function TypeStep({ name, nameProblem, nameMode, onName, type, onType, kinetic, onEdit, issues, footer }: TypeStepProps) {
  const id = useId();
  const [text, setText] = useState(name);
  // A rename that was refused (or done elsewhere) puts the field back to the real name.
  useEffect(() => setText(name), [name]);
  const commit = () => {
    if (nameMode === 'rename' && text !== name) onName(text.trim());
  };
  // "Mounted on" (item 11 S46): the project's other arms, read from the Auto Builder project as the page reads them
  const mechanisms = useAutoBuilder((s) => s.project.robot?.mechanisms);
  const arms = useMemo(
    () => (mechanisms ?? []).filter((m) => m.name !== name && isArmEntry(m)).map((m) => m.name),
    [mechanisms, name],
  );
  const mountedOn = kinetic && typeof kinetic.mountedOn === 'string' ? kinetic.mountedOn : '';
  // shown for an arm or a servo when the robot has another arm, and whenever a parent is set (so it can be cleared);
  // the 'type' problems go to it only while it shows, so none is ever hidden
  const showMount = !!kinetic && !!onEdit && (mountedOn !== '' || (canMountOnArm(kinetic.type) && arms.length > 0));
  const allIssues = issues ?? [];

  return (
    <div className="mx-step-body" data-mech-body="type">
      <div className="mx-body-head">
        <h2 className="mx-body-title">Type and name</h2>
        <p className="mx-body-hint">Pick what kind of mechanism this is and give it a name. The name becomes the Java class name, so it has no spaces.</p>
      </div>

      <section className="mx-card" aria-labelledby={`${id}-name`}>
        <h3 id={`${id}-name`} className="mx-card-title">
          Name
        </h3>
        <label className="mx-field mx-field-name">
          <span>Mechanism name</span>
          <input
            className="input small mono"
            value={text}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={nameProblem ? true : undefined}
            aria-describedby={`${id}-name-note`}
            data-mech-name
            onChange={(e) => {
              setText(e.target.value);
              if (nameMode === 'draft') onName(e.target.value);
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape' && nameMode === 'rename') setText(name);
            }}
          />
        </label>
        <p id={`${id}-name-note`} className={`mx-note${nameProblem ? ' mx-note-err' : ''}`}>
          {nameProblem ? (
            <>
              <Icon name="alert" size={14} />
              <span>{nameProblem}</span>
            </>
          ) : (
            <span>
              The setup code goes in <span className="mono">{mechanismClassName(name || 'Lift')}.java</span>. The Auto Builder shows the same
              name.
            </span>
          )}
        </p>
      </section>

      <fieldset className="mx-card mx-types">
        <legend className="mx-card-title">Mechanism type</legend>
        <div className="mx-type-list">
          {MECHANISM_TYPES.map((t) => {
            const on = type === t;
            return (
              <label key={t} className={`mx-type${on ? ' mx-type-on' : ''}`} data-mech-type={t}>
                <input type="radio" name={`${id}-type`} value={t} checked={on} onChange={() => onType(t)} />
                <span className="mx-type-icon">
                  <TypeIcon type={t} />
                </span>
                <span className="mx-type-text">
                  <span className="mx-type-label">{MECHANISM_TYPE_LABELS[t]}</span>
                  <span className="mx-type-hint">{TYPE_HINTS[t]}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {kinetic && onEdit && (
        <UnitsAndGravity kinetic={kinetic} onEdit={onEdit} issues={showMount ? allIssues.filter((i) => i.field !== 'type') : allIssues} />
      )}
      {kinetic && onEdit && showMount && (
        <MountedOn
          kinetic={kinetic}
          current={mountedOn}
          arms={canMountOnArm(kinetic.type) ? arms : []}
          onEdit={onEdit}
          issues={allIssues.filter((i) => i.field === 'type')}
        />
      )}

      {footer && <div className="mx-actions mx-actions-end">{footer}</div>}
    </div>
  );
}

function UnitsAndGravity({
  kinetic,
  onEdit,
  issues,
}: {
  kinetic: KineticMechanism;
  onEdit(patch: Partial<KineticMechanism>): void;
  issues: Issue[];
}) {
  const id = useId();
  const units = UNITS_BY_TYPE[kinetic.type];
  const gravities = GRAVITY_BY_TYPE[kinetic.type];
  const gravityText = GRAVITY_TEXT[kinetic.type];
  if (!units.length && gravities.length < 2) return null;
  const position = isPositionType(kinetic.type);
  return (
    <section className="mx-card" aria-labelledby={`${id}-units`}>
      <h3 id={`${id}-units`} className="mx-card-title">
        {gravities.length > 1 ? 'Units and gravity' : 'Units'}
      </h3>
      <div className="mx-form-grid">
        {units.length > 0 && (
          <label className="mx-field">
            <span>{position ? 'Positions in' : 'Speeds in'}</span>
            <select
              className="select small"
              value={kinetic.units}
              data-mech-units
              onChange={(e) => onEdit({ units: e.target.value as MechanismUnits })}
            >
              {/* a unit from a newer file stays selectable */}
              {(units.includes(kinetic.units) ? units : [kinetic.units, ...units]).map((u) => (
                <option key={u} value={u}>
                  {(position ? UNIT_NAMES[u] : `${UNIT_NAMES[u]} per second`).replace(/^./, (c) => c.toUpperCase())}
                </option>
              ))}
            </select>
          </label>
        )}
        {gravities.length > 1 && gravityText && (
          <label className="mx-field">
            <span>Gravity</span>
            <select
              className="select small"
              value={kinetic.gains.gravity}
              data-mech-gravity
              onChange={(e) => onEdit({ gains: { ...kinetic.gains, gravity: e.target.value as GravityKind } })}
            >
              {gravities.map((g) => (
                <option key={g} value={g}>
                  {gravityText[g] ?? g}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <p className="mx-note">
        <span>
          {position
            ? 'Changing the units clears the soft limits, setpoints, and tuned gains, because they are measured in the old units.'
            : 'Speeds and setpoints use these units.'}
        </span>
      </p>
      <Issues list={issues} />
    </section>
  );
}

const isArmEntry = (m: KMechanism): boolean => {
  const k = m.kinetic;
  return typeof k === 'object' && k !== null && (k as { type?: unknown }).type === 'arm';
};

/**
 * "Mounted on" for an arm or a servo (a wrist on an arm, item 11 S46): None or one of the project's other arms.  A parent
 * that is no longer an arm in the project (renamed, removed, or set on a type that cannot ride on an arm) stays
 * selectable, so the picker shows what the file says and None clears it.  Its problems come from validate with the field
 * 'type'.
 */
function MountedOn({
  kinetic,
  current,
  arms,
  onEdit,
  issues,
}: {
  kinetic: KineticMechanism;
  current: string;
  arms: readonly string[];
  onEdit(patch: Partial<KineticMechanism>): void;
  issues: Issue[];
}) {
  const id = useId();
  const options = current && !arms.includes(current) ? [...arms, current] : arms;
  return (
    <section className="mx-card" aria-labelledby={`${id}-mount`} data-mech-mount>
      <h3 id={`${id}-mount`} className="mx-card-title">
        Mounted on <span className="mx-optional">(optional)</span>
      </h3>
      <label className="mx-field mx-field-name">
        <span>The arm it rides on</span>
        <select
          className="select small"
          value={current}
          aria-describedby={`${id}-mount-note`}
          data-mech-mounted-on
          onChange={(e) => onEdit({ mountedOn: e.target.value || null })}
        >
          <option value="">None (on the robot)</option>
          {options.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      <p id={`${id}-mount-note`} className="mx-note">
        <span>
          {kinetic.type === 'arm'
            ? "For a wrist that rides on another arm. Gravity then uses its real angle (its own plus the arm's) every loop."
            : kinetic.type === 'servo'
              ? 'For a servo wrist that rides on an arm, so Kinetic knows which arm carries it.'
              : 'Only an arm or a servo rides on an arm. Pick None to clear it.'}
        </span>
      </p>
      <Issues list={issues} />
    </section>
  );
}
