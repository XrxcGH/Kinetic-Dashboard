# Desktop SDK tests (FS1b)

JUnit 4 tests for the desktop SDK in `robot/desktop/sdk/src`, plus the drift test that keeps each replacement a
drop-in for the real SDK or library class it shadows. Until FS1a's `robot/desktop/build.ps1` and `build.sh` land,
compile and run them by hand as below. Everything comes from the local Gradle cache; nothing is downloaded.

## Inputs

- `CP`: the SDK and library runtime jars (as Gradle resolves them for a team project), then the team project's
  non-namespaced `R.jar` (`TeamCode/build/intermediates/compile_and_runtime_not_namespaced_r_class_jar/debug/processDebugResources/R.jar`).
- `JUNIT`: `junit-4.13.2.jar` and `hamcrest-core-1.3.jar` from `~/.gradle/caches/modules-2/files-2.1`.
- `AARS`: FIRST's 12.0.0 AARs under `~/.gradle/caches/modules-2/files-2.1/org.firstinspires.ftc` (string values).

**Use java argument files (`@file`).** The class path is about 11,000 characters; passed twice on a Windows command
line (class path and code path) it is cut short without an error, and classes such as `R$string` then fail to load.

## Commands (JDK 17)

```sh
# 1. the desktop SDK (Java 8 bytecode, like the robot)
javac --release 8 -nowarn -encoding UTF-8 -Xlint:-options -cp "$CP" -d out/sdk @sdk-sources.txt

# 2. the tests and the FIRST sample fixture
javac -nowarn -encoding UTF-8 -cp "out/sdk;$JUNIT;$CP" -d out/test @test-sources.txt
#    test-sources.txt = robot/desktop/test/**/*.java + robot/desktop/fixtures/samples/**/*.java

# 3. run (put these lines in run.args and call: java @run.args org.junit.runner.JUnitCore <test classes>)
-Dkinetic.desktop.root=<empty scratch folder>
-Dkinetic.desktop.codePath=out/test;<CP>
-Dkinetic.desktop.values=<AARS, joined with ;>
-Dkinetic.desktop.config=robot/desktop/fixtures/config/sample-robot.xml
-cp out/test;out/sdk;<JUNIT>;<CP>
```

The desktop SDK must come before the real jars on the class path. The code path is what FIRST's class scan (and
Sloth's) treats as the APK, so it must include the test classes for the test OpModes and hooks to be found.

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
