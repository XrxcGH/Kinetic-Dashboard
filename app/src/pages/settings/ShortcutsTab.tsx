// Settings > Shortcuts: the keyboard shortcuts.
import { SHORTCUTS } from '../../dashboard/dialogs';
import { Card, IC } from './blocks';

function Keys({ keys }: { keys: string }) {
  return (
    <span className="settings-keys">
      {keys.split(' / ').map((k, i) => (
        <span key={`${k}:${i}`} className="settings-keys-part">
          {i > 0 && <span className="muted">or</span>}
          <span className="kbd">{k}</span>
        </span>
      ))}
    </span>
  );
}

export function ShortcutsTab() {
  return (
    <div className="settings-cards">
      <Card id="shortcuts" title="Keyboard shortcuts" sub="On the Dashboard, unless noted." icon={IC.keyboard} wide>
        <div className="table-box settings-table-box">
          <table className="table settings-table">
            <thead>
              <tr>
                <th scope="col">Keys</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {SHORTCUTS.map((s) => (
                <tr key={s.keys}>
                  <td className="settings-keys-cell">
                    <Keys keys={s.keys} />
                  </td>
                  <td>{s.what}</td>
                </tr>
              ))}
              <tr>
                <td className="settings-keys-cell">
                  <Keys keys="Space" />
                </td>
                <td>Play or pause a replay</td>
              </tr>
              <tr>
                <td className="settings-keys-cell">
                  <Keys keys="Ctrl+F" />
                </td>
                <td>Search on the Tunables page</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
