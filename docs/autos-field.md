# Autos and the field

The **Autos & Field** page is for running and checking autonomous routes and odometry.

## The field

The robot code sends its pose (`Kinetic.pose("Robot", x, y, heading)`) and the path it is following. The field view shows:

- the robot outline with its heading, and a fading **trail** colored by speed;
- the **path** being driven, the **target** pose it holds, and the chosen route's **start pose** as a ghost;
- a second pose, for example the vision estimate, and the distance between the two;
- the **BIOBUZZ 2026-27 field** (141.35 in square, 23.5 in tiles): the HIVE frame, its feet and keep-out, both alliances' UP and DOWN cells with their tag IDs and aim points, the FLOWERs, GARDENs, and LOADING ZONEs. Kinetic generates it from the robot code's own field model (the CAD-derived numbers the route planner uses), so the drawing and the robot agree to the hundredth of an inch;
- anything else the robot draws (`Kinetic.field(...)`), such as the aim line.

Tools: turn the view to look from the RED or the BLUE side, hover for coordinates, **measure** (click two points for the distance and angle), drop labeled **markers**, set a **reference point** to read drift, and clear the trail.

## Check odometry

1. Click **Reset reference** on the odometry readout.
2. Push the robot a known distance along a tape (for example 48 in forward, then 48 in left).
3. Read **distance since reset**. It should match the tape within about 1 in.

After an autonomous path test, the readout shows how far the robot ended from where it started.

## Pick and run an auto

- Every **chooser** the robot offers (for example **Route** and **Alliance**) appears as a dropdown or as buttons. The robot's own menu (D-pad) keeps working; whichever changed last wins.
- The Autonomous OpModes are listed with **INIT**, **START** (with a 30-second countdown), and **STOP**.
- Telemetry lines with READY, REFUSED, PROBLEM, Waiting, or Stopped are highlighted, so a refused route is obvious.

Stay next to the robot with the Driver Station in hand while an auto runs.
