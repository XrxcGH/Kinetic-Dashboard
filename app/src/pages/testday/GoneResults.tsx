// The results whose step is gone, at the end of the Test Day list: what each one holds, and a way to put it on a step or
// to delete it.  Nothing here changes without a click.
import { useState } from 'react';
import type { Checklist, ChecklistItem } from './parse';
import { emptyResult, GONE_TITLE, goneText, NO_WORDS, resultText, type GoneResult, type Session } from './session';
import { isWritten, linesOf, stepNumber, stepSections } from './match';
import { BLANK } from './parse';
import { Icon } from '../../components/icons';
import { Captures, STATUS_ICON, STATUS_LABEL } from './ItemCard';

const plain = (md: string) => md.replace(BLANK, '____').replace(/[*`]/g, '');

/** The words of the step it was given to, with its fill-in values. */
export function goneName(g: GoneResult): string {
  if (g.step === undefined) return NO_WORDS;
  let i = 0;
  return g.step.replace(BLANK, () => g.blanks[i++]?.trim() || '____').replace(/[*`]/g, '');
}

function GoneCard({ g, list, session, onPut, onDelete }: { g: GoneResult; list: Checklist; session: Session; onPut(stepId: string): void; onDelete(): void }) {
  // Chosen before: the only step with these words, heading, and lines that has no result yet.  Never by its number, which
  // another step may have now.
  const [pick, setPick] = useState('');
  const sections = stepSections(list);
  const fits = (it: ChecklistItem) => it.text === g.step && (g.section ?? sections.get(it.id)) === sections.get(it.id) && (g.lines ?? linesOf(it)) === linesOf(it);
  const same = list.items.filter((it) => fits(it) && !isWritten(session.results[it.id] ?? emptyResult(it)));
  const to = list.items.some((it) => it.id === pick) ? pick : same.length === 1 ? same[0].id : '';
  const num = stepNumber(g.id);
  const name = goneName(g);
  const more = goneText(g);
  return (
    <div className={`testday-item td-gone status-${g.status}`} role="group" aria-label={`Result without a step: ${name}`}>
      <div className="testday-item-head">
        <span className={`td-state ${g.status === 'todo' ? '' : g.status}`} aria-hidden>
          {g.status !== 'todo' && <Icon name={STATUS_ICON[g.status]} size={16} />}
        </span>
        <div className="testday-item-text">
          {num && <span className="testday-num mono">{num}</span>}
          {name}
          <span className="td-done">{g.status === 'todo' ? STATUS_LABEL.todo : resultText(g)}</span>
        </div>
      </div>
      {(g.section || more || g.notes.trim() || (g.step === undefined && num)) && (
        <div className="testday-body">
          {g.step === undefined && num && <div className="td-gone-where">It had the number {num}, and the checklist may have changed since.</div>}
          {g.section && <div className="td-gone-where">{`It was under "${plain(g.section)}".`}</div>}
          {more && <div>{more}</div>}
          {g.notes.trim() && <div className="td-gone-notes">{g.notes.trim()}</div>}
        </div>
      )}
      <Captures captures={g.captures} />
      <div className="testday-tools row">
        <select className="select small td-gone-pick" value={to} onChange={(e) => setPick(e.target.value)} aria-label={`Step for this result: ${name}`}>
          <option value="">Choose a step…</option>
          {list.blocks.map((b) => {
            if (b.kind !== 'heading') return null;
            const its = list.items.filter((it) => it.section === b.id);
            return its.length > 0 && <StepOptions key={b.id} label={plain(b.text)} items={its} />;
          })}
          <StepOptions items={list.items.filter((it) => it.section === 'top')} />
        </select>
        <button className="btn small" disabled={!to} onClick={() => onPut(to)} title="Adds this result, its notes, and its captures to the step. Nothing on the step is replaced.">
          Put on this step
        </button>
        <span className="spacer" />
        <button className="btn small ghost" onClick={onDelete} aria-label={`Delete this result: ${name}`}>
          Delete…
        </button>
      </div>
    </div>
  );
}

function StepOptions({ label, items }: { label?: string; items: Checklist['items'] }) {
  const options = items.map((it) => {
    const text = `${it.num ? `${it.num} ` : ''}${plain(it.text)}`;
    return (
      <option key={it.id} value={it.id}>
        {text.length > 80 ? `${text.slice(0, 79)}…` : text}
      </option>
    );
  });
  return label ? <optgroup label={label}>{options}</optgroup> : <>{options}</>;
}

export function GoneResults({ list, session, onPut, onDelete }: {
  list: Checklist;
  session: Session;
  onPut(index: number, stepId: string): void;
  onDelete(index: number): void;
}) {
  const gone = session.gone ?? [];
  if (!gone.length) return null;
  return (
    <section className="td-gone-group" id="td-gone" tabIndex={-1} aria-labelledby="td-gone-title">
      <h2 id="td-gone-title">
        {GONE_TITLE} ({gone.length})
      </h2>
      <p>The checklist changed, so it is not clear where these belong. Put each one on a step, or delete it. When its step is in the file again, a result can come back by itself.</p>
      {gone.map((g, i) => (
        <GoneCard key={`${g.id} ${g.doneAt ?? ''} ${g.notes} ${i}`} g={g} list={list} session={session} onPut={(id) => onPut(i, id)} onDelete={() => onDelete(i)} />
      ))}
    </section>
  );
}
