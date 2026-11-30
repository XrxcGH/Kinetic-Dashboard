# Robot API

Everything is a static method of `com.kinetic.Kinetic`. Every call is cheap, thread-safe, safe to call every loop, and never throws into your code. Calls made before the server starts are kept and applied when it starts.

Topic names use `/` to make folders, for example `Shooter/VelocityTps`.

## Send values

| Call | Shows up as |
|---|---|
| `Kinetic.put(String name, double v)` | A number: graph, number, gauge, bar. |
| `Kinetic.put(String name, boolean v)` | True/false: a green ✓ / red ✕ boolean box. |
| `Kinetic.put(String name, String v)` | Text. |
| `Kinetic.put(String name, double[] v)` | A number list. |
| `Kinetic.put(String name, String[] v)` | A text list. |
| `Kinetic.putJson(String name, String json)` | Any JSON (advanced). |

Telemetry is captured without any call: `telemetry.addData("Flywheel", v)` becomes the topic `Telemetry/Flywheel`.

## The field

Inches and radians. The default frame is Pedro Pathing's (0 to 144 inches, origin in a field corner); call `Kinetic.setFieldFrame("ftc")` once for the FTC frame (origin at the field center).

| Call | Draws |
|---|---|
| `Kinetic.pose("Robot", x, y, heading)` | A robot with a heading arrow (topic `Field/Robot`). Use other names for more poses, for example `"Vision"` or `"Target"`. |
| `Kinetic.path("Path", new double[]{x0, y0, x1, y1, ...})` | A line through the points (topic `Field/Path`). |
| `Kinetic.pathPoints("Path", listOfXy)` | The same from a `List<double[]>` of `{x, y}`. |
| `Kinetic.field("Overlay").rect(x, y, w, h, "#ef4444").circle(x, y, r, color).line(pts, color).poly(pts, color, fill).text(x, y, "HIVE", color).robot(x, y, h, w, l, color).send()` | Shapes (zones, obstacles, targets). Send static drawings once. |

## Get input from the laptop

Each call creates the control on first use and returns its current value.

| Call | Laptop control |
|---|---|
| `double v = Kinetic.number("Tuning/Target", 1200)` | Number input or slider. |
| `boolean on = Kinetic.toggle("Tuning/Enabled", false)` | Switch or toggle button. |
| `String s = Kinetic.text("Tuning/Note", "")` | Text box. |
| `String pick = Kinetic.chooser("Auto/Route", new String[]{"A", "B"}, "A")` | Dropdown or a row of buttons. |
| `if (Kinetic.button("Shooter/Record row")) { ... }` | A button; `true` once per press. |

Your code can also change these values with `Kinetic.put(...)` (for example when the D-pad changes the route): the laptop shows the new value, and the next `chooser`/`number` call returns whichever side changed last.

## Tunable constants

```java
Kinetic.tunables(MyConstants.class);   // nested classes included
Kinetic.addTunableListener((id, value) -> { /* react to a change */ });
```

Tunable fields are `public static` (not `final`) of these types: `double`, `float`, `int`, `long`, `short`, `byte`, `boolean`, `char`, `String`, any enum, and arrays (`double[]`, `int[]`, `boolean[]`, `String[]`, `double[][]`, `int[][]`). `static final` fields are listed as read-only. Values saved from the laptop are applied when the class is registered.

## Messages

| Call | On the laptop |
|---|---|
| `Kinetic.log("text")` / `Kinetic.log("warn", "shooter", "text")` | A line in the log (levels: `debug`, `info`, `warn`, `error`). |
| `Kinetic.notify("warn", "Low battery", "12.1 V")` | A pop-up notification and an entry in the Alerts widget. |
| `Kinetic.selectTab("Autonomous")` | Switches the dashboard to that tab. |

## Other

| Call | Purpose |
|---|---|
| `Kinetic.isDashboardConnected()` | `true` while a laptop is connected. |
| `Kinetic.camera("Webcam", "http://host:port/stream")` | Adds another MJPEG camera, served at `/camera/webcam`. |
| `Kinetic.limelightHost` | The Limelight's address on the hub's USB network (default `172.29.0.1`). |

## Built in, no code needed

- Every OpMode's telemetry (`Telemetry/<caption>`), the OpMode list, and INIT / START / STOP from the laptop.
- `Robot/Battery` (volts), `Robot/OpMode`, and `Robot/OpModeState`.
- The device list of the active configuration; with the hardware monitor on, `HW/<device>/power`, `/position`, `/velocity`, and `/current`.
- The OpMode **Kinetic Device Tester** (group "Kinetic") for testing each motor and servo from the laptop.
- The laptop gamepad (copied into `gamepad1` or `gamepad2`).
- The Limelight stream at `/camera/limelight`, and the Limelight web UI forwarded to `http://192.168.43.1:5801`.
