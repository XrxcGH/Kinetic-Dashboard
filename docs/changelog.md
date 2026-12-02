# Changelog

What changed in each version of Kinetic: the desktop app and the robot library share one version number. Installed apps show these notes when they update (the notes of the GitHub release, which start from the section here). `npm run version:set` renames the **Unreleased** section to the new version, or adds a section for it when there is none.

## 1.3.0

- New **Controllers** page, in the left menu under **Robot**: test your controllers and label what each button does. Xbox, PlayStation, Logitech F310, Switch Pro, and generic diagrams light up as you press, with a **Press every button** checklist, a **Stick drift** check, and a **Range** check.
- Controllers: pick **This laptop** to test a controller plugged into the laptop, or **Robot** to see what the robot really gets from the Driver Station's controllers.
- Controllers: label each button with what it does (press, hold, toggle, combos such as LB + A, and INIT-only buttons). **Import from robot** copies the labels your robot code declares, **Suggest from tunables** guesses from your button tunables, and **Scan TeleOp source…** guesses from your TeleOp code. **Save to project…** shares them with your team in `controls.json` next to your code, for git.
- Controllers: **Export PNG** saves a printable controller sheet with your labels.
- Field widget and Autos & Field: **Export PNG** saves the field with a route and its numbered steps as an image to print or share, and **All routes…** saves every route at once. The Auto Builder has **Export \<auto\> as PNG…** and **Export all autos as PNG…** in its location menu (the first toolbar button).
- Your team number and name, in **Settings > Network**: the number shows as **Team 12345** in the status bar, and both go on exported images. Exports also use your team color.
- Drive Station: a **Test on Controllers** button under the laptop gamepad.
- Very light team colors now keep tab text and tinted backgrounds readable, and dialogs stay clear of notices so a notice never covers their buttons.
- Robot library: `Kinetic.controls("TeleOp").driver("rb", "Intake").hold()` declares what each button does, and the Controllers page shows it. `Kinetic.controls()` declares one set of labels for every OpMode without its own, so TeleOps that share a layout need only one call. The robot also sends its real gamepads to the Controllers page, but only while that page asks and never in competition mode.
- Simulator: `--demo-gamepad` (or the **Sim/Demo gamepad** toggle) shows moving controller input on the Controllers page with no controller plugged in.

## 1.2.0

- The **Auto Builder** is in the left menu now, under **Tune**, right after **Autos & Field**. Draw paths, build autos, and send them to the robot without a redeploy.
- Auto Builder: number fields have bigger − and + buttons, a click on or next to a step in the timeline selects it, and field labels such as LOAD and HIVE keep clear of tile numbers, marks, your path, its handles, and the robot.
- Auto Builder: **Project settings** shows the **Effective turning radius**, with a hint for your drivetrain.
- Field widget and Autos & Field page: a new **No-go areas** option shows your Auto Builder project's no-go areas, hatched, outlined, and named.
- The field draws your robot at the size from your Auto Builder project when the robot code does not send its size.
- Autos & Field: an **Auto Builder** button on the Planned route card.
- Hardware page: a text setting in your hardware names class that is not a device name, such as an AprilTag family, no longer shows as **Missing**.
- Robot library: motor and drivetrain readouts now work with FTCLib, SolversLib, and NextFTC motors. Kinetic reads power, velocity, and position through the wrapper or the SDK motor inside it, shows the leader (the first motor) of a motor group, and drives NextFTC motors with setThrottle.
- Simulator: the intake stops when the robot is full or its step ends, and scoring turns it off. The example no-go areas are now named "Blue half" and "Red half".

## 1.1.0

- Robot library: topics, groups, roles, and typed handles, so the app finds your values by what they are (a pose, a battery, a shooter speed) instead of by exact names. See "Roles" in the robot API guide.
- Robot library: helpers for odometry, vision, mechanisms, motors, drivetrains, PIDF gains, and tunable constants, plus adapters for Pedro Pathing, Road Runner, VisionPortal, and Limelight code you already have.
- Robot library: competition mode. Kinetic turns itself off on the robot during a match, so it follows the Competition Manual's rules on wireless and laptops (R704 and R904).
- Robot library: an auto runner for paths made in the Auto Builder (`com.kinetic.auto`), with named commands, keep-out areas, and a pathfinder. The Auto Builder page in the app arrives in the next release.
- App: notices (toasts) now stack in their own lane and never cover cards or buttons, the theme switch uses clear sun and moon icons, and checkboxes are easier to click.
- App: many layout fixes found by the new layout audit, so no text is cut off and nothing overlaps in either theme or at small window sizes.
- Cleanup: the app's source folders now have a clearer layout, the docs were checked for broken links and team-specific wording, and the license names the author.

## 1.0.0

- First release: the dashboard, Drive Station, Test Day, Hardware, Tunables, Shooter and Vision, Autos and Field, Code and Deploy, Robot web apps, Logs and replay, and Help pages, with the robot library (`com.kinetic`) and the laptop simulator.
- Windows installer with automatic updates from GitHub Releases.
