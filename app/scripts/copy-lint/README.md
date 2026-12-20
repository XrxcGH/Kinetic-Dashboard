# Copy lint

Checks the words Kinetic shows people: UI text, Electron dialogs, Java strings a team sees, the shipped guides, and the
package description. It enforces the house style (American English, the Oxford comma, sentence case, canonical terms)
and never rewrites a file: a person or an agent reads every finding in context and fixes the text, or excuses it with
a reasoned allow entry.

It runs inside `npm test` (`app/tests/copyLint.test.mjs`), so every branch gets it, and the release workflow runs
`npm test`, so a release cannot ship a copy finding. It is strict (see [Strict mode](#strict-mode)): every finding
fails it unless an allow entry excuses it. Source: item 6 of the Kinetic plan (`.claude/handoff/plans/item6-copy.md`,
§2 for the rules, §4 for the lanes, and §3 S20 for strict mode).

## Commands

Run these from `app/`.

| Command | What it does |
|---|---|
| `npm run lint:copy` | Every area. Prints each finding and each stale allow entry; exit 1 if there is any. |
| `npm run lint:copy -- --area ui-ab` | One area (ids below). |
| `npm run lint:copy -- --json` | The same result as JSON (findings, allowed count, stale allow entries, per-area counts, time). |

`--strict` is still accepted so old scripts run, and does nothing: every run is strict. `--write-baseline` is a usage
error (exit 2) since 6 S20.

A finding reads `file:line:col level rule match → suggestion`, then `in:` and the whole string when the string is
longer than the match. Exit codes: 0 clean; 1 findings, stale allow entries, a file in no area (or two), or an allow
entry without a reason; 2 a bad option (`--write-baseline` included), an unknown area, or a JSON file that does not
parse.

## What it reads

| Source | Text |
|---|---|
| `app/src`, `app/electron`, `app/shared` (`.ts`, `.tsx`) | JSX text (elements on lines of their own join with a space, as the layout shows them apart), visible attributes (`title`, `aria-label`, `placeholder`, `alt`, `label`, ...), visible object properties (`label`, `title`, `hint`, `message`, card subtitles `sub`, step `detail`, completion `info`, ...), the first argument of `toast*` and the dialog calls, every argument of `fail()`, IPC error messages, and named copy constants. Never identifiers, union values, CSS classes, topic names, or comments. |
| `robot/src`, `robot/sim/src` (`.java`) | String literals with a space and a letter, and the Javadoc of public members (spelling and terms only). |
| `docs/**/*.md`, `README.md`, `DESIGN.md`, `robot/README.md`, `robot/sdkstubs/README.md` | Headings, prose, and table cells, without code, URLs, or link targets. |
| `app/index.html`, `app/package.json` | The title and the description. |

`extract.mjs` does the reading (no type checking, so the whole repo takes about 2 to 3 seconds; large runs are split
over up to 4 worker threads, and `COPY_LINT_WORKERS=1` turns that off). Computed parts of a string read as `X`.

## Rules

| Rule | Level | Checks |
|---|---|---|
| `us-spelling` | error | British spellings from `spelling.json` (whole words). |
| `oxford-comma` | error | A list of three or more short items needs a comma before "and" or "or". In code, build lists with `listText()` from `app/src/lib/text.ts`. |
| `sentence-case` | error | Labels and headings: only the first word and proper nouns capitalized. |
| `no-exclamation` | error | No exclamation points. |
| `terms` | error | Canonical terms from `terms.json` (OpMode, TeleOp, Wi-Fi, Driver Station, Control Hub, AprilTag, ...). |
| `vs-period` | warning | "vs." with a period; prose may prefer "versus" or "or". |
| `double-space` | warning | One space between words in a UI string. |
| `ellipsis` | warning | "…", not "...". |
| `plain-latin` | warning | "for example" and "that is" instead of "e.g." and "i.e.". |
| `capital-first` | error | FRC text only (below): a label starts with a capital letter, the 1.9.4 rule ("Not on robot", "(Automatic)"). Code, numbers, units, and camelCase names (kP, goBILDA) may start it. |
| `program-noun` | error | Shared app code only (below): UI text names the program, its controller, and its OpModes through `vocab(key)` (`app/src/lib/vocab.ts`), not a hard-coded "FTC", "OpMode", "Control Hub", or "Driver Hub". |

Warnings count as findings: they need a fix or an allow entry too. Text inside backticks, quotes, and bold UI paths
(`**Settings > Network**`) is skipped where the rule says so (`rules.mjs` has the details).

**Proper nouns** for `sentence-case` come from four places, so a new page, motor, season, or theme preset needs no
list edit: the nav labels in `app/src/pages/index.ts` (page names are written exactly as the nav shows them); names in
`app/shared` (motor vendors and models, season names, and the product name); the theme preset names in
`app/src/lib/themePresets.ts`; and `terms.json` (`properNouns` and the canonical terms).

**Word lists by program** (FRC plan P11). `terms.json` `programs.ftc` and `programs.frc` each hold `terms`,
`properNouns`, and `programNouns`, added to the shared lists for text of that program: a file under a folder named
`frc` or `ftc` (`docs/frc/`, `app/src/robot/frc/`, `robot/src/com/kinetic/ftc/`) is that program's, the rest of
`robot/` is FTC, and everything else is shared and reads every program's lists (`programOf` in `lint.mjs`). FTC output
is unchanged by this: the FTC lists hold only the program nouns. `capital-first` reads FRC text only for now.

**Program nouns** (FRC plan P24). Shared UI text in `app/` must take the program's words from `vocab(key)`; a computed
part reads as X, so routed text is never flagged. The strings written before the rule are counted per file and noun in
`program-nouns.json`; the count only goes down. A file over its count fails (every match of that noun in the file is
listed, since the lint cannot tell which one is new); a file under its count is a stale count, which fails until you
lower it to the number the lint prints. Never raise a count: route the new string through `vocab(key)` (or, for a
name of other software, add an allow entry with a reason). `app/src/lib/vocab.ts`, the vocabulary table itself, is
exempt.

**To add a term**, add `{ "canonical", "plural", "pattern", "suggest"?, "note"? }` to `terms.json` `terms` (`pattern`
is a case-insensitive regular expression with no capture groups). **To add a proper noun**, add it to
`terms.json` `properNouns`. **A spelling**: `spelling.json` `words` (British → American). Then run `npm test`
(`app/tests/copy-lint/rules.test.mjs` checks the lists).

## Areas and lanes

`areas.json` splits the repo into areas, one per review lane. Every file the lint reads belongs to exactly one area
through a glob; `copyLint.test.mjs` fails on a file in no area or in two, so a **new folder or guide needs a glob** in
`areas.json` (a glob for its folder, not a list of files).

| Area | Lane | Step | Wave | Globs (summary) |
|---|---|---|---|---|
| `ui-ab` | 6-ui-ab | 6 S3 | B1 (W2) | `app/src/autobuilder/**` |
| `ui-dash` | 6-ui-dash | 6 S4 | B1 | `app/src/{dashboard,widgets}/**`, `DashboardPage.tsx` |
| `ui-shell` | 6-ui-shell | 6 S5 | B1 | `app/src/{shell,components}/**`, `App.tsx`, `main.tsx`, `pages/index.ts` |
| `ui-core` | 6-ui-core | 6 S6 | B1 | `app/src/{lib,field,robot,mechanisms}/**` |
| `ui-pb` | 6-ui-pb | 6 S7 | B1 | Hardware, Logs & Recordings, Code & Deploy, Code Editor, Robot Web Apps, Help, and Settings pages |
| `ui-pa` | 6-ui-pa | 6 S8 | B1 | Drive Station, Controllers, Test Day, Practice Match, Autos & Field, and Shooter & Vision pages, `app/src/{controllers,practice}/**` |
| `ui-tune` | 6-ui-tune | 6 S9 | B1 | Drive Tuning, Mechanisms, and Tunables pages, `app/src/tuning/**` |
| `ui-elec` | 6-ui-elec | 6 S10 | B1 | `app/electron/**`, `app/shared/**` (minus twins), `index.html`, `package.json` |
| `lib` | 6-lib | 6 S11 | B2 (W3) | `robot/src/com/kinetic/**` (minus twins) |
| `doc-start` | 6-doc-start | 6 S12 | B2 | `README.md`, `docs/{README,getting-started,robot-setup,dashboard,widgets}.md` |
| `doc-api` | 6-doc-api | 6 S13 | B2 | `docs/robot-api.md` |
| `doc-ref` | 6-doc-ref | 6 S14 | B2 | `docs/{protocol,integrations,code-deploy,code-editor,logs-replay,settings,troubleshooting}.md` |
| `doc-auto` | 6-doc-auto | 6 S15 | B2 | `docs/{auto-builder,autos-field,drive-station,controllers}.md` |
| `doc-guides` | 6-doc-guides | 6 S16 | B2 | `docs/{drive-tuning,hardware,tuning,shooter-vision,test-day,mechanisms,practice-match,seasons}.md` |
| `doc-meta` | 6-doc-meta | 6 S17 | B2 | `DESIGN.md`, `robot/README.md`, `robot/sdkstubs/README.md`, `docs/changelog.md`, `docs/examples/**` |
| `java-sim` | 6-twins | 6 S18 | C (W4) | `robot/sim/src/**` |
| `twins` | 6-twins | 6 S18 | C | single strings, below |

**Twins** (item 6 C8) are strings that must stay identical on two or three sides (TypeScript, the robot library, the
simulator), checked by parity tests: the Device Tester's texts, the hwSet prop list, the built-in OpMode names, and
the role Javadoc. `areas.json` names each by `{file, symbol}` (plus `startsWith` when one method holds other strings
too) and the parity test it comes from. A twin string belongs to the `twins` area, not to its file's area, so wave B
lanes skip it and lane 6-twins edits every side at once. `copyLint.test.mjs` fails when a twin constant is renamed.

## Strict mode

Since 6 S20 (the item 6 copy review gate) there are no baselines: every finding fails `npm run lint:copy` and
`npm test` unless an allow entry excuses it. When a change adds or edits text and the lint reports a finding:

1. **Fix the text.** This is the answer almost every time: the rules table above says what each rule wants.
2. **Or add an allow entry** to `allow/<area>.json` (the area of the file, or `twins` for a twin string) when the text
   is right as written, with a reason that says why (below).

`copyLint.test.mjs` fails if `baseline/` comes back, and `--write-baseline` exits 2. During the item 6 review, per-area
baseline files froze the findings that predated the lint until each review lane fixed its area; 6 S20 retired them.

## Allow entries

`allow/<area>.json` excuses findings that are right as written (a quoted name of other software, a rule-shaped false
positive). Each entry needs a reason, and an entry that matches nothing fails the test:

```json
[
  {
    "file": "docs/robot-setup.md",
    "rule": "oxford-comma",
    "text": "Telemetry, live and graphable",
    "reason": "Not a list: an appositive phrase after Telemetry"
  }
]
```

`text` is the whole string (`--json` prints it in full; `in:` cuts it at 200 characters), or the match alone, which
then covers every string with that match in the file; an optional `match` narrows an entry to one match of the string.
An allow entry covers every occurrence in its file, and only findings of its own area: an entry for a twin string goes
in `allow/twins.json`.

## Files

| File | What |
|---|---|
| `lint.mjs` | The CLI and the run (walker, areas, allow entries). |
| `rules.mjs` | The rules (pure: `checkText(text, ctx)`). |
| `extract.mjs` | The text extractors (TypeScript, Java, Markdown, HTML, package.json). |
| `spelling.json`, `terms.json` | The word lists (`terms.json` `programs` keys them by program). |
| `program-nouns.json` | The program-noun ledger: hard-coded program nouns per file, only going down. |
| `areas.json` | Areas, their globs and lanes, and the twins. |
| `allow/` | Reasoned exceptions, one file per area. |

Tests: `app/tests/copyLint.test.mjs` (this lint over the repo), `app/tests/copy-lint/` (rules and extractors),
`app/tests/docAnchors.test.mjs` (Help links from the app land on a heading), and `app/tests/harnessStrings.test.mjs`
(every label the UI audit harness finds by text still exists).
