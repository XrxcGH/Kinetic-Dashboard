// The drive library picker (item 7 plan S11b; DRIVE-TUNING-SPEC §5.1): the Phase 1 profiles as a radio group, the
// detected one preselected with the evidence Kinetic found, and the later-phase libraries listed with their fallback.
import { useId } from 'react';
import { listText, plural } from '../../lib/text';
import type { DetectResult } from '../../tuning/drive/detect';
import { PROFILES } from '../../tuning/drive/profiles';
import type { ProfileId } from '../../tuning/drive/targetMap';

/** The part of the page state a profile change clears (pageStore PROFILE_WORK) that is worth a confirm. */
export interface ProfileWork {
  accepted: number;
  doneTests: readonly unknown[];
  resultKeys: readonly unknown[];
  targetLog: Readonly<Record<string, unknown>>;
  applyTime: number | null;
}

/**
 * What picking another drive library would clear, one plain line each: the results (finished tests and accepted
 * values) and the apply log (what Revert needs).  Empty: nothing to lose, so the pick needs no confirm.
 */
export function profileSwitchLosses(s: ProfileWork): string[] {
  const out: string[] = [];
  const tests = s.doneTests.length;
  const values = Math.max(s.accepted, s.resultKeys.length);
  if (tests > 0 || values > 0) {
    const parts = [tests > 0 ? plural(tests, 'finished test') : '', values > 0 ? plural(values, 'accepted value') : ''].filter(Boolean);
    out.push(`The results: ${listText(parts)}.`);
  }
  const logged = Object.keys(s.targetLog).length;
  if (logged > 0 || s.applyTime != null) {
    out.push(
      logged > 0
        ? `The apply log for ${plural(logged, 'value')}, so Revert can no longer put back what Drive Tuning changed.`
        : 'The apply log, so Revert can no longer put back what Drive Tuning changed.',
    );
  }
  return out;
}

/** The library's name as the picker shows it. */
export function profileLabel(id: ProfileId | null): string {
  return PROFILES.find((p) => p.id === id)?.label ?? 'the current library';
}

const PROFILE_HINT: Partial<Record<ProfileId, string>> = {
  pedro3: 'Writes your Constants (Foresight, drivetrain, and localizer configs).',
  pedro2: 'Shows the builder calls for your Constants (follower, drivetrain, and localizer); loop gains stay read-only for now.',
  rr1: 'Writes MecanumDrive.Params and your localizer, the way Road Runner tuners do.',
  rr05: 'Writes DriveConstants, SampleMecanumDrive, and your tracking wheel localizer; motor velocity PID and final fields stay manual edits.',
  kinetic: 'Writes kinetic.project.json through the Auto Builder, plus your pose source calls.',
  measure: 'Runs every test and shows the numbers; writes nothing.',
};

export function ProfilePicker({ value, detect, disabled, onPick }: { value: ProfileId | null; detect: DetectResult | null; disabled?: boolean; onPick(id: ProfileId): void }) {
  const name = useId();
  // The four libraries share one grid; Measure only works with any of them, so it is one full-width line below.
  const phase1 = PROFILES.filter((p) => p.phase === 1 && p.id !== 'measure');
  const measure = PROFILES.find((p) => p.id === 'measure');
  const later = PROFILES.filter((p) => p.phase > 1);
  const option = (p: (typeof PROFILES)[number], row = false) => {
    const detected = detect?.profile === p.id && detect.evidence.length > 0;
    return (
      <label key={p.id} className={['dt-profile', row && 'dt-profile-row', value === p.id && 'dt-profile-on'].filter(Boolean).join(' ')}>
        <input type="radio" name={name} value={p.id} checked={value === p.id} onChange={() => onPick(p.id)} />
        <span className="dt-profile-text">
          <span className="dt-profile-label">
            {p.label}
            {detected && <span className="badge ok dt-badge">Detected</span>}
          </span>
          <span className="dt-profile-hint">{PROFILE_HINT[p.id]}</span>
        </span>
      </label>
    );
  };
  return (
    <fieldset className="dt-profiles" disabled={disabled}>
      <legend className="dt-legend">Drive library</legend>
      <div className="dt-profile-list">{phase1.map((p) => option(p))}</div>
      {measure && option(measure, true)}
      {detect && detect.evidence.length > 0 && (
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
    </fieldset>
  );
}
