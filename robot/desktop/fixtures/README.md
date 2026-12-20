# Desktop SDK test fixtures

Test inputs for `robot/desktop/build.sh` and `build.ps1`, compiled against the desktop SDK plus FIRST's SDK jars.

- `org/firstinspires/ftc/robotcontroller/external/samples/BasicOmniOpMode_Linear.java`, `BasicOpMode_Iterative.java`,
  and `ConceptAprilTag.java` are FIRST's sample OpModes from FTC SDK 12.0 (the OnBotJava templates in the SDK's Gradle
  artifact), copied unchanged except for LF line endings. They keep FIRST's copyright and BSD license notice at the top
  of each file. `SampleOpModesTest` runs the first two and checks that `ConceptAprilTag` compiled, and
  `FtcEventLoopTest` takes `ConceptAprilTag` through INIT with the inert vision portal.
- `config/`: generic robot configuration XML files (and one `kinetic-sim.json` golden file) for the configuration
  reader's tests and for the simulated robot the tests boot (`sample-robot.xml`).

Fixtures hold no team data.
