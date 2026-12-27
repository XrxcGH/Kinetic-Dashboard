# Code Editor

The **Code Editor** page edits your robot code inside Kinetic: Java, Gradle, Markdown, JSON, XML, and images. With **Check**, **Build**, and **Deploy** on the same page, you can write, fix, and ship code without Android Studio. Android Studio still works with the same project, so teammates can use either.

It edits the project folder chosen on **Code & Deploy** (or choose one on the page). It needs the desktop app.

## The layout

| Part | What it does |
|---|---|
| **Activity bar** (left edge) | Switches the side panel: **Explorer**, **Search**, **Outline**, and **Problems** (with a count of errors and warnings). Click the open one again to hide the panel. |
| **Explorer** | The project's files. Folders open as you click them; the first visit opens the TeamCode package. Right-click (or Shift+F10) for **New file**, **New folder**, **Rename**, **Delete** (to the Recycle Bin, or the Trash on a Mac), **Copy path**, and **Show in folder** (**Show in Finder** on a Mac). The Delete key deletes too (Command+Delete on a Mac). Build and tool folders (`build`, `.git`, `.gradle`, `.idea`) and Java crash logs (`hs_err_pid*.log` and `replay_pid*.log`) are hidden until you press the eye button. |
| **Tabs** | One per open file. A dot means unsaved changes. Middle-click or Ctrl+W (⌘W on a Mac) closes a tab; right-click for **Close others** and **Close all**. |
| **Editor** | The file, with line numbers, folding, and the breadcrumb path above it. |
| **Output** | The console of Check and Build (Ctrl+\`, or Control+\` on a Mac). |
| **Status bar** | Errors and warnings, the line and column, the language, line wrapping, **Auto save**, and the text size. |

## Writing Java

- **Suggestions as you type.** Kinetic suggests what fits where the cursor is: after `leftFront.` the methods of a `DcMotorEx`, after `telemetry.` the telemetry methods, and your own classes, fields, and methods. Press **Tab** (or Enter) to accept, Escape to close the list, and Ctrl+Space to open it (on a Mac, Control+Space or Option+\`; macOS may use Control+Space to switch input languages).
- **Imports.** Choosing a class that is not imported yet, like `ElapsedTime` or `Servo`, adds its `import` line too.
- **Snippets.** Type a snippet name and press Tab: `teleop` and `auto` write a whole OpMode, `hwmotor` looks up a motor, `tad` adds a telemetry line, and `fori`, `foreach`, `if`, `while`, and `try` write the usual blocks.
- **New OpModes.** A new `.java` file whose name ends in `TeleOp` or `Auto` starts as a complete LinearOpMode with its package and annotation.
- **Go to definition.** F12 or Ctrl+click (⌘-click on a Mac) on a name opens where it is declared in your project.
- **Editing.** Ctrl+/ comments lines, Alt+Up and Alt+Down move them, Ctrl+D selects the next match, Alt+click adds a cursor, and brackets and quotes close themselves. On a Mac these are ⌘/, ⌥↑ and ⌥↓, ⌘D, and Option+click.

## Wavy lines: errors and warnings

Red wavy lines are errors, amber ones are warnings, and lines in the accent color (purple in the default theme) are hints, like an unused import. The marks in the margin match: a circle for an error, a triangle for a warning, and a square for a hint. Hover one to read it. Problems also lists them all; click one to jump to it.

They come from two places:

1. **Live checks while you type**, for open Java files: syntax errors (a missing `;` or `}`), and checks for common FTC mistakes:
   - an OpMode with no `@TeleOp` or `@Autonomous` (or the SDK's `@Utility`), which does not show on the Driver Station
   - hardware looked up inside the loop
   - a loop that the stop button cannot end
   - `sleep()` inside an iterative OpMode's `loop()`, which freezes the robot
   - two OpModes in one file with the same name
   - telemetry added in a loop that never calls `update()` (`telemetry.update()`, `updateTelemetry(telemetry)`, and an `update(telemetry)` such as Panels' `telemetryM.update(telemetry)` all count, a call to one of the OpMode's own methods that updates counts too, and a `for` loop in a helper method is shown by its caller's update)
   - string comparison with `==`
   - unused imports
   - empty `catch` blocks
2. **Check** (Ctrl+F9; ⌘B or ⌘F9 on a Mac), the real Java compiler. It saves every file and compiles TeamCode without building the app, which is faster than a build. Errors like a misspelled name or a wrong type show as wavy lines in the right files and lines, and the editor opens the first one. A **Build**, here or on Code & Deploy, updates them too.

The compiler's lines stay until the next Check or Build. If you edit a line after a Check, its mark may sit a line off until you check again.

## Markdown and images

- **Markdown** (`.md`) opens as **Split**: the text on the left and the document on the right, as a page like a PDF. **Edit** shows only the text and **Document** shows only the page. **Export PDF…** asks where to save the document as a PDF (next to the file by default), on US Letter pages, with its pictures.
- **Images** (PNG, JPEG, GIF, WebP, BMP, ICO, and SVG) open in a viewer: fit to the window or 100%, zoom with the buttons or Ctrl+wheel (on a Mac, pinch the trackpad or ⌘+scroll), and a checkerboard, light, or dark background. An SVG can switch to **Edit as text** and back with **View picture**.

## Saving and files changed elsewhere

- Ctrl+S saves the file and Ctrl+Alt+S saves all (⌘S and ⌥⌘S on a Mac). Check, Build, and Deploy save every file first.
- **Auto save** (status bar) saves a second after you stop typing, and when you leave the editor for another page.
- On [Code & Deploy](code-deploy.md), **Build**, **Build & Deploy**, **Commit**, and the **History** actions ask first when the editor has unsaved changes: save them, or leave them out.
- A file that is not saved as UTF-8 keeps its accented letters and its encoding when you save. Kinetic cannot add a new accented letter or special sign to such a file: it does not save it, and the message says how to convert the file to UTF-8 in Android Studio.
- When a file changes outside Kinetic (a `git pull`, **Write to code** on Tunables, or another editor), an open file without unsaved changes reloads. If you have unsaved changes, saving asks before it writes over the other version. If you keep the other version, auto save leaves that file alone until you save it yourself.
- Closing or reloading Kinetic with unsaved changes asks first, and so does deleting a file or folder that has them. While Kinetic asks before closing, the robot stays connected, and **Esc** and the **STOP** button in the question stop a running OpMode.
- Kinetic keeps a copy of your unsaved changes on this computer while you type. If Windows signs out or shuts down, or Kinetic stops by itself, the next start says so, and the Code Editor asks whether to bring them back. The question says from when each change is, whether it belongs to another project, and whether the file has changed since. Of two copies of one file, the newest comes back, and Kinetic asks about the older one later. Auto save leaves text you brought back alone until you change it. When Kinetic cannot write the copy, a message says so.

## Shortcuts

On a Mac, Command (⌘) replaces Ctrl and Option (⌥) replaces Alt, and Kinetic shows its shortcuts that way. A few keys differ on a Mac so they do not clash with macOS, and they follow VS Code on the Mac: ⌘H hides Kinetic and ⌘M minimizes it, ⌘G finds the next match (⇧⌘G the previous one) as in every Mac app, and ⌘\` switches between windows. The F-keys of a Mac keyboard change the volume and brightness unless you hold Fn (or turn on **Use F1, F2, etc. keys as standard function keys** in System Settings > Keyboard > Keyboard Shortcuts > Function Keys), so Check also has ⌘B and go to definition also has ⌘-click.

| Windows | Mac | Action |
|---|---|---|
| Ctrl+P | ⌘P | Go to a file by name (`Name:42` goes to line 42) |
| Ctrl+Shift+F | ⇧⌘F | Search the whole project (match case, whole word, or a regular expression) |
| Ctrl+F, Ctrl+H | ⌘F, ⌥⌘F | Find and replace in the file |
| Ctrl+G | Control+G | Go to a line |
| Ctrl+Shift+E, O, M | ⇧⌘E, O, M | Explorer, Outline, Problems |
| Ctrl+F9 | ⌘B or ⌘F9 | Check (compile and list errors) |
| Ctrl+Shift+B | ⇧⌘B | Build the app |
| Ctrl+\` | Control+\` | Show or hide the Output |
| F12, Ctrl+click | F12, ⌘-click | Go to the definition |
| Tab | Tab | Accept a suggestion (otherwise indent) |
| Escape, then Tab | Escape, then Tab | Move the focus out of the editor (Ctrl+M switches Tab between indenting and moving the focus; ⌥⇧M on a Mac) |
| Ctrl+/ | ⌘/ | Comment or uncomment |
| Ctrl+S, Ctrl+Alt+S | ⌘S, ⌥⌘S | Save the file, save all |
| Ctrl+W | ⌘W | Close the tab |
| Delete (in the tab list) | Delete (in the tab list) | Close the focused tab |

## Deploying

**Deploy…** saves every file and opens **Deploy** on [Code & Deploy](code-deploy.md#deploy), where **Build & Deploy** builds, installs, and checks the robot runs it. To try an older version of the code first, use the **History** tab there.
