// Desktop app: the question before the window closes or reloads while something is not saved.  The main process asks for
// it (electron/lib/unloadAsk.ts) and waits for the answer without blocking, so the page and the robot link keep running.
// Not askConfirm: that waits behind a dialog that is already open, and main must hear that the question shows.
// The dialog covers the STOP buttons, so it has its own.  Esc sends STOP as in every dialog, and is Cancel here.
import { useEffect, useId, useRef, useState } from 'react';
import type { KineticNativeEvents } from '@shared/ipc';
import { Modal } from '../components/Modal';
import { native, onNative } from '../lib/ipc';
import { useEscStops } from '../robot/autoStop';
import { sendStop } from '../robot/stopOpMode';

type Question = KineticNativeEvents['window.unloadAsk'];

export function UnloadQuestion() {
  const [question, setQuestion] = useState<Question | null>(null);
  useEffect(() => onNative('window.unloadAsk', setQuestion), []);
  // Also when main asks again while it shows.
  useEffect(() => {
    if (question) void native.window.unloadShown().catch(() => undefined);
  }, [question]);
  if (!question) return null;
  const answer = (leave: boolean) => {
    setQuestion(null);
    void native.window.unloadAnswer(leave).catch(() => undefined);
  };
  return <UnloadDialog question={question} answer={answer} />;
}

function UnloadDialog({ question, answer }: { question: Question; answer(leave: boolean): void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const descId = useId();
  const canStop = useEscStops();
  useEffect(() => cancelRef.current?.focus(), []);
  const stop = () => {
    cancelRef.current?.focus(); // this button goes away once the OpMode has stopped
    void sendStop();
  };
  return (
    <Modal
      title={question.message}
      onClose={() => answer(false)}
      width={500}
      role="alertdialog"
      describedBy={descId}
      actions={
        <>
          {canStop && (
            <>
              <button type="button" className="btn stop" onClick={stop} title="Stop the OpMode now (Esc)">
                <span aria-hidden>■</span> STOP
              </button>
              <span style={{ flex: 1 }} />
            </>
          )}
          <button type="button" className="btn" onClick={() => answer(true)}>
            Leave without saving
          </button>
          <button ref={cancelRef} type="button" className="btn primary" onClick={() => answer(false)}>
            Cancel
          </button>
        </>
      }
    >
      <div id={descId} style={{ color: 'var(--text-2)' }}>
        {question.detail}
      </div>
    </Modal>
  );
}
