// "Run options" on a test card (SOLO-TESTING-SPEC §2.10): the app setting `tests.run`, so no Settings page edit is
// needed.  A disclosure button opens a small panel in place (no floating layer, so nothing clips).  It is disabled while
// a countdown or a run is active, so nothing can change the kind of a run under way.  When the robot's code calls
// Kinetic.tuning.requireHold(true), "Require holding the button" shows on and locked with one line saying why; the stored
// setting stays as it was (SOLO-TESTING-SPEC §5 Phase C).
import { useId, useState } from 'react';
import { RUN_DEFAULTS, STAND_BACK_CHOICES, WALK_UP_RANGE, setRunSettings, useRobotHoldRequired, useStoredRunSettings, type RunSettings } from './runSettings';
import { prepareCues } from './runCues';
import { ROBOT_REQUIRES_HOLD } from './soloRun';

export interface RunOptionsProps {
  /** A countdown or a run is active. */
  disabled?: boolean;
}

export function RunOptions({ disabled }: RunOptionsProps) {
  const s = useStoredRunSettings();
  const robotHold = useRobotHoldRequired();
  const [open, setOpen] = useState(false);
  const id = useId();
  const set = (patch: Partial<RunSettings>) => void setRunSettings(patch);
  const shown = open && !disabled;
  const walkChoices: number[] = [];
  for (let v = WALK_UP_RANGE.min; v <= WALK_UP_RANGE.max; v += 5) walkChoices.push(v);
  return (
    <>
      <button
        type="button"
        className="btn small tc-opts-btn"
        aria-expanded={shown}
        aria-controls={`${id}-panel`}
        disabled={disabled}
        title={disabled ? 'Wait for the test to end' : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        Run options
      </button>
      {shown && (
        <div className="tc-opts-panel" id={`${id}-panel`} role="group" aria-label="Run options">
          <label className="tc-opt">
            <input
              type="checkbox"
              checked={s.requireHold || robotHold}
              disabled={robotHold}
              onChange={(e) => set({ requireHold: e.target.checked })}
            />
            <span>
              Require holding the button
              <span className="tc-opt-hint">{robotHold ? ROBOT_REQUIRES_HOLD : 'Tests that move run only while you hold Start; letting go stops them.'}</span>
            </span>
          </label>
          <label className="tc-opt">
            <input type="checkbox" checked={s.someoneAtLaptop} onChange={(e) => set({ someoneAtLaptop: e.target.checked })} />
            <span>
              Someone is at the laptop
              <span className="tc-opt-hint">The run view stays a small band at the top, and pushes end after 1.5 seconds still.</span>
            </span>
          </label>
          <label className="tc-opt tc-opt-select">
            <span>Countdown before a test that moves</span>
            <select className="input small" value={s.standBackS} onChange={(e) => set({ standBackS: Number(e.target.value) as RunSettings['standBackS'] })}>
              {STAND_BACK_CHOICES.map((v) => (
                <option key={v} value={v}>
                  {v} s
                </option>
              ))}
            </select>
          </label>
          <label className="tc-opt tc-opt-select">
            <span>Countdown before a hands-on test</span>
            <select className="input small" value={s.walkUpS} onChange={(e) => set({ walkUpS: Number(e.target.value) })}>
              {walkChoices.map((v) => (
                <option key={v} value={v}>
                  {v} s
                </option>
              ))}
            </select>
          </label>
          <label className="tc-opt">
            <input
              type="checkbox"
              checked={s.sounds}
              onChange={(e) => {
                set({ sounds: e.target.checked });
                if (e.target.checked) prepareCues({ ...s, sounds: true });
              }}
            />
            <span>Sounds</span>
          </label>
          <label className="tc-opt tc-opt-select">
            <span>Volume</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={s.volume}
              disabled={!s.sounds && !s.voice}
              onChange={(e) => set({ volume: Number(e.target.value) })}
              aria-valuetext={`${Math.round(s.volume * 100)}%`}
            />
          </label>
          <label className="tc-opt">
            <input
              type="checkbox"
              checked={s.voice}
              onChange={(e) => {
                set({ voice: e.target.checked });
                if (e.target.checked) prepareCues({ ...s, voice: true });
              }}
            />
            <span>Say the steps out loud</span>
          </label>
          <label className="tc-opt">
            <input type="checkbox" checked={s.gamepadRemote} onChange={(e) => set({ gamepadRemote: e.target.checked })} />
            <span>
              Use the gamepad remote
              <span className="tc-opt-hint">LB and RB together start the test you picked; X stops it.</span>
            </span>
          </label>
          <button type="button" className="btn small tc-opts-reset" onClick={() => set({ ...RUN_DEFAULTS })}>
            Reset run options
          </button>
        </div>
      )}
    </>
  );
}
