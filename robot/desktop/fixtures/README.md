# Desktop SDK test fixtures

Test inputs for `robot/desktop/build.sh` and `build.ps1`, compiled against the desktop SDK plus FIRST's SDK jars.

- `org/firstinspires/ftc/robotcontroller/external/samples/BasicOmniOpMode_Linear.java`, `BasicOpMode_Iterative.java`,
  and `ConceptAprilTag.java` are FIRST's sample OpModes from FTC SDK 12.0 (the OnBotJava templates in the SDK's Gradle
  artifact), copied unchanged except for LF line endings. They keep FIRST's copyright and BSD license notice at the top
  of each file. `SampleOpModesTest` runs the first two and checks that `ConceptAprilTag` compiled (running it needs the
  vision stand-ins).

Fixtures hold no team data.
