# Desktop SDK tests

JUnit 4 tests for the desktop SDK in `robot/desktop/sdk/src` and the robot configuration reader in
`robot/desktop/config/src`, plus the drift tests that keep each replacement a drop-in for the real SDK or library class
it shadows. Run them with `robot/desktop/build.ps1` (Windows) or `robot/desktop/build.sh`; both end in OK or FAIL, and
the full log is `robot/desktop/out/test.log`. Everything comes from the local Gradle cache; nothing is downloaded.

## What the build passes the tests

- The class path: the test classes, FIRST's sample fixtures, the desktop SDK, the configuration reader, the R classes
  generated from the AARs' `R.txt` (`out/r`), FIRST's SDK jars, any library jars named by `KINETIC_DESKTOP_LIB_JARS`,
  and JUnit. The desktop SDK comes before the real jars.
- `kinetic.desktop.root`: an empty folder, `out/sim-root`, recreated on every run.
- `kinetic.desktop.codePath`: the test classes, the fixtures, and the jars. This is what FIRST's class scan (and
  Sloth's) treats as the APK, so the test OpModes and hooks are found.
- `kinetic.desktop.values`: FIRST's AARs, for string values such as "Stop Robot".
- `kinetic.desktop.config`: `robot/desktop/fixtures/config/sample-robot.xml`.

The JVM reads these from a java argument file (`out/junit.args`): the class path is long and appears twice, and a
Windows command line can cut it short without an error.

## What runs

- `com.kinetic.desktop.drift.DriftTest`: every desktop class that shadows a jar class keeps the real superclass,
  interfaces, and public and protected members; every member reference from every jar still resolves; the
  members libraries reach by reflection (Sinister's registry swap, the device-tag table, `EventLoopManager.changeState`)
  are there.
- `com.qualcomm.ftccommon.FtcEventLoopTest`: one simulated robot boots in FIRST's order with the app hooks, sends
  the OpMode list and active config, runs a LinearOpMode and an iterative OpMode through INIT, START, and stop,
  and takes FIRST's ConceptAprilTag sample through INIT with the inert vision portal.
- One test class per replaced or stand-in type: Android shims, class loaders, resources, `org.json`, the XML
  parser and serializer with FIRST's config reader, the device-tag table, the OpMode registry, the network
  handler and device name, `AppUtil`, and vision (portal, AprilTag processor, webcam, Limelight 3A).
- `com.kinetic.desktop.SignatureDriftTest`: every desktop class that shadows an FTC SDK class, compared from class
  files against the SDK jars: class shape and run-time class annotations, public and protected members, non-public
  members that kept SDK or library classes reach, and the `reach` and `extra` rules in `drift-rules.txt`.
- The desktop SDK core (`OpModeLifecycleTest`, `HardwareMapTest`, `RobotLogTest`, `SampleOpModesTest`, and the
  `hardware` tests) and the configuration reader (`config/RobotConfigXmlTest` and `config/DeviceLookupTest`).
