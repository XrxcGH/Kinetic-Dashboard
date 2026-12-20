/**
 * The FTC Robot Controller platform's constants in one place (FRC-SPEC §3.1 `PlatformProfile`; item 12 plan P3): the
 * Kinetic server ports, the robot addresses and robot-name pattern, and the REV hub power limits and Robot health
 * defaults that used to be scattered over `shared/protocol.ts`, `src/robot/selectors.ts`,
 * `src/pages/settings/NetworkTab.tsx`, and `src/robot/powerLimits.ts`. Those modules keep
 * their old export names and read the values from here, so nothing changes for FTC (the program-constants test pins
 * every value).
 *
 * Game-side values (rules, robot size, battery thresholds, no-season timing) are in `shared/program/ftc.ts`.
 *
 * Pure data: no imports, no DOM.
 */

/** The platform id (`PlatformId` in FRC-SPEC §3.1). */
export const FTC_RC_PLATFORM_ID = 'ftc-rc';

/** The Kinetic server's port and the port it falls back to (like FRC NetworkTables 4). */
export const FTC_RC_PORTS = { default: 5810, fallback: 5812 } as const;

/** The robot's address on the Control Hub Wi-Fi. */
export const FTC_RC_DEFAULT_HOST = '192.168.43.1';

/** The common robot addresses: `label` and `hint` for Settings, `menuLabel` for the connection bar's menu. */
export const FTC_RC_ADDRESS_PRESETS = [
  { id: 'hub', addr: '192.168.43.1', label: 'Control Hub', hint: 'Robot Wi-Fi', menuLabel: 'Control Hub Wi-Fi' },
  { id: 'phone', addr: '192.168.49.1', label: 'Phone Robot Controller', hint: 'Wi-Fi Direct', menuLabel: 'Phone Robot Controller (Wi-Fi Direct)' },
  { id: 'sim', addr: 'localhost', label: 'Simulator', hint: 'On this laptop', menuLabel: 'Simulator on this laptop' },
];

/** A robot named the FTC way ("12345-RC"): the digits are the team number, which Settings offers to fill in. */
export const FTC_RC_ROBOT_NAME_TEAM = /^(\d{1,6})-RC$/;

/** REV hub power limits (sources in `src/robot/powerLimits.ts`, which exports them under their old names). */
export const FTC_RC_POWER = {
  /** A hub input at or below this many volts while code runs is a brownout sign. */
  brownoutV: 9,
  /** The lowest input voltage a REV hub is rated for. */
  hubMinInputV: 8,
  /** Below this many volts the hub LED blinks orange. */
  hubLedOrangeV: 7,
  /** Two hubs on one battery that differ by more than this at rest point at a plug or cable. */
  hubGapV: 0.5,
  /** The full scale of a motor current bar, in amps (REV's continuous motor port rating). */
  motorBarMaxA: 10,
  /** The hub firmware the SDK itself warns below. */
  hubFirmwareFloor: '1.8.2',
  /** A hub reading at or below this many volts means no battery (USB power only), not a brownout. */
  noBatteryV: 0.5,
} as const;

/**
 * Robot health defaults: the 8 A motor current marker and the Device Tester's 8 A current limit (Kinetic's proposal,
 * below REV's 10 A continuous motor port rating), and hub-only readings while a hub card is visible.
 */
export const FTC_RC_DIAG_DEFAULTS = { motorWarnAmps: 8, testerLimitAmps: 8, autoHubSampling: true } as const;
