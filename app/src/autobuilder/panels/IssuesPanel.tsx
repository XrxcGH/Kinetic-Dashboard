// Issues of the open file: collisions with no-go areas and walls (both alliances when the project flips), command
// problems (missing paths, unknown named commands, paths at the same time), marker problems, trajectory errors, and
// the AUTO limit (the season's AUTO period from lib/season.ts).  Each row is a button that moves the preview (and the
// selection) to the problem.
import { useMemo } from 'react';
import type { AllianceColor, KAuto, KPath } from '@shared/protocol';
import { autoIssues, autoTimeline, pathIssues, pathTrajectory, type CollisionIssue } from '../derived';
import { validateCommandTree, validateMarkers, type CommandIssue } from '../math/timeline';
import { allPaths, parseFileKey, useAutoBuilder, type FileKey, type Selection } from '../store';
import { secondsLabel, useSeasonTiming } from '../../lib/season';
import { Msg } from './controls';
import { useRegisteredCommands } from './hooks';
import { formatSeconds, samePath } from './logic';

export interface IssueRow {
  id: string;
  level: 'error' | 'warning';
  group: 'collision' | 'command' | 'timing' | 'path';
  message: string;
  where?: string;
  focus: { timeS?: number; alliance?: AllianceColor | null; select?: Selection };
}

/** Every issue of a file as display rows (also used for the section badge). */
export function useFileIssues(key: FileKey | null): { rows: IssueRow[]; checkedCommands: boolean } {
  const files = useAutoBuilder((s) => s.files);
  const project = useAutoBuilder((s) => s.project);
  const registered = useRegisteredCommands();
  const { autoS } = useSeasonTiming();
  return useMemo(() => {
    const rows: IssueRow[] = [];
    if (!key || !files[key]) return { rows, checkedCommands: !!registered.names };
    const { kind } = parseFileKey(key);
    const allianceOf = (a: AllianceColor) => (a === project.defaultAlliance ? null : a);
    const where = (c: CollisionIssue, t0: number) =>
      `${c.alliance === 'red' ? 'Red' : 'Blue'} alliance · ${formatSeconds(t0)}${c.durationS > 0 ? ` for ${formatSeconds(c.durationS)}` : ''}`;
    if (kind === 'path') {
      const path = files[key].doc as KPath;
      const res = pathTrajectory(path, project, null);
      if (res.error) rows.push({ id: 'traj', level: 'error', group: 'path', message: res.error, focus: { select: { kind: 'none' } } });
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
    const tlOther = project.allianceFlip !== 'none' ? autoTimeline(auto, paths, project, project.defaultAlliance === 'red' ? 'blue' : 'red') : tl;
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
    const cmd: CommandIssue[] = validateCommandTree(auto.command, new Set(Object.keys(paths)), registered.names);
    for (const i of tl.issues) if (!cmd.some((c) => samePath(c.node, i.node) && (c.message === i.message || c.level === 'error'))) cmd.push(i);
    cmd.forEach((c, i) =>
      rows.push({ id: `k${i}`, level: c.level, group: 'command', message: c.message, where: `Step ${c.node.map((n) => n + 1).join('.')}`, focus: { select: { kind: 'command', node: c.node } } }),
    );
    if (tl.totalS > autoS)
      rows.push({ id: 'time', level: 'warning', group: 'timing', message: `The auto takes ${formatSeconds(tl.totalS)}, longer than the ${secondsLabel(autoS)} AUTO period`, focus: { timeS: autoS } });
    return { rows, checkedCommands: !!registered.names };
  }, [key, files, project, registered, autoS]);
}

const GROUP_TITLE: Record<IssueRow['group'], string> = {
  path: 'Path',
  collision: 'No-go areas and walls',
  command: 'Commands',
  timing: 'Timing',
};

export function IssuesPanel({ fileKey: key }: { fileKey: FileKey | null }) {
  const { rows, checkedCommands } = useFileIssues(key);
  const setPreview = useAutoBuilder((s) => s.setPreview);
  const setView = useAutoBuilder((s) => s.setView);
  const select = useAutoBuilder((s) => s.select);
  const isAuto = !!key && parseFileKey(key).kind === 'auto';
  const focus = (r: IssueRow) => {
    if (r.focus.alliance !== undefined) setView({ alliance: r.focus.alliance });
    if (r.focus.timeS !== undefined) setPreview({ playing: false, timeS: r.focus.timeS });
    if (r.focus.select) select(r.focus.select);
  };
  const errors = rows.filter((r) => r.level === 'error').length;
  const warnings = rows.length - errors;
  return (
    <div className="ab-issues">
      {rows.length === 0 ? (
        <Msg kind="ok">No issues found{isAuto ? ' in this auto and its paths' : ''}.</Msg>
      ) : (
        <p className="ab-count" aria-live="polite">
          {[errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : '', warnings ? `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}` : ''].filter(Boolean).join(', ')}
          . Select one to show it.
        </p>
      )}
      {(['path', 'collision', 'command', 'timing'] as const).map((g) => {
        const list = rows.filter((r) => r.group === g);
        if (!list.length) return null;
        return (
          <div key={g} className="ab-issue-group">
            <h4 className="ab-sub">{GROUP_TITLE[g]}</h4>
            <ul className="ab-issue-list">
              {list.map((r) => (
                <li key={r.id}>
                  <button type="button" className={`ab-issue ${r.level}`} onClick={() => focus(r)}>
                    <span className={`ab-issue-icon ${r.group === 'collision' ? 'hit' : r.level}`} aria-hidden>
                      {r.group === 'collision' ? '!' : r.level === 'error' ? '✕' : '⚠'}
                    </span>
                    <span className="ab-issue-text">
                      <span className="sr-only">{r.level === 'error' ? 'Error: ' : 'Warning: '}</span>
                      <span className="ab-issue-msg">{r.message}</span>
                      {r.where && <span className="ab-issue-where">{r.where}</span>}
                    </span>
                  </button>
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
