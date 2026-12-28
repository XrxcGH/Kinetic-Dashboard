// Chooser group / auto selector: every chooser topic (kind 'chooser') as a segmented control or a dropdown (like the
// Auto Mode chooser of an FRC dashboard).  The control always shows the option the robot reports, so it needs no
// round mark beside it: a pick moves only once the robot has taken it, and while it is sent the buttons dim.
import { useId, useState } from 'react';
import { AUTO_TOPICS } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot, useTopicInfo } from '../../robot/store';
import { useRobotLive } from '../../robot/selectors';
import { sayAllianceLocked, useMatchAllianceLocked } from '../../robot/alliance';
import { allianceChoiceNote, parseAlliance, robotAlliance } from '../../robot/allianceRule';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { notifyError } from '../../components/toast';
import { pick, useTopicNamesOfKind } from '../../robot/discover';
import { Row, TopicListInput } from '../../components/pickers';
import { InlineState } from '../../components/panelKit';
import { AutoNoticeCallout } from '../../components/AutoNoticeCallout';
import { OptionMark } from '../../components/AllianceMark';
import { MissingState, shortName, useOpModeSeen, WidgetState } from '../basic/common';
import '../../components/panelKit.css';
import './chooser.css';

export function ChooserControl({ name, label }: { name: string; label?: string }) {
  const info = useTopicInfo(name);
  const value = useThrottledTopic(name);
  const [busy, setBusy] = useState(false);
  const options = (info?.meta?.options as string[] | undefined) ?? [];
  // While the note names the robot's alliance, the buttons show that one: a default does not reach this topic at once.
  const allianceNote = useRobot((s) => (name === AUTO_TOPICS.alliance ? allianceChoiceNote(robotAlliance(s.topics, s.values)) : null));
  const robotValue = useRobot((s) => (allianceNote ? robotAlliance(s.topics, s.values).value : null));
  const cur = options.find((o) => robotValue && parseAlliance(o) === robotValue) ?? (typeof value === 'string' ? value : '');
  // The robot takes no alliance while an OpMode runs, so a click would show one that it does not use.
  const running = useMatchAllianceLocked();
  const locked = running && name === AUTO_TOPICS.alliance && options.some((o) => parseAlliance(o));
  const set = async (v: string) => {
    if (busy) return;
    if (locked) return sayAllianceLocked();
    setBusy(true);
    try {
      const r = await useRobot.getState().setTopic(name, v);
      if (!r.ok) throw new Error(r.error || 'refused');
    } catch (e) {
      notifyError(`Could not set ${name}`, e);
    } finally {
      setBusy(false);
    }
  };
  const title = label ?? shortName(name);
  const useSeg = options.length > 0 && options.length <= 4 && options.join('').length <= 36;
  const readOnly = !!info && !info.writable;
  // A chosen topic that this robot does not publish (its full topic list arrived without it).
  const note = locked ? `${allianceNote ? `${allianceNote} ` : ''}Locked while the OpMode runs.` : allianceNote;
  const noteId = useId();
  const missing = useRobot((s) => !info && s.topicsListed && s.values[name] === undefined && s.source === 'live');
  if (missing)
    return (
      <div className="sp-chooser">
        <div className="sp-chooser-head">
          <span className="label sp-ellipsis" title={name}>
            {title}
          </span>
        </div>
        <MissingState topic={name} name={title} row compact action={null} />
      </div>
    );
  return (
    <div className="sp-chooser">
      <div className="sp-chooser-head">
        <span className="label sp-ellipsis" title={name}>
          {title}
        </span>
        {readOnly && <span className="badge off">Read-only</span>}
      </div>
      <div className="sp-chooser-row">
        {useSeg ? (
          // Toggle buttons, not radios: each press is a write to the robot (with a pending state), so arrow keys must
          // not change the choice.  While sending, the buttons stay focusable (aria-disabled) so focus is not lost.
          <div className="seg" role="group" aria-label={title} aria-describedby={note ? noteId : undefined} aria-busy={busy || undefined} style={{ flexWrap: 'wrap', minWidth: 0 }}>
            {options.map((o) => (
              <button
                type="button"
                key={o}
                className={o !== cur ? '' : allianceNote ? 'active unused' : 'active'}
                aria-pressed={o === cur}
                aria-disabled={busy || locked || undefined}
                title={locked ? 'Locked while the OpMode runs: stop it, or change the alliance in INIT.' : undefined}
                disabled={!info?.writable}
                onClick={() => set(o)}
              >
                <OptionMark option={o} options={options} />
                {o}
              </button>
            ))}
          </div>
        ) : (
          <select className="select" value={cur} disabled={busy || locked || !info?.writable} onChange={(e) => set(e.target.value)} aria-label={title} aria-describedby={note ? noteId : undefined} style={{ flex: 1, minWidth: 0, width: '100%' }}>
            {!options.includes(cur) && <option value={cur}>{cur || '(none)'}</option>}
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        )}
        {/* Beside the buttons where it fits, so that it moves nothing below the card. */}
        {note && (
          <span id={noteId} className="hint sp-chooser-note" role="status">
            {note}
          </span>
        )}
        <span className="sr-only" role="status">
          {busy ? 'Sending to the robot' : ''}
        </span>
      </div>
    </div>
  );
}

export interface ChooserGroupConfig {
  topics: string[] | null;
}

/**
 * Every chooser of the robot.  On a dashboard card the offline, waiting, and empty states are the widget-size
 * WidgetState (it needs the card's fixed height); with `compact` (a page panel that grows with its content) they are a
 * one-row InlineState with the hint written out.
 */
export function ChooserGroup({ topics, compact }: { topics: string[] | null; compact?: boolean }) {
  const auto = useTopicNamesOfKind('chooser');
  const list = pick(topics, auto);
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const opModeSeen = useOpModeSeen();
  const State = compact ? InlineState : WidgetState;
  const offlineHint = 'Connect to the robot to choose its route, alliance, and other options.';
  // Both forms say so when the robot answers without the Kinetic library (WidgetState's own offline title, or InlineState's).
  if (!live) return compact ? <InlineState kind="offline" what="its choosers" title="Waiting for the robot" hint={offlineHint} /> : <WidgetState kind="offline" hint={offlineHint} />;
  if (!list.length)
    // Robot code usually offers its choosers in an Autonomous OpMode's INIT, so before one runs the list says "yet".
    return listed && !opModeSeen ? (
      <State kind="waiting" icon="list" title="No choices yet" hint="Choices usually appear when an Autonomous OpMode is in INIT." />
    ) : listed ? (
      <State
        kind="empty"
        icon="list"
        title="No choosers on this robot"
        hint="Routes, alliance, and start side show here when the robot code offers them with Kinetic.chooser(...)."
      />
    ) : (
      <State kind="waiting" icon="list" title="Looking for choosers" hint="Connected. Waiting for the robot's list of topics." />
    );
  return (
    <div className="col" style={{ gap: 8 }}>
      {/* On a page (compact) the OpMode runner beside it says it. */}
      {!compact && <AutoNoticeCallout />}
      {list.map((n) => (
        <ChooserControl key={n} name={n} />
      ))}
    </div>
  );
}

function ChooserGroupWidget({ config }: WidgetProps<ChooserGroupConfig>) {
  return (
    <div className="sp-bleed ws-host">
      <ChooserGroup topics={config.topics} />
    </div>
  );
}

function ChooserGroupSettings({ config, setConfig }: WidgetSettingsProps<ChooserGroupConfig>) {
  return (
    <div className="form-grid">
      <Row label="Choosers">
        <TopicListInput value={config.topics} onChange={(v) => setConfig({ topics: v })} autoText="Automatic: every chooser topic" filter={(t) => t.kind === 'chooser'} />
      </Row>
    </div>
  );
}

export const chooserGroupWidget: WidgetDefinition<ChooserGroupConfig> = {
  type: 'chooserGroup',
  name: 'Chooser group',
  category: 'Inputs',
  description: 'Every chooser (route, alliance, and so on) as buttons or a dropdown, like an auto selector.',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 2 },
  icon: 'dropdown',
  defaultConfig: (topic) => ({ topics: topic && topic.kind === 'chooser' ? [topic.name] : null }),
  fit: (t) => (t.kind === 'chooser' ? 6 : 0),
  component: ChooserGroupWidget,
  settings: ChooserGroupSettings,
};
