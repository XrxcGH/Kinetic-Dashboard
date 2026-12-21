// Calibration check (VISION-TOOLS-SPEC §4.6 "Calibration check" and V28; item 11 plan S34): a Vision tool dialog that
// reads a camera calibration (an MRCAL camera model, an SDK calibration XML file, or a 3DF Zephyr export; opened or
// pasted), checks it with tuning/calibrationCheck.ts (S33), and writes the entry the FTC SDK reads, to paste into an
// existing calibration file or to save as a file for the Control Hub's Manage page.  No solver (VISION Q3): it links
// MRCAL and 3DF Zephyr.  Only values that cannot be used fail; every other problem is a warning (Kinetic's call, S33
// review).  Each check shows an icon and words, never color alone.  Nothing is sent to the robot.  The view's pure
// parts are calibrationCheckModel.ts.
//
// The UI audit fills the dialog with a made-up SDK file and datasheet through window.__kineticCalibrationCheckSeed (dev
// builds, registered only while globalThis.__kineticAudit is set): nothing is read from a file or a robot, and nothing
// is written.
import { useEffect, useId, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import { Modal } from '../../components/Modal';
import { Icon, type IconName } from '../../components/icons';
import { EmptyState } from '../../components/pageKit';
import { notify, notifyError } from '../../components/toast';
import { openTextFile, saveTextFile } from '../../lib/files';
import { openExternal } from '../../lib/ipc';
import { vocab } from '../../lib/vocab';
import { CALIBRATION_CHECK_TEXT, usbIdOk, type CheckStatus, type UsbCameraId } from '../../tuning/calibrationCheck';
import {
  CALIBRATION_FILE_FILTERS,
  CHECK_LABELS,
  EMPTY_INPUTS,
  MAX_FOV_DEG,
  SOURCE_LABELS,
  STATUS_WORDS,
  calibrationOptionLabel,
  calibrationOutput,
  distortionText,
  fovText,
  readInputs,
  startingIds,
  valueText,
  verdictText,
  viewCalibration,
  type CalibrationInputs,
  type InputKey,
} from './calibrationCheckModel';
import './vision.css';
import './colorTuner.css';
import './calibrationCheck.css';

/** The Vision page's Tools entry, without `open` (tools.ts adds `open: openCalibrationCheck`). */
export const CALIBRATION_CHECK_TOOL = {
  id: 'calibrationCheck',
  label: 'Calibration check',
  hint: 'Check a camera calibration and write it for the SDK.',
} as const;

const MRCAL_URL = 'https://mrcal.secretsauce.net/';
const ZEPHYR_URL = 'https://www.3dflow.net/';

/** The audit's made-up file and boxes (see the seed at the end). */
interface CalibrationSeed {
  text: string;
  fileName: string;
  inputs: CalibrationInputs;
}

// ------------------------------------------------------------------------------------------------ host

const useCalibrationHost = create<{ open: boolean; seed: CalibrationSeed | null; key: number }>(() => ({ open: false, seed: null, key: 0 }));
let hostRoot: Root | null = null;

function CalibrationHost() {
  const { open, seed, key } = useCalibrationHost();
  return open ? <CalibrationCheck key={key} seed={seed} onClose={() => useCalibrationHost.setState({ open: false, seed: null })} /> : null;
}

function mountHost() {
  if (hostRoot) return;
  const el = document.createElement('div');
  el.dataset.host = 'calibration-check';
  document.body.appendChild(el);
  hostRoot = createRoot(el);
  hostRoot.render(<CalibrationHost />);
}

/** Opens the calibration check (a dialog). The first call mounts its own small host under document.body. */
export function openCalibrationCheck(): void {
  mountHost();
  useCalibrationHost.setState((s) => ({ open: true, seed: null, key: s.key + 1 }));
}

// ------------------------------------------------------------------------------------------------ dialog

const STATUS_LOOK: Record<CheckStatus, { badge: string; icon: IconName }> = {
  pass: { badge: 'ok', icon: 'check' },
  warn: { badge: 'warn', icon: 'alert' },
  fail: { badge: 'err', icon: 'stopSign' },
  skip: { badge: 'off', icon: 'minus' },
};

function StatusBadge({ status }: { status: CheckStatus }) {
  const look = STATUS_LOOK[status];
  return (
    <span className={`badge ${look.badge}`}>
      <Icon name={look.icon} size={12} /> {STATUS_WORDS[status]}
    </span>
  );
}

/** The last part of a path ("C:\cal\cam.cameramodel" gives "cam.cameramodel"). */
const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

/** A number box for the typed values: plain text, so a half-typed number stays as typed. */
function NumberBox({ id, label, unit, value, bad, onChange, describedBy }: { id: string; label: string; unit: 'px' | '°'; value: string; bad: boolean; onChange(v: string): void; describedBy?: string }) {
  return (
    <label className="vp-cc-box" htmlFor={id}>
      <span className="vp-ct-label">
        {label}
        <span className="sr-only"> ({unit === 'px' ? 'pixels' : 'degrees'})</span>
      </span>
      <span className="vp-cc-unit">
        <input
          id={id}
          className="input small mono"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={bad ? true : undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          spellCheck={false}
        />
        <span className="hint" aria-hidden>
          {unit}
        </span>
      </span>
    </label>
  );
}

function CalibrationCheck({ onClose, seed }: { onClose(): void; seed: CalibrationSeed | null }) {
  const uid = useId();
  const T = CALIBRATION_CHECK_TEXT;
  const [said, setSaid] = useState('');
  const [text, setText] = useState(seed?.text ?? '');
  const [fileName, setFileName] = useState(seed?.fileName ?? '');
  const [inputs, setInputs] = useState<CalibrationInputs>(seed?.inputs ?? EMPTY_INPUTS);
  const [index, setIndex] = useState(0);
  const [opened, setOpened] = useState(0);
  const setInput = (key: InputKey, v: string) => setInputs((s) => ({ ...s, [key]: v }));

  const view = useMemo(() => (text.trim() ? viewCalibration(text, fileName, inputs, index) : null), [text, fileName, inputs, index]);
  const bad = useMemo(() => new Set(readInputs(inputs).bad), [inputs]);
  const cal = view?.calibration ?? null;
  const check = view?.check ?? null;
  const list = view?.parse.ok ? view.parse.calibrations : [];

  // the camera ids start again from the file's own (an SDK file), or empty, whenever another file or calibration is
  // picked, so one camera's ids never carry over to another camera's calibration
  const [ids, setIds] = useState<UsbCameraId>(() => startingIds(cal));
  const idKey = `${opened}|${fileName}|${view?.index ?? 0}|${cal?.camera?.vid ?? ''}|${cal?.camera?.pid ?? ''}`;
  useEffect(() => {
    setIds(startingIds(cal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKey]);
  const out = calibrationOutput(cal, check, ids);

  const needSize = (!!view && !view.parse.ok && view.parse.error === T.noSize) || !!inputs.widthPx || !!inputs.heightPx;
  const sizeBad = bad.has('widthPx') || bad.has('heightPx');
  const fovBad = bad.has('hfovDeg') || bad.has('vfovDeg') || bad.has('dfovDeg');

  const openFile = () => {
    openTextFile(CALIBRATION_FILE_FILTERS).then(
      (f) => {
        if (!f) return;
        setText(f.text);
        setFileName(baseName(f.name));
        setIndex(0);
        setOpened((n) => n + 1);
        setSaid(`Opened ${baseName(f.name)}.`);
      },
      (e) => notifyError('Could not open the file', e),
    );
  };
  const copyEntry = () => {
    if (!out.ok) return;
    navigator.clipboard.writeText(out.entry).then(
      () => {
        notify('Copied the SDK calibration entry.', 'ok');
        setSaid('Copied the SDK calibration entry.');
      },
      (e) => notifyError('Could not copy the entry', e),
    );
  };
  const saveFile = () => {
    if (!out.ok) return;
    saveTextFile(out.fileName, out.file, [{ name: 'XML', extensions: ['xml'] }], 'application/xml').then(
      (path) => {
        if (!path) return;
        const msg = path === 'download' ? `Downloaded ${out.fileName}.` : `Saved ${path}.`;
        notify(msg, 'ok');
        setSaid(msg);
      },
      (e) => notifyError('Could not save the calibration file', e),
    );
  };
  const link = (url: string, words: string) => (
    <a
      href={url}
      onClick={(e) => {
        e.preventDefault();
        openExternal(url, (err) => notify(String(err), 'err'));
      }}
    >
      {words}
    </a>
  );

  return (
    <Modal
      title="Calibration check"
      onClose={onClose}
      width="min(1080px, calc((100vw - 32px) / var(--css-zoom, 1)))"
      actions={
        <>
          <button type="button" className="btn" onClick={copyEntry} disabled={!out.ok} title={out.ok ? 'Copy the <Camera> entry to paste into an existing calibration file' : out.why}>
            <Icon name="copy" size={14} /> Copy entry
          </button>
          <button type="button" className="btn" onClick={saveFile} disabled={!out.ok} title={out.ok ? `Save a calibration file to upload on the ${vocab('controller')}’s Manage page` : out.why}>
            <Icon name="download" size={14} /> Save file
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="vp-cc" data-vp="calibration-check">
        <span className="sr-only" role="status" aria-live="polite">
          {said}
        </span>
        <p className="hint vp-ct-note">
          Kinetic checks a calibration; it does not make one. Calibrate with {link(MRCAL_URL, 'MRCAL')} or {link(ZEPHYR_URL, '3DF Zephyr')}, then open or paste
          the result here.
        </p>
        <div className="vp-cc-main">
          <div className="vp-ct-side">
            <section className="vp-ct-group" aria-labelledby={`${uid}-in`}>
              <div className="vp-ct-row">
                <h3 className="vp-ct-title" id={`${uid}-in`}>
                  Calibration
                </h3>
                <button type="button" className="btn small" onClick={openFile}>
                  <Icon name="folder" size={13} /> Open file
                </button>
              </div>
              {(seed || fileName || cal) && (
                <div className="vp-ct-row">
                  {seed && (
                    <span className="vp-ct-chip">
                      <Icon name="info" size={13} /> Made-up calibration
                    </span>
                  )}
                  {fileName && !seed && (
                    <span className="vp-ct-chip">
                      <Icon name="file" size={13} /> {fileName}
                    </span>
                  )}
                  {cal && (
                    <span className="vp-ct-chip" data-vp="calibration-source">
                      <Icon name="camera" size={13} /> {SOURCE_LABELS[cal.source]}
                    </span>
                  )}
                </div>
              )}
              <label className="vp-cc-text">
                <span className="vp-ct-label">File text</span>
                <textarea
                  className="textarea mono vp-cc-area"
                  rows={8}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    if (!e.target.value.trim()) setFileName('');
                  }}
                  placeholder="Paste an MRCAL camera model, an SDK calibration XML file, or a 3DF Zephyr export."
                  spellCheck={false}
                  autoComplete="off"
                  aria-describedby={view && !view.parse.ok ? `${uid}-err` : undefined}
                />
              </label>
              {view && !view.parse.ok && (
                <p className="vp-ct-note vp-cc-error" id={`${uid}-err`} data-vp="calibration-error">
                  <Icon name="alert" size={13} /> {view.parse.error}
                </p>
              )}
              {needSize && (
                <div className="vp-cc-boxes" role="group" aria-labelledby={`${uid}-size`}>
                  <h4 className="vp-ct-legend vp-cc-wide" id={`${uid}-size`}>
                    Image size the camera was calibrated at
                  </h4>
                  <NumberBox id={`${uid}-w`} label="Width" unit="px" value={inputs.widthPx} bad={bad.has('widthPx')} onChange={(v) => setInput('widthPx', v)} describedBy={`${uid}-sizeh`} />
                  <NumberBox id={`${uid}-h`} label="Height" unit="px" value={inputs.heightPx} bad={bad.has('heightPx')} onChange={(v) => setInput('heightPx', v)} describedBy={`${uid}-sizeh`} />
                  <p className="hint vp-ct-note vp-cc-wide" id={`${uid}-sizeh`}>
                    {sizeBad ? 'Enter whole numbers of pixels above 0.' : 'Used only when the file does not give the size.'}
                  </p>
                </div>
              )}
              {list.length > 1 && (
                <label className="vp-ct-field">
                  <span className="vp-ct-label">Entry</span>
                  <select className="select small vp-cc-pick" value={view?.index ?? 0} onChange={(e) => setIndex(Number(e.target.value))}>
                    {list.map((c, i) => (
                      <option key={i} value={i}>
                        {calibrationOptionLabel(c)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {cal?.notes.map((n) => (
                <p key={n} className="hint vp-ct-note">
                  <Icon name="info" size={13} /> {n}
                </p>
              ))}
            </section>

            <section className="vp-ct-group" aria-labelledby={`${uid}-cmp`}>
              <h3 className="vp-ct-title" id={`${uid}-cmp`}>
                Compare with
              </h3>
              <div className="vp-cc-boxes">
                <NumberBox
                  id={`${uid}-rep`}
                  label="Reprojection error"
                  unit="px"
                  value={inputs.reprojectionPx}
                  bad={bad.has('reprojectionPx')}
                  onChange={(v) => setInput('reprojectionPx', v)}
                  describedBy={`${uid}-reph`}
                />
              </div>
              <p className="hint vp-ct-note" id={`${uid}-reph`}>
                {bad.has('reprojectionPx') ? 'Enter a number of pixels above 0.' : 'The mean (RMS) error your calibration tool reports. It replaces one the file gives.'}
              </p>
              <div className="vp-cc-boxes vp-cc-fov" role="group" aria-labelledby={`${uid}-fov`}>
                <h4 className="vp-ct-legend vp-cc-wide" id={`${uid}-fov`}>
                  Datasheet field of view
                </h4>
                <NumberBox id={`${uid}-hf`} label="Horizontal" unit="°" value={inputs.hfovDeg} bad={bad.has('hfovDeg')} onChange={(v) => setInput('hfovDeg', v)} describedBy={`${uid}-fovh`} />
                <NumberBox id={`${uid}-vf`} label="Vertical" unit="°" value={inputs.vfovDeg} bad={bad.has('vfovDeg')} onChange={(v) => setInput('vfovDeg', v)} describedBy={`${uid}-fovh`} />
                <NumberBox id={`${uid}-df`} label="Diagonal" unit="°" value={inputs.dfovDeg} bad={bad.has('dfovDeg')} onChange={(v) => setInput('dfovDeg', v)} describedBy={`${uid}-fovh`} />
                <p className="hint vp-ct-note vp-cc-wide" id={`${uid}-fovh`}>
                  {fovBad ? `Enter degrees above 0 and up to ${MAX_FOV_DEG}.` : 'Any of the three the datasheet gives, for the same image size.'}
                </p>
              </div>
            </section>
          </div>

          <div className="vp-ct-side">
            {!cal || !check ? (
              <EmptyState icon="camera" title={view ? 'No calibration read' : 'No calibration yet'} compact>
                {view ? 'Fix the file text, or open another file.' : 'Open a calibration file or paste its text to check it.'}
              </EmptyState>
            ) : (
              <>
                <section className="vp-ct-group" aria-labelledby={`${uid}-checks`} data-vp="calibration-checks" data-worst={check.worst}>
                  <div className="vp-ct-row">
                    <h3 className="vp-ct-title" id={`${uid}-checks`}>
                      Checks
                    </h3>
                    <StatusBadge status={check.worst === 'skip' ? 'pass' : check.worst} />
                  </div>
                  <p className="vp-ct-note" data-vp="calibration-verdict">
                    {verdictText(check)}
                  </p>
                  <ul className="vp-cc-checks">
                    {check.items.map((it) => (
                      <li key={it.id} className="vp-cc-check" data-status={it.status}>
                        <StatusBadge status={it.status} />
                        <span className="vp-cc-check-text">
                          <strong>{CHECK_LABELS[it.id]}</strong>
                          {it.text ? <span>{it.text}</span> : <span className="hint">Not checked: the values cannot be used.</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="vp-ct-group" aria-labelledby={`${uid}-vals`}>
                  <h3 className="vp-ct-title" id={`${uid}-vals`}>
                    Values
                  </h3>
                  <table className="vp-ct-table vp-cc-values">
                    <tbody>
                      <tr>
                        <th scope="row">Image size</th>
                        <td className="mono">
                          {valueText(cal.widthPx)} × {valueText(cal.heightPx)} px
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">Focal length (fx, fy)</th>
                        <td className="mono">
                          {valueText(cal.fx)}, {valueText(cal.fy)} px
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">Principal point (cx, cy)</th>
                        <td className="mono">
                          {valueText(cal.cx)}, {valueText(cal.cy)} px
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">Distortion</th>
                        <td className="mono">{distortionText(cal)}</td>
                      </tr>
                      {check.fov && (
                        <tr>
                          <th scope="row">Field of view</th>
                          <td>{fovText(check.fov)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </section>

                <section className="vp-ct-group" aria-labelledby={`${uid}-sdk`}>
                  <h3 className="vp-ct-title" id={`${uid}-sdk`}>
                    SDK entry
                  </h3>
                  <div className="vp-cc-boxes">
                    <label className="vp-cc-box">
                      <span className="vp-ct-label">Vendor id</span>
                      <input
                        className="input small mono"
                        value={ids.vid}
                        onChange={(e) => setIds((s) => ({ ...s, vid: e.target.value }))}
                        placeholder="0x046D"
                        aria-invalid={ids.vid && !usbIdOk(ids.vid) ? true : undefined}
                        aria-describedby={out.ok ? `${uid}-idh` : `${uid}-idh ${uid}-why`}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </label>
                    <label className="vp-cc-box">
                      <span className="vp-ct-label">Product id</span>
                      <input
                        className="input small mono"
                        value={ids.pid}
                        onChange={(e) => setIds((s) => ({ ...s, pid: e.target.value }))}
                        placeholder="0x0825"
                        aria-invalid={ids.pid && !usbIdOk(ids.pid) ? true : undefined}
                        aria-describedby={out.ok ? `${uid}-idh` : `${uid}-idh ${uid}-why`}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </label>
                  </div>
                  <p className="hint vp-ct-note" id={`${uid}-idh`}>
                    The camera’s USB ids. On Windows, Device Manager shows them under the camera’s hardware ids (VID and PID).
                  </p>
                  {out.ok ? (
                    <>
                      <pre className="code vp-cc-xml" data-vp="calibration-entry">
                        {out.entry}
                      </pre>
                      <p className="hint vp-ct-note">
                        Copy the entry into an existing calibration file, or save a file and upload it on the {vocab('controller')}’s Manage page. The SDK uses it when
                        the camera streams at {valueText(cal.widthPx)} × {valueText(cal.heightPx)}.
                      </p>
                    </>
                  ) : (
                    <p className="vp-ct-note vp-cc-error" id={`${uid}-why`} data-vp="calibration-entry-why">
                      <Icon name="alert" size={13} /> {out.why}
                    </p>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ UI audit seed

/** A made-up SDK calibration file: one camera at two sizes, the first with problems to warn about. */
const SEED_TEXT = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<!-- Made-up values for Kinetic's UI audit: not a real camera. -->
<Calibrations>
    <Camera vid="0x1234" pid="0x0ABC">
        <Calibration
            size="640 480"
            focalLength="662.5f, 648.1f"
            principalPoint="356.4f, 251.2f"
            distortionCoefficients="0.0521, -0.1478, 0.0011, -0.0007, 0.0913, 0, 0, 0"
            />
        <Calibration
            size="1280 720"
            focalLength="980.5f, 980.1f"
            principalPoint="642.2f, 357.6f"
            distortionCoefficients="0.06, -0.15, 0.001, -0.002, 0.09, 0, 0, 0"
            />
    </Camera>
</Calibrations>
`;

/** Opens the calibration check with a made-up file and datasheet (nothing is read from a file or a robot, nothing written). */
function seedCalibrationCheck(): string {
  mountHost();
  useCalibrationHost.setState((s) => ({
    open: true,
    key: s.key + 1,
    seed: { text: SEED_TEXT, fileName: 'made-up-calibrations.xml', inputs: { ...EMPTY_INPUTS, reprojectionPx: '1.4', hfovDeg: '70.4', vfovDeg: '43.3' } },
  }));
  return 'seeded';
}

if (import.meta.env.DEV) {
  const G = globalThis as typeof globalThis & { __kineticAudit?: unknown; __kineticCalibrationCheckSeed?: () => string };
  if (G.__kineticAudit) G.__kineticCalibrationCheckSeed = seedCalibrationCheck;
}
