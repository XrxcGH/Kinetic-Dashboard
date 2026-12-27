// The dialog that names the hardware setup of a shot table.
import { useState } from 'react';
import { Modal } from '../../components/Modal';
import { Row } from '../../components/pickers';
import { hasSetup, SETUP_FIELDS, type SetupField, type ShotSetup, type ShotTableRow } from '../../tuning/shotTable';
import { SETUP_NAME, useShotMeta, type TableMeta } from './shotTableMeta';

const SETUP_HINT: Record<SetupField, string> = {
  compression: 'How far the wheel squeezes the game piece, for example 0.5 in.',
  wheel: 'The wheel or its tread, for example a durometer or a part name.',
  hood: 'The hood angle or position, for example 35°.',
};

/** The hardware setup the rows are captured on: compression, wheel, and hood (free text), saved on this laptop. */
export function ShotSetupDialog({ id, rows, meta, onClose }: { id: string; rows: ShotTableRow[]; meta: TableMeta | undefined; onClose(): void }) {
  const [draft, setDraft] = useState<ShotSetup>(() => ({ ...(meta?.setup ?? {}) }));
  const untagged = rows.filter((r) => !hasSetup(r.setup) && Number.isFinite(r.d));
  const [tagAll, setTagAll] = useState(untagged.length > 0 && !hasSetup(meta?.setup));
  const save = () => {
    const store = useShotMeta.getState();
    store.setSetup(id, draft);
    if (tagAll && untagged.length) store.tagRows(id, untagged.map((r) => ({ d: r.d })));
    onClose();
  };
  return (
    <Modal
      title="Hardware setup"
      onClose={onClose}
      width={560}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={save}>
            Save setup
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }} data-shot-setup>
        <p className="hint" style={{ margin: 0 }}>
          New and promoted rows are tagged with this setup. After a change, rows from the old setup show a stale tag, and shots from before the change no
          longer count toward promoting a distance.
        </p>
        <div className="form-grid">
          {SETUP_FIELDS.map((f) => (
            <Row key={f} label={SETUP_NAME[f]} hint={SETUP_HINT[f]}>
              <input className="input" value={draft[f] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [f]: e.target.value }))} aria-label={SETUP_NAME[f]} spellCheck={false} />
            </Row>
          ))}
        </div>
        {untagged.length > 0 && (
          <label className="checkbox">
            <input type="checkbox" checked={tagAll} onChange={(e) => setTagAll(e.target.checked)} />{' '}
            {untagged.length === 1 ? 'Tag the untagged row with this setup' : `Tag the ${untagged.length} untagged rows with this setup`}
          </label>
        )}
      </div>
    </Modal>
  );
}
