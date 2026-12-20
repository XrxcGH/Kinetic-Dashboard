// Widget framework contract.  Every widget file exports a WidgetDefinition; widgets/basic/index.ts and
// widgets/special/index.ts export arrays of them; dashboard/registry.ts merges the arrays.
import type { ComponentType } from 'react';
import type { TopicInfo } from '@shared/protocol';
import type { Capability, ProgramId } from '@shared/program/types';
import type { FileTag } from '@shared/fileTag';

export type WidgetCategory = 'Values' | 'Graphs' | 'Inputs' | 'Robot' | 'Field & Vision' | 'Tuning' | 'Testing';

export interface WidgetProps<C = Record<string, unknown>> {
  id: string;
  /** Widget-specific saved settings (topic names, colors, ranges...).  Saved with the layout. */
  config: C;
  setConfig(patch: Partial<C>): void;
  /** Size of the widget's content area in pixels (excluding its title bar). */
  width: number;
  height: number;
  /** true while the dashboard is in edit (arrange) mode. */
  editing: boolean;
  /**
   * Render throttle chosen by the user in the widget's common settings (ms, default 50).  Widgets that subscribe to
   * fast topics should use useThrottledTopic / useThrottledRobot from dashboard/widgetEnv.tsx, which honor it.
   */
  updatePeriodMs?: number;
  /** false while there is no robot data source (not connected and not replaying).  The host also greys the widget. */
  connected?: boolean;
  /**
   * Opens this widget's settings dialog (the gear in the title bar).  Also available as useOpenSettings() from
   * dashboard/widgetEnv.tsx, which WidgetState uses for its "Choose topic" action.  Undefined outside the dashboard.
   */
  openSettings?(): void;
}

export interface WidgetSettingsProps<C = Record<string, unknown>> {
  config: C;
  setConfig(patch: Partial<C>): void;
}

export interface WidgetDefinition<C = any> {
  /** Unique, stable id saved in layouts, e.g. 'graph'. Never rename. */
  type: string;
  name: string;
  category: WidgetCategory;
  description: string;
  /** Default size in grid cells (1 cell = 64 px, see dashboard/Grid). */
  defaultSize: { w: number; h: number };
  minSize?: { w: number; h: number };
  /** Config for a new widget; `topic` is set when the widget is created by dropping a topic on the grid. */
  defaultConfig(topic?: TopicInfo): C;
  /** Can this widget display `topic`?  Used to suggest widgets when a topic is dropped.  Higher = better fit (0 = no). */
  fit?(topic: TopicInfo): number;
  component: ComponentType<WidgetProps<C>>;
  /** Optional properties editor shown in the widget settings dialog (title and size are handled by the host). */
  settings?: ComponentType<WidgetSettingsProps<C>>;
  /**
   * Optional: absorb another topic dropped onto an existing widget (a graph adds a series, a boolean grid adds a cell).
   * Return the new config, or null when this widget cannot take the topic.
   */
  acceptTopic?(config: C, topic: TopicInfo): C | null;
  /** Padding (px) between the card edge and the widget content. Default 12. Use 0 for edge-to-edge content (camera, field). */
  bodyPadding?: number;
  /** One emoji or symbol shown in the Add Widget gallery. */
  icon?: string;
  /** Optional: topic names this widget shows (used by the topic tree to highlight and by auto-populate to skip). */
  topicsOf?(config: C): string[];
  /** The programs that offer this widget (plan P9); absent = both. */
  programs?: ProgramId[];
  /** What the active platform must provide to offer this widget (plan P21; set in dashboard/registry.ts); absent = nothing. */
  requires?: Capability[];
}

/** Dashboard tab modes used for automatic tab switching (none = never auto-selected). */
export type TabMode = 'none' | 'auto' | 'teleop' | 'testing' | 'disabled';

export interface WidgetInstance {
  id: string;
  type: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  config: Record<string, unknown>;
  /** Render throttle in ms (common widget setting; default 50). */
  updatePeriodMs?: number;
  /** Only for the built-in 'list-layout' container: the widgets stacked inside it (their x/y/w are ignored, h = cells). */
  children?: WidgetInstance[];
}

export interface DashboardTab {
  id: string;
  name: string;
  widgets: WidgetInstance[];
  /** Automatic tab switching: which robot mode selects this tab. */
  mode?: TabMode;
}

/** A layout file.  The tag keys (program, units, platform; shared/fileTag.ts) are present only when the file has them. */
export interface DashboardLayout extends Partial<FileTag> {
  version: 1;
  tabs: DashboardTab[];
}
