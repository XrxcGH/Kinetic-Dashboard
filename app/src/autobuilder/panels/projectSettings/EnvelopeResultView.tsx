// The live size check under the extensions.
import type { EnvelopeResult } from '../../../practice/legality';
import { formatNumber } from '../logic';

export const inchText = (v: number | null) => (v === null ? 'Not known' : `${formatNumber(v, 2)} in`);

/** The words for one envelope size against its limit: "26 in (limit 24 in)". */
function sizeText(v: number | null, limit: number | undefined): string {
  if (limit === undefined) return inchText(v);
  return v === null ? `Not known (limit ${formatNumber(limit, 2)} in)` : `${formatNumber(v, 2)} in (limit ${formatNumber(limit, 2)} in)`;
}

/** One line of the check: a glyph and the words (the glyph is decoration; the words say the state). */
function EnvLine({ kind, children }: { kind: 'warn' | 'ok' | 'info'; children: string }) {
  return (
    <p className={`ab-env-line ${kind}`}>
      <span aria-hidden>{kind === 'warn' ? '⚠' : kind === 'ok' ? '✓' : '?'}</span>
      <span>{children}</span>
    </p>
  );
}

/** The live check under the list: its status line, the three sizes against the box, and the issues the sizes do not say. */
export function EnvelopeResultView({ result }: { result: EnvelopeResult }) {
  const kind = result.status === 'risk' ? 'warn' : result.status === 'inside' ? 'ok' : 'info';
  const rows: {
    key: 'length' | 'width' | 'height';
    label: string;
    value: number | null;
    limit: number | undefined;
  }[] = [
    {
      key: 'length',
      label: 'Front to back',
      value: result.lengthIn,
      limit: result.limits?.lengthIn,
    },
    {
      key: 'width',
      label: 'Side to side',
      value: result.widthIn,
      limit: result.limits?.widthIn,
    },
    {
      key: 'height',
      label: 'Height',
      value: result.heightIn,
      limit: result.limits?.heightIn,
    },
  ];
  // an "over" issue is its size row below (with the rule); the others are listed under the sizes
  const notes = result.issues.filter((i) => i.kind !== 'over');
  return (
    <div className="ab-env-result" role="status" aria-live="polite" data-envelope-status={result.status}>
      <EnvLine kind={kind}>{result.text}</EnvLine>
      {(result.status !== 'none' || result.heightIn !== null) && (
        <dl className="ab-env-sizes">
          {rows.map((s) => (
            <div key={s.key} className={result.over[s.key] ? 'over' : undefined}>
              <dt>{s.label}</dt>
              <dd>
                {result.over[s.key] && (
                  <span className="ab-env-over">
                    <span aria-hidden>⚠</span> Over, risk of {result.box?.rule}:{' '}
                  </span>
                )}
                <span className="mono">{sizeText(s.value, s.limit)}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {notes.length > 0 && (
        <ul className="ab-env-notes">
          {notes.map((n, i) => (
            <li key={i}>
              <EnvLine kind={n.kind === 'software' ? 'warn' : 'info'}>{n.text}</EnvLine>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
