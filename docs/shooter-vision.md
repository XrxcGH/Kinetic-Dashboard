# Shooter and vision

The **Shooter & Vision** page puts everything for aiming and shooting on one screen: the Limelight, the shot table, the flywheel, and a trajectory estimate.

## Limelight

- **Camera**: the live Limelight image through the robot, with a crosshair. If it stays black, check the Limelight's green light and the blue USB 3 port, then **Reconnect**.
- **Readout**: target found (✓ / ✕), **tx** with an aim bar that turns green when the target is centered, **ty**, **ta**, the tag ids it sees, the range, and the frame rate.
- **Limelight UI**: the full Limelight web page (pipelines, exposure, tag filters) opens on **Robot Web Apps**, forwarded through the robot. Download the pipeline afterward and keep it with your code.

## Shot table

The shot table is the list of flywheel speeds per distance that the robot interpolates between. Kinetic finds it by itself (a tunable named `SHOT_TABLE`).

| You can | How |
|---|---|
| See it | The chart shows each row as a point and the line the robot follows between rows, with a marker at the current range and speed. |
| Edit it | Change a row, add one, delete one, sort by distance. Kinetic warns when rows are out of order. |
| Record a row | Drive (or carry) the robot to a spot, find the lowest speed that scores, and click **Record row**: it takes the live range and target speed. |
| Try it live | **Send to robot**. Most code reads the table at INIT, so INIT again. |
| Keep it | **Save on robot** (survives restarts), then **Write to code** at the end of the day (shows the change to `SHOT_TABLE` first). |

### Shot session

The **Shot session** panel follows a typical tuning session: each recorded row gets the taped distance and the result (scored, high, short, or wide) and a note. Export the session as markdown or CSV.

For a robot with a Shooter Tuner OpMode wired to Kinetic (like team 38063's), the speed, the range, flywheel on/off, and **Record row** work from the laptop, and the recorded rows appear in the list.

## Flywheel tuning

The **Flywheel tuner** graphs the target and the measured speed with the at-speed band, measures how fast the wheel gets to speed and how deep it dips when a ball goes through, and edits the flywheel PIDF gains next to the graph. Gains applied at INIT need an INIT to take effect.

## Trajectory estimate

Enter the wheel size, encoder ticks per turn, a slip factor, the launch angle, and the exit and target heights. Kinetic draws the ball's path for the current speed and finds the speed needed for a distance. Use it to pick starting speeds; the shot table measured on the field is the truth.
