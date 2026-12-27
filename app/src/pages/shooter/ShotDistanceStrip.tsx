// The shot session's Distances row: the list as typed, the current distance, and "Next distance".
import { useId } from 'react';
import { Icon } from '../../components/panelKit';

export function ShotDistanceStrip({
  text,
  onText,
  dists,
  at,
  now,
  onNext,
}: {
  /** The list as typed ("36, 48, 60"). */
  text: string;
  onText(text: string): void;
  dists: { values: number[]; problems: string[] };
  /** The index in use. */
  at: number;
  /** The distance in use (in), or null with no list. */
  now: number | null;
  onNext(): void;
}) {
  const distId = useId();
  return (
    <div className="sp-strip" role="group" aria-label="Distances">
      <label className="row" style={{ gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
        <span className="label">Distances (in)</span>
        <input
          className="input small mono"
          style={{ width: 200, maxWidth: '100%' }}
          value={text}
          placeholder="36, 48, 60"
          onChange={(e) => onText(e.target.value)}
          aria-invalid={dists.problems.length ? true : undefined}
          aria-describedby={dists.problems.length ? `${distId}-err` : `${distId}-hint`}
          title="The distances you shoot from, set once. Each new row starts with the current one as its taped distance."
        />
      </label>
      {now != null && (
        <span className="kv1" aria-live="polite">
          Now <b>{now} in</b> ({at + 1} of {dists.values.length})
        </span>
      )}
      <button type="button" className="btn small" disabled={dists.values.length < 2} onClick={onNext}>
        <Icon name="target" size={14} /> Next distance
      </button>
      {dists.problems.length > 0 ? (
        <span id={`${distId}-err`} className="hint text-stop" style={{ overflowWrap: 'anywhere', marginLeft: 'auto' }}>
          <span aria-hidden>✕ </span>
          {dists.problems[0]}
        </span>
      ) : (
        <span id={`${distId}-hint`} className="hint" style={{ overflowWrap: 'anywhere', marginLeft: 'auto' }}>
          {now != null ? 'New rows start with this taped distance.' : 'Optional: type the distances you shoot from, such as 36, 48, and 60.'}
        </span>
      )}
    </div>
  );
}
