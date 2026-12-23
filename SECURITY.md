# Security

## Reporting a problem

Please report security problems privately, not in a public issue. Use GitHub's private vulnerability reporting on this repository: open the [Security tab](https://github.com/XrxcGH/Kinetic-Dashboard/security) and choose **Report a vulnerability**. We aim to reply within 7 days.

**Safety comes first.** If Kinetic or its robot library can make a robot move when it should not (after STOP, against the Driver Station, in competition mode, or after the app has let go), say so in the first line of the report. Those reports are handled before any other.

Report the same way if you find private data in the repository or its history, such as an email address, a person's contact details, or a team's private data.

## What Kinetic is built to resist

Kinetic is a desktop app that talks to a robot over the robot's Wi-Fi or a USB cable, and a robot library that runs inside a team's robot code. Its threat model:

- **The Driver Station stays in charge.** Kinetic never disables the Driver Station, and a real Driver Station gamepad overrides the laptop gamepad. The laptop gamepad lets go 0.5 s after its last message. This holds when the robot's Kinetic server stops too (competition mode) from robot library 1.9.14; an older library can keep the last values until the OpMode stops. The Device Tester's motor commands stop after 1 s without a refresh, and every Drive Tuning test stops when the app's heartbeat stops.
- **Competition mode keeps Kinetic off the robot.** While it is on, the app makes no robot connection and runs no adb command. Once the robot is told (by the app, or by the Driver Station OpMode **Kinetic Competition Mode**), its Kinetic server stays off until that OpMode turns it back on.
- **The robot's network is the boundary.** The Kinetic server on the robot has no password of its own: anyone who has joined the robot's Wi-Fi can use it the way the app does. Keep the robot's Wi-Fi password private. A website open in a browser on that network cannot open the robot's live connection, which starts and drives the robot; an HTML file opened from the laptop's own disk, or a page served by the laptop itself, may still be able to. A way to reach the server from outside the robot's network, or to use it to run code on the robot, is a problem to report.
- **Files and robot data are data.** Layouts, recordings, season packs, checklists, and everything a robot sends are read as data. One that can run code on the laptop, or make Kinetic read or write files it was not asked to, is a problem to report.
- **Your code changes only when you say so.** Writing a tuned value back into Java source shows the change first and edits only the value. Builds and deploys run only when you start them.
- **Updates come only from this repository.** Installed copies update from this repository's GitHub Releases, and a release reaches users only after the maintainer reviews its draft and publishes it.
- **Read-only checks.** The CI and sign-off workflows read the repository and write nothing. Only the release workflow, run for a version tag, writes: it creates a draft release.

## Supported versions

Only the latest release gets fixes. The app and the robot library share one version number, so keep the library in your robot code at the app's version (**Update Kinetic in this project**, in **Settings > About**, updates it).
