// Right column of the Auto Builder: switches on the active file and the selection.
//   path: selection editor (waypoint, list item, no-go area), path settings, the four lists, no-go areas, issues; a
//         read-only sampled path shows why it is read-only and "Make editable (re-fit)" instead of the
//         selection editor, and its settings and lists cannot be changed
//   auto: selection editor (starting pose, no-go area), auto settings, command tree, no-go areas, issues
//   none: project summary with Project settings and the no-go areas
import { useMemo, type ReactNode } from 'react';
import type { KAuto, KPath } from '@shared/protocol';
import { notify } from '../../components/toast';
import { useAutoTimeline } from '../derived';
import { refitPath } from '../interop/refit';
import { isSampledPath, pathSource } from '../modelParse';
import { OptimizeLink } from '../optimize/ui/OptimizeButton';
import { OptimizePanel } from '../optimize/ui/OptimizePanel';
import { useOptimizer } from '../optimize/ui/state';
import { LIST_KEY } from '../pathEdit';
import { fileKey, parseFileKey, useAutoBuilder, type FileKey, type Selection } from '../store';
import { CommandTree } from './CommandTree';
import { Msg, NumberField, Section, SwitchRow, TextField, newGesture } from './controls';
import { folderFor } from '../ioCore';
import { otherFolders, useAutoEditor } from './hooks';
import { IssuesPanel, useFileIssues } from './IssuesPanel';
import { KeepOutEditor, KeepOutPanel } from './KeepOutPanel';
import { ITEM_NAME, ItemEditor, ItemList, LIST_TITLE, type ListKind } from './ListsPanel';
import { formatNumber, formatSeconds, shapeSummary, SCOPE_LABEL } from './logic';
import { PathPanel } from './PathPanel';
import { secondsLabel, useSeasonTiming } from '../../lib/season';
import { listText } from '../../lib/text';
import { WaypointPanel } from './WaypointPanel';
import './panels.css';

const LIST_KINDS: ListKind[] = ['rotationTarget', 'eventMarker', 'constraintZone', 'pointTowardsZone'];

export function Inspector() {
  const active = useAutoBuilder((s) => s.active);
  const exists = useAutoBuilder((s) => (s.active ? !!s.files[s.active] : false));
  const optimizing = useOptimizer((o) => o.phase !== 'closed' && o.target === active);
  if (optimizing && exists)
    return (
      <aside className="ab-inspector ab-optimizing" aria-label="Inspector">
        <OptimizePanel key={active} />
      </aside>
    );
  return (
    <aside className="ab-inspector" aria-label="Inspector">
      {!active || !exists ? <ProjectInspector /> : parseFileKey(active).kind === 'path' ? <PathInspector name={parseFileKey(active).name} /> : <AutoInspector name={parseFileKey(active).name} />}
    </aside>
  );
}

function SelectionHeader({ title, sub }: { title: string; sub?: string }) {
  const select = useAutoBuilder((s) => s.select);
  return (
    <div className="ab-sel-head">
      <div className="ab-sel-title">
        <h3>{title}</h3>
        {sub && <span className="ab-sel-sub">{sub}</span>}
      </div>
      <button type="button" className="btn ghost small" onClick={() => select({ kind: 'none' })} title="Clear the selection">
        Deselect
      </button>
    </div>
  );
}

function IssuesSection({ fileKey: key }: { fileKey: FileKey }) {
  const { rows } = useFileIssues(key);
  const errors = rows.filter((r) => r.level === 'error').length;
  const badge = rows.length ? (
    <span className={`badge ${errors ? 'err' : 'warn'} ab-sec-badge`}>
      <span aria-hidden>{errors ? '✕' : '⚠'}</span> {rows.length}
      <span className="sr-only"> {rows.length === 1 ? 'issue' : 'issues'}</span>
    </span>
  ) : (
    <span className="badge ok ab-sec-badge">
      <span aria-hidden>✓</span>
      <span className="sr-only">No issues</span>
    </span>
  );
  return (
    <Section id="issues" title="Issues" badge={badge}>
      <IssuesPanel fileKey={key} />
    </Section>
  );
}

function KeepOutSection() {
  const count = useAutoBuilder((s) => s.project.keepOut.filter((k) => k.enabled).length);
  return (
    <Section id="keepout" title="No-go areas" defaultOpen={false} badge={<span className="ab-sec-count mono">{count}</span>}>
      <KeepOutPanel inlineEditor={false} />
    </Section>
  );
}

function KeepOutSelection({ id }: { id: string }) {
  const k = useAutoBuilder((s) => s.project.keepOut.find((e) => e.id === id));
  if (!k) return null;
  return (
    <section className="ab-sel" aria-label="Selection">
      <SelectionHeader title={k.name} sub={`No-go area · ${shapeSummary(k.shape)} · ${SCOPE_LABEL[k.alliance]}`} />
      <KeepOutEditor k={k} />
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ path

function PathInspector({ name }: { name: string }) {
  const path = useAutoBuilder((s) => s.files[fileKey('path', name)]?.doc as KPath | undefined);
  const selection = useAutoBuilder((s) => s.selection);
  const dirty = useAutoBuilder((s) => s.files[fileKey('path', name)]?.dirty ?? false);
  if (!path) return null;
  const sampled = isSampledPath(path);
  // No-go areas belong to the project, so one selected on the field stays editable next to a sampled path.
  const sel = sampled ? (
    <>
      <SampledCard path={path} />
      {selection.kind === 'keepOut' && <KeepOutSelection id={selection.id} />}
    </>
  ) : (
    pathSelection(path, selection)
  );
  // A sampled path refuses edits (store.ts refusedSampledEdit), so its settings and lists show without controls.
  const ro = (node: ReactNode) =>
    sampled ? (
      <fieldset className="ab-readonly" disabled>
        {node}
      </fieldset>
    ) : (
      node
    );
  return (
    <>
      <FileHeader kind="Path" name={name} dirty={dirty} />
      {sel}
      <Section id="path" title="Path settings">
        {ro(<PathPanel pathName={name} />)}
      </Section>
      {LIST_KINDS.map((k) => {
        const n = path[LIST_KEY[k]].length;
        return (
          <Section key={k} id={`list-${k}`} title={LIST_TITLE[k]} defaultOpen={n > 0} badge={<span className="ab-sec-count mono">{n}</span>}>
            {ro(<ItemList pathName={name} kind={k} />)}
          </Section>
        );
      })}
      <KeepOutSection />
      <IssuesSection fileKey={fileKey('path', name)} />
    </>
  );
}

/** Why a sampled path is read-only, and "Make editable (re-fit)" (one undoable edit). */
function SampledCard({ path }: { path: KPath }) {
  const src = pathSource(path);
  const tool = src?.tool === 'choreo' ? 'Choreo' : (src?.tool ?? 'another tool');
  const makeEditable = () => {
    try {
      const r = refitPath(path);
      useAutoBuilder.getState().editPath(path.name, () => r.kpath as KPath, { select: { kind: 'none' } });
      const n = r.kpath.waypoints.length;
      const lost = r.droppedLinks;
      const links = lost.length ? ` ${listText(lost.map((l) => `“${l}”`))} ${lost.length === 1 ? 'is' : 'are'} no longer linked on this path.` : '';
      notify(
        `${path.name} is editable now: ${n} ${n === 1 ? 'waypoint' : 'waypoints'}, within ${formatNumber(r.maxDeviationIn, 3)} in of the sampled path.${links} Undo brings the sampled path back.`,
        'ok',
      );
    } catch (e) {
      notify(`Could not re-fit ${path.name}: ${e instanceof Error ? e.message : String(e)}`, 'err');
    }
  };
  return (
    <section className="ab-sampled" aria-label="Read-only path">
      <h3>Read-only, sampled from {tool}</h3>
      <p>
        {`The waypoints are the samples of ${src?.file ? `“${src.file}”` : `the ${tool} file`}, locked so the robot follows ${tool}'s trajectory as solved. Re-fit the path to editable waypoints to change it.`}
      </p>
      <button type="button" className="btn small primary" onClick={makeEditable}>
        Make editable (re-fit)
      </button>
    </section>
  );
}

function pathSelection(path: KPath, s: Selection): JSX.Element | null {
  switch (s.kind) {
    case 'waypoint':
      if (!path.waypoints[s.index]) return null;
      return (
        <section className="ab-sel" aria-label="Selection">
          <SelectionHeader title={s.index === 0 ? 'Start waypoint' : s.index === path.waypoints.length - 1 ? 'End waypoint' : `Waypoint ${s.index + 1}`} />
          <WaypointPanel pathName={path.name} index={s.index} handle={s.handle} />
        </section>
      );
    case 'rotationTarget':
    case 'eventMarker':
    case 'constraintZone':
    case 'pointTowardsZone': {
      const list = path[LIST_KEY[s.kind]] as unknown[];
      if (!list[s.index]) return null;
      const named = (list[s.index] as { name?: string }).name;
      return (
        <section className="ab-sel" aria-label="Selection">
          <SelectionHeader title={named ? `${ITEM_NAME[s.kind]} “${named}”` : `${ITEM_NAME[s.kind]} ${s.index + 1}`} />
          <ItemEditor pathName={path.name} kind={s.kind} index={s.index} />
        </section>
      );
    }
    case 'keepOut':
      return <KeepOutSelection id={s.id} />;
    default:
      return (
        <p className="ab-hint-card">
          Select a waypoint, marker, or zone on the field to edit it here. Double-click the field to add a waypoint at the end.
        </p>
      );
  }
}

function FileHeader({ kind, name, dirty, extra }: { kind: string; name: string; dirty: boolean; extra?: ReactNode }) {
  const setDialog = useAutoBuilder((s) => s.setDialog);
  return (
    <div className="ab-file-head">
      <div className="ab-file-title">
        <span className="label">{kind}</span>
        <h2 className="truncate" title={name}>
          {name}
        </h2>
        {dirty && (
          <span className="badge warn">
            <span aria-hidden>●</span> Unsaved
          </span>
        )}
      </div>
      {extra}
      <button type="button" className="btn small" onClick={() => setDialog({ kind: 'project', tab: 'robot' })}>
        Project settings
      </button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ auto

function AutoInspector({ name }: { name: string }) {
  const auto = useAutoBuilder((s) => s.files[fileKey('auto', name)]?.doc as KAuto | undefined);
  const dirty = useAutoBuilder((s) => s.files[fileKey('auto', name)]?.dirty ?? false);
  const selection = useAutoBuilder((s) => s.selection);
  const tl = useAutoTimeline(name);
  const { autoS } = useSeasonTiming();
  if (!auto) return null;
  const total = tl?.totalS ?? 0;
  const over = total > autoS;
  return (
    <>
      <FileHeader
        kind="Auto"
        name={name}
        dirty={dirty}
        extra={
          <div className={`ab-total${over ? ' over' : ''}`}>
            <span className="ab-stat-k">Total</span> <span className="mono">{`${total.toFixed(2)} s`}</span>
            {over && (
              <span className="badge warn">
                <span aria-hidden>⚠</span> {`Over ${secondsLabel(autoS)}`}
              </span>
            )}
            <OptimizeLink fileKey={fileKey('auto', name)} />
          </div>
        }
      />
      {selection.kind === 'startingPose' && (
        <section className="ab-sel" aria-label="Selection">
          <SelectionHeader title="Starting pose" />
          <StartingPose name={name} />
        </section>
      )}
      {selection.kind === 'keepOut' && <KeepOutSelection id={selection.id} />}
      <Section id="auto" title="Auto settings">
        {selection.kind !== 'startingPose' && <StartingPose name={name} />}
        <AutoOptions name={name} />
      </Section>
      <Section id="commands" title="Steps">
        <CommandTree autoName={name} />
      </Section>
      <KeepOutSection />
      <IssuesSection fileKey={fileKey('auto', name)} />
    </>
  );
}

function StartingPose({ name }: { name: string }) {
  const auto = useAutoBuilder((s) => s.files[fileKey('auto', name)]?.doc as KAuto | undefined);
  const tl = useAutoTimeline(name);
  const { edit, done } = useAutoEditor(name);
  if (!auto) return null;
  const pose = auto.startingPose;
  const fromPath = tl?.startPose ?? null;
  return (
    <div className="ab-start">
      <SwitchRow
        label="Start where the first path starts"
        checked={pose === null}
        hint={
          pose === null
            ? fromPath
              ? `(${formatNumber(fromPath.x, 1)}, ${formatNumber(fromPath.y, 1)}) facing ${formatNumber(fromPath.rotationDeg, 0)}°`
              : 'Add a path to set the start'
            : 'The robot starts at the pose below'
        }
        onChange={(v) => {
          const base = fromPath ?? { x: 0, y: 0, rotationDeg: 0 };
          edit((a) => ({ ...a, startingPose: v ? null : { x: Math.round(base.x * 1000) / 1000, y: Math.round(base.y * 1000) / 1000, rotationDeg: Math.round(base.rotationDeg * 10) / 10 } }), newGesture('start-mode'));
          done();
        }}
      />
      {pose && (
        <div className="ab-grid2">
          <NumberField label="Start X" unit="in" value={pose.x} decimals={3} step={0.5} bigStep={6} onChange={(v, g) => edit((a) => ({ ...a, startingPose: { ...a.startingPose!, x: v! } }), g)} onDone={done} />
          <NumberField label="Start Y" unit="in" value={pose.y} decimals={3} step={0.5} bigStep={6} onChange={(v, g) => edit((a) => ({ ...a, startingPose: { ...a.startingPose!, y: v! } }), g)} onDone={done} />
          <NumberField
            label="Start rotation"
            unit="°"
            value={pose.rotationDeg}
            min={-180}
            max={180}
            step={15}
            bigStep={45}
            decimals={1}
            onChange={(v, g) => edit((a) => ({ ...a, startingPose: { ...a.startingPose!, rotationDeg: v! } }), g)}
            onDone={done}
          />
        </div>
      )}
    </div>
  );
}

function AutoOptions({ name }: { name: string }) {
  const auto = useAutoBuilder((s) => s.files[fileKey('auto', name)]?.doc as KAuto | undefined);
  const files = useAutoBuilder((s) => s.files);
  const { edit, done } = useAutoEditor(name);
  const folders = useMemo(
    () => [...new Set(Object.values(files).map((e) => (e.doc as { folder?: string | null }).folder).filter((f): f is string => !!f))].sort(),
    [files],
  );
  if (!auto) return null;
  return (
    <>
      <SwitchRow
        label="Reset the robot pose at the start"
        checked={auto.resetPose !== false}
        hint="Sets the odometry to the starting pose when the auto starts"
        onChange={(v) => {
          edit((a) => ({ ...a, resetPose: v }), newGesture('reset-pose'));
          done();
        }}
      />
      <TextField
        label="Folder"
        value={auto.folder ?? ''}
        placeholder="No folder"
        list={folders}
        onChange={(v, g) =>
          edit((a) => {
            const next = { ...a };
            if (v.trim()) next.folder = v.trim();
            else delete next.folder;
            return next;
          }, g)
        }
        onDone={() => {
          edit((a) => {
            const folder = folderFor(a.folder, otherFolders('auto', name));
            return folder && folder !== a.folder ? { ...a, folder } : a;
          });
          done();
        }}
      />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ nothing open

function ProjectInspector() {
  const project = useAutoBuilder((s) => s.project);
  const selection = useAutoBuilder((s) => s.selection);
  const setDialog = useAutoBuilder((s) => s.setDialog);
  const r = project.robot;
  return (
    <>
      <div className="ab-file-head">
        <div className="ab-file-title">
          <span className="label">Project</span>
          <h2>Auto Builder</h2>
        </div>
        <button type="button" className="btn small primary" onClick={() => setDialog({ kind: 'project', tab: 'robot' })}>
          Project settings
        </button>
      </div>
      <p className="ab-hint-card">Open a path or an auto from the list, or create one, to edit it here.</p>
      {selection.kind === 'keepOut' && <KeepOutSelection id={selection.id} />}
      <Section id="project-summary" title="Robot and limits">
        <dl className="ab-dl">
          <dt>Robot</dt>
          <dd>
            {formatNumber(r.widthIn + 2 * r.bumperIn, 2)} × {formatNumber(r.lengthIn + 2 * r.bumperIn, 2)} in, {r.drivetrain === 'xdrive' ? 'X-drive' : r.drivetrain}
          </dd>
          <dt>Max velocity</dt>
          <dd className="mono">{project.defaultConstraints.unlimited ? 'Unlimited' : `${formatNumber(project.defaultConstraints.maxVelIn, 1)} in/s`}</dd>
          <dt>Field</dt>
          <dd>
            {project.frame === 'pedro' ? 'Corner origin' : 'Center origin'}, drawn for {project.defaultAlliance}
          </dd>
        </dl>
        {project.defaultConstraints.maxVelIn > project.robot.maxWheelSpeedIn * project.batteryScale && !project.defaultConstraints.unlimited && (
          <Msg kind="warn">The default max velocity is above the robot's wheel speed.</Msg>
        )}
      </Section>
      <KeepOutSection />
    </>
  );
}
