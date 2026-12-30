// The saved results of the checklists with one name, in the question which of them a checklist without a path belongs to:
// each one can be continued or deleted.  Kinetic never deletes one by itself: another window can have it open.
import { useRef, useState, type MouseEvent } from 'react';
import { isStrayClick } from '../../components/Menu';
import { plural } from '../../lib/text';
import { deleteSaved, type SavedSession } from './session';

const startedText = (at: string) => (Number.isNaN(Date.parse(at)) ? '' : `, started ${new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`);

export function SavedLists({ name, saved, same, open, go }: {
  name: string;
  saved: SavedSession[];
  /** The first one has the title of this checklist: it gets the focus.  Enter never continues with another title. */
  same: boolean;
  /** The one that is open in this window. */
  open?: string;
  go(key: string): void;
}) {
  const [left, setLeft] = useState(saved);
  const [asked, setAsked] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** When the buttons last changed: the second click of a double click on Delete must not land on "Delete the results". */
  const changedAt = useRef(-Infinity);
  const press = (run: () => void) => (e: MouseEvent) => {
    if (!isStrayClick(e, changedAt.current)) run();
  };
  /** The button that was pressed goes away: the focus stays in the dialog. */
  const focusOn = (find: (modal: Element) => HTMLElement | null | undefined) => {
    const modal = box.current?.closest('.modal');
    requestAnimationFrame(() => modal && find(modal)?.focus());
  };
  const ask = (key: string) => {
    changedAt.current = performance.now();
    setAsked(key);
  };
  const remove = (key: string) => {
    changedAt.current = performance.now();
    deleteSaved(key);
    setAsked(null);
    setLeft((l) => l.filter((s) => s.key !== key));
    focusOn((m) => m.querySelector<HTMLElement>('.modal-actions .primary'));
  };
  const keep = (label: string) => {
    changedAt.current = performance.now();
    setAsked(null);
    focusOn((m) => [...m.querySelectorAll<HTMLElement>('.td-saved button')].find((b) => b.getAttribute('aria-label') === `Delete ${label}`));
  };
  if (!left.length) return <span>No saved results are left for the name "{name}".</span>;
  return (
    <div className="col" ref={box}>
      <span>
        Results are saved for a checklist with the name "{name}". Kinetic cannot tell here whether it is this one or the checklist of another robot. Continue only
        when it is the same checklist of the same robot.
      </span>
      <ul className="td-saved">
        {left.map((s) => {
          const label = s.title + (s.key === name ? '' : s.key.slice(name.length));
          const what = s.results ? `${plural(s.results, 'step')} with results` : 'no results yet';
          return (
            <li key={s.key}>
              <span className="td-saved-text">
                <strong>{label}</strong>: {what}
                {startedText(s.startedAt)}
                {s.key === open && ', open here'}
              </span>
              {asked === s.key ? (
                // Its own key: React would otherwise reuse the two buttons, and the focus would stay on the second one.
                <span className="row" key="ask">
                  <button type="button" autoFocus className="btn small" aria-label={`Keep ${label}`} onClick={press(() => keep(label))}>
                    Keep
                  </button>
                  <button type="button" className="btn small stop" aria-label={`Delete the results of ${label}`} onClick={press(() => remove(s.key))}>
                    Delete the results
                  </button>
                </span>
              ) : (
                <span className="row" key="row">
                  <button type="button" autoFocus={same && s === saved[0]} className="btn small" aria-label={`Continue ${label}`} onClick={press(() => go(s.key))}>
                    Continue
                  </button>
                  {s.key !== open && (
                    <button type="button" className="btn small ghost" aria-label={`Delete ${label}`} onClick={press(() => (s.results ? ask(s.key) : remove(s.key)))}>
                      Delete
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <span>A separate checklist begins without results, and Kinetic keeps the saved ones.</span>
    </div>
  );
}
