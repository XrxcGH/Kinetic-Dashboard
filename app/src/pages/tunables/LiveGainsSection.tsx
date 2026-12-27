// The live Kinetic.pidf gains on the Tunables page.
import { memo, useState } from 'react';
import type { TopicInfo } from '@shared/protocol';
import { useGainStarts } from '../../robot/gainStarts';
import { useRobot } from '../../robot/store';
import { TopicNumberEditor, formatTunableValue, useLiveTuningLocked } from '../../components/tunables/TunableEditor';
import { LOCK_REASON, rangeText } from '../../components/tunables/tunableMeta';
import { revertGain } from '../../components/tunables/revertAll';
import { plural } from '../../lib/text';
import { IC, Icon, softBreaks } from '../../components/tunables/parts';

/** Gain name for a live gain topic: its meta.gain (kP, kI, kD, kF), else the last segment of the topic name. */
function gainName(t: TopicInfo): string {
  const g = t.meta?.gain;
  return typeof g === 'string' && g ? g : (t.name.split('/').pop() ?? t.name);
}

/** What the page calls a live gain: its group and gain name, such as "Arm kP". */
export function gainLabel(t: TopicInfo): string {
  const group = (typeof t.meta?.group === 'string' && t.meta.group) || t.name.split('/')[0];
  return `${group} ${gainName(t)}`;
}

/** The status and Revert cells of a live gain row, the same as a normal tunable's. */
function GainStatus({ name, label, modified }: { name: string; label: string; modified: boolean }) {
  const start = useGainStarts((s) => s.starts[name]);
  const connected = useRobot((s) => s.status === 'connected');
  const locked = useLiveTuningLocked();
  const [busy, setBusy] = useState(false);
  const revert = async () => {
    setBusy(true);
    try {
      await revertGain(name, label);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="tn-status-cell">
        {start !== undefined && (
          <div className="tn-default mono" title="The value when Kinetic connected to the robot">
            <span className="tn-default-label">Started at</span> <span className="tn-default-value">{formatTunableValue(start)}</span>
          </div>
        )}
        <div className="tn-states">
          {modified && (
            <span className="badge info tn-state" title="Differs from the value when Kinetic connected to the robot">
              <Icon d={IC.pencil} size={12} /> Modified
            </span>
          )}
        </div>
      </div>
      <div className="tn-actions">
        <button
          className={`btn small ghost icon tn-revert ${modified ? '' : 'idle'} ${busy ? 'busy' : ''}`}
          disabled={!connected || locked || !modified || busy}
          onClick={revert}
          title={locked ? `${LOCK_REASON.liveTuning}.` : 'Revert: back to the value when Kinetic connected to the robot'}
          aria-label={`Revert ${label}`}
        >
          {!busy && <Icon d={IC.revert} size={14} />}
        </button>
      </div>
    </>
  );
}

/**
 * "Live gains from robot code" (Kinetic.pidf(...) topics): number boxes that send a set command each.  The robot does
 * not save them, and sends no default: "Started at" is the first value seen on this connection (robot/gainStarts.ts),
 * and Revert goes back to it.
 */
export const LiveGainsSection = memo(function LiveGainsSection({ topics, modified }: { topics: TopicInfo[]; modified: ReadonlySet<string> }) {
  const [collapsed, setCollapsed] = useState(false);
  const retakenAt = useGainStarts((s) => s.retakenAt);
  const modifiedCount = topics.filter((t) => modified.has(t.name)).length;
  return (
    <section className={`tn-group ${collapsed ? 'collapsed' : ''}`} data-group="live-gains">
      <button className="tn-group-head" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}>
        <span className={`tn-caret ${collapsed ? '' : 'open'}`} aria-hidden="true">
          <Icon d={IC.chevron} size={14} />
        </span>
        <span className="tn-group-name truncate">
          <strong>Live gains from robot code</strong>
        </span>
        <span className="tn-group-meta">
          {modifiedCount > 0 && (
            <span className="badge info">
              <Icon d={IC.pencil} size={12} /> {modifiedCount} modified
            </span>
          )}
          <span className="tn-group-count">{plural(topics.length, 'gain')}</span>
        </span>
      </button>
      {!collapsed && (
        <div className="tn-group-body">
          <p className="tn-group-desc">Not saved on the robot: set the starting value in Kinetic.pidf(...).</p>
          {retakenAt !== null && (
            <p className="tn-group-desc" role="status">
              Kinetic connected again at {new Date(retakenAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, so Started at is the value each gain had then.
              Changes from before no longer read Modified.
            </p>
          )}
          {topics.map((t) => {
            const label = gainLabel(t);
            const m = t.meta ?? {};
            const range = rangeText({ name: t.name, type: 'double', declared: true, min: m.min, max: m.max, step: m.step, units: m.units });
            return (
              <div className={`tn-row ${modified.has(t.name) ? 'modified' : ''}`} key={t.name} data-topic={t.name}>
                <div className="tn-name-cell">
                  <div className="tn-name-line">
                    <span className="tn-name tn-label" title={t.name}>
                      {label}
                    </span>
                    <span className="chip tn-type">{t.type}</span>
                  </div>
                  <div className="tn-java mono" title={t.name}>
                    {softBreaks(t.name)}
                  </div>
                  {range && (
                    <div className="tn-meta-chips">
                      <span className="chip tn-meta-chip" title="Range from the robot code">
                        {range}
                      </span>
                    </div>
                  )}
                </div>
                <div className="tn-edit-cell">
                  <TopicNumberEditor topic={t} label={label} />
                </div>
                <GainStatus name={t.name} label={label} modified={modified.has(t.name)} />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
});
