# Test Day

The **Test Day** page turns a Markdown checklist (for example your project's `docs/TEST_DAY.md`) into an interactive checklist next to the live robot. Results are saved as you go, survive restarts, and export as a Markdown report.

## Open a checklist

Kinetic opens `docs/TEST_DAY.md` (or `TEST-DAY.md`) of your project folder by itself. To use another file, click **Open…** or pick one under **Checklists in your project** (the project's Markdown files that have at least one `- [ ]` box).

No checklist yet? Click **Create a starter checklist**. Kinetic writes a generic `docs/TEST_DAY.md` into your project (it never overwrites one): battery, wiring, the configuration name, the hardware name check, driving (with a step that asks whether the drive was tuned with this battery set), two blanks for your mechanisms, autonomous, a [practice match](#practice-match), and wrap-up. With the robot connected, it names your real TeleOp and Autonomous OpModes, so those steps get INIT and START buttons; Kinetic's own tool OpModes (such as **Kinetic Device Tester**, **Kinetic Drive Tuning**, and **Kinetic Mechanism Tuning**) are never picked. Without a project folder it asks where to save. Or save something like this yourself and grow it over the season:

```markdown
## 1. Before power

- [ ] **1.1** Battery above 12.6 V. Battery: ____ V
- [ ] **1.2** Wires, wheels, and mechanisms checked by hand.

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

A good place to set up and tune each mechanism before test day is the [Mechanisms guide](mechanisms.md): it checks every motor direction and encoder and finds starting gains in one practice session. On test day, a mechanism step then only needs a retune with the game piece loaded.

## Work through it

1. Click a step (or press **J** / **K** to move). The selected step has a purple outline; the next open step has a **next** badge.
2. When a step names an OpMode in quotes or bold (for example **"Manual TeleOp"**), the step shows **INIT**, **START**, and **STOP** buttons for it.
3. When a step quotes a telemetry caption (for example "Heading / pitch / roll (deg)"), the selected step shows its **live value**.
4. Click **Capture values** to save the matching telemetry (or the whole telemetry screen) inside the step, with the time.
5. Mark the result: **P** pass, **F** fail, **S** skip, **U** undo. After a pass or skip, the next open step is selected.
6. Click **Add a note** for anything worth writing down.

The right-hand panel always shows the robot connection, battery voltage, the active OpMode with **START** and **STOP**, and the full telemetry. On narrow windows it moves above the list.

**Drive Tuning** (next to **Open a checklist…** before a checklist is open, and in the toolbar after) opens the [Drive Tuning](drive-tuning.md) page, for when a step finds the drive needs tuning.

## Practice Match

**Practice Match** in the toolbar opens the [Practice Match](practice-match.md) page, to run a full match with your season rules: the clock, the score sheet, and the practice log.

When the checklist has a step that names a practice match (the starter has "Run a full practice match on the Practice Match page. Total: ____ points"), the button opens the page for that step. The page says which step opened it and has **Back to Test Day**. When you save the match to the practice log, its summary (the match, the mode and alliance, the AUTO, TELEOP, and foul points, the ranking points, the season pack, the recording, and your notes) is attached to the step as a capture, so it lands in the exported report. Fill in the total and mark the step as you would any other.

## Export the report

Click **Export report**. With a project folder chosen, the report goes to `docs/test-results/<date>-<checklist>.md`; otherwise Kinetic asks where to save it. The report has a summary table, every step with its result and time, your notes, the fill-in values (in bold), the captures, the battery voltage at the start and the end, and the commit that was on the robot.

Commit the report with your code so the whole team sees what was tested.

## Start over

**New session** clears every result of this checklist after asking. Export the report first if you need it.
