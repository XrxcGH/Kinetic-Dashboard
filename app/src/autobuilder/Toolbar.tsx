// Auto Builder header toolbar: location menu, the open file's name with its unsaved and robot states, undo/redo,
// editing tools, alliance preview and view options, project settings, Save, and Send to robot.  The location menu also
// exports route sheets: the open auto or path as a PNG, and every auto of the project at once;
// and it opens "Export for PathPlanner".
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AllianceColor } from '@shared/protocol';
import { AllianceMark } from '../components/AllianceMark';
import { PopupMenu, useMenu, type MenuEntry } from '../components/Menu';
import { ExportAllDialog } from '../components/export/ExportAllDialog';
import { ExportPngDialog } from '../components/export/ExportPngDialog';
import { makeRouteSheetAdapter } from '../components/export/routeSheetAdapter';
import { isElectron } from '../lib/ipc';
import { ariaShortcut, redoKeys, shortcutLabel } from '../lib/platform';
import { useRobot } from '../robot/store';
import { openConflict } from './ConflictDialog';
import { AbIcon, type AbIconName } from './icons';
import { exportFile, openPathPlannerExport } from './files/exportFiles';
import { importFile } from './files/importFiles';
import { openOtherFolder, openProjectFolder, openRobot } from './files/openLocation';
import { refreshRobot } from './files/robotSync';
import { saveAll } from './files/saveFiles';
import { useDiskMarks } from './files/followDisk';
import { sendActiveToRobot } from './files/sendToRobot';
import { locationLabel } from './files/storageLocation';
import { openFileSource, openRouteSources } from './exportRoutes';
import { OptimizeToolbarButton } from './optimize/ui/OptimizeButton';
import { sayRouteWaits, useOptimizer } from './optimize/ui/state';
import { activeEntry, anyDirty, undoTarget, useAutoBuilder, type EditorTool, type HistoryKey, type RobotSync, type ViewState } from './store';

const TOOLS: { id: EditorTool; label: string; icon: AbIconName; pathOnly: boolean; hint: string }[] = [
  { id: 'select', label: 'Select', icon: 'cursor', pathOnly: false, hint: 'Select and drag (V)' },
  { id: 'addWaypoint', label: 'Add waypoint', icon: 'waypoint', pathOnly: true, hint: 'Click the field to add a waypoint at the end (W)' },
  { id: 'rotationTarget', label: 'Rotation target', icon: 'rotate', pathOnly: true, hint: 'Click the path to add a rotation target (R)' },
  { id: 'eventMarker', label: 'Event marker', icon: 'pin', pathOnly: true, hint: 'Click the path to add an event marker (E)' },
  { id: 'constraintZone', label: 'Constraint zone', icon: 'zone', pathOnly: true, hint: 'Drag along the path to add a constraint zone (Z)' },
  { id: 'pointTowards', label: 'Point-towards zone', icon: 'aim', pathOnly: true, hint: 'Drag along the path, then place the point to aim at (P)' },
  { id: 'keepOutRect', label: 'No-go rectangle', icon: 'rect', pathOnly: false, hint: 'Drag on the field to draw a no-go rectangle' },
  { id: 'keepOutCircle', label: 'No-go circle', icon: 'circle', pathOnly: false, hint: 'Drag on the field to draw a no-go circle' },
  { id: 'keepOutPolygon', label: 'No-go polygon', icon: 'polygon', pathOnly: false, hint: 'Click the corners, then double-click to finish a no-go polygon' },
  { id: 'measure', label: 'Measure', icon: 'ruler', pathOnly: false, hint: 'Drag to measure a distance and angle (M)' },
];

/** Keyboard letters of the tools (handled by the page). */
export const TOOL_KEYS: Record<string, EditorTool> = { v: 'select', w: 'addWaypoint', r: 'rotationTarget', e: 'eventMarker', z: 'constraintZone', p: 'pointTowards', m: 'measure' };

export const SYNC_TEXT: Record<RobotSync, string> = {
  unknown: 'Not compared with the robot',
  same: 'Same on the robot',
  differs: 'Robot copy differs',
  'robot-only': 'Only on the robot',
  'local-only': 'Not on the robot',
};

function IconButton({ icon, label, onClick, disabled, shortcut, pressed, className, children }: {
  icon: AbIconName;
  label: string;
  onClick(): void;
  disabled?: boolean;
  shortcut?: string;
  pressed?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`btn small ghost icon ab-icon-btn${className ? ` ${className}` : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={shortcut ? ariaShortcut(shortcut) : undefined}
      title={shortcut ? `${label} (${shortcutLabel(shortcut)})` : label}
    >
      <AbIcon name={icon} />
      {children}
    </button>
  );
}

export function Toolbar({ onToggleBrowser, browserOpen, browserCollapsible }: { onToggleBrowser(): void; browserOpen: boolean; browserCollapsible: boolean }) {
  // Narrow selections: the toolbar must not re-render on every frame of a drag or of the preview playback.
  const s = useAutoBuilder(
    useShallow((st) => ({
      active: st.active,
      tool: st.tool,
      view: st.view,
      location: st.location,
      busy: st.busy,
      defaultAlliance: st.project.defaultAlliance,
      allianceFlip: st.project.allianceFlip,
      setDialog: st.setDialog,
      setView: st.setView,
      setTool: st.setTool,
    })),
  );
  const entry = useAutoBuilder(
    useShallow((st) => {
      const e = activeEntry(st);
      return e ? { kind: e.kind, name: e.name, dirty: e.dirty, robotSync: e.robotSync } : null;
    }),
  );
  const dirtyAny = useAutoBuilder(anyDirty);
  const diskMarks = useDiskMarks((d) => d.marks);
  /** Save asks first: an unsaved file changed in the folder, or is gone there. */
  const saveAsks = useAutoBuilder((st) => (Object.keys(diskMarks) as HistoryKey[]).some((k) => (k === 'project' ? st.projectEntry.dirty : st.files[k]?.dirty)));
  const history = useAutoBuilder(useShallow((st) => ({ undo: undoTarget(st, false) !== null, redo: undoTarget(st, true) !== null })));
  const undoRedo = (redo: boolean) => {
    const st = useAutoBuilder.getState();
    const k = undoTarget(st, redo);
    if (!k) return;
    if (redo) st.redo(k);
    else st.undo(k);
  };
  const robotStatus = useRobot((r) => r.status);
  const locMenu = useMenu();
  // PNG export: the open file's route sheet (drawn from the store when the dialog draws, unsaved edits included)
  const [exportOne, setExportOne] = useState(false);
  const [exportAll, setExportAll] = useState(false);
  const fileSheet = useMemo(
    () =>
      makeRouteSheetAdapter({
        title: 'Export auto PNG',
        sources: () => {
          const src = openFileSource();
          return src ? [src] : [];
        },
        alliance: true,
      }),
    [],
  );
  const viewMenu = useMenu();
  const locBtn = useRef<HTMLButtonElement>(null);
  const viewBtn = useRef<HTMLButtonElement>(null);
  const busy = s.busy;
  const isPath = entry?.kind === 'path';
  const drawn: AllianceColor = s.defaultAlliance;
  const shown: AllianceColor = s.view.alliance ?? drawn;
  const flips = s.allianceFlip !== 'none';
  const optimizing = useOptimizer((o) => o.phase !== 'closed');
  const toolEnabled = (t: (typeof TOOLS)[number]) => !!entry && !optimizing && !(t.pathOnly && !isPath);
  const focusTool: EditorTool = TOOLS.some((t) => t.id === s.tool && toolEnabled(t)) ? s.tool : 'select';

  const loc = s.location;
  const locShort = loc.kind === 'robot' ? 'Robot' : loc.kind === 'project' ? (/[\\/]TeamCode[\\/]src[\\/]main[\\/]assets[\\/]kinetic[\\/]?$/i.test(loc.root) ? 'Project folder' : loc.root.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, '')) : 'Not saved yet';

  const locItems: MenuEntry[] = [
    { kind: 'title', label: locationLabel(loc) },
    { label: 'Open the project folder', onSelect: () => void openProjectFolder(), disabled: !isElectron, desc: 'TeamCode/src/main/assets/kinetic in your FTC project' },
    { label: 'Open another folder…', onSelect: () => void openOtherFolder(), disabled: !isElectron },
    { label: 'Open from the robot', onSelect: () => void openRobot(), desc: 'Edit the copies on the robot directly' },
    { kind: 'sep' },
    { label: 'Compare with the robot', onSelect: () => void refreshRobot(), disabled: loc.kind === 'robot', desc: 'Find files that differ from the robot' },
    { kind: 'sep' },
    { label: 'Import a file…', onSelect: () => void importFile(), desc: 'Kinetic files, or PathPlanner paths, autos, settings, and navgrids' },
    { label: entry ? `Export ${entry.name}…` : 'Export the open file…', onSelect: () => s.active && void exportFile(s.active), disabled: !s.active },
    { label: 'Export the project settings…', onSelect: () => void exportFile('project') },
    {
      label: entry ? `Export ${entry.name} as PNG…` : 'Export the open auto as PNG…',
      onSelect: () => setExportOne(true),
      disabled: !entry,
      desc: 'A route sheet to print or share: the field, the route, and its numbered steps',
    },
    { label: 'Export all autos as PNG…', onSelect: () => setExportAll(true) },
    { label: 'Export for PathPlanner…', onSelect: openPathPlannerExport, desc: 'Robot settings, paths, and no-go areas as PathPlanner files' },
  ];

  const setView = (patch: Partial<ViewState>) => s.setView(patch);
  const check = (label: string, key: keyof ViewState): MenuEntry => ({ label, checked: !!s.view[key], onSelect: () => setView({ [key]: !s.view[key] } as Partial<ViewState>) });
  const viewItems: MenuEntry[] = [
    { kind: 'title', label: 'Show' },
    check('Trajectory colored by speed', 'showTrajectory'),
    check('No-go areas', 'showKeepOuts'),
    check('Robot preview', 'showRobot'),
    check('Snap guides', 'showGuides'),
    check(isPath ? 'Other paths, muted' : 'Every path of the auto', 'showOtherPaths'),
    { kind: 'sep' },
    { kind: 'title', label: 'Field' },
    { label: 'Rotate a quarter turn', onSelect: () => setView({ rot: (((s.view.rot + 90) % 360) as ViewState['rot']) }), shortcut: String(s.view.rot) + '°' },
    { label: 'Mirror', checked: s.view.mirror, onSelect: () => setView({ mirror: !s.view.mirror }) },
  ];

  const sync = entry?.robotSync ?? 'unknown';
  const showSync = !!entry && loc.kind !== 'robot' && sync !== 'unknown';

  return (
    <div className="ab-toolbar" role="toolbar" aria-label="Auto Builder">
      <div className="ab-tb-group ab-tb-file">
        {browserCollapsible && (
          <IconButton icon="sidebar" label="File list" onClick={onToggleBrowser} pressed={browserOpen} />
        )}
        <button
          ref={locBtn}
          type="button"
          className="btn small ab-loc-btn"
          aria-haspopup="menu"
          aria-expanded={!!locMenu.at}
          title={`Location: ${locationLabel(loc)}`}
          onClick={() => (locMenu.at ? locMenu.close() : locBtn.current && locMenu.openBelow(locBtn.current))}
        >
          <AbIcon name={loc.kind === 'robot' ? 'robot' : 'folder'} />
          <span className="ab-loc-text">{locShort}</span>
          <AbIcon name="chevronDown" size={14} />
        </button>
        <div className="ab-tb-title" aria-live="polite">
          {entry ? (
            <>
              <AbIcon name={entry.kind === 'path' ? 'path' : 'auto'} />
              <span className="ab-tb-name" title={entry.name} data-audit-allow-truncate>
                {entry.name}
              </span>
              <span className="sr-only">{entry.kind === 'path' ? 'path' : 'auto'}</span>
              {entry.dirty && (
                <span className="ab-chip ab-chip-dirty" title="This file has changes that are not saved">
                  <span className="ab-dot" aria-hidden />
                  <span className="ab-chip-word">Unsaved</span>
                </span>
              )}
              {showSync &&
                (sync === 'differs' ? (
                  <button
                    type="button"
                    className="ab-chip ab-chip-sync ab-sync-differs ab-chip-btn"
                    title={`${SYNC_TEXT[sync]}: compare`}
                    onClick={() => s.active && openConflict(s.active)}
                  >
                    <AbIcon name="warn" size={13} />
                    <span className="ab-chip-text">Differs</span>
                    <span className="sr-only"> from the robot copy: compare</span>
                  </button>
                ) : (
                  <span className={`ab-chip ab-chip-sync ab-sync-${sync}`} title={SYNC_TEXT[sync]}>
                    <AbIcon name={sync === 'same' ? 'check' : 'robot'} size={13} />
                    <span className="ab-chip-text">{sync === 'same' ? 'On robot' : 'Not on robot'}</span>
                    <span className="sr-only">{SYNC_TEXT[sync]}</span>
                  </span>
                ))}
            </>
          ) : (
            <span className="ab-tb-none">No file open</span>
          )}
        </div>
      </div>

      <div className="ab-tb-group" role="group" aria-label="Undo and redo">
        <IconButton icon="undo" label="Undo" shortcut="Ctrl+Z" disabled={!history.undo} onClick={() => undoRedo(false)} />
        <IconButton icon="redo" label="Redo" shortcut={redoKeys()} disabled={!history.redo} onClick={() => undoRedo(true)} />
      </div>

      <div className="ab-tb-group ab-tools" role="radiogroup" aria-label="Editing tool">
        {TOOLS.map((t) => {
          const disabled = !toolEnabled(t);
          const on = s.tool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={t.label}
              title={optimizing ? 'Close Optimize to edit' : t.hint}
              disabled={disabled}
              tabIndex={t.id === focusTool ? 0 : -1}
              className={`ab-tool${on ? ' active' : ''}`}
              onClick={() => s.setTool(t.id)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                const enabled = TOOLS.filter(toolEnabled);
                const i = enabled.findIndex((x) => x.id === s.tool);
                const next = enabled[(i + (e.key === 'ArrowRight' ? 1 : enabled.length - 1)) % enabled.length];
                if (next) {
                  s.setTool(next.id);
                  const el = (e.currentTarget.parentElement?.querySelector(`[aria-label="${next.label}"]`) as HTMLElement | null) ?? null;
                  el?.focus();
                }
              }}
            >
              <AbIcon name={t.icon} />
            </button>
          );
        })}
      </div>

      <div className="ab-tb-group ab-tb-view">
        <OptimizeToolbarButton />
        {flips && (
          <div className="seg ab-alliance" role="group" aria-label="Preview alliance" title={`Files are drawn for ${drawn}; the other alliance is flipped (${s.allianceFlip})`}>
            {(['red', 'blue'] as const).map((a) => (
              <button
                key={a}
                type="button"
                className={`${shown === a ? 'active' : ''} ab-alliance-${a}`}
                aria-pressed={shown === a}
                onClick={() => s.setView({ alliance: a === drawn ? null : a })}
              >
                <AllianceMark alliance={a} />
                {a === 'red' ? 'Red' : 'Blue'}
              </button>
            ))}
          </div>
        )}
        <button
          ref={viewBtn}
          type="button"
          className="btn small ghost ab-view-btn"
          aria-haspopup="menu"
          aria-expanded={!!viewMenu.at}
          onClick={() => (viewMenu.at ? viewMenu.close() : viewBtn.current && viewMenu.openBelow(viewBtn.current))}
          title="What the field shows"
        >
          <AbIcon name="eye" />
          <span className="ab-btn-label">View</span>
        </button>
        <IconButton icon="gear" label="Project settings" onClick={() => s.setDialog({ kind: 'project', tab: 'robot' })} />
      </div>

      <div className="ab-tb-group ab-tb-actions">
        <button
          type="button"
          className={`btn small${dirtyAny ? ' primary' : ''}${busy ? ' busy' : ''}`}
          onClick={() => {
            if (!busy) {
              sayRouteWaits('save');
              void saveAll();
            }
          }}
          // Not `disabled` while busy: the button keeps the keyboard focus, also for the dialog that a send or save opens.
          aria-disabled={!!busy || undefined}
          title={shortcutLabel(saveAsks ? 'Save every unsaved file (Ctrl+S). One of them changed in the folder, so Kinetic asks first' : dirtyAny ? 'Save every unsaved file (Ctrl+S)' : Object.keys(diskMarks).length ? 'No unsaved changes, but the folder does not have every file as it is here (Ctrl+S)' : 'Everything is saved (Ctrl+S)')}
          aria-keyshortcuts={ariaShortcut('Ctrl+S')}
        >
          <AbIcon name={saveAsks ? 'warn' : 'save'} />
          <span className="ab-btn-label">{dirtyAny || Object.keys(diskMarks).length ? 'Save' : 'Saved'}</span>
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() => {
            if (!busy) {
              sayRouteWaits('send');
              void sendActiveToRobot();
            }
          }}
          disabled={!entry}
          aria-disabled={!!busy || undefined}
          title={
            !entry
              ? 'Open a path or an auto to send it'
              : robotStatus === 'connected'
                ? `Send ${entry.name} and everything it needs to the robot (no redeploy)`
                : 'Connect to the robot to send files'
          }
        >
          <AbIcon name="send" />
          <span className="ab-btn-label">Send to robot</span>
        </button>
      </div>

      {busy && (
        <span className="ab-busy" role="status">
          {busy}
        </span>
      )}

      {locMenu.at && <PopupMenu {...locMenu.at} items={locItems} onClose={locMenu.close} label="Location" minWidth={280} />}
      {viewMenu.at && <PopupMenu {...viewMenu.at} items={viewItems} onClose={viewMenu.close} label="View" minWidth={240} />}
      <ExportPngDialog adapter={fileSheet} open={exportOne && !!entry} onClose={() => setExportOne(false)} />
      {exportAll && (
        <ExportAllDialog
          title="Export all autos as PNG"
          onClose={() => setExportAll(false)}
          defaultAlliance={shown}
          load={async () => {
            const all = openRouteSources();
            return { live: [], ...all, note: all.autos.length ? undefined : 'This project has no autos yet.' };
          }}
        />
      )}
    </div>
  );
}
