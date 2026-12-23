// The question before the window closes or reloads while something is not saved (main.ts, 'will-prevent-unload').
// `recording`: a recording is only in memory ('recorder.setUnsaved'); otherwise the Code Editor has unsaved changes.
export function unloadQuestion(recording: boolean, mac: boolean): { message: string; detail: string } {
  return recording
    ? {
        message: 'A recording is not saved to a file.',
        detail: 'It is only in memory, so closing Kinetic loses it. To keep it, press Cancel, stop the recording if it still runs, then open it under Recordings and choose Export to WPILOG. Unsaved changes in the Code Editor are lost too.',
      }
    : {
        message: 'You have unsaved changes in the Code Editor.',
        detail: `Press Cancel, then save them (${mac ? '⌘S' : 'Ctrl+S'}), to keep them.`,
      };
}
