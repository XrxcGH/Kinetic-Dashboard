// WPILOG in the Recording viewer: "Export to WPILOG…" beside Export CSV, which writes
// every topic and mark of the recording to a .wpilog file (lib/wpilogMap.ts recordingToWpilog) with the pose units
// picked in its dialog, and, for a recording imported from a WPILOG file (recording.ts wpilogToRecording), a button
// with what the import kept and skipped that opens the full list. Mounted with one line in RecordingViewer.tsx.
// The file's extra header names the robot code build the recording came from (lib/wpilog.ts
// kineticExtraHeader), and the import dialog shows the build a Kinetic file names.
import { useMemo, useState } from 'react';
import { buildText, recordingBuild, type ParsedRecording, type WpilogImportInfo } from './recording';
import { formatCount } from '../../lib/format';
import { recordingToWpilog, type PoseUnits } from '../../lib/wpilogMap';
import { kineticExtraHeader } from '../../lib/wpilog';
import { saveBinaryFile } from '../../lib/files';
import { baseName } from '../../lib/paths';
import { notify, notifyError } from '../../components/toast';
import { markExported } from '../../robot/recorder';
import { Icon } from '../../components/icons';
import { Modal } from '../../components/Modal';
import { Seg } from '../../components/pickers';

const UNITS_KEY = 'kinetic.wpilogPoseUnits';

function storedUnits(): PoseUnits {
  try {
    return localStorage.getItem(UNITS_KEY) === 'in' ? 'in' : 'm';
  } catch {
    return 'm';
  }
}

function plural(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

/** The export's file name: the recording's name without .jsonl or .wpilog, then .wpilog. */
export function wpilogFileName(recName: string): string {
  return `${baseName(recName).replace(/\.(jsonl|wpilog)$/i, '') || 'recording'}.wpilog`;
}

/** The import summary in a few words, such as "12 entries kept, 2 skipped". */
export function importSummaryText(info: WpilogImportInfo): string {
  return `${plural(info.kept.length, 'entry', 'entries')} kept, ${formatCount(info.skipped.length)} skipped`;
}

export function WpilogExport({ rec }: { rec: ParsedRecording }) {
  const [exporting, setExporting] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const info = rec.wpilog;
  return (
    <>
      {info && (
        <button
          className="btn ghost small wpilog-import-btn"
          onClick={() => setShowImport(true)}
          title="What the WPILOG import kept and left out"
        >
          <Icon name="info" size={14} /> {importSummaryText(info)}
        </button>
      )}
      <button
        className="btn wpilog-export-btn"
        onClick={() => setExporting(true)}
        disabled={!rec.entries.length && !rec.marks.length}
        title="Every topic and mark, as a file for AdvantageScope and other WPILib tools"
      >
        <Icon name="download" /> Export to WPILOG…
      </button>
      {exporting && <WpilogExportDialog rec={rec} onClose={() => setExporting(false)} />}
      {showImport && info && <WpilogImportDialog name={baseName(rec.name)} info={info} onClose={() => setShowImport(false)} />}
    </>
  );
}

function WpilogExportDialog({ rec, onClose }: { rec: ParsedRecording; onClose(): void }) {
  const [units, setUnits] = useState<PoseUnits>(storedUnits);
  const [busy, setBusy] = useState(false);
  const build = useMemo(() => recordingBuild(rec.entries, rec.wpilog), [rec]);
  const result = useMemo(
    () => recordingToWpilog({ entries: rec.entries, marks: rec.marks }, { poseUnits: units, extraHeader: kineticExtraHeader(build) }),
    [rec, units, build],
  );
  const topicCount = result.entries.length - (rec.marks.length ? 1 : 0);

  const pickUnits = (u: PoseUnits) => {
    setUnits(u);
    try {
      localStorage.setItem(UNITS_KEY, u);
    } catch {
      /* ignore */
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const path = await saveBinaryFile(wpilogFileName(rec.name), result.bytes, [{ name: 'WPILOG', extensions: ['wpilog'] }]);
      if (!path) return;
      const left = result.skipped.length ? ` ${plural(result.skipped.length, 'topic', 'topics')} left out.` : '';
      notify(`Exported ${plural(result.entries.length, 'entry', 'entries')}${path !== 'download' ? ` to ${path}` : ''}.${left}`, 'ok');
      markExported(rec.name); // the whole recording is in a file now
      onClose();
    } catch (e) {
      notifyError('Could not export the WPILOG file', e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Export to WPILOG"
      onClose={onClose}
      width="min(560px, calc(100vw - 32px))"
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={`btn primary ${busy ? 'busy' : ''}`} onClick={() => void save()} disabled={busy || !result.entries.length}>
            Save WPILOG…
          </button>
        </>
      }
    >
      <div className="col wpilog-dialog">
        <div className="hint">
          A WPILOG file holds every topic and mark of this recording. AdvantageScope and other WPILib tools open it.
        </div>
        <div className="form-grid">
          {/* the radio group carries the name; the visible label is not read twice */}
          <span className="label" aria-hidden>
            Pose units
          </span>
          <div>
            <Seg
              ariaLabel="Pose units"
              value={units}
              options={[
                { value: 'm', label: 'Meters', title: 'What AdvantageScope expects' },
                { value: 'in', label: 'Inches', title: 'The units Kinetic uses' },
              ]}
              onChange={pickUnits}
            />
          </div>
        </div>
        <div className="hint">Headings are in radians either way. Kinetic reads the file back in inches whichever you pick.</div>
        <div>
          <strong>{plural(topicCount, 'topic', 'topics')}</strong>, <strong>{plural(rec.marks.length, 'mark', 'marks')}</strong>, and{' '}
          <strong>{plural(result.records, 'record', 'records')}</strong> in all.
        </div>
        {build && (
          <div className="hint" style={{ overflowWrap: 'anywhere' }}>
            Names the robot code it came from: <span className="mono">{buildText(build)}</span>.
          </div>
        )}
        {result.skippedValues > 0 && (
          <div className="hint">Leaves out {plural(result.skippedValues, 'value', 'values')} that did not fit the type of their topic.</div>
        )}
        {result.skipped.length > 0 && <SkippedList title="Topics left out" items={result.skipped} />}
      </div>
    </Modal>
  );
}

function WpilogImportDialog({ name, info, onClose }: { name: string; info: WpilogImportInfo; onClose(): void }) {
  return (
    <Modal
      title="WPILOG import"
      onClose={onClose}
      width="min(620px, calc(100vw - 32px))"
      actions={
        <button type="button" className="btn primary" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="col wpilog-dialog">
        <div>
          <span className="mono">{name}</span>: <strong>{importSummaryText(info)}</strong>.
        </div>
        {info.build ? (
          <div className="hint" style={{ overflowWrap: 'anywhere' }}>
            Robot code: <span className="mono">{buildText(info.build)}</span>
          </div>
        ) : (
          info.extraHeader && (
            <div className="hint">
              File header: <span className="mono">{info.extraHeader}</span>
            </div>
          )
        )}
        {info.truncated && <div className="hint">The file ends partway through a record, so its last record is missing.</div>}
        {info.skippedRecords > 0 && (
          <div className="hint">Left out {plural(info.skippedRecords, 'record', 'records')} that Kinetic could not read.</div>
        )}
        {info.skipped.length > 0 && <SkippedList title="Entries skipped" items={info.skipped} />}
        {info.kept.length > 0 && (
          <section className="col" aria-label="Entries kept">
            <strong>Entries kept</strong>
            <ul className="scroll mono wpilog-list" style={{ maxHeight: 180, margin: 0, paddingLeft: 20 }}>
              {info.kept.map((n, i) => (
                <li key={`${n}-${i}`} style={{ overflowWrap: 'anywhere' }}>
                  {n}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}

function SkippedList({ title, items }: { title: string; items: { name: string; reason: string }[] }) {
  return (
    <section className="col" aria-label={title}>
      <strong>{title}</strong>
      <ul className="scroll wpilog-list" style={{ maxHeight: 180, margin: 0, paddingLeft: 20 }}>
        {items.map((s, i) => (
          <li key={`${s.name}-${i}`} style={{ overflowWrap: 'anywhere' }}>
            <span className="mono">{s.name}</span>: {s.reason}
          </li>
        ))}
      </ul>
    </section>
  );
}
