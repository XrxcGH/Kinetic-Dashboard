// Basic widgets (values, graphs, gauges, inputs, and robot widgets).  Type ids are stable: never rename them.
import type { WidgetDefinition } from '../../dashboard/types';
import { valueWidgets } from './values';
import { graphWidgets } from './graphs';
import { inputWidgets } from './inputs';
import { robotWidgets } from './robot';
import { robotStatus } from './RobotStatusWidget';
import { readouts } from './ReadoutsWidget';
import './basic.css';

export const basicWidgets: WidgetDefinition[] = [
  ...valueWidgets,
  readouts,
  ...graphWidgets,
  ...inputWidgets,
  ...robotWidgets,
  robotStatus,
] as WidgetDefinition[];
