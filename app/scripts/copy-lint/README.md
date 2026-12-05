# Copy lint

Checks the words Kinetic shows people: UI text, Electron dialogs, Java strings a team sees, the shipped guides, and the
package description. It enforces the house style (American English, the Oxford comma, sentence case, canonical terms)
and never rewrites a file: a person or an agent reads every finding in context and fixes the text, or excuses it with
a reasoned allow entry.

It runs inside `npm test` (`app/tests/copyLint.test.mjs`), so every branch gets it. Source: item 6 of the Kinetic plan
(`.claude/handoff/plans/item6-copy.md`, §2 for the rules and §4 for the lanes).

## Commands

Run these from `app/`.

| Command | What it does |
|---|---|
| `npm run lint:copy` | Every area. Prints each new finding and each stale entry; exit 1 if there is any. |
| `npm run lint:copy -- --area ui-ab` | One area (ids below). |
| `npm run lint:copy -- --area ui-ab --strict` | Ignores the baseline: the area's real state. A review lane is done when this prints 0 findings. |
| `npm run lint:copy -- --json` | The same result as JSON (findings, stale entries, per-area counts, time). |
| `npm run lint:copy -- --write-baseline` | Rewrites `baseline/<area>.json` from today's findings (all areas, or one with `--area`). |

A finding reads `file:line:col level rule match → suggestion`, then `in:` and the whole string when the string is
longer than the match. Exit codes: 0 clean; 1 new findings, stale entries, a file in no area
(or two), or an allow entry without a reason; 2 a bad option, an unknown area, or a JSON file that does not parse.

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

Warnings count as findings: they need a fix or an allow entry too. Text inside backticks, quotes, and bold UI paths
(`**Settings > Network**`) is skipped where the rule says so (`rules.mjs` has the details).

**Proper nouns** for `sentence-case` come from four places, so a new page, motor, season, or theme preset needs no
list edit: the nav labels in `app/src/pages/index.ts` (page names are written exactly as the nav shows them); names in
`app/shared` (motor vendors and models, season names, and the product name); the theme preset names in
`app/src/lib/themePresets.ts`; and `terms.json` (`properNouns` and the canonical terms).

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

## Baselines

`baseline/<area>.json` freezes the findings that existed when the lint arrived, so `npm test` passes on today's text
while the review lanes work through them. One entry per line:

```json
{"file":"docs/widgets.md","rule":"sentence-case","match":"Field & Vision","text":"Field & Vision"}
```

`text` is the whole string and `match` the part that broke the rule; `count` appears when the same finding occurs
more than once in the file. There are no line numbers, so edits elsewhere in a file do not disturb an entry. An area
with no findings has no baseline file. `--write-baseline` writes entries sorted by file, rule, text, and match, with
the keys always in that order, so a rewrite's diff shows exactly the findings that came or went.

- **A review lane (wave B)** fixes its area until `npm run lint:copy -- --area <id> --strict` prints 0 findings, then
  deletes `baseline/<id>.json`. That is what "done" means for an area.
- **Any lane that changes a baselined string** must remove that entry (the string no longer matches it, and
  `copyLint.test.mjs` fails on the stale entry). If the new text still breaks the rule, fix it or give it an allow
  entry; never re-baseline text you wrote.
- **New text never goes into a baseline.** A new finding fails `npm test`: fix the text, or add an allow entry.

### Refreshing the baselines after a rebase (orchestrator)

When this lint merges, or when a branch merges `main` with new strings before the lint turns strict (6 S20), refresh
the baselines and re-run the tests with one command from `app/`:

```
node scripts/copy-lint/lint.mjs --write-baseline && npm test
```

Review the `baseline/` diff before committing: it should show only the strings the merged lanes added.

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

## Strict mode (after 6 S20)

At the 1.8.0 copy review gate, 6 S20 deletes `baseline/` and `copyLint.test.mjs` reads only the allow files: from then
on every finding fails `npm test`, and the release workflow runs `npm test`.

## Files

| File | What |
|---|---|
| `lint.mjs` | The CLI and the run (walker, areas, baselines, allow entries). |
| `rules.mjs` | The rules (pure: `checkText(text, ctx)`). |
| `extract.mjs` | The text extractors (TypeScript, Java, Markdown, HTML, package.json). |
| `spelling.json`, `terms.json` | The word lists. |
| `areas.json` | Areas, their globs and lanes, and the twins. |
| `baseline/`, `allow/` | Per-area findings frozen today, and reasoned exceptions. |

Tests: `app/tests/copyLint.test.mjs` (this lint over the repo), `app/tests/copy-lint/` (rules and extractors),
`app/tests/docAnchors.test.mjs` (Help links from the app land on a heading), and `app/tests/harnessStrings.test.mjs`
(every label the UI audit harness finds by text still exists).
