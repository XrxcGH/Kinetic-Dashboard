// Number text and status badges of the accuracy test.
import { Icon, type IconName } from '../../components/icons';
import type { LiveReading } from './accuracyLive';

export const fmt = (v: number, d = 1) => (Number.isFinite(v) ? (Number(v.toFixed(d)) + 0).toFixed(d) : '–');

export interface StatusView {
  icon: IconName;
  kind: 'ok' | 'warn' | 'err' | 'info' | 'off';
  text: string;
}

export function StatusBadge({ s }: { s: StatusView }) {
  return (
    <span className={`badge ${s.kind}`}>
      <Icon name={s.icon} size={12} /> {s.text}
    </span>
  );
}

export function liveStatus(r: LiveReading): StatusView {
  if (r.state === 'noTopic') return { icon: 'x', kind: 'err', text: 'No vision pose topic' };
  if (r.state === 'none') return { icon: 'x', kind: 'warn', text: 'No vision pose: the camera sees no tag' };
  if (r.state === 'stale') return { icon: 'clock', kind: 'warn', text: 'Stale vision pose' };
  return { icon: 'check', kind: 'ok', text: 'Vision pose is current' };
}
