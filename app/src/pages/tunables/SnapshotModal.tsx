// "Snapshot": the paste-ready list of the values on the robot that differ from the code, in the format of the
// library's Tunables.snapshotText() (rebuilt from the current fields by tunableSnapshot), one line per field.  A tuned
// value becomes permanent when someone types it into the named constant and redeploys, or lets Write to code do that.
import { Modal } from '../../components/Modal';
import { notify, notifyError } from '../../components/toast';
import { plural } from '../../lib/text';

export function SnapshotModal({
  snapshot,
  overrides,
  onClose,
  onWriteToCode,
}: {
  snapshot: string;
  /** How many fields differ from the code (one snapshot line each). */
  overrides: number;
  onClose(): void;
  onWriteToCode(): void;
}) {
  const text = snapshot.replace(/\s+$/, '');
  const count = overrides;

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('The clipboard is not available here.');
      await navigator.clipboard.writeText(text + '\n');
      notify('Copied', 'ok');
    } catch (e) {
      notifyError('Could not copy the snapshot', e);
    }
  };

  return (
    <Modal
      title="Snapshot of tuned values"
      onClose={onClose}
      width="min(820px, 94vw)"
      describedBy="tn-snap-intro"
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <div className="spacer" />
          <button className="btn" onClick={() => void copy()} disabled={!text}>
            Copy
          </button>
          <button
            className="btn primary"
            onClick={() => {
              onClose();
              onWriteToCode();
            }}
            title="Rewrite the field declarations in your Java code with the current values (preview first)"
          >
            Write to code…
          </button>
        </>
      }
    >
      <div className="tn-snap">
        <p className="tn-snap-intro" id="tn-snap-intro">
          Values on the robot that differ from your code. Type each into the named constant and redeploy, or use Write to code.
        </p>
        <div className="tn-snap-count">
          {plural(count, 'value')} {count === 1 ? 'differs' : 'differ'} from the code
        </div>
        <pre className="tn-snap-text mono" tabIndex={0} aria-label="Snapshot text">
          {text}
        </pre>
      </div>
    </Modal>
  );
}
