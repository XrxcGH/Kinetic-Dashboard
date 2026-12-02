# Kinetic: design notes

What Kinetic is made of, the decisions behind it, and what has and has not been proven. The user guide is in [`docs/`](docs/README.md).

## Shape

```
laptop (Kinetic app, Electron)                     Robot Controller (Control Hub, SDK 12)
┌────────────────────────────────────┐            ┌─────────────────────────────────────────────┐
│ renderer: React pages + widgets     │  WebSocket │ com.kinetic.core   server on port 5810      │
│   robot/store.ts  (one socket)      │ ◄────────► │   topics, tunables, logs, OpModes, devices  │
│   robot/history.ts (graph samples)  │   JSON     │ com.kinetic.ftc    SDK glue (hooks,         │
│ main: git, Gradle, adb, files       │   HTTP     │   telemetry wrapper, OpMode control,        │
│   (IPC, shared/ipc.ts)              │            │   gamepad copy, Limelight forwarding)       │
└────────────────────────────────────┘            │ team code: Kinetic.put / pose / chooser ... │
                                                   └─────────────────────────────────────────────┘
```

The contract between the two halves is one file, [`app/shared/protocol.ts`](app/shared/protocol.ts). The Java side mirrors it by hand.

## Decisions

| Decision | Why |
|---|---|
| One port (5810), HTTP and WebSocket, hand-written server in plain Java | No dependency for the team to add; the same core runs in the laptop simulator and in unit tests. Java 8 language level and Android API 24 only, so it builds in any FTC project. |
| Telemetry captured by wrapping `opMode.telemetry` before INIT | Every OpMode's telemetry becomes live topics with zero code changes. The SDK only casts telemetry after an `instanceof TelemetryInternal` check (verified with `javap`), so a wrapper that implements both interfaces and delegates everything is safe. |
| Tunables are `public static` fields, not a new API | It is what FTC Dashboard and Panels already use; teams keep one constants class. `static final` primitives are inlined by javac and cannot be tuned, so Kinetic lists them as read-only and says why. |
| Write-back edits only the initializer text | Tuned values go back into the `.java` file without touching comments, formatting, or line endings, and the change is shown before it is written. |
| Field drawings are generated from the robot code | The BIOBUZZ field in the app comes from the team's own `FieldModel` (the numbers the route planner uses), so the picture cannot disagree with the robot. |
| The Driver Station stays in charge | Kinetic never disables the DS, a real DS gamepad overrides the laptop gamepad, the laptop gamepad lets go 0.5 s after the last message, and the device tester's motor commands stop after 1 s without a refresh. |
| Code from the robot | `kinetic.gradle` packs the source and the git commit into the APK, so a laptop can see and download exactly what is deployed. |
| Visual identity | Kinetic's own look in the Iris purple family: an Ink (dark, default) and a Paper (light) theme, an optional team color for widget title bars, the tab strip, and primary buttons, Archivo, Inter, and Spline Sans Mono (bundled, the robot Wi-Fi has no internet), rounded cards (12 px by default, 0 to 20 px in Settings) with purple title bars and soft shadows, short animations that follow the system's reduce motion setting, and WCAG AA contrast measured in both themes. Concepts borrowed from FRC's Elastic (cards, drag and resize from any edge, tabs per match phase, layouts on the robot, a status bar) use FTC terms throughout. |
| Dashboard interaction | The layout is unlocked by default: cards move by the title bar and resize from all four edges and corners, with a snapping preview that turns red where a card cannot go. **Lock layout** (L) freezes the arrangement but keeps controls working, so a student can learn by doing and undo (Ctrl+Z) any layout change. |

## Verified

| What | How |
|---|---|
| The robot library compiles against the FTC SDK 12.0 jars and android-34 | `javac -source 8 -target 8`; the team project's `:TeamCode:assembleDebug` succeeds with it (AGP 8.13, Gradle 9.1, JDK 17). |
| The APK carries `kinetic/build.json` and `kinetic/source.zip` | Listed inside the built APK. |
| The team's 1,135 unit tests pass with the integration | `:TeamCode:testDebugUnitTest`. |
| Robot core: JSON, WebSocket framing, tunables of every type, batching, the end-to-end message flow | 22 JUnit tests (`robot/test/run-tests.ps1`). |
| App: Java source rewriting, zip handling, tool detection helpers | 25 Node tests (`npm test`). |
| The whole app against the simulator | Drive Station (INIT, START, STOP, telemetry, laptop gamepad), dashboard tabs and automatic tab switching, tunables, Limelight view, field, hardware name check, recording and replay, Test Day with the real `TEST_DAY.md`, Code & Deploy against the real project. |
| Packaging | `npm run dist` builds the NSIS installer (the only Windows build) and `latest.yml`; the packaged app starts. |
| Auto-update | An installed 1.0.0 finds, downloads, and offers a 1.0.1 served from a local update feed (`KINETIC_UPDATE_URL`). |

## Not verified yet (needs a Control Hub)

- The order and timing of the SDK's OpMode callbacks, and that the Driver Station follows INIT, START, and STOP sent from the laptop.
- The laptop gamepad racing the Driver Station's own gamepad updates.
- Ports 5800 and 5801 binding on the hub, and the Limelight stream through `/camera/limelight`.
- `adb` install and app restart over Wi-Fi against a real hub, and the Build & Deploy commit check.
- Loop-time cost on the hub with the hardware monitor on.

Check these first on the robot; the Driver Station's STOP covers every case while doing it.
