# Season packs

A **season pack** holds one season's game facts as numbers: the match periods and timer cues, the game pieces, how each achievement scores, the ranking points and tiebreakers, the foul points, the rule numbers with a short headline in Kinetic's own words, and the shot log's result words. Kinetic has no game rules in its code, so it works for any FTC season: the [Practice Match](practice-match.md) page, the Match timer, Drive Station, Autos & Field, Auto Builder, and the shot log all read the active pack.

Kinetic ships the **BIOBUZZ 2026-27** pack. This guide is for anyone who wants to check a pack, update one after a Team Update, or write one for another season. Choosing a pack is in [Season rules](settings.md#season-rules).

## Where packs come from

| Kind | Where it lives | Notes |
|---|---|---|
| Shipped | Inside Kinetic | Never written. An update of Kinetic can bring a newer copy. |
| Imported | The desktop app: `seasons/<pack id>.season.json` in Kinetic's app data folder (**Settings > Developer > App data folder**). A browser: the browser's storage. | **Import pack…** in Season rules adds one; **Remove imported pack** moves it to the trash. A pack with the same id as a shipped pack is refused, so an edited pack is always a copy with its own id. |

Kinetic never downloads rules. A pack changes only when you import one or update Kinetic.

## Which pack is active

The first of these wins:

1. The project's `kinetic.project.json` has a `season` key with a pack id, or `"none"`. Season rules then says **Set by kinetic.project.json**, and the choice there is locked. A project that names a pack you do not have gets a warning, and the next rule applies. The robot does not read this key.
2. The choice in **Settings > Project > Season rules**: a pack, or **None (no scoring; standard timings)**.
3. **Automatic**: the shipped pack whose `activeFrom` to `activeTo` dates include today, else the newest shipped pack.

A pack with errors can never be active. With **None**, Kinetic uses the standard timings: AUTO 30 s, no transition, TELEOP 120 s, and an **Endgame** cue at 20 s left.

## How the timing is read

The periods are listed in order, and each period's kind comes from two keys:

| Period keys | Kind |
|---|---|
| `"driverControl": false` | AUTO |
| `"driverControl": false, "scoring": "penalized"` | A transition between AUTO and TELEOP |
| `"driverControl": true` | TELEOP |

Every place that times AUTO (the Drive Station countdown and automatic STOP, the Autos & Field countdown, the Auto Builder's timeline and warnings, and the Match timer) uses the sum of the AUTO periods: 30 s for BIOBUZZ, and 30 s with **None**. A cue fires when `remainingS` seconds are left in its period. The cue with `"style": "endgame"` gives the Match timer its endgame label and time; with BIOBUZZ that is **Final 20 seconds** at 20 s left in TELEOP.

## The format

A pack is one JSON file. The keys Kinetic reads:

| Key | Required | Meaning |
|---|---|---|
| `format` | yes | `"kinetic.season/1"`. A pack of another format number is refused with a plain message. |
| `id` | yes | Lowercase letters, digits, and dashes, such as `ftc-2026-biobuzz`. Also the file name of an imported pack. |
| `name`, `years`, `program` | yes | Shown as "BIOBUZZ 2026-27"; `program` is `FTC`. This version of Kinetic uses FTC packs only: a pack of another program can be imported if it names `units` and `frame`, but it never becomes active, and its check says so with a note that names the programs Kinetic knows. |
| `activeFrom`, `activeTo` | no | Dates (`YYYY-MM-DD`), used only to pick the automatic pack. |
| `seasonIds` | no | The season's number in other systems: `ftcEventsApi`, `ftcScout`, and `eventPortal`. `eventPortal` builds the Score Calculator link. `tba`, `frcEvents`, and `statbotics` are kept for FRC seasons. A key Kinetic does not use yet gets a note, such as "This version of Kinetic keeps the season id "tba" but does not use it yet." |
| `source` | yes | `document`, `version`, `url`, and `checkedOn` (a date), and optionally `teamUpdatesThrough` and `qaUrl`. Shown as "Rules from Competition Manual TU11 (checked 2026-12-02)", with links to the manual and the Q&A. |
| `changelog` | no | `[{ version, date, note }]`: your one-line notes per Team Update. |
| `fieldPreset` | no | The field the pack's zones belong to (`biobuzz-2026`). Season rules warns when the project's field is another one. |
| `tagLayout`, `minVersions` | no | The AprilTag layout id, and the software versions a rule asks for (`sdk`, `rcApp`, `hubFirmware`, `rule`). Checked when present, not used yet. Another `minVersions` key in an FTC pack gets a note, such as "This version of Kinetic does not use the minimum "wpilib" for FTC packs." |
| `units`, `frame` | no, for FTC | The unit and the frame of the pack's field numbers. `units` is `in` or `m`; `frame` is `pedro`, `ftc`, `wpilib-blue` (WPILib 2026 and earlier), or `wpilib-center` (WPILib 2027 and later). An FTC pack may leave them out (inches and `pedro`); a pack of another program must name both. A frame in another unit gets a note, such as "The frame "wpilib-blue" is in meters, but the pack's units are inches." |
| `tiers` | no | The pack's own event tiers, for numbers that change with the event: `{ "<tier id>": { "label": "District championship" } }`. A tier id starts with a lowercase letter, uses letters, digits, and dashes, and is not `default`. |
| `alliances`, `robotsPerAlliance` | yes | `["red", "blue"]` and `2`. |
| `periods` | yes | `[{ id, label, seconds, driverControl, scoring? }]` in order: AUTO first, then any transition, then TELEOP. |
| `cues` | no | `[{ id, label, phase, remainingS, tone?, style? }]`. `phase` is a period id; `tone` is `chime` (FIRST's wind chimes), `whistle` (FIRST's whistle), or any other name (Kinetic's plain cue tone); `style` is `endgame` or `info`. Give one cue `endgame`: with two, the pack gets a note, such as "Cues "final20" and "final10" are both endgame cues; only the earlier one in the match starts the endgame." |
| `elements` | yes | `[{ id, label, colorName, count?, perAlliance?, diameterIn?, owned? }]`. `owned: true` makes a red and a blue variant (`nectar:red`, `nectar:blue`). |
| `staging` | no | `preload` (`{ element, count, rule? }`), `startInZones` (`[{ zone, element, count }]`), and `reserve` (a human player's staged pieces: `{ element, staged, perAchievement: { id, ownOnly }, allAt: { remainingS }, rule, derived }`). |
| `params` | no | Values your team sets: `[{ id, label, unit, default, kind, element?, rule? }]`. `kind` is `measured` (measured on your field) or `rule`; `"default": null` means "not set". |
| `achievements` | yes | The scoring achievements (below). |
| `rankingPoints` | no | `[{ id, label, rp, metric?, threshold? }]`. `threshold` has `default` and optionally `regional`, `championship`, and `byTier` (`{ "<tier id>": number }`, each a tier from `tiers`). For an event tier, Kinetic reads `byTier` first, then `regional` or `championship`, then `default`; `null` shows "TBA". A ranking point with no metric (WIN, TIE) needs an opponent and is not counted in practice. |
| `tiebreakers` | no | Metrics in order (below). `random`, if used, comes last. |
| `fouls` | yes | `{ minor, major, creditTo: "opponent" }`: points per foul, which go to the other alliance. |
| `rules` | no | `[{ id, headline, penalty, unit?, refs?, check?, role? }]`. `headline` is 12 words at most, in your own words. `check` is a rule check (below). `role` is `telemetry` or `wireless` for the rules about tools like Kinetic. |
| `results` | no | The shot log's result words: `[{ id, label, symbol, tone, hit, achievement?, feeds? }]`. `tone` is `ok`, `warn`, `err`, `info`, or `neutral`. `achievement` offers **+1** on the scorer; `feeds` counts the shot toward that achievement's tip assist. With no results, the shot log uses Score, High, Low, and Miss. |
| `launch` | no | `{ rules: [{ achievements, areas, containment, illegal }] }`: achievements that count only when launched from inside zone `areas`, with `containment` `full` or `partial`, and `illegal` `{ scores, foul, unit, rule }`. `scores: true` means "scored but penalized". |
| `valueModels` | no | `[{ id, label, perPiece: [{ achievement, factor }] }]`: points per piece, where `factor` is a number, `{ "param": id }`, or `{ "per": id }` (1 ÷ the param). The tip assist reads its "pieces per tip" count from the `per` param here. |
| `importMap` | no | `{ ftcScout?, ftcEventsApi? }`: outside stats field names mapped to metrics. Checked; Kinetic does not import stats yet. |
| `matchSetup` | no | `[{ id, label, choices }]`: a random choice made before START (a pattern to match, for example). Each choice is `{ id, label, pattern? }`. |
| `fieldComponents` | no | Parts of the field that turn or slide in the [3D Field](field-3d.md#field-components) view, keyed by component id: `{ label?, parts, kind?, pivotIn?, axis?, frame?, units?, scale?, offset?, min?, max?, drawnAt?, topic?, parent? }`. `parts` names Kinetic's own field shapes (such as `cell.<id>` or `tag.<n>`). A robot value named `Field/Elements/<id>` moves them. |

Any other key (such as `note`, which the BIOBUZZ pack uses to cite the manual's sections) is kept and ignored.

### Achievements

| Key | Meaning |
|---|---|
| `id`, `label`, `rule` | `id` is letters and digits, starting with a letter (`hiveTip`). `rule` is the section or rule number shown next to the row. |
| `input` | The control on the scorer: `toggle` (a switch per robot), `counter`, `levels` (a choice per robot), `stack` (columns of pieces), or `pattern` (slots). |
| `points` | `{ auto?, teleop? }`: points per unit in each period. A missing period scores 0. |
| `assess` | When it is judged: `live`, `endOfAuto`, `endOfMatch`, or `atRest` (when the scoring window ends), or a list of them. It puts the row in the scorer's **AUTO**, **TELEOP**, or **At the end** group. |
| `autoCutoff` | `"teleopStart"`: counts before TELEOP starts, the transition included, go to AUTO. |
| `unlock` | `{ phase, remainingS }`: the control stays off until then, with the reason. |
| `sides` | `both`: pieces of either alliance count. Default `own`. |
| `levels`, `allianceBonus` | For `levels`: `[{ id, label, points }]`, and a bonus `{ when: { allRobots: <level id> }, points }`. |
| `stack` | For `stack`: `{ count, names, elements, perElementIfOwned, owner: { by: "topmost", element }, bottomBonus? }`. The owner is the alliance of the topmost piece of `owner.element`. |
| `pattern` | For `pattern`: `{ slots, setup, perMatch: { auto?, teleop? } }`, compared with the `matchSetup` choice named by `setup`. |

### Metrics

Ranking points, tiebreakers, and the import map name numbers with a small fixed grammar. There are no expressions and no code.

| Metric | Value |
|---|---|
| `count:<id>` | How many times an achievement happened in the match. |
| `count:<id>@auto`, `count:<id>@teleop` | The same, in one period. |
| `count:<id>+<id>` | Two or more achievements added. |
| `points:<id>`, `points:<id>+<id>`, `points:<id>@auto` | Their points, the same way. |
| `points:auto`, `points:teleop` | Points scored in a period. |
| `points:noFouls`, `points:foulsReceived`, `points:foulsCommitted`, `points:total` | Points without fouls, foul points credited to us, foul points we gave away, and the total. |
| `rankingScore` | Ranking points of the match (tiebreakers and the import map only). |
| `avg:<metric>` | The average over the matches (tiebreakers only). |
| `random` | The last tiebreaker. |

### Rule checks

A rule's `check` is one object or a list. Kinetic knows these kinds; another kind loads with a note and is ignored.

| `kind` | Keys |
|---|---|
| `autoSide` | `red`, `blue`: the field columns of each side. |
| `timeGate` | `action`, `notBefore` (`{ remainingS, phase? }`), or `during` (period ids). |
| `possession` | `max` and `elements`: the most pieces a robot may control. The held count readout uses it. |
| `forbidControl` | `element` and `owner: "opponent"`. |
| `startBox`, `expansionBox` | `in`: three sizes in inches; `expansionBox` also `verticalFrom`, `relativeTo`, and `softwareLimitsCount`. |
| `startPose`, `preload` | No keys. |
| `actuators` | `motors`, `servos`, and `expansionHubs`. |

### Zones

Zone ids are lowercase names with dots: a last part of `red` or `blue` names the alliance, and `own` or `opponent` follows the alliance chosen for the match (`half.own`). The BIOBUZZ field has `loading.red`, `loading.blue`, `garden.red`, `garden.blue`, `half.red`, `half.blue`, and `perimeter`. A pack's zone ids are checked against its `fieldPreset`.

## A small example

A made-up game, to show the shape. It loads as it is:

```json
{
  "format": "kinetic.season/1",
  "id": "example-game",
  "name": "Example game",
  "years": "2026-27",
  "program": "FTC",
  "source": {
    "document": "Competition Manual",
    "version": "TU11",
    "url": "https://ftc-resources.firstinspires.org/ftc/game/manual",
    "checkedOn": "2026-12-02"
  },
  "changelog": [{ "version": "TU11", "date": "2026-12-02", "note": "First version." }],
  "alliances": ["red", "blue"],
  "robotsPerAlliance": 2,
  "periods": [
    { "id": "auto", "label": "AUTO", "seconds": 30, "driverControl": false },
    { "id": "transition", "label": "Transition", "seconds": 8, "driverControl": false, "scoring": "penalized" },
    { "id": "teleop", "label": "TELEOP", "seconds": 120, "driverControl": true }
  ],
  "cues": [
    { "id": "final20", "label": "Final 20 seconds", "phase": "teleop", "remainingS": 20, "tone": "whistle", "style": "endgame" }
  ],
  "elements": [{ "id": "ball", "label": "BALL", "colorName": "yellow" }],
  "achievements": [
    { "id": "leave", "label": "LEAVE", "input": "toggle", "points": { "auto": 3 }, "assess": "endOfAuto" },
    { "id": "goal", "label": "GOAL", "input": "counter", "points": { "auto": 6, "teleop": 3 }, "assess": "live", "autoCutoff": "teleopStart" },
    { "id": "park", "label": "PARK", "input": "toggle", "points": { "teleop": 5 }, "assess": "endOfMatch" }
  ],
  "rankingPoints": [
    { "id": "scorer", "label": "SCORER", "rp": 1, "metric": "count:goal", "threshold": { "default": 10, "championship": null } },
    { "id": "win", "label": "WIN", "rp": 3 }
  ],
  "tiebreakers": ["rankingScore", "avg:points:noFouls", "avg:points:auto", "random"],
  "fouls": { "minor": 5, "major": 15, "creditTo": "opponent" },
  "rules": [
    { "id": "X1", "headline": "Control at most 3 balls", "penalty": "MINOR per extra ball", "check": { "kind": "possession", "max": 3, "elements": ["ball"] } }
  ],
  "results": [
    { "id": "inGoal", "label": "In GOAL", "symbol": "✓", "tone": "ok", "hit": true, "achievement": "goal" },
    { "id": "miss", "label": "Miss", "symbol": "✕", "tone": "err", "hit": false }
  ]
}
```

On the Practice Match page this gives an AUTO group with LEAVE, a TELEOP group with the GOAL counter (goals before TELEOP starts count 6 each as AUTO), PARK at the end, a SCORER ranking point bar with a target of 10 (TBA at a championship), and a "Held 2 of 3 (X1)" readout for a robot that sends a held count. In the shot log, **In GOAL** offers **+1 GOAL** during a practice match.

## Validation messages

**Import pack…** checks the whole file before it saves it. Each problem has a path, what is wrong, and a fix, for example:

| Path | Message and fix |
|---|---|
| `format` | "This pack uses season format 2, and this version of Kinetic reads format 1." Update Kinetic, or use a pack made for this version. |
| `periods` | "There is no TELEOP period (a period with "driverControl": true)." Add the TELEOP period last. |
| `achievements[3].id` | "Two achievements have the id "goal"." Give each achievement its own id. |
| `rankingPoints[0].metric` | ""count:goals" names the achievement "goals", which does not exist." Use one of the listed ids. |
| `rules[2].headline` | "The headline has 15 words; the limit is 12." Shorten it, in your own words. |
| `id` | "Kinetic already ships a pack with the id "ftc-2026-biobuzz"." Give your copy its own id, then import it again. |

A file with errors is not imported. An imported pack that has errors (for example after a hand edit in the app data folder) is listed as **(has errors)**, cannot be chosen, and can be removed from Season rules. Notes that do not stop the import, such as a rule check this version does not know, are listed after the import.

## Update a pack after a Team Update

Team Updates come out weekly during the season. Season rules reminds you when a pack's `checkedOn` date is more than 14 days old ("Team Updates come out weekly. Check the manual for changes since TU11."). Kinetic never checks for you.

1. Read the Team Update in the [Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual) and the [Team Updates](https://ftc-resources.firstinspires.org/ftc/game/tu-combined).
2. **Export pack…** in Season rules saves the active pack as a `.season.json` file.
3. Change what changed: numbers, rule numbers, periods, or cues. Give the file a new `id` (for example add `-tu12`), update `source.version`, `source.teamUpdatesThrough`, and `source.checkedOn`, and add a `changelog` line.
4. **Import pack…** checks it and chooses it.

When a Kinetic update ships a newer copy of the pack, choose it again and remove your copy.

## Add a season

Start from the shipped pack (**Export pack…**) or the example above, give it the new season's id, name, years, dates, and source, and fill in each block from the new manual. Set `fieldPreset` only to a field Kinetic knows; a season without one still times and scores matches, and its zone ids are only checked for their form (with a note that they cannot be placed on a field). Import it and run a practice match (**Set up match**, then **Ready**) to check the clock, its sounds, the scorer, and the totals.

## Numbers only, never the manual's text

A pack holds numbers, ids, rule numbers, and short headlines in your own words. Never copy the manual's text, figures, or tables, and never add audio: Kinetic plays the official FIRST match sounds it bundles, and its own tones for other cues. The official [Score Calculator](https://event-portal.firstinspires.org/ftc/2027/scoreCalculator) and the manual are linked from Season rules, never copied. Every score and estimate in Kinetic is for practice; the referees decide match scores.
