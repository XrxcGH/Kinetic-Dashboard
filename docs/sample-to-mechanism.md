# From an SDK sample to a Kinetic mechanism

Most FTC teams meet motor control through a basic linear OpMode: set a motor to a target, loop until it gets there, and print a few numbers. That pattern works for a first test, but it tangles the hardware, the control math, and the driver's buttons into one long `runOpMode`. A Kinetic mechanism splits them into three small parts, so the same lift, arm, flywheel, or roller can be tuned on the [Mechanisms](mechanisms.md) page, reused in autonomous, and read the same way in every OpMode.

This guide shows the path with five small samples. They are independent rewrites of common patterns, written for Kinetic: no FTC SDK sample code is copied. Every file is in the Kinetic repository under [`robot/examples/samples/`](../robot/examples/samples/), compiles against the SDK stubs, and uses only generic hardware names that you change to match your configuration.

## The three parts

| Part | What it holds | Where it lives |
|---|---|---|
| Mechanism class | The motor, its direction and zero-power behavior, the named setpoints, and one `KineticMechanismControl`. | `teamcode/mechanisms/` |
| OpMode | The driver's buttons, telemetry, and one `update()` call per loop. | `teamcode/` |
| Constants | Gains, limits, and speeds as `@KineticTunable` static fields, so the app can edit them live. | Top of the mechanism class |

The controller, [`KineticMechanismControl`](robot-api.md), turns a goal into motor power each loop. You give it the position (in encoder ticks), the velocity (in ticks per second), and the battery volts; it returns a power from -1 to 1. Gains are in volts, so the same numbers keep working as the battery drains.

## Before and after

A typical sample drives a lift like this: set a target position, switch the motor to run to that position, set a power, and loop while `isBusy()`. The result moves, but it has no motion profile, no gravity hold, and no way to retune without a redeploy.

The Kinetic version of the same lift is a mechanism class plus a short OpMode:

```java
SampleLiftMechanism lift = new SampleLiftMechanism();
lift.init(hardwareMap);                      // once, in init
waitForStart();
while (opModeIsActive()) {
    if (gamepad1.y) lift.goTo(SampleLiftMechanism.Setpoint.TOP);
    lift.update();                           // exactly once per loop
}
```

Three rules hold for every sample:

1. Call `init(hardwareMap)` once, before `waitForStart()`. Nothing moves during INIT.
2. Call `update()` exactly once per loop. It reads the sensors, runs the controller, and sets the motor power.
3. Everything else (`goTo`, `stop`, `runIn`) only changes the goal. It is safe to call every loop, because the same goal again does not restart a move.

## The samples

Each sample is a mechanism class and an OpMode that drives it. All of them share `SampleBattery.java`, which reads the battery voltage at most every 100 milliseconds, because a voltage read is slow.

| Sample | Pattern it replaces | What it shows |
|---|---|---|
| `SampleLiftMechanism` and `SampleLiftOpMode` | A lift driven to positions | A motion profile, a constant gravity hold (`Gravity.STATIC`), and soft limits. |
| `SampleArmMechanism` and `SampleArmOpMode` | An arm that must hold its angle | A gravity hold that follows the angle (`Gravity.COSINE`) and `cosineZero`. |
| `SampleFlywheelMechanism` and `SampleFlywheelOpMode` | A flywheel at a target speed | `velocityRamp`, `atSpeedBand`, optional `bangBang`, and a feeder that runs only at speed. |
| `SampleRollerMechanism` and `SampleRollerOpMode` | An intake roller | Open-loop power through the controller, so the roller still shows up in the app. |
| `SampleTurretMechanism` and `SampleTurretOpMode` | A turret that turns past one full circle | `continuous(360)`, so a move always takes the shortest way around. |

### A lift

The lift assumes it rests on its bottom stop at INIT, so zero is the encoder reading there. It sets `Gravity.STATIC`, because a lift needs the same hold volts at every height. For a limit switch and homing, start from `robot/examples/mechanisms/LiftMechanism.java`, which the Mechanisms page generates.

### An arm

An arm differs from a lift in one line: `control.gains().gravity(KineticGains.Gravity.COSINE).cosineZero(HORIZONTAL_DEG, 180 / Math.PI)`. The hold volts are largest when the arm is horizontal and zero when it points straight up or down. Measure angles up from the horizontal, and set `HORIZONTAL_DEG` to the angle your code calls horizontal.

### A flywheel

Three controller options shape the spin-up:

- `velocityRamp(maxAccel)` limits how fast the speed reference climbs, so the battery does not sag when the flywheel starts.
- `atSpeedBand(belowFrac, aboveFrac, floor)` defines "at speed" as a band that can be wider above the target than below it. `atSpeed()` is true inside the band, and the sample's feeder runs only then.
- `bangBang(true, scale)` sends full power below the target and mostly feedforward above it. It needs the motor's zero-power behavior set to `FLOAT`, which the sample does in `init`.

### A roller

A roller has no position to hold, so the sample uses `control.power(...)`. The controller still clamps the power to `MAX_POWER` and publishes it, so the roller appears on the Mechanisms page and in graphs like any other mechanism.

### A turret

`continuous(360)` wraps every angle at 360 degrees. From 350 degrees, a move to 10 goes 20 degrees forward, not 340 back. Soft limits do not apply while it is on, so use it only for a turret on a slip ring.

## The hub PIDF alternative

[`KineticFlywheelHubPidfExample.java`](../robot/examples/KineticFlywheelHubPidfExample.java) holds a flywheel speed a different way: the motor controller in the hub runs its own PIDF loop, and the OpMode only calls `setVelocity`. Compare the two:

| | Kinetic controller (`KineticFlywheelExample`) | Hub PIDF (`KineticFlywheelHubPidfExample`) |
|---|---|---|
| Where the loop runs | In your OpMode loop, with volts and feedforward. | In the hub, at its own rate. |
| Motor mode | `RUN_WITHOUT_ENCODER` | `RUN_USING_ENCODER` |
| Gains | Volts (kS, kV, kA, kP), so battery sag is compensated. | The hub's P, I, D, and F, in the hub's own units. |
| Starting point | Measure on the Mechanisms page. | F is 32767 divided by the motor's top speed in ticks per second. |

The hub example still publishes the speed as a mechanism, so the Tunables page and the graphs work the same. Pick one loop per motor: if code switches a motor that Kinetic's controller drives into `RUN_USING_ENCODER`, the hub runs its own loop under it and the gains no longer fit.

## Using a sample

1. Copy the sample's OpMode into `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/`.
2. Copy its mechanism class and `SampleBattery.java` into the `mechanisms` folder next to it.
3. Change the hardware name constants and the `FORWARD` or `REVERSE` directions to match your robot.
4. Rename the classes to fit your robot. Names such as `Sample Lift` show in the Driver Station's OpMode list.
5. Run **Kinetic Mechanism Tuning** from the [Mechanisms](mechanisms.md) page to measure the gains. Every value in a sample is a starting point.

Safety: keep hands, loose clothing, and game pieces clear of anything that moves, put the robot on blocks for anything that spins, and keep one person at the Driver Station ready to press STOP.

## Checking that the samples compile

From `robot/examples`, run `check-examples.ps1` on Windows or `sh check-examples.sh` on macOS and Linux. It compiles every example, including the `samples` folder, as Java 8 against the Kinetic library and the SDK stubs, without Android Studio.

## Where to go next

- [Mechanisms](mechanisms.md): set up, measure, and tune a mechanism one step at a time.
- [Tuning](tuning.md): live constants, saving them on the robot, and writing them back into code.
- [Robot API](robot-api.md): every method of `KineticMechanismControl`, `KineticMechanism`, and `Kinetic.controls`.
