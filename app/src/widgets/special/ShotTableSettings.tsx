// The shot table's settings form (the card and the Shooter & Vision page).
import type { WidgetSettingsProps } from '../../dashboard/types';
import { NumberInput, Row, TopicInput, TunablePicker } from '../../components/pickers';
import { useRobot } from '../../robot/store';
import { SHOT_TABLE_DEFAULTS } from '../../tuning/shotTable';
import { useShooterTopic } from '../../tuning/shooterTopics';
import { DEFAULT_SPEED_UNITS, unitsSent } from '../../tuning/speedUnits';
import type { ShotTableWidgetConfig } from './shotTableConfig';
import { MechanismRow } from './TunerWidgets';

export function ShotTableSettings({ config: raw, setConfig }: WidgetSettingsProps<ShotTableWidgetConfig>) {
  const config: ShotTableWidgetConfig = { ...SHOT_TABLE_DEFAULTS, ...raw };
  const byRole = 'Leave empty to find it automatically.';
  const d = SHOT_TABLE_DEFAULTS;
  const group = (config.group ?? '').trim();
  const range = useShooterTopic(config.rangeTopic, d.rangeTopic, 'range', group).name;
  const target = useShooterTopic(config.targetTopic, d.targetTopic, 'target', group).name;
  const actual = useShooterTopic(config.actualTopic, d.actualTopic, 'actual', group).name;
  const units = useRobot((s) => unitsSent(s.topics, [target, actual]));
  return (
    <div className="form-grid">
      <Row label="Table tunable" hint="A list of rows, each with a distance (in) and a speed. In the code: a double[][].">
        <TunablePicker value={config.tunableId} onChange={(v) => setConfig({ tunableId: v })} accept={(f) => f.type === 'double[][]' || f.type === 'int[][]'} autoLabel="(Automatic: SHOT_TABLE)" />
      </Row>
      <MechanismRow value={config.group} onChange={(g) => setConfig({ group: g })} />
      <Row label="Range topic" hint={byRole}>
        <TopicInput value={config.rangeTopic} onChange={(v) => setConfig({ rangeTopic: v })} reads={range} />
      </Row>
      <Row label="Target speed topic" hint={byRole}>
        <TopicInput value={config.targetTopic} onChange={(v) => setConfig({ targetTopic: v })} reads={target} />
      </Row>
      <Row label="Actual speed topic" hint={byRole}>
        <TopicInput value={config.actualTopic} onChange={(v) => setConfig({ actualTopic: v })} reads={actual} />
      </Row>
      <Row label="Robot record button" hint="When on, Record row also presses this robot button so the robot logs the row.">
        <div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}>
          <input type="checkbox" checked={config.pressRobotButton} onChange={(e) => setConfig({ pressRobotButton: e.target.checked })} aria-label="Also press the robot button" />
          <TopicInput value={config.recordButtonTopic} onChange={(v) => setConfig({ recordButtonTopic: v })} reads={config.pressRobotButton ? undefined : ''} />
        </div>
      </Row>
      <Row label={`Speed limits (${units})`} hint={units === DEFAULT_SPEED_UNITS ? 'Rows outside get a warning.' : `Rows outside get a warning. The built-in limits are for ${DEFAULT_SPEED_UNITS} and do not count here: type your own.`}>
        <div className="row">
          <NumberInput value={config.minSpeed} onChange={(v) => setConfig({ minSpeed: v })} ariaLabel={`Lowest speed (${units})`} /> to{' '}
          <NumberInput value={config.maxSpeed} onChange={(v) => setConfig({ maxSpeed: v })} ariaLabel={`Highest speed (${units})`} />
        </div>
      </Row>
      <Row label="Replace within (in)" hint="Record row replaces the nearest row closer than this; otherwise it adds a row.">
        <NumberInput value={config.replaceWithin} onChange={(v) => setConfig({ replaceWithin: v })} min={0} step={0.5} ariaLabel="Replace within (in)" />
      </Row>
      <Row label="Chart">
        <label className="checkbox">
          <input type="checkbox" checked={config.showChart} onChange={(e) => setConfig({ showChart: e.target.checked })} /> Show the chart
        </label>
      </Row>
    </div>
  );
}
