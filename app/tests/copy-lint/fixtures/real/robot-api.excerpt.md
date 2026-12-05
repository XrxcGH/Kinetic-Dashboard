<!-- Excerpt of docs/robot-api.md on main eb87cf9 (lines 1-60). -->
# Robot API

The Kinetic library is plain Java 8 in the package `com.kinetic`. Your robot code calls static methods of `com.kinetic.Kinetic` (and, for libraries you already use, `com.kinetic.adapt.KineticAdapters`). The same rules hold for every call on this page:

- **It never throws into your code.** A bad argument or a failure is logged once to the Kinetic log and the robot log, then at most once every 10 seconds.
- **It is cheap and safe in loops.** Most calls allocate nothing when the value did not change (see [Thread safety and cost](#thread-safety-and-cost)).
- **It works before the server starts.** Calls made early, for example in an `@OnCreateEventLoop` method, are kept and sent when the laptop connects.
- **It does nothing in competition mode.** Every call returns after one check, inputs return their defaults, and buttons return `false` (see [Competition mode](#competition-mode)).

Topic names use `/` to make folders, for example `Arm/Angle` or `Drive/Heading`. Name them after your own mechanisms. A **role** (`meta.role`) sent with a topic says what the value means (a setpoint, a camera's `tx`, the battery voltage), so a topic does not need a particular name to be understood. See [Roles](#roles).

| I want to | Use |
|---|---|
| Graph or show any value | [`Kinetic.put`](#send-values), or keep your `telemetry.addData` (captured as `Telemetry/<caption>`) |
| Show the robot on the field | [`Kinetic.odometry`](#odometry), [`Kinetic.pose`](#the-field), or an [adapter](#adapters-for-libraries-you-already-use) for Pedro Pathing, Road Runner, the Pinpoint, or the OTOS |
| Show what a camera sees | [`Kinetic.vision`](#vision), or the Limelight or VisionPortal [adapter](#adapters-for-libraries-you-already-use) |
| Tune a flywheel, arm, or lift | The [Mechanisms page](mechanisms.md) and [`Kinetic.mechanismControl`](#mechanism-control), or [`Kinetic.mechanism`](#mechanisms-and-motors) with [`Kinetic.pidf`](#live-gains) or [`@KineticTunable`](#tunable-constants) fields |
| Change a value from the laptop | [`Kinetic.number`, `toggle`, `text`, `chooser`, `button`](#get-input-from-the-laptop) |
| Pick an auto before START | [`Kinetic.chooser`](#get-input-from-the-laptop) |
| Label what each gamepad button does | [`Kinetic.controls`](#controller-labels) |
| Show a planned auto | [`Kinetic.route`](#planned-autonomous-routes), or the [Auto Builder](#autos-from-the-auto-builder) |
| Turn Kinetic off for an event | [Competition mode](#competition-mode) |

Complete OpModes for common setups are in [Examples](#examples): Pedro Pathing, Road Runner, a VisionPortal webcam, a Limelight, an arm or lift PIDF tuner, and OnBot Java.

## Send values

| Call | Topic type | Shows up as |
|---|---|---|
| `Kinetic.put(String name, double v)` (also `float`, `int`, `long`) | number | Graph, number, gauge, bar. |
| `Kinetic.put(String name, double v, String units)` | number with `meta.units` | The same, with the units shown next to it. |
| `Kinetic.put(String name, boolean v)` | boolean | A green ✓ / red ✕ boolean box. |
| `Kinetic.put(String name, String v)` | text | Text. `null` is sent as `""`. |
| `Kinetic.put(String name, Enum<?> v)` | text | The constant's `name()`. |
| `Kinetic.put(String name, double[] v)` (also `float[]`, `int[]`, `long[]`) | number list | A list. The array is copied, so you may reuse it. |
| `Kinetic.put(String name, boolean[] v)` | boolean list | A list. |
| `Kinetic.put(String name, String[] v)` | text list | A list, such as tag IDs or route names. |
| `Kinetic.put(String name, List<?> v)` | number, text, or boolean list; else JSON | All numbers become a number list, all strings a text list, all booleans a boolean list, anything else a JSON array. |
| `Kinetic.put(String name, Map<String, ?> v)` | JSON | A JSON object. |
| `Kinetic.put(String name, Object v)` | depends | A boxed number is a number, a `CharSequence` is text, an array or collection follows the rules above, anything else is `String.valueOf(v)`. |
| `Kinetic.putJson(String name, String json)` | JSON | Any valid JSON (invalid JSON is logged and ignored). |

```java
Kinetic.put("Arm/Angle", angleDeg);
Kinetic.put("Shooter/Velocity", flywheel.getVelocity(), "ticks/s");
Kinetic.put("Intake/State", intakeState);                          // an enum: its name()
Kinetic.put("Auto/Steps", Arrays.asList("Shoot", "Intake", "Park"));  // a text list
```

Telemetry is captured without any call: `telemetry.addData("Flywheel", v)` becomes the topic `Telemetry/Flywheel`, and numbers stay numbers.

Notes:

- `put` of a `List`, `Map`, or `Object` converts the value on every call: keep those out of tight loops.
- `Kinetic.put(name, null)` does not compile (it matches more than one overload). Write `Kinetic.put(name, (String) null)`.
- A topic that changes type (a number written as text) is announced again with the new type.

### Topic handles and groups

`Kinetic.topic(name)` returns a `KineticTopic`: one topic with its metadata, and writes that allocate nothing when the value is unchanged (arrays included). The same instance comes back for the same name, so keeping it in a field and calling `Kinetic.topic(name)` every loop cost the same.
