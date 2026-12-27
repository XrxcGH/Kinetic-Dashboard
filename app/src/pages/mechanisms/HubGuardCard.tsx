// The Save step's card for a flywheel or roller whose code already uses the hub's velocity control.
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../../components/icons';
import { useFocusAfterWork } from '../../lib/hooks';
import { ipcErrorText, native } from '../../lib/ipc';
import { listText, plural } from '../../lib/text';
import { javaNumber } from '../../mechanisms/java/javaText';
import { hubHitMessage, hubHitMotors, planHubConstants, type HubGuardHit, type HubPidfSaved } from '../../mechanisms/hubGuard';
import { addedLines, projectPath } from '../../mechanisms/ownership';
import { MECHANISM_TYPE_LABELS, type KineticMechanism } from '../../mechanisms/types';
import type { MaxSpeedResult } from '../../tuning/burst';
import { copyText, Line } from './saveParts';

/** The most hits the card lists (the rest are counted). */
const GUARD_SHOWN = 6;

/**
 * Two choices: save the measured values as constants for the hub's PIDF (a new file that never replaces one, after the
 * same robot read-back as the other writes), or save the Kinetic class anyway after a confirm checkbox (the Save step's
 * own buttons wait for it).
 */
export function HubGuardCard({
  name,
  kinetic,
  className,
  hits,
  scanning,
  choice,
  confirmed,
  onChoice,
  onConfirm,
  onRescan,
  projectDir,
  canWriteFiles,
  folder,
  maxSpeed,
  beforeWrite,
  onSaved,
}: {
  name: string;
  kinetic: KineticMechanism;
  className: string;
  hits: HubGuardHit[];
  scanning: boolean;
  choice: 'hub' | 'kinetic';
  confirmed: boolean;
  onChoice: (c: 'hub' | 'kinetic') => void;
  onConfirm: (v: boolean) => void;
  onRescan: () => void;
  projectDir: string | null;
  canWriteFiles: boolean;
  folder: string;
  maxSpeed: MaxSpeedResult | null;
  beforeWrite: () => Promise<boolean>;
  onSaved: (saved: HubPidfSaved, className: string) => Promise<void>;
}) {
  const id = useId();
  const motors = hubHitMotors(hits);
  const motorsText = listText(motors);
  const plan = planHubConstants(name, kinetic, folder, { maxSpeed, motors });
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  useFocusAfterWork(actions, !!busy, '[data-mech-guard-preview]');
  const type = MECHANISM_TYPE_LABELS[kinetic.type].toLowerCase();
  const more = hits.length - GUARD_SHOWN;

  // a different file (a new setup, folder, or Max speed run) makes the shown file and the result stale; saving the file
  // changes only the output, so the result stays
  const planKey = plan.ok ? `${plan.file}|${plan.text}` : plan.errors.join(' ');
  useEffect(() => {
    setShown(false);
    setDone(null);
    setError(null);
  }, [planKey]);

  async function create() {
    if (!projectDir || !plan.ok) return;
    if (!(await beforeWrite())) {
      setError('A value changed on the robot since Kinetic applied it. Pick which one to write under Read back from the robot, then create the file.');
      return;
    }
    setBusy('Creating the file…');
    setError(null);
    try {
      const res = await native.source.createFile(projectPath(projectDir, plan.file), plan.text);
      if (!res.created) {
        setError(`${plan.className}.java already exists in that folder. Kinetic never replaces a file: rename or delete yours, or copy the values instead.`);
        return;
      }
      setDone(`Created ${plan.file} (${addedLines(plan.text).length} lines). Your velocity code did not change: use the values from there.`);
      setShown(false);
      await onSaved({ file: plan.file, values: plan.values }, plan.className);
    } catch (e) {
      setError(`Could not create the file: ${ipcErrorText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mx-card mx-save-guard" aria-labelledby={`${id}-title`} data-mech-hub-guard>
      <h3 className="mx-card-title" id={`${id}-title`}>
        Your code already uses the hub&rsquo;s velocity control
      </h3>
      <ul className="mx-checks">
        {hits.slice(0, GUARD_SHOWN).map((h) => (
          <Line key={h.kind === 'code' ? `${h.motor}|${h.file}|${h.line}|${h.call}` : `${h.motor}|robot`} level="warn">
            <span className="mx-save-guard-hit">
              <span>{hubHitMessage(h, kinetic.type)}</span>
              {h.kind === 'code' && (
                <span className="mono mx-save-path" title={h.file}>
                  {h.text}
                </span>
              )}
            </span>
          </Line>
        ))}
        {more > 0 && <Line level="warn">{`${plural(more, 'more place')} in your code ${more === 1 ? 'does' : 'do'} the same.`}</Line>}
      </ul>
      <p className="mx-note">
        <Icon name="info" size={14} />
        <span>
          The hub&rsquo;s velocity loop and Kinetic&rsquo;s {type} class each set the motor&rsquo;s power, so they pull against each other. Pick one.
        </span>
      </p>

      <div className="mx-save-options" role="radiogroup" aria-label="What to save">
        <label className="mx-save-option">
          <input type="radio" name={`${id}-choice`} checked={choice === 'hub'} onChange={() => onChoice('hub')} data-mech-guard="hub" />
          <span className="mx-save-option-text">
            <span className="mx-save-option-label">
              Save the values for the hub&rsquo;s PIDF
              <span className="mx-tag">Recommended</span>
            </span>
            <span className="mx-save-option-hint">
              A small class, {plan.ok ? plan.className : 'HubPidf'}.java, with {plan.ok && plan.hub ? 'the hub’s F, P, I, and D starting values from Max speed, ' : ''}the named speeds in ticks per
              second, and Kinetic&rsquo;s measured gains with their units. Your velocity code stays as it is.
            </span>
          </span>
        </label>
        <label className="mx-save-option">
          <input type="radio" name={`${id}-choice`} checked={choice === 'kinetic'} onChange={() => onChoice('kinetic')} data-mech-guard="kinetic" />
          <span className="mx-save-option-text">
            <span className="mx-save-option-label">Save {className}.java anyway</span>
            <span className="mx-save-option-hint">
              Only if you take the hub&rsquo;s velocity control off {motorsText} first: no setVelocity, no velocity PIDF, and RUN_WITHOUT_ENCODER.
            </span>
          </span>
        </label>
      </div>

      {choice === 'kinetic' && (
        <label className="mx-check mx-save-guard-confirm">
          <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} data-mech-guard-confirm />
          <span>
            I will take the hub&rsquo;s velocity control off {motorsText} before I use {className}.
          </span>
        </label>
      )}

      {choice === 'hub' && (
        <div className="mx-save-guard-hub">
          {!plan.ok ? (
            <p className="mx-callout mx-callout-warn" role="status">
              <Icon name="alert" size={16} />
              <span>{plan.errors.join(' ')}</span>
            </p>
          ) : (
            <>
              <ul className="mx-checks">
                <Line level={plan.hub ? 'ok' : 'todo'}>
                  {plan.hub
                    ? `Hub PIDF starting values (hub units): F ${javaNumber(plan.values.HUB_F)}, P ${javaNumber(plan.values.HUB_P)}, I ${javaNumber(plan.values.HUB_I)}, D 0, from Max speed at ${javaNumber(plan.values.MAX_TICKS_PER_SECOND)} ticks/s.`
                    : 'No hub PIDF values yet: run Max speed in Tune (Flywheel tools) for the hub’s F and P starting values, then come back. Without it, the file has the speeds and gains only.'}
                </Line>
                {plan.speedsLeftOut && <Line level="warn">The named speeds are left out: set the ticks per unit in Devices to convert them to ticks per second.</Line>}
                <Line level="ok">Kinetic&rsquo;s gains go in as volts gains with their units, for reference. Kinetic does not convert them into the hub&rsquo;s units.</Line>
              </ul>
              {canWriteFiles && (
                <p className="mx-save-file">
                  <Icon name="file" size={14} />
                  <span className="mono mx-save-path">{plan.file}</span>
                </p>
              )}
              {shown && (
                <pre className="mx-save-code" tabIndex={0} aria-label={`${plan.className}.java`} data-mech-guard-code>
                  {plan.text}
                </pre>
              )}
              <div className="mx-actions" ref={actions}>
                {canWriteFiles && !shown && (
                  <button type="button" className="btn small" onClick={() => setShown(true)} disabled={!!busy} data-mech-guard-preview>
                    <Icon name="eye" size={14} /> Preview {plan.className}.java
                  </button>
                )}
                {canWriteFiles && shown && (
                  <button type="button" className="btn primary small" onClick={() => !busy && void create()} aria-disabled={!!busy || undefined} data-mech-guard-write>
                    <Icon name="file" size={14} /> Create {plan.className}.java
                  </button>
                )}
                <button type="button" className="btn small" onClick={() => void copyText(plan.text, `${plan.className}.java`)} disabled={!!busy}>
                  <Icon name="copy" size={14} /> Copy the values class
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {canWriteFiles && (
        <div className="mx-actions">
          <button type="button" className="btn ghost small" onClick={onRescan} disabled={scanning}>
            <Icon name="search" size={14} /> Read my code again
          </button>
        </div>
      )}
      {(busy || scanning) && (
        <p className="mx-note" role="status">
          <Icon name="clock" size={14} />
          <span>{busy ?? 'Reading your code…'}</span>
        </p>
      )}
      {done && (
        <p className="mx-note" role="status">
          <Icon name="check" size={14} />
          <span>{done}</span>
        </p>
      )}
      {error && (
        <p className="mx-note mx-note-err" role="alert">
          <Icon name="stopSign" size={14} />
          <span>{error}</span>
        </p>
      )}
    </section>
  );
}
