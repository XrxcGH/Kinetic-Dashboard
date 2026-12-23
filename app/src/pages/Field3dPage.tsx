// 3D Field (§3b): the field, the robot (a box from the robot configuration, or the
// demo robot), its ghosts and trail, the planned routes, the no-go areas, and the shot arc in 3D, live or in a replay,
// with camera views, layers, and saved views. The view itself (three.js) loads on demand, so the app's first chunk
// stays small. The help names the camera keys and the competition rule (a practice and pit tool).
// G47: the header row holds the sources (Robot, Sim, Log…, Hub logs…) and Run sim (field3d/SourceBar.tsx); the page
// also takes a dropped .wpilog or .jsonl, the view keys 1 to 6, and shows the wrong-season line (SourceExtras).
import { lazy, Suspense, useRef, useState } from 'react';
import { LastValues } from '../components/LastValues';
import { Modal } from '../components/Modal';
import { CAMERA_KEY_ROWS, VIEW_PRESET_KEYS } from '../field/3d/views';
import { ANY_VALUES } from '../robot/contact';
import { useOldSince } from '../robot/selectors';
import { SourceBar, SourceExtras } from './field3d/SourceBar';
import '../components/panelKit.css';
import './field3d/field3d.css';

const Field3dView = lazy(() => import('./field3d/Field3dView'));

/** The competition note, shown in the page help and under the side panels. */
export const FIELD3D_R704 = 'Practice and pit use only: no laptop on robot Wi-Fi during matches.';

/** The page's own keys (anywhere on the page except in a text field), for the help. */
const PAGE_KEY_ROWS: readonly { keys: string; what: string }[] = [
  ...VIEW_PRESET_KEYS.map((k) => ({ keys: k.key, what: k.label })),
  { keys: 'A / T / E', what: 'In a replay, jump to AUTO, TELEOP, or ENDGAME (outside the 3D view, where A and E move the camera)' },
];

export default function Field3dPage() {
  const [help, setHelp] = useState(false);
  const oldAt = useOldSince([ANY_VALUES]);
  const pageRef = useRef<HTMLDivElement>(null);
  return (
    <div className="sp-page f3-page" ref={pageRef}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>3D Field</h1>
        <LastValues since={oldAt} />
        <span className="page-sub">See the robot, its routes, and the field in 3D, live or from a recording.</span>
        <div className="toolbar">
          <SourceBar />
          <button type="button" className="btn small" title="Camera keys and the competition rule" onClick={() => setHelp(true)} data-f3-help>
            Help
          </button>
        </div>
      </div>
      <SourceExtras pageRef={pageRef} />
      <Suspense
        fallback={
          <p className="hint f3-loading" role="status">
            Loading the 3D view…
          </p>
        }
      >
        <Field3dView />
      </Suspense>
      <p className="hint f3-r704">{FIELD3D_R704}</p>
      {help && (
        <Modal title="3D Field help" onClose={() => setHelp(false)} width={560}>
          <div className="f3-help">
            <p>Click the 3D view, or move to it with Tab, first: the keys below act only while it has the keyboard focus.</p>
            <table className="f3-keys">
              <caption className="sp-sr-only">Camera controls</caption>
              <thead>
                <tr>
                  <th scope="col">Keys</th>
                  <th scope="col">What they do</th>
                </tr>
              </thead>
              <tbody>
                {CAMERA_KEY_ROWS.map((r) => (
                  <tr key={r.keys}>
                    <td className="mono">{r.keys}</td>
                    <td>{r.what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="f3-keys">
              <caption className="sp-sr-only">Page keys</caption>
              <thead>
                <tr>
                  <th scope="col">Page keys</th>
                  <th scope="col">What they do</th>
                </tr>
              </thead>
              <tbody>
                {PAGE_KEY_ROWS.map((r) => (
                  <tr key={r.keys}>
                    <td className="mono">{r.keys}</td>
                    <td>{r.what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="f3-help-note">
              <strong>Competition:</strong> {FIELD3D_R704}
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
