// The update pop-up, mounted once in App:
//   - "Kinetic X is ready" when an update is downloaded: release date, release notes, "Restart and update" and "Later"
//     (Later = nothing installs, and Kinetic asks again the next time it starts).  Never mid-run: while the robot is in INIT or running an OpMode, only
//     the status-bar chip shows, and the prompt appears after the OpMode stops.  Opened from the chip during a run, it
//     warns that the robot keeps running its OpMode while Kinetic restarts.
//   - "Kinetic X is available" on a Mac app that cannot install updates itself (status.manualInstall: no Developer ID
//     signature, or running from the disk image): release notes, "Download" (opens the new DMG in the browser), and
//     "Later".  Same timing rules as the ready prompt; there is no restart.
//   - the one-time "Updated to X" toast after the restart, with the release notes.
//   - the robot-library notice after an update, when the robot's code or the project has an older Kinetic library.
// Keyboard: the dialog traps Tab, Escape = Later (components/Modal).
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { native, openExternal } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { useRobot } from '../../robot/store';
import { flushAppSettings, useProjectDir } from '../../lib/appSettings';
import { Modal } from '../../components/Modal';
import { notify, notifyError } from '../../components/toast';
import { confirmUnsavedBeforeQuit, keepUnsavedGuard } from '../../pages/editor/unsavedGuard';
import { compareLibrary, updateLibraryInProject } from './libraryCheck';
import { promptOffer, type AvailableState } from './promptOffer';
import { renderReleaseNotes } from './releaseNotes';
import { deferUpdate, formatReleaseDate, showNotes, startUpdateWatch, useRobotBusy, useUpdate } from './updateStore';
import './update.css';

/** Sanitized release notes; links open in the system browser. */
export function ReleaseNotes({ notes, version }: { notes: string; version: string }) {
  const html = renderReleaseNotes(notes);
  const onClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('data-ext');
    if (href) openExternal(href);
  };
  if (!html) {
    return (
      <p className="update-meta">
        No release notes were published with this version.{' '}
        <button type="button" className="update-link" onClick={() => void native.update.openReleasePage(version).catch(() => {})}>
          Open the release on GitHub
        </button>
      </p>
    );
  }
  return <div className="update-notes" dangerouslySetInnerHTML={{ __html: html }} onClick={onClick} role="region" aria-label={`Release notes for Kinetic ${version}`} />;
}

function ReadyDialog({ version, notes, date, current, busy }: { version: string; notes: string; date: string | null; current: string; busy: boolean }) {
  const [restarting, setRestarting] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  const connected = useRobot((s) => s.source === 'live' && s.status === 'connected');
  const robotName = useRobot((s) => s.hello?.robot.name ?? 'the robot');
  const opName = useRobot((s) => s.opModeState?.name ?? '');
  useEffect(() => primary.current?.focus(), []);
  const released = formatReleaseDate(date);

  const restart = async () => {
    // Unsaved Code Editor files are asked about here, before anything starts: the installer is started before the
    // window closes, so the window's own unload question would come too late to cancel the update.
    if (!(await confirmUnsavedBeforeQuit('restarting to update'))) return;
    setRestarting(true);
    try {
      await flushAppSettings();
      // A failed install does not throw: electron-updater reports it as an update error and Kinetic keeps running.
      // Then closing must ask about unsaved editor files again (unsavedGuard also lets the allowance lapse on its own).
      const unsub = useUpdate.subscribe((s) => {
        if (s.status?.state.kind === 'error') {
          keepUnsavedGuard();
          unsub();
        }
      });
      window.setTimeout(unsub, 60_000);
      await native.update.restartAndInstall();
    } catch (e) {
      keepUnsavedGuard();
      setRestarting(false);
      notifyError('Could not restart to update', e);
    }
  };

  return (
    <Modal
      title={`Kinetic ${version} is ready`}
      onClose={() => deferUpdate(version)}
      width={600}
      actions={
        <>
          <button type="button" className="btn ghost" onClick={() => void native.update.openReleasePage(version).catch(() => {})}>
            View on GitHub
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={() => deferUpdate(version)} disabled={restarting} title="Reminds you the next time Kinetic starts (Esc)">
            Later
          </button>
          <button ref={primary} type="button" className="btn primary" onClick={() => void restart()} disabled={restarting}>
            {restarting ? 'Restarting…' : busy ? 'Restart anyway' : 'Restart and update'}
          </button>
        </>
      }
    >
      <div className="update-dialog">
        <p className="update-meta">
          {released ? `Released ${released}. ` : ''}You have version {current}. Kinetic restarts, installs the update, and opens again on its own; your
          layouts and settings stay.
        </p>
        {connected && (
          <div className={`update-warn ${busy ? 'busy' : ''}`} role="note">
            <strong>{busy ? `${opName || 'An OpMode'} is running on ${robotName}.` : `Kinetic is connected to ${robotName}.`}</strong>{' '}
            The robot keeps running its OpMode while Kinetic restarts (about half a minute). Virtual gamepads stop: the robot library zeroes them
            within half a second when the app stops sending. Kinetic reconnects by itself after the restart.
          </div>
        )}
        <h3 className="update-notes-title">What&apos;s new</h3>
        <ReleaseNotes notes={notes} version={version} />
        <p className="update-meta small">“Later” installs nothing. Kinetic asks again the next time it starts.</p>
      </div>
    </Modal>
  );
}

/** Mac app without a Developer ID signature: the update is downloaded in the browser and installed from the DMG. */
function AvailableDialog({ version, notes, date, current, note }: { version: string; notes: string; date: string | null; current: string; note: string }) {
  const [opening, setOpening] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => primary.current?.focus(), []);
  const released = formatReleaseDate(date);

  const download = async () => {
    setOpening(true);
    try {
      await native.update.download();
      deferUpdate(version);
      notify('Open the downloaded DMG, quit Kinetic, and drag the new Kinetic onto the Applications folder to replace the old one.', 'info', {
        title: `Downloading Kinetic ${version} in your browser`,
        timeoutMs: 15000,
      });
    } catch (e) {
      setOpening(false);
      notifyError('Could not open the download', e);
    }
  };

  return (
    <Modal
      title={`Kinetic ${version} is available`}
      onClose={() => deferUpdate(version)}
      width={600}
      actions={
        <>
          <button type="button" className="btn ghost" onClick={() => void native.update.openReleasePage(version).catch(() => {})}>
            View on GitHub
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={() => deferUpdate(version)} disabled={opening} title="Reminds you the next time Kinetic starts (Esc)">
            Later
          </button>
          <button ref={primary} type="button" className="btn primary" onClick={() => void download()} disabled={opening}>
            Download
          </button>
        </>
      }
    >
      <div className="update-dialog">
        <p className="update-meta">
          {released ? `Released ${released}. ` : ''}You have version {current}. Download opens the new DMG in your browser; your layouts and settings stay
          when you replace the app.
        </p>
        <p className="update-meta small" role="note">
          {note}
        </p>
        <h3 className="update-notes-title">What&apos;s new</h3>
        <ReleaseNotes notes={notes} version={version} />
      </div>
    </Modal>
  );
}

function NotesDialog() {
  const view = useUpdate((s) => s.notesView);
  if (!view) return null;
  return (
    <Modal
      title={`What's new in Kinetic ${view.version}`}
      onClose={() => showNotes(null)}
      width={600}
      actions={
        <>
          <button type="button" className="btn ghost" onClick={() => void native.update.openReleasePage(view.version).catch(() => {})}>
            View on GitHub
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn primary" onClick={() => showNotes(null)} autoFocus>
            Close
          </button>
        </>
      }
    >
      <ReleaseNotes notes={view.notes} version={view.version} />
    </Modal>
  );
}

/** One-time "Updated to X" toast; returns true once it was shown this session (starts the library check). */
function useWhatsNew(): boolean {
  const whatsNew = useUpdate((s) => s.status?.whatsNew ?? null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!whatsNew || shown) return;
    setShown(true);
    const w = whatsNew;
    notify(`Kinetic is now on version ${w.version} (was ${w.from}).`, 'ok', {
      title: `Updated to ${w.version}`,
      action: {
        label: "What's new",
        onClick: () => {
          if (w.notes) showNotes({ version: w.version, notes: w.notes, url: w.url });
          else void native.update.openReleasePage(w.version).catch(() => {});
        },
      },
    });
    void native.update.ackWhatsNew().catch(() => {});
  }, [whatsNew, shown]);
  return shown;
}

/** After an update: tells the user when the robot's code or the project has an older robot library. */
function useLibraryNotice(active: boolean) {
  const server = useRobot((s) => s.hello?.server ?? null);
  const [projectDir] = useProjectDir();
  const told = useRef(new Set<string>());
  useEffect(() => {
    if (!active) return;
    let alive = true;
    void (async () => {
      try {
        const v = await native.update.libraryVersions(projectDir || undefined);
        if (!alive) return;
        const hello = useRobot.getState().hello;
        const c = compareLibrary(v.bundled, v.project, hello);
        if (!c.message || told.current.has(c.message)) return;
        told.current.add(c.message);
        const action =
          projectDir && c.projectOutdated
            ? { label: 'Update Kinetic in this project', onClick: () => void updateLibraryInProject(projectDir) }
            : !projectDir
              ? { label: 'Open Code & Deploy', onClick: () => navigate('code') }
              : undefined;
        notify(c.message, 'warn', { title: 'Robot library', action, timeoutMs: 15000 });
      } catch {
        /* the notice is a convenience */
      }
    })();
    return () => {
      alive = false;
    };
  }, [active, server, projectDir]);
}

export function UpdatePrompt() {
  useEffect(() => startUpdateWatch(), []);
  const status = useUpdate((s) => s.status);
  const promptOpen = useUpdate((s) => s.promptOpen);
  const laterVersion = useUpdate((s) => s.laterVersion);
  const busy = useRobotBusy();
  const updated = useWhatsNew();
  useLibraryNotice(updated);

  const st = status?.state;
  const manual = status?.manualInstall || null;
  const ready = st?.kind === 'downloaded' && !manual ? st : null;
  // A check (available -> checking -> available) keeps the offer, so an open dialog stays open and mounted.
  const lastOffer = useRef<AvailableState | null>(null);
  const offer = promptOffer(st, !!manual, lastOffer.current);
  lastOffer.current = offer;
  const target = ready ?? offer;
  useEffect(() => {
    if (!target && promptOpen) useUpdate.setState({ promptOpen: false });
  }, [target, promptOpen]);
  const show = !!target && (promptOpen || (laterVersion !== target.version && !busy));

  return (
    <>
      {show && ready && <ReadyDialog key={ready.version} version={ready.version} notes={ready.notes} date={ready.date} current={status!.currentVersion} busy={busy} />}
      {show && offer && manual && (
        <AvailableDialog key={offer.version} version={offer.version} notes={offer.notes} date={offer.date} current={status!.currentVersion} note={manual} />
      )}
      <NotesDialog />
    </>
  );
}
