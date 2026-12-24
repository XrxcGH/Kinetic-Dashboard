# Kinetic: design notes

What Kinetic is made of, the decisions behind it, and what has and has not been proven. The user guide is in [`docs/`](docs/README.md).

## Shape

```
laptop (Kinetic app, Electron)                     Robot Controller (Control Hub, SDK 12)
┌────────────────────────────────────┐            ┌─────────────────────────────────────────────┐
│ renderer: React pages + widgets    │  WebSocket │ com.kinetic.core   server on port 5810      │
│   robot/store.ts  (one socket)     │ ◄────────► │   topics, tunables, logs, OpModes, devices  │
│   robot/history.ts (graph samples) │   JSON     │ com.kinetic.ftc    SDK glue (hooks,         │
│ main: git, Gradle, adb, files      │   HTTP     │   telemetry wrapper, OpMode control,        │
│   (IPC, shared/ipc.ts)             │            │   gamepad copy, Limelight forwarding)       │
└────────────────────────────────────┘            │ com.kinetic.adapt  library adapters (Pedro, │
                                                  │   Road Runner, Pinpoint, OTOS, Limelight)   │
                                                  │ com.kinetic.auto   Auto Builder runner      │
                                                  │ team code: Kinetic.put / pose / chooser ... │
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
| Field drawings are built in | The BIOBUZZ 2026-27 drawing was measured once from the official field CAD (dimensions only; the CAD is not distributed) and ships with the app. Kinetic never reads a team's field constants: the poses the robot code sends place the robot on the drawing, and **Plain tiles** covers any other field. |
| The Driver Station stays in charge | Kinetic never disables the DS, a real DS gamepad overrides the laptop gamepad, the laptop gamepad lets go 0.5 s after the last message (with a robot library older than 1.9.14, not when the Kinetic server itself stops, as in competition mode), and the Device Tester's motor commands stop after 1 s without a refresh. |
| Code from the robot | `kinetic.gradle` packs the source and the Git commit into the APK, so a laptop can see and download exactly what is deployed. |
| Visual identity | Kinetic's own look in the Iris purple family: an Ink (dark, default) and a Paper (light) mode, a theme (nine presets, or a custom primary and accent) for widget title bars, the tab strip, and primary buttons, Archivo, Inter, and Spline Sans Mono (bundled, the robot Wi-Fi has no internet), rounded cards (12 px by default, 0 to 20 px in Settings) with purple title bars and soft shadows, short animations that follow the system's reduce motion setting, and WCAG AA contrast measured in both modes. Concepts borrowed from FRC's Elastic (cards, drag and resize from any edge, tabs per match phase, layouts on the robot, a status bar) use FTC terms throughout. |
| Dashboard interaction | The layout is unlocked by default: cards move by the title bar and resize from all four edges and corners, with a snapping preview that turns red where a card cannot go. **Lock layout** (L) freezes the arrangement but keeps controls working, so a student can learn by doing and undo (Ctrl+Z) any layout change. |
| Default tabs find data by role | The default Setup, Autonomous, TeleOp, and Testing tabs are the same for every robot: each card names the kind of data it needs (a role such as `batteryVolts`), not a topic. It takes the user's choice, then a topic with the role, then the older names in `ROLE_FALLBACK_NAMES`, then a narrow name guess or the main pose (marked **Found automatically**), so any team's code works without renaming. A card that finds nothing says what it needs and shows the code (**Show me how**). Only Tuning still depends on what the robot sends. A layout the user changed, or one an older generation drew, is never redrawn. |

## Shell

Kinetic's title bar runs across the top of the window. Below it are the side menu on the left and, on the right, the connection bar, the competition banner (while competition mode is on), the page, and the status bar.

| Rule | Detail |
|---|---|
| Kinetic's title bar | A custom title bar (Electron `titleBarStyle: 'hidden'` with the Windows Controls Overlay): the mark, the menus (File, Edit, View, Robot, and Help), the context text centered in the window ("Kinetic │ page · layout · robot"), and the quick actions (**Add widget** on the Dashboard, and **Settings**). The Windows caption buttons sit over its right end; the page never draws them. Everything that is not a control is a drag region. `TITLEBAR_HEIGHT` is 40 px at 100% UI scale; the overlay follows the scale (`round(40 × z)`, 38 to 72). In a narrow window the menus fold into one **Menu** button. Pages add their own items to the top of each menu, under the page's name. |
| Neutral bar | The bar is never theme-colored. Its tokens are fixed per mode in `app/shared/titlebar.ts` (`TITLEBAR_COLORS`, copied into `brand.css` and the pre-paint style, with a test that they match): Ink `--titlebar-bg` `#0d0914`, `--titlebar-text` `#f5f1fb`, `--titlebar-muted` `#d2c8e4`, `--titlebar-text-dim` `#aa9fc2`, `--titlebar-hover` `#241b36`; Paper `#e7def3`, `#1e1530`, `#3d3154`, `#5f5378`, `#d8cbea`. Only the mark, the focus ring, and the open-menu underline take the theme's accent, as `--titlebar-mark` from `titlebarAccent()`: the accent when it has at least 3:1 against the bar and the hover fill, else mixed toward the text color until it does. |
| One banner | The title bar is the page's only `<header>` (banner landmark). The connection bar is a `<section aria-label="Robot connection">` 48 px high (`--bar-h`), and the competition banner is a region. |
| The Windows title bar stays available | **Use the Windows title bar** (setting `titleBarStyle: 'native'`, after a restart) and every Windows high-contrast theme use the system frame; macOS and Linux always do. Kinetic's menus then sit in their own row under the frame. |
| The FTC Driver Station stays visible | **Fit beside the Driver Station** sizes Kinetic to the rest of the screen and leaves a strip on the right, the left, or below. It never moves another app's window. |
| Keyboard | Alt or F10 opens the menus (Alt+F/E/V/R/H each one), Ctrl+, Settings, F1 Help, F11 full screen, and Ctrl+= / Ctrl+- / Ctrl+0 the UI scale. The side menu's collapse button sits at its foot. |

## Verified

| What | How |
|---|---|
| The robot library compiles against the FTC SDK 12.0 jars and android-34 | `javac -source 8 -target 8`; a real team project's `:TeamCode:assembleDebug` succeeds with it (AGP 8.13, Gradle 9.1, JDK 17). |
| The APK carries `kinetic/build.json` and `kinetic/source.zip` | Listed inside the built APK. |
| A real team project's own unit tests still pass with the library and its integration in it | `:TeamCode:testDebugUnitTest`. |
| Robot library: JSON, WebSocket framing, tunables of every type and `@KineticTunable`, topic batching, the wire shape of every API call, units, competition mode, the adapters against fakes, the Auto Builder runtime (paths, commands, collisions, the shared file fixtures), and an end-to-end WebSocket session | JUnit 4 (`robot/test/run-tests.ps1`). |
| App: Java source rewriting, zip handling, the Git, adb, and JDK parsers, path and text helpers, the updater, layout geometry, field and route plan parsing, tunable values, tick scales, and the Auto Builder model, math, canvas, and file fixtures | Node's test runner (`npm test`). |
| The whole app against the simulator | OpMode Control (INIT, START, STOP, telemetry, laptop gamepad), dashboard tabs and automatic tab switching, tunables, Limelight view, field, hardware name check, recording and replay, Test Day with a real team's checklist, Code & Deploy against a real project. |
| Packaging | `npm run dist` builds the NSIS installer (the only Windows build) and `latest.yml`; the packaged app starts. |
| Auto-update | An installed 1.0.0 finds, downloads, and offers a 1.0.1 served from a local update feed (`KINETIC_UPDATE_URL`). |

## Not verified yet (needs a Control Hub)

- The order and timing of the SDK's OpMode callbacks, and that the Driver Station follows INIT, START, and STOP sent from the laptop.
- The laptop gamepad racing the Driver Station's own gamepad updates.
- Ports 5800 and 5801 binding on the hub, and the Limelight stream through `/camera/limelight`.
- `adb` install and app restart over Wi-Fi against a real hub, and the Build & Deploy commit check.
- Loop-time cost on the hub with the hardware monitor on.

Check these first on the robot; the Driver Station's STOP covers every case while doing it.

## Writing

The words Kinetic shows people (the app, the dialogs, the robot library's messages, and the guides) follow one set of rules. The rules and the checker that enforces them are in [`app/scripts/copy-lint/README.md`](app/scripts/copy-lint/README.md).

- American English and the Oxford comma ("the drive, intake, and shooter"). No exclamation points.
- Sentence case for labels and headings: only the first word and proper nouns are capitalized. Page names are proper nouns, written exactly as the side menu shows them (OpMode Control, Logs & Recordings), and so are canonical terms such as OpMode, TeleOp, Wi-Fi, Driver Station, and Control Hub.
- The app is the source of truth for names. Quote buttons, tabs, headings, and messages exactly as the app shows them, and write a UI path in bold with spaces around the arrow: **Settings > Network > Robot health**.
- No space before a percent sign (85%), and a multiplication sign for dimensions (18 × 18 in). Markdown and Git are proper nouns in prose, but not inside code spans or file names.
- Plain technical tone: no marketing words, and no "simply" or filler "just". Wording works for any FTC team; a team's name appears only in [`docs/examples/team-38063.md`](docs/examples/team-38063.md).
