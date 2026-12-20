# OpMode host (FS2)

The host runs a team's unmodified OpModes on the laptop the way the Robot Controller app runs them: FIRST's own
`OpModeManagerImpl` and event loop on the desktop SDK, with a simulated clock, the robot's devices from its
configuration, and Kinetic's library for `OpModeControl` and the telemetry topics. The app's "Run in simulator" (FS6)
starts it as its own process.

## Pieces

| Class | What it does |
| --- | --- |
| `HostMain` | The process entry point: options, reports on standard output, commands on standard input. |
| `SimHost` | Boots the simulated Robot Controller and runs its event loop: `runActiveOpMode`, then the event loop, then the clock and the plants (`SimPhysics`, with a sim file). Reports errors and stuck OpModes. |
| `SimClock` | The simulated clock (`SimTime.Driver`): lockstep (headless, repeatable) or real time (interactive, paced). |
| `ConfigBinder` | Builds the hubs and devices from the robot configuration XML, creates the devices the sim file names that it lacks, and answers requests for names it lacks. |
| `KineticLink` | Kinetic's library: the team's own copy when the project has Kinetic installed, else the bundled one. |
| `DesktopWebServer` | The Robot Controller's web server on port 8080, so FTC Dashboard's page is at `http://localhost:8080/dash`. |
| `HostLog` | The robot log: drops the class scan's expected Android warnings and reports team code exceptions. |
| `TimerHold` | Holds Windows' 1 ms timer for the process. |

## Starting it

Class path (Route O, spec §5.2): the Kinetic desktop classes (this host, the desktop SDK, and the configuration reader)
first, then the team's compiled classes, the app's `R.jar`, and the runtime jars. FIRST's class scan walks that class
path without Kinetic's own entries, so the team's OpModes and every library's OpModes and hooks are found
(`@Disabled` ones are skipped, and no static initializer runs during the scan).

```
java -cp <desktop classes>;<TeamCode classes>;<R.jar>;<runtime jars> com.kinetic.desktop.host.HostMain \
  --root <storage folder> --config <robot configuration XML> --assets <assets folder> --values <AARs> \
  [--sim-file <kinetic-sim.json> --motor-catalog <motorCatalog.json>] \
  [--kinetic-lib <Kinetic library classes or jar>] [--mode realtime|lockstep] [--port 5810]
```

With `--sim-file`, one binder (`SimPhysics`) drives the motors, mechanisms, servos, limit switches, and drivetrain on
one battery, stepped by each cycle's simulated time. Devices the sim file names that the configuration lacks are
created first and flagged with the same notice as any created device. Without it, devices hold what the code writes.

`--kinetic-lib` is for a project without Kinetic installed. When the project has Kinetic (its code has
`com.kinetic.ftc.KineticHooks`), the team's own copy starts the core from FIRST's hook scan, and the host never starts
a second one. Other options: `--fallback-port`, `--web-port` (0 for none), `--step-ms`, `--register NAME=CLASS`,
`--run NAME` with `--start-after-ms`, `--stop-after-ms`, and `--exit-when-stopped`, `--topics PREFIX`, `--list`, and
`--verbose`. See `HostMain` for each.

## Reports and commands

Each report is one line on standard output: `@kinetic-host ` and a JSON object with an `event` field.

| Event | Fields |
| --- | --- |
| `ready` | `mode`, `kineticPort`, `teamKinetic`, `webPort`, `scanMs`, `opModes` (name, group, flavor) |
| `state` | `opMode`, `state` (INIT, RUNNING, or STOPPED), `simMs` |
| `control` | `command`, `opMode`, `via` (OpModeControl or host) |
| `notice` | `text` (created devices, configuration warnings, a fallback to real time) |
| `log` | `level`, `tag`, `message`, `stack` (warnings and errors; everything with `--verbose`) |
| `error` | `opMode`, `message`, `stack` (team code threw; the OpMode stops and the run goes on) |
| `globalError` | `text` (FIRST's global error, as the Driver Station shows it) |
| `stuck` | `opMode`, `message`, `stack` (FIRST's stuck-code monitor gave up on an OpMode, where the app would restart; the run ends) |
| `topic` | `name`, `value` (with `--topics`) |
| `stopped` | `reason` (closed, stuck, or error) |

Commands, one per line on standard input: `init NAME`, `start`, `stop`, `list`, and `quit`. INIT, START, and STOP go
through Kinetic's `OpModeControl` when a core runs, as the app's buttons do. Exit codes: 0 done, 2 bad options, 3 the
robot did not boot, 4 an OpMode was stuck, 5 the simulator failed.

## Clock

- **Lockstep**: simulated time moves one step (1 ms) per event loop cycle. The OpMode thread runs to its next yield
  point (`waitForStart`, `opModeIsActive`, `opModeInInit`, `idle`, `sleep`, a linear OpMode's `telemetry.update()`,
  and the iterative loop boundaries) and waits there while the host runs the event loop and the plants, so a run
  repeats exactly. The desktop SDK's `SimTelemetry` makes each `telemetry.update()` exactly one yield; when a library
  such as Kinetic wraps the telemetry and holds a lock around it, that yield is taken at the OpMode's next yield point.
  With a sim file, a step lasts what the OpMode's hub calls since its last yield point cost (`HubCallCost`), at least
  1 ms. An OpMode that runs 250 ms without a yield point gets real time until it yields again, with a notice.
- **Real time**: simulated time is the wall clock. Each OpMode loop is paced by its hub calls' cost (at least 500 µs),
  so a free-running loop does not spin a whole core; a loop with no yield point waits out its hub calls as it makes
  them, as on a robot.

## Stuck OpModes

FIRST's own stuck-code monitor runs as on a robot. When it gives up and would restart the app (`AppUtil.restartApp`),
the host reports the OpMode with its thread's stack and ends the run. A watchdog is the fallback: a cycle longer than
the OpMode's longest `msStuckDetect*` limit, FIRST's 1.1 s wait, and a grace period (1 s by default).

## Tests

`robot/desktop/build.ps1` (or `build.sh`) compiles this folder and runs `host/test` with the desktop SDK's tests. The
build adds `out/host-test` to the code path (the test OpModes) and passes `kinetic.desktop.hostRunCp` and
`kinetic.desktop.kineticLib`, which `HeadlessHostTest` uses to start the host in its own JVM, and
`kinetic.desktop.e2eHost`, which names `MechanismTuningHost`: the host in its own JVM with the lift fixture's
configuration and sim file, Kinetic installed, and a WebSocket to the core, for `MechanismTuningEndToEndTest`.
