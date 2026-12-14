// The title bar's center text and the window title (TITLEBAR-SPEC section 3.4).  Pure: `node --test` loads it.
//   center          Kinetic │ <page> · <layout (Dashboard only)> · <robot>
//   document.title  "<page>[ · <layout>] — Kinetic", never truncated and never with the robot (the taskbar and
//                   Alt+Tab show it)

/** The app name: the first center segment, never ellipsized. */
export const APP_NAME = 'Kinetic';

/** What the robot segment needs from the robot store. */
export interface RobotContext {
  status: string; // 'connected' | 'connecting' | 'reconnecting' | 'disconnected'
  source: string; // 'live' | 'replay'
  name?: string | null;
  sim?: boolean;
}

/**
 * The robot segment: the robot's name plus " (simulator)" for the simulator, "Replaying a recording" while a recording
 * replays, and nothing while not connected.
 */
export function robotSegment(r: RobotContext): string | null {
  if (r.source === 'replay') return 'Replaying a recording';
  if (r.status !== 'connected') return null;
  const name = (r.name ?? '').trim() || 'Robot';
  return r.sim ? `${name} (simulator)` : name;
}

/** The center segments in order: "Kinetic", the page, the layout (only when given), and the robot (when given). */
export function centerSegments(page: string, layout?: string | null, robot?: string | null): string[] {
  const out = [APP_NAME];
  if (page.trim()) out.push(page.trim());
  if (layout && layout.trim()) out.push(layout.trim());
  if (robot && robot.trim()) out.push(robot.trim());
  return out;
}

/** The window title: "Dashboard · Match day — Kinetic"; "Logs & Recordings — Kinetic" off the Dashboard. */
export function documentTitle(page: string, layout?: string | null): string {
  const p = page.trim();
  const l = (layout ?? '').trim();
  if (!p) return APP_NAME;
  return `${l ? `${p} · ${l}` : p} — ${APP_NAME}`;
}
