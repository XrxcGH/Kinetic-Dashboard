# Mechanism characterization fixtures (synthetic)

Everything here is made up: no team's real code or data.

## `lift-*.json`, `arm-*.json`, `flywheel-*.json`

Known-truth runs of the mechanism tests HOLD_PROBE, RAMP, and STEP (MECHANISM-TOOLS-SPEC §4.3, §4.4) on the simulator's
plants, through the same `MechanismTests` and test runner a robot uses (`SimTuneIO` over `SimMotor`s). FixtureGen's
mechanism section (`robot/sim/test/com/kinetic/sim/MechanismFixtures.java`) writes them. Each file holds:

- `kind` (`mechanismTest`), `synthetic` (always `true`), `name`, `mechanism` (`lift`, `arm`, or `flywheel`), `test`,
  `variant`, and the test's `params` (units, ticks per unit, calibration, and soft limits, as the app sends them);
- `seed`, `loopDtS` (5, 20, or 50 ms), `jitter` (a fraction of the loop period), `substepS` (the plant's 1 ms step), and
  `faults` (the `SimFaults` flags that were on);
- `truth`: the plant's true values (kS, kV, kA, and kG for a `KvKaPlant`; kG and kS worked out from the mass, spool or
  arm, motor, and friction for an `ElevatorPlant` or `ArmPlant`; kV and kA from the motor and inertia for a
  `SimpleMotorPlant` flywheel), with the battery sag, backlash, encoder resolution, and hub velocity window and quantum;
- `columns` and `rows`: the sample table exactly as `testSamples` sent it (`tNanos`, `power`, `batteryVolts`,
  `appliedVolts`, `position`, `velocity`, `aux1`, `aux2`; four decimals, `null` for a missing reading). A row's power is
  the one sent after that loop's reads, so it acts until the next row;
- `result`: the `testResult` (`ok`, `message`, `values`, `fault`).

`characterize-index.json` lists them with the test, variant, loop period, faults, whether the test passed, and the row
count.

The sweep, by file name (the `variant` field is in parentheses where it differs): plain `<mechanism>-<test>-dt<ms>`
files are `ideal`, at 5, 20, and 50 ms for each mechanism's RAMP; `uniform` (a 5 ms loop with no jitter, for the
derivative agreement checks); `lowres` (a 145.1 counts-per-turn encoder); `hub` (a slower hub velocity window and a
coarser quantum); `noise` (a random force on the lift); `sag` (a tired battery); `encoder-dead` and `reversed-encoder`
(`faulted`: runs the fit must refuse); `backlash` (arm gears with play); `wrap` (a flywheel encoder fast enough that the
hub's 16-bit velocity wraps); `motor` (`physics`: a flywheel on a catalog-style motor model instead of known gains); and
`elevator` and `armplant` (`physics`: HOLD_PROBE on the physical `ElevatorPlant` and `ArmPlant`).

## Phase 2: the flywheel tools and Measure automatically in both directions

The same section also writes these (the `variant` field is in parentheses):

- The launcher, a physics flywheel (the synthetic bare motor on a heavier wheel, the same as the simulator's mechanisms
  profile), with the mentor's power cap, `onBlocks`, and gains rounded from its truth in `params`:
  `flywheel-step-first-order-dt20` (`physics`: a 4 V STEP held 5 s, about five time constants, to steady speed),
  `flywheel-max-speed-dt20`, `flywheel-coast-dt20` (a FLOAT spin-down until the wheel stops), and
  `flywheel-exercise-dt20` (`physics`). Their `truth` adds `firstOrder` (above kS, the steady speed is `K` units/s per
  volt, with time constant `tauS`) and `coast` (the FLOAT deceleration in units/s² is `viscousPerS` × speed plus
  `coulombRevPerS2`; there is no squared term).
- `flywheel-burst-dt5`, `-dt20`, and `-dt50` (`load`): BURST with three game pieces, each fed by the feeder motor into
  a `FlywheelLoad` on the launcher, so the encoder sees a real dip per ball. `truth` adds the `load` (ball mass, wheel
  radius, exit speed ratio, efficiency, feed-in speed, and contact time), `dipAtSetpointFrac` (the drop one ball makes
  at the shot speed), and `ballsLaunched` and `ballsJammed`. At 5 ms the loop outruns the hub's velocity window: the
  speed crosses back below the band just after a recovery, so the raw dip count reads 5 for 3 fed (the case a
  refractory time in dip calibration handles). `flywheel-burst-feed-jam-dt20` (`faulted`, `feedJam`): only the first
  ball goes in, so BURST counts 1 dip for 3 fed (what the Counted versus fed check fails on).
- `lift-measure-*-dt20` and `arm-measure-*-dt20` (`measure`): Measure automatically on the KvKa lift and arm in both
  directions, run back to back on one bench the way the panel runs them: `-ramp` (the quasistatic RAMP forward and
  reverse; 1 V/s on the lift, 1.5 V/s on the arm), `-step-forward`, then `-step-reverse` (4 V for up to 1.5 s, the
  reverse step ending early near the lower soft limit). Each has `session` (its `id`, and `run`, which is 1, 2, or 3),
  and each run starts where the last left the mechanism (its `startTicks` is the last run's `endTicks`). The session's
  loop timing has its own seed, so its runs are not copies of the single runs.

`app/tests/characterize/mechanismFixtures.test.mjs` checks them: HOLD_PROBE's kG and kS, and kS, kV, kA, and kG from
RAMP and STEP through `tuning/characterize/derivative.ts` and `fit.ts`.

Regenerate (the same seed writes the same files):

```
powershell robot/sim/run-sim-tests.ps1 --fixtures <temp folder>
```

then copy `<temp folder>/lift-*.json`, `arm-*.json`, `flywheel-*.json`, and `characterize-index.json` here (the drive
and motor fixtures there belong to `../drive/` and the motor tests).
`robot/sim/test/com/kinetic/sim/MechanismFixturesTest.java` checks that the section writes the same bytes twice with the
same seed.
