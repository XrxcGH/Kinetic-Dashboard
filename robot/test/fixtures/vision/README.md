# Vision estimator fixtures

Synthetic odometry and vision streams for the pose estimator (`KineticPoseEstimator`, VISION-TOOLS-SPEC §3.4 and §7).
This folder is the only copy: the Java estimator tests and the app's TypeScript parity test read it directly, the
same way the Auto Builder tests read `robot/test/fixtures/auto`. Every value is made up. No team code, no measured
field CAD, and no official tag layout went into them, so they work the same for any FTC team.

Do not edit the JSON by hand. `robot/test/com/kinetic/vision/VisionFixtureGen.java` writes every fixture file, and
`VisionFixturesTest` fails if a file differs from what the generator writes. The one other file,
`parity-expected.json`, is the Java estimator's replay of every fixture (see "Parity" below).

## Regenerate

From the repository root, after changing the generator:

```powershell
powershell robot\test\run-tests.ps1
java -cp robot/test/out com.kinetic.vision.VisionFixtureGen robot/test/fixtures/vision
powershell robot\test\run-tests.ps1
```

The first run compiles everything into `robot/test/out` (the byte check fails until the files are rewritten). The
generator then rewrites all nine files, and the second run checks them. A run without changes rewrites the files byte
for byte: each fixture has a fixed seed, the math uses `StrictMath`, and numbers are printed by the generator's own
formatter (at most four decimals, never an exponent), so the output does not depend on the JDK or the computer.

## Fixtures

| File | Odometry and vision frames | What it is built to show |
|---|---|---|
| `truth.json` | pedro, pedro | Perfect odometry and lightly noisy vision; every frame is `ACCEPTED` |
| `drift.json` | pedro, pedro | Odometry drifts about 11 in over 10 s on a loop; every frame is `ACCEPTED`, and the fused error should stay under the odometry-only error |
| `latency.json` | pedro, pedro | Exactly 100 ms latency at about 40 in/s from a start pose 2.8 in off; frames carry caller std devs; two `STALE` frames after a camera stall |
| `bump.json` | pedro, pedro | An 11.3 in bump that odometry misses: nine `JUMP` frames (three times `recoverFrames`, because the robot drives), then an `ACCEPTED` recovery frame |
| `spin.json` | pedro, pedro | A full turn in place at 360 deg/s, crossing pi: `SPINNING` frames, then a heading that vision must fix |
| `out-of-order.json` | pedro, pedro | Late frames captured before the frame just accepted (`OUT_OF_ORDER`) and one frame older than the buffer (`TOO_OLD_FOR_BUFFER`) |
| `out-of-field.json` | ftc, ftc | Glitch frames past a wall or a corner (`OUT_OF_FIELD`) and one frame inside the margin that is `ACCEPTED` |
| `pedro-ftc.json` | pedro, ftc | Pedro odometry with FTC vision in the quarter of the field where FTC numbers are negative; unconverted, every frame would be out of field |
| `gates.json` | pedro, pedro | Every threshold gate on: `NO_TAGS`, `LOW_AREA`, `TAG_NOT_ALLOWED`, `HIGH_STDDEV`, `DISABLED`, `RATE_LIMIT`, `STALE`, and `MOVING` |

Together they cover all 14 decisions.

## Format (formatVersion 1)

Units are inches and radians (CCW-positive, wrapped to -pi..pi). Times are nanoseconds on a `System.nanoTime()`-like
clock that starts at 5,000,000,000 ns. The loop runs at 50 Hz with up to 2 ms of jitter.

| Key | Meaning |
|---|---|
| `fixture`, `description`, `seed`, `generator` | Name, what the stream shows, the random seed, and the generator path |
| `frame` | Frame of `truth`, `odometry`, `start`, and the estimator output (`estimator.frame(...)`) |
| `visionFrame` | Frame of the vision poses (`estimator.visionFrame(...)`) |
| `fieldSizeIn` | Field size S for frame conversion (144) |
| `targets` | The decisions this fixture has frames built for, in constant order |
| `gates` | Thresholds the intents assume: `bufferSeconds`, `maxAgeMs`, `maxRangeIn`, `maxJumpIn` and `recoverFrames`, `maxSpinDegPerSec`, `maxSpeedInPerSec` (0 = off), `minArea` (0 = off), `allowedTags` (null = all), `fieldBounds` as [halfWidthIn, halfLengthIn, marginIn] (null = off), and `minIntervalMs` (0 = off) |
| `weights` | Starting weights: `visionStdDevs`, `multiTagScale`, and `distanceScaleIn2` are the spec §3.4 defaults, and `odometryStdDevs` is a starting guess (the spec gives no default). A test may tune these; the intents do not depend on them |
| `model` | How the streams were made: start pose offset, odometry scale and drift errors, the bump, and the vision noise (Gaussian, clamped at 3 sigma; the position sigma grows by `1 + d²/kd` with the average tag range and is multiplied by 0.6 for two tags) |
| `start` | The first odometry pose; call `reset(start)` before the first loop |
| `stats` | Odometry-only error against the truth on the loop rows (RMS, max, and final), the loop count, and the frame count |
| `columns`, `truth`, `odometry` | One row per loop: `[tNs, xIn, yIn, headingRad]`. Both lists share the same times |
| `vision` | One object per frame, in arrival order (below) |

Each vision frame:

| Key | Meaning |
|---|---|
| `t` | Loop time when the frame reaches the code; always equal to an odometry row's time |
| `capture` | `captureNanoTime` (the age is `t - capture`) |
| `x`, `y`, `heading` | The vision pose in `visionFrame` |
| `tagCount`, `tags` | Tag count and ids (synthetic ids 1 to 8; 11 is a stray tag) |
| `rangeIn`, `area` | Average tag range and target area (percent of the image) |
| `std` | Caller std devs `[xIn, yIn, headingRad]` for the ten-argument `addVision`, or null for the seven-argument form |
| `enabled` | The value to pass to `enabled(...)` before this frame |
| `intent` | The decision the frame was built for, as the Java constant name (`ACCEPTED`, `JUMP`, and so on), or null when it depends on tuning (frames next to a spin or a dash, and frames while the pose settles after a bump) |

## Replay

Configure the estimator from the file first: `frame` and `visionFrame`, every entry in `gates` (skip `fieldBounds`
when it is null, and pass `allowedTags` as is, null included), and `weights`. Then call `reset(start)`. The odometry
rows are the localizer's own uncorrected poses, so a replay gives the same fused pose in SHADOW and APPLY.

For each odometry row in order, call `addOdometry(x, y, heading, t)`. Then, for each vision frame whose `t` equals
that row's time, in file order, call `enabled(frame.enabled)`, `visionTags(tags, tagCount)`, and `addVision(...)` with
`capture`, `tagCount`, `rangeIn`, and `area` (plus `std` when it is not null).

A frame with an intent fails that one gate by a clear margin and passes every other gate by a clear margin, so the
order the estimator checks its gates in never changes the decision. `VisionFixturesTest` checks this from the rows
alone. Two notes on its rules: `JUMP` is checked against the odometry pose at capture time, and a `TOO_OLD_FOR_BUFFER`
frame is older than both `bufferSeconds` and a ring buffer of `100 × bufferSeconds` loops.

## Parity

`parity-expected.json` holds what `KineticPoseEstimator` does with every fixture, for the app's TypeScript port
(`app/src/tuning/poseFusion.ts`): a SHADOW replay (reason codes, counts, the fused pose after each loop, and each
frame's innovation and d² when it reaches the JUMP check) and an APPLY replay with a team that calls
`setPose(fused)` on every correction. `robot/test/com/kinetic/KineticPoseEstimatorParityTest.java` writes it and fails
when it no longer matches the estimator; `app/tests/vision/poseFusion.test.mjs` fails when the port does not match it
(values within 1e-6). After a change to the estimator math, run the library tests once, then:

```powershell
java -cp robot/test/out com.kinetic.KineticPoseEstimatorParityTest robot/test/fixtures/vision
```

and update the port until the app test passes.
