// What the app says when it cannot connect to the robot.
import { isLocalHost } from './competitionStatus';
import { portsText } from './portProbe';
import { usbLinkTip, type RobotLink } from './link';

/** Where the app looked: "ws://host:port/ws" for one port, "host (ports 5810 and 5812)" when it tried both. */
function whereText(h: string, ports: number[]) {
  return ports.length === 1 ? `ws://${h}:${ports[0]}/ws` : `${h} (${portsText(ports)})`;
}
/**
 * Why nothing answered.  Over USB: the device and the ports.  On Wi-Fi: `netHint` (robot/link.ts wifiFailureHint: which
 * laptop adapter is on the robot network, or that none is) replaces the question about the robot Wi-Fi when known.
 */
export function unreachableText(h: string, ports: number[], link?: RobotLink | null, netHint?: string | null) {
  const lib = 'The robot also needs the Kinetic robot library in its code (Help: Put Kinetic in your robot code).';
  if (link?.kind === 'usb') return `Cannot reach Kinetic ${usbLinkTip(link)} on ${portsText(ports)}. Is the robot app running? ${lib}`;
  return isLocalHost(h)
    ? `Cannot reach ${whereText(h, ports)}. Is the simulator running on this laptop?`
    : `Cannot reach ${whereText(h, ports)}. ${netHint ?? 'Is the laptop on the robot Wi-Fi and the robot app running?'} ${lib}`;
}
export function noLibraryText(h: string, ports: number[]) {
  return (
    `The Robot Controller app answers at ${h}, but Kinetic does not (${portsText(ports)}), so the robot's code does not include the Kinetic robot library. ` +
    'Add it from Code & Deploy (Install Kinetic), then build and deploy. Plain telemetry, Blocks, and OnBot Java code ' +
    'show telemetry on the Driver Station, not in Kinetic; the Robot Controller console is on the Robot Web Apps page. ' +
    'If competition mode is on, the server stays off on purpose.'
  );
}
