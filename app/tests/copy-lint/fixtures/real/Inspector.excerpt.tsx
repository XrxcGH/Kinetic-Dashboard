// Excerpt of app/src/autobuilder/panels/Inspector.tsx on main eb87cf9 (lines 1-68 and 313-351), kept as is for the extractor tests.
// Right column of the Auto Builder: switches on the active file and the selection.
//   path: selection editor (waypoint, list item, no-go area), path settings, the four lists, no-go areas, issues
//   auto: selection editor (starting pose, no-go area), auto settings, command tree, no-go areas, issues
//   none: project summary with Project settings and the no-go areas
import { useMemo, type ReactNode } from 'react';
import type { KAuto, KPath } from '@shared/protocol';
import { useAutoTimeline } from '../derived';
import { LIST_KEY } from '../pathEdit';
import { fileKey, parseFileKey, useAutoBuilder, type FileKey, type Selection } from '../store';
import { CommandTree } from './CommandTree';
import { Msg, NumberField, Section, SwitchRow, TextField, newGesture } from './controls';
import { useAutoEditor } from './hooks';
import { IssuesPanel, useFileIssues } from './IssuesPanel';
import { KeepOutEditor, KeepOutPanel } from './KeepOutPanel';
import { ITEM_NAME, ItemEditor, ItemList, LIST_TITLE, type ListKind } from './ListsPanel';
import { formatNumber, formatSeconds, shapeSummary, SCOPE_LABEL } from './logic';
import { PathPanel } from './PathPanel';
import { secondsLabel, useSeasonTiming } from '../../lib/season';
import { WaypointPanel } from './WaypointPanel';
import './panels.css';

const LIST_KINDS: ListKind[] = ['rotationTarget', 'eventMarker', 'constraintZone', 'pointTowardsZone'];

export function Inspector() {
  const active = useAutoBuilder((s) => s.active);
  const exists = useAutoBuilder((s) => (s.active ? !!s.files[s.active] : false));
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
