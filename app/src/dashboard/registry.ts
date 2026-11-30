import type { WidgetDefinition } from './types';
import { basicWidgets } from '../widgets/basic';
import { specialWidgets } from '../widgets/special';

export const allWidgets: WidgetDefinition[] = [...basicWidgets, ...specialWidgets];

export function widgetDef(type: string): WidgetDefinition | undefined {
  return allWidgets.find((w) => w.type === type);
}
