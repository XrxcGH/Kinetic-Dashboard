// The one-time "New default tabs" offer (DEFAULT-TABS-SPEC §8).  A layout an older generation of the default layout
// generator drew, or one with no record (imported, downloaded, or from the robot), is never redrawn: once per layout
// name, an info toast offers the new tabs, and its dialog lets the user open them as a new layout, reset to them, or
// keep their tabs.  Showing the toast writes offeredRev into the layout's record, so it never comes back.  A layout
// from the robot or a file is not offered until the user edits it (layoutRev.loadedUntouched).  A layout of the slot
// tabs (generation 2) gets its own short copy: generation 3 brings the one Battery card (layoutRev.newDefaultsOfferGen).
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Modal } from '../components/Modal';
import { navigate, useNav } from '../lib/nav';
import { notify, notifyError } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { DashIcon } from './icons';
import { listLayouts, readLayoutAutoRecord, saveNow, storeLayout, switchLayout, useLayout, writeLayoutAutoRecord } from './layoutStore';
import { freeLayoutName, layoutRevAction, loadedUntouched, markOffered, newDefaultsOfferGen } from './layoutRev';
import { slotDef } from './defaultTabDefs';
import { layoutSignature, makeDefaultLayout } from './widgetFactory';

/** The name "Open as a new layout" gives the default tabs ("Kinetic defaults 2" and so on when it is taken). */
export const DEFAULTS_LAYOUT_NAME = 'Kinetic defaults';

/** How long after the layout loads (or another layout opens) the offer waits, so it does not land on the first paint. */
const OFFER_DELAY_MS = 1500;

/** Which offer the toast and the dialog make: the slot tabs (2) or the one Battery card (3); see newDefaultsOfferGen. */
type OfferGen = 2 | 3;

/**
 * Whether the dialog is open, and for which offer.  Kept outside the page: the toast stays until it is closed, so
 * "See them…" may be pressed on another page, which then opens the Dashboard with the dialog.
 */
const useDialogOpen = create<{ open: boolean; gen: OfferGen }>(() => ({ open: false, gen: 2 }));

function showDialog(gen: OfferGen) {
  if (useNav.getState().page !== 'dashboard') navigate('dashboard');
  useDialogOpen.setState({ open: true, gen });
}

/**
 * Saves the current layout, stores the default tabs as a new named layout ("Kinetic defaults"), and opens it.  The
 * current layout is not changed; Settings > Layouts switches back.  Returns false when it could not be done (with a
 * note saying why).
 */
export async function openDefaultsAsNewLayout(): Promise<boolean> {
  try {
    await saveNow(true);
    const taken = (await listLayouts()).map((e) => e.name);
    taken.push(useLayout.getState().name);
    const name = freeLayoutName(DEFAULTS_LAYOUT_NAME, taken);
    // Recorded as the untouched default of that name, so it follows the window and the robot like a first start.
    const layout = makeDefaultLayout(undefined, { name });
    await storeLayout(name, layout);
    return await switchLayout(name);
  } catch (e) {
    notifyError('Could not open the default tabs', e);
    return false;
  }
}

/**
 * Shows the offer once per layout name, while the Dashboard page is open: after the layout loads, and after another
 * layout opens.  Rendered by DashboardPage once the layout is loaded.  `onReset` is the page's own "Reset to the
 * default layout" (its confirmation, then the reset with Ctrl+Z undo).
 */
export function NewDefaultsOffer({ onReset }: { onReset(): Promise<void> }) {
  const loaded = useLayout((s) => s.loaded);
  const name = useLayout((s) => s.name);
  const open = useDialogOpen((s) => s.open);
  const gen = useDialogOpen((s) => s.gen);

  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(() => {
      const l = useLayout.getState();
      if (!l.loaded || l.name !== name) return;
      const rec = readLayoutAutoRecord(name);
      const sig = layoutSignature(l.layout);
      if (layoutRevAction(rec, sig) !== 'offer') return;
      // A layout exactly as it came from the robot or a file is the team's own: not offered (nor marked) until the
      // user edits it; the next load after that offers it.
      if (loadedUntouched(rec, sig)) return;
      // At most once per layout name, whatever the user does with it.
      writeLayoutAutoRecord(name, markOffered(rec));
      // An empty layout has its own "Use the default layout" button, a layout whose slot cards already match today's
      // slots (a copy of the current defaults saved under another name) needs no offer, and a layout without slot
      // cards that was already offered the slot tabs is not offered them again.
      const gen = newDefaultsOfferGen(l.layout, (slot) => slotDef(slot)?.type, rec?.offeredRev);
      if (gen === null) return;
      notify(
        gen === 3
          ? "Kinetic's default tabs now have one Battery card: the volts on a bar with a scale, and a trend when the card is tall enough. Your tabs stay as they are."
          : "Kinetic has new Setup, Autonomous, TeleOp, and Testing tabs that find your robot's data by themselves. Your tabs stay as they are.",
        'info',
        { title: 'New default tabs', action: { label: 'See them…', onClick: () => showDialog(gen) } },
      );
    }, OFFER_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [loaded, name]);

  if (!open) return null;
  return <NewDefaultsDialog gen={gen} onClose={() => useDialogOpen.setState({ open: false })} onReset={onReset} />;
}

/**
 * The offer's three choices: open the new tabs as a new layout, reset to them, or keep the current tabs (Keep my tabs
 * only closes the dialog: the layout is not changed).  `gen` picks the first paragraph (see OfferGen).
 */
export function NewDefaultsDialog({ gen = 2, onClose, onReset }: { gen?: OfferGen; onClose(): void; onReset(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  // The layout the offer is for (not the one "Open as a new layout" switches to).
  const [name] = useState(() => useLayout.getState().name);
  // The name the new layout gets: "Kinetic defaults", or "Kinetic defaults 2" and so on when that is taken.
  const [newName, setNewName] = useState(DEFAULTS_LAYOUT_NAME);

  // Showing the toast already wrote the offer into the record; opening the dialog (from any toast) does too.
  useEffect(() => writeLayoutAutoRecord(name, markOffered(readLayoutAutoRecord(name))), [name]);
  useEffect(() => {
    let live = true;
    listLayouts()
      .then((list) => {
        if (live) setNewName(freeLayoutName(DEFAULTS_LAYOUT_NAME, [...list.map((e) => e.name), name]));
      })
      .catch(() => {
        /* the default name; "Open as a new layout" checks again */
      });
    return () => {
      live = false;
    };
  }, [name]);

  const openAsNew = async () => {
    setBusy(true);
    const ok = await openDefaultsAsNewLayout();
    setBusy(false);
    if (ok) onClose();
  };
  const reset = () => {
    onClose();
    void onReset();
  };

  return (
    <Modal
      title="New default tabs"
      onClose={onClose}
      width={560}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Keep my tabs
          </button>
          <button type="button" className="btn" onClick={reset} disabled={busy}>
            <DashIcon name="reset" /> Reset to defaults…
          </button>
          <button type="button" className={`btn primary${busy ? ' busy' : ''}`} onClick={() => void openAsNew()} disabled={busy} autoFocus>
            <DashIcon name="layout" /> Open as a new layout
          </button>
        </>
      }
    >
      {gen === 3 ? (
        <p>
          Kinetic's default tabs now have one Battery card on every tab, TeleOp included: the volts on a bar with a scale, and the last 5
          minutes as a trend when the card is tall enough.
        </p>
      ) : (
        <p>
          Kinetic has new Setup, Autonomous, TeleOp, and Testing tabs. Each card finds its data by what it means, so they work with any robot,
          and a card with nothing to show says how to send it.
        </p>
      )}
      <p>
        <strong>Open as a new layout</strong> saves your tabs, then opens the new ones as the layout "{newName}". Switch back any time
        in Settings &gt; Layouts.
      </p>
      <p>
        <strong>Reset to defaults</strong> replaces your tabs in this layout, after a confirmation. {shortcutLabel('Ctrl+Z')} undoes it.
      </p>
      <p>
        <strong>Keep my tabs</strong> changes nothing. File &gt; Open the default tabs as a new layout brings them back later.
      </p>
    </Modal>
  );
}
