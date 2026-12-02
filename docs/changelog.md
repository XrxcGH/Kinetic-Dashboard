# Changelog

What changed in each version of Kinetic: the desktop app and the robot library share one version number. Installed apps show these notes when they update (the notes of the GitHub release, which start from the section here). `npm run version:set` adds the section for a new version.

## Unreleased

- The **Auto Builder** is in the left menu now, under **Tune**, right after **Autos & Field**. Draw paths, build autos, and send them to the robot without a redeploy.
- Field widget and Autos & Field page: a new **No-go areas** option shows your Auto Builder project's no-go areas, hatched, outlined, and named.
- The field draws your robot at the size from your Auto Builder project when the robot code does not send its size.
- Auto Builder: field labels such as LOAD and HIVE no longer sit on tile numbers or marks.
- Autos & Field: an **Auto Builder** button on the Planned route card.
- Project settings: **Effective turning radius**, with a hint for your drivetrain.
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
