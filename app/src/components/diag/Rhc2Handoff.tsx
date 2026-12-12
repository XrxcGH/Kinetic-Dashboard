// "Update with REV Hardware Client 2" (DIAGNOSTICS-SPEC §4.9): the hand-off the Hubs card, the Hub health widget, and
// Drive Tuning's Setup step show for hub firmware.  The button opens a dialog (components/Modal: focus stays inside, Esc
// closes, the focus goes back to the button) that says in Kinetic's words how the update goes, and its main button
// starts REV Hardware Client 2 when this laptop has it, or opens REV's download page (lib/revClient.ts, the one
// launcher in the app).  Kinetic never flashes firmware or installs apps, and nothing here is sent to the robot.
import { useEffect, useId, useState } from 'react';
import { Modal } from '../Modal';
import { notify } from '../toast';
import { Icon } from '../icons';
import { isElectron, native, openExternal } from '../../lib/ipc';
import { findRevClient, forgetRevClient, openRevClient, RHC2_NAME, type RevClient, type RevTools } from '../../lib/revClient';
import './diag.css';

/** The hand-off button's words. */
export const RHC2_HANDOFF_LABEL = `Update with ${RHC2_NAME}`;

/** The update steps, in order (the dialog's numbered list). */
export const RHC2_STEPS: readonly string[] = [
  `Connect the hub to this laptop with a USB cable and open it in ${RHC2_NAME}.`,
  'Update the hub there.',
  'Power-cycle the hub: turn the robot off, then on again.',
  'Reconnect Kinetic.',
];

/** What Kinetic does and does not do, and the two rules of an update (the dialog's notes). */
export const RHC2_NOTES: readonly string[] = [
  'Kinetic never flashes firmware or installs apps. It only reads the versions the robot reports.',
  'Keep the hub powered during an update: a charged battery connected and the power switch on.',
  'An Expansion Hub is updated through its own USB port, not through the RS485 cable to the Control Hub.',
  `Close ${RHC2_NAME} before you deploy from Kinetic: both use adb.`,
];

// The desktop app's tools IPC, or null in the browser build (then the main button opens REV's download page).  One
// object for the whole app (native.tools makes a new one on each read), so every hand-off shares one search.
const TOOLS: RevTools | null = isElectron ? native.tools : null;
const revTools = () => TOOLS;

function openPage(url: string) {
  openExternal(url, (e) => notify(String(e), 'err'));
}

/** The dialog's body: the steps and the notes. */
export function Rhc2HandoffHelp({ id }: { id?: string }) {
  return (
    <div className="diag-help" id={id}>
      <p className="hint">{RHC2_NOTES[0]}</p>
      <ol className="sp-col" style={{ gap: 6, margin: 0, paddingInlineStart: 22 }} aria-label="Update steps">
        {RHC2_STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <ul className="sp-col" style={{ gap: 6, margin: 0, paddingInlineStart: 22 }} aria-label="Before you start">
        {RHC2_NOTES.slice(1).map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Update with REV Hardware Client 2": a button that opens the hand-off dialog.  `small` for a card header, a widget,
 * or a check line; `ariaLabel` (which starts with the visible label) says what the update is for.
 */
export function Rhc2Handoff({ small, ariaLabel, className }: { small?: boolean; ariaLabel?: string; className?: string }) {
  const [isOpen, setOpen] = useState(false);
  // undefined while looking, null when none is installed (or the browser build)
  const [found, setFound] = useState<RevClient | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const bodyId = useId();
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    void findRevClient(revTools()).then((c) => alive && setFound(c));
    return () => {
      alive = false;
    };
  }, [isOpen]);
  const looking = found === undefined;
  const go = async () => {
    setBusy(true);
    try {
      const r = await openRevClient(revTools(), openPage, found);
      if (r.kind === 'launched') {
        notify(`Starting ${r.name}…`, 'ok');
        setOpen(false);
        return;
      }
      // Not started (the download page, or a failed launch): the next time the dialog opens it looks again, so a
      // client installed or moved since then is found.
      forgetRevClient(revTools());
      if (r.kind === 'failed') notify(`${r.name} did not start: ${r.message}`, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {/* The label wraps in a narrow widget or column instead of running past its edge. */}
      <button
        type="button"
        className={`btn ${small ? 'small' : ''} ${className ?? ''}`}
        style={{ whiteSpace: 'normal', maxWidth: '100%', textAlign: 'start', paddingBlock: 4 }}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={ariaLabel}
      >
        <Icon name="upload" size={small ? 14 : 16} />
        {RHC2_HANDOFF_LABEL}
      </button>
      {isOpen && (
        <Modal
          title={RHC2_HANDOFF_LABEL}
          onClose={() => setOpen(false)}
          describedBy={bodyId}
          width="min(560px, calc(100vw - 32px))"
          actions={
            <>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                Close
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={looking || busy}
                onClick={() => void go()}
                title={found ? found.path : looking ? undefined : 'Not found on this laptop. Opens REV’s download page in your web browser.'}
              >
                {looking ? (
                  `Looking for ${RHC2_NAME}…`
                ) : found ? (
                  `Open ${found.name}`
                ) : (
                  <>
                    <Icon name="external" size={14} /> Download {RHC2_NAME}
                  </>
                )}
              </button>
            </>
          }
        >
          <Rhc2HandoffHelp id={bodyId} />
        </Modal>
      )}
    </>
  );
}
