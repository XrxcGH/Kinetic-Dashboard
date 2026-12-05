// Status-bar chip for updates: a quiet progress bar while an update downloads, "Update ready" once it is downloaded
// (click = the "Restart and update" dialog, also during an OpMode), and "Update available" when automatic downloads
// are off (click = download).  On a Mac app that cannot install updates itself (status.manualInstall), "Update
// available" opens the "Kinetic X is available" dialog, whose Download button opens the new DMG in the browser.
// Nothing otherwise.  The chip itself never opens a modal on its own.
import { native } from '../../lib/ipc';
import { notifyError } from '../../components/toast';
import { openUpdatePrompt, useRobotBusy, useUpdate } from './updateStore';
import './update.css';

export function UpdateChip() {
  const state = useUpdate((s) => s.status?.state);
  const manual = useUpdate((s) => !!s.status?.manualInstall);
  const busy = useRobotBusy();
  if (!state) return null;

  if (state.kind === 'downloading') {
    const pct = Math.round(state.percent);
    return (
      <span className="statusbar-item update-chip" title={`Downloading Kinetic ${state.version}: ${pct}%`}>
        <span className="update-chip-bar" role="progressbar" aria-label={`Downloading update ${state.version}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </span>
        <span className="mono">Update {pct}%</span>
      </span>
    );
  }

  if (state.kind === 'downloaded') {
    const tip = busy
      ? `Kinetic ${state.version} is downloaded. It asks to restart after the OpMode stops, and installs when you quit Kinetic.`
      : `Kinetic ${state.version} is downloaded. Click to restart and update; it also installs when you quit Kinetic.`;
    return (
      <button type="button" className="statusbar-item update-chip ready" onClick={openUpdatePrompt} title={tip} aria-label={`Update ready: Kinetic ${state.version}`}>
        <span className="update-chip-dot" aria-hidden />
        Update ready
      </button>
    );
  }

  if (state.kind === 'available' && manual) {
    return (
      <button type="button" className="statusbar-item update-chip" onClick={openUpdatePrompt} title={`Kinetic ${state.version} is available. Click to see what's new and download the new DMG.`}>
        <span aria-hidden>↓ </span>
        Update {state.version} available
      </button>
    );
  }

  if (state.kind === 'available') {
    return (
      <button
        type="button"
        className="statusbar-item update-chip"
        onClick={() => void native.update.download().catch((e) => notifyError('Could not download the update', e))}
        title={`Kinetic ${state.version} is available. Click to download it.`}
      >
        <span aria-hidden>↓ </span>
        Update {state.version} available
      </button>
    );
  }

  return null;
}
