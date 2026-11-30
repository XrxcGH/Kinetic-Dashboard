// The app's pages (left navigation).  Order = navigation order.
import type { ComponentType } from 'react';
import DashboardPage from './DashboardPage';
import DriverPage from './DriverPage';
import TunablesPage from './TunablesPage';
import TestDayPage from './TestDayPage';
import ShooterPage from './ShooterPage';
import AutosPage from './AutosPage';
import HardwarePage from './HardwarePage';
import CodePage from './CodePage';
import IntegrationsPage from './IntegrationsPage';
import LogsPage from './LogsPage';
import DocsPage from './DocsPage';
import SettingsPage from './SettingsPage';

export interface PageDef {
  id: string;
  label: string;
  /** Single emoji / symbol used as the nav icon. */
  icon: string;
  section: 'Robot' | 'Tune' | 'Code' | 'Help';
  component: ComponentType;
  /** One-line description shown as the nav tooltip. */
  hint: string;
}

export const pages: PageDef[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '▦', section: 'Robot', component: DashboardPage, hint: 'Your widget tabs (like Elastic): drag topics onto the grid' },
  { id: 'driver', label: 'Drive Station', icon: '▶', section: 'Robot', component: DriverPage, hint: 'Choose, INIT, start and stop OpModes; telemetry; laptop gamepad' },
  { id: 'testday', label: 'Test Day', icon: '☑', section: 'Robot', component: TestDayPage, hint: 'Run a markdown checklist (docs/TEST_DAY.md) with live values and notes' },
  { id: 'hardware', label: 'Hardware', icon: '⚙', section: 'Robot', component: HardwarePage, hint: 'Configured devices, name check, live readings, device tester' },
  { id: 'tunables', label: 'Tunables', icon: '⚖', section: 'Tune', component: TunablesPage, hint: 'Edit constants live, save on the robot, write them back into the code' },
  { id: 'shooter', label: 'Shooter & Vision', icon: '◎', section: 'Tune', component: ShooterPage, hint: 'Limelight view, shot table builder, flywheel tuning, trajectory' },
  { id: 'autos', label: 'Autos & Field', icon: '⌖', section: 'Tune', component: AutosPage, hint: 'Pick and run autos, watch the robot on the field' },
  { id: 'code', label: 'Code & Deploy', icon: '⇪', section: 'Code', component: CodePage, hint: 'Get code (GitHub, folder, robot), build, deploy over Wi-Fi or USB' },
  { id: 'integrations', label: 'Robot Web Apps', icon: '⧉', section: 'Code', component: IntegrationsPage, hint: 'RC console, Pedro tuner, Limelight UI, Android Studio, VS Code' },
  { id: 'logs', label: 'Logs & Recordings', icon: '☰', section: 'Code', component: LogsPage, hint: 'Robot log, Kinetic messages, record and replay sessions' },
  { id: 'docs', label: 'Help', icon: '?', section: 'Help', component: DocsPage, hint: 'How to use Kinetic' },
  { id: 'settings', label: 'Settings', icon: '⚑', section: 'Help', component: SettingsPage, hint: 'Connection, layouts, app settings' },
];
