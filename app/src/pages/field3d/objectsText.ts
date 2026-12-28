// The words of the Objects panel and its editor.
export const OBJECTS_TEXT = {
  intro: 'Draw robots, game pieces, shot paths, vision lines, and more from robot values, on top of the layers.',
  empty: 'No objects yet. Choose a type and a topic under Add object, or drop a topic here.',
  dropHere: 'Drop the topic here to add it.',
  helpName: 'Help: the kinds of objects and the data each one needs',
  helpIntro: 'Each object reads one robot topic, live or from a recording. Poses use the topic’s frame (Pedro or FTC), else the Field frame in Settings.',
  noFit: (type: string, expects: string) => `No topic fits a ${type.toLowerCase()} now. It needs: ${expects}`,
  added: (label: string) => `Added ${label}.`,
  deleted: (label: string) => `Deleted ${label}.`,
  cleared: 'Cleared the list.',
  moved: (label: string, place: number, of: number) => `Moved ${label} to place ${place} of ${of}.`,
  clearTitle: 'Clear all objects?',
  clearMessage: 'This takes every object off the list and out of the 3D view. Topics on the robot do not change.',
  colorHint: 'The label text is the color, darkened or lightened until it reads at 4.5:1 or better.',
  mainRobot: 'The main robot pose',
  pieceOther: 'Other (no season piece)',
} as const;
