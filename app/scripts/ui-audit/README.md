# UI audit (`npm run audit:ui`)

A repeatable layout check for Kinetic. It opens every page of the renderer in headless Edge or Chrome, in several
window sizes, themes (modes), UI scales, theme colors, and robot states, and reports text that is cut off, text drawn over
other text, uneven padding and spacing, small text and click targets, low contrast, and canvas labels (the Field
widget, graphs, the route layer) that collide with each other, with dots, or with lines.

It only reads the app. It never changes code, and it runs in throwaway browser profiles, so your own settings and
layouts are not touched.

## Run it

You need the renderer and, for the "connected" passes, the robot simulator:

```
cd app
npx vite --port 5180 --strictPort   # Vite dev server, http://localhost:5180 (leave it running)
# start the simulator too (ws://localhost:5810/ws); without it every pass runs disconnected.  Start it with
# --hubs 4 --faults all to also check the Hardware page's Hubs card with latched faults and the status bar's fault
# chip with a brownout (see "What it visits"; the Device tester's trip latches a fault for the chip either way).
npm run audit:ui -- --quick         # about 3 minutes: 1366x768, plus three pages at 1000x640
npm run audit:ui                    # full run with 4K (3840x2160), about 25 minutes with the simulator
npm run audit:ui -- --sizes xxl     # only the 4K combos of the full run, about 3 minutes
npm run audit:ui -- --matrix        # the full run plus 150 % at every size and the theme sweep (release check)
npm run audit:ui -- --quick --states competition   # only the competition mode passes
```

Stop the dev server and the simulator when you are done. In PowerShell, this stops whatever listens on the given
ports:

```
foreach ($p in 5180, 5810) { Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force } }
```

A script that takes the ports as a parameter has to split them itself when it is run with `powershell -File`:
`-File` hands it `5187,5817` as one string, and PowerShell's `[int]` conversion reads the comma as a thousands
separator, so an `[int[]]` parameter gets the single number 51875817 and stops nothing. The maintainers' lane helper
(`stop-port.ps1`, in the handoff tools, not in this repo) reads `-Port` as text and splits it, so `-Port 5187,5817`,
`-Port 5187 5817`, and `-Port @(5187, 5817)` each stop both ports. It never stops the release-gate ports 5180 and
5810, says what it stopped on each port, and exits 1 on a value that is not a port.

Options (after `--`):

| Option | Default | What it does |
|---|---|---|
| `--quick` | off | 1366x768, plus Drive Tuning, Hardware, and Settings at the 1000x640 minimum; fewer combinations (about 3 minutes) |
| `--base URL` | `http://localhost:5180` | Where the renderer is served |
| `--sim URL` | `ws://localhost:5810/ws` | The simulator's WebSocket (the app is pointed at its host and port) |
| `--out DIR` | `<temp>/kinetic-ui-audit` | Reports go to `DIR/<run-id>/` |
| `--pages a,b` | every page | Only these page ids (from `src/pages/index.ts`) |
| `--jobs N` | 3 | Browser tabs working in parallel. Headless pages are drawn on the CPU: use 1 on a computer with few cores or while other work runs (the GitHub workflow does, with `--step-timeout 120000`), and compare only runs with the same two values |
| `--no-running` | off | Skip the passes with an OpMode running |
| `--browser PATH` | Edge, then Chrome | Browser executable (or set `UI_AUDIT_BROWSER`) |
| `--step-timeout MS` | 25000 | Longest time for one step; raise it for `xl` and `xxl` on a computer with no graphics card |
| `--settle MS` | 450 quick / 600 full | Wait after each navigation before measuring |
| `--headful` | off | Show the browser (for debugging the audit itself) |
| `--matrix` | off | Full run only: adds every page at 1024x640, 1366x768, 1920x1080, 2560x1440, and 3840x2160 at 150 % (and 2560x1440 at 125 %), both themes, and the theme sweep. The whole TITLEBAR-SPEC section 11 matrix; run it before a release |
| `--sweep` | off | Adds only the theme sweep (also with `--quick`): the Dashboard at 1024x640 x 125 %, both modes, side panel open, once per preset of `src/lib/themePresets.ts`, plus two custom themes (`#f5e56b` linked, and `#1a1a1a` with a `#00ffff` accent) that also visit Settings (THEME-SPEC 5.3) |
| `--app-settings JSON` | none | App settings seeded into every combo, on top of the standard ones, for example `'{"textInputSendButton":false}'` (or set `UI_AUDIT_APP_SETTINGS`). A key set to `null` is removed, so the app uses its default. For competition mode, use the `competition` state (`--states competition`) instead: seeding `competitionMode` into every combo keeps the connected passes from connecting |
| `--states a,b` | every state | Only the combos in these robot states: `connected`, `disconnected`, `competition`, `teleop`, and `auto` (`running` is both OpMode passes). Combines with `--quick`, `--pages`, and the rest |
| `--colored` | off | Only the combos with theme colors: Slate and the light custom primary `#f5e56b` (both modes), the custom `#2f6f8f` / `#e0a040` combos, and with `--sweep` every preset. A targeted run after a theme change. Combines with `--quick`, `--pages`, `--states`, and the rest |
| `--sizes a,b` | every size | Only the combos at these window sizes, by name: `min` 1000x640, `s` 1024x640, `m` 1366x768, `w` 1600x900, `l` 1920x1080, `xl` 2560x1440, and `xxl` 3840x2160 (4K). For example `--sizes xxl` re-checks 4K alone after a fix. Combines with `--quick`, `--pages`, `--states`, and the rest (the quick run has no `xxl` combo). **The run fails** (exit code 1, and an error in the report) when a page has no screen at a size named here, or a page named with `--pages` has none at all. It also fails when any step failed, because that screen was not checked |
| `--part i/n` | all pages | Only every n-th page from the i-th on: n runs, `1/n` to `n/n`, check every page once. The GitHub workflow splits the slow sizes this way. Not together with `--pages` |
| `--list` | off | Print the combos the other options select, one JSON line each (id, robot state, theme, size, scale, pages, seeded app settings, and `faultChip`), and exit. Needs no app, simulator, or browser (the simulator is assumed reachable) |
| `--self-test-lock` | off | Run the OpMode lock through a made-up schedule of page visits, print its trace as one JSON line, and exit (for `tests/uiAuditOpModeLock.test.mjs`). Needs no app, simulator, or browser |

### Once with the mechanisms simulator (`--profile mechanisms`)

The audit drives the simulator that `--sim` points at; it never starts one, so the simulator's profile is chosen when
you start it. The mechanism pages (the Device tester's servo range finder, the Mechanisms tools, and the Mechanism view
card with a TeleOp running) only have their mechanism parts on the `mechanisms` profile (the run on the demo simulator
skips those steps with a run note), so a release gate also runs the audit once against a second simulator
started with `--profile mechanisms`, on its own port, next to the usual demo one. It is a separate run, not a pass of
the main run: one run has one simulator, and the OpMode lock serializes the OpMode visits on it.

```
# a second simulator with the mechanism plants, on a free port of its own (not the main run's)
..\robot\sim\run-sim.ps1 --profile mechanisms --port 5814   # from app
npm run audit:ui -- --quick --sim ws://localhost:5814/ws --out <dir>/mechanisms
```

Add `--pages` with the mechanism pages to keep it short. Compare its totals with the main run's: the pages are the
same, so a finding only this run has comes from a mechanism part. A simulator without the profile prints that it is not
built yet and exits; then there is nothing to run.

## What it visits

- **Every page** listed in `src/pages/index.ts`, read at run time, so a page added later is audited with no change
  here. Optional pages (Shooter & Vision) are forced on.
- **Every tab** of every tab list on a page (Settings sections, dashboard tabs, Logs, Code, and so on), in the
  "deep" combinations.
- **View switches** that are not tab lists (a row of 2 to 5 `aria-pressed` buttons with one pressed, like the
  Field card's Red side / Blue side / Top), in the deep combinations; the original choice is restored.
- **Toasts** are checked where they first appear (with `toast-covers` and the usual layout checks), then closed,
  and the page is checked again ("Toasts closed"). Toasts get no exemption: they are not treated as a floating
  layer, so text under one would also be `text-overlap`.
- **The title bar** is opened with `?titlebar=desktop` in every combo (the shipped app is installer-only, so the
  desktop's 138 px caption-button reserve is always there), except the plain-browser run.
- **Dashboard extras**: side panel closed, Add card (the Cards gallery), Topics, each menu of the title bar,
  Keyboard shortcuts, About, and the settings dialog of three widgets (a Field widget first when there is one). Then
  the **Edit menu** with the layout locked through "Lock layout" ("Menu: Edit (layout locked)": the item must show
  the closed padlock and the ✓; the layout is unlocked again) and **Clear layout…** ("Dialog: Clear layout": the
  confirmation is checked, then cancelled, and the layout must keep its widgets).
- **Text input tab** (deep combos, last on the Dashboard): no default tab has a Text input, so the audit adds a
  "Text input" tab to the saved layout (through `prelude.js` on a reload) with Text inputs at the default size,
  compact (under 176 px wide, Send becomes ↵), and wide, bound to the simulator's `Auto/Route`. The dark combos seed
  `textInputSendButton: false`: Send must be hidden until something is typed, so the tab is checked again while
  typing in two of them ("…: typing", then Escape cancels; nothing is sent). The light combos keep the default (Send
  always shown on every input).
- **Competition mode** (the `competition` combos): when it opens the app (and again after a recovery reload), the audit
  waits for the competition banner (`role="region"`, "Competition mode") and the connection bar's "Off: competition
  mode" (or "Off" when the bar is tight) with Connect disabled, and reports an error when they do not show; it never
  clicks Connect. The banner is part of the window, so every page's screens include it. On Settings it
  opens Network, scrolls to the **Competition mode** card, and checks it with its switch on ("Network: Competition mode
  on"; an error when the switch is off or missing).
- **Settings > Appearance > Window** (deep combos): in the browser build every control of the Window card must be
  disabled ("Needs the Kinetic desktop app"); "Appearance: Window card (browser)".
- **Auto Builder**, in every combination, before its tabs and view switches (so they see the editor, not the
  first-run card): clicks **Start with example autos** on the first-run card and checks the editor with the
  examples open ("Example autos"). In the deep combinations it then opens the first example path ("Example path"),
  each tab of **Project settings** ("Project settings: Robot", "Constraints", "Field", "Controller and commands",
  and "No-go areas"), and, in windows under 1180 px wide (1024x640 in a full run), the **File list** drawer
  ("File list drawer"). Last, it goes to Autos & Field, ticks **No-go areas** in Field settings, checks the field
  with the open project's no-go areas drawn ("No-go areas on", listed under Autos & Field), unticks it again (the
  Autos page settings persist), and goes back to the Auto Builder. That last part is skipped, with a note in the
  report, while the Field settings have no No-go areas check box. Each combination is a fresh browser context, so
  the examples never leak into the next one.
- **Code & Deploy**, in every combination: each tab of the Project card (Overview, History, Folder, GitHub, and Robot;
  History also with its newest commit's changes shown, "Project: History, changes of a commit") and of the Build &
  Deploy card (Build, Deploy, and Commit), read from the cards' tab strips, so a new tab is visited too; the tabs the
  page had are chosen again afterwards. The generic tab and view-switch visits skip this page.
- **Code Editor**, in every combination: a Java file opened from the Explorer tree ("Java file"), the Outline and
  Problems side panels, Search with the query "class", the Explorer again, the project's top README.md in the Split and
  Document views ("Markdown: Split", "Markdown: Document"), Go to file (Ctrl+P) with a query ("Dialog: Go to file"), an
  SVG picture opened through Go to file ("Image (SVG)"), and the Output panel. The generic tab and view-switch visits
  skip this page.
- Both pages need the desktop bridge (and the editor a project folder). In a plain browser they show their desktop-only
  fallback: their steps are skipped, with a note in the report. To audit them in a browser, serve the app with a preview
  bridge that answers the `fs.*`, `project.*`, `git.*`, and `tools.*` calls, loaded before the app's script.
- **Controllers**: in every connected, idle combination, it turns on the simulator's `Sim/Demo gamepad` (the sim
  walks every control of gamepad 1), switches the page to the Robot source, and checks it with controls lit ("Robot
  source: demo gamepad"); the demo is turned off again afterwards (also when the run is interrupted). In the deep
  combinations it opens the label editor from the first callout (or compact list row), tabs into the first drawn
  diagram from its card header and checks the drawn focus ring ("Callout focus ring", the `focus-ring` check), opens
  the PNG export options ("Dialog: Export PNG"), and opens "Scan TeleOp source" when it is there (the desktop app
  with a project folder only, so a browser run skips it, with a note).
- **PNG export dialogs elsewhere**: in the deep combinations, the Autos & Field page's Export PNG options dialog and
  its "All routes…" dialog ("Dialog: Export all routes as PNG"), the Dashboard Field widget's Export PNG ("Tools →
  Export PNG"; a card that always shows its tools has a button, or "More tools → Export PNG" when it is small), and the Auto Builder Location menu's
  "Export <file> as PNG…" ("Dialog: Export the open file as PNG") and "Export all autos as PNG…" ("Dialog: Export all
  autos as PNG"). The Autos & Field and Dashboard steps are skipped, with a note in the report, until that entry point
  exists in `src/`.
- **Drive Tuning**, in every combination that visits it (the 1000x640 runs too): picks the Kinetic follower profile in
  Setup and checks the safety card ("Setup: Kinetic follower"), continues to Run tests ("Run tests"), opens the
  Forward ramp's test card ("Run tests: Forward ramp") and its Space card after "The space is clear" ("Run tests:
  space is clear"). Then, through the dev-only seed (`window.__kineticDriveTuningSeed`,
  `src/pages/drivetuning/auditSeed.dev.ts`: a made-up session; nothing is sent to the robot), it lays out the result
  card ("Run tests: result card"), Apply ("Apply"), and Confirm with its before and after table ("Confirm: before and
  after"). No test is started: every combination shares one simulator. A production build has no seed, so those three
  are skipped with one error in the report.
- **Mechanisms** (builds with the Mechanisms page), in every combination that visits it: **New mechanism** (the Type
  step and its type cards), Lift, Create ("Lift: Devices"), the Devices step with two motors ("Lift: Devices with two
  motors"), each step of the rail ("Lift: type", "calibrate", "check", "tune", and "save"), and the **Remove setup**
  dialog ("Dialog: Remove setup"), confirmed so the lift is removed again and later pages see the project unchanged.
  No test is started and nothing is saved.
- **Hardware (Robot health)**, in the deep combinations, each screen checked where it is (the Device tester is at
  the bottom of a tall page):
  - the **Hubs card** ("Hubs card") and its **Hub LED codes** dialog ("Dialog: Hub LED codes");
  - the **Hubs card with faults** ("Hubs card: faults"): only when a fault latches within 8 seconds, so start the
    simulator with `--hubs 4 --faults all` (4 hubs, every fault toggle on); otherwise the step is skipped (the
    report's notes say what it needs);
  - the **Loop time** card ("Loop time card");
  - the **Device tester**, in connected, idle combinations, under the OpMode lock's exclusive hold (see "One
    simulator, one OpMode at a time": no other page visit runs meanwhile; one that finds another OpMode active leaves
    it alone). It starts "Kinetic Device Tester" through the simulator's WebSocket, sets a 0.1 A current limit
    ("Device tester: running, 0.1 A limit", with its "free-spinning motor" hint), holds the first motor's
    **Hold to run** until the guard trips ("Device tester: fault latched", then "…, motor cards": the hold buttons
    blocked with the reason, and the last hold's statistics), opens the **Turn off the current limit?** confirmation
    and cancels it ("Dialog: Turn off the current limit"), presses **Clear** on the fault banner ("Device tester:
    fault cleared", and "…, motor cards"), and stops the tester (also when a step fails);
  - the **status bar's fault chip** (6b T7a; the combos with `faultChip`: 1000x640 and, in a full run, 1024x640, both
    themes, at 100 %): a latched robot health fault is the first item of the status bar's right side ("Test stopped
    14:02 (+2)", a button that opens the Hubs card). After the Device tester, whose trip latched a fault in this app
    (with `--hubs 4 --faults all` the simulator's brownouts latch one too), "Status bar: fault chip" checks the bar at
    the combo's size. The 1000x640 combos (`faultChip: 'narrow'`) then narrow the window 10 px at a time until the
    bar's last fit level shortens the chip to "Fault" ("Status bar: fault chip, shortened to Fault"; the width is in
    the report's notes), check the bar there, and restore the window. Only the status bar's findings count on the first
    screen, and only the chip's on the narrowed one (a window under 1000 px is narrower than Kinetic allows, so the
    bar's other parts are expected to give way there); on both, the audit also measures the bar itself:
    `statusbar-fault-fit` when a part runs past the bar's content box (as `shell/useFitLevel.ts` measures it), the
    chip runs outside the bar or the window, its text is cut, its accessible name does not start with its full text
    ("Fault: Test stopped 14:02", the bar's live announcement, also while the chip says only "Fault"), or it has no
    tooltip. Skipped, with a note, when no fault latches within 8 seconds;
  - **Settings > Network > Robot health** ("Network: Robot health", listed under Settings), then back to Hardware.

  The 1000x640 runs include Hardware and Settings (deep, both themes), so the tester and Robot health are also
  checked at Kinetic's smallest window.
- **The whole page**: when the page area scrolls, the audit scrolls it a screen at a time and checks each screen.

### One simulator, one OpMode at a time (the OpMode lock)

Every combination shares one simulator, and an OpMode that runs on it changes what every connected app shows: the
Dashboard switches to its Testing tab (OpMode-driven tab switching, `dashboard/robotEvents.ts`) and back to Setup when
it stops, the status bar and OpMode Control name the OpMode, and a Device tester trip latches a fault (the status
bar's fault chip) in every app. Without care, results depend on timing: a Dashboard combo lost its Text input tab in
the middle of its steps (`No element found for selector [data-widget-id="audit-ti-compact"] .bw-textin input`, `0 of
3 Text inputs show Send`), a Logs screen was checked with the tester's toast open, and the Dashboard's "Target vs.
actual" title was once reported cut on the Testing tab it had switched to.

So every visit that starts an OpMode runs under one reader-writer lock (`createOpModeLock` in `opmode-lock.mjs`):

- **Shared hold**: each connected, idle combination holds it for one whole page visit (the page, its tabs, dialogs,
  and extras), so the robot state never changes between two steps of a page. Disconnected, competition, and OpMode
  pass combinations do not take it (they do not see the simulator's OpMode, or run in their own phase).
- **Exclusive hold** (`withOpModeLock(fn)`): a visit that starts an OpMode
  (`simOp('init' | 'start')`) waits for the page visits in flight to finish and runs alone; no page visit starts until
  it is done (requests are served in order, so a waiting exclusive request goes first). The page visit that asks (the
  Device tester inside Hardware) gives its own shared hold up while it waits and gets it back afterwards; a nested
  request just runs. A new visit that starts an OpMode must use it (a unit test looks for `simOp('init'` and
  `simOp('start'` in the visits).
- **A fresh app afterwards**: each exclusive section ends a generation, and every other connected combination reloads
  the app before its next page (the reload is not a finding; a failed one is an error), also one whose app was still
  opening and connecting when the section ended. So nothing from the OpMode run
  (a latched fault, a toast, a switched tab) shows in its later screens, whichever pages it was on at the time. The new
  connection's toasts (the simulator's hub warnings) were checked on the combination's first page, so they are closed
  as they come, until none came for a second, and do not shorten the next page. The combination that ran the OpMode
  keeps its app (its own fault chip is checked next).
- The teleop and auto passes run after every idle combination is done, one OpMode at a time, as before.

The cost is a wait per Device tester run (the other two tabs finish their current page and pause while the tester
runs) and a reload in the other combinations: on a quiet laptop a full run took about as long as before (8.3 minutes
for five pages, 15 for every page, with 12 tester runs), on a busy one up to 3 minutes more. A second simulator for
OpMode visits was not chosen: a combination visits several pages on one connection, so it would have to switch
simulators per page, and every run would need two simulators started.

### The files

| File | What it does |
|---|---|
| `audit.mjs` | The entry: checks that the app answers, runs the idle combinations and then the OpMode passes, and writes the report |
| `options.mjs` | The command line options |
| `run.mjs` | The run's id, output folder, log, results, errors, and notes |
| `combos.mjs` | The pages, every combination of the run, and `--list` |
| `sim.mjs` | Messages to the simulator (OpModes, values, and faults) |
| `opmode-lock.mjs` | The OpMode lock and its self-test |
| `browser.mjs` | Launches the browser, opens the app, and connects it |
| `screen.mjs` | One step, one capture, and the helpers that move around the app |
| `visit-page.mjs` | One combination: its pages, and which visits each page gets, in order |
| `visits/*.mjs` | The visits, one file per page or page group, with that page's states |
| `report.mjs` | Merges the findings and writes `report.md` and `report.json` |
| `reload.mjs` | Reloads the app inside a step. A load that times out (15 s) is tried once more with 30 s: a second try that works is a note in the report, with what the first one waited for, and one that times out is an error |
| `util.mjs` | Small helpers: waiting, timeouts, names, and the worker pool |
| `prelude.js` | Runs inside the page before the app loads: the seeded settings and the canvas recording |
| `checks/` | The checks that run inside the page, one file per check family. `index.mjs` puts each file in place of its `@part` line in `frame.js` and stops with an error when one is missing or not named there; the parts share one scope, so their order matters |

A new visit goes in the file of its page under `visits/`, and `visit-page.mjs` calls it.

### Visit functions and what they need

Every visit runs inside a page visit of a combination (so under the shared hold when the combination is connected and
idle). "Deep" is `combo.deep`; "connected, idle" is `conn: 'connected'` with no OpMode pass. A step whose need is
missing is skipped (with a note in the report where it says so), never reported as a finding.

| Function | Page | Combos | Needs | OpMode lock |
|---|---|---|---|---|
| `capture` (the page itself, then "Toasts closed") | every page | every combo | | shared (connected, idle) |
| `visitTabs`, `visitViewSwitches` | every page | deep | a tab list; a row of 2 to 5 `aria-pressed` buttons | shared |
| `visitPopups` | every page | deep | a button with `aria-haspopup` that opens a menu or a popover (on the Dashboard also those of the connection bar), the first 10 by name | shared |
| `visitDashboard` (side panel, Widgets, Topics, `visitMenus`, `visitEditMenu`, shortcuts, About, widget settings) | Dashboard | deep | the title bar's menus; a widget with a settings button | shared |
| `visitMenus` | each page | `shellMenus` (level-4 run) | the title bar's menu bar | shared |
| `visitSidePanel` | Dashboard | `sidePanel` (plain-browser run, theme sweep) | | shared |
| `visitFieldExport` | Dashboard | deep | a Field widget with Export PNG (`HAS_FIELD_EXPORT`) | shared |
| `visitTextInput` (last on the Dashboard; reloads the app) | Dashboard | deep, `textInput` | typing: connected, `textInputSendButton: false` (dark) | shared |
| `visitAutoBuilder` (+ `visitAutoBuilderExport`) | Auto Builder | every combo; the rest deep | File list drawer: under 1180 px; No-go areas: `HAS_NOGO_SETTING` | shared |
| `visitAutosExport` | Autos & Field | deep | Export PNG on the page (`HAS_AUTOS_EXPORT`) | shared |
| `visitControllers` | Controllers | demo gamepad: connected, idle; the rest deep | the simulator's `Sim/Demo gamepad`; Scan: the desktop app with a project folder | shared |
| `visitCodeDeploy` | Code & Deploy | every combo | the desktop bridge (skipped, with a note, on the desktop-only fallback) | shared |
| `visitEditor` | Code Editor | every combo | the desktop bridge and a project folder (skipped, with a note, otherwise); a .java file, a README.md, and an .svg file for those steps | shared |
| `visitDriveTuning` | Drive Tuning | every combo | result card, Apply, Confirm: a dev build (`window.__kineticDriveTuningSeed`); starts no test | shared |
| `visitHardware` (Hubs card, Hub LED codes, Loop time, Robot health) | Hardware, Settings | deep | Hubs card: faults: `--hubs 4 --faults all` | shared |
| `visitDeviceTester` (inside `visitHardware`) | Hardware | deep, connected, idle | "Kinetic Device Tester" on the simulator, no other OpMode active | **exclusive** (`withOpModeLock`) |
| `visitFaultChip` (inside `visitHardware`, after the tester) | Hardware | `faultChip` (1000x640, 1024x640, 100 %) | a latched fault: the tester's trip, or `--faults` | shared |
| `visitWindowCard` | Settings | deep | the browser build | shared |
| `visitCompetitionCard` | Settings | competition | | none (not connected) |
| `visitRecordingEvents` | Logs & Recordings | deep | `tests/fixtures/logs/events-recording.jsonl` | shared |

| Combination | Quick | Full | `--matrix` adds |
|---|---|---|---|
| Window sizes | 1366x768; `min` 1000x640 for Drive Tuning, and for Hardware and Settings (deep) | 1024x640, 1366x768, 1600x900, 1920x1080, 2560x1440, 3840x2160 (deep; `xxl`, a 4K monitor at 100 %: the user's rule is no clipping from 1024 px to 4K); 1024, 1366, 1920 for the other passes; `min` 1000x640 (Kinetic's smallest window, DEFAULT-TABS-SPEC 9): the Dashboard (deep), Drive Tuning, Hardware and Settings (deep: the Device tester and Robot health), and every other page as it opens (3D Field with a few of its states; also in the quick run with `--sizes min`) | |
| Themes | dark, light | dark, light | |
| UI scale | 100 %, 125 % | 100 %, 125 % (1024, 1366, 1920, 3840) | 125 % at 2560x1440; 150 % at 1024, 1366, 1920, 2560, and 3840 |
| Theme colors | default; custom linked `#f5e56b` (1366x768 light); custom `#2f6f8f` / `#e0a040` (1000x640 light, Hardware and Settings) | default; Slate (1366x768) and custom linked `#f5e56b` (1920x1080), both modes; custom `#2f6f8f` / `#e0a040` (1000x640 light Hardware and Settings, and both `titlebarLevel=4` runs) | the theme sweep: every preset, plus two custom themes, at 1024x640 x 125 % (`--sweep` alone adds just this) |
| Robot | connected to the simulator, disconnected | the same, at 1024, 1366, and 1920 (disconnected) | |
| Competition mode | 1366x768, both themes: Dashboard, OpMode Control, Settings, Logs & Recordings, and Robot Web Apps, with `competitionMode: true` (no robot connection on purpose) | the same at 1024x640 and 1366x768 | |
| OpMode running | the simulator's TeleOp ("Driver TeleOp"), then the first autonomous | the same, at two sizes | |
| Title bar | `?titlebar=desktop` | the same, plus one plain-browser run (1024x640 x 100 % x dark, Dashboard with the side panel open, no reserve and no team number) and one forced `?titlebarLevel=4` run (1024x640 x 125 %, both themes, Dashboard and Settings, every menu opened: the single Menu button) | |
| Text inputs | dark: `textInputSendButton: false`; light: the default | the same, in every deep combo | |
| Fault chip | 1000x640, both themes, also narrowed until it says "Fault" | the same, plus 1024x640, both themes | |

Settings are set the way the app stores them in a browser: `kinetic.theme`, `kinetic.uiScale` (CSS zoom),
`kinetic.appSettings.themeColors` (the combo's `colors`; the legacy `accentColor` is removed), `kinetic.connection` (host and port of `--sim`); "disconnected" presses
Disconnect in the connection bar; "competition" seeds `competitionMode: true` (below) and presses nothing, because
the app never connects with that setting on (API-DESIGN 8.6).

**App settings seed** (`cfg.appSettings`): `prelude.js` merges an object of app settings into `kinetic.appSettings`
the same way as the theme colors, on every load (a key set to `null` is removed, so the app uses its default). Every
combo gets `APP_SETTINGS` from `combos.mjs`, then its own keys, then `--app-settings`. Today that is a 6-digit team
number, `teamIdentity: { number: "888888" }` (the longest the app takes), so the status bar's "Team 888888" label is
checked at every size; the plain-browser run sets `teamIdentity: null` (no team, the app's default), and the deep
dark combos add `textInputSendButton: false`. The competition combos seed `competitionMode: true`
(`COMPETITION` in `combos.mjs`; `--app-settings` cannot turn it off there). A later run seeds another setting by
adding it to a combo's `appSettings` in `combos()`, or to every combo with `--app-settings`. The
report's notes list the seed. The OpMode passes start the OpMode through the simulator's WebSocket and stop it
afterwards (an OpMode that was already running is left alone).

## What it checks

| Check id | Severity | Meaning |
|---|---|---|
| `clip-text` | high | Text cut by an `overflow: hidden/clip` box, ellipsized, line-clamped, or in a scroll box too short to show it. Gives the text, the size it needs, and the size it has |
| `clip-text-allowed` | low | Truncation marked as intended (`data-audit-allow-truncate`) but the full text is not in a `title` / `aria-label` tooltip |
| `text-overlap` | high | Two runs of text drawn on top of each other (same layer; a menu or dialog over the page, or a pill floating over a scrolling list, does not count; a toast is not a layer). Text painted transparent on purpose is skipped |
| `toast-covers` | high | A toast or tip (`.toast`, or `[data-toast]`) is drawn over a card (`.wf`), a panel (`.panel`), a canvas (the field, a graph), or a dialog (`[aria-modal="true"]`). Toasts belong in the toast lane above the status bar (`components/toast.tsx`), which makes the page area shorter while a toast shows, so nothing is ever under one; the lane is layered above a dialog's backdrop, so a dialog keeps clear of it (`--toast-clear`, `.modal-backdrop` in theme.css). A toast container counts through the toasts in it; a canvas inside a covered card or dialog is not repeated |
| `toast-lane-tall` | medium | The open toast lane is taller than the page area it leaves (measured at the lane's final height, so a lane still opening counts). The lane pushes the page up, so in a short window two wide toasts stacked on top of each other can hide most of the dashboard. Toasts share a row when there are two or more (`.toast-stack` in `theme.css`), and a short window keeps at most 2 (`maxToasts()` in `components/toast.tsx`) |
| `chip-overlap` | high | Badges, chips, or buttons that run into each other |
| `popover-cut` | high | An open menu or popover (not a dialog over the page) that the page area's edge, the side bar, or the window hides in part. Give it a place inside the page area |
| `popover-covers` | high | An open menu or popover that lies over the button that opened it, so the second click of a double click runs one of its items. Open it with `<PopupMenu {...menuBelow(button)} />` |
| `page-hscroll` | high | The window or the page area scrolls sideways (not a canvas of placed items; see `hscroll`) |
| `viewport-overflow` | high | Something runs past the right edge of the window |
| `card-overflow` / `clip-element` | medium | An element sticks out of its card or panel (or is cut by it) |
| `padding-asym` | medium | Left and right inner padding of a card differ by more than 4 px, measured to the box's children and its own text; when that text wraps, its ragged side (the right of left-aligned text) is measured to the content edge, since where a line breaks is not padding, and a scroll box's own scrollbar is left out (not when the tighter side ends in a small icon button, such as a close × or a gear) |
| `padding-asym-v` | low | Top and bottom inner padding differ by more than 6 px, measured to the box's children and its own text (not the unused room under the last row of a scroll box, `overflow-y: auto / scroll`, whose rows are shorter than the box) |
| `padding-small` | low | Content sits less than 8 px from a card's edge, measured to its ink (see "What counts as ink"). In a menu, list box, tab list, radio group, or segmented track (a box up to 56 px tall whose in-flow children are two or more buttons, tabs, or radios on one row), an item's own hover, focus, or selected background is its inset highlight, so the item counts by its text and icons |
| `gap-uneven` | low | The vertical gaps between a card's groups are uneven: the largest is over 6 px and 1.5 times the smallest. A gap after a label, heading, or hint (it belongs to the control under it), gaps of 3 px or less (attached rows, dividers), and gaps over 64 px (spacers) are left out; a status line jammed under buttons counts. Header, title, toolbar, actions, and footer rows are left out only as the card's first or last rows; a section heading in the middle is a row, so the gap before it counts. Both sequences are in the report |
| `align-inconsistent` | medium | One row of a card is centered while its siblings are left-aligned, or the reverse. Each row is judged inside its own frame: a painted row inside its own padding, an unpainted row that fills its parent's width inside its own box (so the padding of a wrapper, like a log's inset, never reads as centering), and a narrower unpainted row (a block centered by `margin: auto`) inside the card. A painted row whose content is placed by data (a meter, progress bar, or slider, or a bar whose children are all absolutely positioned) is judged by its own box. A painted button that fills its parent's content box (a full-width "Hold to run" bar, a block "Continue") counts as full width, like the rows beside it: its centered label is the button convention, not a centered row. A painted box that is not a button, and a button narrower than its parent, are judged as above |
| `icon-misalign` | medium | An icon and the text next to it are more than 2 px off center (an icon flush with the top of a title and description is a deliberate top alignment) |
| `font-small` | low | Readable text under 11 px |
| `target-small` | medium | A click target under 24x24 CSS px with another target within 12 px (WCAG 2.5.8). The finding names one such neighbor |
| `contrast` | medium (high under 3:1) | Text under 4.5:1 (3:1 for large text) against its effective background |
| `canvas-label-overlap` | high | Two canvas labels collide (for example a row number on "LOAD") |
| `canvas-label-outside` | high | A canvas label runs past the canvas edge |
| `canvas-label-crowded` | medium | Two canvas labels nearly touch: glyphs under 3 px apart, or on one line closer than one em (two em when they come from different layers, like "AUDIENCE" in the row of tile letters). Not for a glyph in its own badge next to its caption, or lines of one legend box |
| `canvas-label-on-mark` | medium | A canvas label sits on a dot, badge, or arrowhead (a dot smaller than the label drawn in its middle, like an aim point under "UP 42-45", counts; a badge about the label's size drawn just before it is its own background) |
| `canvas-label-on-line` | medium | A line (a field structure, the field border, an axis, a chart's data) crosses a canvas label, counting only the part of the line its canvas clip lets it draw (see "How canvas labels are found") |
| `canvas-label-hidden` | medium | A canvas label is drawn under an opaque box (an info box, a legend) |
| `canvas-label-small` | low | A canvas label under 10 px on screen. Not for the PNG export dialog's preview (`canvas[data-export-preview]`): it is drawn at 0.5x on purpose, so its text is the PNG's size, not the screen's. Every other canvas label check runs on it |
| `focus-ring` | high | Controllers page: the drawn focus ring (`.ctl-focus`) of a callout focused with Tab is not visible, or its stroke is under 3:1 against the card (WCAG 2.4.11 / 1.4.11) |
| `titlebar-drag` | high | A control inside `.titlebar` (`button`, `input`, `[role=menuitem]`, `[tabindex]`, …) does not compute `-webkit-app-region: no-drag`: in the desktop app a click on it would drag the window. Chromium computes `app-region` in a plain browser too, so the audit sees the desktop app's drag regions (the check is skipped in a browser that does not compute it) |
| `titlebar-drag-outside` | high | A visible interactive element that is not inside `.titlebar` but covers part of it (a popover clamped to the top of the window) is not `no-drag`, itself or through the nearest box around it that sets a region (`app-region` is not inherited, but a `no-drag` `.menu` or dialog covers its items): the bar's drag region would take its clicks |
| `titlebar-clip` | high | The title bar's content is wider than the bar (`scrollWidth > clientWidth`), or an element of the bar runs outside it (open menus, the off-screen measuring copy `.tb-measure`, and tooltips are left out) |
| `titlebar-overlap` | high | The centered title (`.tb-center`) runs into the menus (`.tb-left`), the quick actions (`.tb-actions`), or the caption-button reserve (the bar's right padding, `--titlebar-reserve-right`); or the quick actions run into the reserve |
| `titlebar-height` | medium | `.titlebar` is not `--titlebar-h` tall (within 0.5 CSS px), `--titlebar-h` is not a px length, or it is under 40 px |
| `tabstrip-tool-clip` | high | The Dashboard tab-strip tools (`.dash-strip-tools`: Auto tabs, Lock, Saved, the side-panel toggle) are wider than their group, or a tool is cut by the group or the strip, at any fit level |
| `tabstrip-tool-contrast` | medium | On `--tabstrip-bg` (team-derived): tool text under 4.5:1, or under 3:1 for icons, a visible button border, a pressed fill, the Auto tabs switch track (its border when off, its fill when on or paused) and its thumb against the track, or the focus ring color (`--tabstrip-tool-ring`, the tab text, drawn after a 2 px gap of the strip; `--card-head-text` on a build without that token). Disabled controls are exempt. TITLEBAR-SPEC 4.3; the theme sweep runs it for every preset |
| `statusbar-fault-fit` | high | Status bar fault chip screens only: a part of the status bar runs past its content box (`shell/useFitLevel.ts` `overflows()`), the fault chip runs outside the bar or the window, its text is cut, its accessible name does not start with its full text ("Fault: …", the bar's live announcement), or it has no tooltip |
| `opmode-buttons-move` | high | Test Day (a checklist with four OpMode steps, nine OpModes), the OpModes menu of Shooter & Vision, OpMode Control, Autos & Field, and the connection bar, in 14 windows from 320 to 1536 px wide and 3 at 150 % (deep combos at 1366x768): INIT, START, or STOP that is in view is not at the same place on the screen, to the pixel, or is gone, while stopped, in INIT, running, with the link lost, and back, with a short and a long OpMode name, with **Use**, and with no, one, and two messages. The states are set in the page only; the simulator runs nothing |
| `opmode-stop-hidden` | high | The same screens: a STOP that was whole in view is not any more, STOP on OpMode Control or in the connection bar is not whole without scrolling, or a message about a STOP that did not work does not show |
| `connbar-cut` | high | The same screens: STOP or another button of the connection bar is cut, or something lies over it, also while recording |
| `hscroll` | low | A small box scrolls sideways, or a canvas of placed items does (a box whose overflowing content has only absolutely positioned children, like the dashboard grid, where widgets keep their x / y and narrow windows scroll instead) |

The padding, gap, and alignment checks look at cards: boxes with a background or border and rounded corners, at
least 120x40 CSS px (in CSS px, so a 36 px title bar or segmented control is not judged as a card at 125 % when it is
not one at 100 %).

### What counts as ink

`padding-small` (and the row alignment of `align-inconsistent`) measure a card's rows by their ink: their text, icons,
controls, and boxes with a background or border. Text counts by the line boxes that show. A line that
`-webkit-line-clamp` with `overflow: hidden` hides (the Robot status next step, clamped to two lines at 4x3 and 5x3)
still has a line box, and the browser still reports it, but nothing of it is painted, so it is not ink: the card is
measured to the last line the clamp shows. The same goes for any `overflow: hidden` or `clip` box, or one with
`contain: paint`, from the text up to the card's row: a line it cuts counts only by the part inside it. Clips at the
card or above it (the viewport, the card's own overflow) are left out here: cut text is `clip-text`'s business. Real
small padding is still reported: the lines a clamp shows, and a painted box with 3 px padding around a clamp, count as
before. Three kinds of lines past a box's edge stay ink: a line clamp without `overflow: hidden` paints the lines
after the clamp past its box; a scroll box (`overflow: auto` or `scroll`, like the Robot log's list) goes on past its
edge on its scrolling axis, so its rows count whole there, even inside an `overflow: hidden` wrapper; and absolutely
placed text is not cut by a static box between it and its containing block (the box it is placed by), since the
browser does not clip it there either.
`tests/uiAuditLineClamp.test.mjs` covers these cases in a real browser.

### How canvas labels are found

`prelude.js` is injected before the app loads. It sets `globalThis.__kineticAudit = true` and records every
`fillText`/`strokeText` (with its measured box), every filled shape (with its opacity), and every stroked line of
every 2D canvas into `globalThis.__kineticCanvasText`. The field drawing helpers (`src/field/fieldText.ts`) add
named entries through `src/lib/canvasAudit.ts` (`field:tile`, `field:axis`, `field:op`, `field:robot`,
`field:info`). Both are no-ops in normal use: nothing is recorded unless the flag is set. A detached PNG export canvas
(`data-kinetic-export`, from `lib/pngExport.ts`) is never recorded: it is never on screen. A new canvas widget is
audited automatically; to give its labels names in the report, call `auditText` / `auditDot` / `auditPath` from
`src/lib/canvasAudit.ts` next to its own drawing calls.

Lines are checked as the canvas really draws them. `checks/canvas-clips.js` adds a clip layer before the app loads
(`__kineticAuditClips()`, right after the prelude, in `browser.mjs`): it follows `clip()`, `save()`, `restore()`,
`reset()`, and width or height assignments, and notes on each recorded line the box its clip draws inside (the
bounding box of the clip path, so a rounded plot well counts as its rectangle; nested clips cut each other). The
`canvas-label-on-line` check then tests only the part of a line inside that box. So a chart line that the plot clips at
its left edge is not reported under the y labels beside it, while a line that really crosses a label inside the plot
still is. A `clip(Path2D)` has an unknown shape: lines drawn under it are checked whole, as before.
`tests/uiAuditCanvasClip.test.mjs` covers this on a real canvas.

## Read the report

`<out>/<run-id>/report.md` starts with totals per check and a page × check table, then one section per page (plus
"App frame" for the menu, connection bar, and status bar, listed once instead of on every page). Inside a page,
findings are grouped by check, worst first. Each finding gives:

- the text (or the colliding labels), and the sub-screen it was seen on (`Dashboard tabs: TeleOp`, `Dialog: About`)
- what is wrong, with sizes in CSS px (for example "needs 278x20 px, visible box 253x24 px")
- a short CSS path to the element
- where it was seen: every combo, or the list of size / theme / scale / color / robot state combinations
- a link to a screenshot with the flagged elements outlined (red = high, orange = medium, blue = low; numbers match
  the order of the findings on that screen)

`report.json` has the same findings (`findings[]`, deduplicated) plus every screen visited (`screens[]`) with its
plain and flagged screenshot paths and timings. `shots/<combo>/<page>[__<sub-screen>][__sN].png` are the
screenshots (`__sN` = the Nth screen of a scrolling page).

Live numbers (latency, battery, timestamps) are ignored when findings are merged, so one cut-off status line is one
finding, not one per reading.

### Allow-listing

- `data-audit-allow-truncate` on an element (or an ancestor): its truncation is intended. Only use it when the full
  text is also in a `title` or `aria-label`; otherwise the audit still reports `clip-text-allowed`.
- `data-audit-overlay` on a floating element (a hover card, a drag preview): text under it does not count as
  overlap.
- `data-audit-allow-scroll`: a box that is meant to scroll sideways (a wide table).
- `data-audit-ignore`: skip the element and everything in it (use sparingly).

## Run after every integration

Run `npm run audit:ui -- --quick` after merging new UI (a page, a widget, a dialog, a new canvas), and the full
`npm run audit:ui` before a release. Compare the totals with the previous run: a new high finding on the page you
touched is almost always a real layout bug. New pages, tabs, menus, and canvases are picked up without editing the
audit.
