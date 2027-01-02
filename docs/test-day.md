# Test Day

The **Test Day** page turns a Markdown checklist (for example your project's `docs/TEST_DAY.md`) into an interactive checklist next to the live robot. Results are saved as you go, survive restarts, and export as a Markdown report. When the same checklist is open in two browser windows, each window shows and keeps what the other one saved. After an update, reload every open Kinetic tab: one that still has an older version does not show what the others saved.

## Open a checklist

Kinetic opens `docs/TEST_DAY.md` (or `TEST-DAY.md`) of your project folder by itself. To use another file, click **Open…** or pick one under **Checklists in your project** (the project's Markdown files that have at least one `- [ ]` box; each shows its file name, with its folder under it).

No checklist yet? Click **Create a starter checklist**. Kinetic writes a generic `docs/TEST_DAY.md` into your project (it never overwrites one): battery, wiring, knowing how to stop the robot (practice it once), the configuration name, the hardware name check, driving (with a step that asks whether the drive was tuned with this battery set), two blanks for your mechanisms, autonomous, a [practice match](#practice-match), and wrap-up. With the robot connected, it names your real TeleOp and Autonomous OpModes, so those steps get INIT and START buttons; Kinetic's own tool OpModes (such as **Kinetic Device Tester**, **Kinetic Drive Tuning**, and **Kinetic Mechanism Tuning**) are never picked. Without a project folder it asks where to save. In a web browser, the starter opens unsaved and exports as a report; the desktop app keeps it in `docs/TEST_DAY.md` in your project. The **Starter checklists** group also has a [mechanism bring-up](#mechanism-bring-up) checklist and a [pre-match self-check](#pre-match-self-check); each button goes away once the project's `docs/` folder has its file. Or save something like this yourself and grow it over the season:

```markdown
## 1. Before power

- [ ] **1.1** Battery above 12.6 V. Battery: ____ V
- [ ] **1.2** Wires, wheels, and mechanisms checked by hand.
- [ ] **1.3** The robot is on blocks, and everyone knows how to stop it.

## 2. On the robot

- [ ] **2.1** The Hardware page shows every expected name present.
- [ ] **2.2** INIT and START "My TeleOp"; every motor turns the right way.
    You should see: the robot drives forward when the left stick is pushed forward.
    If not: check the motor direction in the code.
- [ ] **2.3** Run the autonomous OpMode from its start pose. It ended ____ in from the planned spot.
```

Any Markdown works:

| In the Markdown | On the page |
|---|---|
| `## Section` and `### Subsection` headings | Collapsible sections with a done count (✓ when all passed, ✕ when one failed). |
| `- [ ] **2.1.1** Do this.` | A step with **Pass** (✓), **Fail** (✕), and **Skip** (–) buttons. The bold number becomes the step number. |
| Indented lines after a step (`You should see: …`, `If not: …`) | The step's details; "You should see" lines stand out, "If not" lines are in italics. |
| Indented `> **STOP** …` lines | A warning box. When the step **fails**, it turns red and shakes so nobody misses it. |
| `____` | A fill-in box (for example, battery volts or a measured distance). |
| Paragraphs and tables | Shown as they are. |

A good place to set up and tune each mechanism before test day is the [Mechanisms guide](mechanisms.md): it checks every motor direction and encoder and finds starting gains in one practice session. On test day, a mechanism step then only needs a retune with the game piece loaded. For the checks themselves, see [Mechanism checks](#mechanism-checks) below.

### Checklists with the same name

In the desktop app, results belong to the file in its folder, so two robots with a `docs/TEST_DAY.md` each never share them. A web browser tells Kinetic only the name of a file, not its folder, and a checklist that is not saved as a file has only its title. When results are saved for that name, Kinetic therefore asks before it shows them:

- **Continue**, with the title of the checklist, opens those results. Choose it only for the same checklist of the same robot. Results from before an update are there, too.
- **Start a separate checklist** begins without results. The saved ones stay, and the new checklist gets a number, such as **TEST_DAY.md (2)**, beside its title. When the browser's storage is full, it gets a large random number, so that two robots never share one.
- **Delete** removes a saved checklist that you no longer need. It asks first when there are results. A checklist that is open in another window is stored again from there.
- **Cancel** opens nothing.

The question also comes when you open an edited file again in the browser: choose **Continue** to keep its results. A different file name for each robot, such as `TEST_DAY_PRACTICE_BOT.md`, avoids most of these questions.

## Work through it

1. Click a step (or press **J** / **K** to move). The selected step has a purple outline; the next open step has a **next** badge.
2. When a step names an OpMode in quotes or bold (for example **"Driver TeleOp"**), the step shows **INIT**, **START**, and **STOP** buttons for it. While another OpMode is on, the step says which one **INIT** ends. An Autonomous OpMode in INIT also gets [Start in 5 s](#start-in-5-s).
3. When a step quotes a telemetry caption (for example "IMU yaw / pitch / roll (deg)"), the selected step shows its **live value**.
4. Click **Capture values** to save the matching telemetry (or the whole telemetry screen) inside the step, with the time.
5. Mark the result: **P** pass, **F** fail, **S** skip, **U** undo. After a pass or skip, the next open step is selected and scrolled into view (the next one below, or else the first one left above). After a fail, the failed step stays selected so its fix-it note stays in view; **Next open step** moves on when you are ready. With the filter **Not done** or **Failed**, a step that you mark stays in the list until you click a filter again, and the keys work only on the steps that show. When you scrolled the selected step out of view, the first press of **P**, **F**, **S**, or **U** only brings it back, and the next press marks it.
6. Click **Add a note** for anything worth writing down.

The right-hand panel always shows the robot connection, battery voltage, the active OpMode with **START** and **STOP**, and the full telemetry. On narrow windows it moves above the list. When somebody initializes another OpMode elsewhere in place of yours, **START** is off until you click **Use** and its name in this panel or, on narrow windows, also at the lower edge of the window (see [OpMode Control](opmode-control.md)).

While the robot is not responding, or after the connection is lost, the page says how old the robot's values are, such as **Last values, 0:20 ago**, and shows them in gray (see [Kinetic does not connect](troubleshooting.md#kinetic-does-not-connect)). A capture made then says that its values are not live.

### Start in 5 s

For testing an autonomous alone, an Autonomous OpMode in INIT has **Start in 5 s** beside **START** on its step, and under **START** and **STOP** in the right-hand panel. It counts down 5 seconds with a tick each second and sends nothing to the robot until 0; any key, a click, or leaving the window cancels it. Then it sends **START**, and **STOP** when the season's Autonomous period ends. While it runs, any key, a click, **STOP**, leaving the window, or leaving the page stops the OpMode. If it does not stop, press **STOP** on the Driver Station. If that fails, turn off the robot's main power switch if you can reach it safely. Keep clear of a raised lift or arm: it can drop when the power goes off. The first time in each app session, the right-hand panel asks you to practice stopping once.

**Start in 5 s** needs a season pack (it uses the season's Autonomous period), and it is off in competition mode and while **Require holding the button** is on. **START** itself stays instant, and TeleOp OpModes have no **Start in 5 s**.

**Open Drive Tuning** (next to **Open a checklist…** before a checklist is open, and in the toolbar after) opens the [Drive Tuning](drive-tuning.md) page, for when a step finds the drive needs tuning.

## Mechanism bring-up

**Create a mechanism bring-up checklist** (next to **Create a starter checklist**, until the project has one) writes `docs/MECHANISM_BRING_UP.md`: before power, connect (with the active configuration's name), then one section for each mechanism set up in the project (a blank one when there are none), and a wrap-up. Each mechanism's section follows the order the [Mechanisms](mechanisms.md) page uses: its devices, its calibration (or its servo range), its directions, the mechanism checks, its tuning, and its saved gains. The steps use the mechanism's own name and type, and it works for any robot.

## Pre-match self-check

**Create a pre-match self-check** (in the **Starter checklists** group) writes `docs/PRE_MATCH_SELF_CHECK.md`: the checks to run in the minutes before a match. It never overwrites a file; if the project already has one, Kinetic opens it. Like the other starters it names no team, robot, OpMode, or device. You edit it and keep it with your code.

It has four sections:

1. **Kinetic checks**: the steps Kinetic can check from the live robot, one for each check in the table under [Step suggestions](#step-suggestions): the battery at rest, the software versions, the Robot Controller name, the active configuration, the device names, the hubs responding, the hub firmware (with a pointer to **Update with REV Hardware Client 2**), the hub voltages, hub warnings, bulk reads, faults this session, and the [Robot check](hardware.md#robot-check). The versions step names the SDK and the Robot Controller (RC) app.
2. **Driver Station**: steps only the Driver Station can answer, because Kinetic cannot see it: Self-Inspect shows no red or orange items, the 5 GHz channel (a blank to fill in), the signal at the far end of the field, the Robot Controller password is not the default, Self-Inspect shows **Yes** for **Matches DS Version**, and the Driver Hub is charged.
3. **Robot**: steps you check by looking: a camera on the USB 3.0 port, the grounding strap fitted, no bare connector within 10 mm of the frame, and the XT30 plugs tight on every hub.
4. **Last step**: **Kinetic competition mode is on**. The toolbar shows **Open competition mode** for a checklist that has this step: it opens the competition mode switch in **Settings** and its confirmation. Once competition mode is on, Kinetic disconnects from the robot by design, so make this the last thing you do.

## Step suggestions

A step can name Kinetic checks with indented comment lines, one for each check. The comment is invisible in other Markdown viewers:

```markdown
- [ ] **1.1** The battery reads 12.6 V or more at rest, with no OpMode running
  <!-- kinetic-check: battery-rest -->
```

While Kinetic is connected to a live robot, each such step shows a chip with what Kinetic found, for example **Kinetic suggests: Pass (12.71 V)**. Every chip has an icon and words:

| The chip says | Meaning | Accept |
|---|---|---|
| **Kinetic suggests: Pass** | The check passed. | Marks the step passed. |
| **Kinetic suggests: Warning** | Something is off but not wrong. | Marks the step failed, so you look at it. |
| **Kinetic suggests: Fail** | The check failed. | Marks the step failed. |
| **Kinetic cannot check this yet** | Kinetic has no reading. The chip says what is missing. | None. |
| **Kinetic found** | Information only. | None. |

Kinetic never marks a step by itself. **Accept** on a chip sets that step's result and saves the evidence as a capture (the first line is **Kinetic suggestion: Pass**, then what Kinetic read), so it lands in the exported report. **Accept all suggestions** in the toolbar does the same for every step that is not done yet and has a pass, warning, or fail suggestion. Accept shows only when the suggestion is not already the step's result. With no robot connected, while the robot is not responding, or in a replay, there are no chips.

A step with several checks shows the worst one, and an unknown check outranks a pass, so a step is never suggested as passed while one of its checks could not be read. Each check is listed under the chip. An id that Kinetic does not know is flagged, with a note to fix its line, and never dropped.

Some hub checks are unknown while **Hub readings** are off. **Read now** on the chip reads the hubs for 3 seconds and then puts hub readings back the way they were. It is not offered in competition mode or a replay.

| Check id | Pass | Warning or fail | Not known |
|---|---|---|---|
| `battery-rest` | 12.6 V or more with no OpMode running | Warning from 12.0 to 12.6 V; fail below 12.0 V, or with no 12 V battery reading | No reading, or an OpMode is running |
| `versions` | The SDK and RC app versions are known, and at or above the season pack's minimums when it names any | Warning when one is below a minimum | The robot did not report them |
| `rc-name` | The Robot Controller name is your team number followed by `-RC`; the number comes from **Settings > Network** | Warning when the name has your number in another form (check the format on Self-Inspect); fail when the number does not match | No team number in Settings, or no name reported |
| `config-name` | An active configuration is reported (its name is the evidence) | | None reported |
| `device-names` | Every expected name is in the configuration (see [Name check](hardware.md#name-check)) | Fail, naming the missing names | No expected names |
| `hubs-responding` | Every hub reports and none is not responding | Fail, naming the hub | Hub readings are off |
| `hub-firmware` | Every hub runs the same firmware, 1.8.2 or newer | Warning on older firmware or hubs that differ | Firmware not reported or not recognized |
| `hub-voltage-match` | The hub inputs are within 0.5 V of each other at rest | Warning, naming the lower hub | Fewer than two hubs with a reading, or an OpMode is running |
| `hub-warnings` | The SDK's hub warnings are empty | Warning, listing them | The robot does not send them |
| `bulk-caching` | Information only: each hub's mode | | No hub reported a mode |
| `no-faults` | No fault this session | Warning, listing the faults | |
| `robot-check` | The session's last [Robot check](hardware.md#robot-check) had no failure and nothing to try again | Warning when a test needs another try; fail when one failed, naming the tests | The Robot check has not run this session |

The check ids are the ones in this table. The self-check starter uses each of them once.

## Mechanism checks

The **Mechanism checks** card (shown when the robot lists **Kinetic Mechanism Tuning** or the project has a mechanism set up) runs the mechanism self-test suite from this page, so a test-day step can hold its result. It uses the setup kept in your project's `kinetic.project.json`, so open your project on the Mechanisms page first if the card says none is set up.

1. Pick the mechanism. With the robot connected and competition mode off, press **INIT Mechanism Tuning**, and check **Robot on blocks / mechanism free to move**. The tick is the Mechanisms page's, so it carries over both ways. The card has its own **STOP**, and **Esc** stops a test here too.
2. Press **Run the checks** and stand back: they start after a short countdown and take about 20 to 40 seconds. **To stop:** any key, a click, or **STOP**. If it does not stop, press **STOP** on the Driver Station. If that fails, turn off the robot's main power switch if you can reach it safely. Keep clear of a raised lift or arm: it can drop when the power goes off. A servo's check (**Run the check**) starts at once without moving anything, and reads the range you set in Calibrate.
3. The result lists each check as pass, warning, fail, or skipped, with its message. The suite is the one on the Mechanisms page's [Check step](mechanisms.md#check): run mode, encoder, directions, followers, soft limits, stall, and homing for a lift, arm, or turret; run mode, encoder, directions, followers, and stall for a roller; and, for a flywheel, also zero-power FLOAT (when it uses bang-bang control) and counted versus fed (after a burst from the Mechanisms page's [flywheel tools](mechanisms.md#flywheel-tools)).
4. Under **Add the report to step**, pick a checklist step (a step that says "mechanism checks", and that names the mechanism, is chosen for you) and press **Add to the step**. The step keeps the counts, each check's result and message, and the mechanism's final gains as a capture, so they land in the exported report.

The flywheel's other robot tests (the burst, the exercise, the two-target switch, and the max speed) and the coast-down are run from the Mechanisms page's Tune step, not from this card.

## Practice Match

**Practice Match** in the toolbar opens the [Practice Match](practice-match.md) page, to run a full match with your season rules: the clock, the score sheet, and the practice log.

When the checklist has a step that names a practice match (the starter has "Run a full practice match on the Practice Match page. Total: ____ points"), the button opens the page for that step. The page says which step opened it and has **Back to Test Day**. When you save the match to the practice log, its summary (the match, the mode and alliance, the AUTO, TELEOP, and foul points, the ranking points, the season pack, the recording, and your notes) is attached to the step as a capture, so it lands in the exported report. Fill in the total and mark the step as you would any other.

## Export the report

Click **Export report**. With a project folder chosen, the report goes to `docs/test-results/<date>-<checklist>.md`; otherwise Kinetic asks where to save it. The report has a summary table, every step with its result and time, your notes, the fill-in values (in bold), the captures, the battery voltage at the start and the end, and the commit that was on the robot.

Commit the report with your code so the whole team sees what was tested.

## Start over

**When you edit the checklist**, click **Reload**. Kinetic never deletes a result, note, fill-in value, or capture because the file changed:

| What changed | What happens |
|---|---|
| Only the numbers, or steps were added, removed, or moved under the same heading | Each step keeps its result. |
| A few letters or words of a step, its heading, or the heading it is under | The step keeps its notes and captures and is to do again. It says what changed and what its last result was. |
| The words around a fill-in blank, or the number of blanks | The step is to do again. Its blanks are empty, and it lists the values it had. |
| It is not clear which step a result belongs to, for example when one of two steps with the same words and the same indented lines is gone | The step is to do again without the old notes. The results are in **Results whose step is gone**. |
| Another step with the same words was added, removed, or moved, and one result is left for this step | The step keeps its notes and captures and is to do again. Check that they belong to it. |
| The step is gone, has other words, or is under a heading with another number (**Match 30** instead of **Match 12**) | Its result is in **Results whose step is gone**. |

**Results whose step is gone** is at the end of the page and of the report, and **without a step** at the top of the page takes you there. For each result, choose a step and click **Put on this step**, or click **Delete…**. Kinetic chooses a step for you only when its words, its heading, and its indented lines fit. Nothing that is on the step already is replaced, and the step has **Undo** until you change it or close Kinetic. When you restore the file, also after you copied a step and removed the copy, a result comes back to its step by itself, unless a step with the same or similar words got a newer result in the meantime. Then the step is to do again, and both results stay in sight.

Results from Kinetic 1.9.28 or older do not say which step they belong to, so they are all in that group. The same goes for results from 1.9.29 and 1.9.30 for steps with the same words, and for notes on steps that 1.9.31 or 1.9.32 marked to do again. Results from 1.9.28 or older show only the number that their step had.

When a checklist had steps with the same words and you edited it, Kinetic 1.9.29 to 1.9.32 could delete the result of one of them and show the result of the other in its place. Kinetic cannot see that afterwards, so check the steps with the same words after the update.

When Kinetic's storage is full, a line at the top of the page says that the last results are not saved. They stay on every page while Kinetic is open. Export the report before you close it. If you close Kinetic first, it asks, and **Cancel** keeps it open.

**New session** clears every result of this checklist after asking. Export the report first if you need it.
