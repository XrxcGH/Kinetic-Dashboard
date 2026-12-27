// Desktop app: covers the page while a file window of the system is open, so nothing else changes behind it.  The main
// process keeps this window usable under the file window (electron/lib/fileWindow.ts), so STOP and Esc work here.  Esc
// pressed in the file window itself only closes that one, and the text says so.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModalKeyboard } from '../components/Modal';
import { onNative } from '../lib/ipc';
import { useEscStops } from '../robot/autoStop';
import { StopButton, stopBehind } from '../robot/StopButton';

export function FileWindowNotice() {
  const [open, setOpen] = useState<'usable' | 'blocked' | null>(null);
  useEffect(() => onNative('window.fileWindow', setOpen), []);
  return open ? <Notice usable={open === 'usable'} /> : null;
}

function Notice({ usable }: { usable: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const running = useEscStops();
  const onKeyDown = useModalKeyboard(ref, () => undefined);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={stopBehind}>
      <div ref={ref} className="modal modal-sticky" style={{ width: 460 }} role="dialog" aria-modal="true" aria-labelledby="file-window-title" tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="modal-head">
          <h2 id="file-window-title">A file window is open</h2>
          {usable && <StopButton className="modal-stop" />}
        </div>
        <div className="modal-body" style={{ color: 'var(--text-2)' }}>
          Choose a file or a folder there, or cancel it, to go on.
          {running &&
            (usable
              ? ' To stop the robot, click STOP here or in the connection bar. If the file window covers them, move it. Esc in the file window only closes that window.'
              : ' STOP and Esc do not reach the robot until it closes: use STOP on the Driver Station.')}
        </div>
      </div>
    </div>,
    document.body,
  );
}