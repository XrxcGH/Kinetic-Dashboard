// Actuator heads-up (item 11 S26, PRACTICE-MATCH-SPEC T23): one line in the Hubs card header's slot (DIAGNOSTICS-SPEC
// §4.2, plan C10) counting the configured motors and servos against the season pack's `actuators` rule, "Motors 6 of 8,
// servos 9 of 8 (R503)", with the note that unconfigured hardware is not seen.  Counts only, never "legal".  Over a
// limit: a warning badge with "!" (icon plus text, never color alone).  Nothing shows without a pack rule or a
// configuration.  Reads only what the robot already sent: no robot request (competition mode, R704).
import { useMemo } from 'react';
import type { DeviceInfo } from '@shared/protocol';
import { useActiveSeason } from '../../lib/season';
import { ACTUATOR_NOTE, actuatorHeadsUp } from '../../practice/actuators';

/** The badge and its note side by side, wrapping under each other in a narrow header. */
const ROW = { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px', minWidth: 0 } as const;

export function ActuatorHeadsUp({ devices }: { devices: readonly DeviceInfo[] | null | undefined }) {
  const pack = useActiveSeason().pack;
  const heads = useMemo(() => actuatorHeadsUp(pack, devices), [pack, devices]);
  if (!heads) return null;
  return (
    <span className="diag-actuators" data-actuators={heads.over ? 'over' : 'within'} style={ROW}>
      <span className={`badge ${heads.over ? 'warn' : 'off'} diag-badge`} title={heads.headline}>
        {heads.over && <span aria-hidden>!</span>}
        <span>{heads.text}</span>
      </span>
      <span className="hint">{ACTUATOR_NOTE}</span>
    </span>
  );
}
