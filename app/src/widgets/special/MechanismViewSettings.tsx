// The settings of the Mechanism view card: which mechanisms it shows.
import { useId, useMemo, useState, type CSSProperties } from 'react';
import type { TopicInfo } from '@shared/protocol';
import type { WidgetSettingsProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { Row, Seg, NumberInput } from '../../components/pickers';
import { Switch } from '../../components/Switch';
import { Icon } from '../../components/icons';
import { notify } from '../../components/toast';
import { copyAsJava } from './mechanismJava';
import { layoutTree } from './mechanismTree';
import {
  KIND_LABELS, STATS_WINDOWS, VIEW_KINDS, bindItemId, bindingCandidates, discoverItems, resolveItem, viewConfig,
  type MechanismViewConfig, type ViewItem, type ViewKind,
} from './mechanismView';

/** Copies the Copy as Java text, with a toast either way. */
export function copyJava(text: string) {
  if (!text) {
    notify('Nothing to copy yet: the robot has not sent these mechanisms.', 'warn');
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => notify('Copied KineticMechanismView code. Paste it into your OpMode.', 'ok'),
    () => notify('Could not copy to the clipboard.', 'err'),
  );
}

// ------------------------------------------------------------------------------------------------ settings

function itemLabel(topics: Record<string, TopicInfo>, i: ViewItem): string {
  const r = resolveItem(topics, i);
  const what = r.kind === 'tree' ? 'view' : i.source === 'bind' ? `${KIND_LABELS[r.kind].toLowerCase()} on ${i.ref}` : KIND_LABELS[r.kind].toLowerCase();
  return `${r.label} (${what})`;
}

function AddBar({ onAdd }: { onAdd(item: Omit<ViewItem, 'id'>): void }) {
  const id = useId();
  const topics = useRobot((s) => s.topics);
  const names = useMemo(() => bindingCandidates(topics), [topics]);
  const [topic, setTopic] = useState('');
  const [kind, setKind] = useState<ViewKind>('lift');
  const [label, setLabel] = useState('');
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState(0);
  const [units, setUnits] = useState('');
  const [min, setMin] = useState(NaN);
  const [max, setMax] = useState(NaN);
  const [target, setTarget] = useState('');
  const ok = topic.trim() !== '';
  const field: CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2, minWidth: 0 };
  return (
    <div className="col" style={{ gap: 8, minWidth: 0 }} data-mech-view-add data-own-enter>
      <label style={field}>
        <span className="hint">Topic</span>
        <input className="input mono" list={`${id}-topics`} value={topic} placeholder="Any number topic" onChange={(e) => setTopic(e.target.value)} spellCheck={false} />
      </label>
      <datalist id={`${id}-topics`}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <label style={field}>
        <span className="hint">Draw it as</span>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as ViewKind)}>
          {VIEW_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8, minWidth: 0 }}>
        <label style={field}>
          <span className="hint">Name</span>
          <input className="input" value={label} placeholder="Topic's name" onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label style={field}>
          <span className="hint">Units</span>
          <input className="input" value={units} placeholder="in, deg" onChange={(e) => setUnits(e.target.value)} />
        </label>
        <label style={field}>
          <span className="hint">Scale</span>
          <NumberInput value={scale} onChange={(v) => setScale(v === 0 ? 1 : v)} width="100%" ariaLabel="Scale" />
        </label>
        <label style={field}>
          <span className="hint">Offset</span>
          <NumberInput value={offset} onChange={setOffset} width="100%" ariaLabel="Offset" />
        </label>
        <label style={field}>
          <span className="hint">Lower limit</span>
          <NumberInput value={min} onChange={setMin} width="100%" ariaLabel="Lower limit" />
        </label>
        <label style={field}>
          <span className="hint">Upper limit</span>
          <NumberInput value={max} onChange={setMax} width="100%" ariaLabel="Upper limit" />
        </label>
      </div>
      <label style={field}>
        <span className="hint">Target topic (optional, drawn as the ghost)</span>
        <input className="input mono" list={`${id}-topics`} value={target} placeholder="Any number topic" onChange={(e) => setTarget(e.target.value)} spellCheck={false} />
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn small"
          disabled={!ok}
          onClick={() => {
            onAdd({
              source: 'bind',
              ref: topic.trim(),
              kind,
              ...(label.trim() ? { label: label.trim() } : {}),
              ...(scale !== 1 ? { scale } : {}),
              ...(offset !== 0 ? { offset } : {}),
              ...(units.trim() ? { units: units.trim() } : {}),
              ...(Number.isFinite(min) && Number.isFinite(max) && max > min ? { min, max } : {}),
              ...(target.trim() ? { target: target.trim() } : {}),
            });
            setTopic('');
            setLabel('');
            setTarget('');
          }}
        >
          <Icon name="plus" size={14} /> Add the bar
        </button>
      </div>
    </div>
  );
}

export function MechanismViewSettings({ config: raw, setConfig }: WidgetSettingsProps<MechanismViewConfig>) {
  const config = viewConfig(raw);
  const topics = useRobot((s) => s.topics);
  const auto = useMemo(() => discoverItems(topics), [topics]);
  const chosen = config.items;
  const list = chosen ?? auto;
  const set = (items: ViewItem[]) => setConfig({ items });
  const move = (i: number, d: -1 | 1) => {
    const next = list.slice();
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    set(next);
  };
  const copy = () => {
    const resolved = list.filter((i) => !i.hidden).map((i) => resolveItem(topics, i));
    copyJava(copyAsJava(resolved.map((r) => ({ r, layout: r.kind === 'tree' && r.tree ? layoutTree(r.tree, useRobot.getState().values[r.value ?? '']) : null }))));
  };
  return (
    <div className="form-grid">
      <Row label="Show" hint="Every mechanism follows the robot: a new mechanism or view in the robot code is drawn by itself.">
        <Seg
          ariaLabel="Mechanisms to show"
          value={chosen ? 'chosen' : 'all'}
          onChange={(v) => setConfig({ items: v === 'all' ? null : auto.slice() })}
          options={[
            { value: 'all', label: 'Every mechanism' },
            { value: 'chosen', label: 'Chosen ones' },
          ]}
        />
      </Row>
      <Row label="Mechanisms" hint={list.length ? (chosen ? undefined : 'Choose "Chosen ones" to hide, reorder, or remove them.') : 'None yet. Connect to the robot and run an OpMode to list them.'}>
        <div className="col" style={{ gap: 4, minWidth: 0 }} data-mech-view-list>
          {list.map((i, n) => {
            const name = itemLabel(topics, i);
            return (
              <div key={i.id} className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0 }}>
                <Switch checked={!i.hidden} disabled={!chosen} onChange={(on) => set(list.map((x) => (x.id === i.id ? { ...x, hidden: !on } : x)))} ariaLabel={`Show ${name}`} title={i.hidden ? 'Hidden' : 'Shown'} />
                <Icon name="eye" size={14} />
                <span className="sp-ellipsis" title={name} style={{ flex: 1, minWidth: 0 }}>
                  {name}
                </span>
                {chosen && (
                  <>
                    <button type="button" className="btn icon small" aria-label={`Move ${name} up`} title="Move up" disabled={n === 0} onClick={() => move(n, -1)}>
                      ↑
                    </button>
                    <button type="button" className="btn icon small" aria-label={`Move ${name} down`} title="Move down" disabled={n === list.length - 1} onClick={() => move(n, 1)}>
                      ↓
                    </button>
                    <button type="button" className="btn icon small" aria-label={`Remove ${name}`} title="Remove" onClick={() => set(list.filter((x) => x.id !== i.id))}>
                      <Icon name="trash" size={14} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </Row>
      <Row label="Add a drawn bar" hint="Draws any number topic in this card only (nothing is sent to the robot): shown value = topic × scale + offset.">
        <AddBar onAdd={(item) => set([...list, { ...item, id: bindItemId(item.ref, list) } as ViewItem])} />
      </Row>
      <Row label="Details strip" hint="Value, target, error, at target, an error histogram, and mean, RMS, and max error, when the card is big enough.">
        <Switch checked={config.details} onChange={(details) => setConfig({ details })} label="Show the details strip" />
      </Row>
      <Row label="Error statistics over">
        <Seg ariaLabel="Error statistics over" value={config.window} onChange={(window) => setConfig({ window })} options={STATS_WINDOWS.map((x) => ({ value: x.value, label: x.label, title: x.title }))} />
      </Row>
      <Row label="Java" hint="KineticMechanismView builder code that draws these mechanisms, to paste into your OpMode.">
        <div className="row">
          <button type="button" className="btn small" onClick={copy}>
            <Icon name="copy" size={14} /> Copy as Java
          </button>
        </div>
      </Row>
    </div>
  );
}
