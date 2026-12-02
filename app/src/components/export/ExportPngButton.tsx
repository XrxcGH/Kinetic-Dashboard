// The "Export PNG" split button for a page panel header.  The main part exports right away with the remembered
// options (the Save dialog in the desktop app, a download in a browser); the very first use opens the options dialog
// instead.  The menu part offers "Options…", "Copy to clipboard", "Save PNG…", and the page's extra items.
import { useState } from 'react';
import { PopupMenu, useMenu, type MenuEntry } from '../Menu';
import { HeadButton } from '../panelKit';
import { exportCopy, exportSave } from './exportActions';
import { readExportOptions } from './exportOptions';
import { ExportPngDialog } from './ExportPngDialog';
import type { ExportPngButtonProps } from './types';
import './export.css';

export function ExportPngButton<O>({ adapter, extraItems }: ExportPngButtonProps<O>) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const menu = useMenu();

  const save = async () => {
    setBusy(true);
    try {
      await exportSave(adapter, readExportOptions(adapter));
    } finally {
      setBusy(false);
    }
  };

  const onMain = () => {
    const stored = readExportOptions(adapter);
    if (!stored.configured) setDialogOpen(true);
    else void save();
  };

  const items: MenuEntry[] = [
    { label: 'Options…', onSelect: () => setDialogOpen(true) },
    {
      label: 'Copy to clipboard',
      // straight from the click: the clipboard needs its user activation
      onSelect: () => void exportCopy(adapter, readExportOptions(adapter)),
    },
    { label: 'Save PNG…', onSelect: () => void save(), disabled: busy },
    ...(extraItems?.length ? [{ kind: 'sep' as const }, ...extraItems.map((x) => ({ label: x.label, onSelect: x.onSelect }))] : []),
  ];

  return (
    <span className="xp-split">
      <HeadButton icon="download" label="Export PNG" showLabel onClick={onMain} disabled={busy} title="Export PNG with the saved options" />
      <HeadButton
        icon="more"
        label="Export choices"
        aria-haspopup="menu"
        aria-expanded={!!menu.at}
        onClick={(e) => menu.openBelow(e.currentTarget)}
      />
      {menu.at && <PopupMenu x={menu.at.x} y={menu.at.y} items={items} onClose={menu.close} label="Export PNG" />}
      <ExportPngDialog adapter={adapter} open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </span>
  );
}
