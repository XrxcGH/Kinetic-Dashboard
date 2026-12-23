// What the Code Editor's Explorer (FileTree.tsx) leaves out unless hidden files are shown: build output, tool folders,
// and the crash and replay logs a crashed Java process leaves in the project.  Pure, so node tests load it directly.

const HIDDEN: ReadonlySet<string> = new Set(['.git', '.gradle', '.idea', 'build', '.vscode', 'node_modules', '.DS_Store']);
/** hs_err_pid1234.log and replay_pid1234.log, written by the Java runtime when it crashes. */
const JVM_CRASH_LOG = /^(hs_err|replay)_pid\d+\.log$/;

export function isHiddenEntry(name: string): boolean {
  return HIDDEN.has(name) || JVM_CRASH_LOG.test(name);
}
