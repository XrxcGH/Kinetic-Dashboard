// The 3D Field page's match score: the red and blue numbers of a topic the user picks (none by default), live or
// replayed. The words Red and Blue name each side, so color is never the only sign. The choice is kept on this computer.
import { useEffect, useId, useState } from 'react';
import { readScore } from '../../field/3d/score';
import { readJSON, writeJSON } from '../../lib/storage';
import { useRobot } from '../../robot/store';
import { addField3dAuditStates } from './auditStates';
import { FIELD3D_TEXT } from './field3dText';

const SCORE_KEY = 'kinetic.field3d.scoreTopic';
/** The UI audit's stand-in score (its state only; nothing saved). */
const AUDIT_SCORE = { topic: 'Match/Score', value: [128, 97] };

export default function ScoreControl() {
  const id = useId();
  const [saved, setSaved] = useState(() => {
    const v = readJSON<unknown>(SCORE_KEY, '');
    return typeof v === 'string' ? v : '';
  });
  const [audit, setAudit] = useState(false);
  const topic = audit ? AUDIT_SCORE.topic : saved;
  const topics = useRobot((s) => s.topics);
  const live = useRobot((s) => (topic ? s.values[topic] : undefined));
  const names = Object.values(topics).filter((t) => t.type === 'double[]').map((t) => t.name).sort((a, b) => a.localeCompare(b));
  const [red, blue] = readScore(audit ? AUDIT_SCORE.value : live);

  useEffect(() => {
    let off: (() => void) | null = null;
    let gone = false;
    queueMicrotask(() => {
      if (!gone) off = addField3dAuditStates('s25-score', [{ name: 'Score: shown', enter: () => setAudit(true) }]);
    });
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  return (
    <div className="f3-score" data-f3-score>
      <div className="f3-score-pick">
        <label htmlFor={id}>{FIELD3D_TEXT.scoreTopic}</label>
        <select
          id={id}
          className="select small"
          value={topic}
          onChange={(e) => {
            setAudit(false);
            setSaved(e.currentTarget.value);
            writeJSON(SCORE_KEY, e.currentTarget.value);
          }}
        >
          <option value="">{FIELD3D_TEXT.scoreNone}</option>
          {topic && !names.includes(topic) && <option value={topic}>{FIELD3D_TEXT.scoreMissing(topic)}</option>}
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>
      {topic && (
        <>
          <Side name={FIELD3D_TEXT.scoreRed} value={red} mark="f3-score-mark" />
          <Side name={FIELD3D_TEXT.scoreBlue} value={blue} mark="f3-score-mark is-blue" />
        </>
      )}
    </div>
  );
}

function Side({ name, value, mark }: { name: string; value: number | null; mark: string }) {
  return (
    <span className="f3-score-side">
      <span className={mark} aria-hidden />
      <span>{name}</span>
      {value === null ? (
        <strong>
          <span aria-hidden>–</span>
          <span className="sr-only">{FIELD3D_TEXT.scoreNoValue}</span>
        </strong>
      ) : (
        <strong>{Math.round(value * 100) / 100}</strong>
      )}
    </span>
  );
}
