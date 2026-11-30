# Robot web apps and tools

The **Robot Web Apps** page opens the robot's own web pages inside Kinetic (in tabs, with back, reload, and close) or in your browser. Each card shows whether the page answers right now.

| Page | Address | Use it for |
|---|---|---|
| Robot Controller console | `http://192.168.43.1:8080` | OnBot Java, Blocks, the robot's logs, Wi-Fi settings, and app updates. |
| Pedro Pathing tuner | `http://192.168.43.1:10158` | The Pedro tuning procedures (Mecanum, Pinpoint, Foresight). |
| Limelight UI | `http://192.168.43.1:5801` | Pipelines, exposure, and AprilTag filters. Kinetic's robot library forwards it from the Limelight. With the Limelight plugged into the laptop instead: `http://172.29.0.1:5801` or `http://limelight.local:5801`. |
| Limelight stream | `http://192.168.43.1:5800` | The raw camera stream. |
| FTC Dashboard | `http://192.168.43.1:8080/dash` | If your code also uses FTC Dashboard. |
| Panels | `http://192.168.43.1:8001` | If your code also uses Panels. |

## Tools on this laptop

| Button | Opens |
|---|---|
| **Android Studio** | Your project folder in Android Studio. |
| **VS Code** | Your project folder in VS Code. |
| **REV Hardware Client** | If it is installed (firmware updates, hub settings). |
| **GitHub** | Your project's GitHub page (needs internet). |
| Documentation | FTC docs, Pedro Pathing docs, and Limelight docs. |
