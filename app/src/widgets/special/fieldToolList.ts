// The field's tools in order: which ones this view has, their words, and what each does.
import type { Rotation } from '../../field/fieldView';
import type { FieldProject } from '../../field/projectInfo';
import { clearTrails } from '../../robot/poseTrail';
import { fieldSizeOf, inchesText, type FieldConfig, type ResolvedFieldConfig } from './fieldConfig';
import type { FieldTool } from './fieldFrame';
import type { ToolSpec } from './fieldToolbar';

export interface ToolListInput {
  config: ResolvedFieldConfig;
  setConfig(p: Partial<FieldConfig>): void;
  tool: FieldTool;
  /** Esc also stops the robot now. */
  escStops: boolean;
  setTool(t: FieldTool): void;
  clearMeasure(): void;
  hasMainPose: boolean;
  /** The view has something the legend explains (a route, or a known pose source). */
  hasLegend: boolean;
  project: FieldProject | null;
  /** How many of the project's no-go areas are on, and whether they are for this field's size. */
  enabledKeepOuts: number;
  keepOutsFitHere: boolean;
  hasOverlays: boolean;
  /** Without the view tools (Rotate and Mirror). */
  compact: boolean | undefined;
  zeroHere(): Promise<void>;
  openOverlays(): void;
  /** Undefined leaves out Export PNG. */
  exportPng: (() => void) | undefined;
}

export function fieldToolList({ config, setConfig, tool, escStops, setTool, clearMeasure, hasMainPose, hasLegend, project, enabledKeepOuts, keepOutsFitHere, hasOverlays, compact, zeroHere, openOverlays, exportPng }: ToolListInput): ToolSpec[] {
  const tools: ToolSpec[] = [
    {
      key: 'measure',
      icon: 'ruler',
      label: 'Measure',
      title: `Measure: click two points for the distance (inches) and angle; ${escStops ? 'click Measure again to end it, because Esc stops the robot' : 'Esc stops'}`,
      pressed: tool === 'measure',
      onClick: () => {
        setTool(tool === 'measure' ? 'none' : 'measure');
        clearMeasure();
      },
    },
    {
      key: 'marker',
      icon: 'flag',
      label: 'Marker',
      title: 'Markers: click the field to drop a labeled marker; click a marker to remove it',
      pressed: tool === 'marker',
      onClick: () => setTool(tool === 'marker' ? 'none' : 'marker'),
    },
    { key: 'trail', icon: 'eraser', label: 'Clear trail', title: 'Clear the trail of every robot', onClick: () => clearTrails() },
    {
      key: 'zero',
      icon: 'crosshair',
      label: 'Zero here',
      title: "Remember the robot's pose now; the readout shows how far it is from here (drift check)",
      disabled: !hasMainPose,
      onClick: () => void zeroHere(),
    },
  ];
  if (config.reference) tools.push({ key: 'clearRef', icon: 'x', label: 'Clear ref', title: 'Forget the reference point', onClick: () => setConfig({ reference: null }) });
  if (hasLegend) {
    tools.push({
      key: 'legend',
      icon: 'sort',
      label: 'Legend',
      title: 'Show or hide the legend: route step shapes and the pose source (hidden on very small fields)',
      ariaLabel: 'Legend',
      pressed: config.showLegend,
      checkable: true,
      onClick: () => setConfig({ showLegend: !config.showLegend }),
    });
  }
  if (enabledKeepOuts > 0 && project) {
    tools.push({
      key: 'keepOuts',
      icon: 'nogo',
      label: 'No-go areas',
      title: keepOutsFitHere
        ? `Show or hide the no-go areas from ${project.label}: hatched and named where the robot must not drive`
        : `The no-go areas from ${project.label} are for a ${inchesText(project.fieldSizeIn)} in field; this field is ${inchesText(fieldSizeOf(config))} in`,
      ariaLabel: 'No-go areas',
      pressed: config.showKeepOuts,
      checkable: true,
      onClick: () => setConfig({ showKeepOuts: !config.showKeepOuts }),
    });
  }
  if (hasOverlays) {
    tools.push({
      key: 'layers',
      icon: 'sliders',
      label: 'Overlays',
      title: 'Overlays: show or hide each drawing the robot code sends for the field, such as an FTC Dashboard field overlay',
      onClick: openOverlays,
    });
  }
  if (exportPng)
    tools.push({
      key: 'export',
      icon: 'download',
      label: 'Export PNG',
      title: 'Export PNG: this field and its route as an image to print or share (the first time, choose the options)',
      onClick: exportPng,
    });
  if (!compact) {
    tools.push({
      key: 'rotate',
      icon: 'rotate',
      label: 'Rotate',
      note: `now ${config.rotation}°`,
      title: `Rotate the view 90° (now ${config.rotation}°)`,
      ariaLabel: `Rotate (now ${config.rotation}°)`,
      onClick: () => setConfig({ rotation: (((config.rotation + 90) % 360) as Rotation) }),
    });
    tools.push({
      key: 'mirror',
      icon: 'mirror',
      label: 'Mirror',
      title: 'Mirror the view left/right',
      pressed: config.mirror,
      checkable: true,
      onClick: () => setConfig({ mirror: !config.mirror }),
    });
  }
  return tools;
}
