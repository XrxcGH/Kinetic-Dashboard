// Hub LED codes and the hub's electrical limits (DIAGNOSTICS-SPEC §4.7), in Kinetic's own words with links to REV's
// pages and ftc-docs.  HubLedHelpButton opens them in a dialog (components/Modal: focus stays inside, Esc closes, the
// focus goes back to the button).  Used by the Hubs card, a hub row that stopped responding, and the Hub health widget.
// Kinetic never changes the LED (it reads the hubs only).
import { useState } from 'react';
import { Modal } from '../Modal';
import { notify } from '../toast';
import { openExternal } from '../../lib/ipc';
import './diag.css';

/** REV's LED blink code page, its Control Hub basics (limits), and ftc-docs' Control Hub page. */
export const REV_LED_URL = 'https://docs.revrobotics.com/duo-control/troubleshooting-the-control-system/led-blink-codes';
export const REV_HUB_BASICS_URL = 'https://docs.revrobotics.com/duo-control/control-system-overview/control-hub-basics';
export const FTC_DOCS_HUB_URL =
  'https://ftc-docs.firstinspires.org/programming_resources/shared/managing_control_hub/Managing-a-Control-Hub.html';
/** gm0's bulk reads page (the Hubs card's hint when bulk reads are OFF). */
export const GM0_BULK_URL = 'https://gm0.org/en/latest/docs/software/tutorials/bulk-reads.html';

export interface LedCode {
  led: string;
  meaning: string;
  todo: string;
}

/** What each hub LED pattern means and what to do (§4.7). */
export const LED_CODES: readonly LedCode[] = [
  { led: 'Solid green', meaning: 'The hub is talking to the Robot Controller.', todo: 'Nothing.' },
  {
    led: 'Green with N blue blinks about every 5 s (Expansion Hub)',
    meaning: 'N is the hub address (2 from the factory; firmware 1.7.0 or newer).',
    todo: 'Compare N with the address on the Hubs card.',
  },
  {
    led: 'Solid blue',
    meaning: 'Powered (battery above 7 V) and waiting for the Robot Controller.',
    todo: 'On a Control Hub for more than 30 s, the Robot Controller app is not talking to the hub: update all software first.',
  },
  {
    led: 'Blinking blue',
    meaning: 'The keep-alive timed out. It clears when the Robot Controller talks to the hub again.',
    todo: "Check the Robot Controller app and the hub's cable.",
  },
  {
    led: 'Blinking orange',
    meaning: 'The battery is below 7 V, or the hub has USB power only. This pattern wins over the keep-alive one.',
    todo: 'Connect a charged battery and check the XT30 plug.',
  },
  {
    led: 'Magenta or yellow blink after a short button press',
    meaning: 'The Wi-Fi band switched: magenta is 5 GHz, yellow is 2.4 GHz (Control Hub OS 1.1.2 or newer).',
    todo: 'Reconnect the Driver Station and the laptop.',
  },
  {
    led: 'Many colors while the button is held at power-on',
    meaning: 'A Wi-Fi factory reset (about 30 s): the name and password go back to the defaults and the band to 2.4 GHz.',
    todo: 'Set the password again and switch back to 5 GHz.',
  },
  {
    led: 'Dark, or no answer after a failed update',
    meaning: "Not listed on REV's LED page.",
    todo: "Use REV Hardware Client 2 and REV's Expansion Hub troubleshooting.",
  },
];

export interface HubLimit {
  what: string;
  limit: string;
}

/** The hub's electrical limits (§1.3, REV Control Hub basics), in Kinetic's words. */
export const HUB_LIMITS: readonly HubLimit[] = [
  { what: 'Battery input', limit: '8 V minimum, 12 V typical, 15 V maximum. The LED blinks orange below 7 V.' },
  { what: 'Motor ports', limit: '10 A continuous each, 20 A at most (fuse limited). The outputs protect themselves near their heat limit.' },
  { what: 'Servo ports', limit: '2 A per pair of ports.' },
  { what: '+5 V ports', limit: 'The two ports share 2 A.' },
  { what: 'Servo and +5 V ports together', limit: '5 A.' },
  { what: 'I2C', limit: 'Four buses, 500 mA per port.' },
];

/** The limits as one tooltip line for the Current column. */
export const HUB_LIMITS_TITLE = HUB_LIMITS.map((l) => `${l.what}: ${l.limit}`).join('\n');

function open(url: string) {
  openExternal(url, (e) => notify(String(e), 'err'));
}

/** A link-styled button that opens a page in the browser. */
export function ExternalLink({ url, children }: { url: string; children: string }) {
  return (
    <button type="button" className="diag-link" onClick={() => open(url)} title={url}>
      {children}
    </button>
  );
}

/** The LED table, the limits table, and the links (the dialog's body). */
export function HubLedHelp() {
  return (
    <div className="diag-help">
      <p className="hint">
        The light on each hub tells you how it is doing. Kinetic only reads the hubs; it never changes the light.
      </p>
      <div className="table-box">
        <table className="table diag-help-table" aria-label="Hub LED codes">
          <thead>
            <tr>
              <th scope="col">LED</th>
              <th scope="col">Meaning</th>
              <th scope="col">What to do</th>
            </tr>
          </thead>
          <tbody>
            {LED_CODES.map((c) => (
              <tr key={c.led}>
                <th scope="row">{c.led}</th>
                <td>{c.meaning}</td>
                <td>{c.todo}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="diag-help-title">Hub limits</h3>
      <div className="table-box">
        <table className="table diag-help-table" aria-label="Hub limits">
          <tbody>
            {HUB_LIMITS.map((l) => (
              <tr key={l.what}>
                <th scope="row">{l.what}</th>
                <td>{l.limit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint diag-help-links">
        More: <ExternalLink url={REV_LED_URL}>REV: LED blink codes</ExternalLink>,{' '}
        <ExternalLink url={REV_HUB_BASICS_URL}>REV: Control Hub basics</ExternalLink>, and{' '}
        <ExternalLink url={FTC_DOCS_HUB_URL}>ftc-docs: managing a Control Hub</ExternalLink>.
      </p>
    </div>
  );
}

/**
 * "Hub LED codes": a button that opens the LED and limits help.  `small` for a table row or a widget; `label` to name
 * it differently, and `ariaLabel` (which starts with the visible label) to say which hub a row's button is for.
 */
export function HubLedHelpButton({ small, label = 'Hub LED codes', ariaLabel, className }: { small?: boolean; label?: string; ariaLabel?: string; className?: string }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`btn ${small ? 'small ghost' : ''} diag-led-btn ${className ?? ''}`} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={ariaLabel}>
        <span className="diag-led-dot" aria-hidden />
        {label}
      </button>
      {isOpen && (
        <Modal
          title="Hub LED codes and limits"
          onClose={() => setOpen(false)}
          width="min(820px, calc(100vw - 32px))"
          actions={
            <button type="button" className="btn primary" onClick={() => setOpen(false)}>
              Close
            </button>
          }
        >
          <HubLedHelp />
        </Modal>
      )}
    </>
  );
}
