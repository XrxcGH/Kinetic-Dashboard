// "Show me how" (DEFAULT-TABS-SPEC §2.4) and "What's missing?" (§2.5).  One entry: why the card needs the data, a Java
// snippet with Copy, "Already sending it under another name?" with Choose topic, and Open the guide.  List mode: every
// discovery point of the layout the robot does not send yet, each with its tab and card, a one-line hint, Show me how,
// and Go to card.  Card mode (§6.4, the Readouts footer): the same list filtered to one card's entries, where Choose
// topic opens that card's settings.  The words are in slotHelp.ts; coverage is in slotCoverage.ts (useCoverage here is
// its React side).
//
//   <SlotHelpDialog help="gamePiece" onChooseTopic={openSettings} onClose={close} />                one entry
//   <SlotHelpDialog list onClose={close} />                                                         what's missing
//   <SlotHelpDialog helps={['tagCount', 'gamePiece']} onChooseTopic={openSettings} onClose={close} />   one card's list
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../components/Modal';
import { notify } from '../components/toast';
import { openDoc } from '../lib/nav';
import { useRobot } from '../robot/store';
import { useOpModeSeen } from '../widgets/basic/common';
import { selectTab, useLayout } from './layoutStore';
import { helpFor, helpTitle, labelStart, snippetText, type HelpId } from './slotHelp';
import { coverageOf, summarizeCoverage, type CoverageEntry, type CoverageSummary } from './slotCoverage';
import { isBindId } from './roleBind';

// ------------------------------------------------------------------------------------------------ coverage (React side)

/** Every discovery point of the current layout and whether the robot sends it, kept current with the robot. */
export function useCoverage(): CoverageEntry[] {
  const layout = useLayout((s) => s.layout);
  const topics = useRobot((s) => s.topics);
  const tunableById = useRobot((s) => s.tunableById);
  const hello = useRobot((s) => s.hello);
  const topicsListed = useRobot((s) => s.topicsListed);
  const source = useRobot((s) => s.source);
  return useMemo(() => coverageOf(layout, { topics, tunableById, hello, topicsListed, source }), [layout, topics, tunableById, hello, topicsListed, source]);
}

/** "Dashboard data: 9 of 13 found": the counts and the missing entries (none while checking). */
export function useCoverageSummary(): CoverageSummary {
  const entries = useCoverage();
  const opModeSeen = useOpModeSeen();
  return useMemo(() => summarizeCoverage(entries, opModeSeen), [entries, opModeSeen]);
}

// ------------------------------------------------------------------------------------------------ dialog

export interface SlotHelpDialogProps {
  /** One entry: a BIND_CATALOG id or a card help id (slotHelp.ts). */
  help?: HelpId;
  /** List mode: what the layout is still missing. */
  list?: boolean;
  /** Card mode: this card's entries the robot does not send (one entry opens straight to its help). */
  helps?: readonly HelpId[];
  /** "Choose topic": opens the card's settings (one entry and card mode).  Without it the "another name" row is not shown. */
  onChooseTopic?(): void;
  onClose(): void;
}

async function copySnippet(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    notify('Copied the code.', 'ok', { timeoutMs: 1600 });
  } catch {
    notify('Could not copy. Select the code and copy it by hand.', 'warn');
  }
}

/**
 * Moves to a card's tab and puts the focus on the card (after the dialog has closed and the tab has rendered).
 * `settings`: also opens the card's settings, with its own title-bar button.
 */
function goToCard(e: CoverageEntry, settings = false) {
  selectTab(e.tabId);
  // The tab may take a few frames to render its cards: look again a few times before giving up.
  let tries = 0;
  const find = () => {
    const el = document.querySelector<HTMLElement>(`[data-widget-id="${CSS.escape(e.cardId)}"]`);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
      el.focus();
      if (settings) el.querySelector<HTMLButtonElement>('.wf-btn-settings')?.click();
    } else if (++tries < 10) window.setTimeout(find, 80);
  };
  window.setTimeout(find, 80);
}

/** One entry's help: why, the snippet with Copy, a note, and "Already sending it under another name?". */
function HelpBody({ help, topic, onChooseTopic }: { help: HelpId; topic?: string; onChooseTopic?(): void }) {
  const entry = helpFor(help);
  const code = snippetText(entry);
  return (
    <div className="col" style={{ gap: 12 }}>
      {topic && (
        <p className="mono" style={{ margin: 0, overflowWrap: 'anywhere' }}>
          {topic}
        </p>
      )}
      <p style={{ margin: 0 }}>{entry.why}</p>
      <p className="hint" style={{ margin: 0 }}>
        {entry.hint}
      </p>
      {code && (
        <div className="col" style={{ gap: 6 }}>
          <div className="row" style={{ alignItems: 'center' }}>
            <span className="label">In your OpMode</span>
            <span className="spacer" />
            <button type="button" className="btn small" onClick={() => void copySnippet(code)} aria-label="Copy the code">
              Copy
            </button>
          </div>
          <pre className="code" style={{ margin: 0 }}>
            {code}
          </pre>
        </div>
      )}
      {entry.note && (
        <p className="hint" style={{ margin: 0 }}>
          {entry.note}
        </p>
      )}
      {onChooseTopic && (isBindId(help) || help === 'pinnedTopic') && (
        <div className="row" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span>Already sending it under another name?</span>
          <button type="button" className="btn small" onClick={onChooseTopic}>
            Choose topic
          </button>
        </div>
      )}
    </div>
  );
}

/** One row of a list: the label, where it is needed (list mode), the one-line hint, Show me how, and Go to card. */
function HelpRow({ help, where, onShow, onGo, onChoose }: { help: HelpId; where?: CoverageEntry; onShow(): void; onGo?(): void; onChoose?(): void }) {
  const entry = helpFor(help);
  // A topic the card names itself goes by its name; the others by what they are.
  const topic = where?.topic;
  return (
    <li className="col" style={{ gap: 4 }}>
      <strong style={{ overflowWrap: 'anywhere' }}>{topic ?? labelStart(entry.label)}</strong>
      {where && (
        <span className="muted">
          {where.tabName} tab, {where.cardTitle} card
        </span>
      )}
      <span className="hint">{entry.hint}</span>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <button type="button" className="btn small" onClick={onShow} aria-label={`Show me how to send ${topic ?? entry.label}`}>
          Show me how
        </button>
        {topic && onChoose && (
          <button type="button" className="btn small" onClick={onChoose} aria-label={`Choose another topic for the ${where.cardTitle} card`}>
            Choose topic
          </button>
        )}
        {where && onGo && (
          <button type="button" className="btn small ghost" onClick={onGo} aria-label={`Go to card: ${where.cardTitle} on the ${where.tabName} tab`}>
            Go to card
          </button>
        )}
      </div>
    </li>
  );
}

const LIST_STYLE = { margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 12 } as const;

/** List mode: the missing entries with their tab and card. */
function MissingList({ onShow, onGo, onChoose }: { onShow(e: CoverageEntry): void; onGo(e: CoverageEntry): void; onChoose(e: CoverageEntry): void }) {
  const summary = useCoverageSummary();
  if (summary.checking) return <p style={{ margin: 0 }}>Kinetic is still reading the robot's topic list. Connect to the robot to check what it sends.</p>;
  if (!summary.missing.length)
    return (
      <p style={{ margin: 0 }}>
        The robot sends everything these tabs look for ({summary.found} of {summary.total}).
      </p>
    );
  return (
    <div className="col" style={{ gap: 12 }}>
      <p style={{ margin: 0 }}>
        Found {summary.found} of {summary.total}. These cards wait for data the robot does not send yet
        {summary.notSentYet ? ' (many robots send it only while an OpMode runs)' : ''}:
      </p>
      <ul style={LIST_STYLE}>
        {summary.missing.map((e) => (
          <HelpRow key={e.key} help={e.help} where={e} onShow={() => onShow(e)} onGo={() => onGo(e)} onChoose={() => onChoose(e)} />
        ))}
      </ul>
    </div>
  );
}

/** Card mode: this card's entries, each with Show me how. */
function CardList({ helps, onShow }: { helps: readonly HelpId[]; onShow(help: HelpId): void }) {
  return (
    <div className="col" style={{ gap: 12 }}>
      <p style={{ margin: 0 }}>This card waits for data the robot does not send yet. Send it from your robot code, or choose another topic in the settings.</p>
      <ul style={LIST_STYLE}>
        {helps.map((h) => (
          <HelpRow key={h} help={h} onShow={() => onShow(h)} />
        ))}
      </ul>
    </div>
  );
}

export function SlotHelpDialog({ help, list, helps, onChooseTopic, onClose }: SlotHelpDialogProps) {
  // Card mode with one entry is that entry's help; with more it is a list like list mode.
  const cardHelps = helps && helps.length > 1 ? helps : undefined;
  const single: HelpId | undefined = help ?? (helps?.length === 1 ? helps[0] : undefined);
  // In a list, Show me how opens one entry in place, with Back to the list.  `at` is the entry's card (list mode only).
  const [detail, setDetail] = useState<{ help: HelpId; at?: CoverageEntry } | null>(null);
  // Show me how and Back replace the button that was pressed: the focus moves to the new content, so it stays in the
  // dialog (a focus left on the removed button would fall back to the page behind it).
  // Only a change moves the focus (comparing values, not counting runs, so StrictMode's second run does not).
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastDetail = useRef(detail);
  useEffect(() => {
    if (lastDetail.current === detail) return;
    lastDetail.current = detail;
    bodyRef.current?.focus({ preventScroll: true });
  }, [detail]);
  const shown: HelpId | undefined = detail ? detail.help : single;
  const entry = shown ? helpFor(shown) : undefined;
  const at = detail?.at;

  const go = (e: CoverageEntry, settings = false) => {
    onClose();
    goToCard(e, settings);
  };
  // Choose topic opens the card the dialog was opened from.  For an entry of the layout-wide list it is offered only for
  // a topic the card names itself, and opens that card's settings.
  const chooseTopic = !at ? onChooseTopic : at.topic ? () => go(at, true) : undefined;

  const guide = entry ? (
    <button type="button" className="btn" onClick={() => void openDoc(entry.doc.page, entry.doc.anchor)}>
      Open the guide
    </button>
  ) : null;

  return (
    <Modal
      title={entry ? helpTitle(entry) : "What's missing?"}
      onClose={onClose}
      width={560}
      actions={
        <>
          {detail && (
            <button type="button" className="btn" onClick={() => setDetail(null)}>
              Back
            </button>
          )}
          {guide}
          <button type="button" className="btn primary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div ref={bodyRef} tabIndex={-1} style={{ outline: 'none' }}>
        {shown ? (
          <HelpBody help={shown} topic={at?.topic} onChooseTopic={chooseTopic} />
        ) : list ? (
          <MissingList onShow={(e) => setDetail({ help: e.help, at: e })} onGo={(e) => go(e)} onChoose={(e) => go(e, true)} />
        ) : cardHelps ? (
          <CardList helps={cardHelps} onShow={(h) => setDetail({ help: h })} />
        ) : null}
        {at && (
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn small ghost" onClick={() => go(at)}>
              Go to the {at.cardTitle} card
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
