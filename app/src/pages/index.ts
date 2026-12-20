// The app's pages (left navigation).  Order = navigation order.
//
// Optional pages (`optional: true`) are listed only when they apply to the robot: Shooter & Vision shows when the
// robot (or the last one this laptop connected to) has a camera, vision topics, a shot table, or a flywheel.  The
// navigation reads the list from useNavPages(); a per-page Automatic / Always / Never choice is stored with
// setPageVisibility() (for Settings > Appearance).  `pages` stays the full list, so navigate() reaches every page.
import { useMemo, useSyncExternalStore, type ComponentType } from 'react';
import DashboardPage from './DashboardPage';
import DriverPage from './DriverPage';
import ControllersPage from './ControllersPage';
import TunablesPage from './TunablesPage';
import MechanismsPage from './MechanismsPage';
import TestDayPage from './TestDayPage';
import PracticePage from './PracticePage';
import ShooterPage from './ShooterPage';
import { useShooterPageRelevant } from './shooter/shooterSources';
import VisionPage from './VisionPage';
import { useVisionPageRelevant } from './vision/visionSources';
import AutosPage from './AutosPage';
import AutoBuilderPage from '../autobuilder/AutoBuilderPage';
import DriveTuningPage from './DriveTuningPage';
import Field3dPage from './Field3dPage';
import HardwarePage from './HardwarePage';
import CodePage from './CodePage';
import EditorPage from './EditorPage';
import IntegrationsPage from './IntegrationsPage';
import LogsPage from './LogsPage';
import DocsPage from './DocsPage';
import SettingsPage from './SettingsPage';
import { readJSON } from '../lib/storage';
import { listedFor, type Capability, type ProgramId } from '@shared/program/types';

export interface PageDef {
  id: string;
  label: string;
  /** Text fallback for the nav icon; shell/NavIcons.tsx draws the real (SVG) icons by page id. */
  icon: string;
  section: 'Robot' | 'Tune' | 'Code' | 'Help';
  component: ComponentType;
  /** One-line description shown as the nav tooltip. */
  hint: string;
  /** Listed only when it applies to the robot (or the user chose Always); see useNavPages. */
  optional?: boolean;
  /** The programs that list this page (plan P9); absent = both. Nothing filters on it before the program store (S2). */
  programs?: ProgramId[];
  /** What the active platform must provide to list this page (plan P21); absent = nothing. Filtered from S2 on. */
  requires?: Capability[];
}

export const pages: PageDef[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '▦', section: 'Robot', component: DashboardPage, hint: 'Tabs of live widgets: drag robot values onto the grid, then move and resize them' },
  { id: 'driver', label: 'Drive Station', icon: '▶', section: 'Robot', component: DriverPage, hint: 'Choose an OpMode, then INIT, START, and STOP it; see its telemetry and drive with a laptop gamepad' },
  { id: 'controllers', label: 'Controllers', icon: '◎', section: 'Robot', component: ControllersPage, hint: 'Test controllers and label what each button does' },
  { id: 'testday', label: 'Test Day', icon: '☑', section: 'Robot', component: TestDayPage, hint: 'Run a Markdown checklist (docs/TEST_DAY.md) with live values and notes' },
  { id: 'practice', label: 'Practice Match', icon: '⏱', section: 'Robot', component: PracticePage, hint: 'A solo practice match: the match clock, scoring from your season rules, ranking point progress, and an event list' },
  { id: 'hardware', label: 'Hardware', icon: '⚙', section: 'Robot', component: HardwarePage, hint: 'Robot health (hubs and loop time), configured devices, name check, live readings, and the Device Tester' },
  { id: 'tunables', label: 'Tunables', icon: '⚖', section: 'Tune', component: TunablesPage, hint: 'Try constants live, keep them on the robot, and write them back into your code' },
  { id: 'mechanisms', label: 'Mechanisms', icon: '⇕', section: 'Tune', component: MechanismsPage, hint: 'Set up, check, and tune a lift, arm, turret, flywheel, roller, or servo, step by step' },
  {
    id: 'shooter',
    label: 'Shooter & Vision',
    icon: '◎',
    section: 'Tune',
    component: ShooterPage,
    hint: 'Camera and aim readout, shot table, and flywheel tuning (listed when the robot has them)',
    optional: true,
  },
  {
    id: 'vision',
    label: 'Vision',
    icon: '◉',
    section: 'Tune',
    component: VisionPage,
    hint: 'Cameras, Limelight pipelines, detections, and vision health (listed when the robot has a camera or vision)',
    optional: true,
  },
  { id: 'autos', label: 'Autos & Field', icon: '⌖', section: 'Tune', component: AutosPage, hint: 'Pick a route, run the auto, and watch the robot on the field' },
  { id: 'autobuilder', label: 'Auto Builder', icon: '⤳', section: 'Tune', component: AutoBuilderPage, hint: 'Draw paths on the field and chain them into autos; send them to the robot without a redeploy' },
  { id: 'drivetuning', label: 'Drive Tuning', icon: '⇄', section: 'Tune', component: DriveTuningPage, hint: 'Measure your drivetrain and tune its constants step by step, for any drive library' },
  { id: 'field3d', label: '3D Field', icon: '◇', section: 'Tune', component: Field3dPage, hint: 'The robot, its routes, and the field in 3D, live or from a recording, with camera views and layers' },
  { id: 'editor', label: 'Code Editor', icon: '⌨', section: 'Code', component: EditorPage, hint: 'Edit the project code in Kinetic: Java with suggestions and error checks, Markdown documents, and images' },
  { id: 'code', label: 'Code & Deploy', icon: '⇪', section: 'Code', component: CodePage, hint: 'Get code (GitHub, folder, or robot), build, and deploy over Wi-Fi or USB' },
  { id: 'integrations', label: 'Robot Web Apps', icon: '⧉', section: 'Code', component: IntegrationsPage, hint: 'The Robot Controller console, the web tools your robot code includes, and your editors' },
  { id: 'logs', label: 'Logs & Recordings', icon: '☰', section: 'Code', component: LogsPage, hint: 'Robot log, Kinetic messages, and session recording and replay' },
  { id: 'docs', label: 'Help', icon: '?', section: 'Help', component: DocsPage, hint: 'How to use Kinetic' },
  { id: 'settings', label: 'Settings', icon: '⚑', section: 'Help', component: SettingsPage, hint: 'Robot address, appearance and theme colors, layouts, project folder, and shortcuts' },
];

/**
 * The pages a program and platform list (plan P9 and P21): those whose `programs` include `program` and whose
 * `requires` the platform's capabilities meet.  Not used by the navigation yet (the program store, plan S2, wires it);
 * every 1.x page has neither field, so FTC lists every page.
 */
export function pagesFor(program: ProgramId, have: readonly Capability[], list: readonly PageDef[] = pages): PageDef[] {
  return listedFor(list, program, have);
}

// ------------------------------------------------------------------------------------------------ page visibility

/** auto = listed when it applies to the robot; show = always; hide = never (optional pages only). */
export type PageVisibility = 'auto' | 'show' | 'hide';

const VIS_KEY = 'kinetic.pageVisibility';
let visibility: Record<string, PageVisibility> = (() => {
  const v = readJSON<unknown>(VIS_KEY, {});
  return v && typeof v === 'object' ? (v as Record<string, PageVisibility>) : {};
})();
const visListeners = new Set<() => void>();
function subscribeVisibility(l: () => void) {
  visListeners.add(l);
  return () => {
    visListeners.delete(l);
  };
}

/** The pages a user can show or hide (for a Settings control). */
export const optionalPages = (): PageDef[] => pages.filter((p) => p.optional);

export function setPageVisibility(id: string, v: PageVisibility) {
  visibility = { ...visibility, [id]: v };
  if (v === 'auto') delete visibility[id];
  try {
    localStorage.setItem(VIS_KEY, JSON.stringify(visibility));
  } catch {
    /* private mode */
  }
  visListeners.forEach((l) => l());
}

export function usePageVisibility(id: string): PageVisibility {
  return useSyncExternalStore(subscribeVisibility, () => visibility[id] ?? 'auto');
}

/**
 * Whether each optional page applies to the robot, by page id: Shooter & Vision (a camera, vision, a shot table, or a
 * flywheel) and Vision (a vision-role topic or a camera).  An optional page without an entry is always listed.  Each
 * hook runs on every render, in this order.
 */
const RELEVANCE: Record<string, () => boolean> = {
  shooter: useShooterPageRelevant,
  vision: useVisionPageRelevant,
};
const RELEVANCE_IDS = Object.keys(RELEVANCE);

/**
 * The pages to list in the navigation, in order.  An optional page is listed when it applies to the robot (or its
 * visibility is "show"), and always while it is the page on screen (`activeId`), so the current page never vanishes.
 */
export function useNavPages(activeId?: string): PageDef[] {
  const vis = useSyncExternalStore(subscribeVisibility, () => visibility);
  // a fixed list of hooks, called in the same order on every render
  const relevant = RELEVANCE_IDS.map((id) => (RELEVANCE[id]() ? '1' : '0')).join('');
  return useMemo(
    () =>
      pages.filter((p) => {
        if (!p.optional || p.id === activeId) return true;
        const v = vis[p.id] ?? 'auto';
        if (v !== 'auto') return v === 'show';
        const at = RELEVANCE_IDS.indexOf(p.id);
        return at < 0 ? true : relevant[at] === '1';
      }),
    [vis, relevant, activeId],
  );
}
