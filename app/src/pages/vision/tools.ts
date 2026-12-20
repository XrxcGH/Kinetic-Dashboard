// The Vision page's tools (VISION-TOOLS-SPEC §4.6; item 7c plan S13, correction C9): the accuracy test, camera-pose
// helper, tag map, color tuner, frame runs, and calibration check each add one entry here, so no tool step edits VisionPage.tsx.
// The Tools card lists them in this order and hides while the list is empty.
import { ACCURACY_TEST_TOOL, openAccuracyTest } from './AccuracyTest';
import { CALIBRATION_CHECK_TOOL, openCalibrationCheck } from './CalibrationCheck';
import { COLOR_TUNER_TOOL, openColorTuner } from './ColorTuner';
import { FRAME_LIBRARY_TOOL, openFrameLibrary } from './FrameLibrary';
import { FRAME_RUNS_TOOL, openFrameRuns } from './FrameRuns';
import { TAG_MAP_TOOL, openTagMapEditor } from './TagMapEditor';

export interface VisionTool {
  /** Stable id (the audit's VISION_TOOL_VISITS and saved state refer to it). */
  id: string;
  /** The button's words, such as "Accuracy test". */
  label: string;
  /** One short line under the button (not a tooltip): what the tool does. */
  hint: string;
  /** Opens the tool's dialog or sub-view. */
  open(): void;
}

export const VISION_TOOLS: VisionTool[] = [
  { ...TAG_MAP_TOOL, open: openTagMapEditor },
  { ...ACCURACY_TEST_TOOL, open: openAccuracyTest },
  { ...FRAME_LIBRARY_TOOL, open: openFrameLibrary },
  { ...COLOR_TUNER_TOOL, open: openColorTuner },
  { ...FRAME_RUNS_TOOL, open: openFrameRuns },
  { ...CALIBRATION_CHECK_TOOL, open: openCalibrationCheck },
];
