// The 3D Field page's camera toolbar (ROBOT3D-SPEC §3 "Cameras", §3b; item 8 plan S14): the views of `field/3d/views.ts`
// (Orbit field, Orbit robot, Top, Alliance station with its alliance and station, Follow, and Robot camera), Set FOV,
// saved views (save the camera now under a name, show one, or delete it), and Reset view. Every control is a native
// button, select, or range input with a visible label, so Tab reaches each and screen readers name it; the pressed
// view says so in words (aria-pressed) and with its fill and ring, never by color alone. The canvas keys (W, A, S, D,
// and the rest) act only while the 3D canvas has the focus (`cameraControls.ts`).
//
// View cone (user request 2026-12-15, r3-comp2): a switch, off by default and kept per project, that draws each camera
// point's whole view cone out to its range and outlines the AprilTags the camera reports now (`field/3d/poiObjects.ts`),
// so a team can check where the robot and its cameras are.
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { Switch } from '../../components/Switch';
import { VIEW_CONE_KEY, getViewCone, setViewCone, subscribeViewCone, viewConeSaved, withViewConeSaved } from '../../field/3d/poiObjects';
import { useProjectDir } from '../../lib/appSettings';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { readJSON, writeJSON } from '../../lib/storage';
import { addComp2AuditStates } from './comp2Audit';
import RenderModeRow from './RenderModeRow';
import {
  ALLIANCE_CHOICE_LABEL, FOV_MAX_DEG, FOV_MIN_DEG, SAVED_VIEW_NAME_MAX, SAVED_VIEWS_MAX, STATION_LABEL, STATION_NUMBERS, VIEW_PRESETS,
  type DriverStationChoice, type SavedView, type StationNumber, type ViewKind,
} from '../../field/3d/views';
import type { CameraControlsState } from '../../field/3d/cameraControls';

const ALLIANCE_CHOICES = ['auto', 'red', 'blue'] as const;

export interface ViewToolbarProps {
  state: CameraControlsState | null;
  saved: readonly SavedView[];
  onView(kind: ViewKind): void;
  onStation(choice: DriverStationChoice): void;
  onFov(deg: number): void;
  onReset(): void;
  onSave(name: string): void;
  onApply(view: SavedView): void;
  onDelete(name: string): void;
}

/** The View cone switch for the project open (kept on this computer per project folder; off by default). */
function useViewCone(): [boolean, (on: boolean) => void] {
  const [dir] = useProjectDir();
  const on = useSyncExternalStore(subscribeViewCone, getViewCone);
  useEffect(() => setViewCone(viewConeSaved(readJSON<unknown>(VIEW_CONE_KEY, null), dir)), [dir]);
  const set = (next: boolean) => {
    writeJSON(VIEW_CONE_KEY, withViewConeSaved(readJSON<unknown>(VIEW_CONE_KEY, null), dir, next));
    setViewCone(next);
  };
  return [on, set];
}

/** The next free "View n" name for a new saved view. */
export function nextViewName(saved: readonly Pick<SavedView, 'name'>[]): string {
  const names = new Set(saved.map((v) => v.name));
  for (let i = saved.length + 1; ; i++) if (!names.has(`View ${i}`)) return `View ${i}`;
}

export default function ViewToolbar({ state, saved, onView, onStation, onFov, onReset, onSave, onApply, onDelete }: ViewToolbarProps) {
  const id = useId();
  const [naming, setNaming] = useState<string | null>(null);
  const [picked, setPicked] = useState('');
  const [viewCone, setViewConeOn] = useViewCone();
  const off = !state;
  // the View cone and limit tint audit states (a no-op outside the audit), once the view has started
  useEffect(() => (off || !canvasAuditOn() ? undefined : addComp2AuditStates()), [off]);
  const kind = state?.kind ?? 'orbitField';
  const station = state?.station ?? { alliance: 'auto', station: 1 };
  const fov = Math.round(state?.userFovDeg ?? 50);
  const pickedView = saved.find((v) => v.name === picked);
  const full = saved.length >= SAVED_VIEWS_MAX;

  const save = () => {
    const name = (naming ?? '').trim().slice(0, SAVED_VIEW_NAME_MAX);
    if (!name) return;
    onSave(name);
    setPicked(name);
    setNaming(null);
  };

  return (
    <div className="f3-toolbar" role="group" aria-label="Camera">
      <div className="seg f3-views" role="group" aria-label="View">
        {VIEW_PRESETS.map((v) => (
          <button key={v.id} type="button" className={kind === v.id ? 'active' : ''} aria-pressed={kind === v.id} title={v.title} disabled={off} onClick={() => onView(v.id)} data-f3-view={v.id}>
            {v.label}
          </button>
        ))}
      </div>
      <div className="f3-tools">
        {kind === 'driverStation' && (
          <>
            <label className="f3-field" htmlFor={`${id}-alliance`}>
              <span>Alliance</span>
              <select
                id={`${id}-alliance`}
                className="select small"
                value={station.alliance}
                disabled={off}
                onChange={(e) => onStation({ alliance: e.currentTarget.value as DriverStationChoice['alliance'], station: station.station })}
                data-f3-alliance
              >
                {ALLIANCE_CHOICES.map((a) => (
                  <option key={a} value={a}>
                    {ALLIANCE_CHOICE_LABEL[a]}
                  </option>
                ))}
              </select>
            </label>
            <label className="f3-field" htmlFor={`${id}-station`}>
              <span>Station</span>
              <select
                id={`${id}-station`}
                className="select small"
                value={station.station}
                disabled={off}
                onChange={(e) => onStation({ alliance: station.alliance, station: Number(e.currentTarget.value) as StationNumber })}
                data-f3-station
              >
                {STATION_NUMBERS.map((n) => (
                  <option key={n} value={n}>
                    {STATION_LABEL[n]}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label className="f3-field" htmlFor={`${id}-fov`}>
          <span>Field of view</span>
          <input
            id={`${id}-fov`}
            type="range"
            min={FOV_MIN_DEG}
            max={FOV_MAX_DEG}
            step={1}
            value={fov}
            disabled={off}
            aria-valuetext={`${fov} degrees`}
            onChange={(e) => onFov(Number(e.currentTarget.value))}
            data-f3-fov
          />
          <output htmlFor={`${id}-fov`} className="f3-fov-value mono">
            {fov}°
          </output>
        </label>
        <Switch checked={viewCone} onChange={setViewConeOn} label="View cone" title="Shows each camera’s view out to its range and outlines the AprilTags it reports" />
        {naming === null ? (
          <>
            <label className="f3-field" htmlFor={`${id}-saved`}>
              <span>Saved views</span>
              <select
                id={`${id}-saved`}
                className="select small"
                value={pickedView ? picked : ''}
                disabled={off || !saved.length}
                onChange={(e) => {
                  const v = saved.find((x) => x.name === e.currentTarget.value);
                  setPicked(e.currentTarget.value);
                  if (v) onApply(v);
                }}
                data-f3-saved
              >
                <option value="">{saved.length ? 'Choose a view' : 'None yet'}</option>
                {saved.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn small" disabled={off || full} title={full ? `Up to ${SAVED_VIEWS_MAX} saved views: delete one first` : 'Save the camera as it is now'} onClick={() => setNaming(nextViewName(saved))} data-f3-save>
              Save view
            </button>
            {pickedView && (
              <button
                type="button"
                className="btn small ghost"
                title={`Delete the saved view "${pickedView.name}"`}
                onClick={() => {
                  onDelete(pickedView.name);
                  setPicked('');
                }}
              >
                Delete view
              </button>
            )}
          </>
        ) : (
          <form
            className="f3-save-form"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <label className="f3-field" htmlFor={`${id}-name`}>
              <span>View name</span>
              <input
                id={`${id}-name`}
                className="input small"
                value={naming}
                maxLength={SAVED_VIEW_NAME_MAX}
                autoFocus
                onChange={(e) => setNaming(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setNaming(null);
                  }
                }}
              />
            </label>
            <button type="submit" className="btn small" disabled={!naming.trim()}>
              Save
            </button>
            <button type="button" className="btn small ghost" onClick={() => setNaming(null)}>
              Cancel
            </button>
          </form>
        )}
        <button type="button" className="btn small ghost" disabled={off} title="Back to the first Orbit field view and the default field of view" onClick={onReset} data-f3-reset>
          Reset view
        </button>
        <RenderModeRow />
      </div>
    </div>
  );
}
