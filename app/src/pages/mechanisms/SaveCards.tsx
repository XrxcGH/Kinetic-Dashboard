// The Save step's plain cards: each shows what the step worked out and reports a pick.
import { useId } from 'react';
import { Icon } from '../../components/icons';
import { listText } from '../../lib/text';
import { javaNumber } from '../../mechanisms/java/javaText';
import { hubHitMotors } from '../../mechanisms/hubGuard';
import { addedLines, defaultHoming, type CreatePlan, type ReadBack } from '../../mechanisms/ownership';
import { MECHANISM_TYPE_LABELS, isMotorType, isPositionType, type GainKey, type HomingKind, type KineticMechanism } from '../../mechanisms/types';
import type { Issue } from '../../mechanisms/validate';
import { Issues } from './DevicesStep';
import { fmtDate, Line } from './saveParts';
import type { useHubGuard } from './useHubGuard';

/** What must be done before a save, and what is worth a look. */
export function ReadyCard({ name, className, kinetic, issues, checkedThisSession, notRun, guard }: {
  name: string;
  className: string;
  kinetic: KineticMechanism;
  issues: Issue[];
  checkedThisSession: boolean;
  /** Named setpoints that did not run on the robot this session. */
  notRun: string[];
  guard: ReturnType<typeof useHubGuard>;
}) {
  const position = isPositionType(kinetic.type);
  const checkedEver = checkedThisSession || !!kinetic.checkedAt;
  const errors = issues.filter((i) => i.level === 'error');
  const untuned = gainsUntuned(kinetic);
  return (
    <section className="mx-card" aria-label="Ready to save">
      <h3 className="mx-card-title">Ready to save</h3>
      <ul className="mx-checks">
        <Line level={errors.length ? 'block' : 'ok'}>{errors.length ? `${errors.length === 1 ? 'One problem' : `${errors.length} problems`} to fix first (below).` : 'The setup is complete.'}</Line>
        {isMotorType(kinetic.type) && (
          <Line level={checkedThisSession ? 'ok' : checkedEver ? 'warn' : 'block'}>
            {checkedThisSession
              ? 'Motor directions were checked this session.'
              : checkedEver
                ? `Motor directions were checked ${fmtDate(kinetic.checkedAt)}, not this session. Run Check again if anything was rewired.`
                : 'Motor directions are not checked yet. Run Check first: the code uses the directions Check confirms.'}
          </Line>
        )}
        {kinetic.type !== 'servo' && (
          <Line level={untuned ? 'warn' : 'ok'}>
            {untuned
              ? `The gains are not tuned yet (all 0). The code can be written now, but ${name} will not move under its own control until you tune it and save again.`
              : `Gains: ${kinetic.gains.source === 'tuned' ? 'tuned on the robot' : kinetic.gains.source === 'typed' ? 'typed (tune them on the robot)' : 'measured (starting points)'}.`}
          </Line>
        )}
        <Line level={kinetic.setpoints.length === 0 || notRun.length ? 'warn' : 'ok'}>
          {kinetic.setpoints.length === 0
            ? `No named ${kinetic.type === 'servo' || position ? 'positions' : 'speeds'} yet. Add them in Tune; the class still works with goTo(value).`
            : notRun.length
              ? `Not run on the robot this session: ${listText(notRun)}.`
              : `Every named ${position || kinetic.type === 'servo' ? 'position' : 'speed'} ran on the robot this session.`}
        </Line>
        {guard.active && (
          <Line level={guard.blocks ? 'block' : 'warn'}>
            {`Your code already runs ${listText(hubHitMotors(guard.hits))} with the hub's velocity control. ${
              guard.blocks ? 'Pick what to save below.' : `You chose to save ${className}.java anyway.`
            }`}
          </Line>
        )}
      </ul>
      <Issues list={issues} />
    </section>
  );
}

/** The gains are still the defaults (all 0). */
export const gainsUntuned = (k: KineticMechanism) => k.type !== 'servo' && k.gains.source === 'default';

/** How a mechanism with positions finds zero. `homing`: the choice in force (picked, or the default). */
export function HomingCard({ kinetic, homing, onPick }: { kinetic: KineticMechanism; homing: HomingKind | null | undefined; onPick: (h: HomingKind) => void }) {
  const homingId = useId();
  return (
    <fieldset className="mx-card mx-save-homing">
      <legend className="mx-card-title">How it finds zero</legend>
      <div className="mx-save-options">
        {(['limitSwitch', 'stall', 'zeroHere'] as HomingKind[]).map((h) => {
          const disabled = h === 'limitSwitch' && !kinetic.limitSwitch;
          const rec = defaultHoming(kinetic) === h;
          return (
            <label key={h} className={`mx-save-option${disabled ? ' mx-save-option-off' : ''}`}>
              <input
                type="radio"
                name={`${homingId}-homing`}
                checked={homing === h}
                disabled={disabled}
                onChange={() => onPick(h)}
                data-mech-homing={h}
              />
              <span className="mx-save-option-text">
                <span className="mx-save-option-label">
                  {h === 'limitSwitch' ? `Limit switch${kinetic.limitSwitch ? ` (${kinetic.limitSwitch})` : ''}` : h === 'stall' ? 'Stall homing' : 'Zero here'}
                  {rec && <span className="mx-tag">{h === 'limitSwitch' ? 'Default' : 'Recommended'}</span>}
                </span>
                <span className="mx-save-option-hint">
                  {h === 'limitSwitch'
                    ? kinetic.limitSwitch
                      ? 'At each start it moves slowly until the switch reads pressed.'
                      : 'Needs a limit switch. Add one in Devices.'
                    : h === 'stall'
                      ? 'At each start it moves slowly toward its end stop until the encoder stops.'
                      : 'Trusts that it rests on its end stop every time the robot starts. If it does not, every position is off.'}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {homing === 'zeroHere' && (
        <p className="mx-callout mx-callout-warn">
          <Icon name="alert" size={16} />
          <span>Zero here is only safe when the {MECHANISM_TYPE_LABELS[kinetic.type].toLowerCase()} always starts on its end stop. Stall homing or a limit switch finds zero on its own.</span>
        </p>
      )}
    </fieldset>
  );
}

/** The starter template's section (path A), or a class of its own (path B). */
export function SavePathCard({ section, path, className, update, onPick }: {
  section: string;
  path: 'A' | 'B';
  className: string;
  /** Kinetic wrote the class before. */
  update: boolean;
  onPick: (path: 'A' | 'B') => void;
}) {
  const id = useId();
  return (
    <fieldset className="mx-card mx-save-homing" data-mech-path-choice>
      <legend className="mx-card-title">Where Kinetic saves it</legend>
      <div className="mx-save-options">
        <label className="mx-save-option">
          <input type="radio" name={`${id}-path`} checked={path === 'A'} onChange={() => onPick('A')} data-mech-path="A" />
          <span className="mx-save-option-text">
            <span className="mx-save-option-label">
              Starter template
              <span className="mx-tag">Recommended</span>
            </span>
            <span className="mx-save-option-hint">Values go into RobotConstants.Mechanisms.{section}, in place.</span>
          </span>
        </label>
        <label className="mx-save-option">
          <input type="radio" name={`${id}-path`} checked={path === 'B'} onChange={() => onPick('B')} data-mech-path="B" />
          <span className="mx-save-option-text">
            <span className="mx-save-option-label">{update ? `${className}.java` : `A new class, ${className}.java`}</span>
            <span className="mx-save-option-hint">{update ? 'The class Kinetic wrote before, with every value inside.' : 'Its own class with every value inside, as in any project.'}</span>
          </span>
        </label>
      </div>
    </fieldset>
  );
}

/** An applied gain, as read back from the robot before a write. */
export interface ReadBackRow {
  gain: GainKey;
  applied: number;
  readBack: number | null;
  decision: ReadBack;
  /** The value the student picked to write when the robot's value changed. */
  picked?: number;
}

/** `onPick`: the value to write for a gain that changed on the robot (now `robot`). */
export function ReadBackCard({ rows, onPick }: { rows: ReadBackRow[]; onPick: (gain: GainKey, robot: number, value: number) => void }) {
  return (
    <section className="mx-card" aria-label="Values applied on the robot">
      <h3 className="mx-card-title">Read back from the robot</h3>
      <ul className="mx-checks">
        {rows.map((r) => (
          <Line key={r.gain} level={r.decision === 'same' ? 'ok' : r.decision === 'changed' ? 'block' : 'warn'}>
            {r.picked !== undefined
              ? `${r.gain}: Kinetic writes ${javaNumber(r.picked)}, the value you picked (the robot has ${javaNumber(r.readBack as number)}).`
              : r.decision === 'same'
              ? `${r.gain} on the robot is ${javaNumber(r.readBack ?? r.applied)}, as Kinetic applied it.`
              : r.decision === 'unread'
                ? `${r.gain} could not be read back (the robot is not ready for tests). Kinetic writes the value it applied, ${javaNumber(r.applied)}.`
                : `${r.gain} changed on the robot: it is ${javaNumber(r.readBack as number)} now; Kinetic applied ${javaNumber(r.applied)}. Pick one to write.`}
            {r.decision === 'changed' && (
              <span className="mx-actions mx-save-pick">
                <button type="button" className="btn small" onClick={() => onPick(r.gain, r.readBack as number, r.readBack as number)}>
                  Use the robot&rsquo;s {javaNumber(r.readBack as number)}
                </button>
                <button type="button" className="btn small" onClick={() => onPick(r.gain, r.readBack as number, r.applied)}>
                  Use Kinetic&rsquo;s {javaNumber(r.applied)}
                </button>
              </span>
            )}
          </Line>
        ))}
      </ul>
    </section>
  );
}

export interface CreatePreviewData {
  kind: 'create';
  plan: Extract<CreatePlan, { ok: true }>;
  /** The file's full path. */
  abs: string;
  /** A file is already there. */
  exists: boolean;
}

/** The first save's preview: the whole new file, or that one is already there. */
export function CreatePreview({ preview, busy, onAdopt }: { preview: CreatePreviewData; busy: boolean; onAdopt: (file: string) => void }) {
  return (
    <section className="mx-card" aria-label="New file">
      <h3 className="mx-card-title">New file: {preview.plan.className}.java</h3>
      {preview.exists ? (
        <>
          <p className="mx-callout mx-callout-warn" role="status">
            <Icon name="alert" size={16} />
            <span>{preview.plan.file} already exists. Kinetic never replaces a file. Pick another folder, or update the values in that file instead.</span>
          </p>
          <div className="mx-actions">
            <button type="button" className="btn small" onClick={() => onAdopt(preview.plan.file)} disabled={busy}>
              <Icon name="pencil" size={14} /> Update the values in that file
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mx-note">
            <Icon name="plus" size={14} />
            <span>
              {addedLines(preview.plan.text).length} new lines in package {preview.plan.packageName}. Nothing else in your project changes.
            </span>
          </p>
          <pre className="mx-save-code" tabIndex={0} aria-label={`${preview.plan.className}.java`}>
            {preview.plan.text}
          </pre>
        </>
      )}
    </section>
  );
}

export interface WrittenResult {
  lines: string[];
  /** Values the student types in by hand. */
  manual: { constant: string; text: string }[];
  backups: string[];
}

export function WrittenCard({ result }: { result: WrittenResult }) {
  return (
    <section className="mx-card" aria-label="What was written" role="status">
      <h3 className="mx-card-title">Written</h3>
      <ul className="mx-checks">
        {result.lines.map((l) => (
          <Line key={l} level="ok">
            {l}
          </Line>
        ))}
        {result.backups.map((b) => (
          <Line key={b} level="ok">
            A copy of the file before the change is in <span className="mono mx-save-path">{b}</span>.
          </Line>
        ))}
        {result.manual.map((x) => (
          <Line key={x.constant} level="warn">
            {x.constant} needs you: type <span className="mono mx-save-path">{x.text}</span>
          </Line>
        ))}
      </ul>
    </section>
  );
}
