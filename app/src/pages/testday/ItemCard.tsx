// One checklist step of Test Day: its result buttons, notes, fill-in blanks, OpMode buttons, live values, captures, and
// for a step with auto-checks, Kinetic's suggestion chip with Accept (never marked without a click).
import { Fragment, memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { quotedPhrases, type ChecklistItem } from './parse';
import { changeText, type Capture, type ItemResult, type ItemStatus } from './session';
import { useRobot } from '../../robot/store';
import { plural } from '../../lib/text';
import { Icon, type IconName } from '../../components/icons';
import { handleLink, inlineHtml } from './markdown';
import { LiveValues, OpModeButtons } from './LivePanel';
import { acceptLabel, checkLineText, chipText, stepName, unknownIdsText, type Suggestion } from './suggest';
import type { CheckVerdict } from './autoChecks';

export const STATUS_LABEL: Record<ItemStatus, string> = { todo: 'Not done', pass: 'Passed', fail: 'Failed', skip: 'Skipped' };
type DoneStatus = Exclude<ItemStatus, 'todo'>;
export const STATUS_ICON: Record<DoneStatus, IconName> = { pass: 'check', fail: 'x', skip: 'skip' };
const RESULT_BUTTONS: { status: DoneStatus; label: string; key: string }[] = [
  { status: 'pass', label: 'Pass', key: 'P' },
  { status: 'fail', label: 'Fail', key: 'F' },
  { status: 'skip', label: 'Skip', key: 'S' },
];

/** The last mouse click that marked a step.  A mark can move the list, so a second click at the same place soon after it
 *  could mark another step, or take the mark back.  It does nothing, and the button under the pointer looks off until
 *  clicks count again: `same` on the marked step, `next` on the others.  Moving the pointer away ends it, too. */
const useLastMark = create(() => ({ id: '', x: 0, y: 0, same: false, next: false }));
const REPEAT_MS = 700;
/** On another step: Windows takes two clicks up to 0.5 s apart as a double click. */
const REPEAT_NEXT_MS = 500;
const REPEAT_PX = 8;
const waits = (m: ReturnType<typeof useLastMark.getState>, id: string) => (id === m.id ? m.same : m.next);
const leftPlace = (m: ReturnType<typeof useLastMark.getState>, e: { clientX: number; clientY: number }) => Math.hypot(e.clientX - m.x, e.clientY - m.y) > REPEAT_PX;
let endWait = () => {};
function marked(e: React.MouseEvent, id: string) {
  if (e.detail === 0) return;
  endWait();
  useLastMark.setState({ id, x: e.clientX, y: e.clientY, same: true, next: true });
  const next = setTimeout(() => useLastMark.setState({ next: false }), REPEAT_NEXT_MS);
  const same = setTimeout(() => endWait(), REPEAT_MS);
  const move = (ev: MouseEvent) => void (leftPlace(useLastMark.getState(), ev) && endWait());
  window.addEventListener('mousemove', move);
  endWait = () => {
    clearTimeout(next);
    clearTimeout(same);
    window.removeEventListener('mousemove', move);
    endWait = () => {};
    useLastMark.setState({ same: false, next: false });
  };
}
function isRepeat(e: React.MouseEvent, id: string): boolean {
  const m = useLastMark.getState();
  if (!waits(m, id) || leftPlace(m, e)) return false;
  return !(e.target as Element).closest('.op-stop'); // STOP always counts
}

/** The group of result buttons (a component of its own, so that a mark draws no card again). */
function ResultGroup({ id, children }: { id: string; children: ReactNode }) {
  const wait = useLastMark((m) => waits(m, id));
  return (
    <div className={`testday-status ${wait ? 'wait' : ''}`} role="group" aria-label="Result">
      {children}
    </div>
  );
}

interface ItemCardProps {
  item: ChecklistItem;
  result: ItemResult;
  selected: boolean;
  isNext: boolean;
  baseDir: string;
  /** Text of the section heading: OpModes named there apply to every step of the section. */
  context: string;
  onSelect(id: string): void;
  onStatus(id: string, s: ItemStatus): void;
  onUpdate(id: string, patch: Partial<ItemResult>): void;
  onCapture(id: string, phrases: string[]): void;
  /** Kinetic's suggestion for a step with auto-checks (none without checks or live data). */
  suggestion?: Suggestion | null;
  /** Show "Read now" on the chip (a hub check is unknown while hub readings are off). */
  offerRead?: boolean;
  /** "Read now" is holding hub readings on. */
  reading?: boolean;
  onAccept?(id: string, s: Suggestion): void;
  onReadNow?(): void;
  /** The element that had the focus when the window lost it.  When the window comes back, the browser focuses it again. */
  away?: { current: EventTarget | null };
  /** Takes back a result that was just put on this step. */
  onUndoPut?(): void;
}

/** The icon of each verdict (always next to its words, never color alone). */
const VERDICT_ICON: Record<CheckVerdict, IconName> = { pass: 'check', warn: 'alert', fail: 'x', unknown: 'minus', info: 'info' };

/** Kinetic's suggestion: icon plus words, Accept (when it sets a different result), and Read now for an unread hub check. */
function SuggestionChip({ item, suggestion: s, status, offerRead, reading, onAccept, onReadNow }: {
  item: ChecklistItem;
  suggestion: Suggestion;
  status: ItemStatus;
  offerRead: boolean;
  reading: boolean;
  onAccept?(id: string, s: Suggestion): void;
  onReadNow?(): void;
}) {
  const accept = s.status && s.status !== status ? s.status : null;
  const several = s.checks.length > 1;
  const flag = unknownIdsText(s);
  // Accept (and Read now, once the hubs answer) goes away after its click: the focus then moves to the step's card
  // instead of being lost, and only while it is lost (never taken back from where the user moved it).
  const rootRef = useRef<HTMLDivElement>(null);
  const keepFocus = useRef(false);
  useEffect(() => {
    if (!keepFocus.current) return;
    const a = document.activeElement;
    if (a && a !== document.body) {
      if (!rootRef.current?.contains(a)) keepFocus.current = false;
      return;
    }
    keepFocus.current = false;
    rootRef.current?.closest<HTMLElement>('.testday-item')?.focus({ preventScroll: true });
  });
  return (
    <div
      ref={rootRef}
      className={`td-suggest v-${s.verdict}`}
      role="group"
      aria-label={`Kinetic suggestion for ${stepName(item)}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="td-suggest-main">
        <span className="td-suggest-icon" aria-hidden>
          <Icon name={VERDICT_ICON[s.verdict]} size={14} />
        </span>
        <span className="td-suggest-text">{chipText(s)}</span>
        {flag && <span className="td-suggest-flag">{flag}</span>}
        {(accept || offerRead) && (
          <span className="td-suggest-actions">
            {offerRead && (
              <button
                type="button"
                className="btn small ghost"
                aria-disabled={reading}
                onClick={() => {
                  if (reading) return;
                  keepFocus.current = true;
                  onReadNow?.();
                }}
                title="Read the hubs for 3 seconds, then go back to how hub readings were"
                aria-label={reading ? `Reading the hubs for ${stepName(item)}` : `Read now for ${stepName(item)}: hub readings for 3 seconds`}
              >
                <Icon name="refresh" size={14} /> {reading ? 'Reading…' : 'Read now'}
              </button>
            )}
            {accept && (
              <button
                type="button"
                className={`btn small td-suggest-accept ${accept}`}
                onClick={(e) => {
                  marked(e, item.id);
                  keepFocus.current = true;
                  onAccept?.(item.id, s);
                }}
                title={`Marks this step ${accept === 'pass' ? 'passed' : 'failed'} and saves the evidence as a capture`}
                aria-label={acceptLabel(item, accept)}
              >
                <Icon name={accept === 'pass' ? 'check' : 'x'} size={14} /> Accept
              </button>
            )}
          </span>
        )}
      </div>
      {several && (
        <ul className="td-suggest-checks">
          {s.checks.map((c) => (
            <li key={c.id} className={`v-${c.result.verdict}`}>
              <span className="td-suggest-icon" aria-hidden>
                <Icon name={VERDICT_ICON[c.result.verdict]} size={12} />
              </span>
              <span className="td-suggest-check">
                {c.label}: {checkLineText(c)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The captures of a result, closed until somebody opens them. */
export function Captures({ captures, onDelete }: { captures: Capture[]; onDelete?(index: number): void }) {
  if (!captures.length) return null;
  return (
    <details className="testday-captures" onClick={(e) => e.stopPropagation()}>
      <summary>
        <Icon name="chevron" size={12} />
        {plural(captures.length, 'capture')}
      </summary>
      {captures.map((c, i) => (
        <div key={i} className="testday-capture">
          <div className="row">
            <span className="hint">{new Date(c.at).toLocaleTimeString()}</span>
            <span className="spacer" />
            {onDelete && (
              <button className="btn ghost small" aria-label="Delete this capture" onClick={() => onDelete(i)}>
                Delete
              </button>
            )}
          </div>
          <pre className="code">{c.text}</pre>
        </div>
      ))}
    </details>
  );
}

export const ItemCard = memo(function ItemCard({
  item,
  result,
  selected,
  isNext,
  baseDir,
  context,
  onSelect,
  onStatus,
  onUpdate,
  onCapture,
  suggestion,
  offerRead = false,
  reading = false,
  onAccept,
  onReadNow,
  away,
  onUndoPut,
}: ItemCardProps) {
  const phrases = useMemo(() => quotedPhrases([item.text, ...item.body, ...item.callouts].join(' ')), [item]);
  const opModes = useRobot((s) => s.opModes);
  const linkedOpModes = useMemo(() => {
    const own = phrases.map((p) => p.toLowerCase());
    const ownMatch = opModes.filter((o) => o.name.length >= 3 && own.includes(o.name.toLowerCase()));
    if (ownMatch.length) return ownMatch;
    // The section heading names the OpMode for all its steps, quoted or not (e.g. "2.2 Driver TeleOp: drive ...").
    const lower = quotedPhrases(context).map((p) => p.toLowerCase());
    const heading = context.toLowerCase();
    return opModes.filter(
      (o) => o.name.length >= 3 && (lower.includes(o.name.toLowerCase()) || (o.name.length >= 6 && heading.includes(o.name.toLowerCase()))),
    );
  }, [opModes, phrases, context]);
  const [notesOpen, setNotesOpen] = useState<boolean | null>(null); // null until the person opens, closes, or types
  const showNotes = notesOpen ?? !!result.notes;
  const status = result.status;
  const change = changeText(result);
  const labelId = useId();
  // Selecting a step closes the tools of the one before and moves this one up. A mouse press must not do that through the
  // focus: the release would miss the button, and INIT, START, or STOP would do nothing. The finished click selects.
  const pressing = useRef(false);
  let blankIndex = 0;

  const renderWithBlanks = (md: string) => {
    const parts = md.split(/_{3,}/);
    return parts.map((part, i) => {
      const node = <span key={`p${i}`} dangerouslySetInnerHTML={{ __html: inlineHtml(part) }} />;
      if (i === parts.length - 1) return node;
      const bi = blankIndex++;
      return (
        <Fragment key={`f${i}`}>
          {node}
          <input
            className="input testday-blank mono"
            value={result.blanks[bi] ?? ''}
            placeholder="____"
            aria-label={`Fill-in value ${bi + 1} for step ${item.num ?? ''}`}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const blanks = [...result.blanks];
              blanks[bi] = e.target.value;
              onUpdate(item.id, { blanks });
            }}
          />
        </Fragment>
      );
    });
  };

  return (
    <div
      id={`td-${item.id}`}
      className={`testday-item slide-up status-${status} ${selected ? 'selected' : ''} ${isNext ? 'next' : ''}`}
      onMouseDownCapture={(e) => {
        if (isRepeat(e, item.id)) e.preventDefault(); // the focus stays, too
        pressing.current = true;
        setTimeout(() => (pressing.current = false));
      }}
      onClickCapture={(e) => {
        if (e.detail > 0 && isRepeat(e, item.id)) {
          e.preventDefault();
          e.stopPropagation();
        } else onSelect(item.id);
      }}
      onClick={(e) => handleLink(e, baseDir)}
      tabIndex={0}
      onFocus={(e) => {
        const back = away?.current === e.target;
        if (away) away.current = null;
        if (!pressing.current && !back) onSelect(item.id);
      }}
      role="group"
      aria-labelledby={`${labelId}-status ${labelId}-text`}
    >
      <div className="testday-item-head">
        <span className="sr-only" id={`${labelId}-status`}>
          {STATUS_LABEL[status]}:
        </span>
        <span className={`td-state ${status === 'todo' ? (isNext ? 'next' : '') : status}`} key={status} aria-hidden>
          {status === 'todo' ? isNext ? <span className="td-state-dot" /> : null : <Icon name={STATUS_ICON[status]} size={16} />}
        </span>
        <div className="testday-item-text" id={`${labelId}-text`}>
          {item.num && <span className="testday-num mono">{item.num}</span>}
          {renderWithBlanks(item.text)}
          {isNext && status === 'todo' && <span className="badge info testday-next-badge">Next step</span>}
          {status !== 'todo' && result.doneAt && (
            <span className="td-done" title={new Date(result.doneAt).toLocaleString()}>
              {STATUS_LABEL[status]} at {new Date(result.doneAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </span>
          )}
        </div>
        <ResultGroup id={item.id}>
          {RESULT_BUTTONS.map((b) => (
            <button
              key={b.status}
              className={`tick ${b.status} ${status === b.status ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                marked(e, item.id);
                onStatus(item.id, status === b.status ? 'todo' : b.status);
              }}
              title={status === b.status ? `${STATUS_LABEL[b.status]}. Press again to undo (U)` : `${b.label} (${b.key})`}
              aria-pressed={status === b.status}
            >
              <Icon name={STATUS_ICON[b.status]} size={16} />
              {b.label}
            </button>
          ))}
        </ResultGroup>
      </div>

      {change && (
        <div className="testday-body">
          <div className="testday-line ifnot">
            <Icon name={result.again ? 'alert' : 'info'} size={15} />
            <span className="td-line-text">{change}</span>
          </div>
        </div>
      )}

      {onUndoPut && (
        <div className="testday-body">
          <div className="testday-line td-put" role="status">
            <Icon name="info" size={15} />
            <span className="td-line-text">You put an earlier result on this step.</span>
            <button type="button" className="btn small" onClick={onUndoPut}>
              Undo
            </button>
          </div>
        </div>
      )}

      {suggestion && (
        <SuggestionChip item={item} suggestion={suggestion} status={status} offerRead={offerRead} reading={reading} onAccept={onAccept} onReadNow={onReadNow} />
      )}

      {item.body.length > 0 && (
        <div className="testday-body">
          {item.body.map((line, i) => {
            const kind = /^you should see/i.test(line) ? 'see' : /^if not/i.test(line) ? 'ifnot' : '';
            return (
              <div key={i} className={`testday-line ${kind}`}>
                {kind && <Icon name={kind === 'see' ? 'eye' : 'alert'} size={15} />}
                <span className="td-line-text">{renderWithBlanks(line)}</span>
              </div>
            );
          })}
        </div>
      )}

      {item.callouts.length > 0 && (
        <div className={`testday-callout ${status === 'fail' ? 'active' : ''}`} role={status === 'fail' ? 'alert' : undefined}>
          <span className="td-callout-icon" aria-hidden>
            <Icon name="stopSign" size={18} />
          </span>
          <div className="td-callout-body">
            {status === 'fail' && <b>This step failed. Follow this: </b>}
            {item.callouts.map((c, i) => (
              <Fragment key={i}>
                {i > 0 && ' '}
                <span dangerouslySetInnerHTML={{ __html: inlineHtml(c) }} />
              </Fragment>
            ))}
          </div>
        </div>
      )}

      {(linkedOpModes.length > 0 || selected) && (
        <div className="testday-tools row" onClick={(e) => e.stopPropagation()}>
          {linkedOpModes.map((o) => (
            <OpModeButtons key={o.name} op={o} />
          ))}
          {selected && <LiveValues phrases={phrases} />}
          <span className="spacer" />
          <button className="btn small" onClick={() => onCapture(item.id, phrases)} title="Save the robot's current values in this step">
            <Icon name="camera" size={14} /> Capture values
          </button>
          <button className="btn small ghost" onClick={() => setNotesOpen(!showNotes)} aria-expanded={showNotes}>
            <Icon name="pencil" size={14} /> {showNotes ? 'Hide notes' : result.notes ? 'Notes' : 'Add a note'}
          </button>
        </div>
      )}

      {showNotes && (
        <textarea
          className="textarea testday-notes fade-in"
          placeholder="What you saw, the numbers you measured, what you changed…"
          value={result.notes}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            setNotesOpen(true);
            onUpdate(item.id, { notes: e.target.value });
          }}
          aria-label={`Notes for step ${item.num ?? ''}`}
        />
      )}

      <Captures captures={result.captures} onDelete={(i) => onUpdate(item.id, { captures: result.captures.filter((_, j) => j !== i) })} />
    </div>
  );
});
