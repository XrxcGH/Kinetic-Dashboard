# Changelog

What changed in each version of Kinetic: the desktop app and the robot library share one version number. Installed apps show these notes when they update (the notes of the GitHub release, which start from the section here). `npm run version:set` adds the section for a new version.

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
