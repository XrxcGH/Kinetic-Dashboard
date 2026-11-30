// OWNER: specialized widgets work (field, camera/Limelight, shot table, flywheel/PID tuner, hardware...).
import type { WidgetDefinition } from '../../dashboard/types';
import { fieldWidget } from './FieldWidget';
import { cameraWidget } from './CameraWidget';
import { limelightWidget } from './LimelightWidget';
import { shotTableWidget } from './ShotTableWidget';
import { trajectoryWidget } from './TrajectoryWidget';
import { flywheelTunerWidget, pidTunerWidget } from './TunerWidgets';
import { hardwareMonitorWidget } from './HardwareMonitorWidget';
import { chooserGroupWidget } from './ChooserWidgets';
import { mecanumWidget, odometryWidget } from './DriveWidgets';

export const specialWidgets: WidgetDefinition[] = [
  fieldWidget,
  cameraWidget,
  limelightWidget,
  shotTableWidget,
  trajectoryWidget,
  flywheelTunerWidget,
  pidTunerWidget,
  hardwareMonitorWidget,
  chooserGroupWidget,
  mecanumWidget,
  odometryWidget,
];
