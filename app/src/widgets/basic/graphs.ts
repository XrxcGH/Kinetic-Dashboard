// The graph, gauge, bar, voltage, battery, and encoder widgets, in gallery order.
import { battery } from './BatteryWidget';
import { encoder } from './EncoderWidget';
import { gauge } from './GaugeWidget';
import { graph } from './GraphWidget';
import { gyro } from './GyroWidget';
import { numberBar, voltage } from './NumberBarWidget';

export const graphWidgets = [graph, gauge, gyro, numberBar, voltage, battery, encoder];
