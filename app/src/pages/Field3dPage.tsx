// 3D Field (ROBOT3D-SPEC §3, §3b; item 8 plan S14): the field, the robot (a box from the robot configuration, or the
// demo robot), its ghosts and trail, the planned routes, the no-go areas, and the shot arc in 3D, live or in a replay,
// with camera views, layers, and saved views. The view itself (three.js) loads on demand, so the app's first chunk
// stays small. The help names the camera keys and the competition rule (R704: a practice and pit tool).
import { lazy, Suspense, useState } from 'react';
import { Modal } from '../components/Modal';
import { CAMERA_KEY_ROWS } from '../field/3d/views';
import '../components/panelKit.css';
import './field3d/field3d.css';

const Field3dView = lazy(() => import('./field3d/Field3dView'));

/** The competition note (R704), shown in the page help and under the side panels. */
export const FIELD3D_R704 = 'Practice and pit use only: no laptop on robot Wi-Fi during matches.';

export default function Field3dPage() {
  const [help, setHelp] = useState(false);
  return (
    <div className="sp-page f3-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>3D Field</h1>
        <span className="page-sub">See the robot, its routes, and the field in 3D, live or from a recording.</span>
        <div className="toolbar">
          <button type="button" className="btn small" title="Camera keys and the competition rule" onClick={() => setHelp(true)} data-f3-help>
            Help
          </button>
        </div>
      </div>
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
            <p className="f3-help-note">
              <strong>Competition:</strong> {FIELD3D_R704}
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
