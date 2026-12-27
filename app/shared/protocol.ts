/**
 * Kinetic wire protocol, version 1.  THE CONTRACT between the robot library (robot/src/com/kinetic, Java)
 * and the desktop app.  docs/protocol.md explains it in prose; the parts in ./protocol/, which this file gathers, are
 * the source of truth for field names.
 *
 * Transport: ONE TCP port on the Robot Controller (default 5810, fallback 5812; like FRC NetworkTables 4).  The robot
 * moves to the fallback port when its port is in use, or when NextFTC's telemetry server (also 5810) is in the robot
 * code; hello.serverPort says which port it bound and why.  The app tries 5810, then 5812, unless the user typed a port.
 *   - HTTP GET  /api/...            JSON / files (see HTTP_ENDPOINTS), CORS "*".
 *   - WebSocket /ws                 JSON text frames, one message object per frame, every object has a "t" field.
 * Robot address on the Control Hub Wi-Fi: 192.168.43.1.
 *
 * Time: every "ts" is ROBOT time in milliseconds since the Kinetic server started (monotonic, double).
 */

export * from './protocol/connection.ts';
export * from './protocol/topics.ts';
export * from './protocol/server.ts';
export * from './protocol/client.ts';
export * from './protocol/diagnostics.ts';
export * from './protocol/autoBuilder.ts';
export * from './protocol/roles.ts';
export * from './protocol/tunables.ts';
export * from './protocol/competition.ts';
export * from './protocol/tuningTests.ts';
export * from './protocol/gamepads.ts';
