// The drive library picker (item 7 plan S11b; DRIVE-TUNING-SPEC §5.1): the Phase 1 profiles as a radio group, the
// detected one preselected with the evidence Kinetic found, and the later-phase libraries listed with their fallback.
import { useId } from 'react';
import { listText } from '../../lib/text';
import type { DetectResult } from '../../tuning/drive/detect';
import { PROFILES } from '../../tuning/drive/profiles';
import type { ProfileId } from '../../tuning/drive/targetMap';

const PROFILE_HINT: Partial<Record<ProfileId, string>> = {
  pedro3: 'Writes your Constants (Foresight, drivetrain, and localizer configs).',
  pedro2: 'Shows the builder calls for your Constants (follower, drivetrain, and localizer); loop gains stay read-only for now.',
  rr1: 'Writes MecanumDrive.Params and your localizer, the way Road Runner tuners do.',
  kinetic: 'Writes kinetic.project.json through the Auto Builder, plus your pose source calls.',
  measure: 'Runs every test and shows the numbers; writes nothing.',
};

export function ProfilePicker({ value, detect, disabled, onPick }: { value: ProfileId | null; detect: DetectResult | null; disabled?: boolean; onPick(id: ProfileId): void }) {
  const name = useId();
  const phase1 = PROFILES.filter((p) => p.phase === 1);
  const later = PROFILES.filter((p) => p.phase > 1);
  return (
    <fieldset className="dt-profiles" disabled={disabled}>
      <legend className="dt-legend">Drive library</legend>
      <div className="dt-profile-list">
        {phase1.map((p) => {
          const detected = detect?.profile === p.id && detect.evidence.length > 0;
          return (
            <label key={p.id} className={`dt-profile ${value === p.id ? 'dt-profile-on' : ''}`}>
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
        })}
      </div>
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
