# Changelog

What changed in each version of Kinetic. The desktop app and the robot library share one version number.

## 1.9.41

- **A late stop now stops**: on a slow connection, the robot ignored every number that arrived more than 1.5 s late, also a speed of 0, so a flywheel could keep turning after you set its slider to 0. A 0 for the speed of a flywheel, a roller, or a wheel, or for a motor power, is now not ignored for being late, and Kinetic sends it also while the robot is not responding. An older speed, INIT, or START that arrives after the stop no longer turns anything on again. This needs 1.9.41 of both Kinetic and the library on the robot. Still ignored when late, because they can also move something: a 0 for the speed of an arm, a lift, a claw, or another part that moves to a position, for a limit, for a power that holds something, or for a number of an unknown kind, a choice such as **Off**, a list of numbers, and your own buttons. To stop those, press **STOP** on the Driver Station. Give your speeds and powers their units.
- A value that did not reach the robot, or that the robot did not confirm within 2.5 s, now says what to do: press **STOP** on the Driver Station.
- **STOP**: the run views, the **Safety card**, the **Device Tester**, and the guides no longer say that STOP on the Driver Station always works. They now say: If it does not stop, press **STOP** on the Driver Station. If that fails, turn off the robot's main power switch if you can reach it safely. The guides and the cards also warn that a raised lift or arm can drop when the power goes off.
- The full-screen view of **Start in 5 s** says once, not twice, that STOP was not confirmed. The messages about a lost link or a STOP without a connection now say to press STOP on the Driver Station.
- **Odometry** card: a small card shows the whole X and Y values, such as -179.9, and the smallest one labels the heading.
- **Connection bar** in a narrow window: after **Stop trying**, **Connect** can show as an icon, so the alliance stays inside the bar.
- **Auto Builder**: in a narrow window, the **Optimize** button no longer touches the **Red** and **Blue** switch.
- **Mechanisms**: on the **Save** step, the warning about motor directions says to press **Write the values**, without naming the step you are on.
- **Limelight**: the warning about the robot heading now says that new headings can take up to 15 s to reach the camera again after a request that hangs.
- **3D Field**, **Components**: a part can now move from a speed, such as a flywheel whose code sends only how fast it turns. Check **The topic is a speed**.
- **3D Field**: **Score topic** shows the **Red** and **Blue** match score from a topic with two numbers, live or in a recording.

## 1.9.40

- **Uninstalling an older version on Windows deletes its whole folder**, with every file of yours in it. To uninstall safely, update to 1.9.40 first, and then uninstall. That update keeps your files, except any you put inside Kinetic's `resources` or `locales` folder: move those out first. An update from one older version to another can delete them.
- **Autos for the other alliance**: the BIOBUZZ field repeats by a half turn, but a new project mirrored autos left to right, so an auto drawn for one alliance went to the wrong places on the other one. A new project now uses **Rotate 180°**, and choosing the field under **Project settings**, **Field** sets it, unless you chose no flip. Projects that you already have are not changed by themselves: press **Use Rotate 180°** there, or next to the warning under **Issues**. Then check each auto for both alliances in the preview, save the project, and send it to the robot or deploy it again. A project on **Plain tiles**, as from the FTC template, gets no warning: for BIOBUZZ, set **Rotate 180°** yourself.
- **No-go areas** with a flipped copy for the other alliance: the copy now moves when you change **The other alliance's version**, the field, or the field size. It stayed at its old place, so Kinetic checked the wrong spot for the other alliance. If you changed one of them in an older version, a warning under **Issues** now names the copy. Press **Move it** there, save the project, and send it to the robot or deploy it again.
- **STOP** in the connection bar stays in its place, grayed out, whenever the robot connection is lost, also when no OpMode ran at the last report or Kinetic does not know. It could go away, although an OpMode might run. The screen that replaces a connection bar that stopped working, or a whole window, does the same and says to press STOP on the Driver Station. **Esc** says after any lost link that STOP cannot go out.
- **STOP** on **Drive Tuning** and the other tuning pages, and in the **Practice stop** drill, now says that it cannot send when the link was lost, and on a tuning page also during a replay. A press did nothing and said nothing. The same goes for a press on any **STOP** during which the link drops.
- A full-screen run view, such as that of **Start in 5 s** or **Practice stop**, now shows the message when STOP is not confirmed, fails, or cannot go out. It was hidden under the view. A drill or a test that ends with STOP while an OpMode is active says that STOP went to it, not that it ended.
- **Device Tester** and tuning tests: a command that moves a motor or a servo, or starts a test, and arrives more than 1.5 s late after a silent connection is now refused. It could run many seconds later, also after **STOP ALL**. The same holds for a value that you set or tune, because it can move a mechanism. Turning an on/off value off is never refused; a number is, also 0. This works only when both Kinetic and the library on the robot are 1.9.40 or newer.
- The **step test** of the flywheel and PID tuners stops and says why when the robot refuses its value. **Record** in the shot table says so when the robot did not confirm its own record button.
- **Mechanisms**: in a starter template project, a new Devices list takes the motor directions from `RobotConstants.java`. It set every motor to FORWARD, so Check could pass while a lift or an arm in your code ran the other way. **Check** and **Save** now warn while the code and the list differ.
- **New project** and the guides now say all the steps before the first START with a lift or an arm, and what **The robot's configuration decides** picks when a sensor is missing.
- **New project** now starts from FTC template 1.1.1. It adds safety fixes for a lift or an arm after a hub loses power, and INIT stops when a drive motor has the name of a mechanism's motor. Projects that you already have do not change by themselves.
- **Mechanisms**: in a project from FTC template 1.1.0 or newer, Kinetic no longer creates a missing mechanism class, because its copy is older. It names the file to copy from the Kinetic FTC Template on GitHub.
- **Mechanisms**: the message about a missing mechanism class now gives the link and the folder to copy it from.
- **Setup and uninstall on Windows** now remove only what Kinetic installed. If you choose a folder that holds other things, Kinetic goes into a **Kinetic** folder inside it.
- **Setup on Windows**: installing Kinetic on a computer for the first time no longer stops at random. The setup could crash before it installed anything, and trying again helped.
- **Setup on Windows** closes a running Kinetic also when the setup file is next to the install folder or the folder's name has an apostrophe. It could end itself and install nothing.
- **Setup on Windows** now checks that it can write to the folder you chose before it removes the older version. With a folder that it could not write to, no Kinetic was left.
- **Servo range finder**: after the robot refused a move, or the move got lost, the next small step no longer makes that whole move.
- **START** and **INIT**: the message about an OpMode that did not answer now follows only your last press, and it closes when the Robot Controller shows another OpMode.
- **Test Day** in two browser windows: a mark that you cleared no longer replaces a newer result, such as a **Fail** from the other window.
- **Auto Builder** and robot library: a very short curved piece between two stops is no longer planned as a crawl that takes many seconds. Update the robot library too.
- **Limelight**: the warning about the robot heading on **Shooter & Vision** no longer appears for a camera that accepts every heading, each within 0.5 s, although it answers slowly. Update the robot library too.
- **Drive Tuning**: in a template project whose configuration decides the sensor, Setup now starts from the sensor on the robot, not from Pinpoint.
- **Odometry** card: a small card shows only the rows that fit. The **Expect** row and the last numbers were cut off at its bottom edge. After **Zero here**, **Moved** has a line of its own when its tile has no room.
- **Mechanisms**: while the motor directions are not in your code yet, the card and the list of steps say so. They said that Check was done.
- **Auto Builder**: with a long list of issues, the whole page can no longer be moved up, out of view.
- A page that stopped working no longer says that STOP and Esc work while the robot is not connected. The run views and the message about a STOP without an answer now say **Driver Station** everywhere.
- **Licenses**: the Mac app now has the license files of Electron and Chromium, as the Windows app does. They are in `Kinetic.app/Contents/Resources/licenses`. The list of other packages now also names four small ones that were missing.
- **Robot connection**: the package that carries it is updated. Its older version could be crashed by broken data from the network.

## 1.9.39

- **Auto Builder**: **Save again** and **Save all again** look at the folder once more after the question. A newer file that came back while the question was open is no longer written over without asking.
- **Auto Builder**: when an open file in the folder cannot be read, for example after a merge conflict, a message and a mark say so, and the Save button no longer says that everything is saved.
- **Saved data**, such as layouts and Test Day results: when Kinetic can write neither its copy nor the second copy in its data folder, a message now says so while the app runs.
- **Test Day** in two browser windows: marks that you cleared, or a whole old session after **New session**, no longer come back from a tab that the browser had put to sleep, or that you left and opened again with **Back**. It happened after 40 or more saves in the other window, and each letter of a note is one save. Such a tab now also shows the current results at once. Reload every open Kinetic tab after the update.
- **Test Day** in two browser windows: a mark from the time when the browser's storage was full stays when both windows can save again. A **Fail** could turn back into not done, and only its note stayed.
- **Test Day** in two browser windows: when both changed the same note and one of them only added words at the end, the words they share stay once, and a word that the other one deleted stays deleted. Otherwise both texts are kept.
- **Optimize** keeps the points for where the robot ends: a parking pose that may move stays where **PARK** and **LEAVE** count, on both alliances and in every auto that changes. It could leave the loading zone without a word. When only a route with fewer points is faster, the panel names the auto and the points, and **Use this route** needs your OK.
- **Estimated AUTO** shows the points of the new route while a result of **Optimize** waits. It showed the old ones.
- **Optimize**: a pose that moves no longer puts a pathfind step of another auto into a no-go area or the wall. The step is checked with its own heading, on both alliances.
- **Optimize**: when a faster route would make another auto slower, the panel names that auto. It said only that no faster route was found, and to let more poses move.
- **Optimize**: a start that slid along the wall no longer gets the note that it now has less room to the wall.
- **Auto Builder** and robot library, every drivetrain: a piece of a path of 0.5 in or less between two stops, such as a corner just before the end, is now driven, and so is a whole path that short. The target stood still there and then jumped, and a path could end up to 0.5 in before its last waypoint. When the robot also turns a lot in such a piece, its time gets longer, because the piece now keeps to your turn limits. The times of other mecanum and swerve paths do not change. Update the robot library too, so that the robot drives the times that the app shows.
- **Auto Builder** and robot library, tank drives: when a curve turns back on itself within 0.5 in of a corner, for example because a control handle points the wrong way, the robot stops and turns there within your turn limits. The path showed too little or too much time for it. Update the robot library too.
- **Limelight**: a camera that needs longer than about 0.25 s for each answer, but accepts every heading, no longer fills the log with the warning that it accepted no robot heading for 0.5 s. A camera that needs longer than 0.5 s gets the warning once. Update the robot library.
- **Test Day** and the **OpModes** menu of **Shooter & Vision**: **INIT**, **START**, and **STOP** no longer move down when the link is lost and **Last values** appears, at 1920 px on Test Day and at phone widths in the menu.
- **Optimize** says when a command may lose time because it comes after a race with a command that has no preview time. The race counted as 0 s there, so nothing was said. The times shown for your autos do not change.
- **Saved data**: after a start that did not finish, the message no longer says that your saved data could not be read. It says that the data is back from Kinetic's copy.
- **Test Day**, "Continue with saved results?": after **Delete**, the focus is on **Keep**, and a held **Enter** presses nothing more in a window that asks. A second or a held **Enter** could delete the results for good.
- **STOP** on Drive Tuning, Mechanisms, and Test Day beside the tuning tests: with no test running, it now stops the OpMode, as **Esc** does, also one that the page did not start. It did nothing to it. Drive Tuning and Mechanism Tuning end too: press their **INIT** to go on.
- The message that the robot did not answer **INIT** or **START** goes away when the answer comes, and it says to press **INIT** again when **START** cannot help.
- **Dashboard**: after **START** changes the tab, a click where a **STOP** was scrolled out of view no longer sends STOP.
- **Show all** with no OpMode on: messages get up to about half of the window. In small windows their last lines were cut.
- **OpMode Control** in narrow windows: the step names and **Esc** no longer stick out of their boxes, and the page no longer scrolls sideways. In low windows the line under the title gives way, so the name of the running OpMode stays above the buttons.
- **Test Day**: the name of the OpMode above **START** has two lines.
- Windows contrast themes: the narrow side bar shows lines between its groups, not titles cut in half.
- Corrections to the notes of 1.9.38: at 1366 x 768, **START** still cuts OpMode names of 30 or more characters, so read the name above it. What you change while another program holds Kinetic's saved data comes back by itself only when that program lets Kinetic read the data. Otherwise it is kept in a file of its own, and a message says so. The **Accuracy test** writes 999 only when Kinetic can tell that the pose is **MegaTag 2**. For a topic with a name of your own, check the number yourself. **New session** does not clear a browser tab that still runs Kinetic 1.9.36: reload that tab first.

## 1.9.38

- **Menus** no longer open over the button that opened them. A double click on the **...** button of a card near the lower edge removed the card. A menu now goes above or beside its button where there is no room below, and the second click of a double click runs nothing.
- **Dashboard**: a message says which card was removed, with **Undo** until you change something else.
- **Vision**: with many Limelight pipelines, the list scrolls. Rows with long names were squeezed over each other.
- **Recordings**: a name without room is cut in the middle, so the default names show their time.
- **Windows contrast themes**: the menu item under the keyboard, separators, and the selected card, topic, Test Day step, point of interest, and color have a visible mark.
- **STOP, safety**: **STOP** stays on when somebody else's **INIT** takes the place of a running OpMode. On **Autos & Field** and in the **Live robot** panel of **Test Day**, it was off for a moment, and a click then sent nothing. **STOP** and **Esc** now work for 1 s after an OpMode ended without your **STOP**.
- **STOP** beside each step of **Test Day**, and beside each OpMode on a tool page, is on while any OpMode is in INIT or running. It was off when that was another one.
- **STOP, safety**: when you let go of the mouse button just beside **STOP**, it now stops on **OpMode Control**, in the view of a test, in the test controls, in the **Pedro AutoTune bridge**, and with **STOP ALL** on **Hardware**, too.
- **Dashboard, safety**: when **START** changes the tab, a click where **STOP** was on the tab before still sends STOP, for 2 s, and Kinetic says so. The card with **STOP** is not on every tab.
- **Test Day**: you can pass one step after the other with the mouse in one place. A click on the next step less than 0.7 s after the last one did nothing. Now only a double click, up to 0.5 s apart, is ignored, and the button under the pointer looks off until the next click counts.
- **Test Day**: **Undo** after **Put on this step** is still there after you look at another page, click **Reload**, or put another result on a step.
- **Saved data**: when a part of Kinetic's storage files is damaged, Kinetic puts everything back from its copy, keeps what the damaged storage had, and says so. The damaged data replaced the good copy after about a second, without a word.
- **Saved data**: when damage in a storage file ends Kinetic before its window opens, the next start moves the storage files to a folder of their own and uses the copy. Kinetic did not start again before.
- **Saved data**: what you change while another program holds both the storage and the copy is no longer lost when you close Kinetic. It goes to a second file, which the next start reads.
- **Saved data**: after **Start without it**, the older data also comes back when the copy became free while Kinetic was still open. The next start showed the nearly empty new data, without a message.
- **Auto Builder**: when the project folder is gone and you choose the top folder of a robot project, or a folder that has a `kinetic` folder farther down, Kinetic asks and offers the folder that holds its files. It wrote a second set of files at the top.
- **Test Day**: when Kinetic's storage is full, closing the desktop app, **Restart now**, and **Restart and update** ask first. The last results are only in memory then, and they were lost without a word.
- **Alliance in robot code**: the warning about a misspelled alliance, such as `rde`, now says what to write: "red" or "blue".
- **OpMode Control**, **Practice Match**, and **Test Day**: the gaps in the run card, the match clock, and the start card are even in a small window. The switch of **PARK** stands on the same line as the counter beside it.
- **Auto Builder**, tank drives: the time of a turn on the spot at a corner of a path is now the time that the turn takes within your turn limits. Before, it was wrong both ways: with straight handles at a 90° corner, the path showed 4.87 s where 4.55 s is right, and other corners took less time than the robot needs. The time of such a path and its autos changes in the editor, the preview, and **Optimize**, which counted too much time saved for a corner it made smooth. The robot stands still at the corner while it turns, also in the preview. Your files stay as they are. Mecanum and swerve times do not change.
- **Robot library**, tank drives: the robot plans that turn the same way, and its target heading speeds up and slows down within your turn limits. Update the library, so that the robot drives the times that the app shows.
- **Optimize**: when an event marker without an end starts a command, **Check these** says how far the route moved while the command can run. An intake could be steered away from its game pieces without a word. To keep the route there, turn on **Zoned** for the marker.
- **Optimize** keeps the commands of your autos running. When a faster path ended a race or deadline group early, a delayed command in it, such as an intake after a wait, was cut off or did not start, and the panel said that it still runs. Kinetic now looks for the fastest route that keeps every command as long as before. When there is none, the panel names what the auto loses, and **Use this route** needs your OK. For an auto with such a group, the search can take twice as long.
- **Optimize**: **Check these** also names a command that now starts or ends more than 2 in away from its old place, or that has less time until its group ends. A path that keeps its shape only in part says up to which waypoint.
- **Optimize** in a small window with a large UI scale, such as 1000x640 at 150%, has room: the page scrolls. The panel was about 16 px high there.
- **Optimize**: a line joins the **Old start** label to its mark on the field, and the mark is on top of the robot.
- **Guide**: [Optimize a path or an auto](auto-builder.md#optimize-a-path-or-an-auto) says what a marker's command holds, and that a new route can be as close to an obstacle at another spot as yours was.
- **START** is no longer refused because of an **INIT** that never happened. After an **INIT** from the app whose OpMode could not be made, or that the Driver Station replaced, the robot said that this OpMode was about to start, and ignored **START** for the right one until somebody pressed **INIT** again. An automatic **STOP** for that **INIT** no longer stops another OpMode either. Update the robot library too.
- **Accuracy test**: the line to copy has 999 as the heading number for MegaTag 2, as the [guide](vision.md#fusing-vision-with-odometry) says. It had the value of a robot that stands still, so a turning robot corrected its heading with an old one. If you copied the line for MegaTag 2, change the third number to 999.
- **Limelight**: Kinetic now says when the camera accepts no robot heading. One request that hangs can hold back all headings for up to 15 seconds, while the camera still counts as connected, and the **MegaTag 2** pose can be wrong for that long. The log says so once, and the **Limelight** and **MegaTag and odometry** cards show what to do. The age of the last accepted heading is the topic `<name>/headingAgeMs`. Update the robot library too.
- **Test guard, safety**: a run that is armed after the Driver Station link was lost stops in its first loop in `STAND` and `WALK` too, also in Kinetic's own tests. It could drive on until the SDK ended the OpMode, for up to about 1.5 s. Runs that wait for `confirmed` before `arm()` had no such gap. Update the robot library too.
- **Laptop gamepad**: a button that you hold on the laptop counts as one press, also when the robot itself was too busy to read the laptop gamepad for more than 0.2 s. It could count twice, so a toggle could switch back. After such a pause, let go of the button or trigger once to use it again. Sticks go on. Update the robot library too.
- **Robot check**: when the robot refuses to read a sensor that it read before, the card clears the reading and turns **Start** off, also when no test runs on that sensor.
- **Test guard**: both examples in the [robot API guide](robot-api.md#kinetictestguard) leave the wait for A in competition mode. They kept asking for A, though a test cannot start there. If you copied one, add `&& !Kinetic.isCompetitionMode()` to its wait loop.
- **Correction to 1.9.36**: `KineticAdapters.limelightHeading` and the changes to the test guard need robot library 1.9.36 or newer, which that list did not say. With an older library, code that calls `limelightHeading` does not build. [Update the library](robot-setup.md#update-the-library) first, then change the line, build, and deploy.
- **Correction to 1.9.36**: that list said that a test with `KineticTestGuard` stops 0.5 s after the link is lost, and that the **Robot check** shows no old reading while the robot refuses a sensor. Both were true only in part until this version, as the lines above say.

- The **Auto Builder** follows the project folder. When you come back to Kinetic after a `git pull`, it loads the files that you did not edit again (**Undo** brings the old version back), and new files appear. Before, it showed the old versions until you opened the folder again. A file with unsaved changes is only marked, and **Save** asks which version to keep.
- **Load from disk** also loads the new paths that the auto uses. They showed as missing.
- **Save** in the **Auto Builder** says **Everything is saved** only when every file is in the project folder as you see it. It said so with no file on disk after the folder was renamed, and with one file left in the folder it wrote only the files you had changed. It now names the missing files and asks whether to save them again or leave them out.
- **Load from disk** during **Save** writes nothing else until you save again, and **Rename** leaves unsaved changes unsaved. Both could put only a part of a new route from **Optimize** in the folder, so its paths no longer met.
- **Test Day** in a web browser with full storage: checklists of two robots with the same file name no longer share their results.
- **Test Day** in a web browser: you can delete saved checklists in the question **Continue with saved results?**, which now lists them in rows. Each **Start a separate checklist** left an entry that stayed for good.
- **Test Day** in two browser windows: **New session** clears the results in both, also when the other window saved just before.
- **Send to robot** in the **Auto Builder** checks every file that it sends against the project folder. After a `git pull` with Kinetic open, it sent the old version of a file that you had not edited, and reported success.
- **Auto Builder**: **Ctrl+S** on the start page does nothing. It offered **Keep mine**, which replaced the real project settings with the defaults: the robot size, no-go areas, and linked waypoints were gone. Settings that Kinetic has not read yet can now only be loaded, and **Create a project here** opens a project that arrived in the folder since.
- **Auto Builder**: after **Restore** of unsaved changes, **Save** asks when the file changed while Kinetic was closed, for example with a `git pull`. It replaced the newer version without a question. This also holds for files on the robot.
- **Auto Builder**: a file that another program holds open is no longer called deleted. Kinetic says that it is open there, and writes nothing.
- **Auto Builder**: renaming a path no longer asks about autos that do not use it.
- **Dialogs** that replace your tabs, your project settings, or a season pack start on **Cancel**, too. The question about a season pack names the pack that you would lose.
- **Dashboard**: a layout that you open from a file, from the project, or from the robot has its own OpMode picks on its **OpMode control** cards.
- **Auto Builder**: number fields no longer show "-0.0 mm" in the tooltip of the unit.
- **INIT**, **START**, and **STOP** stay in place in more cases, so that a quick press on **STOP** does not miss:
  - Beside the steps of **Test Day**, the state is one short word. "INIT ends" and the OpMode's name made every step taller, and is now in the tooltip only.
  - In the **Live robot** panel of **Test Day**, **START** and **STOP** are there with nothing running and without a link, too. **Choose…** is above them.
  - On the tool pages and in the **OpModes** menu of **Shooter & Vision**, the state of an OpMode always has its room.
  - A page that gets shorter while you look at its end no longer moves.
- **STOP** in the connection bar is now the first button, and there whenever a robot is connected: gray while nothing runs. When the link is lost, it stays if an OpMode was on. It moved by up to 109 px when an OpMode was initialized or started.
- **Messages** on pages with **INIT**, **START**, or **STOP** always show on the line in the status bar, also while no OpMode is on. The row that they left free above the status bar could hide **STOP** in a small window. **Show all** opens the full messages.
- **Test Day**: **START** in the **Live robot** panel shows the name of the OpMode on two lines when it is long. It was cut.
- **OpMode Control**: **STOP** is whole in view in small windows and at a UI scale of 150 % in a browser, without scrolling.
- When the robot does not answer **INIT** or **START** for 3 s, Kinetic says so, and you can press it again. The button waited for 10 s. A **Start in 5 s** run whose **START** gets no answer sends **STOP** after 3 s, too.
- **Messages** in a very narrow window: "Press STOP on the Driver Station" is whole.
- **Screen readers**: a warning that comes and goes, for example from a loose hub cable, is read out at most every 30 s.

## 1.9.37

- **START** runs only the OpMode that you pressed it for. When somebody else's **INIT**, from another laptop or from the Driver Station, reached the robot just before it, their OpMode started. Now the robot ignores that **START** and says why. **STOP** always works, as before. Update the robot library too.
- **Undo after Optimize** in the **Auto Builder** takes back all of the changed files or none. After one of the paths was renamed, or another file was edited, it took back only a part, and **Save** could store paths that no longer meet. It now names the file to undo first. Later changes to the project settings stay.
- **Undo after a rename** in the **Auto Builder** no longer brings the old name back. The auto then had a step with a missing path.
- **Optimize** shows how many things there are to check right above **Use this route**. In a small or scaled window, the whole panel scrolls, so the time and the notes have room.
- **Optimize**: the field marks the **Old start** with its name and an arrow. The marks no longer cover step numbers, and in an auto only starts and ends have one.
- **Optimize** keeps a result when you press **Escape** or open another file, and says so. Open **Optimize** on the same file to see it again, as long as no file changed.
- **Optimize**: **Start** no longer drops a number that is out of range without a word. It shows which one to correct.
- **Save** in the **Auto Builder** no longer makes a new folder with only the changed files when the project folder was moved, renamed, or deleted. It asks where to save, and then saves all of your files.
- **Auto Builder**: a step with a name such as `__proto__` or `constructor` in a file shows as missing. It stopped the page, or the inspector of every file.
- **Optimize** keeps the shape of a path while a named command runs beside it in a parallel, race, or deadline group, as the panel promised. It could move the route away from the game pieces while the intake ran, up to 4 in in our example auto. A command without a preview time holds the whole path, so some autos now gain less time. The result names these commands. See the [guide](auto-builder.md#optimize-a-path-or-an-auto).
- **Optimize** finds faster routes for paths with many waypoints. From about 8 on, it mostly found nothing.
- **Optimize** keeps the extra room beside obstacles at every place of the route. When your route was close to an obstacle at one place, the new one could be as close to it anywhere, for example at a corner. A route that crosses a no-go area no longer gets deeper into it.
- **Optimize** says under **Check these** also when the new route has 4 in or less beside an obstacle and that is at most half of the room before, and when it still touches something, how deep, and how much longer. The seconds saved are now the difference of the two times beside them.
- **Messages, safety**: a message that STOP did not work stays on the line in the status bar, whatever else comes. A warning that came back every few seconds, for example from a loose hub cable, took its place. Other messages now take turns beside it, and the same message again is not a new one. In a narrow window, they wait behind it.
- **Messages** that waited more than 10 s say how old they are. A note is no longer shown late, and a new alliance takes away the note about the old one.
- **Messages** on the line use two small rows, so what to do is readable on a phone, too. It was cut to "Press STOP on t…".
- **Hub warnings** name the hub first, as in "Expansion Hub 2 is not responding".
- **Show all** leaves the large **STOP** on **OpMode Control** in view. After a click on **Show all** and **Show less**, messages close by themselves again.
- **Not connected to the robot** closes as soon as the link is back.
- **Test Day** in a web browser no longer shows the results of one robot on the checklist of another robot whose file has the same name. A browser does not tell Kinetic the folder of a file, so Kinetic asks: **Continue** with the saved results, or **Start a separate checklist**. It asks the same for a starter checklist that is not saved as a file. Results from earlier versions are still there, under **Continue**. The desktop app knows the folder, so files there never shared results.
- **Test Day** in a web browser: a checklist that you opened stays open when you visit another page or reload the tab, and **Robot check** can save to it.
- **Test Day** in two browser windows: a tab that still runs an older version no longer erases results in the updated one. Its new marks count, and what it does not have stays. Reload every open Kinetic tab after an update.
- **Test Day** in two browser windows: when the storage was full in one window, its next save no longer erases what the other one saved in the meantime.
- **Test Day**: **Delete** under **Results whose step is gone** works when another window saved while the question was open, and says so when the result is no longer there. Before, it did nothing.
- **Detections** names **Tag map** when your season has no tag layout, also for tags you saved under another season.
- **Saved data**: after **Start without it** at two or more starts in a row, the older data counts again as soon as it can be read, as after one. The robot address and a checklist stayed the new ones.
- **Saved data**: while another program has Kinetic's copy open, the message says that it is still `page-storage.json` and which name it gets later. It named a file that was not there yet.
- **Settings**: the message about a damaged settings file also names the UI scale and the mode when they are at their defaults.
- **START** stays off for an OpMode that somebody initialized elsewhere as long as you picked another one of its kind here, also after your OpMode ran. After one run, a single click started the other one, while the list still showed your pick.
- An Autonomous you picked no longer holds **START** when the Driver Station initializes the TeleOp.
- **Use** takes no click in the first 0.7 s after it appears or its name changes. In **Test Day**, a click meant for a step could press it.
- **Test Day** in a narrow window: the bar with **Use** no longer covers the button that has the focus or the step you select with **J** and **K**. It starts with "START is off", the **Live robot** panel has the full reason, too, and after **Enter** on **Use**, **Tab** goes on from **START**.
- **Autos & Field**: **Use** is right above the buttons, so it is in view together with **START** in a small window.
- **Connection bar** on a phone: **STOP** is whole down to 320 px, also while Kinetic records, and **Robot details** no longer lies under **Red**, where a click set the alliance.
- **INIT**, **START**, and **STOP** stay in place from INIT to stop in a narrow window. On **Autos & Field**, on **OpMode Control**, and in the **Live robot** panel of **Test Day**, a second click could land on another button. They also stay in place when the robot stops responding or the link is lost. In the panel, **Start in 5 s** is now under **START** and **STOP**.
- **STOP** stays under the pointer on a scrolled page, too. On **OpMode Control** in a narrow window, it jumped when somebody else pressed **INIT** during your run, because the browser scrolled the page by itself.
- **INIT**, **START**, and **STOP** also stay in place when a message opens or closes, from the click on **INIT** until the OpMode ended. **INIT** closed the row of an open message, the page got taller, and on a scrolled page the buttons moved by up to 87 px. The row now stays free, and messages show in the status bar.
- **Vision example** (`KineticVisionExample.java`): the fused heading no longer follows the MegaTag 2 heading, which is the robot's own heading, a little late. Frames taken in a turn faster than 30 degrees per second are left out, because MegaTag 2 works out the position from that heading too. If you copied the example and use **APPLY**, add `fused.visionStdDevs(8, 8, 999).maxSpinDegPerSec(30);` before the first loop. See [Vision](vision.md#fusing-vision-with-odometry).

## 1.9.36

- **Limelight, safety**: send the robot heading for MegaTag 2 with the new `KineticAdapters.limelightHeading(limelight, yawDegrees)`, not with `limelight.updateRobotOrientation(...)` as our guides said. The SDK's call waits for the camera's answer, up to 15 seconds when a camera hangs, and the motors keep their last power for that long. The new call sends the newest heading from a background thread, so your loop never waits. **Change this line in your robot code.** The [vision guide](vision.md#megatag-1-and-megatag-2), the example, and the help texts in the app use the new call.
- **Test guard, safety**: a test with `KineticTestGuard` now stops 0.5 s after the Driver Station link is lost, with the reason "Stopped: the Driver Station link was lost." Before, a held A stayed held in the last packet, and the robot drove on until the SDK ended the OpMode, about 2 s later. Your code does not have to change: `mustStop` returns true, also when a path follower drives the motors. Kinetic's own tests stop, too.
- **Test guard, changed**: `maxPower(p)` can only lower the cap of a tier. Before, it could raise it, so that motors moved in `READ` and `HAND`, or ran above 0.5 in `WALK`. A test that needs more power now has to use `STAND` or `HOLD`; otherwise it stops with "the power was above the output cap".
- **Test guard, changed**: with `allowFullDrivePower(true)` and `STAND`, `arm()` refuses until `confirmed(gamepad1, gamepad2)` has seen A, before every run.
- **Test guard**: the [robot API guide](robot-api.md#kinetictestguard) shows how to follow a path with the guard, which can stop a path follower but not limit it.
- **Robot check**: while the robot refuses to read a sensor, its card shows no old reading, and its test cannot start. A test that is running ends without a result instead of a wrong Fail.
- **Settings**: the message about a damaged settings file names only the settings that are at their defaults, by their names in Settings. It also named the mode and the UI scale after both were back. The message is no longer lost when Kinetic ends right after it finds the damaged file.
- **Simulator**: the fake Limelight has ten pipelines, as a real one does: three demo pipelines and seven unnamed ones. It answered the **Vision** page with an error after the third.
- **Pose estimator**: the table in the [vision guide](vision.md#fusing-vision-with-odometry) was wrong about adding all three corrections to your own pose. It said that this is as good as writing back the whole pose, because its simulation had no odometry noise. With noise, that pose drifts, more with a faster camera. Write back `x()`, `y()`, and `heading()` together. The guide also says when no correction at all is better: with a right heading and good odometry.
- **Pose estimator**: it recognizes small corrections that your code applied, also in odometry noise and at sharp starts. Before, it missed them and counted them twice. A pose that all three corrections are added to was 1.4 to 3.1 in off on average in our simulation, and is now 0.6 to 0.7 in off. This needs the new library.
- **Optimize** keeps a legal start legal: when the start of an auto may move, the new start gets no new start warning (G304 this season) on either alliance. It could move the robot away from the wall without a word. A start that already had a warning can still move, and when an auto gets any new rule warning, the result names it under **Check these**.
- **Save** no longer replaces a path, an auto, or the project settings that another program, such as Git, changed on disk while they were open. It writes nothing and asks: **Load from disk** (**Undo** brings your version back) or **Keep mine**. A file that was deleted comes back only when you click **Save again**. Other line endings alone are no change.
- **Send to robot** (when it saves first), **Rename**, and **Delete** in the **Auto Builder** check the files on disk the same way. After **Load from disk**, nothing is sent, renamed, or deleted, so you can look at the loaded version first.
- **Saved data**: when another program, such as antivirus, had one of Kinetic's storage files open while Kinetic started, layouts, Test Day results, measured tags, and everything else Kinetic remembers were gone, without a word. From its first good start on, this version keeps its own copy, puts the data back, and says so. When the storage and the copy each have their own changes, for example after you went back to an older version, Kinetic keeps both and says where. After **Start without it**, the older data counts again as soon as it can be read, and what you changed in between is kept in a file. If the storage is already empty at the first start of this version, the data cannot come back, but Kinetic says that it is missing. See [Troubleshooting](troubleshooting.md#kinetic-says-saved-data-restored).
- **STOP** in the connection bar and in Test Day's **Live robot** panel counts also when another OpMode is initialized or started while you press it. That click could be lost. In the connection bar, **STOP** is now before the OpMode's name, so a longer or shorter name moves it only when the bar has to make room. When you let go beside **STOP** after you pressed it, Kinetic sends STOP all the same.
- **STOP** in a Test Day step, in the **Live robot** panel, on **Autos & Field**, and in the **OpModes** menu of **Shooter** works while the robot has not reported your **INIT** yet. It was off, or not there.
- **Dialogs** that delete, discard, or replace something start on **Cancel**, so that **Enter** pressed twice does not delete it. When a dialog also offers an answer that keeps your work, such as **Save all**, or **Load from disk** when you save (**Undo** brings your version back), it starts on that one.
- **Shooter & Vision**: the **OpModes** menu opens beside the side bar. In many window sizes it opened partly under it, so you could not see **INIT**, and a click there opened another page.
- **Dashboard**: a layout saved under another name, or added from a file, keeps its own OpMode picks on its **OpMode control** cards. A pick in one changed the other. Copies made with an older version still share theirs: save them once more under a new name.
- **Windows contrast themes**: the alliance in the connection bar has a hollow mark until you pick it, also while Kinetic is not connected. The pick changed nothing that you could see.
- **Numbers**: **Measure** on the Field card never shows -180.0°, and the Limelight and **Readouts** cards never show -0.0. The same goes for other cards and pages with rounded numbers.
- **Test Day**: a double click on **Pass**, **Fail**, or **Skip** marks one step. With the filter **Not done** or **Failed**, it could also mark the next step. A step that you mark now stays in the filtered list until you click a filter again.
- **Test Day**: when you come back from another window, the selected step stays selected. An older step was selected again, so the next key changed its result.
- **Test Day**: the keys never mark a step that a filter hides or that is behind a dialog. When you scrolled the selected step out of view, the first press brings it back, and only the next press marks it. A key that is held down marks one step.
- **Test Day**: in **Results whose step is gone**, a step is chosen for you only when its words, its heading, and its indented lines fit. For a result from version 1.9.28 or older, you always choose the step. After **Put on this step**, the step has **Undo** until you change it.
- **Test Day**: a result that you put on a step no longer hides that the step had failed before.
- **Test Day**: when Kinetic's storage is full, the results stay as long as Kinetic is open, and a line at the top says so until they are saved. They were lost when you opened another page.
- **Test Day**: when a message closes at the end of the list, the steps stay in place.
- **Test Day**: a step that is to do again because a step with the same words was added or removed says so. It said that its blanks changed.
- **Test Day**: when you copy a step in the file and then remove the copy, the step gets its result back.
- **Test Day**: **Reload** says when the checklist file is missing or is not saved as UTF-8, and the start page names a missing file. Your results are kept.
- **Test Day**: a new checklist without a file no longer starts with the results of an earlier one with the same title that was saved in your project.
- **Test Day**: Kinetic no longer keeps a copy of results from before version 1.9.33, which nobody could open. **New session** deletes a copy that is already there.
- **Test Day**: in a narrow window, **without a step** takes you to a title that is in view.
- **Test Day**: while an OpMode is on, the steps of other OpModes say which one **INIT** ends.

## 1.9.35

- **INIT and START**: when you picked an OpMode and somebody else initializes another one, **START** stays off until you click **Use** and its name, also when you had not pressed **INIT**. It started the other OpMode with one click. A pick that the page only remembers from an earlier start of Kinetic does not count, so **INIT** on the Driver Station and **START** in Kinetic work as before.
- **INIT and START**: when your OpMode was stopped before somebody initialized another one, or the robot restarted, the message no longer says that the other one replaced yours.
- **START** also names the OpMode on the **OpMode control** card, when it is not the one you picked there and the card has room, and in Test Day's **Live robot** panel. It did so only on **Autos & Field** and **OpMode Control**.
- **OpMode Control** and **Test Day**: in a small window, the reason why **START** is off and the **Use** button are in view. **OpMode Control** shows them right above the buttons, **Test Day** at the lower edge of the window.
- **OpMode Control**: **INIT**, **START**, and **STOP** keep one height with a long OpMode name and are in view in a very small window. The name takes one line on the buttons, and the line under them has the whole name. On the **OpMode control** card, a long name no longer makes the buttons lower while the layout is unlocked.
- **Keyboard**: after **Use**, the focus goes to the group with **INIT**, **START**, and **STOP**. It was lost.
- **Test Day**: a checklist that is open in two browser windows keeps the results of both, and each window shows what the other one saved. The last window to save erased the other one's results. Each window shows the value that the other one filled in, and the last one typed counts.
- **Test Day**: a step that is to do again because its result is from an older version of Kinetic says so. It always said that the checklist changed. After a visit to version 1.9.30, a passed step no longer says **Do it again**.
- **Messages** while an OpMode is on: a new warning or error always gets its turn on the line in the status bar. An older error could hide it completely. A message that STOP did not work comes back after each of them, and stays until it no longer applies.
- **Messages** while an OpMode is on: the line starts with what to do, for example **Press STOP on the Driver Station now.** On a small laptop screen, that part was cut off.
- **Messages**: notes no longer push out a warning or an error, and **Show all** shows every message, also in a short window. It showed only two there.
- **Messages**: a screen reader says each new message once, and an error right away. While an OpMode was on, it said nothing about a message that had to wait.
- **Messages** in a phone browser: while an OpMode is on, the message uses the whole width of the status bar. Its text did not show at all.
- **Connection bar** in a narrow browser window: **STOP** is always whole, also while Kinetic records and the robot and the OpMode have long names. The recording then shows only its dot.
- **Tag map**: a season without a tag layout no longer uses the tags you measured for DECODE by itself. **Tag map** says under which season they are saved, and **Use here, too** copies them. If you measured tags for your season with 1.9.29 or older, click it once. Nothing is deleted.
- **Tag map**: when your season gets a tag layout later, the tags you measured before stay under **My own tags**, and **Use here, too** copies them to the layout.
- **Detections** and the **Camera** card know the tags your team measured, as **Tag map**, **Accuracy test**, and **3D Field** do.
- **Settings**: when Kinetic closed in the first second after a damaged or missing settings file, the next start lost your settings and turned automatic downloads on again. It now gets them back.
- **Recordings**: a topic that holds only the number a sensor sends when it sees nothing says that there is no data to plot. It drew a flat line without a scale.
- Counts and plot labels use the same number format on every computer, such as 4,050. On some, the language of the computer changed the comma and the point.

## 1.9.34

- **Auto Builder**: **Optimize** looks for a faster route for a path, or for every path of an auto. It shows the old and the new time and both routes on the field, and changes nothing until you click **Use this route**. It can change curves, middle waypoints, and when the robot turns, and also move the poses you allow, such as the place you shoot from. Speed limits, zones, and locked waypoints stay. It keeps 2 in more room beside obstacles than their margins ask for, where your route has it; you can change that. See [Optimize a path or an auto](auto-builder.md#optimize-a-path-or-an-auto).
- **Robot library**: `KineticTestGuard.allowFullDrivePower(true)` lets your own drive test use more than Kinetic's 0.6 output cap, for example to follow a path at match speed. It is off by default, and it works only when the person stands back or holds A. See [KineticTestGuard](robot-api.md#kinetictestguard).
- **Hardware**: **Robot check** no longer keeps saying that the robot refused to watch a sensor after it accepted a moment later.

## 1.9.33

- **Test Day**: a changed checklist never deletes a result, note, fill-in value, or capture. When two steps had the same words and the checklist was edited, versions 1.9.29 to 1.9.32 could delete the result and notes of one of them, also at the first start after an update, and that step could then show the result of the other one. Kinetic cannot see or undo this afterwards, so check the steps with the same words after the update.
- **Test Day**: a result that no longer fits a step is in **Results whose step is gone**, at the end of the page and of the report. Put it on a step, or delete it. See the [guide](test-day.md#start-over). When you restore the file, the result comes back by itself, unless there is a newer one.
- **Test Day**: when it is not clear which result a step had, the step is to do again and shows no notes that may be from another step.
- **Test Day**: after you correct a heading or a word, or move a step to another heading, the step keeps its notes, is to do again, and says what changed. After a new heading, notes were hidden or on the wrong step.
- **Robot check**: **Save to Test Day** adds the report to the right step, also when the checklist file changed and Test Day has not reloaded it yet.
- **Test Day**: a message says when the app's storage is full and new results are only in the open session.
- **Pose estimator**: the guide of 1.9.31 was wrong about **APPLY**. It said that you may add `correctionX()` and `correctionY()` to your own pose. When your heading is off, that pose drifts as if there were no camera. If your code does this, write back `x()`, `y()`, and `heading()` together instead, when `correctedThisLoop()` is true. The [vision guide](vision.md#fusing-vision-with-odometry) also says how to keep your own heading, and what to do when you keep raw odometry separate. The estimator itself has not changed.

## 1.9.32

The robot library has changed in this version, too: open **Settings > About** and click **Update Kinetic in this project**, then **Build & Deploy**.

- **OpMode control** card: each card keeps the OpMode you picked, on this laptop. The pick was lost when the Dashboard changed to another tab, which **Auto tabs** does by itself.
- **Test Day**: **INIT**, **START**, and **STOP** in a step each keep one place and are off while they do nothing, and in the **Live robot** panel STOP stays where it is when the OpMode starts. START took the place of INIT, and STOP that of START, so a second click could start or stop the robot.
- **Test Day**: the first click on **INIT**, **START**, or **STOP** in a step always counts. It was lost when a step above without these buttons was selected, because the steps moved up while the mouse button was down. **STOP** at the top and **Esc** always worked.
- **Test Day**: in a narrow window, the steps no longer move when an OpMode is initialized, starts, or stops. The **Live robot** panel above them has one height, and scrolls when it holds more.
- **Autos** (`KineticAuto`): when nobody picked an alliance and the OpMode is fixed to one, the **Auto/Alliance** chooser says so. It only said that nobody picked. This needs the new library.
- **Recordings**, **Drive Tuning**, and the tuners: the numbers beside very small values in a plot differ from each other, for example 5e-5 and 1e-4. They all said 0.
- **Settings**: when `settings.json` was damaged, the message also names **Beta updates** as a setting to check.
- **Tag map**: the line about field poses reads right for one tag.
- **Connection bar**: on a small laptop screen, **Red** and **Blue** keep their words longer while an OpMode runs, and the lock also shows beside the marks alone.
- **Alliance**: a pick made while the robot is not connected shows a filled mark in the connection bar, also when you click the alliance that is already shown. The tooltip says when Kinetic sends it. Nothing changed on the screen before.
- **Windows contrast themes**: the alliance that is set keeps its mark, and only the alliance that is shown has an outline.
- **Autos**: when the auto you picked is not on the robot, the warning says **Picked auto missing**, and names it once. It said that no auto was picked.
- **Autos** (`KineticAuto`): when your code misspells an alliance, a warning shows beside **START** and in **Auto choices**, and a message comes after START. It was only in the log and on the Driver Station.
- **Dashboard**: when another browser window changed, renamed, or deleted your layout, the tooltip of **Not saved** says how to keep your changes: save them under another name in **Settings > Layouts**. It said to reload the page, which loses them.
- **Pose readouts**: no field line, pose card, or measurement on a card shows -180.0°, -0.0°, or -0.0 in, and the **Measure** panel of **3D Field** never shows -180°.
- **Graph** cards: the numbers beside very small values differ from each other, for example 5e-5 and 1e-4. They all said 0.000.
- **Test Day**: **J** and **K** start at the next open step, so you can use the keyboard without a click first.
- **Guides**: the [robot API](robot-api.md#match-alliance) says when the **Auto/Alliance** chooser can show another alliance than the connection bar.

## 1.9.31

The robot library has changed in this version, too: open **Settings > About** and click **Update Kinetic in this project**, then **Build & Deploy**.

- **INIT and START**: when somebody initializes another OpMode on another laptop or with the Driver Station, your own pick stays. In 1.9.30, **Autos & Field** took over the other auto without a message, and your **INIT** and **START** ran that one. **OpMode Control** and the **OpMode control** card have the same fix.
- **INIT and START**: when another OpMode takes the place of the one you initialized, **START** stays off until you confirm the new one. This holds on **Autos & Field**, **OpMode Control**, the Dashboard, and **Test Day**. **START** names the OpMode that it starts.
- **INIT and START**: a pick that is not on the robot at the moment, for example after a restart with other code, stays and says so.
- **Alliance**: while an OpMode runs, the **Auto/Alliance** chooser is locked and says why, like the buttons in the connection bar. It took a pick and showed it, but the robot never used it. With an older app, the robot sets the chooser back at once.
- **Alliance**: of two picks close together, in the connection bar and on the chooser, the later one always counts. A click that reaches the robot after START no longer shows as set for a moment, and Kinetic says that it is not used.
- **Alliance**: a pick made while the robot is off is sent when the robot starts and nobody picked there, with a message. Kinetic asked first, unless you had just started it.
- **Autos** (`KineticAuto`): after `Kinetic.setAlliance(null)`, an auto without a default uses the project's alliance. It used the forgotten one from the chooser.
- **Pose estimator**: after a bump while the robot drives, one wrong camera frame no longer starts the recovery again; a second one does. When one frame in ten is wrong, expect about 2 to 4 seconds with 5 camera frames a second, and 1 to 2 seconds with 10. In 1.9.30 it was about 3 to 6.5 seconds, and 1.5 to 3.5.
- **Pose estimator**: the guide says how to use the correction in **APPLY**: write back the whole pose, or add `correctionX()` and `correctionY()` to your own. Do not write back only `x()` and `y()` with your own heading: since 1.9.29, the pose gets worse than before when that heading is off. (Adding the two corrections was wrong advice: see 1.9.33.)
- **Connection**: one broken program on the robot's network can no longer keep new laptops from connecting, or disconnect the others. The robot kept its huge messages in the log in full and sent them all to each new laptop. A log line now ends after 8,000 characters and says how many are missing. Many requests for the whole state from one program no longer hold back the answers to the others.
- **Connection bar**: in a very narrow window, **STOP** stays whole and nothing lies on top of it. The theme switch, the battery, and the address give way first, and **Disconnect** becomes an icon. The **Robot details** button shows the battery and the address.
- **Tunables**: a saved value that waits for the next INIT says so. It showed the value from the code with a green **Saved**.
- **Code & Deploy**: a project shows **Reading the version** until Kinetic knows its library version. An old library could show a green **Installed** first.
- **Settings**: when `settings.json` is damaged and locked by another program at the start, Kinetic uses the copy it has and says what is wrong until it is solved.
- **Recordings**: one impossible reading (1e30 or more) no longer flattens the plot. It is left out, and a line above the plot says so.
- **Test Day**: after you edit a checklist, no step shows a result that nobody gave it, and an older **Passed** no longer replaces a newer **Failed**. When it is not clear which step a result belongs to, the step is to do again, says why, and keeps its notes. That includes all results from 1.9.28 and older, and results from 1.9.29 and 1.9.30 for steps with the same words.
- **Test Day**: after **Reload**, the selected step and an open note stay with their step when its number changes.
- **Dashboard**: a message that opens while an OpMode is in INIT or running no longer pushes the cards and the field away. It takes one line in the status bar, and **Show all** opens it in full.
- **Field**: with another season's rules active and no **Field drawing** chosen, every field, 3D Field with its Measure and Camera check panels, and a new Auto Builder project show that season's field, or plain tiles when Kinetic has no drawing for it. They showed the BIOBUZZ field and its tags.
- **Tag map**: in a season that Kinetic has no tag layout for, the tags your team measured are there again in **Tag map**, **Accuracy test**, and **3D Field**, also those saved with 1.9.29 or older. 1.9.30 saved them, but did not find them again. Tags that you saved under another layout in 1.9.30 can be copied with one click.
- **Autos & Field**: **INIT**, **START**, and **STOP** stay in place while an auto starts and runs. Their card is now the first one beside the field; **STOP** slid down by up to 117 pixels, because the cards above it grew. On **OpMode Control**, they no longer move at START either.
- **Alliance**: while nobody picked, the **Auto/Alliance** chooser outlines the alliance that its text names. It could outline Red and say that Blue is the default.
- **3D Field**: a very large distance in the **Measure** table shows as, for example, 1.41e+15 in, and the table stays in its card.
- **Field**: the legend no longer covers the letters **x** and **y** of the field's axes.
- **Updates**: **Download updates automatically** also stays off when your settings file is missing. After a missing or damaged settings file, nothing downloads before Kinetic has your choice back.

## 1.9.30

- **Alliance**: the **Auto/Alliance** chooser says when nobody picked an alliance, and when the OpMode is fixed to one and does not use your pick. It showed both like a normal pick. You can still pick there.
- **Autos & Field**: the warning that START runs nothing also stands right above **INIT** and **START** and in the **Auto choices** card, so you see it where you press them.
- **Autos & Field**: when an auto was initialized somewhere else, for example on the Dashboard, the page selects it, and its **START** works.
- **Autos**: after START, the warning no longer says what START would do. The message about an auto that is fixed to one alliance no longer says **Running** in INIT.
- **Cards**: an extremely large number shows as, for example, 1.80e+308, and no longer runs out of its card. Drawings stay inside their limits, too.
- **Tag map** and **Accuracy test**: when Kinetic has no tag layout for your season, they no longer use the tags of an old season, and ask you to pick a layout. **3D Field** shows no old tags either when **Settings > Project > Field drawing** is **Plain tiles**.
- **Updates**: when you change **Download updates automatically** or **Beta updates**, your choice also stays after your settings file gets damaged.

## 1.9.29

The robot library has changed in this version, too: open **Settings > About** and click **Update Kinetic in this project**, then **Build & Deploy**. Update Kinetic on every laptop that connects to the robot.

- **STOP**: one extremely large number from the robot, a recording, or a file could freeze the whole window, so STOP and Esc in Kinetic did nothing. Some distance sensors send such a number when they see nothing. Every chart, grid, and drawing now has a limit.
- **Alliance**: Red and Blue are two buttons in the connection bar. A solid outline means that the alliance is set on the robot, and a dashed one that it is not. You can click the one that is already shown to set it.
- **Alliance**: the newest pick wins, wherever somebody made it: in the connection bar, on the **Auto/Alliance** chooser, with a gamepad, in robot code, or on another laptop. A pick reaches the robot before the first INIT, too.
- **Alliance**: Kinetic no longer sends an alliance that it only remembers from last time, also not after the robot restarts. A TeleOp that asks for the alliance gets none when nobody picked one and the code has no default.
- **Alliance**: Kinetic sends a pick that you made while disconnected only when the robot is stopped and nobody changed its alliance in the meantime. Otherwise it shows both, and you decide with one click.
- **Autos** (`KineticAuto`): Kinetic says when START runs nothing, and why, for example because the auto is not on the robot. It showed a normal running auto. It also says when an auto that is fixed to one alliance does not use your pick, and when the code misspells an alliance.
- **Autos** (`KineticAuto`): the status and the warnings of an auto start fresh with each INIT.
- **Virtual gamepad**: on a slow link, a locked on-screen stick or a held key could move the robot for a moment after START. The robot now waits until Kinetic has let go of it. This needs the app and the library of this version.
- **Tunables**: a saved value no longer jumps in while an OpMode runs because robot code registers another class. It waits for the next INIT.
- **Robot library**: many saves in a row on a slow disk no longer fill the robot's memory or hold up STOP, and every sender gets a true answer.
- **Pose estimator**: several wrong camera frames in a row move the pose of a moving robot much less often. In return, a robot that gets bumped while it drives needs longer to find its position again: about 2.4 seconds in place of 1.4 with 5 camera frames a second.
- **Pose estimator**: in **Shadow**, and in the vision what-if of a recording, the fused pose now drives where its own heading points, so both show what **Apply** would do.
- **Shot table** and **Trajectory** no longer use the last distance when the robot reports no target through `tv`.
- **3D Field**: on a small window, the name of the route and its end stay on the screen, beside the robot.
- **Heading** card: it no longer shows 360.0°, -180.0°, or -0.0°.
- **Keyboard**: selected buttons, connection presets, and theme tiles show the keyboard focus.
- **Test Day**: results stay with their step when the checklist gets other step numbers. A pass could show on a different step. A step whose words changed is to do again, and keeps its notes.
- **Tests on the robot**: a laptop that joins a long test late still gets the rest of its data.
- **Updates**: while Kinetic cannot read your settings file, it does not download updates by itself. After a damaged file, your choices for downloads and beta versions count at once, if you saved another setting in a later session. Since 1.9.30 they always do.
- **Settings**: the message about a blocked settings file goes away once Kinetic can read it.
- **Layouts**: when another window renamed or deleted your layout, Kinetic says how to keep your changes.

## 1.9.28

The robot library has changed in this version, too: open **Settings > About** and click **Update Kinetic in this project**, then **Build & Deploy**.

- **Autos** (`KineticAuto`): when nobody picked an alliance, every OpMode runs for its own `defaultAlliance`, and the dashboard shows it. A blue auto after a red one could run as red. A TeleOp without a default keeps the alliance of the auto before it, and a pick by a person wins until the robot app restarts, as before.
- **Autos** (`KineticAuto`): a pick on the **Auto/Alliance** chooser between two runs counts for the next run. It was lost.
- **Alliance**: the alliance you pick in the connection bar before INIT wins over the default of the robot's OpMode. The alliance that Kinetic only remembers from last time no longer does. Kinetic also waits for the robot's own alliance after it connects; it could send the remembered one first and change the robot's. A pick you make while the connection is down is no longer lost.
- **Robot library**: `Kinetic.alliance("blue")` gives your own OpModes a default alliance in the same way.
- **Tunables**: a class or field that your code registers while an OpMode runs no longer makes other saved values jump. An object that your code replaced during the run gets its saved values at the next INIT.
- **Saving a layout on the robot**: when the robot's disk is slow, only the newest layout waits to be written, so many saves in a row cannot fill the robot's memory.
- **Gains** (**Shooter & Vision** and the PID and flywheel cards): the minus and plus buttons keep to the minimum, maximum, and step that your code gives a tunable. They sent values that the robot refused, such as a gain below 0.
- **Robot Web Apps**: when one click makes a page open two windows, Kinetic says that it opens only one for each click. It said that nobody clicked. After a new click, it says so again; before, it was silent for a minute.
- **Robot Web Apps** with the simulator says that the simulator does not have these pages. The desktop app said to join the robot Wi-Fi.
- **Logs & Recordings**: the **Record** button keeps its dot in Windows contrast themes.
- **3D Field**: the names of routes, steps, and the start pose move off the robot when there is room beside it.
- **Menus** with more items below no longer let the text behind them show through.
- **Shot table** and flywheel charts name their speed axis at the default card sizes, too.
- **Loop time** (**Hardware**): the chart's scale starts at 0 and has a number at the bottom and at the top. Its title says that it shows the mean of each second.
- **Help**: a search for "widget" finds the guides about cards.
- **Renamed in 1.9.26**, and not listed there: on **Controllers**, **Action labels** is now **Labels** and **Add binding** is **Add label**. In **Settings > Network**, **Warn above** is **Motor current warning**. On **Hardware**, **95th percentile** is **95 of 100 within**, and **JVM heap** is **Robot app memory**. New in the robot library since then: `KineticAuto.stopWithError(why)` and the pose estimator's `<name>/fieldSizeIn` topic.
- **Dashboard**: the menu for several selected cards says cards, and so do the Code Editor's completions, the simulator's tunables, and the protocol guide. They said widgets.

## 1.9.27

The robot library has changed in this version, too: open **Settings > About** and click **Update Kinetic in this project**, then **Build & Deploy**.

- **Tunables**: a value you change during INIT no longer jumps back to the older saved value at START when `init()` made the object. The same goes for an object that your code replaced while the OpMode ran.
- **Autos** (`KineticAuto`): without a pick, every OpMode runs its own `defaultAuto`, and the chooser shows it. It could run the default of the OpMode before it. An auto that your code loads with `load(...)` in INIT also wins over that old default.
- **Autos** (`KineticAuto`): when the auto you picked was removed from the robot between two runs, START runs nothing until somebody picks again, and the Driver Station says so. Before, another auto ran.
- **Tunables**: `Kinetic.addTunableListener` now also hears a saved value that is applied at INIT or START, as the guide says, so a controller that you update there gets it.
- **Pose estimator** (`KineticPoseEstimator`): a wrong heading also recovers while the robot turns and the camera is slow (5 frames a second). The good frames were refused as a **Jump** for as long as the robot turned. The recording viewer's what-if does the same.
- **Laptop gamepad**: a stick or button that is held at INIT or START reads as let go for the first half second, or until you let go of everything once. Before, a locked stick could move the robot for a moment when START came from the Driver Station.
- **Guides**: the [robot API](robot-api.md#your-own-opmode-linearopmode) explains `defaultAuto` and `defaultAlliance`, the auto and alliance that run when nobody picks.
- **Settings are not saved**: after you close this message, it comes back with every later change that is not saved. Before, those changes were lost without a word. **Settings** and the **Competition mode** banner also say it for as long as it lasts, and a settings file that Kinetic cannot read is said, too.
- **OpMode Control**: **INIT**, **START**, and **STOP** show a ring when you reach them with the keyboard.
- **3D Field**: when you save a robot model over another one, Kinetic says how many points and components the old one has, and you choose to keep or replace them. It kept them without a word. Points that you deleted from a saved model no longer come back.
- **3D Field**: when a file of the robot model cannot be written, for example because another program has it open, the old model stays complete and Kinetic names the file. It could leave a new model beside the old points. The desktop app also shows what an imported file is missing, such as its material file.
- **Settings**: when the settings file was damaged, Kinetic takes back the settings that its window still has, and the message names the ones that are lost.
- **Imported season packs** choose the tag layout everywhere, also when the pack loads after the **Tag map** or the **Accuracy test** opened. **Detections** used the current season's layout.
- **Limelight** card: it also reads the Limelight's own `tv`. When the robot does not say whether there is a target and sends only zeros, the card shows dashes and what to send, not +0.0°.
- **Shot log by distance** leaves out shots that an older version stored with a distance of 0.
- **Layouts**: a layout that another program had open once no longer leaves a "(kept ...)" copy after Kinetic has read it. When Kinetic could never read it, deleting it says which copy is kept.
- **Auto Builder**: a folder name that differs from an existing one only by capitals uses the existing folder. On the timeline, steps that run together have their own rows, and a step that is cut short has a torn end.
- **Dashboard**: closing a card's settings or menu, or removing a card, keeps the keyboard focus on the cards. It went to the top of the window.
- **Update Kinetic in this project** says when it also adds a line to your build file, and a library copy whose version cannot be read says **Unknown version**, not **Installed**.
- **Choosers** and the **Auto choices** card show a circle for Red and a square for Blue.
- **Shot table** and shot session: while the camera has no target, Kinetic shows no goal distance and records no row with the last one. The **Trajectory** card then uses the distance typed in its settings and says so.
- **Robot Web Apps**: **Stop messages from this page** also shows for a page that reloads itself after each message, and it lasts until you reload the page or it goes to another one.
- **New project** says what the robot needs when you choose a drive motor that is not in the list.
- **New project** warns, after it made the project, what to do when a hub loses power: a lift or an arm of the new project does not notice that its encoders count from 0 again, and it can drive into its end stop. Projects from earlier versions have the same problem. See [Start a new robot project](code-deploy.md#start-a-new-robot-project).
- **Start in 5 s**: when a pause of the computer stops the countdown, the reason stays on the screen. It went away after 3 seconds.
- **Field** card: it takes about a fifth less time to draw while the robot moves, which helps slow laptops.
- **A wrong message from the robot** no longer empties the Kinetic window. Kinetic leaves out what is wrong in it, uses the rest, and says so once in **Logs & Recordings**. If a page fails anyway, the page says so and offers **Try again**, and **STOP**, **Esc**, and the other pages keep working. Before, all of them were gone until a restart.
- **STOP while a file window is open**: on Windows, the Kinetic window stays usable behind a window that opens or saves a file, and shows a **STOP** button and a note. Before, neither **STOP** nor **Esc** reached the robot until the file window closed. **Esc** in the file window itself still only closes that window. On a Mac, and for a file window that a robot web page opened, use STOP on the Driver Station; the guide says so.
- **Esc**: the notice now says **Esc sent STOP to** and the OpMode's name. It said that Esc stopped the OpMode, also when the OpMode ran on.
- **Laptop gamepad**: the badge says **On as gamepad1**, not **Driving gamepad1**, because the Driver Station's gamepad wins while it is in use, also when a worn stick rests at 5% or more. The text under the gamepad says so.
- **Laptop gamepad**, keyboard on a Mac: pressing Command lets go of every drive key. A key released while Command was held stayed pressed.
- **Vision**: after the connection is lost, the odometry and fused poses say **Last value**, not **Reference** and **Fresh**.
- **Camera** card: **Snapshot** asks where to save the picture and says when it is saved. It said that the picture was in the Downloads folder before you had chosen a place.
- **Heading** card: the number stays in the range of the dial's labels, as on the **Field** card (186° is now −174°). The **Field** card shows the unit of x and y.
- **Screen readers** call a Dashboard card a card. They said widget.
- **Simulator**: starting the Device Tester no longer says to hold the right trigger.
- **Laptop gamepad**: keys that you hold when an OpMode is initialized, starts, or stops, or when you turn the gamepad on, do not drive. Let go of every key, then press again: a message and the badge say so. **Shift** (half speed) stays known. In 1.9.26, a held **Shift** was forgotten at START and the robot drove at full speed. A stick held with the mouse also needs a new press.
- **Laptop gamepad**: before Kinetic sends **INIT** or **START**, it centers the sticks, so a stick you locked does not drive the first moments of the OpMode. When the Driver Station starts it, that needs the robot library of this version.
- **STOP**: a double click on it no longer closes the dialog in front of it, loses what you typed, or presses the menu item that takes its place. A click just beside it, behind a dialog, also stops. In short windows, a dialog's close button no longer lies over it.
- **Practice stopping**: while an OpMode runs, the big **STOP** also stops that OpMode. It only ended the practice.
- **Dashboard**: a dialog of a card, such as **Show me how**, stays open when the OpMode stops. The tab changes after you close it.
- **Bring back unsaved changes?** says from when each change is, from which project, and whether the file has changed since. Of two copies of one file, the newest comes back; an older one could replace it.
- **Auto save** no longer writes text that you brought back until you change it.
- **Code Editor**: when Kinetic cannot keep a copy of your unsaved code, it says so.
- **Update Kinetic in this project**: when an update fails and an old file cannot be put back, its copy stays in the `kinetic-backup` folder, and the message names the folder. The copy was deleted.
- **Recordings**: the second part of a recording whose file failed partway starts with the robot's state, so it replays on its own. When a recording goes to another folder, Kinetic says that it has no camera video.
- **Shot log by distance** leaves out shots whose speed is in another unit than the table's, and says how many. An rpm speed could become a row in ticks/s.
- **Toggle switch** and **Toggle button** cards show **No value**, not **Off**, while the robot has no value for them, and cannot be clicked then.
- **3D Field**: saving a model beside a damaged `robot3d.json` no longer asks to replace its points first. Kinetic never replaces that file, and says so.
- **Update Kinetic in this project** can show all the files that it replaces. A missing or changed `kinetic.gradle` now counts as **Files differ**.
- **Dashboard** in two browser windows: when one window renames or deletes the layout, the other one says so and no longer writes it again under the old name. The browser asks before you close a window whose changes are not saved, and **Undo** stays available when a window follows the other one.

## 1.9.26

The robot library has changed in this version, too: open **Settings > About** and click **Update Kinetic in this project**, then **Build & Deploy**.

- **OpMode Control** is the new name of the **Drive Station** page. The old name was one letter away from the FTC Driver Station, which is the emergency stop. Nothing else changes: your settings, layouts, and shortcuts stay as they are.
- **STOP in dialogs and menus**: while an OpMode may be running, every dialog has a red **STOP** button beside its close button. A click where the top bar's **STOP** shows behind the dialog also stops the robot; before, it only closed the dialog. Neither closes the dialog or loses what you typed. Dialogs open near the top of the window and no longer move when their content changes or a message comes or goes, so **STOP** stays where you aim. A menu that covers **STOP** has its own at the bottom, and **STOP** stays above the open side menu of a small window.
- **Countdowns**: when the computer pauses during a countdown such as **Start in 5 s**, nothing starts when it goes on. The countdown stops and says why. Before, START could go out at that moment, with no countdown to see. **Start Device Tester** does not send START after such a pause either.
- **Device Tester**: a motor stops 1 second after the laptop goes silent, and a check ends on time, even when the Driver Station sets the robot's clock at that moment. Before, a clock set back kept the motor turning.
- **STOP** and the laptop gamepad no longer wait while the robot saves tuned values, a layout, or the port settings. Kinetic still says "Saved" only when the values are on the robot's disk.
- **Laptop gamepad**: a stick or button locked with **Shift** is released when an OpMode stops, and at every INIT and START, and Kinetic says so. Before, the next OpMode drove at once with a stick that was still locked, also when somebody started it from the Driver Station.
- **Laptop gamepad**: turning it off by hand, or switching between gamepad 1 and 2, also centers the on-screen sticks and lets go of the buttons latched with **Shift**. Turning it on does the same, so the robot no longer drives at once with a stick that was still latched.
- **Autos** (`KineticAuto`): when the default auto (`defaultAuto`) is not on the robot, or a picked auto is removed, the robot no longer runs another one. The Driver Station says so, and START runs nothing until you pick an auto. An empty default still means the first auto by name.
- **Autos** (`KineticAutoOpMode`): when your `onUpdate()` throws in every loop for a quarter of a second, the auto and the drivetrain stop, and the Driver Station says why. Before, the robot kept driving while your mechanisms were no longer updated. A single exception is still only reported.
- **Autos** (`KineticAuto`): the robot now warns when `kinetic.project.json` is not on it. Without the file it silently used the library's robot size, drivetrain, and gains.
- **Pose estimator** (`KineticPoseEstimator`): camera poses are converted with your Auto Builder project's field size, as the autos are. It used 144 in, so with a 141.348 in project a perfect camera pose moved the fused pose by 1.3 in on each axis. With `fieldBounds(...)` or no project on the robot nothing changes, and `fieldSizeIn(...)` sets your own size.
- **Pose estimator**: a frame with the right position and a heading more than 30 degrees off is now refused as a **Jump**, so one bad camera frame no longer turns the robot's pose. After three such frames in a row that agree, the next one is used. `maxHeadingJumpDeg(...)` changes the limit, and 0 turns it off. A heading that your std devs say not to trust is not checked. The recording viewer's what-if has the same setting.
- **Saved tuned values** now reach an object that your code creates or replaces in `init()`: they are applied at START, never while the OpMode runs. The robot log says so when a saved value has no object yet.
- **Saved tuned values**: after a power loss at the very end of a save, the robot starts with the newer values and says so in its log. It used the older ones. The same goes for the dashboard layout and the port settings.
- **Tunables**: a value you changed after saving no longer jumps back to the saved one when the robot code registers more constants.
- **Library updates**: Kinetic checks that it can write every library file before it changes the first one, and puts everything back if a file still cannot be written. A project whose files do not match its version now says **Files differ** and offers the update again. Before, a half-written library was called up to date. Kinetic names the files that an update replaces before you agree, and keeps a copy of the old ones in the project's `kinetic-backup` folder.
- **Number boxes** for whole-number values refuse a number such as 1.150 and say why. Before, it was rounded to 1 and sent to the robot.
- **Dashboard in two browser windows**: a window no longer writes over the layout that the other window saved. It says that the layout changed, and lets you load the other version. Before, the last window to save won, and both said Saved.
- **Unsaved code** survives a Windows sign-out or shutdown, a crash, or an empty battery: Kinetic keeps a copy while you type, and offers it at the next start.
- **Recordings**: when the recordings folder cannot be used, or the file fails partway, the recording goes on in a file in another folder. Before, it was only in memory, and a Windows shutdown lost it.
- **Robot Web Apps**: after a click on **STOP**, **Esc** still closes a page's message.
- **Robot Web Apps**: a page that follows a dark Windows theme has a dark background again, so its white text shows. A page opens a tab in your web browser only after you click in it. When Kinetic does not open a new window, it says so and offers a button.
- **3D Field**: the first **Save model** in a new project no longer asks to replace another robot model. It still asks when a model, or points of your own, would be replaced.
- **Dashboard**: in a small window, **Match time** stays in view after you move **Battery**.
- **Field** and **3D Field** labels no longer cover each other or the robot, and they stay in place much better while the robot moves. Auto steps at one place share a mark, such as "3, 7, 11, 15".
- **Charts** of the shot table, the trajectory, and the flywheel response name their axes and units.
- **Code & Deploy** says when no project is open to compare with, and shows more clearly if the robot is connected.
- **Code Editor**: Save, Check, and Collapse each have their own icon.
- **Logs & Recordings**: levels without messages are dimmed.
- **Vision** uses plainer words, and one name for each rate.
- **3D Field** says "Actual" everywhere for the true position of the robot.
- **Autos & Field**: the card for choosing an auto is now called **Auto choices**.
- **Controller sheets** print the right trigger names for each controller: LT and RT, L2 and R2, or ZL and ZR.
- **Dashboard**: its boxes are called cards everywhere. Some were called widgets.
- **Text sizes** are even across the app, and all drop-down fields have the same arrow.
- **Menus** use the height of the window and show when there are more items below.
- **Settings**: every reset button says **Reset to defaults**, and the update rates are under **Appearance**.
- **Connection bar**: while Kinetic looks for a robot, the button says **Stop trying**.
- **Cards**: Battery and similar cards say what time their small graph covers, and Match time says **Stopped** when it does not run.
- **Help**: the list of guides fits the window, and tables line up.
- **Icons** for Settings and OpMode Control are easier to tell apart, and a locked alliance button has a padlock.
- **Controllers**: the lines on the gamepad drawing and on the exported sheet no longer cross other buttons, and a small window names every button. Gamepad buttons have the same names on every page.
- **Practice Match** has less empty space and simpler text.
- **Drive Tuning**: the safety card says clearly when Kinetic cannot stop a test for you, and the practice screen says what a key really stops.
- **Hardware**: the two switches are now called **Device readings** and **Hub readings**. The loop time chart has a scale, and the device tables line up and fit a small window.
- **Tunables**: live gains with a step have minus and plus buttons, and a value you cannot change says why in plain words.
- **Test Day** starts with plain steps.
- **Build info**: `kinetic.gradle` no longer puts your computer's user name and name into the robot app. **Update Kinetic in this project** brings the new file.
- **Show in robot log** finds the right time after the Driver Station has set the robot's clock, and in a recording that you started some time after connecting.
- **Flywheel tuner**: a typed band floor of 25 stays. Leave the box empty for the floor that fits the unit.
- **Shot session**: each shot keeps the speed unit it was recorded in. The CSV has a new last column, `speed_unit`, and the other columns keep their names. The Markdown table no longer labels older shots with a newer unit.
- **Tunables**: a switch, a text, and a list show **No value** when the robot has none. Before, a switch showed false.
- **Address box**: after **Enter**, a click selects the whole address, also in the desktop app.
- **Keyboard**: the focus stays in place after **Connect to the simulator** and after you rename a layout. A second **Enter** does not stop the simulator.
- **Simulator from the source code**: `run-sim.ps1` starts from a folder with letters such as ü or 李 in its path. The scripts for the robot library's tests, the examples, and the testkit do, too.

## 1.9.25

- **Limelight** and **Camera** cards: with no target they show dashes and no marker. Before, they showed +0.0° in the green zone, which looks perfectly aimed. The **Shot table** no longer shows or records a goal distance of 0.
- **Practice Match**: when the connection is down as AUTO or the match ends, Kinetic sends STOP to that same run once it is connected again, and says so. After 0:00 it tries for up to 60 seconds. It gave up after 5 seconds.
- **Laptop gamepad**: a stick that is still held no longer drives the robot again by itself after a gap of more than half a second. Let go of the sticks, triggers, and buttons once, or turn the gamepad off and on. When Kinetic or the laptop itself stood still that long, the gamepad turns off, centers its sticks, and says why.
- **Laptop gamepad**: two laptops on the same gamepad number no longer mix. The first one keeps it, and the second one gets a message.
- **Laptop gamepad**: after a Driver Station gamepad takes over, the laptop drives again once that gamepad has rested for 0.3 seconds. A button still held on the laptop no longer counts as a new press.
- **Robot Web Apps**: a message from a robot's web page shows above that page, so **Esc** and **STOP** keep working. You can stop a page that repeats its messages. Kinetic says when a page stopped or hangs, and Copy buttons in a page work after a click.
- **Dashboard**: in small windows, Match time and Battery on **TeleOp**, and OpMode and Battery on **Setup**, stay in view without scrolling. Kinetic says when moving a card there also changes the layout in a larger window.
- **3D Field**: **Align and save** appears after every CAD import, so you can align and save an imported robot model. It had been missing since 1.9.8. **Save model** asks before it replaces another saved model.
- **Settings**: Kinetic says when it cannot save a setting, and keeps trying. Before, competition mode could go back to Off without a word. A setting of the wrong kind in `settings.json` goes back to its default, and Kinetic keeps the damaged file.
- **New project**: a project from a starter kit, with a tank drive, or with its own Java package passes its own unit tests. One or two of them failed.
- **Old values**: **Drive Station** and **Controllers** show them as old while the robot does not respond, and **Vision** keeps the last ones, in gray, after the connection is lost.
- **Drive** cards: **Mecanum drive** and **Wheel vectors** name the drive motors they do not show, and how to set the drive type.
- **Recordings**: one that starts while the window is hidden has all its starting values.
- **Auto Builder**: a folder can no longer take the name of another folder, which merged the two. A step that is cut short has a dashed edge.
- **Card settings**: Enter saves from every box with one line, except the boxes that add something to a list.
- **Mechanisms**: **Measure automatically** gives the right time and says to press A to keep each result. The buttons that write to your code keep the keyboard focus.
- **Messages**: the same message shows once, and appears again when it happens again. Failed downloads, a full disk, and a lost robot connection are explained in plain words, and counts of one read correctly, such as "1 row".
- **Settings > Layouts**: when another program has a layout's file open, renaming it says so and what to do.
- **Field tools** say that Esc also stops the robot while an OpMode runs.
- **Text and marks** in buttons, tabs, and the top bar stand closer to the middle, and the Red and Blue mark is level with its word. At a screen scale of 125% or 150%, some labels are still about 1 pixel off.
- **How to stop**: Drive Tuning, Mechanisms, Hardware, and the OpMode controls say it with the same sentence. **Settings > Shortcuts** starts with **Esc**, and **Help** starts with the rule that the Driver Station stays the emergency stop.
- **Red and Blue**: Red is a circle and Blue is a square everywhere, also in Practice Match, the Auto Builder, and the exported field picture. 3D Field measures to your own alliance's aim point first, and the names of no-go areas are no longer red.
- **Card menu**: **Show as** has icons. It printed their names as words.
- **Tunables**: long choices and default values are readable in full, and group names no longer break inside a word. The title bar no longer cuts the tails of letters such as g.
- **Windows contrast themes**: the colors in chart legends stay different from each other.
- **Guides**: a Mac with macOS 11 or 12 can use Kinetic up to 1.9.20, and the guide links to it. Searching **Help** for a robot that keeps driving leads to what to do.

## 1.9.24

- **Layouts**: renaming a dashboard layout, saving it under a new name, or adding one from a file no longer replaces another layout of that name without asking. When Kinetic can neither save your changes nor keep a copy of them, the warning stays and says how to keep them. Changes it does keep now survive a crash. Deleting a layout whose file is in use says that it could not be deleted.
- **Number boxes**: card settings no longer store 1,000 as 1 or 2,800 as 2.8. A number Kinetic cannot read keeps the old value and says why, and **Save** waits for it. Update periods, current limits, servo ranges, motor counts, the 3D Field, and the tag map are fixed the same way.
- **Auto Builder**: **On robot** no longer stays green after the connection ends or after **Send to robot** finds a different copy. Kinetic compares the files again when the page opens and after each connection.
- **Send to robot**: Kinetic asks first when the robot has autos but no project file, because your project file changes the settings those autos run with. The question can show every auto and every change.
- **Simulator**: it starts when your user name or the install folder has letters from another language, such as 李明. **Connect to the simulator** brings you back when it runs and Kinetic is not connected to it, and competition mode stops it.
- **Simulator**: stopping it while an OpMode runs no longer shows the message about a lost robot, and the example paths no longer show the warning that the robot will fall behind.
- **Drive Tuning** and **Mechanisms** say that the simulator Kinetic starts cannot run their tests, and how to run the one that can.
- **Drive Station**: in a small window, an OpMode name under **Recently used** no longer breaks into single letters.
- **Tunables**: a number whose object the robot has not created shows **No value** instead of 0.
- **Setup card**: it no longer comes back after **All set**.
- **Address box**: after Enter, a click selects the whole address again, and an address such as "http//192.168.43.1" is refused.
- **Update Kinetic in this project**: the message that names your own files in `com/kinetic` stays until you close it, and a long project path wraps.
- **3D Field**: typing a scale such as 0.5 for a reversed component keeps its direction.
- **Keyboard**: the focus returns to the button after a question about sending or saving an auto closes.
- **Dashboard**: **Not saved** keeps its words in a small window.
- **Late STOP**: the notice after a reconnect no longer says that the OpMode was "still running", because it can be a new run.
- **Guides**: the FTC Dashboard and Panels guide builds before joining the robot's Wi-Fi, and the README says where **Start the simulator** is.

## 1.9.23

- **Tunables**: a save that the robot refuses or cannot write changes nothing. A later save could write its values too.
- **Tunables**: a saved value stays when the object that holds the field is null during a save. It was replaced with nothing.
- **Tunables**: when some fields cannot be reverted, Kinetic reverts the others, updates the saved file, and names the ones it could not. It stopped partway, and the app showed old values.
- **Robot library**: a power loss while the robot saves tuned values, the dashboard layout, or the port settings no longer loses them. Kinetic restores the last complete copy at the next start.
- **Field** card: a target pose sent without a frame follows `Kinetic.setFieldFrame` again, also after `Kinetic.pose` named another frame for the same topic.
- **Kinetic is open but not responding**: this message appears after about 5 seconds instead of 20 when you start Kinetic while an open Kinetic is frozen.
- **STOP**: closing or reloading Kinetic with unsaved changes in the Code Editor, or with a recording that is only in memory, no longer freezes it while it asks. Values keep updating, the robot stays connected, and **Esc** and a **STOP** button in the question stop the OpMode. Before, STOP could not be sent until you answered.
- **Enter in a dialog**: pressing Enter in **New tab**, in another dialog that asks for a name, or in a card's settings no longer opens the dialog again.
- **Robot log**: a warning meant to appear once no longer repeats after many different errors.

## 1.9.22

- **Robot Web Apps**: a link that opens a new window opens in your web browser. It did nothing. A page that sets no background is white, so its black text is readable in dark mode.
- **Robot library**: the dashboard stays connected when the Driver Station sets the Control Hub's clock. A jump forward of more than 30 s disconnected every dashboard, and a jump back could stop the data for a while.
- **STOP**: every press sends STOP again, also while Kinetic waits for the robot's answer. A second click on the button in the connection bar, on the OpMode cards, on **Autos & Field**, or on **Test Day**, or a second key during a timed run, did nothing until then. When Kinetic itself sends STOP again after a timed run, it stops only that run, never a later one.
- **Recordings**: when a recording could not be written to a file and is only in memory, closing Kinetic, **Restart now**, and **Restart and update** ask first. It was lost without a word.
- **Dashboard** in a browser: when the browser's storage is full, the layout says **Not saved**, and Kinetic keeps it open instead of opening another one. It said **Saved**, and the changes were lost.
- **Dashboard**: the cards of a tab appear at their places. They slid in from the top left each time you changed tabs.
- **Flywheel tuner**: the at-speed band and the smallest step fit the unit your robot sends, for example at least 1 rev/s instead of 25. A floor you typed stays.
- **Shot table**, **Shot session**, and **Trajectory**: they show the unit your robot sends, such as rpm or rev/s, and keep a decimal where the unit needs one. They always said ticks/s.
- **Shot table**: a table with more columns, such as a hood angle, shows them. They cannot be edited there.
- **Card settings**: the settings of the tuners and the **Shot table**, **Trajectory**, **Drive**, **Camera**, and **Field** cards say when the robot does not send a topic you typed, as other cards do.
- **Field** card: with a screen reader, a pose that is no longer live gives no distance to **Fused**.
- **Model check**: the plot leaves a gap where the recording has no data. It drew a line across, as if it had been measured.
- **Drive Tuning > Setup**: the diagram shows two wheels for a tank drive with one motor on each side. It showed four.
- **Drive Tuning > Setup**: **The localizer uses the hub IMU for heading** follows when you pick another localizer. Check it if your code differs.
- **Practice Match**: the competition mode note takes its rule numbers from your season rules, and names none without them.

## 1.9.21

- **App**: Kinetic runs on Electron 45 (Chromium 156), which gets security fixes. The version before was out of support.
- **Mac**: Kinetic now needs macOS 13 Ventura or later; it was macOS 11. On macOS 11 or 12, Kinetic stays on the version it has and offers no update. Windows still needs Windows 10 or later.
- **App**: the Kinetic window runs in the Chromium sandbox, which limits what a harmful page or file could do.
- **Robot Web Apps**: a robot's web page can no longer use the camera, microphone, location, notifications, or full screen, read the clipboard, or open another program with a link. Kinetic never asked before. For full screen, press **Browser** above the page.
- **Updates**: the part of Kinetic that downloads updates is newer, which fixes a known security problem. Updates work as before.
- **Open dialogs**: the first one after Kinetic starts opens in **Downloads** when Kinetic has no folder to suggest. Later ones open in the folder used last.
- **App size**: the Windows installer grows from about 92 MB to 125 MB.

## 1.9.20

- **Dashboard**: text on the cards stays readable in a small window and at 125% or 150% display scaling. **Fit to window** shrank it to as little as 5 px. Now values and labels stay at 12 px or more and small notes at 11 px or more. When the cards do not fit, those past the right edge show below the others, the cards under them move up, and the page scrolls down. Your saved layout does not change.
- **UI scale**: a larger one now makes the Dashboard's cards larger. It made them smaller.
- **Dashboard**: moving a card with the arrow keys keeps it in view, and stops at the right edge of the grid.
- **Drive type**: your robot code can declare what its drive is, for example `Kinetic.drive("Drive").type(KineticDrive.Type.SWERVE)`: mecanum, X-drive, tank, or swerve. The **Drive** card on **Automatic** and the **Wheel vectors** card then draw that drive. They drew any four wheels as a mecanum drive. A type you choose in the card's settings still wins, and nothing changes without the call. See [Drivetrain](robot-api.md#drivetrain).

## 1.9.19

- **Auto Builder**: **Save** and **Send to robot** keep their words on a 1366 px wide screen, and on a 1280 px wide one with the side menu closed. They were icons up to 1440 px.
- **Field** card: its tools are in a menu named **Tools**, each with its name and what it does. They were icons without words behind a button named **Edit**. The tool in use shows beside the button. The tools and the card's buttons stay large enough to click when **Fit to window** makes the cards small.
- **Windows contrast themes**: the **Battery** bar, the Limelight aim marker, the marks on the **Practice Match** time bar, the alliance mark, and the **Shot table** legend show again.
- **Season stats**: the HIVE row says that it includes the pieces left in the CELL, as FTCScout counts them, and your practice average adds them too. Practice looked slightly worse than it was.
- **Add widget** and the empty **Shot session** show line icons, as the rest of Kinetic does.
- **Drive Tuning**: the bar with **Next: Run tests** sits at the bottom of the page. Cut-off text showed under it.
- **Old values**: while the robot is not responding, or after the connection is lost, **Hardware**, **Autos & Field**, **3D Field**, **Shooter & Vision**, **Vision**, **Mechanisms**, **Tunables**, **Test Day**, and the **Drive Station** telemetry say **Last values, 0:20 ago** and gray them. They looked live.
- **Mechanisms > Calibrate**: a mark never takes a reading that is no longer live. When the robot stopped responding during a sweep by hand, the frozen reading looked like a mechanism held still, and Kinetic could mark it.
- **Test Day**: Kinetic suggests nothing from a reading that is no longer live, and **Capture values** notes when the values are old.
- **Battery** and hub voltages: a reading that is no longer live reads **Not live**, never **Good**. A warning stays.
- **Match timer**: it holds the time of the last contact when the robot stops responding or the connection drops. It counted on, then jumped to the full period.
- **Field** card and **Autos & Field**: a robot whose pose is no longer live is a gray outline, without its tag fix or its error.
- **3D Field**: the **Robot** and **Sim** chips say **Not responding** when the robot goes silent. They stayed on **Connected**.
- **Season rules**: when no pack covers today's date, **Settings** and **Practice Match** say so and name the rules Kinetic uses.
- **Browser version**: opened from another computer or a tablet, it says that the robot accepts it only at `http://localhost`. It told you to check the simulator.

## 1.9.18

- **Dashboard**: an open message, such as **Lost the robot**, no longer makes every card smaller. The cards keep their size, and the page scrolls while the message is open.
- **Robot library**: `Kinetic.laptopGamepadActive(1)` (or `2`) tells your code that the laptop gamepad is on, for code that ignores a gamepad when the Driver Station has none. See [Built in, no code needed](robot-api.md#built-in-no-code-needed).
- **Recordings** in a browser: closing or reloading the page while a recording runs asks first. The recording was lost without a word.
- **Recordings**: if Kinetic's page stops and restarts by itself, Kinetic says **Recording ended early** and names the file with what was recorded until then.
- **Settings**: a damaged settings file is kept as a copy, and Kinetic says so. It was replaced with the defaults without a word. A settings file that another program has open is never written over, and a power loss during a save no longer leaves an empty file.
- **Switching robots**: when a robot with another name answers at the same address, the values, telemetry, and battery of the first one are cleared. A short reconnect to the same robot keeps them.
- **Open in AdvantageScope**: closing one Kinetic no longer deletes the temporary files of another Kinetic that uses a different data folder.
- Starting Kinetic while an open Kinetic is frozen says **Kinetic is open but not responding** and what to do. The message still takes about 20 seconds to appear. Nothing visible happened before.
- **Help**: search understands questions such as "robot won't connect", "not connecting", and "deploy failed", and lists **Troubleshooting** first for them. A word is found from its start, so "light" no longer finds "Limelight". A result opens the guide at the section it names, and its preview shows no HTML.
- **Getting started**: the command that runs the simulator from the source code is there for a Mac and Linux too.
- **Shot table**: in a table with more columns, such as a hood angle, a new row takes the values between its neighbors at the distance you type. It kept the last row's values. Past the ends of the table, it takes the nearest row's.
- **Model check**: a gain that is far off now changes the verdict and is named in the row, such as **kG looks off**. The row said **The model matches** while **Show why** named the gain.
- **Tuning** tab: the **At speed** card names its mechanism, such as **Shooter: at speed**. On a robot with an arm and a shooter it shows the shooter, no longer the arm. An arm or a lift reads **At target**. Your saved tabs get this too, and a title or text you typed stays.
- **Flywheel tuner**: it shows the unit your robot sends, such as rpm, as the **Mechanisms** card does. It always said ticks/s. Only the label changes: the numbers it shows and sends are the same.
- **Drive** card: a new **Drive type** setting. With **Tank or swerve** it shows each wheel's value, without rollers, a direction, or a check. On **Automatic**, the card still draws any four wheels as a mecanum drive, and now says so. The **Wheel vectors** card does too, and has no such setting yet. It no longer says that all wheels agree while the robot mixes motions, and it names the whole motion.
- **Drive** and **Wheel vectors** cards: a tank robot with two motors named like `left_drive` and `right_drive` gets its left and right sides, also without `Kinetic.drive`. The **Drive** card asked for four motors.
- **Tunables**: when Kinetic connects again after you changed a live gain, **Live gains from robot code** says when it took the **Started at** values again. The changed gain silently lost its **Modified** mark.

## 1.9.17

- **Laptop gamepad**: when the robot has a library older than 1.9.14, Kinetic says that it can keep driving after the connection ends, what to do, and how to update. The message stays until you close it. Updating only the app does not fix this: update the robot library too.
- **Write to code** and **Code Editor**: accented letters stay as they were in a file that is not saved as UTF-8. A save replaced each one with a question mark sign.
- **Code & Deploy**: a download of the robot's code that fails leaves no half-filled folder, and a damaged copy is refused with the name of the damaged file.
- **Install Kinetic into this project**: works in a project with `TeamCode/build.gradle.kts`. When the build file is missing or read-only, Kinetic says so before it copies anything.
- **Updates**: quitting Kinetic no longer installs a downloaded update, so none starts between matches. An update installs only when you choose **Restart and update**; after **Later**, Kinetic asks again the next time it starts.
- **Drive Tuning**: a sideways push without a measured forward push no longer records a strafe multiplier of 1. It says nothing until both are measured.
- **STOP**: the button in the connection bar and on the **OpMode control** card works whenever **Esc** does: also right after **INIT**, and while Kinetic does not know what the robot runs.
- **STOP**: when the robot accepts STOP but the OpMode goes on, Kinetic says **STOP did not work** and names it. Messages about STOP no longer pile up.
- **Connection bar**: after a lost connection it names the OpMode that may still run, such as **Unknown, last seen: Drive (running)**.
- **Automatic STOP**: the STOP at the end of Autonomous, in a practice match, or behind an unanswered INIT or START no longer ends another OpMode that someone started meanwhile. Kinetic says which OpMode goes on. **STOP** and **Esc** always stop whatever runs. Update the robot library too.
- After a pause of the connection that ends an **INIT** or **START** at once, Kinetic says so: **The connection paused after START, so Kinetic sent STOP too.**
- **INIT** and **START** that waited in a paused connection for more than 1.5 s are refused by the robot, and Kinetic says why. Update the robot library too.
- **Laptop gamepad**: it now reaches every loop of an OpMode with a `loop()` method. The FTC SDK replaced its values before almost every loop, so the robot did not move, or one button press counted many times. In an OpMode with `runOpMode()`, it no longer drops out while a Driver Station gamepad is connected. Update the robot library.
- **Links on a Mac**: Kinetic does not open a link in a project's documents that names a Mac program or installer, such as **.app** or **.pkg**.
- **Laptop gamepad**: a Driver Station gamepad in use now always wins over the laptop gamepad on the same number. The laptop could win before. Update the robot library.
- **Laptop gamepad**: when its connection is lost just as the OpMode changes, the next OpMode no longer keeps its last stick position. Update the robot library.
- The robot library no longer reads the battery voltage once a second in competition mode or without a laptop, so your loop never waits for it in a match. An auto that drives in volts mode still gets it without a laptop. Update the robot library.
- **Burst**: a flywheel that shoots in reverse can be tested with a negative **Shot speed**. Update the robot library too.
- **Practice Match**: a STOP that is refused or lost is sent again while that same run goes on.
- **Automatic STOP**: on time with the window minimized, at the end of Autonomous and in a practice match. It could be up to a minute late.
- **Auto tabs**: the tab stays open during **INIT**, so **START** and the auto choices stay in reach. It switches when the OpMode starts.
- **Graphs**: a value that stands still is a level line up to now, and a sudden change is a step. A steady battery gave an empty graph, and a new target was drawn as a long ramp. A line stops where the connection was lost.
- **Dashboard**: the default **Setup**, **Testing**, and **Tuning** tabs show every robot button, setpoint, and flywheel gain without scrolling. Your own tabs do not change; **File > Open the default tabs as a new layout** shows the new ones. A card where only a part scrolls, such as the **Flywheel tuner**, shows when that part has more below.
- **Battery**: a battery that is low before INIT keeps its warning while an OpMode runs, and losing the connection during a run no longer turns a good battery red. **Drive Tuning** and **Mechanisms** say **under load** when the status bar does.
- **Mechanisms card**: a stopped flywheel with a target of 0 reads **Off**, as on every other card. It read **Idle**.
- **Dashboard**: a card with more below its edge fades there, locked or not. While unlocked, it said **More below: make the card taller**, which covered words such as the **Shot table** legend.
- **Gauges**: the needle no longer covers the numbers of its scale, such as the **0** of a stopped wheel.
- **Drive Tuning** and **Mechanisms**: the line under **STOP** says **No test running** while nothing runs. It said **Ready**, even with no robot.
- **Mechanisms**: the steps of a hand calibration have their numbers again.
- **Shot table**: **Restore rows** puts the robot back on the rows in its code after **Try (live)** or **Keep on robot**.
- **Topic names**: a **Topic** field in a card's settings says when the robot does not send that name, and suggests names that look like it. The card names the topic too: **"battery" isn't sent yet**.
- **Drive Tuning**: a push that stops short says only **Short push**, no longer **Good** above it, and the question to keep the result goes away when the test is over. In the simulator, the practice push now covers all 48 in, so it can pass.
- **Dashboard**: every card uses the same words for a value that never came, for example **No loop time from the robot yet**.
- **Season rules**: the check of how far the robot reaches out uses the limits of your season rules everywhere, also on the **Field** card. Season rules without a size limit are no longer checked against the limit of another season.
- **Logs**: the plot of a recording draws a value level until it changes, as the **Dashboard** graphs do, up to the end of the recording. It drew a slanted line between two values. Exported files are the same as before.
- **Tuning graphs**: each time under the graph shows once, as **-2 s** and **Now**. A short graph showed the same second twice.
- **New robot project**: **Open START_HERE.md** opens the new project and shows its guide on the **Help** page, no longer in another program.
- **Opening files**: Kinetic never starts a program from a file it opens for you, also when the name ends in a dot or a space, or when a link points to one.
- **Messages**: an error or a warning with a button stays until you close it or use its button. Some closed after 5 to 15 s. A new message no longer pushes one out for good, and the same one shows once.
- **New robot project**: a project from a starter kit now passes INIT without an odometry sensor. It takes the position from the drive motors' encoders and the hub's IMU. A kit project you already have does not get this by itself: make a new project with the same kit and copy your own code into it, or add a sensor. See [A kit project from an older Kinetic](code-deploy.md#a-kit-project-from-an-older-kinetic).
- **New robot project**: a new question, **Where the robot's position comes from**, sets the localizer. The answer stays when you change the drive motor or the drivetrain.
- **Drive Tuning**: with the Kinetic follower or the starter template, drive motor encoders no longer ask for **Spin for offsets**, because they have no pods. A tank drive with one motor on each side can run the tests: leave both back motor names empty.

## 1.9.16

- **Robot library**: a web page open on a laptop can no longer change or delete the autos on the robot, or switch Limelight pipelines. In a test, a page from the same network could. This needs the robot library from this version.
- **Simulator**: the desktop app now includes it. **Start the simulator** on the **Dashboard** or in **Settings > Network** runs a demo robot on this laptop and connects to it; stopping it brings your robot address back. It needs Java on the laptop. See [Try it without a robot](getting-started.md#5-try-it-without-a-robot).
- **Dashboard**: a new install shows a short setup card: **I have robot code**, **I have no code yet**, or **I have no robot**. Its steps check themselves off as you do them.
- **Auto Builder**: **Send to robot** asks before it changes other autos on the robot, and lists them. It could replace the robot's project file without a word, so autos you did not send drove somewhere else. Saving on the robot, also from **Mechanisms**, asks when someone else changed the files, and deleting or renaming a path there names the autos that use it. Files you just sent are no longer marked **Robot copy differs**.
- **Auto Builder**: **Issues** warns when a mecanum path needs more than the wheels' top speed, such as a fast diagonal.
- **Update Kinetic in this project**: names the files in com/kinetic that are not part of the new version, and says first that your team's changes to the library are replaced.
- **Field**: the legend picks a corner that does not hide a name on the field.
- **Setup guides**: the first build now comes before joining the robot's Wi-Fi, because it needs internet.
- **Help**: a new guide for teams that use another dashboard, [Coming from FTC Dashboard or Panels](coming-from-dashboard-or-panels.md).
- **Device Tester**: **Start Device Tester** starts only the tester. It could start another OpMode that somebody put in INIT within 5 s. Every **START** button now names its OpMode, so the robot refuses START for a different one.
- **Autos & Field**: if the connection drops during **Start in 5 s**, the late STOP reaches only that run. It could stop a TeleOp or a new run started from the Driver Station meanwhile.
- **Flywheels and rollers**: one that runs in reverse (a negative target) shows its error and **At speed** again, not **Off**. The **Flywheel tuner** counts its dips too.
- **Missing data**: a card no longer offers **Use** with another mechanism's topic, such as the arm's target for a flywheel slider. The button always shows the topic's name, and the card takes its title, units, and range from the new topic.
- **Trajectory**: a **Basket** opening with **Air drag** no longer recommends about 45 ticks/s. **Needed** says **Not reachable** when no speed works, also when the robot is too close for the ball to come down into the basket. **Calibrate from table** uses the same fix.
- **Esc**: when it stops the robot from any page but **Drive Station**, a notice names the OpMode, such as **Esc stopped Drive.** While an OpMode may be running, the hint under a number or text card says **Esc stops the robot**, not **Esc cancels**.
- **Address box**: it keeps what you type while Kinetic goes on trying the old address, and a click selects the old address, so typing or pasting replaces it. Kinetic refuses an address that cannot be one, such as **192.168.43.l**, and says what to type.
- **Auto Builder**: renaming a path or an auto by its capitals alone, such as **Wave** to **wave**, keeps the file. It deleted the file and still said **Saved**.
- **Auto Builder**: names that differ only by capitals count as the same name, because most laptops and the robot keep only one of them. An import gets a number instead of replacing your file, and **Send to robot** stops and says which file to rename.
- **Competition mode**: turning it on in the app now lets go of the laptop gamepads first, with an older robot library too. With a library older than 1.9.14, the robot could keep driving on the last stick position. If the robot does not confirm, Kinetic says to press **STOP** on the Driver Station.
- **Dashboard**: when a layout cannot be written to disk, the header says **Not saved**, and Kinetic tries again. It said **Saved**, and the changes were gone at the next start. They now come back.
- **Number boxes**: a decimal comma now works in the last boxes too, such as gains, mechanism settings, and test inputs. On an English computer, **2,5** as a gain reached the robot as 25. An unclear number such as **1,000** is refused there too.
- **INIT** and **START**: one pressed just as the connection drops could still reach the robot 4 to 14 s later and leave the OpMode running. Kinetic now sends a **STOP** right behind it, so the OpMode stops as soon as it starts. Press **STOP** on the Driver Station before you go near the robot.
- **New project**: choosing a starter kit says that the robot also needs a Pinpoint, an OTOS, or dead wheels for now. Without one of them it stops at INIT, in TeleOp too.

## 1.9.15

- **Code & Deploy**: **Overview** shows the Kinetic library version in your project, and **Update Kinetic in this project** when it is older than the one this app ships.
- **Side menu**: every page fits at 1920x1080 and down to 1000x640. The last items were cut off.
- **Drive card**: a tank drive shows its left and right sides. The card asked for four mecanum wheels.
- **Flywheels**: a mechanism your code describes as a flywheel is found under any name, in any language.
- **Dashboard**: the side panel starts closed while **Fit to window** is on, so it no longer covers cards on the first start. Notes about new cards name your mechanism, not always a shooter.
- **PID tuner**: with nothing chosen, the card reads your robot's mechanism when there is only one.
- **Auto Builder**: a refused number goes back to the old value. Part of it was kept, such as **50** from a refused **500**.
- **Number boxes**: a decimal comma works in every box, and an unclear number such as **1,000** is refused, not read as 1.
- **Help**: search finds pages with all your words, in any order, with the best matches first. Hyphens do not matter.
- **Season rules**: a season pack that names no field warns that the current field stays.
- **Browser version**: **Settings** shows the Kinetic version, and pages say what needs the desktop app.

## 1.9.14

- **Connection**: a robot that stops answering, for example after losing power or driving out of Wi-Fi range, now reads **Not responding** after about 2.5 s without a message; after 6 s Kinetic closes the connection and reconnects. A STOP that the robot does not confirm within 1.5 s says **STOP not confirmed**: press STOP on the Driver Station.
- **Laptop gamepad**: turning on competition mode while a stick is held now releases it at once. The robot kept driving on the last stick position until the OpMode stopped. This needs the robot library from this version.
- **Robot library**: the robot now refuses live connections from websites, so a page open in a laptop's browser can no longer send it commands. The hardware monitor also stops when the laptop that asked for it disconnects.
- **Drive Station**: **START** is refused, with the reason, when a different OpMode is in INIT than the one shown.
- **Lost connection**: losing the robot while an OpMode is in INIT or running now shows a message that stays until Kinetic reconnects, because the robot may still be moving. After **Disconnect**, the OpMode shows as unknown, not running.
- **Switching robots**: values from another robot, or from before a robot restart, no longer appear as live, and a new address no longer shows the last one's error.
- **Layouts**: a layout file that is damaged or in use is no longer replaced by the default tabs. Kinetic says so and keeps the file under another name.
- **Recordings**: when a recording can no longer be written to disk, Kinetic records the rest in memory and tells you which file holds each part. The rest was lost before.
- **Kinetic**: opening Kinetic a second time shows the window that is already open. Two copies could overwrite each other's layouts and settings. A crash or power loss during a save no longer leaves half a file.
- **Kinetic**: **Restart now**, an update, or Command+Q on a Mac always ends the running copy. It could stay in the background with no window.
- **Tunables**: clicking into a box and leaving it without a change no longer overwrites a newer value from another laptop.
- **Drive Tuning**: ramp and feedforward results ignore the samples recorded after the power stops. Those samples could make **kS** and **kV** wrong, so run the forward ramp again if you tuned with an earlier version. The plotted line now matches the saved result.
- **STOP**: **INIT** and **START** are off while the robot is not responding, which Kinetic notices after about 2.5 s. One pressed before that could still arrive late. STOP is always sent: **Esc** works then too, and STOP stays available while an INIT or START waits for an answer.
- **Hardware and tuning**: while the robot is not responding, Kinetic refuses commands that could move it late and ends running tests. Turning something off is always sent.
- **Laptop gamepad**: it turns off when the robot stops responding, so old stick positions cannot drive the robot after the connection returns. Turn it on again to drive.
- **STOP**: if the connection drops while a **Start in 5 s** START is on its way, Kinetic stops that run after reconnecting. When no answer came, Kinetic says the robot did not confirm the command, not that it failed.
- **Connection**: after 8 s of **Connecting**, the connection bar and the pages say that Kinetic can't reach the robot and what to check. It keeps trying until you press **Stop trying**.
- **Dashboard**: after the connection is lost, or while the robot is not responding, a card that still shows a value turns gray with a dashed edge and says how old the value is, such as **Last value, 0:20 ago**.
- **Dashboard**: **Auto tabs** stay on the current tab when the connection drops during an OpMode, so the last values stay in view. They switched to **Setup**.
- **App**: if Kinetic's page stops unexpectedly, it reloads by itself and reconnects, and the reason goes to `logs/app.log` in the Kinetic data folder. The window stayed open without working.
- **Tunables**: **Live gains from robot code** shows each gain's **Started at** value and a **Modified** mark, and **Revert** (also in **Revert all**) puts back the value the gain had when Kinetic connected.
- **Field card**: one status line under the field, with **Details** for the rest, and the tools behind an **Edit** button. A card saved in an earlier version keeps its **Tools** setting.
- **Autos & Field**: the field turns to the alliance chosen in the connection bar until you pick a view, its pose readout shows the robot the field draws, in the field's frame, and **How autos fit together** opens the guide from here and from **Auto Builder**.
- **Auto Builder**: **Import a file…** now also takes PathPlanner paths, autos, settings, and navgrids, and Choreo files (trajectories read-only, or re-fit to editable waypoints), with a report before anything changes. **Export for PathPlanner…** writes robot settings, paths, and no-go areas. See [Choreo and PathPlanner imports](auto-builder.md#choreo-and-pathplanner-imports).
- **Auto Builder**: the **Issues** list flags a waypoint where the curve changes suddenly, **Smooth join** fixes it in one click, and a curvature strip above the timeline shows sideways acceleration and turn radius.
- **Shot table**: a table with more than two columns, such as a hood angle, keeps them. **Try (live)**, **Keep on robot**, and **Write to code** removed every column after the speed.
- **Shot session**: **Short**, **Long**, **Left**, and **Right** record which way a shot missed, one press each.
- **Shooter & Vision**: a new **Shot analytics** panel shows make rates by distance, battery, piece, and result, with cycle times. **Shot map** on **Autos & Field** draws where shots were made or missed.
- **Practice Match**: a new **Season stats** panel loads a team's public season numbers from FTCScout, only when you press **Load**, beside your practice average. See [Season stats](practice-match.md#season-stats).
- **Settings**: **Edit a copy…** under **Season rules** changes a season pack's timing, points, ranking point thresholds, and fouls without editing the file.
- **Hardware**: the **Hubs** card counts configured motors and servos against the season's actuator limits.
- **Logs**: a recording can be opened in AdvantageScope, a new **Statistics** view compares any topic with a reference (mean, RMS, peak error, and a histogram), and **Show why** in **Model check** names the gain that looks off when the data can tell.
- **Robot library**: the Driver Station shows a line at INIT when the robot app was built with uncommitted changes, and WPILOG exports record the build. The line needs the robot library from this version.
- **Messages**: a message with a button now closes by itself after 15 s; errors, warnings, and **Undo** still stay until you close them. Dashboard tips close when you leave the Dashboard, and **Cancel** in a new card's settings removes the card.
- **Shooter & Vision and Hardware**: with no camera chosen, the camera picture follows the readout, and the lowest hub input shows two decimals.
- **Accessibility**: keyboard focus and selected states show in Windows high contrast, **Go to file** keeps the focus inside the dialog, and **Test Day** steps are named for screen readers.
- Docs: how to start a robot project from the template, [update the library](robot-setup.md#update-the-library), and run the simulator when you installed Kinetic.
- Docs: the Auto Builder, Logs & Recordings, Practice Match, Shooter & Vision, Tuning, and other guides describe the changes above.

## 1.9.13

- **STOP**: **Esc** now sends STOP on every page, not only on **Drive Station**, whenever an OpMode may be running: in INIT, running, just after you pressed **INIT** or **START**, or while Kinetic does not know yet. It works while you type in a text field, a dialog, or the Code Editor. If the connection dropped while an OpMode ran, **Esc** says Kinetic is not connected: use the Driver Station. It also works inside a robot web page (the page still gets the key), with a list or a color picker open, and while an input method composes text. STOP also stays usable after a reconnect, a STOP that did not get through, or a slow INIT.
- **STOP**: the 30 s Autonomous auto-stop now runs on every page, also for an Autonomous OpMode started from the Driver Station, and sends STOP again if the OpMode still runs. It waits while a practice match runs. It is one setting: **Stop Autonomous OpModes after 30 seconds** on **Drive Station** and **Send STOP when the time reaches 0** on **Autos & Field** are the same switch, and it stays off if you had turned either one off.
- **STOP**: an Autonomous started with **Start in 5 s** gets one STOP however it ends. If the connection drops, that STOP follows the same run after the reconnect, never a newer one.
- **Tests**: **Esc** during a motor or tuning test ends the OpMode too, not only the test. The results are kept, and the page says that the OpMode ended and what to press to go on. **Space** or a click ends only the test.
- **Mechanisms**: a gain changed just before **Esc** is kept and sent at the next **INIT**.
- **OpMode state**: when the connection drops while an OpMode runs, every page says the state is unknown and names the OpMode last seen. The **Robot status** card said **No OpMode running**.
- **Camera**: a camera stream closes when you leave its tab, so the picture no longer sticks on **Connecting** after several visits.
- **Battery**: the status bar, the **Battery** card, **Voltage view**, **Test Day**, and **Drive Tuning** use one set of words: **Good**, **Getting low**, and **Low: charge it** (**Replace** is gone). While an OpMode is in INIT or running they show **Under load** instead, and **Possible brownout** at 9 V or less. A level no longer flickers back and forth at its limit. The battery bars run from 11 to 13.5 V (a range you set yourself stays), hub input voltages show two decimals, and **Drive Tuning** says **OK for tests** from 12.5 to 12.6 V.
- **Missing data**: a card whose topic the robot does not send says **Appears when an OpMode runs** in a neutral color until an OpMode has run, then **No ... from the robot yet**, and on an unlocked dashboard offers one click to use a topic that clearly stands in for it (for example **Use Drive/HeadingDeg**). **Robot status** counts the topics your cards name and says how many are not sent yet. A flywheel with a target of 0 reads **Off**. A card with more below its edge fades while locked, and says **More below: make the card taller** while unlocked. The banner for a project's layout names the cards that differ.
- **Navigation**: the side menu groups are **Drive**, **Robot**, **Autos & Field**, **Code**, and **App**. **Controllers** and **Practice Match** are under **Drive**. **Vision** is listed until a robot shows it has no camera or vision, so it no longer appears late and moves the entries below it.
- **Dashboard**: **Fit to window** enlarges a layout at most 1.35 times, centered between side margins and aligned to the top.
- **Match timer**: a countdown card has a new setting, **Period while no OpMode runs** (**None**, **Autonomous**, or **TeleOp**), and idle shows that period's time, else **0:00**. New default tabs set it. In a layout you already have, or your team's own, set it on the card.
- **3D Field**: the **Robot** and **Sim** chips say which one Kinetic is connected to (**Using the simulator**), also over USB. A ghost's label is left out while it lies on the robot.
- **Code & Deploy**: with **USB** chosen, the device list refreshes by itself. When no USB device is there and the robot is on Wi-Fi, it says so and offers **Use Wi-Fi**. With the simulator, it says that Deploy needs a real Control Hub.
- **Autos & Field**: the message about the STOP at the end of a run shows once.
- **Dashboard**: the side panel no longer covers the button of the project layout banner.
- **3D Field**: the **Robot** chip no longer connects to a simulator on a custom port.
- **Logs**: the **Kinetic log** hides Debug lines until you turn them on, a level with no lines looks neutral, and hub readings stay on for 5 s between pages, so the robot log no longer fills with on and off lines.
- **Menus**: **Edit** shows only where it does something. **F1** and **Help > Kinetic help** open the guides' home page. **Robot > Competition mode** turns competition mode on, as does a new button on **Controllers**, and **Stop the OpMode** shows **Esc**. **INIT** and **START** say why they are off.
- **Camera and vision**: Limelight poses show in the dashboard's field frame, with the pose as sent in the tooltip. **Tag distance** (camera to tag) is named apart from **Goal distance**. A camera card shows the camera its **tx** topic belongs to first, and **MegaTag and odometry** shows one label when every pose is within an inch.
- **Charts**: at most 8 time labels, whole minutes on long windows, decimals by units in legends, guide labels kept off the data, and one plot on a short **Link and power** card.
- **Hardware**: the motor current note has a **Turn on live readings (5 Hz)** button.
- **Mechanisms**: with nothing to save, the project bar reads **No project open** and **Save** is off; an **Auto Builder** button goes to the same project.
- **Robot Web Apps**: the 20 s recheck keeps each card's last answer, and **Running alongside** no longer calls a current robot library old.
- **Code Editor**: the file list hides Java crash logs along with the build and tool folders.
- **Simulator**: the demo battery rests at 12.9 V and sags only under load (`--low-battery` rests at 12.35 V), a stopped flywheel reads 0, every hub reports bulk reads `AUTO` unless `--faults` is given, `Robot/HeadingDeg` carries the heading role, the Limelight telemetry line names the goal distance, and no other tools are reported unless `--coexist` is given.
- Docs: a new [How autos fit together](autos-field.md#how-autos-fit-together) section, and the guides describe the changes above.

## 1.9.12

- **Layouts**: a fix for lost dashboard tabs. If you had not opened Kinetic since before 1.9.4 and your layout still had its first name, **default**, the update to the name **Default** could replace your tabs with an empty layout. Your tabs now come along, and **Settings > Layouts** shows the one name.
- **Settings**: the default theme is now named **Iris** (it was **Groundwork**), with the same colors. A new **Graphite** preset pairs neutral surfaces (Graphite gray in the dark mode, a warm Paper white in the light mode) with Iris Deep title bars, tab strip, and primary buttons and the Iris accent. It draws cards and buttons flat, with no background glow, and gives the dark mode's primary buttons and selected tabs a thin Iris Light edge so they stand out from the panels. A theme you saved before keeps working, and **Revert to default** goes back to Iris. See [Theme](settings.md#theme).
- **Settings**: the two modes are named **Dark** and **Light** (they were Ink and Paper) in **Settings > Appearance**, **View > Mode**, the mode button in the connection bar, the color picker samples, and the **Theme** choice of the image exports (**Dark**, **Light**, or **Print**).
- **Startup screen and installer**: while Kinetic starts, the Kinetic mark draws in on a step-response plot and swings about the dashed setpoint, with "Kinetic" centered under it and "Kinetic by Groundwork Robotics" at the foot, in place of the Groundwork mark and line. It uses the colors of your theme (Iris, or Graphite when you chose it), settles and fades out as soon as the app is ready, and holds still when your system asks for reduced motion. The Windows installer and uninstaller now show the Kinetic mark and name with a "Groundwork Robotics" line in the Iris colors, and the Mac disk image has the same line on a light Iris background.
- **Accessibility**: text on tinted backgrounds now reads at 4.5:1 or more in every theme: on **Test Day**, the step numbers, the **Next step** badge, the captures toggle, the pass and fail counts in a heading, and **Pass** and **Fail** while hovered; in the **Robot log**, the time and source on warning and error lines, and error lines in a dimmed offline card.
- **Dashboard**: a widget you are resizing, the side panel beside a dashboard fit to the window, and the **Controllers** combo list float with the same soft shadow as menus.
- **3D Field**: the polycarbonate walls and the light from the floor use a solid color when the theme's rule color is translucent, so they keep their shade.
- **App**: the installed app includes the SIL Open Font License for its fonts (Archivo, Inter, and Spline Sans Mono) in `licenses/OFL.txt`, and the third-party notices name them.
- Docs: the Settings guide lists the **Iris** and **Graphite** presets and the **Dark** and **Light** modes, and the Getting started, Autos & Field, and Controllers guides use the new mode names.

## 1.9.11

- **Code**: the Project card on **Code & Deploy** has a new **Template** tab, and its **New project…** makes a robot project from the Kinetic starter template, Kinetic FTC Template 1.0.0 ([Kinetic-FTC-Template](https://github.com/XrxcGH/Kinetic-FTC-Template)), which comes with the app. The **New robot project** dialog asks for the folder, the team number, team name, and robot name, the drivetrain (mecanum or tank), and the drive motor, and **Start from a kit** fills in the drivetrain and drive motor of the goBILDA FTC Starter Kit or the REV FTC Starter Kit. **Advanced** sets the Java package and has **Start a Git repository** (on by default). The dialog lists what Kinetic will do before it starts, copies in the robot library from this app, and then offers **Open as project** (and **Open in Android Studio** when it is installed).
- **Drive Tuning**: a new **Kinetic starter template** profile writes `RobotConstants.java` at the places the template's map names, and `kinetic.project.json`. It shows only when the project has the template's map. When the template leaves the localizer to the robot, Setup says which one the robot reported. On a template project, **Forward push** and **Top speed** compare what they measured with the drive motor or odometry pod the template selects, and warn when the ticks per inch differ by more than 5%. See [Drive library](drive-tuning.md#drive-library).
- **Drive Tuning**: a new **Road Runner 0.5.x (legacy)** profile writes the `public static` fields of the quickstart's `DriveConstants`, `SampleMecanumDrive`, and `StandardTrackingWheelLocalizer`; the motor velocity PID and the `final` fields stay edits you make by hand. A project that uses Road Runner 0.5.x starts in it. See [Road Runner 0.5.x](drive-tuning.md#road-runner-05x).
- **Drive Tuning**: with the Kinetic follower, the **Feedforward check** has a second way to run, **Turn on the spot (moment of inertia)**: the robot turns half a turn each way, twice, in a circle of its diagonal plus 12 in. It fits the angular kA and estimates the robot's moment of inertia from the two kA values and the mass, for `kinetic.project.json`. It needs kA from the straight check first, and the robot library from this version (with an older one, the card says to update it).
- **Drive Tuning**: Pedro Pathing 3's Foresight results and the AutoTune bridge pick the follower constants (the heading α among them) for the Quickstart tuner version your own copy matches, by the `ALPHA` in `ForesightTuner.java` or `HeadingTuner.java` or by the file's fingerprint, and use the current Quickstart values, with a note, when Kinetic cannot identify the copy. The bridge's results show the heading alpha it used.
- **Drive Tuning**: Pedro Pathing 3 with an OctoQuad localizer gets an optional **OctoQuad calibration** step: push the robot forward, then to its left, along a tape, and it finds each pod's direction and ticks per inch. Kinetic shows the values but does not write them yet, so set them in your code by hand. It is not yet checked on a hub with an OctoQuad.
- **Drive Tuning**: Setup offers **X-drive** (omni wheels at 45°, strafes) for the Kinetic follower and **Measure only**. Kinetic turns an X-drive about its half diagonal when it works out the track width. See [Drive and localizer](drive-tuning.md#drive-and-localizer).
- **Mechanisms**: **Mounted on** sets the arm a wrist rides on. For a motor wrist (an arm with cosine gravity), the generated class gets `parentAngle(radians)`: call it with the arm's angle every loop before `update()`, and the gravity term then uses the wrist's real angle (its own plus the arm's). A servo can have position feedback (**Has position feedback**, with its analog input), and the generated code then checks the measured position against the target. See [Mounted on](mechanisms.md#mounted-on) and [Position feedback for a servo](mechanisms.md#position-feedback-for-a-servo).
- **Mechanisms**: in a project made from the starter template, **Devices** offers the names the template gives the mechanism's devices (**Use these names**), and **Save** has a **Write into the starter template** card that writes the values into the mechanism's own section of the template, in place, after a preview, with a backup and a warning when the file has uncommitted changes. A value Kinetic cannot write is shown as a line to type.
- **Tunables**: in a starter template project, **Write to code…** writes each field the template's map lists into the file the map names, and a new drive motor also updates its speed in `kinetic.project.json`. A ticks field left at 0 notes what it resolves to: the value the robot reports, else the value derived from the selected motor or odometry pod.
- **Dashboard**: when the project in **Settings > Project** has its own layout (`TeamCode/src/main/assets/kinetic/layout.json`) and it differs from yours, a card above the grid offers **Use this project's layout…** once. Ctrl+Z undoes it, and a dismissed card does not come back for that project.
- **3D Field**: in a starter template project, **Export points** lists the template's point fields first, with the template's note for each.
- **Settings**: **Settings > Project** names the starter template version a project was made from, and the Kinetic version it was built for.
- **Hardware**: a new **Settings snapshot** card, under the Robot check, reads a motor's, servo's, or continuous servo's settings while the Device Tester runs (run mode, direction, zero power behavior, PIDF for `RUN_USING_ENCODER` and `RUN_TO_POSITION`, position tolerance, and PWM range, as the SDK reports them), and **Copy as Java** copies them as setter lines. Nothing moves, it is off in competition mode, and it needs the robot library from this version. See [Settings snapshot](hardware.md#settings-snapshot).
- **Robot library**: `Kinetic.inputs(group, inputs)` publishes every public instance field of an inputs object (AdvantageKit style) as `<group>/<field>`, and an optional `@KineticInput(role, units)` on a field gives its role and units. It takes numbers, booleans, strings, enums, arrays, and one level of nested objects, reads the fields once per class, and sends only changed values. See [Inputs objects](robot-api.md#inputs-objects).
- **Robot library**: `KineticGains.gravityAngleOffset(radians)` takes the arm's angle every loop for a wrist on an arm, so the cosine gravity term is kG·cos(θ + offset).
- **Robot library**: `KineticAutoOpMode` has competition defaults. In competition mode, where the dashboard choosers are off, gamepad 1 picks during INIT (D-pad up and down step through the autos, X picks blue, and B picks red), and the Driver Station shows the choice. `KineticAuto.Options.defaultAuto` and `defaultAlliance` set what runs when nothing is picked; a loaded auto or `setAlliance` still wins. New `onInitLoop()` and `onStop()` hooks run your own work.
- **Robot library**: `robot/testkit` builds `kinetic-testkit.jar`, which runs a team's mechanism code in plain JUnit on a laptop against the simulator's mechanism plants, with SDK motor, voltage sensor, and digital channel stand-ins, a stepped runner, and an opt-in duty clamp and fuse gauge. See the Testkit section of the library README (`robot/README.md` in the repository).
- **Simulator**: `--profile template` runs the starter template's robot in place of the demo robot: a mecanum drive with the template's OpModes (TeleOp, Auto, Vision check, and Kinetic Drive Tuning), the Device Tester, its tunables and Auto Builder files, and the hardware selection it reports. Like the template, it stops INIT with the template's own message when a drive or odometry device is missing. In `--profile mechanisms`, the **Sim/Wrist on arm** toggle (off by default) puts the wrist servo on the arm.
- Docs: the Drive Tuning guide lists the Kinetic starter template and Road Runner 0.5.x profiles and X-drive, the Code & Deploy guide lists the **Template** tab, the Robot API guide lists `gravityAngleOffset` and `Kinetic.inputs`, the Hardware guide describes the **Settings snapshot** card, the Mechanisms guide describes **Mounted on** and **Has position feedback**, the Protocol guide lists the Device Tester's `snapshot` setting, and the library README has a new Testkit section.

## 1.9.10

- **Vision**: a new **Frame runs** tool runs a color threshold, the cleanup, and the blob stats (area, density, aspect, and circularity, as the SDK's color blob locator gives them) on many saved frames at once, from the frame library or a recording's camera video. **Export for VisionBench** writes a folder with the frames, the settings and blob stats, and the Java field lines to paste. Opening the export in VisionBench has not been checked yet. See [Frame runs](vision.md#frame-runs).
- **Vision**: a new **Calibration check** tool reads a webcam calibration from MRCAL, the SDK's XML file, or 3DF Zephyr, checks the reprojection error, the field of view against the datasheet, the principal point, the aspect, and the SDK's default values, and copies the SDK entry or saves a calibration file named `webcam-calibration-<vid>-<pid>-<w>x<h>.xml` for the Control Hub's Manage page. Kinetic checks a calibration; it does not make one. The upload step has not been checked on a Control Hub yet. See [Calibration check](vision.md#calibration-check).
- **Vision**: the **Accuracy test** fits the estimator's distance scale (kd) from the marks' error when their distances span at least 12 inches, and then gives a `distanceScaleIn2` line with the `visionStdDevs` line, to copy together. Otherwise it keeps the default and says why. The CSV export has a new `kd_source` column (`fit` or `default`). See [Accuracy test](vision.md#accuracy-test).
- **Logs**: the recording viewer has a **Vision fusion what-if** that reruns the pose estimator on a recording with the std devs and gates you change, including a chi-square gate that runs only in the app, and compares the fused path and the frames per decision. A simulator recording also gives the position error against the true pose and the NEES, which says whether the estimator is as sure of its pose as its error allows. See [Vision fusion what-if](logs-replay.md#vision-fusion-what-if).
- **Robot library**: `KineticRangeSensor` draws a distance sensor's reading on the Field widget as a line from the sensor to the point it measured, or the reason your code gave for not using it, and publishes `<name>/valid`, `<name>/distanceIn`, and `<name>/reason`. See [Range sensors](vision.md#range-sensors).
- **Simulator**: `--odometry-error calibrated`, `typical`, or `rough` makes `Field/Robot` err the way dead wheels and an IMU do, growing with distance and turning, while `Field/Truth` (with `--sim-camera`) stays the true pose. It is off by default, and its presets are estimates. See the simulator section of the library README (`robot/README.md` in the repository).
- Docs: a new **Vision-driven mechanisms** guide aims a turret, the drivetrain, or an intake at what the camera sees with the controllers you already tuned, with a complete turret example (`robot/examples/KineticVisionAimExample.java`). The Vision and Logs & Recordings guides describe the changes above.
- **Installer**: the publisher is now Groundwork Robotics; the copyright stays Eric Dean.
- **Fixed**: the step numbers on the OpMode buttons keep AA contrast on the light theme's Start button.

## 1.9.9

- **Groundwork Robotics**: Kinetic is a Groundwork Robotics project. The default theme is now called **Groundwork** in **Settings > Appearance > Theme**; its colors are the same Iris purple, and a saved theme keeps working. The startup screen, the foot of **Settings > About** (a link to groundworkrobotics.org), the macOS About panel, and the foot of the README and of the help home show the Groundwork mark with the line "A Groundwork Robotics project".
- **License**: Kinetic is now licensed under the Apache License 2.0 (it was MIT). The app and the robot library ship a `LICENSE` and a `NOTICE` file, and each robot library source file starts with an `SPDX-License-Identifier: Apache-2.0` line. Code you already have under the MIT license stays under MIT; this release and later ones are Apache 2.0.

## 1.9.8

- **3D Field**: a new page under **Tune** draws the field, the robot, its ghosts and trail, the planned routes, the no-go areas, and the shot arc in 3D, live from the robot or the simulator, or from a recording. The robot is a box the size of the robot configuration, the demo robot, or your own model. Six camera views (**Orbit field**, **Orbit robot**, **Top**, **Alliance station**, **Follow**, and **Robot camera**) have the keys 1 to 6, and the view moves with the mouse or with W, A, S, D, Q, E, and I, J, K, L. It also has a field of view slider, a **View cone** for each camera, saved views, **Layers**, and labels that never overlap. **Render mode** picks **Cinematic**, **Standard**, or **Low power** (used by itself on battery), with the frame rate beside it. The page is for practice and the pit only (see [Match rules](controllers.md#match-rules)).
- **3D Field**: the header's **Robot**, **Sim**, **Log…**, and **Hub logs…** chips pick where the data comes from and say their state in words. A `.wpilog` file or a Kinetic recording opened with **Log…**, or dropped anywhere on the window, plays on the page itself, and so does a data log or a match opened from **Hub logs…**, which lists the hub's data logs over a USB cable, newest first. **Run sim** runs the simulator command your project names in **Settings > Project** (**Sim command** and **Sim log folder**), after asking the first time, and offers its `.wpilog` as **Last sim run**. A banner says when a recording or the robot code is for another season than the one Kinetic is set to.
- **3D Field**: open a log or connect to a simulator and the view fills itself from the names `Field/Robot`, `Field/Truth`, `Field/Pieces/<element>`, `Field/Elements/<component>`, `Field/Shots/<name>`, `Field/Paths/<name>`, and `Match/Phase`, under any folder Kinetic finds by itself, or from the matching metadata roles. Logged game pieces take the season pack's colors and sizes and replace the staged pieces of the same kind. A note lists what was not found and what was skipped. **Main pose** picks which pose the main robot follows, and the pose **Automatic** would use becomes a dimmed ghost of the robot model.
- **Field cards**, the **Autos & Field** page, the Auto Builder's live view, and the 3D Field page: when the robot or a recording sends its true position (`Field/Truth`, or the `truthPose` role) as well as its estimate, the true pose is the solid robot and the estimate is see-through with a dashed outline. A **Robot poses** legend says which is which, with the error in inches and degrees, and the Field card's pose box shows the error too.
- **3D Field**: **Import CAD** reads STEP and IGES (desktop app), STL, OBJ, glTF, and 3MF files, at **Low**, **Medium**, **High**, or **Original** quality, with a cache so the same file opens quickly again. **Align and save** sets the units, the front, the origin, and the floor, hides small parts, and saves `robot.glb` and `robot3d.json` into the project's `TeamCode/src/main/assets/kinetic/robot/` folder.
- **3D Field**: **Points of interest** places named points on the robot (a camera, an intake, a shooter exit, and more) by clicking the model, with snapping, nudges, a direction, and a camera's field of view, and exports `robot3d.json`. **Components** moves parts of the model (a turret, an arm, or a lift) with a robot value, within limits, and tints a part held at a limit. **Objects** draws more robot values: robots, ghosts, trajectories, game pieces, AprilTags, vision lines, heatmaps, axes, and 3D shot paths.
- **3D Field**: **Camera check** compares the tx and ty a camera should report for each AprilTag in view with what the robot reports. **Camera view** shows what a camera on the robot sees, alone or over the live feed. **Measure** gives the distance, bearing, and elevation from a point on the robot to the aim points, tags, and no-go areas. **Export points** copies the points as Java, writes them into your tunables, or publishes them as Auto Builder mechanism points. **AdvantageScope** imports an AdvantageScope robot folder and exports this robot as one.
- **3D Field**: **Official field** imports FIRST's field CAD (the STEP zip from FIRST's download page) or your own `.glb` or `.gltf` field model, which stays on this computer, and can hide game pieces by name. Field parts that turn or slide move with `Field/Elements/<component>` values, from the season pack or a sidecar file next to your model.
- **Dashboard**: a new **3D Field** card shows the 3D view in a card, with its own camera view and layers. It starts only when it is on screen and pauses when it scrolls away or the window is hidden.
- **Replay bar**, on every page: the wheel or a pinch zooms the timeline, Shift+wheel pans, **Whole recording** shows all of it, **Follow playback** keeps the playhead in view, and Shift-drag selects a range, with keys for each. When a recording has match phases, **Auto**, **TeleOp**, and **Endgame** jump to the next phase start (and A, T, and E on the 3D Field page). The phases come from a practice match, a `Match/Phase` entry, or the OpMode runs timed with the season pack.
- **Logs**: opening a `.wpilog` file now reads WPILib's geometry structs (`Pose2d`, `Pose3d`, `Translation2d`, `Translation3d`, `Rotation2d`, `Rotation3d`, and `Quaternion`, and their arrays), in meters, as poses, paths, and number lists in inches. **Robot log** over USB lists every `.wpilog` file on the device, newest first, with a match's AUTO and TELEOP files as one row that opens on one timeline.
- **Simulator**: the demo Limelight reports what its camera would see from where the robot is (the tags in view, with tx, ty, and ta) with or without `--sim-camera`, and the fake Limelight's results add the pose from each field corner (`botpose_wpiblue` and `botpose_wpired`), the tag span, distance, and area, and the angles without the crosshair.
- **Robot library**: `KineticRobot.poi("Camera")` reads a point's position, direction, and camera field of view from `robot3d.json` (the copy built into the robot app, or a newer one on the robot), `pois()` lists them, `reload()` reads the file again, and `KineticRobot.parse(json)` checks the file in a desktop test. The offsets are fixed: a point on a moving part gives its place with that part at its zero.
- **Season packs**: a pack can list field parts that turn or slide (`fieldComponents`) for the 3D view, and the built-in pack lists two.
- Docs: a new **3D Field** guide, and the Getting started, Widgets, Autos & Field, Auto Builder, Logs & Recordings, Vision, Settings, Season packs, Robot API, and Troubleshooting guides describe the changes above.

## 1.9.7

- **Drive Tuning**, **Mechanisms**, and the Test Day **Mechanism checks** card: Kinetic now tells the robot how each test was started, so the robot applies its one-person rules itself to every test one person starts (not to a run you hold): the drive tests with robot library 1.9.3 or later, and the mechanism tests with 1.9.7 or later. While the robot waits for **A** on the gamepad (before a trial, to keep a long test going, or at the push mark) or for your answer after a result, the run view shows its prompt. Before a trial and after a result, the state reads **Waiting** and the time shown stands still. **X**, **B**, or **BACK** on either gamepad stops a test, and the legend reads "gamepad X or B". These rules are not yet hub-tested.
- **Drive Tuning** and **Mechanisms**: after a result, **A** on the gamepad keeps it, **X** ends the run so you can run the same test again, and **B** discards it. The page drops a discarded result (a mechanism card shows its previous one) and offers **Undo**, and with no answer in 20 s the result stands. On Drive Tuning, a kept result selects the next ready test and makes it the gamepad remote's target.
- **Simulator**: small **A**, **X**, and **B** buttons beside the robot's prompt in the run view (only **A** when that is all the robot asks for) press those buttons on the simulated gamepad. The simulated robot follows the same one-person rules, its tuning OpModes show the output cap and the prompt, and its Device Tester stays within the output cap.
- **Run options**: when your robot code calls `Kinetic.tuning.requireHold(true)`, **Require holding the button** shows on and locked, with a line that says why, and every test that moves runs only while you hold its button. Your own setting stays as you left it.
- **Drive Tuning**: Setup is one screen. With a project Kinetic can read, a new profile reaches **Run tests** in at most five decisions, and **Next: Run tests** stays at the bottom of the view while you scroll. Each drive library is one line with the detected one already picked, and **More** says what each one writes and shows **What Kinetic found**. The **Hardware names** card shows only the names that need a fix and says in one line when every name is found; the full list, with the directions and the IMU, is under **More**. **What your code holds now** opens when you click it.
- **Drive Tuning**: a new **How much clear floor ahead?** choice on Setup (**4 ft**, **6 ft**, or **8 ft**) sets the lane distance of every test once. A test that needs more room runs a shorter lane, never a longer one, and a test that does not fit even at half its usual lane says how much floor it needs and does not start until you pick more floor or type a distance. A distance you type on a test card still wins.
- **Mechanisms**: in **Sweep by hand**, Kinetic can set the marks for you. Once the mechanism has moved, hold it still for 1.5 s and Kinetic sets the next mark (zero, then the far end, then horizontal on an arm), with a chime and **Undo**, and **A** on the gamepad sets the next mark too while the sweep runs, so your hands can stay on a lift or arm.
- **Test Day**: an Autonomous OpMode in INIT has **Start in 5 s** beside **START**, on its step and in the right-hand panel. It counts down 5 s with a tick each second, sends nothing before 0, then sends **START**, and **STOP** when the season's Autonomous period ends; any key, a click, or leaving the window cancels or stops it. It needs a season pack, asks you to practice stopping once per app session, and is off in competition mode and while **Require holding the button** is on. **START** itself stays instant.
- **Test Day**: after a pass or skip, the next open step is selected and scrolled into view (the next one below, or else the first one left above), and after a fail the failed step stays selected so its fix-it note stays in view. A new starter or mechanism bring-up checklist asks you to know how to stop the robot and to practice it once.
- **Shooter & Vision**: the header's INIT, START, and STOP buttons and **Quick-run OpModes** are now one **OpModes** menu, with **INIT**, **START**, and **STOP** for the shooter tuner and the vision check, and **Choose OpModes…** to pick the two. While one of them is in INIT or running, its name, its state, and **STOP** stay in the header outside the menu.
- **Robot library**: the mechanism tests get the one-person rules, so press **Update Kinetic in this project** when Kinetic offers it (or update the library in Code & Deploy) and deploy. A mechanism test stops on a stall (0.3 power or more for 0.75 s while it turns slower than 2% of the motor's top speed), and the robot refuses a test that drives motors, and says so, when it knows no top speed: pick the motor model in Kinetic (Kinetic now sends its top speed with each test), type the free speed for **Other (type values)**, or set the motor type in the robot configuration. **Max speed** waits with the motor off until you press **A**, and the prompt names the power; with no **A** in 30 s the test ends. The Device Tester keeps every motor and continuous servo power within `Kinetic.tuning.maxPower` (0.6 by default) and says so in its reply when it limits one, and it keeps a velocity within the cap times the motor's top speed, or refuses it when the motor's configuration gives no top speed. The Mechanism Tuning and Device Tester OpModes show the cap on the Driver Station ("Output cap 0.8", or "Output cap 0.6 (Kinetic default)"). These rules are not yet hub-tested.
- Docs: the Drive Tuning, Mechanisms, Tuning, Test Day, Shooter & Vision, and Robot API guides describe the changes above, and the Robot API guide has new **Output cap and hold to run** and **KineticTestGuard** sections.

## 1.9.6

- **Practice Match**: practice matches play the official FIRST Tech Challenge match sounds from FTC Live, bundled with permission from FIRST, at the moments FTC Live plays them: the countdown after **Ready** (now 6 s, as on the field), the charge at the start of AUTO, the end of AUTO, "Drivers, pick up your controllers" 2 s into the transition, the 3-2-1 before TELEOP, the fire bell, the wind chimes at 1:00 left in BIOBUZZ, the whistle at 0:20 left, the end of the match, and the foghorn on **Abort match**. Kinetic's own sounds are the fallback, **Test sounds** and a Match timer's sounds use FIRST's too, and your own sound files still replace them.
- **Connection bar**: a new alliance chip, **Red** or **Blue**, sets one alliance for the whole app: the dashboard's Field cards, Practice Match, the Shooter page's shot session, and the robot. Click it to switch. It can change while the robot is stopped or in INIT and is locked while an OpMode runs, and Kinetic remembers it between sessions. When the robot reports another alliance (one its code picked, for example), Kinetic switches to it and says so. The **Alliance** choice on the Practice Match page is the same alliance, so changing either changes both. With an older robot library, the chip uses the auto's `Auto/Alliance` chooser.
- **Dashboard**: a Field card turns the field to the drivers' side of the chosen alliance, and turns again when the alliance changes. Its settings have a new **View** choice: **Alliance side** (the default for a card whose view nobody turned) or **Fixed**, which keeps your rotation and mirror. Rotating or mirroring the field from the card's tools also fixes the view.
- **Dashboard**: a new **Drive mode** card switches your TeleOp between **Field-centric** and **Robot-centric** driving and has a **Reset heading** button. It shows the mode your code really uses (a gamepad toggle shows too), and the option you press waits with a dashed outline until the code applies it. The default **TeleOp** tab has one, and **Add widget** lists it under Inputs. It needs `Kinetic.driveMode()` in your TeleOp, and it is off in competition mode. Your code still does the driving.
- **Auto Builder**: a new **Pathfind to waypoint** step has the robot plan its own path when the step starts, from wherever it is to a linked waypoint, around the no-go areas (the AUTO-only ones too), and drive it. Pick the waypoint and the heading to end at (**Facing**); the goal is flipped for the other alliance like the paths. The field previews the step as a dashed line (**Approximate** in the route legend) from where the step before it ends, or from the starting pose. A missing or unchosen waypoint is an error, and a goal the preview cannot reach is only a warning, since the robot plans from where it really is. When the robot finds no route, it says so and goes on to the next step without moving.
- **Autos & Field**, the dashboard's Field cards, and the Auto Builder field: while the robot drives a path it planned (a **Pathfind to waypoint** step or `KineticAuto.pathfindTo` in your code), they show the planned path, the goal (a ring with a heading tick, labeled with the waypoint's name or **Goal**), and the trail driven since the leg started. When planning fails, the goal shows a cross, and the field says why until the next leg plans or the next OpMode starts.
- **Practice Match**: **Test sounds**, next to the volume, plays the AUTO charge and then "Drivers, pick up your controllers", so you can set the volume before a match. A line under the sound controls says whether sound is ready, starts with your first click, or plays only simple tones. **Abort** and **Abort match** stop every sound that is playing, and aborting a running match then plays the abort sound. **Sound files** has a new **Match aborted** cue for your own file, each cue names its **Default** sound, and **Use the default sound** (was **Use Kinetic's sound**) puts it back.
- **Practice Match**: Kinetic's own sounds, the fallback when FIRST's sound for a moment cannot play, are now recordings: a recorded voice for the spoken lines and sound effects made by Kinetic. Simple tones and the computer's own speech voice are the last fallback.
- **Match timer**: a card in **Match countdown** mode can play sounds while it follows the robot's OpMode. Turn on **Play the endgame and end sounds** in its settings (off by default): the endgame sound plays in TeleOp, and the end sound when AUTO or TeleOp reaches 0:00. It uses the Practice Match page's **Sounds** switch, volume, and sound files, and stays silent while a practice match is set up or runs (the practice clock plays the sounds then), during a replay, and in competition mode.
- Robot library: `Kinetic.alliance()` and `Kinetic.setAlliance(...)` hold one match-wide alliance (`"red"`, `"blue"`, or `null`) for the robot app's session, so the alliance picked for AUTO is still there in TeleOp; it is published on `Match/Alliance`. `KineticAuto.setAlliance` and a pick on the `Auto/Alliance` chooser while no auto runs set it too, the chooser shows it, `KineticAuto` uses it after its own `setAlliance` and `Options.alliance`, and an auto that starts with no alliance known sets it. `Kinetic.driveMode()` (or `driveMode(Kinetic.DriveMode.FIELD)` for another default), `setDriveMode`, `toggleDriveMode`, `driveHeading(headingRad)`, and `resetHeading()` give your TeleOp a drive mode the dashboard can switch and a heading for field-centric driving; before a reset, forward is away from your alliance wall when the alliance is known and the heading is in the field frame. Auto files take a `pathfind` step (a linked waypoint and `rotationDeg`), and a running pathfind leg publishes `Kinetic/Auto/Pathfind/Goal`, `Status`, `Error`, `Name`, and `Run`. New roles: `matchAlliance` and `driveMode` (`KineticRoles.MATCH_ALLIANCE` and `DRIVE_MODE`).
- Docs: the Getting started, Dashboard, Widgets, Auto Builder, Practice Match, Season packs, Protocol, and Robot API guides describe the changes above.

## 1.9.5

- **Run view**: in the desktop app, the laptop's display no longer goes to sleep while a run view counts down or runs with the robot connected, so one person can watch a test from across the room. It can sleep again once the run ends, the run view closes, or the robot disconnects, and Kinetic lets go of it when its window reloads or closes.
- **Hardware**: the Device Tester runs a motor or a continuous servo with one click, so one person can step back and watch the mechanism. **Run 3 s** counts down 3 s (nothing is sent before 0), runs the motor at the card's power or velocity, and stops it. **Run time**, under **More** on each motor card, sets 1 to 10 s for that motor. The run view shows the countdown, the time used, and a large **STOP**; any key, a click, **STOP**, switching windows, leaving the page, a connection change, the tester stopping, or a guard fault stops the motor sooner. **Done**, **Stopped**, and **Canceled** close by themselves after 3 s, and **Fault** and **Not started** stay with the reason.
- **Hardware**: the first Device Tester run in each app session waits for **Practice stopping** on the tester card (a practice on another page counts too). With **Require holding the button** on in **Run options**, the motor cards keep hold-to-run. Each motor's current statistics read **Last run** instead of **Last hold**, and the safety banner and the status line say how a run starts and stops.
- **Hardware**: the **Robot check** card's hands-on tests (**IMU sign**, **Switch**, **Distance**, and **Color**) wait at least 30 s after **Start** so you can walk to the robot, and show the seconds left. The switch's 10 s window starts at its first change. A tick plays for each reading the test expects, and a chime (or the fault sound) when it ends.
- **Drive Tuning**: the Setup step's safety card no longer has a hub firmware row. The firmware line under the card, with **Update with REV Hardware Client 2**, says it once.
- **Hardware**: with no expected device names yet, the **Expected names** panel shows one message that says where the names come from, instead of a hint line above a second message.
- **Tunables** rows keep the same padding on both sides at every window width, and Test Day's **No telemetry yet.** lines up with the rest of the **Live robot** panel.
- Docs: the Hardware, Tuning, Drive Tuning, and Troubleshooting guides describe the changes above.

## 1.9.4

- **Side menu**: it fits every window height. Its items get shorter as the window gets shorter, so **Settings** stays in view without scrolling the menu, and in a short window the section names become thin dividers. When the menu still has to scroll (a very short window or a large UI scale), the open page's item scrolls into view and the foot fades while more items are below.
- **Layouts**: the layout Kinetic makes on first start is now named **Default**. A layout that an earlier version named "default" is renamed the first time it opens, unless you already have a separate layout named Default. Renaming a layout by a change of case alone (for example "match" to "Match") no longer deletes it.
- 123 labels, chips, choices, and generated names that started with a lowercase letter now start with a capital, for example **Not on robot**, **(Automatic)**, **Then TeleOp:**, **Paused**, and the Auto Builder's drag readouts. Only the words changed.
- **Tunables**: the name and the value stay close at every width. The name column grows up to a set width, and the value, **Default**, and the revert arrow follow right after it, so a wide window leaves its spare room at the end of the row and the columns line up from row to row. Long names still wrap at their underscores, and a narrow window still stacks each row.
- **Tunables**: a number shows its units after its box instead of in a chip. A unit read from the field name (for example `_SEC` or `_IN`) when the code declares none shows there too, marked as a guess when you point at it. **Default** shows at most 6 significant digits (point at it for the exact value).
- **Tunables**: read-only `static final` fields show a lock and a plain value, and the group header sums them up once (for example **All read-only: static final**) instead of repeating the reason on every row. A group whose fields are all read-only starts closed. The per-row **Revert** is now an arrow icon at the end of the row, shown only on a field that is changed or saved. A row names its source (Kinetic, FTC Dashboard `@Config`, or Panels `@Configurable`) only when the page lists fields from more than one source; a field from FTC Dashboard or Panels always shows its badge.
- **Tunables**: the header buttons share one clear idle look while there is nothing to keep, revert, or write, and with nothing changed yet the line under the title says to change a value to try it live. **Write to code…** is disabled in a web browser, where it cannot edit your files. A field's comment shows in a browser, or in the desktop app with no project folder, too: Kinetic reads it from the copy of your code that `kinetic.gradle` packs into the robot app. A long comment shows its start and **More**, one comment above several fields shows on the first of them (the others say **Shared note: see** that field), and the search box also looks in comments and descriptions.
- **Dashboard**: with **Fit to window** on, the side panel now opens over the right side of the grid instead of making every card smaller, and new cards go in the columns you can see beside it. With Fit to window off, the panel sits beside the grid, and in a very narrow window under it.
- **Dashboard**: the **Cards added** note names the tabs that got the new cards, and its **Show** button opens the first of them. The **Robot status** card's "Robot says" row reads **Set by your OpMode** until an OpMode has run. The **Battery** trend draws only once it has a history, with a dashed red line at the Replace level (a red band when the voltage comes within 1 V of it). The **Robot log** card gives wrapped lines a hanging indent and fades the line cut off at its top.
- **Camera** cards: a robot camera on a Dashboard **Camera** card or **Vision target (Limelight)** card asks for 10 frames per second (the robot library applies it from 1.9.4 on), and the Shooter page's camera keeps the full rate. **Robot port** and **Custom URL** sources are not changed. The camera pictures on those cards and on the Shooter page stop while the Kinetic window is hidden or minimized and start fresh when it shows again. On the **Camera** card, the status dot moves to the picture's bottom-right corner, clear of the camera's own frame rate, and turns amber when the robot's streams use more than 2 Mbps in total (point at it for the rate).
- **OpMode pickers** (Drive Station, Controllers, the OpMode runner on Autos & Field, and the Dashboard **OpMode control** card) use one order: your groups first, then Kinetic's own group, then OpModes with no group (**Built-in** for the SDK's built-in tests, else **Other**). Numbers in names sort as numbers, so a leading `00` puts an OpMode first, and a group heading leaves out its leading sort number. The Dashboard card now lists TeleOp before Autonomous.
- **Drive Station**: rows under the TeleOp and Autonomous headings no longer repeat a TeleOp or Autonomous chip, disabled **INIT** and **START** keep readable labels in both themes, and the idle elapsed clock shows light dashes instead of heavy bars.
- **Controllers**: a control with no label has a dashed **Add action** box in smaller text than a label. In a wide window, with one card per row, the values, **Pressed now**, and the tests sit beside the diagram. When no OpMode is running and the robot code declares no map for every OpMode, the page shows the robot's labels for the last OpMode run on this robot (marked **(last run)**), or else for the first TeleOp it labels, and **Labels** has a **Labeled in the robot code** list of the OpModes your code labels.
- **Drive Tuning**: the Drive choice no longer cuts its option text, the motor name boxes no longer stretch across a wide card, the corner labels stay clear of the roller line, and **Measure only** sits on its own line under the four library cards. Until Kinetic reads your code (a web browser cannot), the card says that every motor direction starts as **Forward**.
- **Shooter & Vision**: the page stacks its cards when its content area is narrower than 1240 px (for example in a 1366 px window), a narrow Limelight card puts a full-width camera above the readout, and the quick-run buttons no longer sit between the title and the subtitle. The **Shot table** headers stay on one line with the unit under them, units follow numbers only (ticks/s on Table, Target, and Actual), the missing-topic note says a value "isn't published yet" until an OpMode runs, instead of warning, and the empty **Shot log by distance** takes one short row. The **Vision** page's **Pipelines** list shows the active pipeline and the named ones and folds the unnamed ones into one button (for example **Show 9 unnamed pipelines**).
- **Autos & Field**: before an OpMode runs, the chooser card reads **No choosers yet** and the **Planned route** card reads **No planned route yet**, since most robot code sends them in INIT. The no-pose note under the field keeps to one short line (the **Robot pose** card has the full hint), **Export PNG** is in the Field card's title bar instead of also in the tool column, and the Planned route gets its own full-height column at 1800 px and up only once there is a route to list.
- **Mechanisms**: with nothing open, **Open project folder** (desktop app) and **Open from the robot** (while a robot is connected) open the mechanisms set up before. With no mechanisms yet, the page shows the six steps and one **New mechanism** button. **Auto Builder**: the welcome screen has a page header, the project folder path wraps at its folder separators, and in a web browser a line says why the project folder choices are missing.
- **Code & Deploy**, **Code Editor**, and **Help** in a web browser show one centered panel that says the page needs the desktop app, with **Get the desktop app**. **Code & Deploy** keeps the project folder's own name in view, and the Deploy tab reads "Control Hub v1.0". **Help** leaves out the install path and **Open file** for the built-in guides.
- **Logs & Recordings**: the Kinetic log's time column shows this laptop's clock (hours to milliseconds), and the export uses the same times. Point at a time for the robot's own time; a replay shows the robot's time.
- **Settings**: while the team number is empty and the robot has an FTC-style name such as `12345-RC`, **Use 12345 from the robot name** fills it in. **Clear** shows once the team number or name has a value.
- **Test Day**: the welcome screen uses the page's width, each project checklist shows its file name with its folder under it, and in a web browser the starter checklist opens unsaved and exports as a report. **Practice Match**: the columns line up, **Sound files…** looks like the button it is, and the chip after the switches says how the match starts (**Starts with the robot's AUTO**, **Starts on Go**, or **Started by** and the OpMode's name).
- **Hardware**: the hub subtitle no longer wraps while its column has room, the motor current hint on the Hardware page says "Motor current needs Live readings at 5 Hz or slower. Turn them on at the top of this page.", and the **Link and power** plot leaves room above the battery trace. **Robot Web Apps**: the Pedro Pathing tuner's pages answer whenever the Robot Controller app runs (the page said only while its AutoTune OpMode runs), a web browser shows no **Apps** and **Open tabs** switch, a browser on the desktop app's USB connection says in one line that the other robot pages need the desktop app, and the **Running alongside** card leaves out its **What to do** column when no tool needs anything from you.
- Robot library: the Kinetic log no longer shows the newest lines twice after a new connection. A connection is logged once it has lasted 2 s, and shorter ones are summed up in at most one line a minute. Gamepad and hardware monitor on/off lines are now debug. An empty build user or computer is left out. The Limelight and a camera added by URL accept `?fps=N` to limit one viewer's frame rate, and a robot camera on a dashboard card now asks for 10 frames per second.
- Docs: the Tunables, Dashboard, Widgets, Controllers, Drive Station, Drive Tuning, Autos & Field, Auto Builder, Vision, Mechanisms, Logs, Settings, Test Day, Practice Match, Integrations, Robot setup, Protocol, and Robot API guides describe the changes above.

## 1.9.3

- **Test Day**: a step can name Kinetic checks, and with a robot connected it shows what Kinetic found: the battery at rest, the SDK and RC app versions, the Robot Controller name, the configuration, device names, hub status, firmware, voltages, hub warnings, bulk reads, faults, and the Robot check. **Accept** marks the step and saves the evidence as a capture, and **Accept all suggestions** does it for every step that is not done yet. Nothing is marked without a click. **Read now** reads the hubs for 3 seconds when hub readings are off.
- **Test Day**: a new starter, **Create a pre-match self-check**, writes `docs/PRE_MATCH_SELF_CHECK.md` with Kinetic's checks, the Driver Station steps, the robot steps, and a last step with an **Open competition mode** button. The starter buttons share one **Starter checklists** group.
- **Hardware** page: the **Hubs** card warns about hub firmware older than 1.8.2 or different between hubs, and compares the SDK, the RC app, and the hub firmware with the season pack's minimum versions when the pack names any. **Update with REV Hardware Client 2** shows the steps and starts REV Hardware Client 2, or opens REV's download page when it is not installed. The **Hub health** widget and the Setup step of **Drive Tuning** show the same firmware note and button.
- **Hardware** page: a new **Wiring hints** card suggests port changes from the configuration: dead-wheel encoders on motor port 1 or 2, servos sharing a power pair, devices on I2C bus 0 with the IMU, a color and a distance sensor on one bus, and two devices on one port. It is marked as not yet hub-tested.
- **Hardware** page: a new **Robot check** card tests the IMU sign and drift, switches, distance sensors, and color sensors by hand while the **Kinetic Device Tester** runs. It only reads sensors and moves nothing. **Save to Test Day** adds the report to the checklist's Robot check step. It is marked as not yet hub-tested.
- Robot library: the Device Tester takes `hwSet` `watch` to read up to 4 sensors at most 10 times a second, published as `Tester/Sensor/<name>/<field>`. The simulator has a synthetic IMU, touch sensor, and distance sensor for it.
- Docs: the **Hardware** guide explains the match-safe over-current check: your own code can read a motor's over-current flag, which should cost no extra hub command with `AUTO` or `MANUAL` bulk caching (not yet hub-tested). The amps read still costs its own hub command in every mode.
- Robot library: **One-person drive tests** follow the solo rules on the robot: the team's output cap (`Kinetic.tuning.maxPower`, 0.6 by default) caps every power, a stall or a frozen localizer stops the run, the robot stops past 18 in or 90° from its start, X, B, or BACK on either gamepad stops it, and after a result A keeps it, X runs it again, and B or BACK discards it.

## 1.9.2

- **Fit to window** now scales every layout, the default tabs included, up or down to fill the dashboard, centered, with no scrolling and no smallest size. Cards never move to fit: opening the side panel makes the whole layout smaller. Turn it off in **Settings > Appearance** for the grid at its own size, which scrolls.
- **Show grid** is off unless you turn it on, except while you build a new layout (**File > New layout…** or **Clear layout…**), where the faint grid shows until you first lock it. Your own choice in **View > Show grid** or **Settings > Appearance** always wins and is kept; **Settings > Appearance > Automatic** goes back to the default.
- **File > New layout…** (Ctrl+N) starts a blank layout with one empty tab, under a name you choose. Your current layout is saved and stays in **Settings > Layouts**.
- **Charts** (Graph, Trajectory, and Shot table) stay sharp at every **Fit to window** scale.
- **Selected cards**: **Duplicate**, **Copy**, and **Remove** now sit at the right end of the tab strip instead of floating over the bottom row of cards.
- **Default tabs**: redrawn on one grid for a 1920 × 1080 screen, with fewer, larger cards (36 instead of 42) that keep their place from tab to tab. **Autonomous** and **TeleOp** have no OpMode card (the connection bar shows the OpMode and **Stop**), **Readouts** has no Status row (**Robot status** shows it), **Testing** shows at most two mechanism graphs, and **Tuning** uses one arrangement for every robot. A layout of the older default tabs gets a one-time **New default tabs** note.
- **Practice Match** runs like a match on the field. **Set up match** opens an untimed Setup with a short checklist (robot placed, Auto OpMode chosen and INIT pressed, which ticks by itself when the robot reports INIT, and drivers behind the line). **Ready** plays a spoken 3-2-1, and the clock starts on "Go". **Abort** works in every phase. **Follow the robot** is now off by default; turned on, the robot's Autonomous START starts the clock, as before.
- **Practice Match**: Kinetic leaves INIT and START to the drivers and sends only STOP, through the connection bar's STOP: to an Autonomous OpMode still running when AUTO ends, and to the OpMode running at 0:00. The event list and the recording mark early or late Autonomous and TeleOp STARTs (with the offset in seconds), an OpMode running or the robot moving during the transition, and an OpMode still running after 0:00. Competition mode sends nothing and reads nothing; the clock and its sounds still work.
- **Practice Match**: **Sounds** replace the tones and are on by default for practice matches, also on a laptop where Tones was off (its volume is kept). Kinetic's own sounds play at the field's moments (a charge, buzzers, bells, a whistle at the season's endgame cue, and spoken "Drivers, pick up your controllers" and 3-2-1 lines in your computer's offline voice, with tones when no voice is installed), every one also written on screen. **Sound files** lets you use your own file for any moment (desktop app; copied into Kinetic's data folder on this laptop). All timing comes from the season rules; with **None** there is no transition and no "Drivers" line.
- **Match timer** widget in practice mode shows the same Setup, 3-2-1, and spoken lines as the Practice Match page.

## 1.9.1

- **Dashboard**: locking the layout now gives a clean driving view. Cards hide their gear, **⋯**, **×**, and **Found automatically** icon; the tab strip hides its menu buttons and **+**, and tabs cannot be renamed, moved, or deleted; setup buttons such as **Choose topic**, **Show me how**, and **What's missing?** hide; empty cards show only their icon and title. Values and the buttons that act on the robot stay. Right-click a card for its menu.
- **Dashboard**: the **Edit** menu's **Paste widgets**, **Cards for this robot…**, **New tab…**, **Clear this tab…**, and **Clear layout…** are disabled while the layout is locked.
- **Field** card: a **Tools** setting (**Always**, **While unlocked**, or **Off**), and **Text readout** and **Pose box** switches. The default tabs keep their tools; a new Field card shows them only while the layout is unlocked. The overlay layers are in the settings too.
- **Battery**: one **Battery** card on every default tab, TeleOp included: the volts over a bar with a scale, plus the last 5 minutes as a trend when the card is tall enough. A layout of the older default tabs gets a one-time **New default tabs** note about it. The **Voltage view** stays in the gallery.
- **Readouts**: each row has a **Look**, **Beside the label** or **Under the label** (centered, for a long status line). Words and yes or no values no longer use the fixed-width font.
- **Fit to window** (**Settings > Appearance**, on by default): a layout from the robot or a file that is larger than the window is drawn smaller, text included, so it looks as designed. It never enlarges, and below three quarters of full size the grid scrolls.
- **Dashboard**: card titles are centered, and the title-bar buttons appear over the end of the title on hover. Cards use three text sizes, and big numbers snap to a few sizes so similar cards match.
- **Dashboard**: a tab's **×** became a menu button; **Delete tab…** is in the tab's menu. A tab's tag (such as TeleOp) is left out when the tab's name already says it.
- **Dashboard**: opening a layout from the robot or a file closes the side panel. The **Cards for this robot** and **New default tabs** notes and the getting-started tip wait until you change such a layout, and **Edit > Cards for this robot…** asks for the robot's cards any time.
- The status bar no longer repeats the robot name, OpMode, latency, and battery; the connection bar shows them.
- Shorter hints on empty cards.
- One set of words for where a value goes, in the same order everywhere: **Try (live)**, **Keep on robot**, and **Write to code**. They replace **Send live**, **Save on robot**, and **Save to robot** on the **Shot table**, the tuners, the **Shooter** page, and the **Tunables** page. Only the words changed.
- **PID tuner** and **Flywheel tuner**: **Remember** is now **Add to tried sets**. **Shot table**: **Setup** is now **Hardware**.
- **Field** and **Odometry** cards: one name, **Zero here**, for setting the reference point (the Odometry card said **Reset here**), and it asks first when it would replace a reference point. It never changes the robot's pose.
- **Graph** card and **Live log**: **Pause** is now **Freeze**, and **Unfreeze** goes back to live. The robot keeps running.
- **Dashboard**: while **Auto tabs** is paused, **Resume** beside it turns automatic tabs back on at once.
- **OpMode control** card: on a narrow card the state keeps its word instead of a bare round mark. **Chooser group**: the round mark beside each chooser is gone; the choice it shows is always the robot's.
- **Hardware** page: one **Live readings** switch for every device, with its rate menu and its cost (**Adds to the robot's loop time**). The **Hubs** card and the **Hub health** widget keep one switch, **Live hub readings**, for the hubs only. The **Turn on at 2 Hz** and **Set 5 Hz** buttons are gone.

## 1.9.0

- **Drive Tuning**, **Mechanisms**, and the Test Day **Mechanism checks** card start tests with one click, so one person can run them. A countdown comes before any test that moves (3 s, or 10 s for a hands-on test). A run view shows the test while it runs, and any key, a click, **STOP**, or gamepad **X** stops it. **Practice stop** asks you to try stopping once per app session. When the robot refuses a test, the card says **Not started** and gives the reason. **Run options** on each test card set the countdown and the optional gamepad remote (**LB** and **RB** start a test). See "Starting and stopping a test" in the Tuning guide.
- **Vision** and **Shooter** tools for one person: timed starts with a countdown, key or click stops, and a compact **Shot session** table that marks each shot Made or Missed.
- **Measure automatically** (Mechanisms, Tune step): one-click starts with a countdown, a pause before it arms, the reason when the robot refuses a run, and one **STOP**.
- Robot link: Kinetic stays in a steady reconnecting state while it tries to reach the robot, and shows a **Connecting to the robot** screen with a loading animation instead of flicker. **STOP** is reachable from every run view.
- New Kinetic logo: the app icon, title bar, About, README, and loading states, with a connecting animation.
- **Vision** page: the **Fusion** card shows how odometry and camera readings combine for each pose estimator, the **Tools** card adds an **Accuracy test** and a **Tag map** editor, and a **Color tuner** helps with color-threshold vision code. The **Field** widget can draw the fused pose trace. Recordings can include camera video (**Record camera video**, off by default). Robot library: `KineticPoseEstimator` fuses odometry and vision, and the tunable editor handles fixed-length arrays and OpenCV `Scalar` and `Rect` values.
- **Drive Tuning**: the Pedro Pathing 3 heading kP uses Pedro's current heading constant (it was about 2.3 times too high).
- Robot library: a test guard (`KineticTestGuard`) for tuning tests. Tests are capped at output 0.6 by default, and `Kinetic.tuning.maxPower` sets your own cap. **Max speed** is exempt from the default cap but not from a cap you set. Competition mode refuses tests. The robot-side guard is not yet tested on a Control Hub.

## 1.8.3

- **Field** widget: the robot's size from `Kinetic.setRobotSize` or `Kinetic.setRobotExtents` is known before the robot code sends any pose, for example in an OpMode that sends a pose only after the camera sees a tag, and is used for any pose topic that carries no size of its own (also in the **Shooter** page's **Shot session**). Robot library: the size is also published on its own as `Kinetic/RobotSize` (role `robotSize`), only when it changes and not in competition mode. A pose topic's size still wins.
- **Hardware** page and **Hub health** widget: with no OpMode in INIT or running, **Bulk reads** says "Set by the OpMode" instead of warning that it is OFF. Each OpMode sets its own mode, and the SDK sets OFF until one does. The warning shows only while an OpMode is in INIT or running.
- **Hardware** page: the **Hubs** card says how each hub is connected: "Built into the Control Hub" for the Control Hub's own hub, "Through Control Hub (RS485)" for an Expansion Hub on RS485, and the serial for a hub on USB, instead of "Serial (embedded)" for both. Robots with an older Kinetic library show the same.
- **Hardware** page: the device list no longer shows the SDK's "Control Hub Portal" entry, and its **Connection** column says where each device is: the hub with its port or I2C bus ("Control Hub, I2C bus 1") for motors, servos, sensors, the IMU, and odometry computers, "USB (network)" with its address for a Limelight 3A (it plugs into a USB port and acts as a network adapter there), and "USB" for a webcam. Point at a cell to see the SDK's own text. Robot library: the device list sends each device's hub, I2C bus, and USB, USB network, or Ethernet link.
- **Dashboard**: a widget title that does not fit its card wraps to a second line in the title bar instead of ending in an ellipsis. Only a title longer than two lines still ends in one, and the full title is always in its tooltip. A widget inside a **List layout** keeps its shorter title bar, so its title stays on one line and ends in an ellipsis.
- **Hubs** card and **Hub health** widget: live hub readings no longer stay empty for a whole session when the request for them failed or was dropped while Kinetic's window was hidden. Kinetic sends the request again when the window shows, and retries a failed request a few seconds later.

## 1.8.2

- **Settings > Network**: a new **Connect over** choice (Automatic, Wi-Fi, or USB cable) lets Kinetic reach the robot through a USB cable (with adb) while the laptop stays on another Wi-Fi network. Automatic uses USB when exactly one Control Hub is plugged in. The connection, robot web apps, the Limelight, cameras, robot logs, code downloads, and the Road Runner and Pedro Pathing tuning tools all work over the cable, and Kinetic reconnects by itself after you unplug and plug the cable back in. The connection bar and status bar say USB, and a **Laptop adapters** row shows which network adapter reaches the robot (for a second Wi-Fi adapter on the robot network). Kinetic only sets up and removes its own adb port forwards and sends the robot no other adb commands. As before, no USB cable is allowed during matches.
- Robot library: `Kinetic.targetPose(x, y, heading)` publishes the pose the robot is driving to, drawn on the **Field** as a dashed outline labeled Target. `Kinetic.setRobotExtents(front, rear, left, right)` describes a robot that turns about a point that is not the center of its box: the **Field** draws the box off-center, with the dot and heading arrow at the turning point. Settings > Project can set the same per-side distances.
- **Wheel vectors**: when the robot sends each wheel's commanded power but no wheel speed, the card draws the commanded power, labeled "Commanded power", and switches back to speed when speed arrives.
- **Vision** page: the **MegaTag** card says why it is empty when the robot sends no camera pose, with **Show me how**. Switching the Limelight pipeline while an OpMode runs asks first, and Kinetic restores the earlier pipeline when you leave the page or the OpMode stops (you can turn the restore off).
- **Mechanisms**: before you save a flywheel or roller, the **Save** step checks your project's code (and the run mode reading) for the hub's own velocity control on its motors. If it finds any, a warning lists each place with its file and line, and you can save the values for the hub's PIDF as a constants class, or save the Kinetic class after you confirm you will turn the hub's velocity control off.
- Simulator: the demo robot now uses generic names (Driver TeleOp, Route Chooser Auto, Flywheel Tuner, Hardware Check, and so on), generic route ids, device names, and measurements, and its tunables are under `DemoConstants`. Values saved under the old names no longer apply. To reseed the demo autos and tunables, stop the simulator, delete `robot/sim/data/autos` and `robot/sim/data/tunables.json`, and start it again.
- **Shooter** page: the **Quick-run OpModes** default to the first OpMode whose name fits (a shooter or flywheel tuner, and a vision or Limelight check). A name you chose before is kept.
- **Shooter** page: the shooter model's launch angle (60°) and exit height (12 in), and the defaults of the **Flywheel tuner** (an at-speed band of 5% or at least 25 ticks/s, step B at 1150 ticks/s) and the **Trajectory** panel (36 in at 1150 ticks/s), are placeholders. Replace them with your own measurements. A card you changed before keeps all the values it saved then, including the old defaults; type your own numbers into those fields.
- **Shooter** page: the **Shot session** measures the flywheel dip with the **Flywheel tuner**'s at-speed band (5% or at least 25 ticks/s by default) instead of a fixed band of 6% or at least 20 ticks/s.

## 1.8.1

- **Hardware** page: on a real Control Hub, the configured devices and the hub readings now show as soon as the robot starts. Before, the list stayed empty until an OpMode's INIT, because the robot library read it before the Robot Controller had loaded the active configuration. The library now reads the list again whenever the configuration loads or changes (checked once a second, never in your OpMode's loop, and with no hub reads in competition mode).
- **Drive Tuning**: picking another drive library asks first when it would clear finished results or the apply log that **Revert** needs.
- **Mechanisms**: the Mechanism dial shows the same status as the **Mechanism view** card (At target, Moving, Idle, or No new values for 12 s) on the same range (the soft limits when the topic sets no minimum and maximum). The spin-down fit, the test names, and the view's fit are fixed too.
- **Test Day**: a finished mechanism checks run fills the "passed" and "failed" blanks of its step in the open checklist. Values you typed are kept.
- **Logs & Recordings**: the Model check no longer counts idle time between OpMode runs as Wi-Fi gaps.
- **Vision**: long MegaTag topic names wrap instead of running off the card.

## 1.8.0

Ecosystem adapters and interop

- Connect the libraries your robot already uses. FTC Dashboard, Road Runner, Pedro Pathing, Panels, FTCLib, SolversLib, and NextFTC each have an adapter that sends their values to Kinetic, and a new guide, "Connecting other libraries" (in the Integrations guide), covers them all.
- **Field** widget: it draws FTC Dashboard's field drawings (with fills, line widths, dashes, and text sizes), a target pose from Road Runner or Pedro Pathing as a dashed outline with a Target legend entry, and a pose error readout. Kinetic's own field overlay also shows in FTC Dashboard, with a switch for each overlay.
- **Tunables**: Kinetic finds the constants in PARAMS-style objects (up to three levels deep), `Kinetic.tunableField` adds one field at a time, and `Kinetic.tunablesFromAnnotations()` adds every FTC Dashboard `@Config` class. Each tunable shows where it came from (Kinetic, FTC Dashboard `@Config`, or Panels `@Configurable`), and FTC Dashboard values say "Also editable in FTC Dashboard. The last change wins."
- FTCLib and SolversLib: motors, PID controllers, poses, and the command scheduler (**Commands/Running** and **Commands/Event**) show in Kinetic. Foreign commands from FTCLib, SolversLib, NextFTC 1, and Pedro Pathing Ivy can run in Auto Builder autos, with a library badge next to each one.
- Panels: `KineticPanels.configurables()` lists every `@Configurable` field in **Tunables**, and plain "name: number" telemetry lines become graphable **Telemetry/** topics.
- **Drive Station**: an Autonomous that queues a TeleOp shows "then TeleOp: <name>".
- **Logs & Recordings**: export a recording as a WPILOG file, and open WPILOG files.
- Write to code works with Kotlin (`.kt`) constants files and FTCLib patterns in **Tunables**, **Drive Tuning**, and **Mechanisms**, with the same preview, backup, and safety checks as Java.
- Simulator: `--interop-demo` adds stand-ins for other libraries, `--physics-flywheel` loads the flywheel with game pieces so a burst shows real speed dips, and `--headless` with `--speed max` runs on simulated time, so the same `--seed` gives the same output.

Vision tools

- **Vision**, a new page in the Tune section (listed when the robot has a camera or vision topics): the **Limelight** card shows temperature, CPU, fps, and pipeline, and lists pipelines with a practice-only **Switch**. A **MegaTag** card compares the MegaTag 1, MegaTag 2, odometry, and fused poses, and the **Cameras**, **Detections**, and **Health** cards show stream rates with a data-rate warning, a row for each tag, and capture health.
- **Camera** widget: overlays for AprilTag outlines with ids, color-blob boxes, and a region of interest, each switched on or off in the camera settings. They hide when the detections go stale, and their labels stay clear of the tx/ty readout.
- Robot library: the AprilTag and Limelight adapters publish each tag's position, rotation, and decision margin, the other MegaTag pose, pose standard deviations, the pipeline, and capture age. `Kinetic.colorBlobs` publishes color blob boxes.
- A Limelight proxy on the robot (`/limelight/api/...`) gives the app the Limelight's status, results, pipelines, and snapshots, with firm time limits, and it is off in competition mode.
- Simulator: `--sim-camera` adds a camera with AprilTag detections, a fake Limelight, and `--tag-layout <file>` to place a season's tags.
- A new Vision guide covers the rules, a Limelight 3A or a webcam, stream bandwidth, MegaTag 1 and 2, AprilTag frames, camera pose, calibration, exposure, and competition mode.

Mechanisms

- **Measure automatically**, in the Tune step: three runs with verdicts, a hold probe, and **Use these values**, plus **Export CSV** and **Export for SysId** (a WPILOG for WPILib's SysId app).
- Flywheel: **Flywheel tools** show burst results (time to speed, time to the first shot, dip and recovery for each piece, and shots per second), shot-detection calibration, **Counted versus fed**, and a hub PIDF starting point. The speed-up and spin-down runs fit kV, kA, and a starting kP, and the new **Zero-power FLOAT** and **Counted versus fed** checks run for flywheels.
- Turret wrap, velocity ramp, bang-bang, and an at-speed band in mechanism control, and a **Mechanism view** card on the Dashboard and in the Calibrate step that draws each mechanism with its target, error, and soft limits.
- The Save step's "Values only, in your library's form" card shows which SolversLib or FTCLib argument gets which gain, in volts or motor power, and writes the numbers into your file with a preview and a backup.
- **Logs & Recordings**: **Model check** replays recorded volts through each mechanism's measured model, **Analyze step** and **Compare runs** study a step response, and gain changes, test starts, and `Kinetic.mark("label")` calls appear as labeled marks on tuning graphs and in recordings.
- Tuner widgets keep step stats with each remembered gain set, and the Flywheel tuner shows the RMS error and **Suggest kV and kA**.
- **Test Day**: a **Mechanism checks** card runs the self-test suite and adds the report to the evidence, and a **Mechanism bring-up** starter checklist.
- **Shooter**: the shot table shows hit rates for each row, a warning when the battery varies a lot, and an optional fit line, and **Shot log by distance** turns a distance with enough scoring shots into a table row.

Drive Tuning

- Pedro Pathing 2.x is a profile you can pick: it measures the PIDF loops, predictive braking, centripetal scaling, top speed, and zero-power accelerations.
- Road Runner 1.0: import the forward, lateral, and angular ramp files (from the robot or a file), see every fit on one screen, and send the values to Apply. Feedback tuning is a run that applies the gains live.
- For Pedro Pathing 3, **Run tests** offers the Pedro AutoTune bridge in the desktop app, with step cards, typed inputs, and a **STOP** button.
- **Confirm and try it** picks a validation path from your own follower's shapes, with before and after numbers, and a **Your follower** card on Setup suggests the follower to use.
- Feedback tuning keeps a gain history of every trial, any set can be restored, and an optional, bounded refine proposes one gain change per run.
- **Wheel vectors**, a new Dashboard widget: each wheel's command next to its measured velocity, flagging a wheel that turns against its command.

Docs

- The Mechanisms, Drive Tuning, Logs, Widgets, Auto Builder, Drive Station, Autos & Field, Troubleshooting, and Robot API guides cover all of the above, and a new guide turns common FTC sample code into Kinetic's mechanism control.
- Copy fixes: "Device Tester" everywhere, and the Device Tester's Driver Station telemetry names the **Hardware** page.

Fixed

- Exported route sheets (PNG export from the **Auto Builder**, the **Autos & Field** page, and the **Field** widget) now show the project's no-go areas, hatched and named as on screen, with a **No-go area** entry in the legend. Auto Builder exports have a **Show no-go areas** switch, on by default, and Field widget exports follow the widget's own setting.
- The **Field** widget's vision ghost now fades by the camera's capture age when the robot code tags that topic with the `visionCaptureAge` role. The `<camera>/captureAgeMs` name still works.
- On 4K screens, **Auto Builder** timeline step names that do not fit their block are hidden instead of cut off, and the value axis of **Logs & Recordings** charts is as wide as its numbers, so labels such as 12.445 are no longer cut off.
- The **Shooter** tuner graph no longer overflows its card when the RMS line appears, and the **Readouts** card footer is no longer cut off while the Dashboard repacks it.
- Registered constants classes now include their public static object fields, so a constant inside a PARAMS-style object shows in **Tunables** (a change from 1.7.0).

Not yet tested on a robot

- The Pedro AutoTune bridge, Road Runner 1.0 feedback tuning, and following paths with your own follower.
- The Road Runner `/tuning` fetch (its port and route).
- Panels and `KineticNextFtc` on a Control Hub, and `Kinetic.tunablesFromAnnotations()`.
- A webcam image through the robot (the stream bridge is not in this release), and the Limelight's real result keys.
- NextFTC v2 forms for the path C values.
- **Export for SysId** has not been opened in SysId yet.

## 1.7.0

- **Code Editor**, a new page: it edits your robot code inside Kinetic. Java gets suggestions as you type (with their imports), snippets for a whole TeleOp or Autonomous OpMode, live checks for common FTC mistakes, and **Check** (Ctrl+F9), which compiles TeamCode with the real compiler and lists the errors in **Problems**. It also searches the whole project, shows Markdown side by side with the document (and exports it as a PDF), and views images.
- **Code & Deploy**: the **Project** card has tabs for **Overview**, **History**, **Folder**, **GitHub**, and **Robot**. **History** switches branches, tests an older commit (build and deploy it, then go back), undoes a commit with a new commit, starts a branch, and puts uncommitted changes aside and brings them back. Build, Deploy, and Commit are tabs of one **Build & Deploy** card, and the console and step list are in the **Output** card.
- Fixed: in **Help** and the Markdown preview, a link to a program or script (for example a `.bat` or `.js` file in a cloned repository) shows the file in its folder instead of running it, and a doc can no longer load files from a network share or run script.
- **Kinetic for Mac**: every release now has a Mac version next to the Windows installer, **Kinetic-x.y.z-mac.dmg**, one app for both Apple Silicon and Intel Macs. Open the DMG and drag Kinetic onto **Applications**. It is not signed by Apple yet, so macOS asks you to allow it the first time you open it ("Install on a Mac" in Getting started shows how).
- Safer by default: the installed app now runs only its own scripts, and Markdown in **Help**, the Code Editor preview, and READMEs is cleaned before it is shown, so a document cannot run code or load files from other places.
- Fixed: on **Autos & Field**, the **Odometry distance check** card's "Waiting for the robot" message no longer spills out of the card when no robot is connected.

## 1.6.0

- **Mechanisms**, a new page: it sets up, checks, and tunes one lift, arm, turret, flywheel, roller, or servo at a time. It measures where the ends are, confirms every motor and encoder turns the right way, finds starting gains with short robot tests, lets you tune them live, and writes one Java class into your code after you preview it. Tests run only with the hold-to-run button, and **STOP** is always on screen. It works with the simulator's `--profile mechanisms` too.
- **Kinetic Mechanism Tuning**, a new robot OpMode: the Mechanisms page's tests run while it is in INIT or running (**INIT Mechanism Tuning** starts it). It knows no device names and puts every motor back the way it found it.
- **Practice Match**, a new page: a match clock (AUTO, the transition, and TELEOP, with tones if you want them), a scoring panel built from your season rules, a live total with ranking point progress, and an event list with **Undo** and notes. After the match, **Review** the points at rest. **Save to log** keeps the match on this laptop, **Save to project** writes it as Markdown, and you can export a match as Markdown, CSV, or JSON, or a whole day as Markdown or CSV. **Follow the robot** starts the match when your Autonomous OpMode starts.
- Replay: a recorded practice match shows its marks (the match start, each phase, timer cues, and shots) and shaded **Match phases** bands for AUTO, the transition, and TELEOP, with the phase written in each band. The Dashboard **Match timer** has a **Practice match** mode.
- **Season rules**: the new setting in **Settings > Project** picks a season pack, the game's match periods, timer cues, scoring, ranking points, and fouls as data. The **BIOBUZZ 2026-27** pack comes with Kinetic, and you can import the pack for another season, so Kinetic works for any FTC season. The Match timer, Drive Station, Autos & Field, Auto Builder, the shot log, and Practice Match all read it.
- Shot log: each shot now also records the robot's pose (x, y, and heading), the battery volts, and whether the shot was legal (the launch-area check from the season rules), with the practice match and its phase. These are new columns in the CSV and new text in the Markdown export, and **Add a row per launch** follows your robot's launch count.
- **Test Day**: new **Mechanisms** and **Practice Match** buttons in the toolbar, and the starter checklist has a practice match step, which attaches the saved match's summary to that step.
- Fixed: a starter checklist that is not saved as a file stays open when you go to Drive Tuning, Mechanisms, or Practice Match from the Test Day toolbar and come back (until the app closes). Once you choose a project folder, Test Day opens that project's checklist, or saves this one as `docs/TEST_DAY.md` with your results when the project has none.
- Robot library: mechanism control for the new page (`Kinetic.mechanismControl`, with motion profiles and gains in volts) and `Kinetic.gains`, the seven live gains the Mechanisms page edits. See "Mechanism control" in the robot API guide.
- Robot library: game count roles, `heldCount`, `launchCount`, and `scoreCount`. Practice Match uses them for the pieces your robot holds, tip assist, and scoring chips to confirm, and the shot log uses `launchCount`.
- Robot library: use **Update Kinetic in this project** (in **Settings > About**, or on the **Robot library** notice after the app updates), then build and deploy.

## 1.5.1

1.5.1 is the first published 1.5 release (1.5.0 stopped in its installer build on a robot library test that cannot run on Windows), so these notes cover everything new since 1.4.0.

- Robot health: the **Hardware** page has new **Hubs**, **Link and power**, and **Loop time** cards. They show each hub's voltage, current, temperature, firmware, and bulk-read mode, flag a possible brownout or a hub that stops responding, and list the SDK's hub warnings. **Hub LED codes** explains the hub's lights and limits, and the new **Hub health** widget puts the same data on a dashboard tab.
- Faults: a fault chip in the status bar and a **Hub warning** notice tell you when something goes wrong, even on another page.
- **Device tester**: a **Current limit** (0.1 to 15 A) and a guard that stops the test on a brownout, a stalled motor, or too much current. A banner says why it stopped; press **Clear** to run again.
- **Robot log**: search with **Only matching lines**, saved searches, level filters, and a picker for one OpMode run. Read the whole log or the robot's log files over Wi-Fi (**Wi-Fi: whole log**, **Wi-Fi: robot files**), or over a USB cable with no robot Wi-Fi (**USB: device files**), which is the way to review a match.
- **Recordings**: an **Events** list under the plot shows hub warnings, faults, and stopped tests at their times. Click one to zoom the plot there, or use **Show in robot log** to jump to the same moment in the robot log.
- **Drive Tuning**, a new page: it finds your drive library (Pedro Pathing 3, Road Runner 1.0, or the Kinetic follower), runs each drive test with the robot's **Kinetic Drive Tuning** OpMode, shows the measured values, and writes them into your code after you preview the change (Kinetic keeps a backup copy). **Measure only** works with any library and writes nothing. Pedro Pathing's follower gains and braking coefficients are written to your code only: build and deploy to try them.
- Robot port: if another program already uses port 5810 on the robot, Kinetic moves to 5812 and the app finds it. **Settings > Network > Robot server port** shows the port and why.
- **Robot Web Apps**: the **Running alongside** card lists the other tools in your robot code (for example FTC Dashboard, Panels, and NextFTC) and the ports they use. **Desktop tools** opens REV Hardware Client 2, or its download page when it is not installed.
- Themes: **Settings > Appearance > Theme** has nine presets, each a primary color (the title bars, the tab strip, and the window tint) with a matching accent (links, focus rings, selections, and primary buttons). Iris (the Kinetic purple) stays the default and looks the same as before.
- **Custom** themes: choose any primary and accent with a color picker (a saturation and brightness square, a hue strip, a hex box, and an eyedropper), with live contrast samples in Ink and Paper. Kinetic keeps text readable on any color and says when it adjusted one.
- "Theme" in Settings and the **View** menu is now **Mode** (Ink or Paper); **View > Theme colors…** opens the Theme card.
- Exported images follow the whole theme (backgrounds and accent), in Ink, Paper, and Print.
- A custom team color from an earlier version keeps working as a custom theme, and now also tints the backgrounds.
- Robot library: `Kinetic.loop()`, the hub and loop time topics, the Device Tester's guard, the robot log over Wi-Fi, the **Kinetic Drive Tuning** OpMode, and the port fallback. Use **Update Kinetic in this project** (in **Settings > About**, or on the **Robot library** notice after the app updates), then build and deploy.
- Robot library: with the hardware monitor on, every analog input's voltage is sent as `HW/<analog>/voltage` (in volts, at most 5 times a second, never in competition mode). The simulator does not publish analog inputs.
- Robot library: `Robot/LoopMs` has one writer at a time. If your code puts that topic itself, the library leaves it alone and takes it back about 3 s after your code stops, so the two values no longer take turns on the **Loop time** card.
- Fixed: live graphs keep their history. A sample that arrived a few milliseconds out of order used to clear the line, so a graph showed only its last second or so.
- Fixed: the recording viewer fits the window. A long topic list now scrolls instead of pushing the plot and the Events list far down the page.
- Robot health is new and not yet hub-tested on a real Control Hub at an event: treat the hub warnings as advice until your team has checked them on its robot.

## 1.4.0

- Kinetic has its own title bar. The **File**, **Edit**, **View**, **Robot**, and **Help** menus, **Settings**, and **Add widget** sit at the very top, next to the window buttons. Dragging and Snap Layouts work as before, and **Use the Windows title bar** (**Settings > Appearance > Window**) switches back.
- The Dashboard has more room: its old menu row is gone, and **Auto tabs**, **Lock layout**, **Saved**, and the side-panel button sit at the right end of the tab strip.
- New **Robot** menu: connect to the Control Hub, a phone, or the simulator; stop the OpMode; start or stop a recording; and open **Robot Web Apps** or the **Hardware and device check**.
- **Edit > Lock layout** shows an open or closed padlock, and **Edit > Clear layout…** empties every tab after you confirm (Ctrl+Z brings it back).
- Keyboard: Alt or F10 opens the menus, Ctrl+, opens Settings, F1 opens Help, F11 switches to full screen, and Ctrl+= / Ctrl+- / Ctrl+0 change the UI scale.
- New **Fit beside the Driver Station** setting: Kinetic fills the screen except for a strip on the right, left, or bottom that you keep for the FTC Driver Station (for example a mirrored Driver Hub).
- New setting **Always show a Send button on text inputs** (on by default). Turn it off and **Send** appears only while you have unsent text. Enter always sends.
- **Settings > Developer** can open the developer tools in the installed app.
- New default tabs: **Setup**, **Autonomous**, **TeleOp**, **Testing**, and **Tuning**, sized for your window. Each card finds its data by what it means (its role), so the tabs work for any robot. Your current tabs stay until you choose: **See them…** offers **Open as a new layout**, **Reset to defaults…**, or **Keep my tabs**, and **File > Open the default tabs as a new layout** opens them later.
- When a card has no data yet, it says why. **Show me how** gives the few lines of robot code that send that value, with **Copy** and a link to the guide. **What's missing?** lists every value the default tabs are still waiting for, each with its own **Show me how**.
- Six new widgets: **Robot status**, **Readouts**, **Robot inputs**, **Mechanisms**, **Robot speed**, and **Tunables**. The **Radial gauge** gains **Scale**, amber and red thresholds, and a **Target topic**.
- Widgets find your robot's data by its role, not by one team's topic names. A card found that way says **Found automatically**, and its settings show the **Data source**. A topic you pick yourself always wins.
- The flywheel tuner, shot table, and trajectory widgets pick your shooter mechanism automatically, and the new **Mechanism** setting can choose any other (for example an arm). The PID tuner uses the live gains your code sends with `Kinetic.pidf`.
- The vision card shows latency, reads tag IDs sent as numbers or text, and finds a camera with any name. The **Shooter & Vision** page can switch between cameras.
- The Field widget always follows your robot's odometry pose, even while an auto runs. The vision pose is a faded ghost that disappears after 1 second, and **Vision ghost** can turn it off.
- New **Competition mode** setting (**Settings > Network**). It keeps the laptop from connecting to the robot, as the FTC rules require during matches, and turned on while connected it also tells the robot to turn Kinetic off. The connection bar then says **Off: competition mode**.
- The **Tunables** page shows labels, units, ranges, and descriptions from `@KineticTunable`. It refuses values outside the range, shows **Locked while running** when a value can change only while no OpMode runs, and **Snapshot…** lists every value that differs from your code.
- Gauges and dials are easier to read: the needle no longer runs through the value, small dials keep their end labels, and gauges, dials, and bars take keyboard focus. Number bars and the voltage view have a new **Scale** setting (**Even** or **Nice numbers**), and battery bars now label 4, 6, 8, 10, and 12 V.
- Robot library: each pose or path can name its own field frame, and changing the field frame or robot size updates the Field widget right away.
- Robot library: the AprilTag adapter ignores tags with no place on the field when it computes the robot pose, and prefers the best detection (more tags first, then the closest tag).
- Robot library: two new roles, `gamePiece` and `loopTime`, for the default tabs' **Game piece** and **Loop time** cards.
- Robot library: a web page from another site can still read the robot's data, but only the Kinetic app can write or delete files on the robot.
- Robot library: odometry adapters (Pedro Pathing, Road Runner, Pinpoint, OTOS, and the others) now mark their field pose as odometry, so the Field widget follows it while an auto runs. The app also recognizes that pose from an older library.

## 1.3.0

- New **Controllers** page, in the left menu under **Robot**: test your controllers and label what each button does. Xbox, PlayStation, Logitech F310, Switch Pro, and generic diagrams light up as you press, with a **Press every button** checklist, a **Stick drift** check, and a **Range** check.
- Controllers: pick **This laptop** to test a controller plugged into the laptop, or **Robot** to see what the robot really gets from the Driver Station's controllers.
- Controllers: label each button with what it does (press, hold, toggle, combos such as LB + A, and INIT-only buttons). **Import from robot** copies the labels your robot code declares, **Suggest from tunables** guesses from your button tunables, and **Scan TeleOp source…** guesses from your TeleOp code. **Save to project…** shares them with your team in `controls.json` next to your code, for git.
- Controllers: **Export PNG** saves a printable controller sheet with your labels.
- Field widget and Autos & Field: **Export PNG** saves the field with a route and its numbered steps as an image to print or share, and **All routes…** saves every route at once. The Auto Builder has **Export \<auto\> as PNG…** and **Export all autos as PNG…** in its location menu (the first toolbar button).
- Your team number and name, in **Settings > Network**: the number shows as **Team 12345** in the status bar, and both go on exported images. Exports also use your team color.
- Drive Station: a **Test on Controllers** button under the laptop gamepad.
- Very light team colors now keep tab text and tinted backgrounds readable, and dialogs stay clear of notices so a notice never covers their buttons.
- Robot library: `Kinetic.controls("TeleOp").driver("rb", "Intake").hold()` declares what each button does, and the Controllers page shows it. `Kinetic.controls()` declares one set of labels for every OpMode without its own, so TeleOps that share a layout need only one call. The robot also sends its real gamepads to the Controllers page, but only while that page asks and never in competition mode.
- Simulator: `--demo-gamepad` (or the **Sim/Demo gamepad** toggle) shows moving controller input on the Controllers page with no controller plugged in.

## 1.2.0

- The **Auto Builder** is in the left menu now, under **Tune**, right after **Autos & Field**. Draw paths, build autos, and send them to the robot without a redeploy.
- Auto Builder: number fields have bigger − and + buttons, a click on or next to a step in the timeline selects it, and field labels such as LOAD and HIVE keep clear of tile numbers, marks, your path, its handles, and the robot.
- Auto Builder: **Project settings** shows the **Effective turning radius**, with a hint for your drivetrain.
- Field widget and Autos & Field page: a new **No-go areas** option shows your Auto Builder project's no-go areas, hatched, outlined, and named.
- The field draws your robot at the size from your Auto Builder project when the robot code does not send its size.
- Autos & Field: an **Auto Builder** button on the Planned route card.
- Hardware page: a text setting in your hardware names class that is not a device name, such as an AprilTag family, no longer shows as **Missing**.
- Robot library: motor and drivetrain readouts now work with FTCLib, SolversLib, and NextFTC motors. Kinetic reads power, velocity, and position through the wrapper or the SDK motor inside it, shows the leader (the first motor) of a motor group, and drives NextFTC motors with setThrottle.
- Simulator: the intake stops when the robot is full or its step ends, and scoring turns it off. The example no-go areas are now named "Blue half" and "Red half".

## 1.1.0

- Robot library: topics, groups, roles, and typed handles, so the app finds your values by what they are (a pose, a battery, a shooter speed) instead of by exact names. See "Roles" in the robot API guide.
- Robot library: helpers for odometry, vision, mechanisms, motors, drivetrains, PIDF gains, and tunable constants, plus adapters for Pedro Pathing, Road Runner, VisionPortal, and Limelight code you already have.
- Robot library: competition mode. Kinetic turns itself off on the robot during a match, so it follows the Competition Manual's rules on wireless and laptops (R704 and R904).
- Robot library: an auto runner for paths made in the Auto Builder (`com.kinetic.auto`), with named commands, keep-out areas, and a pathfinder. The Auto Builder page in the app arrives in the next release.
- App: notices (toasts) now stack in their own lane and never cover cards or buttons, the theme switch uses clear sun and moon icons, and checkboxes are easier to click.
- App: many layout fixes found by the new layout audit, so no text is cut off and nothing overlaps in either theme or at small window sizes.
- Cleanup: the app's source folders now have a clearer layout, the docs were checked for broken links and team-specific wording, and the license names the author.

## 1.0.0

- First release: the dashboard, Drive Station, Test Day, Hardware, Tunables, Shooter and Vision, Autos and Field, Code and Deploy, Robot web apps, Logs and replay, and Help pages, with the robot library (`com.kinetic`) and the laptop simulator.
- Windows installer with automatic updates from GitHub Releases.
