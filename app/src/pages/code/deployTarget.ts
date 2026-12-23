// Code & Deploy, Deploy tab (DeployTab.tsx): the note under "How is the robot connected?" when the saved choice does not
// match what this laptop sees (Q10c, 2026-12-21: say so and offer the other choice; never switch or deploy by itself).
// Pure, with no imports, so node tests load it directly.

export interface DeployTargetInput {
  /** The saved choice (app setting deployTarget). */
  saved: 'wifi' | 'usb';
  /** adb lists a USB device that is ready; null before the first list. */
  usbReady: boolean | null;
  /** How the app's own link reaches the robot now: 'wifi', 'usb', or null when not connected to a robot. */
  link: 'wifi' | 'usb' | null;
  /** The app is connected to a simulator. */
  sim: boolean;
}

/** The note to show: none, "use Wi-Fi" (with its button), or the simulator reminder. */
export type DeployTargetNote = { kind: 'none' } | { kind: 'useWifi'; text: string } | { kind: 'sim'; text: string };

export const DEPLOY_SIM_TEXT = 'Deploy installs on a real Control Hub, not the simulator.';
export const DEPLOY_USE_WIFI_TEXT = 'No USB device found. The robot is connected over Wi-Fi.';

export function suggestDeployTarget({ saved, usbReady, link, sim }: DeployTargetInput): DeployTargetNote {
  if (sim) return { kind: 'sim', text: DEPLOY_SIM_TEXT };
  if (saved === 'usb' && usbReady === false && link === 'wifi') return { kind: 'useWifi', text: DEPLOY_USE_WIFI_TEXT };
  return { kind: 'none' };
}

/** How often the USB list is read again while the USB choice is shown and the window is visible (ms). */
export const USB_POLL_MS = 3000;
