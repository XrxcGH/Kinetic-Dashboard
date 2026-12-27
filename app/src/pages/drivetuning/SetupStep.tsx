// Drive Tuning, step 1: Setup.  Kinetic reads the project folder from
// Code & Deploy, detects the drive library with its evidence, and shows what the team's code holds for each value it can
// tune (file and line).  The student checks the drive, the localizer, the hardware names (against the robot's
// configuration), the hub firmware, and the IMU orientation, then reads the safety card.  Works without a project folder
// (a plain browser, or a team that only measures): the library is then picked by hand.
//
// One screen: the detected library is picked already (one line per library, the evidence under
// More), "How much clear floor ahead?" sets the lane distance of every test once (setupModel.ts laneDistanceFor), only
// the names that need a fix show (the full list and the four Direction dropdowns sit under More, since the Directions
// test finds them), and "Next: Run tests" stays at the bottom of the view.  With a detected project that is at most five
// decisions: the library, the clear floor, any names to fix, the Practice stop, and Next.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { DriveLocalizerKind, HubFacing } from '@shared/protocol';
import { isElectron } from '../../lib/ipc';
import { chooseProjectDir, useProjectDir } from '../../lib/appSettings';
import { hubFirmwareStatus, type HubFirmwareStatus } from '../../robot/hubs';
import { Rhc2Handoff } from '../../components/diag/Rhc2Handoff';
import { firmwareWarnings } from '../../components/diag/diagSample';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { PathText } from '../../components/pageKit';
import { Seg } from '../../components/pickers';
import { errorText, listText, plural } from '../../lib/text';
import { APPLIES_SHORT, factoryProblem, followerFactory, isProjectJson, TEAM_FOLLOWER_PROFILES, targetKey, valueText } from './applyModel';
import { notify } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { testSession, useTestSession } from '../../robot/testSession';
import { pedro2Map, PROFILES, type Pedro2Mode } from '../../tuning/drive/profiles';
import type { DetectResult } from '../../tuning/drive/detect';
import { CornerDiagram } from './CornerDiagram';
import { derivedCodeNote, initialSetup, localizerUsesImu, previewCode, readProject, resolvedTargets, useDevices } from './driveData';
import { useSetupResolution } from '../../lib/useSetupResolution';
import { TEMPLATE_SELECTORS } from '../../lib/templateSetup';
import { drivePage, useDrivePage } from './pageStore';
import type { DriveGate } from './pageState';
import { profileLabel, profileSwitchLosses } from './ProfilePicker';
import { kineticFollower, type ProfileId } from '../../tuning/drive/targetMap';
import { SafetyCard } from './SafetyCard';
import {
  CLEAR_FLOOR_CHOICES,
  CORNER_LABELS,
  CORNERS,
  FACING_WORDS,
  fillNames,
  hardwareCheck,
  HUB_FACINGS,
  imuOrientationProblem,
  LOCALIZER_JOBS,
  LOCALIZER_KINDS,
  LOCALIZER_LABELS,
  massKgFromProject,
  massKgValue,
  massProblem,
  namesToFix,
  PEDRO2_MODE_LABELS,
  PEDRO2_MODES,
  TANK_LABELS,
  type Corner,
  type DriveSetup,
  type NameCheck,
} from './setupModel';

const CHECK_ICON: Record<NameCheck['status'], string> = {
  ok: LINE_ICONS.check,
  unknown: LINE_ICONS.info,
  empty: LINE_ICONS.warn,
  missing: LINE_ICONS.warn,
  wrongType: LINE_ICONS.warn,
  duplicate: LINE_ICONS.warn,
};
const CHECK_LEVEL: Record<NameCheck['status'], string> = { ok: 'ok', unknown: 'unknown', empty: 'warn', missing: 'block', wrongType: 'block', duplicate: 'block' };

/** "Next: Run tests" stays at the bottom of the view while the step scrolls (SOLO §4.3).  A sticky box stops at the page's
 *  padding, so the offset takes it back: nothing shows under the bar. */
const STICKY_NEXT: CSSProperties = {
  position: 'sticky',
  bottom: 'calc(-1 * var(--page-pad))',
  zIndex: 2,
  padding: 'var(--space-2) 0',
  background: 'var(--panel)',
  borderTop: '1px solid var(--border)',
};

export function SetupStep({ gate, batteryV, testActive }: { gate: DriveGate; batteryV: number | undefined; testActive: boolean }) {
  const profile = useDrivePage((s) => s.profile);
  const project = useDrivePage((s) => s.project);
  const setup = useDrivePage((s) => s.setup);
  const safetyChecked = useDrivePage((s) => s.safetyChecked);
  const codeValues = useDrivePage((s) => s.codeValues);
  const codeWhere = useDrivePage((s) => s.codeWhere);
  const devices = useDevices();
  const [dir] = useProjectDir();
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // The full name list is open under More: the names that need a fix are then edited there, not twice.
  const [namesOpen, setNamesOpen] = useState(false);
  const formId = useId();
  // A starter template whose Localizer.TYPE is `auto`: the robot's configuration decides, so say what was used.
  const published = useSetupResolution(project?.dir);
  const reported = published?.[TEMPLATE_SELECTORS.localizer];
  const autoNote =
    profile === 'template' && project?.templateLocalizer === 'auto'
      ? typeof reported === 'string' && (LOCALIZER_KINDS as readonly string[]).includes(reported)
        ? `Your template leaves the localizer to the robot, which reported ${LOCALIZER_LABELS[reported as DriveLocalizerKind]}.`
        : "Your template leaves the localizer to the robot, which has not reported its choice yet. Pick the one it uses."
      : null;

  // A setup to edit from the start; names fill in from the robot's configuration when it arrives.  A setup made before
  // the configuration arrived is made again from it (the localizer too: a Pinpoint on the robot), unless it was edited.
  const madeBlind = useRef<DriveSetup | null>(null);
  useEffect(() => {
    const s = useDrivePage.getState();
    if (!s.setup) {
      const init = initialSetup(s.project, devices);
      madeBlind.current = devices?.length ? null : init;
      useDrivePage.setState({ setup: init });
    } else if (devices?.length) {
      const blind = madeBlind.current === s.setup;
      madeBlind.current = null;
      if (blind) {
        useDrivePage.setState({ setup: initialSetup(s.project, devices) });
        return;
      }
      const filled = fillNames(s.setup, devices);
      if (JSON.stringify(filled) !== JSON.stringify(s.setup)) useDrivePage.setState({ setup: filled });
    }
  }, [devices]);

  const read = async (folder: string) => {
    setReading(true);
    setReadError(null);
    try {
      const r = await readProject(folder);
      const s = useDrivePage.getState();
      const nextSetup = initialSetup(r, devices);
      useDrivePage.setState({ project: r, setup: nextSetup });
      if (!s.profile || s.project?.dir !== folder) drivePage.chooseProfile(r.detect.profile, testActive);
      const p = useDrivePage.getState().profile;
      const { targets } = resolvedTargets(p, nextSetup, r);
      const prev = await previewCode(folder, targets, r.projectJson);
      useDrivePage.setState({ codeValues: prev.values, codeWhere: prev.where });
    } catch (e) {
      setReadError(errorText(e));
    } finally {
      setReading(false);
    }
  };

  // A pick by hand clears the old library's results and apply log (pageStore PROFILE_WORK): ask first when there is
  // any.  The radio stays on the old library until the answer (it is controlled by the store).  The automatic choice in
  // read() above does not ask: it runs only before a library is chosen or for another project folder.
  const pickProfile = async (id: ProfileId) => {
    const s = useDrivePage.getState();
    if (s.profile === id) return;
    const losses = profileSwitchLosses(s);
    if (losses.length > 0) {
      const ok = await askConfirm({
        title: 'Switch the drive library?',
        message: (
          <>
            <p>
              Switching from {profileLabel(s.profile)} to {profileLabel(id)} clears this session's work for the old library:
            </p>
            <ul>
              {losses.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <p>Values already saved in your code stay there.</p>
          </>
        ),
        okLabel: 'Switch and clear',
        danger: true,
        focusCancel: true,
      });
      if (!ok) return;
    }
    drivePage.chooseProfile(id, testActive);
  };

  // Read the project once when the page opens with a folder set (desktop app).
  useEffect(() => {
    if (isElectron && dir && !useDrivePage.getState().project) void read(dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir]);

  // Another drive library, drive, or localizer has other targets: read what the code holds for them again, so "What your
  // code holds now" and the Before columns do not keep the old profile's values (or show "not found") until Read again.
  const drive = setup?.drive;
  const localizer = setup?.localizer;
  const pedro2Mode = setup?.pedro2Mode;
  useEffect(() => {
    const s = useDrivePage.getState();
    if (!isElectron || !s.project || !s.profile) return;
    let alive = true;
    const { targets: list } = resolvedTargets(s.profile, s.setup, s.project);
    previewCode(s.project.dir, list, s.project.projectJson).then(
      (prev) => alive && useDrivePage.setState({ codeValues: prev.values, codeWhere: prev.where }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [profile, drive, localizer, pedro2Mode]);

  const targets = useMemo(() => resolvedTargets(profile, setup, project), [profile, setup, project]);
  const checks = useMemo(() => (setup ? hardwareCheck(setup, devices) : []), [setup, devices]);
  // A name the student edits here stays in view after it is fixed, so the field never vanishes while they type.
  const [editedNames, setEditedNames] = useState<string[]>([]);
  const markEdited = (label: string) => setEditedNames((l) => (l.includes(label) ? l : [...l, label]));
  const fix = useMemo(() => {
    const need = namesToFix(checks);
    return checks.filter((c) => need.includes(c) || editedNames.includes(c.label));
  }, [checks, editedNames]);
  const firmware = useMemo(() => (devices ? hubFirmwareStatus(devices) : null), [devices]);
  const motorNames = useMemo(() => (devices ?? []).filter((d) => d.type === 'DcMotor').map((d) => d.name), [devices]);
  // The team's follower (rr1, Pedro 2.x, Pedro 3): the factory testRebuild builds it with, suggested from the code.
  const guess = useMemo(() => followerFactory(profile, setup?.drive ?? 'mecanum', targets.targets, project?.detect.anchors), [profile, setup?.drive, targets, project]);
  const rebuilding = useTestSession((s) => s.rebuilding);
  const [building, setBuilding] = useState(false);

  if (!setup) return null;
  const edit = (patch: Partial<DriveSetup>) => {
    const next = { ...setup, ...patch };
    useDrivePage.setState({ setup: next });
  };
  const editMotor = (c: Corner, patch: Partial<DriveSetup['motors'][Corner]>) => edit({ motors: { ...setup.motors, [c]: { ...setup.motors[c], ...patch } } });
  const labels = setup.drive === 'tank' ? TANK_LABELS : CORNER_LABELS;
  const imuProblem = imuOrientationProblem(setup.imu.logo, setup.imu.usb);
  const shown = showAll ? targets.targets : targets.targets.slice(0, 8);
  const files = [...new Set(targets.targets.filter((t) => !t.readOnly).map((t) => (isProjectJson(t) ? 'kinetic.project.json (through the Auto Builder)' : t.file.split('/').slice(-1)[0])))];
  // Pedro Pathing 2.x: the robot mass in kilograms (FollowerConstants.mass), typed here and handed to Apply on Next.
  const pedro2 = profile === 'pedro2';
  const massError = pedro2 ? massProblem(setup.massKg) : null;
  const canContinue = !!profile && safetyChecked && !imuProblem && !massError;
  const handOverMass = () => {
    if (!pedro2) return;
    const target = pedro2Map.targets.find((t) => t.id === 'FollowerConstants.mass');
    if (!target) return;
    const key = targetKey(target);
    const kg = massKgValue(setup.massKg);
    if (kg == null) {
      drivePage.dropAccepted(key, testActive);
      return;
    }
    drivePage.acceptTyped([{ key, label: target.label ?? 'Robot mass', value: kg, units: 'kg', test: 'DIRECTIONS', variant: 'default', estimator: 'Typed on Setup', source: 'Setup' }], testActive);
  };

  /** The name field for one hardware check's label (the same words hardwareCheck uses). */
  const nameField = (label: string): ReactNode => {
    const corner = CORNERS.find((c) => `${labels[c]} motor` === label);
    if (corner) {
      return (
        <label key={label} className="dt-field">
          <span>{label}</span>
          <input className="input small" list={`${formId}-motors`} value={setup.motors[corner].name} onChange={(e) => editMotor(corner, { name: e.target.value })} spellCheck={false} />
        </label>
      );
    }
    const job = LOCALIZER_JOBS[setup.localizer].find((j) => j.label === label);
    if (job) {
      return (
        <label key={label} className="dt-field">
          <span>{job.label}</span>
          <input
            className="input small"
            list={job.device === 'motor' ? `${formId}-motors` : undefined}
            value={setup.locNames[job.job] ?? ''}
            onChange={(e) => edit({ locNames: { ...setup.locNames, [job.job]: e.target.value } })}
            spellCheck={false}
          />
        </label>
      );
    }
    if (label === 'Localizer factory') {
      return (
        <label key={label} className="dt-field">
          <span>Localizer factory (package.Class#method)</span>
          <input className="input small mono" value={setup.factory} onChange={(e) => edit({ factory: e.target.value })} spellCheck={false} />
        </label>
      );
    }
    return (
      <label key={label} className="dt-field">
        <span>IMU</span>
        <input className="input small" value={setup.imu.name} onChange={(e) => edit({ imu: { ...setup.imu, name: e.target.value } })} spellCheck={false} />
      </label>
    );
  };
  const facingField = (which: 'logo' | 'usb') => (
    <label className="dt-field dt-field-dir">
      <span>{which === 'logo' ? 'Logo faces' : 'USB faces'}</span>
      <select className="select small" value={setup.imu[which]} onChange={(e) => edit({ imu: { ...setup.imu, [which]: e.target.value as HubFacing } })}>
        {HUB_FACINGS.map((f) => (
          <option key={f} value={f}>
            {FACING_WORDS[f]}
          </option>
        ))}
      </select>
    </label>
  );
  const imuNote = imuProblem && (
    <p className="dt-inline-note dt-note-warn" role="alert">
      <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
      {imuProblem}
    </p>
  );
  const checkList = (list: readonly NameCheck[], label: string) => (
    <ul className="dt-checks" aria-label={label}>
      {list.map((c) => (
        <li key={c.label} className={`dt-check dt-check-${CHECK_LEVEL[c.status]}`}>
          <LineIcon className="dt-ic" d={CHECK_ICON[c.status]} size={16} />
          <span>{c.text}</span>
        </li>
      ))}
    </ul>
  );
  const unchecked = checks.some((c) => c.status === 'unknown');

  return (
    <div className="dt-step-body fade-in" data-step-body="setup">
      <h2 className="dt-body-title">Setup</h2>
      <p className="dt-body-hint">Check the drive library, say how much clear floor you have, and practice stopping once.</p>

      <section className="dt-card" aria-label="Project folder">
        <h3 className="dt-card-title">Project folder</h3>
        {isElectron ? (
          <>
            <div className="dt-row">
              <span className="dt-row-label">Folder</span>
              <PathText path={dir} placeholder="No project folder set" />
            </div>
            <div className="dt-actions">
              <button type="button" className="btn small" disabled={reading || !dir} onClick={() => void read(dir)}>
                <LineIcon className="dt-ic" d={LINE_ICONS.search} size={14} />
                {reading ? 'Reading…' : project ? 'Read again' : 'Read the project'}
              </button>
              <button type="button" className="btn small ghost" onClick={() => void chooseProjectDir(dir).then((d) => (d ? read(d) : undefined))}>
                <LineIcon className="dt-ic" d={LINE_ICONS.folder} size={14} />
                Choose folder
              </button>
            </div>
            {project && (
              <p className="dt-small-note">
                Read {plural(project.sourceCount, 'Java file')}
                {project.projectJson ? ' and kinetic.project.json' : ''}.
              </p>
            )}
            {readError && (
              <p className="dt-inline-note dt-note-warn" role="alert">
                <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
                {readError}
              </p>
            )}
          </>
        ) : (
          <p className="dt-small-note">Reading and writing your code needs the Kinetic desktop app. Here, pick your drive library below; tests and live updates still work.</p>
        )}
      </section>

      <section className="dt-card" aria-label="Drive library" data-setup-decision="library">
        <LibraryLines value={profile} detect={project?.detect ?? null} disabled={testActive} onPick={(id) => void pickProfile(id)} />
      </section>

      {pedro2 && (
        <section className="dt-card" aria-labelledby={`${formId}-p2`} data-pedro2-setup>
          <h3 id={`${formId}-p2`} className="dt-card-title">
            Pedro Pathing 2.x
          </h3>
          <div className="dt-form-grid">
            <label className="dt-field">
              <span>Version and loop</span>
              <select className="select small" value={setup.pedro2Mode ?? 'pidf'} disabled={testActive} onChange={(e) => edit({ pedro2Mode: e.target.value as Pedro2Mode })} data-pedro2-mode>
                {PEDRO2_MODES.map((m) => (
                  <option key={m} value={m}>
                    {PEDRO2_MODE_LABELS[m]}
                  </option>
                ))}
              </select>
            </label>
            <label className="dt-field" data-pedro2-mass>
              <span>Robot mass (kg)</span>
              <input
                className="input small"
                inputMode="decimal"
                value={setup.massKg}
                placeholder="For example, 13.5"
                onChange={(e) => edit({ massKg: e.target.value })}
                onBlur={handOverMass}
                aria-invalid={massError ? true : undefined}
                aria-describedby={massError ? `${formId}-mass-note ${formId}-mass-error` : `${formId}-mass-note`}
                disabled={testActive}
              />
            </label>
          </div>
          <p id={`${formId}-mass-note`} className="dt-small-note">
            Pedro Pathing reads FollowerConstants.mass in kilograms (1 lb is 0.45359237 kg). {massKgFromProject(project?.projectJson) ? 'Kinetic starts it from the Auto Builder’s robot mass. ' : ''}Leave it empty to keep the value in your code.
          </p>
          <p className="dt-small-note">
            {project?.detect.pedro2Mode
              ? `Kinetic found ${project.detect.pedro2Mode === 'predictiveBraking' ? 'PredictiveBrakingCoefficients in your code, so it picked predictive braking' : 'no PredictiveBrakingCoefficients in your code, so it picked the PIDF loops'}. Change it here if that is wrong.`
              : 'Run tests uses the PIDF loops for Pedro Pathing 2.0 and predictive braking for 2.1.'}
          </p>
          {massError && (
            <p id={`${formId}-mass-error`} className="dt-inline-note dt-note-warn" role="alert" data-pedro2-mass-error>
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
              {massError}
            </p>
          )}
        </section>
      )}

      <section className="dt-card" aria-labelledby={`${formId}-floor`} data-setup-decision="floor">
        <h3 id={`${formId}-floor`} className="dt-card-title">
          How much clear floor ahead?
        </h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-2) var(--space-3)', minWidth: 0 }}>
          <Seg
            ariaLabel="Clear floor ahead"
            value={setup.clearFloorIn ?? 0}
            disabled={testActive}
            onChange={(v) => edit({ clearFloorIn: v })}
            options={CLEAR_FLOOR_CHOICES.map((inches) => ({ value: inches, label: `${inches / 12} ft` }))}
          />
          <span className="dt-small-note">Kinetic shortens any test that needs more room, and says when one cannot fit.</span>
        </div>
      </section>

      <section className="dt-card" aria-labelledby={`${formId}-drive`}>
        <h3 id={`${formId}-drive`} className="dt-card-title">
          Drive and localizer
        </h3>
        <div className="dt-form-grid dt-form-wide">
          <label className="dt-field">
            <span>Drive</span>
            <select className="select small" value={setup.drive} onChange={(e) => edit({ drive: e.target.value as DriveSetup['drive'] })}>
              <option value="mecanum">Mecanum (four wheels, strafes)</option>
              {(kineticFollower(profile) || profile === 'measure' || setup.drive === 'xdrive') && <option value="xdrive">X-drive (omni wheels at 45°, strafes)</option>}
              <option value="tank">Tank (left and right sides)</option>
            </select>
          </label>
          <label className="dt-field">
            <span>Localizer</span>
            <select
              className="select small"
              value={setup.localizer}
              onChange={(e) => {
                const localizer = e.target.value as DriveLocalizerKind;
                edit({ localizer, locNames: {}, usesImu: localizerUsesImu(profile, localizer, project, setup.usesImu) });
              }}
              aria-describedby={autoNote ? `${formId}-auto` : undefined}
            >
              {LOCALIZER_KINDS.map((k) => (
                <option key={k} value={k}>
                  {LOCALIZER_LABELS[k]}
                </option>
              ))}
            </select>
            {autoNote && (
              <span id={`${formId}-auto`} className="dt-field-hint" data-setup-auto-localizer>
                {autoNote}
              </span>
            )}
          </label>
          <label className="dt-checkline">
            <input type="checkbox" checked={setup.usesImu} onChange={(e) => edit({ usesImu: e.target.checked })} />
            <span>The localizer uses the hub IMU for heading</span>
          </label>
        </div>
        {profile && profile !== 'measure' && (
          <details className="dt-more" data-setup-code-values>
            <summary>What your code holds now</summary>
            {targets.targets.length === 0 ? (
              <p className="dt-small-note">
                {project ? 'Kinetic found none of these values in your code. Check the drive library above.' : 'Read your project to see the values with their file and line.'}
              </p>
            ) : (
              <div className="table-box dt-table-box">
                <table className="table dt-table">
                  <thead>
                    <tr>
                      <th scope="col">Value</th>
                      <th scope="col">Now</th>
                      <th scope="col">Where</th>
                      <th scope="col">Takes effect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((t) => (
                      <tr key={t.id}>
                        <td>{t.label ?? t.member}</td>
                        <td className="mono">
                          {valueText(codeValues[t.id])} {t.units && codeValues[t.id] !== undefined ? <span className="dt-units">{t.units}</span> : null}
                          {derivedCodeNote(project, t, codeValues[t.id]) && <span className="dt-field-hint dt-derived-note">{derivedCodeNote(project, t, codeValues[t.id])}</span>}
                        </td>
                        <td className="dt-where">{codeWhere[t.id] ?? (project ? 'Not found' : '—')}</td>
                        <td>{APPLIES_SHORT[t.applies]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {targets.targets.length > 8 && (
              <button type="button" className="btn small ghost dt-show-all" onClick={() => setShowAll(!showAll)}>
                {showAll ? 'Show fewer' : `Show all ${targets.targets.length}`}
              </button>
            )}
            {targets.unresolved > 0 && project && (
              <p className="dt-small-note">
                {targets.unresolved} {targets.unresolved === 1 ? 'value is' : 'values are'} not in your code (another localizer or class); Kinetic leaves {targets.unresolved === 1 ? 'it' : 'them'} out.
              </p>
            )}
            {files.length > 0 && (
              <p className="dt-small-note" data-write-targets>
                Apply writes to {listText(files)}, after you see one diff of every change. Kinetic copies each file first.
              </p>
            )}
          </details>
        )}
      </section>

      <section className="dt-card" aria-labelledby={`${formId}-hw`}>
        <h3 id={`${formId}-hw`} className="dt-card-title">
          Hardware names
        </h3>
        <datalist id={`${formId}-motors`}>
          {motorNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        {!project && !reading && (
          <p className="dt-check dt-check-warn" data-directions-unread>
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={16} />
            <span>
              {isElectron
                ? 'Kinetic has not read your code yet, so every direction starts as Forward. Read the project above, or set each one to match your code.'
                : 'Kinetic could not read your code here, so every direction starts as Forward. Set each one to match your code, or run the Directions test first.'}
            </span>
          </p>
        )}
        {!namesOpen &&
          (fix.length > 0 ? (
            <>
              <p className="dt-small-note">Use the names from the robot&rsquo;s configuration (Driver Station, Configure Robot).</p>
              <div className="dt-form-grid" data-setup-decision="names">
                {fix.map((c) => (
                  <div key={c.label} style={{ display: 'contents' }} onInput={() => markEdited(c.label)}>
                    {nameField(c.label)}
                  </div>
                ))}
              </div>
              {checkList(fix, 'Names to fix')}
            </>
          ) : (
            <p className={`dt-check dt-check-${unchecked ? 'unknown' : 'ok'}`} data-setup-names-ok>
              <LineIcon className="dt-ic" d={unchecked ? LINE_ICONS.info : LINE_ICONS.check} size={16} />
              <span>
                {unchecked
                  ? "Kinetic checks the names against the robot's configuration when it connects."
                  : `All ${plural(checks.length, 'name')} are in the robot's configuration.`}
              </span>
            </p>
          ))}
        {!namesOpen && imuProblem && (
          <>
            <div className="dt-form-grid">
              {facingField('logo')}
              {facingField('usb')}
            </div>
            {imuNote}
          </>
        )}
        <details className="dt-more" onToggle={(e) => setNamesOpen(e.currentTarget.open)} data-setup-names-more>
          <summary>More</summary>
          <p className="dt-small-note">The Directions test on Run tests finds which way each motor turns, so the directions can stay as they are.</p>
          <div className="dt-hw">
            <CornerDiagram setup={setup} />
            <div className="dt-hw-fields">
              <div className="dt-motor-grid">
                {CORNERS.map((c) => (
                  <div key={c} className="dt-motor-row">
                    {nameField(`${labels[c]} motor`)}
                    <label className="dt-field dt-field-dir">
                      <span>Direction</span>
                      <select className="select small" value={setup.motors[c].direction} onChange={(e) => editMotor(c, { direction: e.target.value as 'FORWARD' | 'REVERSE' })}>
                        <option value="FORWARD">Forward</option>
                        <option value="REVERSE">Reverse</option>
                      </select>
                    </label>
                  </div>
                ))}
              </div>
              {LOCALIZER_JOBS[setup.localizer].map((j) => nameField(j.label))}
              {setup.localizer === 'teamFactory' && nameField('Localizer factory')}
              <div className="dt-motor-row">
                {nameField('IMU')}
                {facingField('logo')}
                {facingField('usb')}
              </div>
              {imuNote}
            </div>
          </div>
          {checkList(checks, 'Hardware name check')}
        </details>
      </section>

      {profile && TEAM_FOLLOWER_PROFILES.includes(profile) && (
        <FollowerCard
          factory={setup.followerFactory ?? guess.factory}
          text={guess.text}
          profile={profile}
          canBuild={gate.ready && !testActive && !rebuilding && !building}
          gateText={gate.ready ? null : gate.text}
          busy={rebuilding || building}
          onChange={(v) => edit({ followerFactory: v })}
          onBuild={async (f) => {
            setBuilding(true);
            try {
              await testSession.rebuild(f);
              notify('The robot built your follower. Runs through your own follower use it until you build it again.', 'ok', { timeoutMs: 3500 });
            } catch (e) {
              notify(`The robot could not build your follower: ${errorText(e)}`, 'err');
            } finally {
              setBuilding(false);
            }
          }}
        />
      )}

      <SafetyCard gate={gate} batteryV={batteryV} firmware={firmware} checked={safetyChecked} onCheck={(v) => drivePage.update({ safetyChecked: v, ...(v ? {} : { setupDone: false }) }, testActive)} />
      {firmware && <FirmwareHandoff firmware={firmware} />}

      <div className="dt-actions dt-actions-end" style={STICKY_NEXT}>
        {!canContinue && (
          <span className="dt-inline-note">
            <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
            {!profile ? 'Pick a drive library first.' : imuProblem ? 'Fix the IMU orientation first.' : massError ? 'Fix the robot mass first.' : 'Check the safety card first.'}
          </span>
        )}
        <button
          type="button"
          className="btn primary"
          disabled={!canContinue || testActive}
          data-setup-continue
          data-setup-decision="next"
          onClick={() => {
            handOverMass();
            drivePage.update({ setupDone: true }, testActive);
            drivePage.goTo('run', testActive);
          }}
        >
          Next: Run tests
          <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
        </button>
      </div>
    </div>
  );
}

/** What each library's Apply writes (shown under More). */
const LIBRARY_WRITES: Partial<Record<ProfileId, string>> = {
  pedro3: 'Writes your Constants (Foresight, drivetrain, and localizer configs).',
  pedro2: 'Shows the builder calls for your Constants (follower, drivetrain, and localizer); loop gains stay read-only for now.',
  rr1: 'Writes MecanumDrive.Params and your localizer, the way Road Runner tuners do.',
  rr05: 'Writes the public static fields of DriveConstants, SampleMecanumDrive, and StandardTrackingWheelLocalizer; the motor velocity PID and the final fields stay edits by hand.',
  kinetic: 'Writes kinetic.project.json through the Auto Builder, plus your pose source calls.',
  template: "Writes RobotConstants and kinetic.project.json, at the places the starter template's map names.",
  measure: 'Runs every test and shows the numbers; writes nothing.',
};

/**
 * The drive library in one line per library (SOLO §4.3): the detected one is picked already and marked Detected; what
 * each one writes, what Kinetic found, and the libraries of later versions are under More.  The radios stay in view.
 */
function LibraryLines({ value, detect, disabled, onPick }: { value: ProfileId | null; detect: DetectResult | null; disabled?: boolean; onPick(id: ProfileId): void }) {
  const name = useId();
  // The starter template is offered only for a project that has its map (its targets come from that file).
  const hasTemplate = value === 'template' || !!detect?.candidates.some((c) => c.profile === 'template');
  const libraries = PROFILES.filter((p) => p.phase === 1 && (p.id !== 'template' || hasTemplate));
  const later = PROFILES.filter((p) => p.phase > 1);
  const found = !!detect && detect.evidence.length > 0;
  return (
    <fieldset className="dt-profiles" disabled={disabled}>
      <legend className="dt-legend">Drive library</legend>
      <div className="dt-profile-list">
        {libraries.map((p) => (
          <label key={p.id} className={['dt-profile', 'dt-profile-row', value === p.id && 'dt-profile-on'].filter(Boolean).join(' ')}>
            <input type="radio" name={name} value={p.id} checked={value === p.id} onChange={() => onPick(p.id)} />
            <span className="dt-profile-text">
              <span className="dt-profile-label">
                {p.label}
                {found && detect?.profile === p.id && <span className="badge ok dt-badge">Detected</span>}
              </span>
            </span>
          </label>
        ))}
      </div>
      <details className="dt-more" data-setup-library-more>
        <summary>More</summary>
        <ul className="dt-notes">
          {libraries.map((p) => {
            // A library without a line is left out rather than shown with an empty one.
            const writes = LIBRARY_WRITES[p.id];
            return writes ? (
              <li key={p.id}>
                <strong>{p.label}:</strong> {writes}
              </li>
            ) : null;
          })}
        </ul>
        {found && detect && (
          <div className="dt-evidence">
            <span className="dt-evidence-title">What Kinetic found</span>
            <ul>
              {detect.evidence.slice(0, 6).map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        )}
        {detect && detect.notes.length > 0 && (
          <ul className="dt-notes">
            {detect.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
        <p className="dt-small-note">Later versions add {listText(later.map((p) => p.label))}. Until then, use Measure only: it works with any library.</p>
      </details>
    </fieldset>
  );
}

/** The team's follower: the factory the robot builds it with (testRebuild), and Build it on the robot. */
function FollowerCard({
  factory,
  text,
  profile,
  canBuild,
  gateText,
  busy,
  onChange,
  onBuild,
}: {
  factory: string;
  text: string;
  profile: string;
  canBuild: boolean;
  gateText: string | null;
  busy: boolean;
  onChange(v: string): void;
  onBuild(f: string): void;
}) {
  const id = useId();
  const problem = factory.trim() ? factoryProblem(factory) : null;
  // The note and the problem can end in the same "Type it as ..." sentence: say it once, in the problem.
  const note = problem && text.endsWith(problem) ? text.slice(0, -problem.length).trim() : text;
  const uses =
    profile === 'rr1'
      ? 'Feedback tuning and the validation runs that go through your Road Runner drive use the drive the robot builds here.'
      : profile === 'pedro2'
        ? 'The validation runs that go through your Pedro Pathing follower use the follower the robot builds here.'
        : 'The validation runs that go through your Pedro Pathing follower use the follower the robot builds here, and so do the values that take effect on a rebuild.';
  return (
    <section className="dt-card" aria-labelledby={`${id}-t`} data-follower-card>
      <h3 id={`${id}-t`} className="dt-card-title">
        Your follower
      </h3>
      <p className="dt-small-note">{uses} Build it again after you deploy new code.</p>
      <div className="dt-rebuild">
        <label className="dt-field">
          <span>Follower factory (package.Class#method or new package.Class)</span>
          <input
            className="input small mono"
            value={factory}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${id}-note`}
            data-follower-factory
          />
        </label>
        <button type="button" className="btn small" disabled={!canBuild || !!factoryProblem(factory)} onClick={() => onBuild(factory.trim())} data-follower-build>
          <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
          {busy ? 'Building…' : 'Build it on the robot'}
        </button>
      </div>
      {note && (
        <p id={`${id}-note`} className="dt-small-note">
          {note}
        </p>
      )}
      {problem && (
        <p className="dt-inline-note dt-note-warn" role="alert">
          <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
          {problem}
        </p>
      )}
      {gateText && <p className="dt-small-note">{gateText}</p>}
    </section>
  );
}

/**
 * The hub firmware line beside the safety card, with the "Update with REV Hardware Client 2" hand-off (DIAGNOSTICS-SPEC
 * §4.9).  A drive library may run its own firmware check (Road Runner's MecanumDrive does) whose floor is not known to
 * be 1.8.2, so a pass says "Kinetic knows no problem with it", never that the library's own check passes.
 */
function FirmwareHandoff({ firmware }: { firmware: HubFirmwareStatus }) {
  const warnings = firmwareWarnings(firmware);
  const version = firmware.hubs[0]?.version?.text;
  const [icon, text] = warnings.length
    ? [LINE_ICONS.warn, `${warnings.map((w) => w.text).join('. ')}.`]
    : firmware.worst === 'ok' && version
      ? [LINE_ICONS.check, `${firmware.hubs.length === 1 ? 'The hub runs' : 'Every hub runs'} firmware ${version}. Kinetic knows no problem with it.`]
      : [LINE_ICONS.info, 'Hub firmware not reported yet.'];
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-2) var(--space-3)', minWidth: 0 }} data-firmware-handoff>
      <span className={`dt-inline-note ${warnings.length ? 'dt-note-warn' : icon === LINE_ICONS.check ? 'dt-note-ok' : ''}`}>
        <LineIcon className="dt-ic" d={icon} size={14} />
        <span>{text}</span>
      </span>
      <Rhc2Handoff small />
    </div>
  );
}
