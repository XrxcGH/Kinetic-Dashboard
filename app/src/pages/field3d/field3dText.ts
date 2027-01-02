// The 3D Field view's words (sentence case, American English; the copy lint reads them).
import type { Vec3 } from '../../../shared/robot3d';
import { SNAP_KIND_PHRASE, type SnapKind } from '../../field/3d/picking';

export const FIELD3D_TEXT = {
  emptyTitle: 'No robot model yet.',
  emptyHint: 'Kinetic draws your robot as a box from the robot configuration.',
  useDemo: 'Use the demo robot',
  useBox: 'Use the box',
  demoName: 'Demo robot',
  demoHint: 'A sample model that ships with Kinetic, with camera, intake, and shooter exit points.',
  demoFailed: 'The demo robot could not be loaded, so the view shows the box.',
  loading: 'Loading the robot model…',
  previewLabel: 'Robot (no pose yet)',
  noPose: 'No robot pose yet, so the robot stands at the field center. Connect to the robot or play a recording.',
  replay: 'Replay: the view follows the recording.',
  scoreTopic: 'Score topic',
  scoreNone: 'None',
  scoreMissing: (topic: string) => `${topic} (not seen yet)`,
  scoreRed: 'Red',
  scoreBlue: 'Blue',
  scoreNoValue: 'no value',
  missingTitle: 'The 3D view cannot start on this laptop',
  missingSteps: [
    'Update the graphics driver, then restart Kinetic.',
    'In a browser, turn on hardware acceleration (graphics acceleration) in its settings.',
    'Every other page works without the 3D view.',
  ],
  canvasName: '3D field. Drag to turn, right-drag to pan, and scroll to zoom. W, A, S, and D move, Q and E go down and up, and I, J, K, and L look around.',
  canvasPlaceName: (name: string) =>
    `3D field, placing ${name}. Click the robot to put the point there (Shift snaps), drag along the robot to slide it, drag the arrow tip to aim it, and use the arrow keys and Page Up or Page Down to move it. Other drags move the camera.`,
  placed: (name: string, p: Vec3, snap: SnapKind | null) =>
    `Placed ${name} at X ${p[0]}, Y ${p[1]}, Z ${p[2]} in${snap ? `, snapped to ${SNAP_KIND_PHRASE[snap]}` : ''}.`,
  aimed: (name: string, yaw: number, pitch: number) => `Aimed ${name}: yaw ${yaw}°, pitch ${pitch}°.`,
  moved: (name: string, x: number, y: number, z: number) => `Moved ${name} to X ${x}, Y ${y}, Z ${z} in.`,
} as const;
