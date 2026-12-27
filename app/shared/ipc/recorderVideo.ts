// Camera video saved beside a recording (recorderVideo.*).

// --- recorderVideo --- (types)

/** The size cap of one recording's video sidecar files, all cameras together (200 MB). */
export const VIDEO_SIDECAR_MAX_BYTES = 200 * 1024 * 1024;
/** Frames per second the renderer records at most. */
export const VIDEO_SIDECAR_MAX_FPS = 5;
/** The widest frame the renderer records (px; larger frames are scaled down first). */
export const VIDEO_SIDECAR_MAX_WIDTH = 640;
/** One line of <recording>.<camera>.frames.jsonl: lt = the recording's laptop time; off, len = bytes in the .mjpeg. */
export interface VideoFrameIndexEntry {
  lt: number;
  off: number;
  len: number;
}
export interface VideoAppendResult {
  /** The frame's index entry (absent when capped). */
  entry?: VideoFrameIndexEntry;
  /** Total sidecar bytes of the recording so far. */
  bytes: number;
  /** The cap was reached: this frame and every later one are not written. */
  capped: boolean;
}
export interface VideoSidecarInfo {
  camera: string;
  /** The .mjpeg file. */
  file: string;
  /** The .frames.jsonl file. */
  indexFile: string;
  bytes: number;
  frames: number;
}
