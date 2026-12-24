# OpMode Control

The **OpMode Control** page runs OpModes from the laptop, with large controls and large telemetry. Keep the Driver Station connected and in someone's hands: it is the emergency stop, and it can always stop an OpMode that Kinetic started.

Up to version 1.9.25, this page was called "Drive Station". Only the name is new.

## Run an OpMode

1. Pick the OpMode in the list. It is grouped by TeleOp and Autonomous and by the OpMode's group; type to search. Recently used OpModes are at the top. Your groups come first, then Kinetic's own group, then OpModes with no group (**Built-in** for the SDK's built-in tests). Numbers in names sort as numbers, so a group or OpMode named with a leading number (`0 Match`, `00 System Check`) comes first, and the group heading leaves that number out.
2. **INIT** (purple). The robot runs the OpMode's INIT code; its telemetry appears.
3. **START** (green). For Autonomous OpModes a countdown of the AUTO period runs (30 seconds for BIOBUZZ and with **None**: the length comes from the [season rules](settings.md#season-rules)); TeleOp shows the time since START. INIT and START are off while the robot is [not responding](troubleshooting.md#kinetic-does-not-connect). If the link goes silent before the robot answers an INIT or START, Kinetic sends STOP right behind it, because it could still arrive late, and says so. Press **INIT** again.
4. **STOP** (red). Always available, and every press sends it again. If the robot does not confirm it within 1.5 s, or is already not responding, Kinetic says **STOP not confirmed**: press STOP on the Driver Station. If the robot accepts STOP but the OpMode goes on for 2 s, Kinetic says **STOP did not work**. While the robot is not responding, the page says **Not responding** and what the OpMode was doing (**Was running** or **Was in INIT**), and the clock stands still at the **Last known time**. **Esc** also stops the OpMode, on every page, whenever an OpMode may be running: in INIT, running, just after you pressed **INIT** or **START**, while Kinetic does not know yet, or while the robot is not responding. It works while you type in a text field or the Code Editor, and inside a robot web page on **Robot Web Apps**, too, also while that page shows a message (that page gets the key as well). The red **STOP** button in the connection bar (or **Robot > Stop the OpMode**) works on every page as well, whenever **Esc** does. If the connection drops while an OpMode runs, the connection bar names it, such as **Unknown, last seen: Drive (running)**, and **Esc** says Kinetic is not connected: use the Driver Station.

Under an Autonomous OpMode that preselects a TeleOp for when it ends (the `preselectTeleOp` of its `@Autonomous` annotation), the page says `then TeleOp: <name>`, with the TeleOp's name, so you can see which TeleOp it queues. It shows for the OpMode you picked and, while another one is running, for the running one. The state (INIT or RUNNING) and the time since it began are shown next to the buttons. **Stop Autonomous OpModes after 30 seconds** (the number follows the season rules) sends STOP when the countdown reaches zero, on every page, also for an Autonomous OpMode started from the Driver Station. If that STOP does not get through and the OpMode still runs, Kinetic sends it again. In the desktop app it is on time with the window minimized too; in a browser, keep the tab in front. It waits during the AUTO of a [practice match](practice-match.md), because the match sends that STOP itself. It is one setting: **Send STOP when the time reaches 0** on [Autos & Field](autos-field.md) shows the same switch. Turn it off to let an Autonomous OpMode run on. To time and score a whole match, with the transition and TELEOP, use the [Practice Match](practice-match.md) page.

The **Telemetry** card says **Live** while lines arrive, else how old they are. While the robot is not responding, or after the connection is lost, it says **Last values, 0:20 ago** and shows the lines in gray.

## Laptop gamepad

Drive or press buttons without the Xbox controller in your hands, or with a second controller plugged into the laptop.

| Source | How |
|---|---|
| **On-screen controller** | Click and hold the buttons, D-pad, and triggers; drag the sticks. |
| **Keyboard** | The page shows the key map (for example WASD for the left stick and the arrow keys for the right stick). |
| **A controller plugged into the laptop** | Pick it in the list (Xbox and most USB or Bluetooth controllers work). |

Choose the target, **gamepad 1** or **gamepad 2**, and turn on **Enable**. The robot uses the laptop gamepad while Kinetic keeps sending it; it lets go 0.5 s after Kinetic stops (when you disable it, leave the page, or the laptop loses the connection). If the robot library is older than 1.9.14 and its Kinetic server stops while the laptop gamepad is on, the robot can keep the last stick position: press **STOP** on the Driver Station. It turns off when nothing has arrived from the robot for 2.5 s, and when the laptop slept or Kinetic froze for more than half a second. Turn it on again yourself. Each time it turns off, also by hand, the on-screen sticks go back to the center and the buttons you latched with **Shift** are let go.

After any gap of more than 0.5 s, for example on a busy Wi-Fi, a stick that is still held does not drive the robot again by itself. The robot waits until the laptop gamepad is at rest once: no button held, and every stick and trigger within 5% of its center. If something is held when the laptop is heard again, a message and the badge beside **Virtual gamepad** say that it is paused. Let go of everything (press **Release all** for a stick or button you latched with **Shift**), and drive on. If a controller's stick does not come back to within 5%, turn the laptop gamepad off and on instead; it then drives at once with whatever is still held on that controller. The same goes for a laptop that connects again after such a gap, and for another laptop that takes over. Until then, the Driver Station's gamepad works as usual. A shorter gap changes nothing. With a robot library older than 1.9.25, the robot drives on by itself as soon as the laptop is heard again.

With a robot library older than 1.9.14, the robot can keep driving on the last stick position when Kinetic stops on the robot while you drive, for example because someone turns on competition mode. On the laptop you only see that the connection ended. A message says so when such a robot connects, and so does a note beside the gamepad and on **Controllers**. [Update the library](robot-setup.md#update-the-library), and until then press **STOP** on the Driver Station if the connection drops while you drive with the laptop gamepad.

When a Driver Station gamepad and the laptop gamepad are both gamepad 1 (or both gamepad 2), the Driver Station's gamepad wins while someone uses it: a stick or trigger moved at least 5%, or any button held. The laptop gamepad then does nothing. It drives again when the Driver Station's gamepad has been at rest for 0.3 s, so center the laptop's sticks before you hand over. A laptop button or trigger that is still held then does nothing until you release it and press it again, so it never counts as a second press. (With a robot library older than 1.9.25, the laptop drives again at once, and a held button counts as a new press.) When you turn the laptop gamepad off, the Driver Station's gamepad has the robot at once. The other gamepad always stays with the Driver Station.

One laptop at a time drives each gamepad. When a second laptop or Kinetic window turns on the same gamepad, the robot ignores it, and a message there says so. Turn the first one off, then turn the second one off and on again. A laptop that lost its connection can turn its gamepad on again as soon as it is back. With a robot library older than 1.9.25, the two mix: the robot jumps between their sticks, and held buttons count again and again.

With a robot library older than 1.9.17, most OpModes with a `loop()` method miss the laptop gamepad: the robot does not move, or a button counts many times. An OpMode with `runOpMode()` can miss it for moments, and the laptop can win over a Driver Station gamepad in use. [Update the library](robot-setup.md#update-the-library) before you drive with the laptop gamepad.

> Buttons use Xbox names: A, B, X, Y, LB, RB, LT, RT, View (back), Menu (start), and the D-pad.

Use it for menus at INIT (for example, an autonomous menu that picks the alliance with the D-pad) and for slow, careful tests. Keep a person at the Driver Station.

**Test on Controllers**, under the controller picture, opens the [Controllers](controllers.md) page: a checklist of every button, a stick drift check, and labels for what each button does in your TeleOp. Its **Robot** source shows what the robot really gets from the Driver Station's controllers. The laptop gamepad stops when you leave this page, so test the laptop gamepad itself here.

## Show the FTC Driver Station beside Kinetic

To keep a mirrored Driver Hub, a phone window, or the Driver Station app on the same screen, turn on **Fit beside the Driver Station** in **Settings > Appearance > Window**. Pick the **Side** (**Right**, **Left**, or **Below**) and the **Space to leave**. Kinetic then fills the rest of the screen each time it starts, and **View > Fit beside the Driver Station** fits it again right away. Kinetic only leaves the space: it never moves the other window, so put the Driver Station window there yourself. See [Window](settings.md#window).
