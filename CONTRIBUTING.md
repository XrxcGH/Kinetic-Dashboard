# Contributing to Kinetic

Thank you for helping. Kinetic has three parts that change together: the desktop app (`app/`), the robot library that FTC teams put in their own code (`robot/`), and the user guide (`docs/`). Read [DESIGN.md](DESIGN.md) first: it shows how the parts fit, the decisions behind them, and what has and has not been checked on a real robot.

## Before you start

- Read the [Code of Conduct](CODE_OF_CONDUCT.md).
- For anything larger than a small fix, open an issue first so we can agree on the change.
- Report security problems, and anything that makes a robot move when it should not, privately as [SECURITY.md](SECURITY.md) says, never in a public issue.

## Set up

You need:

- **Node.js 24** for the app. The app's tests load TypeScript through Node's built-in type stripping, so older versions do not work.
- **For the robot library:** Windows, PowerShell, and a JDK 17 (Eclipse Temurin works). The test scripts find JUnit 4.13.2 and Hamcrest 1.3 in the Gradle cache, which building any FTC project fills; [`.github/workflows/ci.yml`](.github/workflows/ci.yml) shows how to download them instead.

The app, from `app/`:

```sh
npm ci                   # install the exact dependencies
npm run dev              # run from source with hot reload
npm test                 # the unit tests, the copy lint among them
npm run typecheck        # both TypeScript projects
npm run build:renderer   # the renderer build
```

The robot library, from the repository root in PowerShell:

```powershell
./robot/test/run-tests.ps1            # the library's JUnit tests
./robot/test/compile-ftc.ps1          # the whole library compiles against the FTC SDK, and its SDK checks pass
./robot/sim/run-sim-tests.ps1         # the simulator's tests
./robot/examples/check-examples.ps1   # the examples compile against the library
```

No robot? Run the simulator (`robot/sim/run-sim.ps1`) and connect the app to `localhost`. To build the installers, see [Build the app](README.md#build-the-app).

The CI workflow runs the app tests, the type check, the renderer build, and the library tests on Windows, and the app tests and the type check on macOS, for every push and pull request. Run the simulator tests and the examples check yourself when your change touches them.

## Rules for changes

- **Keep the checks passing**, and add or update tests with the change.
- **Kinetic is for any FTC team.** No team's names, numbers, or robot data in the code, the defaults, the simulator, or the guides. The one example of a real team's robot lives in [`docs/examples/`](docs/examples/).
- **The robot library stays plain.** Java 8 language level, Android API 24, and no new dependency, so it builds in any FTC project.
- **One contract.** [`app/shared/protocol.ts`](app/shared/protocol.ts) is the contract between the app and the robot, and the Java side mirrors it by hand. Change both, and [`docs/protocol.md`](docs/protocol.md), together.
- **The Driver Station stays in charge.** Nothing may let Kinetic override the Driver Station or keep a robot moving after its commands stop. Anything that talks to the robot stays off in competition mode, because the FTC rules allow only the Driver Station on the robot's network during matches.
- **Words follow the house style:** American English, the Oxford comma, sentence case for labels and headings, no exclamation points, and no em or en dashes. The copy lint checks the app's text, the library's messages, and the guides; run `npm run lint:copy` from `app/`, and see [its README](app/scripts/copy-lint/README.md) for the rules.
- **Accessible in both modes.** Text and controls meet WCAG AA contrast in Ink (dark) and Paper (light), work from the keyboard, and never clip at a small window size or a large UI scale.
- **Update the guide.** A change people can see updates its page in [`docs/`](docs/) and adds a line under **Unreleased** in [`docs/changelog.md`](docs/changelog.md).

## Pull requests

The maintainer, Eric Dean, reviews every pull request. Pull requests merge with a merge commit only (squash and rebase merging are off), so your commits stay in the history as you wrote them: keep them few, and group related changes into one commit. `main` always builds, and every release is tagged on it.

## Commit messages

One line, `KEYWORD: Sentence-case summary`, with no period at the end. The summary says what a user sees, not how the code changed. The keywords:

| Keyword | Use it for |
|---|---|
| `ADD` | Something new: a feature, a page, a widget, or a file |
| `UPDATE` | A change to something that exists, or a dependency |
| `FIX` | A bug fix |
| `DOCS` | Documentation only |
| `TEST` | Tests only |
| `BUILD` | The build, packaging, the installers, or CI |
| `REMOVE` | Deleting a feature, a file, or an option |
| `MERGE` | A merge commit: `MERGE: <branch> into <branch>` |

For example: `FIX: OpMode step numbers sit in a ring, so they keep the Start button's AA contrast in the light theme`.

## Sign your work (DCO)

Kinetic uses the [Developer Certificate of Origin](https://developercertificate.org/) instead of a contributor license agreement. Every commit in a pull request from an outside contributor must carry a sign-off line:

```
Signed-off-by: Your Name <your email address>
```

`git commit -s` adds it from your git settings. A check on each pull request confirms it. If the check fails, run `git commit --amend -s` for the last commit (or `git rebase --signoff main` for every commit on your branch), then push again with `git push --force-with-lease`.

By signing off, you certify that you wrote the change or have the right to submit it under this repository's license, the [Apache License 2.0](LICENSE).
