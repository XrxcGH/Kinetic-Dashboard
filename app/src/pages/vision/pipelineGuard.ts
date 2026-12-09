// The Limelight card's pipeline guard (the Vision page's Switch button): robot code often depends on one pipeline (an
// aim that works only on pipeline 0), and a switch from Kinetic breaks it until the robot code switches back.  So:
//   - while an OpMode is in INIT or running, Switch asks first, naming the pipeline the OpMode may expect;
//   - the card remembers the pipeline to restore: the active one when the page opened, kept up to date until
//     Kinetic's first switch (so a pipeline the robot code chose before that counts too);
//   - it switches back when the user leaves the Vision page or the OpMode stops, and says so in a toast, unless the
//     restore is turned off (the dialog's checkbox, remembered on this laptop), the robot code already moved the
//     pipeline itself, or competition mode is on (Kinetic never switches pipelines then).
// Pure: no React, no store, no DOM (storage is passed in), so node tests load this file; LimelightCard.tsx uses it.

/** What the guard remembers. */
export interface PipelineGuard {
  /** The pipeline to restore (null = not known yet). */
  original: number | null;
  /** The pipeline Kinetic switched to last (null = nothing to undo). */
  switchedTo: number | null;
}

export const NO_GUARD: PipelineGuard = { original: null, switchedTo: null };

/** The OpMode state as the robot reports it (OpModeStateMsg's two fields read here). */
export interface OpModeStateLike {
  name: string | null;
  state: string;
}

/** Whether an OpMode is in INIT or running (the SDK's idle OpMode, "$Stop$Robot$", and no name count as none). */
export function opModeActive(st: OpModeStateLike | null | undefined): boolean {
  return !!st && (st.state === 'INIT' || st.state === 'RUNNING') && !!st.name && !st.name.startsWith('$');
}

/** Whether the OpMode just stopped: it was in INIT or running, and now is not. */
export function opModeStopped(wasActive: boolean, isActive: boolean): boolean {
  return wasActive && !isActive;
}

function isIndex(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** The Limelight's active pipeline was read: before Kinetic's first switch, it is the one to restore. */
export function observeActive(g: PipelineGuard, active: number | null | undefined): PipelineGuard {
  if (!isIndex(active) || g.switchedTo != null || g.original === active) return g;
  return { ...g, original: active };
}

/** The pipeline the OpMode may expect: the one to restore, else the active one. */
export function expectedPipeline(g: PipelineGuard, active: number | null | undefined): number | null {
  return g.original ?? (isIndex(active) ? active : null);
}

/** A switch from `from` to `to` worked.  Switching back to the original leaves nothing to undo. */
export function afterSwitch(g: PipelineGuard, from: number | null | undefined, to: number): PipelineGuard {
  const original = g.original ?? (isIndex(from) ? from : null);
  return { original, switchedTo: original != null && to === original ? null : to };
}

/**
 * The pipeline to switch back to, or null for none: no switch to undo, the restore is off, competition mode is on, or
 * the robot code has already moved the pipeline away from Kinetic's choice (its own choice then stays).  `active` is
 * the last active pipeline read from the Limelight (null = not known, which does not stop the restore).
 */
export function restoreTarget(g: PipelineGuard, opts: { restoreOn: boolean; blocked: boolean; active: number | null | undefined }): number | null {
  if (!opts.restoreOn || opts.blocked || g.switchedTo == null || g.original == null) return null;
  if (isIndex(opts.active) && opts.active !== g.switchedTo) return null;
  return g.original;
}

/** After a restore (done or not wanted): nothing to undo; the next switch remembers the pipeline active then. */
export function afterRestore(g: PipelineGuard): PipelineGuard {
  return g.switchedTo == null ? g : { original: null, switchedTo: null };
}

/** The confirm dialog's words. */
export function switchQuestion(target: number, expected: number | null, opModeRunning: boolean, desc?: string): { title: string; message: string } {
  const name = desc ? ` (${desc})` : '';
  if (opModeRunning) {
    // Back to the pipeline the OpMode may expect: nothing to warn about.
    if (expected === target) {
      return {
        title: `Switch to pipeline ${target}?`,
        message: `Your OpMode may expect pipeline ${target}, so this switches back to it. The Limelight switches to pipeline ${target}${name} now.`,
      };
    }
    const expects = expected != null ? `Your OpMode may expect pipeline ${expected}.` : 'Your OpMode may expect the pipeline it set.';
    return {
      title: `Switch to pipeline ${target}?`,
      message: `${expects} Robot code that aims with one pipeline stops working on another until it switches back. The Limelight switches to pipeline ${target}${name} now.`,
    };
  }
  return {
    title: `Switch the Limelight to pipeline ${target}?`,
    message: `Practice only. The Limelight switches to pipeline ${target}${name} now. Robot code may switch it back.`,
  };
}

/** Whether the dialog offers the restore: the pipeline to go back to is known and differs from the new one. */
export function offersRestore(target: number, expected: number | null): expected is number {
  return expected != null && expected !== target;
}

/** The dialog's checkbox. */
export function restoreLabel(pipeline: number): string {
  return `Restore pipeline ${pipeline} when I leave the Vision page or the OpMode stops`;
}

/** The note under the pipeline list while a restore is pending. */
export function pendingNote(pipeline: number): string {
  return `Kinetic restores pipeline ${pipeline} when you leave this page or the OpMode stops.`;
}

/** The toast after a restore. */
export function restoredText(pipeline: number): string {
  return `Restored pipeline ${pipeline}.`;
}

// ------------------------------------------------------------------------------------------------ the setting

/** Where the dialog's checkbox is remembered (on this laptop). */
export const RESTORE_KEY = 'kinetic.vision.restorePipeline';

type ReadStore = Pick<Storage, 'getItem'>;
type WriteStore = Pick<Storage, 'setItem'>;

/** Whether Kinetic restores the pipeline (on unless the user turned it off). */
export function readRestoreSetting(store: ReadStore | null | undefined): boolean {
  try {
    return store?.getItem(RESTORE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeRestoreSetting(store: WriteStore | null | undefined, on: boolean): void {
  try {
    store?.setItem(RESTORE_KEY, on ? 'on' : 'off');
  } catch {
    // storage full or blocked: the choice holds until the app restarts
  }
}
