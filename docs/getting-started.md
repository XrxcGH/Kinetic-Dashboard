# Getting started

## 1. Install the app

Download **Kinetic-setup.exe** (installer) or **Kinetic-portable.exe** (no install, runs from a USB stick) and run it. Kinetic needs nothing else to show the robot: no Android Studio, no internet.

To build and deploy code from Kinetic you also need what Android Studio needs: a **JDK 17** (Kinetic finds Adoptium, Microsoft, and Android Studio JDKs by itself) and the **Android SDK platform tools** (`adb`). If Android Studio already builds your project on this laptop, you have both.

To run Kinetic from its source code instead:

```powershell
cd Kinetic-Dashboard/app
npm install
npm run dev
```

## 2. Put the Kinetic library in your robot code (once)

Kinetic talks to a small server that runs inside the Robot Controller app. If your code does not have it yet, follow [Put Kinetic in your robot code](robot-setup.md) or click **Install Kinetic into this project** on the **Code & Deploy** page. Then build and deploy once.

## 3. Connect

1. Turn the robot on and wait for the Control Hub's Wi-Fi.
2. Join the robot's Wi-Fi network on the laptop (the same network the Driver Station uses).
3. Open Kinetic. It connects to `192.168.43.1` by itself; the dot in the top bar turns **green** and shows the round-trip time.

| Robot controller | Address |
|---|---|
| Control Hub | `192.168.43.1` (the default) |
| Android phone robot controller | `192.168.49.1` |
| Kinetic simulator on this laptop | `localhost` |

If the dot stays red, see [Troubleshooting](troubleshooting.md#kinetic-does-not-connect).

## 4. Look around

| Page | What it is for |
|---|---|
| **Dashboard** | Tabs of widgets: graphs, green/red indicators, the field, the camera, the match timer. It switches tabs by itself between Autonomous, TeleOp, and Testing. |
| **Drive Station** | Choose an OpMode, then INIT, START, and STOP from the laptop; see the telemetry in large type; drive with a laptop gamepad. |
| **Test Day** | Run your markdown checklist with live values, notes, and a report. |
| **Hardware** | Every configured device, a name check, live readings, and a device tester. |
| **Tunables** | Change constants while the robot runs; write them back into your code. |
| **Shooter & Vision** | Limelight, shot table, flywheel tuning, trajectory. |
| **Autos & Field** | Pick and run autonomous routes; watch the robot on the field. |
| **Code & Deploy** | Get code (GitHub, a folder, or the robot), build, and deploy. |
| **Robot Web Apps** | The robot's own web pages (RC console, Pedro tuner, Limelight UI) inside Kinetic. |
| **Logs & Recordings** | Robot logs; record a session and replay it later. |

## 5. Try it without a robot

The simulator acts like a robot (OpModes, telemetry, a flywheel, a moving robot, a fake camera, and the hardware list):

```powershell
cd Kinetic-Dashboard/robot/sim
./run-sim.ps1
```

Then type `localhost` in the address box and press **Enter**.

## Keyboard shortcuts

Press **?** anywhere for the full list. The most useful ones:

| Keys | Action |
|---|---|
| **Escape** (Drive Station page) | STOP the running OpMode |
| **Ctrl+1** … **Ctrl+9** | Switch dashboard tab |
| **E** | Dashboard edit mode on or off |
| **Ctrl+S** / **Ctrl+Shift+S** | Save the layout / export it as JSON |
| **Ctrl+O** / **Ctrl+D** | Open a layout file / load the layout stored on the robot |
| **P**, **F**, **S** (Test Day page) | Pass, fail, or skip the selected step |
