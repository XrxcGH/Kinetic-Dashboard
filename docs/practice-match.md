# Practice Match

The **Practice Match** page runs a practice match the way the field does: a match clock with AUTO, the transition, and TELEOP, a scoring panel built from your season rules, a live total with ranking point progress, a list of every change, and a practice log for the day. Use it to time and score your own runs, to compare one practice match with the next, and to keep a record for the team.

Everything on the page is a **practice estimate**. Official scores come from the referees, and the [Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual) and the official [Score Calculator](https://event-portal.firstinspires.org/ftc/2027/scoreCalculator) decide what counts. Kinetic links to them and never copies them.

Kinetic is a practice and pit tool. Do not run it during matches: see [Practice only](#practice-only).

## Open the page

- **Practice Match** in the left menu, under **Drive**, right after **Controllers**.
- **Practice Match** in the [Test Day](test-day.md#practice-match) toolbar. When the open checklist has a step that names a practice match, saving the match attaches its summary to that step.

## Season rules come first

The page takes the match periods, timer cues, scoring, ranking points, and fouls from the **season rules** chosen in **Settings > Project > Season rules** (see [Season rules](settings.md#season-rules)). Kinetic ships the **BIOBUZZ 2026-27** rules and picks them by itself during that season. To use another season, import its season pack (see [Season packs](seasons.md)). When no rules cover today's date, the page says so and names the rules it uses.

With **None** chosen, the page is a plain match clock (AUTO 30 s and TELEOP 120 s, with no transition) and a note with **Open Season rules**. The practice log still shows the saved matches.

## The page at a glance

| Part | What it holds |
|---|---|
| **Clock** | Large field-style digits, the phase with its name, a bar with a tick at each period change and timer cue, **Set up match**, **Ready**, and **Abort**, the words of each sound, and the **Sounds** switch with its volume, **Test sounds**, and the **Sound files…** button. |
| **Match setup** | **Robots** (**Solo: our robot** or **Two robots**), **Alliance** (**Red** or **Blue**), any per-match choices the season has, **Follow the robot**, **Record this match**, and the chip that says how the match starts. |
| **Scoring** | Groups built from the season rules: **AUTO**, **TELEOP**, **At the end** (the **Review** after the match), and **Fouls**. |
| **Side panels** | **Robot events**, the **Totals**, **Ranking points**, the reserve counter and **Tip assist** when the season has them, **Events** with **Undo** and notes, and **Save and export**. |
| **Practice log** | The saved matches of a day, with averages, the best and worst match, and ranking point hit rates. |
| **Footer** | "Practice estimate. Official scores come from the referees." and the rules' source line, such as "Rules from Competition Manual TU11 (checked 2026-12-02)", with **Open the manual**. |

The page is one column in a narrow window and two columns in a wide one.

**Full window** (in the page header) shows only the clock and the total, very large, for a pit display. **Exit full window** comes back. **Escape** comes back too, but it also stops a running OpMode, as on every page.

## Start the match

A practice match starts the way a match on the field does: setup with no clock, a 6-second countdown, and AUTO on "Go". The drivers press INIT and START on the Driver Station themselves, at the cues, as they would on the field. Kinetic never presses them.

### Setup

Click **Set up match**. Setup has no clock: it lasts until you press **Ready**, and a short checklist reminds you what the field expects.

| Item | How it gets ticked |
|---|---|
| **Robot placed** | By you, once the robot is in its starting spot. |
| **Auto OpMode chosen and INIT pressed** | By itself, while the connected robot reports an Autonomous OpMode in INIT (the hint names it). You can also tick it yourself, for example without a robot or in competition mode. |
| **Drivers behind the line** | By you. Hands stay off the controllers until TELEOP. |

The checklist is a reminder: **Ready** works with items unticked.

### The countdown

**Ready** gets the focus when Setup opens, so **Enter** or **Space** presses it. Ready plays the field's 6-second countdown: the clock counts 6 down to 1, as the field display does, and "3", "2", "1", and "Go" are also written under it. The match clock starts on **Go**, and AUTO begins. The drivers press START on the Driver Station on "Go".

**Abort** works in every phase. In Setup and during the countdown it stops at once. During the match, **Abort match** asks first, then ends the match early; what you scored stays on the page. There is no pause, because the field never pauses.

### Follow the robot

**Follow the robot** is off by default. Turned on, the robot's Autonomous START starts the clock instead of "Go", as in earlier versions of Kinetic. The countdown still plays after Ready as the signal to press START, and the clock then says **Go: waiting for the robot's START**. Follow the robot works while the Practice Match page (or a Dashboard [Match timer](widgets.md#robot) in practice mode) is on screen. Only an OpMode that has just started counts: connecting to a robot that is already running never starts a match. **Sim match** turns Follow the robot on, because the simulator's Autonomous START starts a sim match.

The chip after the switches says how the match starts: **Starts with the robot's AUTO**, **Starts on Go**, or **Started by** and the OpMode's name.

After the start, the clock is in charge, like the field timer: the robot cannot pause or shift it. How early or late each START was goes in the event list and the recording; see [What Kinetic stops and logs](#what-kinetic-stops-and-logs).

Starting a match starts a fresh score sheet and clears the notes. The one exception is the first match after Kinetic starts: scores you entered before it are kept for it. The setup choices carry over from match to match.

The Driver Station has a practice timer of its own (see the FTC [practice timer tech tip](https://ftc-docs.firstinspires.org/tech_tips/tech-tips/tech-tip-practice-timer/tech-tip-practice-timer.html)). It is not linked to Kinetic: start one or the other.

## The clock

The digits count the way the field shows them: from 2:30 to 2:00 through AUTO, 0:08 down to 0:01 in the transition, and 2:00 to 0:00 in TELEOP (with BIOBUZZ's 30 s, 8 s, and 120 s). The phase pill always has its name next to the color: **Not started**, **AUTO**, **Transition · Hands off**, **TELEOP · Final 20 seconds**, **Match ended**, or **Match aborted**. During the transition the clock says **Hands off: transition.**

The line under the bar names the next cue, for example "Next: FLOWER ownership unlocked at 1:00 left in TELEOP".

Every duration and cue comes from the season rules: the periods give AUTO, the transition, and TELEOP, and the timer cues give the endgame and any other cue. In BIOBUZZ the endgame is the final 0:20 (the **Final 20 seconds** cue); 1:00 left is when FLOWER scoring unlocks, not the endgame.

## Sounds

**Sounds** are on by default for practice matches. The default sounds are the official FIRST Tech Challenge match sounds from FTC Live, the field's own, bundled with Kinetic with permission from FIRST. They play at the moments FTC Live plays them, so a practice match sounds like one on the field. Kinetic's own sounds (a recorded voice and sound effects made by Kinetic) are the fallback, for a cue that FIRST has no sound for.

The times below are for BIOBUZZ: AUTO 0:30, an 8-second transition, and TELEOP 2:00.

| Moment | From the start of AUTO | Sound | Length |
|---|---|---|---|
| After **Ready**, 6 s before AUTO | 5.15 s before AUTO | FIRST's countdown, from its start: a spoken lead-in, then "three, two, one, go" (3.15, 2.15, 1.15, and 0.15 s before AUTO). | 6.2 s |
| AUTO starts | 0:00 | FIRST's charge, on "Go". | 1.6 s |
| AUTO ends | 0:30 | FIRST's end of AUTO. | 2.0 s |
| In the transition | 0:32, 2 s into it | FIRST's "Drivers, pick up your controllers". | 2.3 s |
| Before TELEOP | 0:35, 3 s before TELEOP | FIRST's 3-2-1: "three, two, one", one second apart. | 2.3 s |
| TELEOP starts | 0:38 | FIRST's fire bell. | 2.1 s |
| 1:00 left (FLOWER ownership unlocks) | 1:38 | FIRST's wind chimes. | 5.0 s |
| 0:20 left (**Final 20 seconds**, the endgame) | 2:18 | FIRST's whistle. | 2.2 s |
| 0:00 | 2:38 | FIRST's end of the match. | 3.0 s |
| **Abort match** | when you abort | FIRST's foghorn. | 2.6 s |

Every time comes from the season rules. A season cue whose tone is `chime` plays the wind chimes, and one whose tone is `whistle` (or the endgame cue with no tone) plays the whistle; any other cue plays Kinetic's own tone. As on the field, each FIRST sound stops the one before it, except the charge, which plays over the end of the countdown. As on the field, Ready's countdown is 6 s and the countdown sound starts 5.15 s before AUTO, so each of its words comes just before the clock shows that number.

With the season **None** there is no transition, so the clock runs from AUTO straight into TELEOP: the fire bell plays, and there is no "Drivers, pick up your controllers" and no 3-2-1 before TELEOP.

- **Test sounds** plays FIRST's charge, then FIRST's "Drivers, pick up your controllers", so you can set the volume before a match.
- **Status**: one line under the sound controls says whether sound is ready, waits for your first click, or uses the fallback.
- **Fallback**: if the recordings cannot play, Kinetic plays its own simple tones and speaks through your computer's own voice, which works offline: a spoken "3", "2", "1", and "Go" in the last 3 s of the countdown, a charge after "Go", buzzers, bells, a whistle, and a falling horn. On a computer with no voice installed, it plays a short beep for each number and a two-note tone for the "Drivers" line instead.
- **Volume** sets how loud the sounds are, and **Sounds** off mutes them all. Your computer's volume and mute apply too.
- **On screen**: the clock never relies on sound. Every moment is also written under the digits ("3", "Drivers, pick up your controllers", "Final 20 seconds", and so on), and the phase and the cue are always in the phase pill.
- **Your first click**: computers only let an app start sound after a click or a key press, so Kinetic gets its sound ready on your first click while the Practice Match page, a Match timer in practice mode, or a Match timer with its sounds on is on screen (or on **Set up match**).

### Match timer sounds

A **Match timer** in **Match countdown** mode can play the endgame whistle and the end sound at 0:00 (FIRST's, as in a practice match) while it follows the robot's OpMode. Turn on **Play the endgame and end sounds** in the card's settings; it is off by default. The whistle plays in TeleOp only. The card uses the **Sounds** switch, the volume, and your own sound files from this page. While a practice match is set up or runs, the practice clock plays the sounds and the card stays silent. A replayed log never plays them, and in competition mode Kinetic reads nothing from the robot, so the card stays silent there too.

### Use your own sounds

**Sound files…** lists each moment with **Play** and **Use my own sound**. Pick a sound file (MP3, WAV, OGG, M4A, AAC, FLAC, or WebM, up to 5 MB), and Kinetic copies it into its own data folder on this laptop and plays it at that moment instead of the default sound. A file for the 3-2-1 plays once, on "3", in place of the countdown. **Use the default sound** goes back and moves the copy to the trash. Your own sounds are saved per laptop, and they work in the desktop app only; in a browser, the default sounds play.

**Upgrading from Tones.** The **Tones** switch of earlier versions was off by default. Sounds are now on by default for practice matches on every laptop, also where Tones was off; the volume you set for Tones is kept. Turn **Sounds** off to mute them.

## What Kinetic stops and logs

Like the field, Kinetic leaves INIT and START to the drivers, who press them on the Driver Station. It sends only STOP, through the same path as the **STOP** in the connection bar, and only to a connected robot:

| When | What Kinetic does |
|---|---|
| AUTO ends | Sends STOP when an Autonomous OpMode is still running, as the Driver Station's 30-second timer does. |
| 0:00 | Sends STOP to the OpMode that is running. |
| **Abort match** | Sends nothing. Use the connection bar's STOP or the Driver Station. |

If a STOP is refused, gets lost, or does not end the OpMode, Kinetic sends it again while that same run goes on (a TeleOp's, until 60 seconds after 0:00). A new run is left alone. When the robot did not confirm the STOP, for example because the link had just gone silent, the event list says so.

If Kinetic is **not connected** at one of these moments, it cannot stop the robot: press **STOP** on the Driver Station. The event list names the OpMode that was running when the connection was lost. When the connection comes back, Kinetic sends STOP if that same run is still going, and the event list says what happened. The limits:

- At 0:00, a TeleOp gets that late STOP only within 60 seconds, because a driver may have gone on driving on purpose. An Autonomous OpMode has no such limit.
- A run that started while Kinetic was not connected gets no STOP for the moment it missed, unless the connection is back within 5 seconds.
- **Abort match** and the start of a new match drop a STOP that could not be sent, and Kinetic does not send one again that was not confirmed.
- A laptop that slept or froze for more than 5 seconds past the moment sends nothing for it.

An Autonomous OpMode that starts after AUTO has ended, or that the match did not stop, gets the usual STOP at the end of its own 30 seconds, as without a match (**Stop Autonomous OpModes after 30 seconds** on [OpMode Control](opmode-control.md)).

In the desktop app, the STOPs are on time with the window minimized too; in a browser, keep the tab in front.

The Driver Station stays the emergency stop. Kinetic never sends INIT or START.

During the match, Kinetic adds marks to the **Events** list (source **Kinetic**) and to the match's recording:

| Mark | Example |
|---|---|
| An early or late Autonomous START, with the offset in seconds | "Autonomous OpMode started 0.6 s after AUTO began", or "0.4 s before AUTO began" when START came before "Go". With Follow the robot, against "Go": "Autonomous OpMode started 0.5 s after Go". |
| An early or late TeleOp START | "TeleOp OpMode started 0.4 s before TELEOP began". |
| No connection when a STOP was due, and what became of it | "No connection at 0:00: Drive may still be running. Kinetic sends STOP if it connects again within 60 s". |
| Each STOP Kinetic sent | "Kinetic sent STOP: Left Auto was still running when AUTO ended". |
| An OpMode running during the transition (hands off) | "Drive was running during the transition (hands off)". |
| Movement during the transition (hands off) | "The robot moved 3.2 in during the transition (hands off)", from the robot's main pose: more than 1 in or 5° counts. |
| An OpMode still running after 0:00 | "Drive was still running 2 s after 0:00". |

The transition checks start 1 second into the transition, so an Autonomous OpMode that Kinetic just stopped has time to report it. Undo never takes these marks back; **Clear** removes them with the rest of the events.

## Set up the match

| Setting | What it changes |
|---|---|
| **Robots** | **Solo: our robot** counts one robot: every per-robot switch (such as LEAVE and PARK) has one switch, **Our robot**. **Two robots** gives each robot of the alliance its own switch and adds **Fouls credited to us**. |
| **Alliance** | **Red** or **Blue**: which pieces are yours (for example red or blue NECTAR) and who owns a FLOWER. |
| Per-match choices | Seasons with a random choice before START (a pattern to match, for example) show a picker for it. BIOBUZZ has none. |
| **Record this match** | On by default. With a connected robot, the match start opens a recording named after the match (`practice-` and the date and time), and the end closes it. See [Logs & Recordings](logs-replay.md#marks-and-match-phases). |
| **Follow the robot** | Off by default: the clock starts on "Go". On: the robot's Autonomous START starts it. See [Follow the robot](#follow-the-robot). |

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

**Totals** shows the total points (an estimate): points without fouls plus fouls credited to us, split into AUTO, TELEOP, and **Fouls credited to us**, with **Fouls we committed** apart. Screen readers hear one summary at most every 2 seconds.

**Ranking points** has a bar with numbers for each ranking point that has a target, such as SWARM ("12 of 16") or POLLINATOR 1 ("3 of 4"). A met one shows ✓ and the word **Met**. **Event** picks the targets: **Default**, **Regional**, or **Championship**; a target the manual has not announced yet shows **TBA**. In **Solo**, a ranking point that adds both robots' points says **Partner robot not counted**. WIN and TIE need an opponent, so a solo practice match does not count them.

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

## Season stats

The **Season stats** panel loads one team's public season numbers from FTCScout: season OPR, OPR by part at each event beside your practice average, and match details. FTCScout counts the pieces left in the CELL at the end with the TELEOP HIVE points, so that row, **HIVE TIP and CELL leftovers**, adds both in your practice average too. Nothing is fetched until you press **Load**. Each answer is saved on this computer, and **Refresh** asks again. It needs the desktop app, season rules that name an FTCScout season, and competition mode off.

The team number follows **Settings > Network**; change it on the panel, or in **Settings > Project > Public stats**, to look up another team. **Clear saved stats** there removes the saved copies. FTCScout updates after events, and OPR is an estimate, noisy when a team has played few matches.

## Keyboard

Every control can be reached with **Tab**. **Ready** has the focus when Setup opens, so **Enter** starts the countdown. **Abort** has it during the countdown, and **Abort match** once the match starts, unless you moved the focus elsewhere. Counters are spin buttons (arrow keys), the setup choices are segmented controls (arrow keys), **Ctrl+Z** (**⌘Z** on a Mac) undoes the last change, and **Escape** leaves the full window and stops a running OpMode. No single-key shortcuts work while a text box has focus.

## Practice only

Kinetic is a practice, test-day, and pit tool. During matches, the FTC rules allow only the Driver Station on the robot's network (see [Match rules](controllers.md#match-rules)), so keep the laptop off the robot's Wi-Fi and follow the event's Wi-Fi rules in the venue.

With **competition mode** on in the app (**Settings > Network**), Kinetic sends nothing to the robot and reads nothing from it: **Follow the robot**, the STOPs at the end of AUTO and at 0:00, the START and hands-off marks, **Record this match**, and robot events are off, and a note says so. Tick the checklist's INIT item yourself. The clock, its sounds, scoring, and the practice log still work, because they use no radio. See [At competitions](getting-started.md#at-competitions).

## Rules and links

- [Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual) and the [Team Updates](https://ftc-resources.firstinspires.org/ftc/game/tu-combined): the rules. They decide; Kinetic's season rules are numbers and rule numbers taken from them, in Kinetic's own words.
- [Game Q&A](https://game-qa.firstinspires.org/boards/2027/FTC/QA): answers to rule questions.
- [Score Calculator](https://event-portal.firstinspires.org/ftc/2027/scoreCalculator): the official calculator. **Settings > Project > Season rules** links to the calculator of the chosen season.
