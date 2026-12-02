// "Show me how" (DEFAULT-TABS-SPEC §2.4) and "What's missing?" (§2.5).  One entry: why the card needs the data, a Java
// snippet with Copy, "Already sending it under another name?" with Choose topic, and Open the guide.  List mode: every
// discovery point of the layout the robot does not send yet, each with its tab and card, a one-line hint, Show me how,
// and Go to card.  The words are in slotHelp.ts; coverage is in slotCoverage.ts (useCoverage here is its React side).
//
//   <SlotHelpDialog help="gamePiece" onChooseTopic={openSettings} onClose={close} />   one entry
//   <SlotHelpDialog list onClose={close} />                                            what's missing
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../components/Modal';
import { notify } from '../components/toast';
import { openDoc } from '../lib/nav';
import { useRobot } from '../robot/store';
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
  return useMemo(() => summarizeCoverage(entries), [entries]);
}

// ------------------------------------------------------------------------------------------------ dialog

export interface SlotHelpDialogProps {
  /** One entry: a BIND_CATALOG id or a card help id (slotHelp.ts). */
  help?: HelpId;
  /** List mode: what the layout is still missing. */
  list?: boolean;
  /** "Choose topic": opens the card's settings.  Without it the "another name" row is not shown. */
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

/** Moves to a card's tab and puts the focus on the card (after the dialog has closed and the tab has rendered). */
function goToCard(e: CoverageEntry) {
  selectTab(e.tabId);
  // The tab may take a few frames to render its cards: look again a few times before giving up.
  let tries = 0;
  const find = () => {
    const el = document.querySelector<HTMLElement>(`[data-widget-id="${CSS.escape(e.cardId)}"]`);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
      el.focus();
    } else if (++tries < 10) window.setTimeout(find, 80);
  };
  window.setTimeout(find, 80);
}

/** One entry's help: why, the snippet with Copy, a note, and "Already sending it under another name?". */
function HelpBody({ help, onChooseTopic }: { help: HelpId; onChooseTopic?(): void }) {
  const entry = helpFor(help);
  const code = snippetText(entry);
  return (
    <div className="col" style={{ gap: 12 }}>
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
      {onChooseTopic && isBindId(help) && (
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

/** List mode: the missing entries with their tab and card. */
function MissingList({ onShow, onGo }: { onShow(e: CoverageEntry): void; onGo(e: CoverageEntry): void }) {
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
        Found {summary.found} of {summary.total}. These cards wait for data the robot does not send yet:
      </p>
      <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 12 }}>
        {summary.missing.map((e) => {
          const entry = helpFor(e.help);
          return (
            <li key={e.key} className="col" style={{ gap: 4 }}>
              <strong>{labelStart(entry.label)}</strong>
              <span className="muted">
                {e.tabName} tab, {e.cardTitle} card
              </span>
              <span className="hint">{entry.hint}</span>
              <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
                <button type="button" className="btn small" onClick={() => onShow(e)} aria-label={`Show me how to send ${entry.label}`}>
                  Show me how
                </button>
                <button type="button" className="btn small ghost" onClick={() => onGo(e)} aria-label={`Go to card: ${e.cardTitle} on the ${e.tabName} tab`}>
                  Go to card
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function SlotHelpDialog({ help, list, onChooseTopic, onClose }: SlotHelpDialogProps) {
  // In list mode, Show me how opens one entry in place, with Back to the list.
  const [detail, setDetail] = useState<CoverageEntry | null>(null);
  // Show me how and Back replace the button that was pressed: the focus moves to the new content, so it stays in the
  // dialog (a focus left on the removed button would fall back to the page behind it).
  const bodyRef = useRef<HTMLDivElement>(null);
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) {
      switched.current = true;
      return;
    }
    bodyRef.current?.focus({ preventScroll: true });
  }, [detail]);
  const shown: HelpId | undefined = detail ? detail.help : help;
  const entry = shown ? helpFor(shown) : undefined;

  const go = (e: CoverageEntry) => {
    onClose();
    goToCard(e);
  };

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
          {list && detail && (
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
          <HelpBody help={shown} onChooseTopic={detail ? undefined : onChooseTopic} />
        ) : list ? (
          <MissingList onShow={setDetail} onGo={go} />
        ) : null}
        {detail && (
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn small ghost" onClick={() => go(detail)}>
              Go to the {detail.cardTitle} card
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
