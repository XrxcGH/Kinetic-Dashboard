# Drive Tuning fixtures (synthetic)

Everything here is made up: no team's real code or data.

## `drive-*.json`

Known-truth runs of every Phase 1 Drive Tuning test on the simulator's drive (`DrivePlant` behind `SimDriveIO`, through
the same test runner a robot uses). Each file holds the plant's true values (`truth`), the test and its `params`, the
loop period and jitter, the sample table exactly as `testSamples` sent it (`columns`, `rows`; four decimals, `null` for
a missing reading), and the `testResult` (`result`). `drive-index.json` lists them with the variant and whether the
test passed. Variants: `ideal` (every kind at 20 ms; the ramps, VMAX, DECEL, and PUSH_FORWARD also at 5 and 50 ms),
`lowres` (a 145.1 counts-per-turn encoder on drive encoders), `realistic` (a seeded robot within about 15% of the
defaults, with sensor noise), `sag` (a tired battery), and `tank` (drive encoders; the forward and angular ramps also on
Pinpoint pods). LOCALIZATION and the hand OTOS turns end with STOP, as in the app, so their `ok` is false.

The plant's mecanum robot has a wheelbase (`wheelbaseIn`) as well as a track width, and turns its wheels at
ω × (track + wheelbase) / 2, as Road Runner 1.0's `MecanumKinematics` and Kinetic's `KineticMecanum` do; a tank robot
turns them at ω × track / 2. `truth.turnRadiusIn` is that lever arm and `truth.rrTrackWidthIn` the track width Road
Runner turns with ((track + wheelbase) / 2 on mecanum, the track on tank). The Kinetic follower, Pedro, and Measure only
write `truth.trackWidthIn` itself: twice the measured turn radius, less the wheelbase on mecanum.

Regenerate (the same seed writes the same files):

```
powershell robot/sim/run-sim-tests.ps1 --fixtures <temp folder>
```

then copy `<temp folder>/drive-*.json` here (the other files there are the motor fixtures).

## `projects/`

Four made-up FTC projects, one per built profile with team-shaped classes (Pedro Pathing 3, Pedro Pathing 2.x, Road
Runner 1.0, and the Kinetic follower), shaped like each library's quickstart but written against Kinetic's own
stand-in classes in `com.kinetic.sim.fakes`.
The `.java` files under `TeamCode/src/main/java/com/kinetic/sim/fakes/<profile>/` are byte-identical copies of
`robot/sim/test/com/kinetic/sim/fakes/<profile>/`, which the simulator compiles (so a drive test's `testRebuild` can
build them). Change both together.
