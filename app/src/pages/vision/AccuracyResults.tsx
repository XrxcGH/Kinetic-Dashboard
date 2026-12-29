// The accuracy test's results per mark, and the estimator std devs and distance scale they suggest.
import { useId } from 'react';
import { Icon } from '../../components/icons';
import { ESTIMATOR_KD_IN2, FIT_MIN_SPAN_IN, MEGATAG2_HEADING_STD, MIN_SAMPLES, distanceFactor, expectedError, suggestStdDevs, type DistanceScaleFit, type Mark, type MarkStats } from '../../tuning/visionAccuracy';
import { deg } from '../../lib/num';
import { markFloorWords } from './accuracyFlow';
import { fmt } from './AccuracyParts';

/** A distance scale in words: "46,500 in²". */
export const kdWords = (kdIn2: number) => `${kdIn2.toLocaleString('en-US')} in²`;

/** The distance-scale line under the suggestion: the fitted kd, or the default and why there is no fit. */
export function fitWords(fit: DistanceScaleFit): string {
  if (fit.ok) {
    const at = `${fit.marks} mark${fit.marks === 1 ? '' : 's'} at ${fit.distances} distances`;
    return `Distance scale: kd ${kdWords(fit.kdIn2)}, fitted from ${at} (the default is ${kdWords(ESTIMATOR_KD_IN2)}).`;
  }
  const keep = `Distance scale: the default, kd ${kdWords(ESTIMATOR_KD_IN2)}.`;
  if (fit.problem === 'flat') return `${keep} The error did not grow with distance at these marks, so there is no scale to fit.`;
  if (fit.problem === 'steep')
    return `${keep} The error grew faster with distance than the estimator's model allows, so no fit is suggested. Record a mark closer to the tag, or record again.`;
  return `${keep} Record marks at two distances at least ${FIT_MIN_SPAN_IN} in apart to fit your own.`;
}

export function AccuracyResults({ results, tagId }: { results: readonly { mark: Mark; stats: MarkStats }[]; tagId: number }) {
  const uid = useId();
  return (
    <section className="col" aria-labelledby={`${uid}-res`} style={{ gap: 'var(--space-2)' }}>
      <h3 id={`${uid}-res`} className="vp-acc-title">
        Results
      </h3>
      {results.length === 0 ? (
        <p className="hint vp-acc-note">No mark recorded yet. Each recorded mark adds a row here.</p>
      ) : (
        <div className="table-box vp-acc-table" tabIndex={0} role="region" aria-labelledby={`${uid}-res`} data-vp="accuracy-results">
          <table className="table vp-acc-grid">
            <thead>
              <tr>
                <th scope="col">Mark</th>
                <th scope="col">Samples</th>
                <th scope="col">Dropout</th>
                <th scope="col">Bias</th>
                <th scope="col">Std dev</th>
                <th scope="col">Expected error (estimate)</th>
              </tr>
            </thead>
            <tbody>
              {results.map(({ mark: m, stats: s }) => (
                <tr key={m.id}>
                  <td>
                    {markFloorWords(m, tagId)}
                    {!s.enough && (
                      <>
                        {' '}
                        <span className="badge warn">
                          <Icon name="alert" size={12} /> Too few
                        </span>
                      </>
                    )}
                  </td>
                  <td className="mono vp-acc-nowrap">
                    {s.samples} of {s.frames}
                  </td>
                  <td className="mono vp-acc-nowrap">{fmt(s.dropout * 100, 0)}%</td>
                  <td className="mono">
                    x {fmt(s.bias.xIn, 2)}, y {fmt(s.bias.yIn, 2)} in; heading {fmt(deg(s.bias.headingRad), 1)}°
                  </td>
                  <td className="mono">
                    x {fmt(s.sd.xIn, 2)}, y {fmt(s.sd.yIn, 2)} in; heading {fmt(deg(s.sd.headingRad), 1)}°
                  </td>
                  <td className="mono">{fmt(expectedError(m.distanceIn).totalIn, 2)} in</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint vp-acc-note">
        Bias is the mean vision pose minus the mark; std dev is its spread; dropout is the share of frames with no valid
        vision pose. The expected error is the pinhole estimate from 1 px of tag size and 1° of bearing (an estimate, not a
        measurement).
      </p>
    </section>
  );
}

export function AccuracySuggestion({
  suggestion,
  fit,
  snippet,
  onCopy,
}: {
  /** Null until a mark has enough samples. */
  suggestion: ReturnType<typeof suggestStdDevs>;
  fit: DistanceScaleFit;
  /** The Java lines to paste. */
  snippet: string;
  onCopy(): void;
}) {
  const uid = useId();
  return (
    <section className="vp-acc-suggest" aria-labelledby={`${uid}-sug`}>
      <h3 id={`${uid}-sug`} className="vp-acc-title">
        Suggested estimator std devs
      </h3>
      {suggestion ? (
        <>
          <p className="vp-acc-note">
            x {suggestion.xIn} in, y {suggestion.yIn} in, heading {suggestion.headingRad} rad, from {suggestion.marks} mark
            {suggestion.marks === 1 ? '' : 's'}.
            {suggestion.headingRad === MEGATAG2_HEADING_STD && ' MegaTag 2 only returns the heading that your robot sent, so 999 keeps it out of the fused heading.'}
          </p>
          <p className="vp-acc-note" data-vp="accuracy-fit">
            {fitWords(fit)}
          </p>
          <div className="vp-acc-code">
            <code className="mono">{snippet}</code>
            <button type="button" className="btn small" onClick={onCopy}>
              <Icon name="copy" size={14} /> Copy
            </button>
          </div>
        </>
      ) : (
        <p className="hint vp-acc-note">Record at least one mark with {MIN_SAMPLES} or more samples to get a suggestion.</p>
      )}
      <p className="hint vp-acc-note">
        Each mark&apos;s error (bias and std dev together) is divided by the estimator&apos;s distance factor, 1 + d²/kd, using the
        mark&apos;s distance as the tag range; the suggestion is their root mean square, for one tag in view. The estimator scales
        it by multiTagScale when it sees two or more tags. The distance scale kd is fitted from the marks&apos; position error
        against d² when their distances span at least {FIT_MIN_SPAN_IN} in and the error grows with distance as the model
        expects; otherwise it is the default,{' '}
        {`${kdWords(ESTIMATOR_KD_IN2)} (a factor of ${fmt(distanceFactor(60), 2)} at 60 in).`}
      </p>
    </section>
  );
}
