// Large rate buttons, readable from across the room; they rate the highlighted row (M and N work outside a field).  With
// nothing to rate they are off by aria-disabled (`rate` does nothing), so a focused button keeps the focus.
import type { ResultVocab } from '@shared/season';
import type { SessionShot } from './shotLog';

export function ShotRateButtons({
  made,
  missed,
  missWords,
  target,
  targetN,
  rate,
}: {
  made: ResultVocab;
  missed: ResultVocab | null;
  /** Short, Long, Left, and Right. */
  missWords: readonly ResultVocab[];
  /** The next shot to rate, or null. */
  target: SessionShot | null;
  /** Its row number. */
  targetN: number;
  rate(word: ResultVocab): void;
}) {
  return (
    <div className="ss-rate" role="group" aria-label="Rate the next shot">
      <button
        type="button"
        className="btn ss-rate-btn"
        aria-disabled={!target || undefined}
        onClick={() => rate(made)}
        aria-keyshortcuts="M"
        title={target ? `Mark shot ${targetN} as ${made.label}` : 'Every shot has a result'}
      >
        <span className="ss-rate-sym text-go" aria-hidden>
          {made.symbol}
        </span>
        Made (M)
      </button>
      {missed && (
        <button
          type="button"
          className="btn ss-rate-btn"
          aria-disabled={!target || undefined}
          onClick={() => rate(missed)}
          aria-keyshortcuts="N"
          title={target ? `Mark shot ${targetN} as ${missed.label}` : 'Every shot has a result'}
        >
          <span className="ss-rate-sym text-stop" aria-hidden>
            {missed.symbol}
          </span>
          Missed (N)
        </button>
      )}
      <div className="ss-rate">
        {missWords.map((r) => (
          <button
            key={r.id}
            type="button"
            className="btn ss-rate-btn ss-rate-miss"
            aria-disabled={!target || undefined}
            onClick={() => rate(r)}
            title={target ? `Mark shot ${targetN} as ${r.label}` : 'Every shot has a result'}
          >
            <span className="ss-rate-sym text-warn" aria-hidden>
              {r.symbol}
            </span>
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );
}
