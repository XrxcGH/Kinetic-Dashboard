// Chooser group / auto selector: every chooser topic (kind 'chooser') as a segmented control or a dropdown.
import { useState } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot, useTopicInfo, useTopicValue } from '../../robot/store';
import { notifyError } from '../../components/toast';
import { pick, useTopicNamesOfKind } from '../../special/discover';
import { Row, TopicListInput } from '../../special/pickers';
import '../../special/special.css';

export function ChooserControl({ name, label }: { name: string; label?: string }) {
  const info = useTopicInfo(name);
  const value = useTopicValue(name);
  const [busy, setBusy] = useState(false);
  const options = (info?.meta?.options as string[] | undefined) ?? [];
  const cur = typeof value === 'string' ? value : '';
  const set = async (v: string) => {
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
  const title = label ?? name.split('/').pop() ?? name;
  const useSeg = options.length > 0 && options.length <= 4 && options.join('').length <= 36;
  return (
    <div className="col" style={{ gap: 4, minWidth: 0 }}>
      <div className="row" style={{ gap: 6 }}>
        <span className="label sp-ellipsis" title={name}>
          {title}
        </span>
        {busy && <span className="spinner" aria-label="Sending" />}
      </div>
      {useSeg ? (
        <div className="seg" role="radiogroup" aria-label={title} style={{ flexWrap: 'wrap' }}>
          {options.map((o) => (
            <button key={o} className={o === cur ? 'active' : ''} role="radio" aria-checked={o === cur} disabled={busy || !info?.writable} onClick={() => set(o)}>
              {o}
            </button>
          ))}
        </div>
      ) : (
        <select className="select" value={cur} disabled={busy || !info?.writable} onChange={(e) => set(e.target.value)} aria-label={title} style={{ width: '100%' }}>
          {!options.includes(cur) && <option value={cur}>{cur || '(none)'}</option>}
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export interface ChooserGroupConfig {
  topics: string[] | null;
}

export function ChooserGroup({ topics }: { topics: string[] | null }) {
  const auto = useTopicNamesOfKind('chooser');
  const list = pick(topics, auto);
  if (!list.length) return <div className="nodata">No choosers on the robot.</div>;
  return (
    <div className="col" style={{ gap: 10 }}>
      {list.map((n) => (
        <ChooserControl key={n} name={n} />
      ))}
    </div>
  );
}

function ChooserGroupWidget({ config }: WidgetProps<ChooserGroupConfig>) {
  return (
    <div className="sp-fill scroll">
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
  name: 'Choosers (Auto Selector)',
  category: 'Inputs',
  description: 'Every chooser (route, alliance, ...) as buttons or a dropdown, like an auto selector.',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (topic) => ({ topics: topic && topic.kind === 'chooser' ? [topic.name] : null }),
  fit: (t) => (t.kind === 'chooser' ? 6 : 0),
  component: ChooserGroupWidget,
  settings: ChooserGroupSettings,
};
