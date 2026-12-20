# Vision-driven mechanisms

How to point a turret, the drivetrain, or an intake at what a camera sees, using the controllers Kinetic and your drive library already have. There is no separate aim controller: the camera gives an angle, your code turns it into a target, and a controller you tuned moves there. It is for any FTC team with a Limelight 3A or a USB webcam. For the camera itself, see [Vision](vision.md); for the controller, see [Mechanism control](robot-api.md#mechanism-control).

## Contents

- [The numbers the camera gives](#the-numbers-the-camera-gives)
- [Aim a turret](#aim-a-turret)
- [Aim with the drivetrain](#aim-with-the-drivetrain)
- [Aim is not a turret](#aim-is-not-a-turret)
- [Line up an intake](#line-up-an-intake)
- [Check it on the robot](#check-it-on-the-robot)
- [The example](#the-example)

## The numbers the camera gives

| Value | Meaning |
|---|---|
| `tx` | Degrees from the crosshair to the target, positive when the target is to the **right** (Limelight). |
| `ty` | Degrees from the crosshair, positive when the target is **above** it. |
| Bearing | Degrees to an AprilTag from a webcam (`ftcPose.bearing`), positive to the **left**: the opposite sign of `tx`. |
| Capture age | How old the frame is when your code reads it, in milliseconds. Limelight: `getStaleness() + getCaptureLatency() + getTargetingLatency()`. Webcam: `System.nanoTime()` minus the detection's `frameAcquisitionNanoTime`, in milliseconds. |

The same names and signs are on the [Vision](robot-api.md#vision) leaves your code publishes with `KineticVision`.

## Aim a turret

A turret runs the library's `KineticMechanismControl` with type `TURRET`, the same controller the [Mechanisms](mechanisms.md) page sets up and tunes. Give it degrees, so that a camera angle is a target as it is:

```java
KineticMechanismControl turret = Kinetic.mechanismControl("Turret", KineticMechanismControl.Type.TURRET)
        .units("deg").ticksPerUnit(TICKS_PER_DEG).continuous(360).maxPower(0.6).tolerance(1.0);
```

- `continuous(360)` is for a turret on a slip ring: it turns the shortest way around. The period is in the controller's units, so a turret in revolutions uses `continuous(1)`. A turret whose cables wrap uses `softLimits(min, max)` instead, and a target past a limit stops at the limit: when the target plus or minus 360 is inside the limits, use that one, so the turret swings around the other way.
- Targets, `position()`, and the tolerance are in degrees. Only the positions you pass to `update()` are in encoder ticks.

With the camera on the turret, the target is:

> turret target (deg) = the turret's angle when the frame was captured (deg) + sign × `tx` (deg)

The sign depends on the mount. With `tx` positive to the right, it is −1 when positive turret degrees turn the turret left (counterclockwise seen from above) and +1 when they turn it right. With a webcam's bearing, which is positive to the left, flip it.

**Use the angle at capture time, not the angle now.** A frame is already tens of milliseconds old when your code reads it, and the turret may have turned since. Adding `tx` to the angle now counts that turn twice and makes the turret overshoot. Keep the turret's angle for the last second or so, and look up the angle at now minus the capture age. The same frame read on two loops then gives the same target, so the turret settles instead of chasing its own motion.

When the camera sits on the chassis instead, facing the turret's zero, the target is sign × `tx` on its own, without the turret's angle. It is close but not exact when the camera is far from the turret's axis, because the two see the target from different spots.

Tune the turret on the [Mechanisms](mechanisms.md#tune) page first (kS from a nudge, then kP and kD with steps between two angles), and aim only after it holds a typed angle well. A motion profile (`profile(maxVelocity, maxAcceleration)`) keeps a far target from slamming the turret.

## Aim with the drivetrain

A robot without a turret aims by turning in place. The target is a heading:

> heading target = the robot's heading when the frame was captured + sign × `tx`

With headings counterclockwise positive (the FTC and Pedro Pathing convention), the sign is −1 for `tx` and +1 for a webcam's bearing. Give the target to your drive's heading controller: the Kinetic follower's rotation gains, Pedro Pathing's heading gains, or Road Runner's `headingGain`. [Drive Tuning](drive-tuning.md) measures and tunes those gains. Do not set up a `TURRET` controller for the drivetrain.

## Aim is not a turret

The simulator publishes `Aim/kP` to `Aim/kF`, `Aim/Setpoint`, `Aim/Measured`, and the other `Aim/*` values while a route runs. They belong to the heading controller of the simulator's route follower, which turns the whole robot. They are not a turret, and they stay as they are.

A turret's values are under its own name, such as `Turret/Setpoint` and `Turret/Measured`, and its gains come from the Mechanisms page. Give your turret a name other than `Aim`, so its values and the simulator's never share a prefix.

## Line up an intake

A color blob (from the SDK's `ColorBlobLocatorProcessor`, tuned with the [Color tuner](vision.md#color-tuner)) gives a box in pixels, not an angle. Turn the box's center into a bearing with the camera's focal length:

> bearing (deg, positive to the right) = atan((blob center x − principal point x) ÷ fx)

- `fx` is the focal length in pixels and the principal point is where the lens points, both from the camera's [calibration](vision.md#calibration). Without one, use the image center for the principal point and fx = (image width ÷ 2) ÷ tan(horizontal field of view ÷ 2).
- A turning intake or a wrist in degrees uses the bearing as a turret uses `tx`: its target is its angle at capture time + sign × bearing.
- An intake on a sideways slide needs a distance: offset (in) = forward distance from the camera to the game piece (in) × tan(bearing), measured from the camera's line of sight. Take the distance from a known pickup spot, or from the camera's height and the blob's vertical angle.
- A robot that drives to the piece turns with its heading controller, as in [Aim with the drivetrain](#aim-with-the-drivetrain).

On the [Mechanisms](mechanisms.md) page, set up a turning intake as a turret or an arm, and a slide as a lift, and tune it there. When no blob is in view, or the frame is old, keep the last target instead of chasing an empty one.

## Check it on the robot

1. **Robot on blocks**, the turret or intake free to move, and the Driver Hub in your hand.
2. **Sign check.** Put a target a little to the right of the camera and press aim. The turret should turn toward it. If it turns away, flip the sign.
3. **Watch it settle.** On the Mechanisms page's **Live** card, or a graph of `Turret/Setpoint` and `Turret/Measured`, the target should jump once per new frame and the turret should settle without ringing. Ringing after the turret is tuned usually means the angle now is used instead of the angle at capture time.
4. **Moving robot.** Drive slowly while aiming. A turret that lags behind needs a faster profile; one that overshoots needs more kD or a lower kP.

In competition mode, the control math keeps running and only publishing stops, so aiming works the same in a match.

## The example

[`KineticVisionAimExample.java`](../robot/examples/KineticVisionAimExample.java) is a complete TeleOp for a turret on a slip ring, with the camera on the turret. Hold the right bumper to aim, press Y to face forward, and press the left bumper to stop driving the turret. It keeps the turret's recent angles, aims from the angle at capture time, and ignores frames older than 250 ms. Its `readTarget()` is a stand-in: replace it with your Limelight or webcam code (its comment shows both). The hardware name, direction, and constants are placeholders for the values the Mechanisms page measured.
