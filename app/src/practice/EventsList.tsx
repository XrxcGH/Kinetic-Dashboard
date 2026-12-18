// The Practice Match page's event list (PRACTICE-MATCH-SPEC 4.7, item 7b plan S6): every change with its match time,
// period, achievement, change, and source (you, the robot, the simulator, or the shot log), newest first; Undo for the
// last change (also Ctrl+Z, Command+Z on macOS, ignored while a text field has focus); a notes field; and Clear (with a
// confirmation).  The clock's own marks (START offsets, a STOP Kinetic sent, hands-off checks) are listed with the
// changes, source "Kinetic"; Undo never takes them back.
import { useId } from 'react';
import { Icon } from '../components/icons';
import { askConfirm } from '../components/Modal';
import { shortcutLabel } from '../lib/platform';
import { matchTimeText, undoLabel, type MatchDoc } from './match';
import type { EventSource } from './score';
import { clearMatchSheet, setMatchNotes, undoMatchChange, usePracticeMatch } from './matchStore';

const SOURCE_LABEL: Record<EventSource, string> = { you: 'You', robot: 'Robot', simulator: 'Simulator', shot: 'Shot log' };

/** The newest lines shown (the whole match stays in the sheet). */
const SHOWN = 60;

export function EventsList({ doc, notes }: { doc: MatchDoc; notes: string }) {
  const notesId = useId();
  const log = doc.sheet.log;
  const clockMarks = usePracticeMatch((s) => s.clockMarks);
  const undo = undoLabel(doc);
  const clear = async () => {
    const ok = await askConfirm({
      title: 'Clear this match?',
      message: 'Every score, foul, event, and note on this page is removed. The clock is not changed.',
      okLabel: 'Clear',
      danger: true,
    });
    if (ok) clearMatchSheet();
  };
  // Changes and clock marks in match-time order (before the start first; a tie keeps the change first), newest on top.
  const all = [
    ...log.map((e, i) => ({ key: `log-${e.id}`, matchS: e.matchS, period: e.period, what: e.what, change: e.change, source: SOURCE_LABEL[e.source], order: i })),
    ...clockMarks.map((m, i) => ({ key: m.id, matchS: m.matchS, period: m.period, what: m.what, change: m.change, source: 'Kinetic', order: log.length + i })),
  ].sort((a, b) => (a.matchS ?? -1) - (b.matchS ?? -1) || a.order - b.order);
  const rows = all.slice(-SHOWN).reverse();
  return (
    <section className="pm-events panel" aria-label="Events">
      <div className="pm-group-head">
        <h2>Events</h2>
        <button className="btn small" onClick={() => undoMatchChange()} disabled={!undo} title={undo ? `Undo: ${undo} (${shortcutLabel('Ctrl+Z')})` : 'Nothing to undo'}>
          <Icon name="undo" size={14} /> Undo
        </button>
        <button className="btn small ghost" onClick={() => void clear()} disabled={!log.length && !notes && !clockMarks.length}>
          Clear
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="pm-item-note">Nothing scored yet. Every change shows here with its match time.</p>
      ) : (
        <div className="pm-events-scroll">
          <table className="pm-events-table">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Period</th>
                <th scope="col">What</th>
                <th scope="col">Change</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.key}>
                  <td className="mono">{matchTimeText(e.matchS)}</td>
                  <td>{e.period ?? 'Before the start'}</td>
                  <td>{e.what}</td>
                  <td>{e.change}</td>
                  <td>{e.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {all.length > SHOWN && <p className="pm-item-note">{`Showing the newest ${SHOWN} of ${all.length} events.`}</p>}
      <label className="pm-notes-label" htmlFor={notesId}>
        Notes
      </label>
      <textarea id={notesId} className="textarea" rows={3} value={notes} placeholder="What to try next match" onChange={(e) => setMatchNotes(e.target.value)} />
    </section>
  );
}
