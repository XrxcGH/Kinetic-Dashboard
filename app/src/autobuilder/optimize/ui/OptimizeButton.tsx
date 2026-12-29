// The buttons that open the optimizer panel: the toolbar's, and the ones beside the time of a path or an auto.
import type { KAuto, KPath } from '@shared/protocol';
import { pathTrajectory } from '../../derived';
import { AbIcon } from '../../icons';
import { activeEntry, allPaths, fileKey, useAutoBuilder, type AutoBuilderState, type FileKey } from '../../store';
import { slowerThanOptimized } from './memory';
import { optimizeBlock } from './panelLogic';
import { openOptimizer, toggleOptimizer, useOptimizer } from './state';

/** Why Optimize is off for the open file, or null. */
function blockOf(s: AutoBuilderState): string | null {
  const e = activeEntry(s);
  const error = (p: KPath) => {
    const r = pathTrajectory(p, s.project, null);
    return r.traj ? null : (r.error ?? 'unknown error');
  };
  return optimizeBlock(!e ? null : e.kind === 'path' ? { kind: 'path', path: e.doc as KPath } : { kind: 'auto', auto: e.doc as KAuto, paths: allPaths(s) }, error);
}

export function OptimizeToolbarButton() {
  const active = useAutoBuilder((s) => s.active);
  const block = useAutoBuilder(blockOf);
  const open = useOptimizer((o) => o.phase !== 'closed');
  const off = !!block && !open;
  return (
    <button
      type="button"
      className="btn small ghost ab-optimize-btn"
      aria-pressed={open}
      // Not `disabled`: the keyboard still reaches the button, and its tooltip says why it is off.
      aria-disabled={off || undefined}
      onClick={() => active && !off && toggleOptimizer(active)}
      title={off ? block : 'Optimize: look for a faster route'}
    >
      <AbIcon name="stopwatch" />
      <span className="ab-btn-label">Optimize</span>
    </button>
  );
}

/** "Optimize…" beside the time of a path or an auto; hidden when it is off (the toolbar says why). */
export function OptimizeLink({ fileKey: key }: { fileKey: FileKey }) {
  const off = useAutoBuilder((s) => s.active !== key || !!blockOf(s));
  if (off) return null;
  return (
    <button type="button" className="ab-link" onClick={() => openOptimizer(key)}>
      Optimize…
    </button>
  );
}

/** The path panel's line after an edit made an optimized path slower. */
export function SlowerNote({ path, timeS }: { path: KPath; timeS: number }) {
  const project = useAutoBuilder((s) => s.project);
  const location = useAutoBuilder((s) => s.location);
  const more = slowerThanOptimized(location, path, project, timeS);
  if (more === null) return null;
  return (
    <div className="ab-opt-slower">
      <span>
        <span className="mono">{more.toFixed(2)} s</span> slower than optimized
      </span>
      <button type="button" className="btn small" onClick={() => openOptimizer(fileKey('path', path.name))}>
        Optimize
      </button>
    </div>
  );
}
