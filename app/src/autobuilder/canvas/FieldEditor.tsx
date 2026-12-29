// Auto Builder field editor: the field with the open path (editable) or auto (all of its
// paths, numbered, read-only except the starting pose), no-go areas, the robot preview, and the live robot.  The
// drawing and the input handling live in editorController.ts; this component only mounts the canvas and keeps the
// accessible description (aria-label summary, a visually hidden list of the items, a live region for edits).
import { useEffect, useId, useRef, useState } from 'react';
import type { KAuto, KPath } from '@shared/protocol';
import { useStyleVersion } from '../../lib/canvas';
import { shortcutLabel } from '../../lib/platform';
import { plural } from '../../lib/text';
import { pathIssues, pathTrajectory, autoTimeline } from '../derived';
import { shownState, useOptimizer } from '../optimize/ui/state';
import { activeEntry, allPaths, useAutoBuilder, type AutoBuilderState } from '../store';
import { describeSelection } from './editCommands';
import { FieldEditorController, FIELD_EDITOR_HELP } from './editorController';
import { fmt } from './editorModel';
import './canvas.css';

export interface FieldEditorProps {
  className?: string;
}

interface Summary {
  label: string;
  items: string[];
  listLabel: string;
}

function summarize(s: AutoBuilderState): Summary {
  const e = activeEntry(s);
  const project = s.project;
  const alliance = s.view.alliance ?? project.defaultAlliance;
  const k = project.keepOut.length;
  const areas = plural(k, 'no-go area');
  if (!e) return { label: `Field editor. No file open; ${areas}.`, items: project.keepOut.map((x) => `No-go area ${x.name}${x.enabled ? '' : ' (off)'}`), listLabel: 'No-go areas' };
  if (e.kind === 'path') {
    const p = e.doc as KPath;
    const tr = pathTrajectory(p, project, alliance);
    let issues = 0;
    try {
      issues = pathIssues(p, project).filter((i) => i.alliance === alliance).length;
    } catch {
      issues = 0;
    }
    const parts = [`Field editor for path ${e.name}: ${p.waypoints.length} waypoints`];
    if (tr.traj) parts.push(`${fmt(tr.traj.lengthIn, 0)} inches, ${fmt(tr.traj.totalTimeS, 2)} seconds`);
    else if (tr.error) parts.push(`cannot be driven (${tr.error})`);
    if (issues) parts.push(plural(issues, 'collision warning'));
    const sel = describeSelection({ pm: { doc: p }, project }, s.selection);
    const items = p.waypoints.map((w, i) => {
      const extra = [w.locked ? 'locked' : '', w.linkedName ? `linked to ${w.linkedName}` : ''].filter(Boolean).join(', ');
      return `Waypoint ${i + 1} at (${fmt(w.anchor.x)}, ${fmt(w.anchor.y)}) inches${extra ? `, ${extra}` : ''}`;
    });
    p.rotationTargets.forEach((r, i) => items.push(`Rotation target ${i + 1}: ${fmt(r.rotationDeg, 0)} degrees at t ${fmt(r.t, 2)}`));
    p.eventMarkers.forEach((m) => items.push(`Event marker ${m.name} at t ${fmt(m.t, 2)}${typeof m.endT === 'number' ? ` to ${fmt(m.endT, 2)}` : ''}`));
    p.constraintZones.forEach((z) => items.push(`Constraint zone ${z.name} from t ${fmt(z.minT, 2)} to ${fmt(z.maxT, 2)}`));
    p.pointTowardsZones.forEach((z) => items.push(`Point-towards zone ${z.name} from t ${fmt(z.minT, 2)} to ${fmt(z.maxT, 2)}, aiming at (${fmt(z.x)}, ${fmt(z.y)})`));
    return { label: `${parts.join(', ')}. ${s.selection.kind === 'none' ? 'Nothing selected' : `Selected: ${sel}`}.`, items, listLabel: `Items of path ${e.name}` };
  }
  const a = e.doc as KAuto;
  const tl = autoTimeline(a, allPaths(s), project, alliance);
  const drives = tl.drives.slice().sort((x, y) => x.t0 - y.t0);
  const items = drives.map((d, i) => `${d.pathfind ? `${d.path} (planned on the robot)` : `Path ${i + 1}: ${d.path}`}, from ${fmt(d.t0, 2)} to ${fmt(d.t1, 2)} seconds`);
  if (a.startingPose) items.unshift(`Starting pose at (${fmt(a.startingPose.x)}, ${fmt(a.startingPose.y)}), ${fmt(a.startingPose.rotationDeg, 0)} degrees`);
  return {
    label: `Field preview for auto ${e.name}: ${plural(drives.length, 'path')}, ${fmt(tl.totalS, 2)} seconds in total.`,
    items,
    listLabel: `Paths of auto ${e.name}`,
  };
}

/** The summary, recomputed at most about four times a second (drags change the store every frame). */
function useSummary(): Summary {
  const [sum, setSum] = useState<Summary>(() => summarize(shownState(useAutoBuilder.getState())));
  useEffect(() => {
    let timer = 0;
    let last = JSON.stringify(sum);
    const run = () => {
      timer = 0;
      const next = summarize(shownState(useAutoBuilder.getState()));
      const text = JSON.stringify(next);
      if (text !== last) {
        last = text;
        setSum(next);
      }
    };
    const unsub = useAutoBuilder.subscribe((s, prev) => {
      if (s.files === prev.files && s.active === prev.active && s.selection === prev.selection && s.project === prev.project && s.view === prev.view) return;
      if (!timer) timer = window.setTimeout(run, 250);
    });
    const unsubOptimizer = useOptimizer.subscribe((o, prev) => {
      if (o.result !== prev.result && !timer) timer = window.setTimeout(run, 250);
    });
    run();
    return () => {
      unsub();
      unsubOptimizer();
      if (timer) clearTimeout(timer);
    };
    // Runs once: `sum` only seeds the last summary, and the subscription reads the store itself.
  }, []);
  return sum;
}

export function FieldEditor({ className }: FieldEditorProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const ctl = useRef<FieldEditorController | null>(null);
  const id = useId();
  const styleVersion = useStyleVersion();
  const summary = useSummary();

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const c = new FieldEditorController(canvas, wrap, liveRef.current);
    ctl.current = c;
    return () => {
      c.destroy();
      ctl.current = null;
    };
  }, []);

  useEffect(() => {
    ctl.current?.schedule();
  }, [styleVersion]);

  return (
    <div ref={wrapRef} className={`ab-canvas${className ? ` ${className}` : ''}`}>
      <canvas
        ref={canvasRef}
        className="ab-canvas-surface"
        tabIndex={0}
        role="application"
        aria-roledescription="field editor"
        aria-label={summary.label}
        aria-describedby={`${id}-help ${id}-list`}
      />
      <p id={`${id}-help`} className="sr-only">
        {shortcutLabel(FIELD_EDITOR_HELP)}
      </p>
      <div id={`${id}-list`} className="sr-only">
        <p>{summary.listLabel}</p>
        <ol>
          {summary.items.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
      </div>
      <div ref={liveRef} className="sr-only" role="status" aria-live="polite" aria-atomic="true" />
    </div>
  );
}
