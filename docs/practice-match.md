# Practice Match

The **Practice Match** page runs a practice match the way the field does: a match clock with AUTO, the transition, and TELEOP, a scoring panel built from your season rules, a live total with ranking point progress, a list of every change, and a practice log for the day. Use it to time and score your own runs, to compare one practice match with the next, and to keep a record for the team.

Everything on the page is a **practice estimate**. Official scores come from the referees, and the [Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual) and the official [Score Calculator](https://event-portal.firstinspires.org/ftc/2027/scoreCalculator) decide what counts. Kinetic links to them and never copies them.

Kinetic is a practice and pit tool. Do not run it during matches: see [Practice only](#practice-only).

## Open the page

- **Practice Match** in the left menu, under **Robot**, right after **Test Day**.
- **Practice Match** in the [Test Day](test-day.md#practice-match) toolbar. When the open checklist has a step that names a practice match, saving the match attaches its summary to that step.

## Season rules come first

The page takes the match periods, timer cues, scoring, ranking points, and fouls from the **season rules** chosen in **Settings > Project > Season rules** (see [Season rules](settings.md#season-rules)). Kinetic ships the **BIOBUZZ 2026-27** rules and picks them by itself during that season. To use another season, import its season pack (see [Season packs](seasons.md)).

With **None** chosen, the page is a plain match clock (AUTO 30 s and TELEOP 120 s, with no transition) and a note with **Open Season rules**. The practice log still shows the saved matches.

## The page at a glance

| Part | What it holds |
|---|---|
| **Clock** | Large field-style digits, the phase with its name, a bar with a tick at each period change and timer cue, **Start match** or **Abort match**, and the **Tones** switch with its volume. |
| **Match setup** | **Robots** (**Solo: our robot** or **Two robots**), **Alliance** (**Red** or **Blue**), any per-match choices the season has, the robot link chip, **Follow the robot**, and **Record this match**. |
| **Scoring** | Groups built from the season rules: **AUTO**, **TELEOP**, **At the end** (the **Review** after the match), and **Fouls**. |
| **Side panels** | **Robot events**, the **Totals**, **Ranking points**, the reserve counter and **Tip assist** when the season has them, **Events** with **Undo** and notes, and **Save and export**. |
| **Practice log** | The saved matches of a day, with averages, the best and worst match, and ranking point hit rates. |
| **Footer** | "Practice estimate. Official scores come from the referees." and the rules' source line, such as "Rules from Competition Manual TU11 (checked 2026-12-02)", with **Open the manual**. |

The page is one column in a narrow window and two columns in a wide one.

**Full window** (in the page header) shows only the clock and the total, very large, for a pit display. **Exit full window** or **Escape** comes back.

## Start the match

There are two ways to start, and both run the same clock.

| Start | How it works |
|---|---|
| **Manual** | Click **Start match**. No robot is needed, so it works offline and in competition mode. |
| **Follow the robot** | On by default. While the Practice Match page (or a Dashboard [Match timer](widgets.md#robot) in practice mode) is on screen, an Autonomous OpMode that starts running on the connected robot starts the match. Only an OpMode that has just started counts: connecting to a robot that is already running never starts a match. |

The chip next to the switches says **Following the robot**, **Manual**, or **Started by** and the OpMode's name.

After the start, the clock is in charge, like the field timer: the robot cannot pause or shift it. When the TeleOp OpMode starts late (or early), the event list and the recording get a mark such as "TeleOp OpMode started 1.4 s after TELEOP began". There is no pause, because the field never pauses. **Abort match** ends the match early after a confirmation; what you scored stays on the page.

Starting a match starts a fresh score sheet and clears the notes. The one exception is the first match after Kinetic starts: scores you entered before it are kept for it. The setup choices carry over from match to match.

The Driver Station has a practice timer of its own (see the FTC [practice timer tech tip](https://ftc-docs.firstinspires.org/tech_tips/tech-tips/tech-tip-practice-timer/tech-tip-practice-timer.html)). It is not linked to Kinetic: start one or the other.

## The clock

The digits count the way the field shows them: from 2:30 to 2:00 through AUTO, 0:08 down to 0:01 in the transition, and 2:00 to 0:00 in TELEOP (with BIOBUZZ's 30 s, 8 s, and 120 s). The phase pill always has its name next to the color: **Ready**, **AUTO**, **Transition · Hands off**, **TELEOP · Final 20 seconds**, **Match ended**, or **Match aborted**. During the transition the clock says **Hands off: transition.**

The line under the bar names the next cue, for example "Next: FLOWER ownership unlocked at 1:00 left in TELEOP".

**Tones** are off by default. Turned on, Kinetic plays short tones of its own (no FIRST audio) at the start, the end of AUTO, the start of TELEOP, each timer cue, and the end. The volume slider sets how loud they are, and your computer's volume and mute apply. The clock never relies on sound: the phase and the cue are always written on screen.

## Set up the match

| Setting | What it changes |
|---|---|
| **Robots** | **Solo: our robot** counts one robot: every per-robot switch (such as LEAVE and PARK) has one switch, **Our robot**. **Two robots** gives each robot of the alliance its own switch and adds **Fouls credited to us**. |
| **Alliance** | **Red** or **Blue**: which pieces are yours (for example red or blue NECTAR) and who owns a FLOWER. |
| Per-match choices | Seasons with a random choice before START (a pattern to match, for example) show a picker for it. BIOBUZZ has none. |
| **Record this match** | On by default. With a connected robot, the match start opens a recording named after the match (`practice-` and the date and time), and the end closes it. See [Logs & Recordings](logs-replay.md#marks-and-match-phases). |

## Score the match

The scoring panel is built from the season rules, so its rows change with the season. With BIOBUZZ:

| Group | Rows | How to use them |
|---|---|---|
| **AUTO** | LEAVE and PARK (AUTO) | Set them as they are when AUTO ends. When AUTO is over, the group says **Check now**: check the switches, then **Confirm AUTO** freezes them. **Change** unfreezes them. |
| **TELEOP** | HIVE TIP and FLOWER | Count as it happens. A tap lands in the period it happens in, and the row says where ("lands in AUTO"). Tips before TELEOP starts, the transition included, count as AUTO, as the manual says. |
| **At the end** | CELL leftovers, GARDEN, and PARK (TELEOP) | Fill these in when you end the scoring window ("at rest"). Either alliance's pieces count where the row says so. |
| **Fouls** | **Fouls we committed** (MINOR and MAJOR), and with **Two robots** **Fouls credited to us** | Foul points go to the other alliance. Pick a rule in **Rule for the next foul** to note which rule it was. |

| Control | Use |
|---|---|
| Switch | One per robot (**Our robot**, or **Robot 1** and **Robot 2**). |
| Counter | **−** and **+** around the count. The count is a spin button: Tab to it and use the arrow keys. A counter is off until the match starts ("Starts with the match"). |
| Level | A segmented control per robot (seasons with levels). |
| Pattern | One picker per slot, compared with the per-match choice (seasons with a pattern). |
| FLOWER stacks | Four columns (**Red ALLIANCE**, **Blue ALLIANCE**, **Audience**, and **Scoring**), built from the bottom up with **+Red**, **+Blue**, and **+POLLEN**, and **Remove top**. Each column lists its pieces top to bottom and says the owner ("Owner: Red (us)") and the bottom NECTAR bonus in words. The bonus is Kinetic's reading of the manual, and the column says so. |

Rows that unlock late are off until then, with the reason, for example "FLOWER unlocks at 1:00 left in TELEOP". During a running match the row offers **Log a MAJOR** with the rule, for a piece placed too early.

### Review

When the match ends, **At the end** becomes **Review**: enter what is at rest now, and correct any live count, split into AUTO and TELEOP. **Finish review** marks it done; **Change** opens it again.

### Totals and ranking points

**Totals** shows the total points (an estimate): points without fouls plus fouls credited to us, split into AUTO, TELEOP, and **Fouls credited to us**, with **Fouls we gave away** apart. Screen readers hear one summary at most every 2 seconds.

**Ranking points** has a bar with numbers for each ranking point that has a target, such as SWARM ("12 of 16") or POLLINATOR 1 ("3 of 4"). A met one shows ✓ and the word **met**. **Event** picks the targets: **Default**, **Regional**, or **Championship**; a target the manual has not announced yet shows **TBA**. In **Solo**, a ranking point that adds both robots' points says **Partner robot not counted**. WIN and TIE need an opponent, so a solo practice match does not count them.

### Reserve and tip assist

These cards show only for seasons that have them.

- **Reserve** (BIOBUZZ's human player NECTAR): **May enter now** and **still staged**, the Ref Tablet minimum still out of play, and **+1 NECTAR entered**. None may be entered at the start, each of your tips allows one more, and every staged piece may be entered from 1:00 left. Entering more than allowed says **More than allowed so far** with the rule and its penalty. The formula is Kinetic's reading of the manual, and the card says so.
- **Tip assist**: how many pieces went into the CELL since the start (or since the last tip), against your own measured count, for example "Launched into CELL since the last tip: 5 of 8 (your measured count)". It counts shot log results of **Into CELL** during the match, or the robot's launch count when that is larger. It never adds a tip by itself. Until you set your counts it says "Set your tip counts in Season rules to see this".

**Measure your tip counts on your own field.** The manual does not say how many launched pieces tip a HIVE, so the BIOBUZZ rules have two counts you set in **Settings > Project > Season rules**, both empty at first:

| Count | How to measure it |
|---|---|
| **POLLEN for the first tip** | Start with the 3 starting NECTAR in the CELL, as at the start of a match. Launch POLLEN into the CELL one at a time and count until the HIVE tips. Repeat a few times and use a typical number. |
| **POLLEN per tip after the first** | After a tip, keep launching and count the pieces until the next tip. Repeat a few times. |

Kinetic never works one count out from the other: each is what you measured.

### Events and undo

**Events** lists every change, newest first, with its match time, the period, what changed, and who changed it: **You**, **Robot**, **Simulator**, or **Shot log**. **Undo** (or **Ctrl+Z**, **⌘Z** on a Mac) takes back the last change; Ctrl+Z does nothing while you type in a text box, so the box keeps its own undo. **Notes** holds what to try next match. **Clear** removes every score, foul, event, and note after a confirmation, and leaves the clock alone.

## Robot events

A robot that sends its own game counts can feed the scorer. Your code chooses to send them, with the roles in [Game counts](robot-api.md#game-counts). Score counts and launch counts are read only while a practice match runs.

| What the robot sends | What the page does |
|---|---|
| A **score count** (for example tips a sensor saw) | Each rise shows as a chip, such as "Robot reports: HIVE TIP (Score/Tips)", with **Confirm** and **Dismiss**. **Confirm** adds it at the match time it was reported. Sensors can be wrong, so nothing from a real robot is added by itself. Counts for the other alliance, or for a row that is not a counter, are not offered, and a note says why. |
| A **gauge** (a count right now, such as pieces in a goal) | At the end, its last value is offered as that row's at-rest count. |
| A **held count** | "Held 3 of 4" with the rule number, against the season's limit on pieces a robot may control. Above the limit it adds the words "risk of" and the rule. It shows on this page and in the [Shooter & Vision](shooter-vision.md) page header. |
| A **launch count** | Feeds the **Tip assist**. Without a topic in this role, Kinetic reads `Shooter/Shots` (the simulator's topic). |

With the simulator, score counts and gauges are added by themselves (source **Simulator**), and the page says they come from a demo model, not a real robot. The simulator sends no score counts yet; it sends `Shooter/Shots`, which feeds the tip assist.

## Save and export

| Button | What it does |
|---|---|
| **Save to log** | Saves the match in the practice log on this laptop, one file per match (in a browser: the last 50 matches, in the browser). Saving again replaces the saved copy of the same match. |
| **Save to project** | Writes the match as Markdown to `docs/practice/` in your project folder (desktop app, with a project folder chosen). Only when you click it. |
| **Export: Markdown, CSV, JSON** | Saves this match as a file: Markdown for a report, CSV (one row per match, with a column per scoring row and period of the season) for a spreadsheet, or the match record as JSON. |

The Markdown names the season rules and the manual version they were checked against, lists the points by period, the totals, ranking points, fouls with their rules, notes, the OpModes, the recording, and the shots, and ends with the practice-estimate line.

### The practice log

**Practice log** shows the saved matches of the day you pick (**Day**): the time, the total, AUTO, TELEOP, fouls each way, ranking points, and notes, with **Delete** for one match (to the trash in the desktop app, after a confirmation). Under the table:

- **Averages (tiebreak order)**: the averages in the order the season breaks ties (for BIOBUZZ: ranking score, points without fouls, tips, and AUTO points).
- **Best and worst**: the highest and lowest total of the day.
- **Ranking point hit rates**: how often each ranking point was met.

**Export the day** saves the day as Markdown or CSV.

### From Test Day

The starter checklist that Test Day writes has a **Practice match** step. In an older checklist, add a step that names a practice match, for example "Run a full practice match". **Practice Match** in the Test Day toolbar opens this page for that step; the page shows **Back to Test Day**, and **Save to log** attaches the match summary to the step as a capture. See [Test Day](test-day.md#practice-match).

## Keyboard

Every control can be reached with **Tab**. Counters are spin buttons (arrow keys), the setup choices are segmented controls (arrow keys), **Ctrl+Z** (**⌘Z** on a Mac) undoes the last change, and **Escape** leaves the full window. No single-key shortcuts work while a text box has focus.

## Practice only

Kinetic is a practice, test-day, and pit tool. During matches, the FTC rules allow only the Driver Station on the robot's network (see [Match rules](controllers.md#match-rules)), so keep the laptop off the robot's Wi-Fi and follow the event's Wi-Fi rules in the venue.

With **competition mode** on in the app (**Settings > Network**), the page reads nothing from the robot: **Follow the robot**, **Record this match**, and robot events are off, and a note says so. The manual clock, scoring, and the practice log still work, because they use no radio. See [At competitions](getting-started.md#at-competitions).

## Rules and links

- [Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual) and the [Team Updates](https://ftc-resources.firstinspires.org/ftc/game/tu-combined): the rules. They decide; Kinetic's season rules are numbers and rule numbers taken from them, in Kinetic's own words.
- [Game Q&A](https://game-qa.firstinspires.org/boards/2027/FTC/QA): answers to rule questions.
- [Score Calculator](https://event-portal.firstinspires.org/ftc/2027/scoreCalculator): the official calculator. **Settings > Project > Season rules** links to the calculator of the chosen season.
