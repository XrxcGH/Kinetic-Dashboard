// Camera widget: an MJPEG stream from one of the robot's cameras (the robot library lists them in hello and /api/info;
// "Automatic" shows a team camera first and the Limelight after it), a port on the robot address, or any URL.
// Reconnects by itself, draws a crosshair and an optional tx/ty target marker (by default the shown camera's own vision
// topics, found by role: visionTopics.ts), the camera's tag outlines, color-blob boxes, and an optional region of interest
// (components/cameraOverlay.tsx), and saves PNG snapshots with the overlays shown.
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { CAMERA_DEFAULTS, type CameraConfig } from './cameraConfig';
import { CameraSettings } from './CameraSettings';
import { CameraView, SMALL_VIEW_FPS } from './CameraView';

function CameraWidget({ config }: WidgetProps<CameraConfig>) {
  return <CameraView config={config} flush maxFps={SMALL_VIEW_FPS} warnBandwidth />;
}

export const cameraWidget: WidgetDefinition<CameraConfig> = {
  type: 'camera',
  name: 'Camera',
  category: 'Field & Vision',
  description: 'Live picture from a robot camera, a robot port, or any URL, with a crosshair, the tx/ty target, tag and color-blob overlays, reconnect, and snapshots.',
  defaultSize: { w: 5, h: 4 },
  minSize: { w: 2, h: 2 },
  bodyPadding: 0,
  icon: 'camera',
  defaultConfig: () => ({ ...CAMERA_DEFAULTS }),
  component: CameraWidget,
  settings: CameraSettings,
};
