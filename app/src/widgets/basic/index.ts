// Basic widgets (values, graphs, gauges, inputs, and robot widgets).  Type ids are stable: never rename them.
import type { WidgetDefinition } from '../../dashboard/types';
import { valueWidgets } from './values';
import { graphWidgets } from './graphs';
import { inputWidgets } from './inputs';
import { robotWidgets } from './robot';
import './basic.css';

export const basicWidgets: WidgetDefinition[] = [...valueWidgets, ...graphWidgets, ...inputWidgets, ...robotWidgets] as WidgetDefinition[];
