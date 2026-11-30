# Protocol

This page is for people extending Kinetic. The exact message fields are defined in [`app/shared/protocol.ts`](../app/shared/protocol.ts), the single source of truth for both sides.

## Transport

The robot library opens **one TCP port, 5810**, on the Robot Controller (the same port number as FRC's NetworkTables 4):

| Path | What |
|---|---|
| `ws://<robot>:5810/ws` | WebSocket. JSON text frames, one message per frame; every message has a `t` field (its type). |
| `GET /` | A small page that says Kinetic is running. |
| `GET /api/info` | The `hello` message as JSON. |
| `GET /api/build` | Build information of the deployed code (commit, branch, uncommitted changes, time, user, computer). |
| `GET /api/source.zip` | The source code packed into the app at build time by `kinetic.gradle`. |
| `GET /api/tunables`, `/api/topics` | Snapshots as JSON (for scripts). |
| `GET /api/layout` | A dashboard layout stored on the robot. |
| `GET /api/logs/robot` | The end of the Robot Controller log. |
| `GET /camera/limelight` | The Limelight's MJPEG stream, passed through. |

The library also forwards TCP ports **5800** and **5801** to the Limelight (`172.29.0.1`), so its web UI opens from the laptop.

Every HTTP answer allows cross-origin requests.

## Time

`ts` fields are the robot's clock in milliseconds since the Kinetic server started. The app estimates the offset to its own clock, so graphs and the match timer use robot time.

## Robot to app

On connect the robot sends, in order: `hello`, `opmodes`, `opmodeState`, `topics`, `values` (everything), `tunables`, `devices`, `telemetry`, and `gamepadStatus`. After that:

| Message | When |
|---|---|
| `values` | Up to 50 times a second, only the topics that changed. Numbers that changed more than once in between come with every sample (`h`), so graphs see loop-rate data. |
| `announce` / `unannounce` | A topic appears or disappears. |
| `telemetry` | Each `telemetry.update()` (at most about 25 per second). |
| `opmodeState` | INIT, RUNNING, or STOPPED. |
| `tunable` | One constant changed (by any laptop or by the robot). |
| `log` | A log line; `src: "notify"` is a notification, `src: "selectTab"` switches the dashboard tab. |
| `devices`, `gamepadStatus`, `result`, `pong` | Device list, laptop-gamepad state, command answers, latency. |

## App to robot

| Message | Does |
|---|---|
| `set` | Sets a writable topic (number, toggle, text, chooser, button). |
| `tune`, `tuneSave`, `tuneRevert` | Changes a constant; saves on the robot; reverts to the code's value. |
| `opmode` | `init` (with a name), `start`, or `stop`. |
| `gamepad` | Laptop gamepad state for slot 1 or 2, sent 20 to 50 times a second. The robot stops using it 500 ms after the last message. |
| `hwMonitor`, `hwSet` | Live device readings; commands for the device tester OpMode only. |
| `layoutPut` | Stores a dashboard layout on the robot. |
| `ping`, `sync` | Latency; resend everything. |

Commands that carry `req` get a `result` message with the same number (`ok`, and `error` text when it failed).
