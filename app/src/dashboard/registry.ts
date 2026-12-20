import type { WidgetDefinition } from './types';
import { basicWidgets } from '../widgets/basic';
import { specialWidgets } from '../widgets/special';
import { FTC_RC_CAPABILITIES, listedFor, type Capability, type ProgramId } from '@shared/program/types';

/**
 * What each widget needs from the platform (plan P21), by widget type, kept here so the widget files stay as they are.
 * A widget not listed needs nothing.  The FTC Robot Controller has every capability below, so FTC offers every widget.
 */
export const WIDGET_REQUIRES: Readonly<Record<string, Capability[]>> = {
  'opmode-control': ['opModeControl'],
};

function withRequires(w: WidgetDefinition): WidgetDefinition {
  const requires = WIDGET_REQUIRES[w.type];
  return requires ? { ...w, requires } : w;
}

export const allWidgets: WidgetDefinition[] = [...basicWidgets, ...specialWidgets].map(withRequires);

export function widgetDef(type: string): WidgetDefinition | undefined {
  return allWidgets.find((w) => w.type === type);
}

/**
 * The widgets a program and platform offer (plan P9 and P21).  The widget catalog does not filter yet (the program
 * store, plan S2, wires it); on FTC with the FTC Robot Controller it is every widget.
 */
export function widgetsFor(program: ProgramId = 'ftc', have: readonly Capability[] = FTC_RC_CAPABILITIES): WidgetDefinition[] {
  return listedFor(allWidgets, program, have);
}
