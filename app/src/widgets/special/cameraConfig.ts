// The Camera widget's saved settings and their defaults.
import type { RoiPct } from '../../components/cameraOverlay';
import type { TargetTopics } from './visionTopics';

type CameraSource = 'robot' | 'direct' | 'custom';

export interface CameraConfig {
  source: CameraSource;
  /** robot: the name of the robot camera to show; '' = automatic (a team camera first, then the Limelight). */
  camera: string;
  /** custom: absolute URL.  direct: port on the robot (default 5800). */
  url: string;
  directPort: number;
  crosshair: boolean;
  showTarget: boolean;
  /** The marker's topics.  The built-in Limelight/ names mean automatic: the shown camera's topics with the roles. */
  txTopic: string;
  tyTopic: string;
  validTopic: string;
  /** Camera field of view (deg), to place the tx/ty marker and project the tag outlines.  Limelight 3A: 54.5 x 42. */
  hfov: number;
  vfov: number;
  // Overlays.  Optional with defaults, so layouts saved before them load unchanged.
  /** Tag outlines and ids from "<name>/det/*" (default on). */
  showTags?: boolean;
  /** Color-blob boxes from "<name>/box/*" (default on). */
  showBoxes?: boolean;
  /** The region of interest rectangle (default off). */
  showRoi?: boolean;
  /** The region of interest in percent of the camera image: left, top, width, and height. */
  roi?: RoiPct;
  /** The vision name whose det/ and box/ arrays are drawn; '' = automatic (the shown camera's own). */
  overlaySource?: string;
  /** The tag layout id the outline sizes come from (field/tagLayouts.ts); '' = the current season field's layout. */
  tagLayout?: string;
}

export const DEFAULT_ROI: RoiPct = { x: 25, y: 25, w: 50, h: 50 };

export const CAMERA_DEFAULTS: CameraConfig = {
  source: 'robot',
  camera: '',
  url: '',
  directPort: 5800,
  crosshair: true,
  showTarget: true,
  txTopic: 'Limelight/tx',
  tyTopic: 'Limelight/ty',
  validTopic: 'Limelight/valid',
  hfov: 54.5,
  vfov: 42,
  // Overlays default on for every stream, VisionPortal ones included.  Not checked yet: when a VisionPortal processor
  // already draws its annotations into the streamed picture, tags and boxes should default off there (the robot would say
  // so in the camera's hello entry) so they are not drawn twice.
  showTags: true,
  showBoxes: true,
  showRoi: false,
  roi: DEFAULT_ROI,
  overlaySource: '',
  tagLayout: '',
};

/** The marker topics that mean automatic (the shown camera's own, by role). */
export const BUILT_IN_TARGET: TargetTopics = { tx: CAMERA_DEFAULTS.txTopic, ty: CAMERA_DEFAULTS.tyTopic, valid: CAMERA_DEFAULTS.validTopic };
