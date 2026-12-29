// The question before the window closes or reloads while something is not saved (lib/unloadAsk.ts).
// `recording`: a recording is only in memory ('recorder.setUnsaved').  `results`: Test Day results are, since the page's
// storage is full ('window.setUnsavedResults').  Neither: the Code Editor has unsaved changes.
export function unloadQuestion(recording: boolean, results: boolean, mac: boolean): { message: string; detail: string } {
  if (results && !recording)
    return {
      message: 'Some Test Day results are not saved.',
      detail: "Kinetic's storage is full, so they are only in memory, and closing Kinetic loses them. To keep them, press Cancel, then choose Export report in Test Day. Unsaved changes in the Code Editor are lost too.",
    };
  return recording
    ? {
        message: 'A recording is not saved to a file.',
        detail: `It is only in memory, so closing Kinetic loses it. To keep it, press Cancel, stop the recording if it still runs, then open it under Recordings and choose Export to WPILOG. ${results ? 'Unsaved Test Day results and unsaved' : 'Unsaved'} changes in the Code Editor are lost too.`,
      }
    : {
        message: 'You have unsaved changes in the Code Editor.',
        detail: `Press Cancel, then save them (${mac ? '⌘S' : 'Ctrl+S'}), to keep them.`,
      };
}
