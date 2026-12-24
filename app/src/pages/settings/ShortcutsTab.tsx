// Settings > Shortcuts: the keyboard shortcuts.  "Everywhere" lists the title bar and app-wide keys (TITLEBAR-SPEC section
// 10), "Dashboard" is SHORTCUTS (dashboard/dialogs.tsx), and "Other pages" the keys of single pages.
// Keys are written the Windows way and shown in the macOS form on a Mac (shortcutLabel in lib/platform.ts), where
// Option never opens the menus (it types accented letters) and Control+Command+F is full screen.
import { SHORTCUTS } from '../../dashboard/dialogs';
import { IS_MAC, shortcutLabel } from '../../lib/platform';
import { Card, IC } from './blocks';

/** Keys and what they do; ' / ' separates alternatives (shown with "or"). */
interface ShortcutRow {
  keys: string;
  what: string;
}

/**
 * App-wide keys, shown first.  Only a bare F10 opens the menus: Shift+F10 stays the context-menu key
 * (TabBar, TopicTree, WidgetFrame, and the Auto Builder).
 */
const EVERYWHERE: ShortcutRow[] = [
  { keys: 'Esc', what: 'Stop the running OpMode, and close an open menu or clear the selection' },
  ...(IS_MAC
    ? [{ keys: 'F10', what: "Move to the menus in Kinetic's title bar, and back" }]
    : [
        { keys: 'Alt / F10', what: "Move to the menus in Kinetic's title bar, and back" },
        { keys: 'Alt+F', what: 'Open the File menu' },
        { keys: 'Alt+E', what: 'Open the Edit menu' },
        { keys: 'Alt+V', what: 'Open the View menu' },
        { keys: 'Alt+R', what: 'Open the Robot menu' },
        { keys: 'Alt+H', what: 'Open the Help menu' },
      ]),
  { keys: 'Ctrl+,', what: 'Open Settings' },
  { keys: 'F1', what: 'Open Help' },
  { keys: IS_MAC ? '⌃⌘F' : 'F11', what: 'Turn full screen on or off (desktop app)' },
  { keys: 'Ctrl+=', what: 'Make the UI bigger' },
  { keys: 'Ctrl+-', what: 'Make the UI smaller' },
  { keys: 'Ctrl+0', what: 'Set the UI scale back to 100%' },
];

/** The Dashboard's own keys: Esc is in the first row of Everywhere. */
const DASHBOARD = SHORTCUTS.filter((s) => !s.keys.startsWith('Esc'));

/** Keys that work on one page each (named in their text). */
const OTHER_PAGES: ShortcutRow[] = [
  { keys: 'Space', what: 'Play or pause a replay' },
  { keys: 'Ctrl+F', what: 'Search on the Tunables page' },
];

function Keys({ keys }: { keys: string }) {
  return (
    <span className="settings-keys">
      {keys.split(' / ').map((k, i) => (
        <span key={`${k}:${i}`} className="settings-keys-part">
          {i > 0 && <span className="muted">or</span>}
          <span className="kbd">{shortcutLabel(k)}</span>
        </span>
      ))}
    </span>
  );
}

function Group({ title, rows }: { title: string; rows: ShortcutRow[] }) {
  return (
    <tbody>
      <tr>
        <th scope="rowgroup" colSpan={2} className="settings-table-group">
          {title}
        </th>
      </tr>
      {rows.map((s) => (
        <tr key={s.keys}>
          <td className="settings-keys-cell">
            <Keys keys={s.keys} />
          </td>
          <td>{s.what}</td>
        </tr>
      ))}
    </tbody>
  );
}

export function ShortcutsTab() {
  return (
    <div className="settings-cards">
      <Card id="shortcuts" title="Keyboard shortcuts" sub="Grouped by where they work." icon={IC.keyboard} wide>
        <div className="table-box">
          <table className="table settings-table">
            <thead>
              <tr>
                <th scope="col">Keys</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <Group title="Everywhere" rows={EVERYWHERE} />
            <Group title="Dashboard" rows={DASHBOARD} />
            <Group title="Other pages" rows={OTHER_PAGES} />
          </table>
        </div>
      </Card>
    </div>
  );
}
