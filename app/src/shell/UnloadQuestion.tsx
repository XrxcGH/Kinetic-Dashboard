// Desktop app: the question before the window closes or reloads while something is not saved.  The main process asks for
// it (electron/lib/unloadAsk.ts) and waits for the answer without blocking, so the page and the robot link keep running.
// Not askConfirm: that waits behind a dialog that is already open, and main must hear that the question shows.
// STOP is in its title row, and Esc sends STOP, as in every dialog; Esc is also Cancel here.
import { useEffect, useId, useRef, useState } from 'react';
import type { KineticNativeEvents } from '@shared/ipc';
import { Modal } from '../components/Modal';
import { native, onNative } from '../lib/ipc';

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
  useEffect(() => cancelRef.current?.focus(), []);
  return (
    <Modal
      title={question.message}
      onClose={() => answer(false)}
      width={500}
      role="alertdialog"
      describedBy={descId}
      actions={
        <>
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
