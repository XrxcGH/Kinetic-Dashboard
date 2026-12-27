// Test Day's Mechanism checks card: runs the mechanism CHECKS suite on one
// of the project's set-up mechanisms with the Mechanisms page's own runner (pages/mechanisms/TestCard, the same card key
// as the Check step, so a run shows on both pages) and its result list and labels (CheckStep's CheckList, CHECK_LABELS),
// then adds the report and the final gains to a checklist step as evidence (Test Day's appendCapture).
//
// It shows when the robot lists "Kinetic Mechanism Tuning" or the project has a set-up mechanism.  The mechanisms and
// the "Robot on blocks / mechanism free to move" tick are the Mechanisms page's (useMechPage), so the tick carries over
// both ways.  Its Safety card mirrors the Mechanisms page's Safety column (the tuning OpMode with INIT, the tick, and a
// bare tuning/TestControls for the always-visible STOP, the page-level Esc, and the fault card with Clear), so the test
// card's own reasons ("... (Safety card)") point at something on this page.  Nothing here edits the project: Test Day
// only runs the checks and keeps what they reported.
import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react';
import { MECHANISM_TUNING_OPMODE } from '@shared/protocol';
import { useMechPage } from '../MechanismsPage';
import { TestCard, cardKey, useCardRun, useMechCards, type CardRun } from '../mechanisms/TestCard';
import { CheckList } from '../mechanisms/CheckStep';
import { TEST_POWER_CAP, readChecks, testParams, type MechanismEntry } from '../../mechanisms/mechanismStore';
import { MECHANISM_TYPE_LABELS, isPositionType, toV2, type KineticMechanism } from '../../mechanisms/types';
import { useAutoBuilder } from '../../autobuilder/store';
import { hasUnsavedWork } from '../../autobuilder/files/fileText';
import { lastLocation } from '../../autobuilder/files/storageLocation';
import { openLocation } from '../../autobuilder/files/openLocation';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { activeOpModeName } from '../../robot/selectors';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { useNotResponding } from '../../robot/reach';
import { isTestActive, testSession } from '../../robot/testSession';
import { TestControls } from '../../tuning/TestControls';
import { useStopOnLeave } from '../../tuning/useStopOnLeave';
import { useRunSettings } from '../../tuning/runSettings';
import { useOpModeActions } from '../../components/OpModeRunner';
import { Icon } from '../../components/icons';
import { NavIcon } from '../../shell/NavIcons';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { isElectron } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { MECH_CHECKS_STEP_RE, checksBlanks, checksEvidenceText, checksStepFor, gainsText, type BringUpMechanism } from './starter';
import { countBlanks } from './parse';
import '../mechanisms/mechanisms.css';

/** A checklist step the report can go to. */
export interface EvidenceStep {
  id: string;
  num: string | null;
  text: string;
}

/** The project's mechanisms that are set up in the Mechanisms page (and readable), in project order. */
const setUp = (entries: readonly MechanismEntry[]) => entries.filter((e) => e.kinetic && !e.unreadable);

/** The card id of a mechanism's checks (a servo has its own check). */
const checksCardId = (type: string) => (type === 'servo' ? 'servoCheck' : 'checks');

/**
 * The set-up mechanisms for the bring-up starter (a section each), with the values of their last mechanism checks run
 * this app session (the starter fills the "____ passed, ____ failed" blanks from them).
 */
export function setUpMechanisms(): BringUpMechanism[] {
  const runs = useMechCards.getState().runs;
  return setUp(useMechPage.getState().mech.entries).map((e) => {
    const type = toV2(e.kinetic!).type;
    const checks = runs[cardKey(e.name, checksCardId(type))]?.values ?? undefined;
    return checks ? { name: e.name, type, checks } : { name: e.name, type };
  });
}

// ------------------------------------------------------------------------------------------------ the checks blanks

/** A mechanism checks report that arrived: the mechanism's name and the run's values. */
export interface ChecksReport {
  name: string;
  values: unknown;
}

/**
 * The checks reports that are new in `next` (a checks or servo check card whose values changed and hold checks),
 * compared with `prev` (both useMechCards runs).
 */
export function newChecksReports(prev: Readonly<Record<string, Pick<CardRun, 'values'> | undefined>>, next: Readonly<Record<string, Pick<CardRun, 'values'> | undefined>>): ChecksReport[] {
  const out: ChecksReport[] = [];
  for (const key in next) {
    const i = key.lastIndexOf(':');
    const id = i > 0 ? key.slice(i + 1) : '';
    if (id !== 'checks' && id !== 'servoCheck') continue;
    const values = next[key]?.values;
    if (!values || values === prev[key]?.values || !checksBlanks(values)) continue;
    out.push({ name: key.slice(0, i), values });
  }
  return out;
}

const CHECKS_BLANKS_RE = /_{3,} passed, _{3,} failed/;

/** The indexes of a step's "____ passed, ____ failed" blanks among all its blanks (its text first), or null. */
export function checksBlankIndexes(item: { text: string; body: readonly string[] }): [number, number] | null {
  let before = 0;
  for (const part of [item.text, ...item.body]) {
    const m = CHECKS_BLANKS_RE.exec(part);
    if (m) {
      const i = before + countBlanks(part.slice(0, m.index));
      return [i, i + 1];
    }
    before += countBlanks(part);
  }
  return null;
}

/**
 * The blanks an open checklist gets from newly arrived checks reports: the mechanism checks step with the
 * "____ passed, ____ failed" blanks that names the mechanism in bold (as the bring-up starter writes it), else the only
 * such step when one report arrived.  Blanks someone typed are kept: only empty ones, or ones still holding what an
 * earlier report filled in (`filled`, by step id), change.  Returns each changed step's whole blanks list.
 */
export function checksBlankPatches(
  items: readonly { id: string; text: string; body: readonly string[] }[],
  results: Readonly<Record<string, { blanks: readonly string[] } | undefined>>,
  reports: readonly ChecksReport[],
  filled: ReadonlyMap<string, readonly [string, string]> = new Map(),
): Record<string, string[]> {
  const steps = items.filter((it) => MECH_CHECKS_STEP_RE.test(it.text) && checksBlankIndexes(it));
  const out: Record<string, string[]> = {};
  for (const r of reports) {
    const b = checksBlanks(r.values);
    const name = r.name.trim().toLowerCase();
    if (!b || !name) continue;
    const step = steps.find((it) => [it.text, ...it.body].some((t) => t.toLowerCase().includes(`**${name}**`))) ?? (steps.length === 1 && reports.length === 1 ? steps[0] : undefined);
    if (!step) continue;
    const at = checksBlankIndexes(step)!;
    const blanks = [...(out[step.id] ?? results[step.id]?.blanks ?? [])];
    const was = filled.get(step.id);
    const free = (k: 0 | 1) => !(blanks[at[k]] ?? '').trim() || blanks[at[k]] === was?.[k];
    if (!free(0) || !free(1)) continue;
    if (blanks[at[0]] === b[0] && blanks[at[1]] === b[1]) continue;
    while (blanks.length <= at[1]) blanks.push('');
    blanks[at[0]] = b[0];
    blanks[at[1]] = b[1];
    out[step.id] = blanks;
  }
  return out;
}

/** A step's label in the step list: its number and its text without Markdown marks. */
const stepLabel = (s: EvidenceStep) => {
  // bold and code marks go; "____" blanks stay, so the step reads as it does in the list
  const text = s.text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  const short = text.length > 72 ? `${text.slice(0, 71)}…` : text;
  return s.num ? `${s.num} ${short}` : short;
};

/** Opens the last project folder once per app session, as the Mechanisms page does (never over unsaved work). */
let triedRestore = false;
function useRestoreProject() {
  useEffect(() => {
    if (triedRestore) return;
    triedRestore = true;
    const s = useAutoBuilder.getState();
    if (s.location.kind !== 'none' || Object.keys(s.files).length || hasUnsavedWork(s)) return;
    const last = lastLocation();
    if (last?.kind === 'project' && isElectron) void openLocation(last, { skipConfirm: true, quiet: true });
  }, []);
}

export interface MechanismChecksProps {
  /** The open checklist's steps (null: no checklist is open, so the report cannot be kept yet). */
  steps: readonly EvidenceStep[] | null;
  /** Test Day's selected step. */
  selected?: string | null;
  /** Open the card at first (the checklist has a mechanism checks step, or no checklist is open). */
  defaultOpen: boolean;
  /** Adds the report to a step as a capture; false when it could not be kept. */
  onEvidence?(itemId: string, text: string): boolean;
  /** Outer spacing from the page (on the card itself, so a hidden card leaves no gap). */
  style?: CSSProperties;
}

export function MechanismChecks({ steps, selected = null, defaultOpen, onEvidence, style }: MechanismChecksProps) {
  useRestoreProject();
  // Leaving Test Day stops a running check; Test Day has no gamepad remote.
  useStopOnLeave('mechanism');
  const titleId = useId();
  const bodyId = useId();
  const listed = useRobot((s) => s.opModes.some((o) => o.name === MECHANISM_TUNING_OPMODE));
  const entries = useMechPage((s) => s.mech.entries);
  const ready = useMemo(() => setUp(entries), [entries]);
  const [open, setOpen] = useState(defaultOpen);
  if (!listed && !ready.length) return null;
  return (
    <section className="panel mx-step-body td-mech-checks" aria-labelledby={titleId} data-testday-checks style={{ ['--panel-pad' as string]: 'var(--space-4, 16px)', ...style }}>
      <div className="mx-test-head">
        <div className="mx-test-headtext">
          <h2 id={titleId} className="mx-card-title">
            Mechanism checks
          </h2>
          <p className="mx-test-summary" style={{ margin: 0 }}>
            Run the self-test suite on a mechanism, then add the report and its gains to a step as evidence.
          </p>
        </div>
        <button type="button" className="btn small" aria-expanded={open} aria-controls={bodyId} aria-describedby={titleId} onClick={() => setOpen(!open)} data-testday-checks-toggle>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open && (
        <div id={bodyId} className="mx-step-body">
          <ChecksBody entries={ready} steps={steps} selected={selected} onEvidence={onEvidence} />
        </div>
      )}
    </section>
  );
}

function ChecksBody({ entries, steps, selected, onEvidence }: { entries: MechanismEntry[]; steps: readonly EvidenceStep[] | null; selected: string | null; onEvidence?: MechanismChecksProps['onEvidence'] }) {
  const pickId = useId();
  const location = useAutoBuilder((s) => s.location.kind);
  const pageSelected = useMechPage((s) => s.mech.selected);
  const [chosen, setChosen] = useState<string | null>(null);
  const entry = entries.find((e) => e.name === chosen) ?? entries.find((e) => e.name === pageSelected) ?? entries[0] ?? null;

  if (!entry) {
    return (
      <>
        <OpModeLine />
        <p className="mx-note" style={{ margin: 0 }}>
          <Icon name="info" size={16} />
          <span>
            {location === 'none'
              ? 'Open your project on the Mechanisms page: the checks use the setup kept in kinetic.project.json.'
              : 'No mechanism is set up in this project yet. Set one up on the Mechanisms page, then run its checks here.'}
          </span>
        </p>
        <div className="mx-actions">
          <button type="button" className="btn small" onClick={() => navigate('mechanisms')} data-testday-checks-setup>
            <NavIcon id="mechanisms" size={14} /> Open Mechanisms
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      {entries.length > 1 && (
        <label className="mx-field mx-field-name" htmlFor={pickId}>
          <span>Mechanism</span>
          <select id={pickId} className="select small" value={entry.name} onChange={(e) => setChosen(e.target.value)} data-testday-checks-mechanism>
            {entries.map((e) => {
              // "Flywheel (Flywheel)" reads as the name alone
              const type = MECHANISM_TYPE_LABELS[toV2(e.kinetic!).type];
              return (
                <option key={e.name} value={e.name}>
                  {e.name.toLowerCase() === type.toLowerCase() ? e.name : `${e.name} (${type})`}
                </option>
              );
            })}
          </select>
        </label>
      )}
      <MechanismCard key={entry.name} entry={entry} steps={steps} selected={selected} onEvidence={onEvidence} />
    </>
  );
}

/** The tuning OpMode's state, with INIT when it is listed and nothing else runs (icon and words). */
function OpModeLine() {
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const listed = useRobot((s) => s.opModes.some((o) => o.name === MECHANISM_TUNING_OPMODE));
  const active = useRobot((s) => activeOpModeName(s.opModeState));
  const competition = useRobot((s) => robotRequestsBlocked(s));
  const quiet = useNotResponding();
  const { busy, act } = useOpModeActions();
  const isReady = active === MECHANISM_TUNING_OPMODE && !competition;
  const level = isReady ? 'ok' : 'warn';
  const text = competition
    ? 'Competition mode is on: no tests.'
    : !connected
      ? 'Not connected to the robot.'
      : isReady
        ? `${MECHANISM_TUNING_OPMODE} is ready.`
        : active
          ? `${active} is running. Stop it, then INIT ${MECHANISM_TUNING_OPMODE}.`
          : listed
            ? `${MECHANISM_TUNING_OPMODE} is not in INIT.`
            : `The robot code does not list ${MECHANISM_TUNING_OPMODE}. Update the Kinetic library.`;
  return (
    <div className="mx-actions">
      <ul className="mx-checks" style={{ flex: '1 1 240px', minWidth: 0 }}>
        <li className={`mx-check-line mx-check-${level}`}>
          <LineIcon className="mx-ic" d={isReady ? LINE_ICONS.check : LINE_ICONS.warn} size={16} />
          <span>{text}</span>
        </li>
      </ul>
      {connected && listed && !isReady && !active && !competition && (
        <button type="button" className="btn small mx-init" disabled={quiet || !!busy} onClick={() => void act('init', MECHANISM_TUNING_OPMODE)} title={quiet ? OFF_NOT_RESPONDING : undefined} data-testday-checks-init>
          <LineIcon className="mx-ic" d={LINE_ICONS.power} size={14} />
          {busy === 'init' ? 'Starting INIT…' : 'INIT Mechanism Tuning'}
        </button>
      )}
    </div>
  );
}

function MechanismCard({ entry, steps, selected, onEvidence }: { entry: MechanismEntry; steps: readonly EvidenceStep[] | null; selected: string | null; onEvidence?: MechanismChecksProps['onEvidence'] }) {
  const safetyId = useId();
  const name = entry.name;
  const k: KineticMechanism = toV2(entry.kinetic!);
  const servo = k.type === 'servo';
  const key = cardKey(name, servo ? 'servoCheck' : 'checks');
  const run = useCardRun(key);
  const onBlocks = useMechPage((s) => !!s.onBlocks[name]);
  const { requireHold } = useRunSettings();
  const position = isPositionType(k.type);
  const label = MECHANISM_TYPE_LABELS[k.type].toLowerCase();

  // The card opens when the mechanism is shown (one card is open at a time, as on the Mechanisms page).
  useEffect(() => {
    if (isTestActive(testSession.getState())) return;
    if (useMechCards.getState().open !== key) useMechCards.setState({ open: key });
  }, [key]);

  const blocked = servo
    ? k.servo
      ? null
      : 'Pick the servo in Devices on the Mechanisms page first.'
    : !k.motors.length
      ? 'Add the motors in Devices on the Mechanisms page first.'
      : position && !k.calibration
        ? 'Calibrate it on the Mechanisms page first.'
        : entry.session.directionsConfirmed || k.checkedAt
          ? null
          : 'Confirm the directions with the nudge first (Mechanisms page, Check).';

  return (
    <>
      <section className="mx-card" aria-labelledby={safetyId} data-testday-checks-safety>
        <h3 id={safetyId} className="mx-card-title">
          Safety
        </h3>
        <OpModeLine />
        {!servo && (
          <label className="mx-checkline">
            <input
              type="checkbox"
              checked={onBlocks}
              data-testday-checks-blocks
              onChange={(e) => useMechPage.setState((s) => ({ onBlocks: { ...s.onBlocks, [name]: e.target.checked } }))}
            />
            <span>Robot on blocks / mechanism free to move</span>
          </label>
        )}
        {/* STOP, the status line, Esc, and the fault card with Clear (the test card's own controls leave those here) */}
        <TestControls />
      </section>
      <TestCard
        cardKey={key}
        id={servo ? 'servoCheck' : 'checks'}
        title={`Checks: ${name}`}
        summary={
          servo
            ? 'The robot checks the servo range you set in Calibrate.'
            : k.type === 'flywheel'
              ? 'Run mode, encoder, directions, followers, stall, zero-power FLOAT, and counted versus fed.'
              : k.type === 'roller'
                ? 'Run mode, encoder, directions, followers, and stall.'
                : 'Run mode, encoder, directions, followers, soft limits, stall, and homing.'
        }
        test="CHECKS"
        mechanism={name}
        kinetic={k}
        powered={!servo}
        what={servo ? 'Nothing moves.' : `The ${label}, a little each way${position ? ', and slowly toward each soft limit' : ', briefly at low power'}.`}
        howFar={servo ? 'It does not move.' : position ? 'Up to each soft limit, slowly; it stops inside them.' : 'About a second of spinning.'}
        cap={servo ? null : TEST_POWER_CAP}
        onBlocks={onBlocks}
        startLabel={servo ? 'Run the check' : 'Run the checks'}
        blockedReason={blocked}
        params={() => (servo ? testParams(name, k, { checks: ['servo'] }) : testParams(name, k))}
        setup={
          servo ? undefined : (
            <p className="mx-note" style={{ margin: 0 }}>
              <span>{requireHold ? 'About 20 to 40 seconds. Keep holding; letting go stops it.' : 'About 20 to 40 seconds.'}</span>
            </p>
          )
        }
        result={(r) => {
          const c = readChecks(r.values);
          return (
            <>
              <p className="mx-test-count" style={{ margin: 0 }}>
                {c.passed} passed, {c.warnings} {c.warnings === 1 ? 'warning' : 'warnings'}, {c.failed} failed.
              </p>
              <CheckList lines={c.lines} />
            </>
          );
        }}
      />
      {run?.values && <Evidence entry={entry} kinetic={k} run={run} steps={steps} selected={selected} onEvidence={onEvidence} />}
    </>
  );
}

function Evidence({
  entry,
  kinetic,
  run,
  steps,
  selected,
  onEvidence,
}: {
  entry: MechanismEntry;
  kinetic: KineticMechanism;
  run: CardRun;
  steps: readonly EvidenceStep[] | null;
  selected: string | null;
  onEvidence?: MechanismChecksProps['onEvidence'];
}) {
  const titleId = useId();
  const stepId = useId();
  const name = entry.name;
  const fallback = steps ? checksStepFor(steps, name, selected) : null;
  const [picked, setPicked] = useState<string | null>(null);
  const target = steps?.some((s) => s.id === picked) ? picked : fallback;
  const [added, setAdded] = useState<string | null>(null);
  // a new result is not on any step yet, so the last "Added to step" line goes
  useEffect(() => setAdded(null), [run.values]);
  const gains = gainsText(kinetic, entry.session.applied);
  const add = () => {
    if (!target || !run.values || !onEvidence) return;
    const step = steps?.find((s) => s.id === target);
    const ok = onEvidence(target, checksEvidenceText(name, kinetic, run.values, entry.session.applied));
    const at = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    setAdded(ok ? `Added to step ${step?.num ?? stepLabel(step ?? { id: target, num: null, text: target })} at ${at}.` : 'Could not keep the report on that step.');
  };
  return (
    <section className="mx-card" aria-labelledby={titleId} data-testday-checks-evidence>
      <h3 id={titleId} className="mx-card-title">
        Evidence
      </h3>
      <ul className="mx-checks">
        {gains.map((g) => (
          <li key={g} className="mx-check-line mx-check-unknown">
            <LineIcon className="mx-ic" d={LINE_ICONS.info} size={16} />
            <span>{g}</span>
          </li>
        ))}
      </ul>
      {steps && onEvidence ? (
        steps.length ? (
          <div className="mx-actions">
            <label className="mx-field" htmlFor={stepId} style={{ flex: '1 1 260px' }}>
              <span>Add the report to step</span>
              <select id={stepId} className="select small" value={target ?? ''} onChange={(e) => setPicked(e.target.value)} data-testday-checks-step>
                {steps.map((s) => (
                  <option key={s.id} value={s.id}>
                    {stepLabel(s)}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn small" style={{ alignSelf: 'flex-end' }} disabled={!target} onClick={add} data-testday-checks-add>
              <Icon name="camera" size={14} /> Add to the step
            </button>
            {/* always mounted, so the result is announced; empty, it takes no room in the wrapping row */}
            <span className="mx-note" role="status" style={{ alignSelf: 'flex-end', minHeight: 0 }}>
              {added && (
                <>
                  <Icon name={added.startsWith('Added') ? 'check' : 'alert'} size={16} />
                  <span>{added}</span>
                </>
              )}
            </span>
          </div>
        ) : (
          <p className="mx-note" style={{ margin: 0 }}>
            <span>This checklist has no steps to add the report to.</span>
          </p>
        )
      ) : (
        <p className="mx-note" style={{ margin: 0 }}>
          <Icon name="info" size={16} />
          <span>Open a checklist to keep this report and the gains on one of its steps.</span>
        </p>
      )}
    </section>
  );
}
