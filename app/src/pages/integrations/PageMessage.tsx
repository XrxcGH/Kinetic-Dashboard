// Desktop app: a message (alert or confirm) of a robot web page, over that page.  Electron's own box would take every key
// and click from Kinetic's window; here STOP and Esc keep working.  The robot page waits for the answer meanwhile, so it
// is dimmed and takes no clicks.  Esc sends STOP as everywhere (robot/autoStop.ts), and is Cancel here.
import { useEffect, useId, useRef } from 'react';
import type { GuestDialog } from '@shared/ipc';

export function PageMessage({ message, from, answer }: { message: GuestDialog; from: string; answer(ok: boolean, stop?: boolean): void }) {
  const first = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();
  // The keys go to the message when they went to the robot page; a field or button in use elsewhere keeps them.
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body || at.tagName === 'WEBVIEW') first.current?.focus();
  }, [message.id]);
  // Esc also closes it when the focus is on STOP, or nowhere because the STOP button just went away.
  const answerRef = useRef(answer);
  answerRef.current = answer;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key === 'Escape' && !e.repeat && !e.defaultPrevented && (!at || at === document.body || at.matches('.connbar-stop'))) answerRef.current(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="wa-message-scrim">
      <div
        className="wa-message"
        role="alertdialog"
        aria-labelledby={titleId}
        aria-describedby={textId}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.repeat) answer(false);
        }}
      >
        <strong id={titleId}>Message from {from}</strong>
        <div id={textId} className="wa-message-text" tabIndex={message.message.length > 300 ? 0 : undefined}>
          {message.message || 'The message has no text.'}
        </div>
        <div className="wa-message-actions">
          {message.repeated && (
            <button type="button" className="btn ghost" onClick={() => answer(false, true)} title="Kinetic answers further messages of this page with Cancel, until you reload it">
              Stop messages from this page
            </button>
          )}
          <span className="spacer" />
          {message.asks && (
            <button ref={first} type="button" className="btn" onClick={() => answer(false)}>
              Cancel
            </button>
          )}
          <button ref={message.asks ? undefined : first} type="button" className="btn primary" onClick={() => answer(true)}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
