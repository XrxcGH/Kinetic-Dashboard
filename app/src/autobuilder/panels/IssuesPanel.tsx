// Issues of the open file: a project alliance flip that does not fit the field (with a "Use Rotate 180°" button),
// flipped no-go areas that are not at their place (with a "Move it" button),
// collisions with no-go areas and walls (both alliances when the project flips), command problems (missing paths, unknown named commands, paths at the same time), marker problems, trajectory errors, and
// the AUTO limit (the season's AUTO period from lib/season.ts).  Each row is a button that moves the preview (and the
// selection) to the problem.
//
// Autos also get the "Rules" group, from math/score.ts autoRuleRows
// through useAutoEstimate.ts: holding more pieces than the season allows, a preload other than the season's, crossing to
// the opponent's side during AUTO, the start pose, the start box, and an auto longer than AUTO.  That last row replaces
// the Timing group's row for autos, so the same problem is never listed twice (paths keep their Timing row).  The robot's
// expansion check adds its rows there too, and selecting one opens Project settings at Extensions.  Rows say
// "risk of", never "legal".
//
// Autos also check their mechanism goals: mechanisms/goals.ts reads each
// named command's mechanismGoal against the robot's mechanisms and times it against the AUTO time left, and its rows
// join the Commands group (ids that start with "goal:"), each selecting the step that runs the command.
//
// Paths also get the join lint (math/joinLint.ts) in the Path group: a smooth waypoint where the curve changes so
// suddenly that the sideways acceleration jumps.  When one handle length can fix it, the row has a "Smooth join" button
// next to it (pathEdit.ts smoothJoin, one undo step), which selects the handle it changed.
import { useMemo, useRef } from 'react';
import type { AllianceColor, AllianceFlip, KAuto, KPath } from '@shared/protocol';
import { flipFix } from '../presets';
import { autoIssues, autoTimeline, pathIssues, pathJoinIssues, pathTrajectory, pathWheelOverload, type CollisionIssue } from '../derived';
import { joinIssueText } from '../math/joinLint';
import { wheelOverloadText } from '../math/wheelLoad';
import { smoothJoin } from '../pathEdit';
import { validateCommandTree, validateMarkers, type CommandIssue } from '../math/timeline';
import { allPaths, parseFileKey, useAutoBuilder, type FileKey, type Selection } from '../store';
import { autoRulesRows } from '../useAutoEstimate';
import { goalRows, goalUses } from '../../mechanisms/goals';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { secondsLabel, useActiveSeason, useSeasonTiming } from '../../lib/season';
import { navigate } from '../../lib/nav';
import { listText, plural } from '../../lib/text';
import { Msg } from './controls';
import { useRegisteredCommands } from './hooks';
import { formatSeconds, misplacedMirrors, samePath, syncMirrors, withAllianceFlip } from './logic';

/** The motor catalog the goal estimates read (parsed once). */
const MOTOR_CATALOG = parseMotorCatalog(catalogJson).motors;

export interface IssueRow {
  id: string;
  level: 'error' | 'warning';
  group: 'project' | 'collision' | 'command' | 'rules' | 'timing' | 'path';
  message: string;
  where?: string;
  focus: { timeS?: number; alliance?: AllianceColor | null; select?: Selection };
  /**
   * A fix next to the row: "Smooth join" sets one handle length of a path waypoint; "flip" sets the project's alliance flip;
   * "mirrors" moves the flipped no-go areas to their places.
   */
  action?: { kind: 'smoothJoin'; waypoint: number; handle: 'prev' | 'next'; lengthIn: number } | { kind: 'flip'; flip: AllianceFlip } | { kind: 'mirrors'; count: number };
  /** A short hint under the row (a join that one handle length cannot fix). */
  note?: string;
}

/** Every issue of a file as display rows (also used for the section badge). */
export function useFileIssues(key: FileKey | null): { rows: IssueRow[]; checkedCommands: boolean } {
  const files = useAutoBuilder((s) => s.files);
  const project = useAutoBuilder((s) => s.project);
  const registered = useRegisteredCommands();
  const { autoS } = useSeasonTiming();
  const { pack } = useActiveSeason();
  return useMemo(() => {
    const rows: IssueRow[] = [];
    if (!key || !files[key]) return { rows, checkedCommands: !!registered.names };
    const { kind } = parseFileKey(key);
    const fix = flipFix(project);
    if (fix) rows.push({ id: 'flip', level: 'warning', group: 'project', message: fix.text, focus: {}, action: { kind: 'flip', flip: fix.flip } });
    const moved = misplacedMirrors(project);
    if (moved.length)
      rows.push({
        id: 'mirrors',
        level: 'warning',
        group: 'project',
        message: `${moved.length === 1 ? 'The flipped no-go area' : 'The flipped no-go areas'} ${listText(moved.map((k) => `“${k.name}”`))} ${moved.length === 1 ? 'is' : 'are'} not in the right place for the project's alliance rule, so Kinetic checks the wrong spot.`,
        focus: { select: { kind: 'keepOut', id: moved[0].id, vertex: null } },
        action: { kind: 'mirrors', count: moved.length },
        note: 'After the move, save the project, and send it to the robot or deploy it again.',
      });
    const allianceOf = (a: AllianceColor) => (a === project.defaultAlliance ? null : a);
    const where = (c: CollisionIssue, t0: number) =>
      `${c.alliance === 'red' ? 'Red' : 'Blue'} alliance · ${formatSeconds(t0)}${c.durationS > 0 ? ` for ${formatSeconds(c.durationS)}` : ''}`;
    if (kind === 'path') {
      const path = files[key].doc as KPath;
      const res = pathTrajectory(path, project, null);
      if (res.error) rows.push({ id: 'traj', level: 'error', group: 'path', message: res.error, focus: { select: { kind: 'none' } } });
      const load = pathWheelOverload(path, project);
      if (load)
        rows.push({
          id: 'wheels',
          level: 'warning',
          group: 'path',
          message: wheelOverloadText(load),
          where: formatSeconds(load.timeS),
          focus: { timeS: load.timeS },
          note: 'Mecanum wheels turn faster on a diagonal, sideways, or while the robot turns. Lower the max velocity.',
        });
      pathJoinIssues(path, project).forEach((j) =>
        rows.push({
          id: `join${j.waypoint}`,
          level: 'warning',
          group: 'path',
          message: joinIssueText(j),
          where: `Waypoint ${j.waypoint + 1} · ${formatSeconds(j.timeS)}`,
          focus: { timeS: j.timeS, select: { kind: 'waypoint', index: j.waypoint, handle: 'anchor' } },
          ...(j.fix
            ? { action: { kind: 'smoothJoin' as const, waypoint: j.waypoint, handle: j.fix.handle, lengthIn: j.fix.lengthIn } }
            : { note: path.waypoints[j.waypoint].locked ? 'Unlock the waypoint to smooth it.' : 'One handle length cannot smooth this: move a handle or add a waypoint.' }),
        }),
      );
      pathIssues(path, project).forEach((c, i) =>
        rows.push({ id: `c${i}`, level: 'warning', group: 'collision', message: c.message, where: where(c, c.t0S), focus: { timeS: c.t0S, alliance: allianceOf(c.alliance) } }),
      );
      validateMarkers(path, registered.names).forEach((m, i) =>
        rows.push({ id: `m${i}`, level: m.level, group: 'command', message: m.message, where: `Marker “${path.eventMarkers[m.node[0]]?.name ?? ''}”`, focus: { select: { kind: 'eventMarker', index: m.node[0] } } }),
      );
      if (res.traj && res.traj.totalTimeS > autoS)
        rows.push({ id: 'time', level: 'warning', group: 'timing', message: `This path takes ${formatSeconds(res.traj.totalTimeS)}, longer than the ${secondsLabel(autoS)} AUTO period`, focus: { timeS: autoS } });
      return { rows, checkedCommands: !!registered.names };
    }
    const auto = files[key].doc as KAuto;
    const paths = allPaths({ files } as never);
    const tl = autoTimeline(auto, paths, project, null);
    const tlOtherAlliance: AllianceColor = project.defaultAlliance === 'red' ? 'blue' : 'red';
    const tlOther = project.allianceFlip !== 'none' ? autoTimeline(auto, paths, project, tlOtherAlliance) : tl;
    const { collisions } = autoIssues(auto, paths, project, null);
    collisions.forEach((c, i) => {
      const t = c.alliance === project.defaultAlliance ? tl : tlOther;
      const drive = t.drives.find((d) => d.path === c.pathName);
      const at = (drive?.t0 ?? 0) + c.t0S;
      rows.push({
        id: `c${i}`,
        level: 'warning',
        group: 'collision',
        message: c.message,
        where: where(c, at),
        focus: { timeS: at, alliance: allianceOf(c.alliance), select: drive ? { kind: 'command', node: drive.node } : undefined },
      });
    });
    const cmd: CommandIssue[] = validateCommandTree(auto.command, new Set(Object.keys(paths)), registered.names, new Set(Object.keys(project.linkedWaypoints ?? {})));
    for (const i of tl.issues) if (!cmd.some((c) => samePath(c.node, i.node) && (c.message === i.message || c.level === 'error'))) cmd.push(i);
    cmd.forEach((c, i) =>
      rows.push({ id: `k${i}`, level: c.level, group: 'command', message: c.message, where: `Step ${c.node.map((n) => n + 1).join('.')}`, focus: { select: { kind: 'command', node: c.node } } }),
    );
    // The Rules group: the auto's timelines for the drawn alliance and (when the project flips) the other one, the
    // active season pack, and the same AUTO period as the Timing row it replaces ("auto longer than AUTO").
    const timelineFor = (a: AllianceColor | null) => (a === null || a === project.defaultAlliance ? tl : a === tlOtherAlliance ? tlOther : autoTimeline(auto, paths, project, a));
    rows.push(...autoRulesRows({ pack, project, auto, timelineFor, alliance: null }));
    // The envelope row (autoRuleRows' "rules:envelope:<n>" rows, one per practice/legality.ts envelopeCheck
    // issue, are already in the Rules group above, so the same problem is never listed twice; a click opens Project
    // settings at Extensions, see focus below).
    // The goal rows, after the Rules rows (the panel lists them in the Commands group): a goal the mechanism
    // cannot reach (soft limits, servo range, or top speed), one it cannot reach in the AUTO time left, or one that
    // names a mechanism, preset, or units the robot does not have.
    rows.push(...goalRows({ namedCommands: project.namedCommands, mechanisms: project.robot.mechanisms, uses: goalUses(tl), autoS, catalog: MOTOR_CATALOG }));
    return { rows, checkedCommands: !!registered.names };
  }, [key, files, project, registered, autoS, pack]);
}

const GROUP_TITLE: Record<IssueRow['group'], string> = {
  project: 'Project',
  path: 'Path',
  collision: 'No-go areas and walls',
  command: 'Commands',
  rules: 'Rules',
  timing: 'Timing',
};

export function IssuesPanel({ fileKey: key }: { fileKey: FileKey | null }) {
  const { rows, checkedCommands } = useFileIssues(key);
  const setPreview = useAutoBuilder((s) => s.setPreview);
  const setView = useAutoBuilder((s) => s.setView);
  const select = useAutoBuilder((s) => s.select);
  const isAuto = !!key && parseFileKey(key).kind === 'auto';
  const setDialog = useAutoBuilder((s) => s.setDialog);
  const editPath = useAutoBuilder((s) => s.editPath);
  const editProject = useAutoBuilder((s) => s.editProject);
  const rootRef = useRef<HTMLDivElement>(null);
  const runAction = (r: IssueRow) => {
    if (!key || !r.action) return;
    const { kind, name } = parseFileKey(key);
    if (r.action.kind === 'flip') {
      const { flip } = r.action;
      editProject((p) => withAllianceFlip(p, flip));
    } else if (r.action.kind === 'mirrors') {
      editProject(syncMirrors);
    } else {
      if (kind !== 'path') return;
      const { waypoint, handle } = r.action;
      editPath(name, (p) => smoothJoin(p, waypoint), { select: { kind: 'waypoint', index: waypoint, handle } });
    }
    // the row goes away with the fix: keep the keyboard focus in the panel (the count above is a live region)
    rootRef.current?.focus({ preventScroll: true });
  };
  const focus = (r: IssueRow) => {
    if (r.id === 'flip') {
      setDialog({ kind: 'project', tab: 'field' });
      return;
    }
    // An envelope row is fixed in Project settings > Extensions (the dialog reads the nav param and scrolls there)
    if (r.id.startsWith('rules:envelope')) {
      navigate('autobuilder', { projectSettings: 'extensions' });
      setDialog({ kind: 'project', tab: 'controller' });
      return;
    }
    if (r.focus.alliance !== undefined) setView({ alliance: r.focus.alliance });
    if (r.focus.timeS !== undefined) setPreview({ playing: false, timeS: r.focus.timeS });
    if (r.focus.select) select(r.focus.select);
  };
  const errors = rows.filter((r) => r.level === 'error').length;
  const warnings = rows.length - errors;
  return (
    <div className="ab-issues" ref={rootRef} tabIndex={-1}>
      {rows.length === 0 ? (
        <Msg kind="ok">No issues found{isAuto ? ' in this auto and its paths' : ''}.</Msg>
      ) : (
        <p className="ab-count" aria-live="polite">
          {listText([errors ? plural(errors, 'error') : '', warnings ? plural(warnings, 'warning') : ''].filter(Boolean))}
          . Select one to show it.
        </p>
      )}
      {(['project', 'path', 'collision', 'command', 'rules', 'timing'] as const).map((g) => {
        const list = rows.filter((r) => r.group === g);
        if (!list.length) return null;
        return (
          <div key={g} className="ab-issue-group" data-group={g}>
            <h4 className="ab-sub">{GROUP_TITLE[g]}</h4>
            <ul className="ab-issue-list">
              {list.map((r) => (
                <li key={r.id} className={r.action ? 'ab-issue-row' : undefined}>
                  <button type="button" className={`ab-issue ${r.level}`} onClick={() => focus(r)}>
                    <span className={`ab-issue-icon ${r.group === 'collision' ? 'hit' : r.level}`} aria-hidden>
                      {r.group === 'collision' ? '!' : r.level === 'error' ? '✕' : '⚠'}
                    </span>
                    <span className="ab-issue-text">
                      <span className="sr-only">{r.level === 'error' ? 'Error: ' : 'Warning: '}</span>
                      <span className="ab-issue-msg">{r.message}</span>
                      {r.where && <span className="ab-issue-where">{r.where}</span>}
                      {r.note && <span className="ab-issue-note">{r.note}</span>}
                    </span>
                  </button>
                  {r.action?.kind === 'flip' && (
                    <button
                      type="button"
                      className="btn small ab-issue-act"
                      onClick={() => runAction(r)}
                      title="Sets the project's alliance flip. Undo it in Project settings."
                    >
                      Use Rotate 180°
                    </button>
                  )}
                  {r.action?.kind === 'mirrors' && (
                    <button
                      type="button"
                      className="btn small ab-issue-act"
                      onClick={() => runAction(r)}
                      title="Flips the original again with the project's alliance rule. Undo it in Project settings."
                    >
                      {r.action.count === 1 ? 'Move it' : 'Move them'}
                    </button>
                  )}
                  {r.action?.kind === 'smoothJoin' && (
                    <button
                      type="button"
                      className="btn small ab-issue-act"
                      onClick={() => runAction(r)}
                      aria-label={`Smooth join at waypoint ${r.action.waypoint + 1}`}
                      title={`Sets the ${r.action.handle === 'prev' ? 'incoming' : 'outgoing'} handle of waypoint ${r.action.waypoint + 1} to ${r.action.lengthIn.toFixed(1)} in, so the curve matches on both sides`}
                    >
                      Smooth join
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {!checkedCommands && (
        <p className="hint">Command names are not checked yet: connect to the robot (or list the commands in the project) to flag unknown names.</p>
      )}
    </div>
  );
}
