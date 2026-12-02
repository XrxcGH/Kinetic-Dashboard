# Robot web apps and tools

The **Robot Web Apps** page opens the robot's own web pages inside Kinetic (in tabs, with back, reload, and close) or in your browser. Each card shows whether the page answers right now.

| Page | Address | Use it for |
|---|---|---|
| Robot Controller console | `http://192.168.43.1:8080` | OnBot Java, Blocks, the robot's logs, Wi-Fi settings, and app updates. |
| FTC Dashboard | `http://192.168.43.1:8080/dash` | If your code also uses FTC Dashboard: its graphs, its camera view, and Road Runner's tuning OpModes. Works with or without the Kinetic library. |
| Panels | `http://192.168.43.1:8001` | If your code also uses Panels. |
| Pedro Pathing tuner | `http://192.168.43.1:10158` | If your code uses Pedro Pathing: its tuning procedures (Mecanum, Pinpoint, Foresight). |
| Limelight UI | `http://192.168.43.1:5801` | If your robot has a Limelight 3A: pipelines, exposure, and AprilTag filters. Kinetic's robot library forwards it while the Limelight is in the active configuration. With the Limelight plugged into the laptop instead: `http://172.29.0.1:5801` or `http://limelight.local:5801`. |
| Limelight stream | `http://192.168.43.1:5800` | If your robot has a Limelight 3A: the raw camera stream. |

The main list holds the Robot Controller console, the apps your project uses (Kinetic reads the Gradle files of the project folder for FTC Dashboard, Road Runner, Pedro Pathing, and Panels, and looks for a Limelight 3A on the robot), and any other app that answers. The rest wait, collapsed, under **Not found on this robot** with a neutral **Not running** badge; that is expected for apps your robot does not use. Kinetic keeps checking them, and one that starts answering moves up. FTC Dashboard is the exception: the Robot Controller answers at its address whether or not the code includes it, so it moves up only when the project names the library.

## Tools on this laptop

| Button | Opens |
|---|---|
| **Android Studio** | Your project folder in Android Studio. |
| **VS Code** | Your project folder in VS Code. |
| **REV Hardware Client** | If it is installed (firmware updates, hub settings). |
| **GitHub** | Your project's GitHub page (needs internet). |
| Documentation | FTC Docs and Game Manual 0, plus the Road Runner, FTC Dashboard, Pedro Pathing, and Limelight docs for what your robot uses. The others are under **More docs**. |
