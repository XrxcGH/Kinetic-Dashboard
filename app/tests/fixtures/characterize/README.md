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

`app/tests/characterize/mechanismFixtures.test.mjs` checks them: HOLD_PROBE's kG and kS, and kS, kV, kA, and kG from
RAMP and STEP through `tuning/characterize/derivative.ts` and `fit.ts`.

Regenerate (the same seed writes the same files):

```
powershell robot/sim/run-sim-tests.ps1 --fixtures <temp folder>
```

then copy `<temp folder>/lift-*.json`, `arm-*.json`, `flywheel-*.json`, and `characterize-index.json` here (the drive
and motor fixtures there belong to `../drive/` and the motor tests).
