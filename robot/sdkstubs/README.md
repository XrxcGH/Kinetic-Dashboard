# FTC SDK stubs (compile check only)

These files let `robot/examples/check-examples.ps1` (Windows) and `check-examples.sh` (macOS, Linux, and Git Bash)
compile the Kinetic examples and generated mechanism code as Java 8 without Android Studio, Gradle, or the FTC SDK.

- **Signatures only.** Each type has the public names, parameter types, and return types of the FTC SDK API (checked
  against SDK 12.0), and every body throws. Nothing here is SDK source code, and nothing here runs.
- **Not for robots.** Never copy these files into TeamCode or a robot project; the real SDK provides these types. The
  installer does not ship this folder.
- **A subset.** Only the types and members that the examples and the code generator use are here (motors, servos,
  digital channels, voltage sensors, gamepads, telemetry, OpModes, and the angle and current units). Members whose
  types are not stubbed (controllers, motor configuration types, and similar) are left out; each file's header says
  which ones.
- **`probe/StubProbe.java`** is a self-check: two OpModes that call the stubbed SDK members together with the public
  Kinetic API. If a stub drifts from what team code calls, it fails there first.

To add a type or member, copy its signature from the public FTC SDK API (the javadoc or the published RobotCore library),
give it a body of `throw new RuntimeException("Stub!");`, use it in `probe/StubProbe.java`, and run `check-examples`.
