// The end of the Save step: the checklist (applied, written, deployed) and how to try the mechanism.
import { create } from 'zustand';
import { Icon } from '../../components/icons';
import { navigate } from '../../lib/nav';
import { listText } from '../../lib/text';
import { javaNumber, mechanismClassName } from '../../mechanisms/java/javaText';
import { hubPidfSavedOf } from '../../mechanisms/hubGuard';
import { classOfFile } from '../../mechanisms/ownership';
import { pathASavedOf, pathASetpointsWritten, templateCall } from '../../mechanisms/templateWriter';
import type { GainKey, KineticMechanism } from '../../mechanisms/types';
import { pathCSavedOf } from './PathCCard';
import { fmtDate, LEVEL_WORD, Line } from './saveParts';

/** This app session's Save-step flags per mechanism: "I deployed it", and the gains that were applied when it was saved. */
export const useSaveSession = create<{ deployed: Record<string, boolean>; appliedAtSave: Record<string, GainKey[]> }>(() => ({
  deployed: {},
  appliedAtSave: {},
}));

export function AfterSave({
  name,
  kinetic,
  applied,
  appliedAtSave,
  deployed,
  connected,
  units,
  untuned,
}: {
  name: string;
  kinetic: KineticMechanism;
  applied: GainKey[];
  appliedAtSave: GainKey[];
  deployed: boolean;
  connected: boolean;
  units: string;
  untuned: boolean;
}) {
  const written = !!kinetic.output?.file && !!kinetic.savedAt;
  const cls = kinetic.output?.file ? classOfFile(kinetic.output.file) : mechanismClassName(name);
  // path C wrote values into the team's own file: a Written line and the deploy box, but no Try it (not Kinetic's class)
  const pathCFile = written ? undefined : pathCSavedOf(kinetic.output).file;
  // the hub PIDF values file of the hub velocity guard: a Written line too, and no Try it (the team's own code runs it)
  const hubFile = written ? undefined : hubPidfSavedOf(kinetic.output)?.file;
  // path A wrote values into the starter template's RobotConstants: a Written line, and a Try it with the template's calls
  const pathA = written ? null : pathASavedOf(kinetic.output);
  const pathAFile = pathA?.file;
  const wroteValues = (!!pathCFile || !!hubFile || !!pathAFile) && !!kinetic.savedAt;
  const anyWritten = written || wroteValues;
  const baseName = (f: string) => f.split('/').pop() ?? f;
  const writtenWhat = written
    ? `${cls}.java`
    : listText([
        ...(pathAFile ? [`the values in ${baseName(pathAFile)}`] : []),
        ...(pathCFile ? [`the values in ${baseName(pathCFile)}`] : []),
        ...(hubFile ? [`the hub PIDF values in ${baseName(hubFile)}`] : []),
      ]);
  const servo = kinetic.type === 'servo';
  const changedSince = anyWritten && !!kinetic.editedAt && Date.parse(kinetic.editedAt) > Date.parse(kinetic.savedAt as string);
  // the named targets path A wrote (a template member); the rest were lines to paste
  const tplWritten = pathA && !!kinetic.savedAt ? pathASetpointsWritten(pathA) : [];
  const tplTargets = kinetic.setpoints.filter((s) => tplWritten.includes(s.name));
  return (
    <>
      <section className="mx-card" aria-label="Save checklist">
        <h3 className="mx-card-title">Checklist</h3>
        <ul className="mx-checks">
          <Line level={applied.length ? 'warn' : appliedAtSave.length ? 'ok' : 'todo'}>
            <strong>Applied on robot:</strong>{' '}
            {applied.length ? (
              <>
                {listText(applied)} applied live this session <span className="badge warn">Not saved</span>
              </>
            ) : appliedAtSave.length ? (
              `${listText(appliedAtSave)} ${appliedAtSave.length === 1 ? 'was' : 'were'} applied live, then saved.`
            ) : (
              // Use these values and the fits change the setup's gains, which the Tune step sends to the robot without a
              // live row (TuneStep useLoadedGains): say only what this line can know, the live rows.
              'No gain was changed in a live gain row this session. Gains set with Use these values or a fit go to the robot while the Tune step is open with Mechanism Tuning running, and Save writes them to your code.'
            )}
          </Line>
          <Line level={anyWritten ? (changedSince ? 'warn' : 'ok') : 'todo'}>
            <strong>Written:</strong>{' '}
            {anyWritten
              ? `${writtenWhat}, ${fmtDate(kinetic.savedAt)}${changedSince ? '. The setup changed since: save again to write it.' : '.'}`
              : 'not yet.'}
          </Line>
          <li className={`mx-check-line mx-save-deploy-line mx-save-${deployed ? 'ok' : 'todo'}`}>
            <span className="mx-save-line-icon" role="img" aria-label={deployed ? LEVEL_WORD.ok : LEVEL_WORD.todo}>
              <Icon name={deployed ? 'check' : 'clock'} size={14} />
            </span>
            <span className="mx-save-deploy">
              <label className="mx-check">
                <input
                  type="checkbox"
                  checked={deployed}
                  disabled={!anyWritten}
                  onChange={(e) => useSaveSession.setState((s) => ({ deployed: { ...s.deployed, [name]: e.target.checked } }))}
                />
                <span>
                  <strong>Deployed:</strong> I built and deployed the code to the robot
                </span>
              </label>
              <button type="button" className="btn small" onClick={() => navigate('code')} title="Code & Deploy: build the project and install it on the robot">
                <Icon name="rocket" size={14} /> Open Code &amp; Deploy
              </button>
            </span>
          </li>
        </ul>
      </section>

      {written && (
        <section className="mx-card mx-save-try" aria-label="Try it">
          <h3 className="mx-card-title">Try it</h3>
          {untuned && (
            <p className="mx-callout mx-callout-warn">
              <Icon name="alert" size={16} />
              <span>The gains in the code are still 0, so {name} will not move to its targets yet. Tune it, save again, and deploy, then try it.</span>
            </p>
          )}
          <p className="mx-body-hint">
            {deployed ? 'Run' : 'After you deploy, run'} an OpMode of yours that makes a new {cls}(), calls its init(hardwareMap) once
            {servo ? '' : ' and its update() every loop'}, then sends it to each named {servo ? 'position' : 'target'} below with goTo(...). Watch the Live
            card{connected ? '' : ' (connect to the robot first)'}: it should {servo ? 'move to' : 'settle at'} each one.
          </p>
          {kinetic.setpoints.length ? (
            <ul className="mx-save-targets">
              {kinetic.setpoints.map((s) => (
                <li key={s.name}>
                  <span className="mono">goTo({cls}.Setpoint.{s.name})</span>
                  <span className="mx-save-target-value">
                    {javaNumber(s.value)} {units}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mx-note">
              <Icon name="info" size={14} />
              <span>No named targets yet: try goTo(value) with a value inside the soft limits, or add named targets in Tune and save again.</span>
            </p>
          )}
        </section>
      )}

      {pathA && !!kinetic.savedAt && (
        <section className="mx-card mx-save-try" aria-label="Try it">
          <h3 className="mx-card-title">Try it</h3>
          {untuned && (
            <p className="mx-callout mx-callout-warn">
              <Icon name="alert" size={16} />
              <span>The gains are not tuned yet, so {name} keeps the starter template's gains. Tune it, save again, and deploy, then try it.</span>
            </p>
          )}
          <p className="mx-body-hint">
            {deployed ? 'Run' : 'After you deploy, run'} the starter template's TeleOp with {pathA.section} turned on (ENABLED = true). Superstructure sends it to its
            named targets; your own code calls them as below. Watch the Live card{connected ? '' : ' (connect to the robot first)'}: it should{' '}
            {servo ? 'move to' : 'settle at'} each one.
          </p>
          {tplTargets.length > 0 && (
            <ul className="mx-save-targets">
              {tplTargets.map((s) => (
                <li key={s.name}>
                  <span className="mono">{templateCall(pathA.section, s.name)}</span>
                  <span className="mx-save-target-value">
                    {javaNumber(s.value)} {units}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
