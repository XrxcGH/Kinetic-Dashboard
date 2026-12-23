// The Device Tester's card for a positional servo: Identify, and the range finder with this laptop's saved marks.
import type { DeviceInfo } from '@shared/protocol';
import { num } from '../../lib/num';
import { usePersistentState } from '../../lib/storage';
import { ServoRangeFinder, useServoCommand } from '../../components/ServoRangeFinder';
import { parsePresets, rangeFromMarks, type ServoMarks, type ServoPreset } from '../../components/servoRange';
import { type CardGate, gateReason } from './testerCommands';
import { IdentifyButton, identifyServo } from './DeviceIdentify';
import { LiveLine, StripChart } from './DeviceReadings';

/** What the Hardware page keeps for a servo on this laptop: the marks, the named positions, and the feedback wire. */
interface ServoSaved {
  min: number | null;
  max: number | null;
  presets: ServoPreset[];
  feedback: string | null;
}
const NO_SERVO_SAVED: ServoSaved = { min: null, max: null, presets: [], feedback: null };

export function ServoCard({ d, gate, faulted, analogInputs }: { d: DeviceInfo; gate: CardGate; faulted: boolean; analogInputs: string[] }) {
  const [rawSaved, setSaved] = usePersistentState<ServoSaved>(`kinetic.hw.servoRange.${d.name}`, NO_SERVO_SAVED);
  const saved: ServoSaved = rawSaved && typeof rawSaved === 'object' ? rawSaved : NO_SERVO_SAVED;
  const marks: ServoMarks = { min: num(saved.min) ?? null, max: num(saved.max) ?? null };
  const presets = parsePresets(saved.presets);
  const feedback = typeof saved.feedback === 'string' ? saved.feedback : null;
  const marked = rangeFromMarks(marks);
  const cmd = useServoCommand(d.name, marked.ok ? marked.range : null);
  const save = (patch: Partial<ServoSaved>) => setSaved({ min: marks.min, max: marks.max, presets, feedback, ...patch });
  // Identify wiggles around where the servo was told to go: this card's last command, else the robot's reading of it
  const from = cmd.from;
  const [gateText, gateId] = gateReason(gate);
  const reason = gateText ?? (from == null ? 'Set a position first: Identify wiggles the servo around where it was told to go' : null);
  return (
    <div className="sp-dev">
      <div className="sp-dev-head">
        <span className="sp-dev-name sp-ellipsis" title={d.name}>
          {d.name}
        </span>
        <span className="badge off">Servo</span>
      </div>
      <div className="sp-dev-tools">
        <IdentifyButton
          name={d.name}
          reason={reason}
          describedBy={gateId}
          run={async () => {
            if (from == null) return;
            cmd.setPos(await identifyServo(d.name, from));
          }}
        />
      </div>
      <ServoRangeFinder
        cmd={cmd}
        reason={gateText}
        describedBy={gateId}
        faulted={faulted}
        marks={marks}
        onMarks={(m) => save({ min: m.min, max: m.max })}
        presets={presets}
        onPresets={(p) => save({ presets: p })}
        analogInputs={analogInputs}
        feedback={feedback}
        onFeedback={(f) => save({ feedback: f })}
        compact
      />
      <StripChart name={d.name} kind="servo" />
      <LiveLine name={d.name} />
    </div>
  );
}
