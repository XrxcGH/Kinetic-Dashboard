// Copy lint extractor fixture (item 6 S1). Not compiled: app/tsconfig.json includes only src and shared.
// The C2 false positives below must never be extracted; the visible strings must be.
// A comment is not text: The colour of the centre line! Saved!
import { useState } from 'react';
import { Colour } from './colour picker';

/** A union type is code: its values are not text. */
type JobStatus = 'queued' | 'cancelled' | 'done';

interface Props {
  /** A type literal is not text either. */
  label: 'Saved!';
  status: JobStatus;
}

enum Mode {
  Grey = 'Grey colour mode',
}

export const SAVE_LABEL = 'Save layout';
export const STALE_NOTE = 'The file changed since this preview. Review it again.';
const ICON_PATH = 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z';
const lowerName = 'Not a SCREAMING constant, so not text';
export const ERRORS = { close: 'The points are too close together', nan: 'A number is missing' };
const TOPIC = 'Arm/Colour';

export function Sample({ status, title = 'Default title' }: Props & { title?: string }) {
  const cancelled = status === 'cancelled';
  const [open] = useState(false);
  if (cancelled) notify('The colour job stopped!', 'warn');
  return (
    <section className="sample colour-grey centre" aria-labelledby="sample-title sample-desc" id="sample colour" data-help="data colour">
      <h2 id="sample-title">Sample heading</h2>
      <p>
        The colour of the centre line
        is <b>grey</b>, and <code>cancelled</code> stays code.
      </p>
      <button type="button" title="Save the layout to the robot" aria-label="Save layout" onClick={() => void 0}>
        <span aria-hidden>●</span> Save now
      </button>
      <input placeholder="Search topics" key="search topics" />
      <img alt="Field drawing" src="field.png" />
      <span>{cancelled ? 'Stopped' : `Running for ${status} s`}</span>
      {open && <div className="panel open">Panel text</div>}
      {status !== 'cancelled' && 'Still running'}
      <Colour name="grey" label={`Pick a ${'colour'}`} />
      <pre>{'Saved! colour'}</pre>
      <Thing label="Arm/Angle" title={TOPIC} />
    </section>
  );
}

export const MENU = [
  { id: 'clear', kind: 'cancelled', label: 'Clear layout…', desc: 'Removes every widget', shortcut: 'Ctrl+L' },
  { id: 'name', name: 'cancelled', className: 'colour menu', tooltip: 'Opens the ' + 'menu for ' + SAVE_LABEL },
];

export async function confirmClear() {
  return askConfirm({ title: 'Clear the layout?', message: 'This removes every widget.', okLabel: 'Clear' });
}
