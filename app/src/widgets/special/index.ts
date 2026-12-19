// Specialized widgets: field, camera, Limelight, shot table, trajectory, tuners, hardware, choosers, drive, robot
// inputs, tunables, drive mode, mechanisms, mechanism view, hub health, and link and power.
import type { WidgetDefinition } from '../../dashboard/types';
import { fieldWidget } from './FieldWidget';
import { cameraWidget } from './CameraWidget';
import { limelightWidget } from './LimelightWidget';
import { shotTableWidget } from './ShotTableWidget';
import { trajectoryWidget } from './TrajectoryWidget';
import { flywheelTunerWidget, pidTunerWidget } from './TunerWidgets';
import { hardwareMonitorWidget } from './HardwareMonitorWidget';
import { chooserGroupWidget } from './ChooserWidgets';
import { mecanumWidget, odometryWidget, robotSpeedWidget } from './DriveWidgets';
import { inputGroup } from './InputGroupWidget';
import { tunableListWidget } from './TunablesWidget';
import { driveModeWidget } from './DriveModeWidget';
import { mechanismsWidget } from './MechanismWidgets';
import { mechanismViewWidget } from './MechanismViewWidget';
import { hubHealthWidget } from './HubHealthWidget';
import { linkPowerWidget } from './LinkPowerWidget';
import { wheelVectorsWidget } from './WheelVectorsWidget';
import { field3dWidget } from './Field3dWidget';

export const specialWidgets: WidgetDefinition[] = [
  fieldWidget,
  field3dWidget,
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
  robotSpeedWidget,
  wheelVectorsWidget,
  mechanismsWidget,
  mechanismViewWidget,
  inputGroup,
  tunableListWidget,
  driveModeWidget,
  hubHealthWidget,
  linkPowerWidget,
];
