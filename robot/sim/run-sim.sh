#!/usr/bin/env sh
# Builds and runs the Kinetic robot simulator (no Gradle; plain javac).
# Usage: ./run-sim.sh [--port 5810] [--fallback-port 5812] [--port-busy] [--coexist ID,ID,...] [--source <TeamCode dir>]
#          [--storage <dir>] [--examples <dir>] [--demo-gamepad] [--profile demo|drive|mechanisms|template]
#          [--motor-catalog <file>]
#          [--seed <n>] [--hubs 1-4] [--faults all|NAME,NAME,...] [--sim-camera] [--tag-layout <file>]
#          [--no-fake-limelight]
#          [--headless] [--speed max|<n>] [--physics-flywheel] [--low-battery]
#          [--season <file>|none] [--season-param <name>=<value>] [--local-only] [--exit-with-parent]
# The first run copies the example Auto Builder files (robot/sim/assets/kinetic, or --examples) into <storage>/autos.
# --demo-gamepad starts with the "Sim/Demo gamepad" toggle on: the Controllers page shows moving demo input (the robot does not move).
# --fallback-port is the port used when --port is in use; --port-busy holds --port with a stand-in server that answers 404
# (to try the fallback); --coexist reports these tool ids (for example ftcDashboard,panels) in hello.coexist (without
# it the list is empty).
# --local-only listens on 127.0.0.1 only; --exit-with-parent stops when standard input closes (the Kinetic app, which
# ships the simulator as a jar made by app/scripts/build-sim.mjs, passes both).
# --interop-demo adds synthetic stand-ins for other FTC libraries, mirrored through Kinetic's adapters (com.kinetic.adapt,
# compiled in): an FTC Dashboard-style packet and field drawing (Dash/* and Field/Dash/Overlay), and an autoTransition
# ("Driver TeleOp") on "Route Chooser Auto"; without it every default topic stays as it was.
# --profile demo (the default) is the demo robot; drive adds the "Kinetic Drive Tuning" OpMode on a simulated mecanum
# drive (Drive Tuning tests end to end, the drive simulator faults); mechanisms adds "Kinetic Mechanism Tuning" with a
# simulated lift (liftLeft, liftRight, limit switch liftDown), arm, wrist servo, and launcher on three hubs (the
# mechanism tests end to end, simFault, and simDrag). --motor-catalog is the motor catalog the physics profiles read
# (passed automatically as app/shared/motorCatalog.json when that file exists).
# --profile template is the Kinetic starter template's robot in place of the demo robot: the drive profile's mecanum
# plant with no game mechanisms, the template's topic names, its OpModes ("TeleOp", "Auto", "Vision check", and
# "Kinetic Drive Tuning"), and its tunables from app/tests/fixtures/template/RobotConstants.java, which this script then
# compiles against the FTC SDK stubs in robot/sdkstubs. Its Auto Builder files (robot/sim/assets/template/kinetic) are
# the default --examples, its default --storage is robot/sim/data/template (so its autos are installed apart from the
# demo's), and it gets no season pack unless --season is given.
# The fake team classes in robot/sim/test/com/kinetic/sim/fakes (synthetic, no JUnit) are compiled in too, so a drive
# test's testRebuild can build them (the app's synthetic projects in app/tests/fixtures/drive/projects hold copies).
# --seed seeds every noise source (default 12345 for the demo, 1 for the other profiles).
# --hubs sets how many hubs the robot has (default 2: "Control Hub" and "Expansion Hub 2"; 3 with --profile mechanisms;
# 1 is the Control Hub only; 3 and 4 add "Expansion Hub 3" and a long-named fourth hub, for layout checks).
# --faults turns the Sim/Fault/* toggles on at start (all, or any of brownout, hubUnresponsive, overCurrent,
# oldFirmware, hubWarning), repeats the brownout, and makes the hubs after the Control Hub report bulk reads OFF, for
# UI audits (without it every hub reports AUTO); the toggles and the "Sim/Loop delay ms" number can also be changed from
# the app.
# The demo battery rests at 12.9 V and sags and drains only while motors run; --low-battery makes it rest at 12.35 V, so
# the low-battery notice and warnings show.
# --headless makes every timer read simulated time, so a run with the same --seed gives the same output; --speed max
# skips the pacing sleep (as fast as the laptop runs), and --speed <n> runs at n times real time (0.1 to 100).
# --physics-flywheel puts the flywheel on a motor plant whose game pieces take energy from it, on the simulated battery,
# held by KineticMechanismControl (gains "Flywheel") in RUN_WITHOUT_ENCODER, with a hood servo and Sim/Shooter/ExitSpeed;
# with --profile mechanisms the launcher gets the same load, so a BURST shows speed dips.
# <storage>/FIRST/matchlogs gets one synthetic match log the first time (for the Logs page).
# --sim-camera lets the simulated camera ("Limelight 3A (estimate)") decide which tags the Limelight sees; without it,
# the camera's detections, std devs, and MegaTag 1 pose follow the Limelight's own target check.
# --tag-layout <file> (needs --sim-camera) replaces the demo tags with the posed tags of a tag layout file, for example
# app/src/field/tagLayouts/decode.json; the fake stream draws each tag the camera reports as its outline and id.
# A fake Limelight REST server starts on a free local port, and Kinetic's /limelight/api proxy points at it (status,
# results, hwreport, pipeline-atindex, pipeline-switch, and capture-snapshot); --no-fake-limelight turns it off.
# --season <file> reads a season pack (kinetic.season/1): the AUTO notices and auto-stop use its AUTO seconds, the
# Kinetic Auto robot holds at most its possession max and starts with its preload, Sim/Held is published, and
# Shooter/Shots gets the launchCount role. --season-param <name>=<value> sets a pack param (repeatable; a later one
# wins): tipThreshold turns on the demo CELL model (Sim/Score/Tips and Sim/Score/CellCount, labeled "demo model"), and
# firstTipLaunches sets the pieces for the first tip. Unless --season is given, this script passes
# app/shared/seasons/ftc-2026-biobuzz.season.json with the demo model's made-up tip counts (firstTipLaunches=5,
# tipThreshold=10; a --season-param of yours wins); --season none runs without a pack.
# Every other argument is passed through to the simulator as it is.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ROBOT="$(dirname "$HERE")"
OUT="$HERE/out"

# ---- find a JDK: JAVA_HOME, PATH, macOS java_home, then the usual install folders (Temurin, Microsoft, Zulu,
# Corretto, Linux packages, and Android Studio's bundled JBR).  Prefers JDK 17 (what FTC builds with), then 21.
is_jdk() { [ -n "$1" ] && { [ -x "$1/bin/javac" ] || [ -x "$1/bin/javac.exe" ]; }; }
jdk_major() {
  v="$(sed -n 's/^JAVA_VERSION="\([^"]*\)".*/\1/p' "$1/release" 2>/dev/null | head -n 1)"
  case "$v" in
    1.*) v="${v#1.}"; echo "${v%%[!0-9]*}" ;;
    [0-9]*) echo "${v%%[!0-9]*}" ;;
    *) echo 0 ;;
  esac
}
rank() { # lower is better
  case "$1" in 17) echo 0 ;; 21) echo 1 ;; *) if [ "$1" -ge 11 ] 2>/dev/null; then echo $((2 + $1)); else echo 1000; fi ;; esac
}
BEST=""
BEST_RANK=100000
consider() {
  is_jdk "$1" || return 0
  r="$(rank "$(jdk_major "$1")")"
  if [ "$r" -lt "$BEST_RANK" ]; then BEST="$1"; BEST_RANK="$r"; fi
}

consider "$JAVA_HOME"
if command -v javac >/dev/null 2>&1; then
  j="$(command -v javac)"
  # follow symlinks (e.g. /usr/bin/javac -> /usr/lib/jvm/.../bin/javac) when readlink -f exists
  j="$(readlink -f "$j" 2>/dev/null || echo "$j")"
  consider "$(dirname "$(dirname "$j")")"
fi
if [ -x /usr/libexec/java_home ]; then
  consider "$(/usr/libexec/java_home -v 17 2>/dev/null || true)"
  consider "$(/usr/libexec/java_home 2>/dev/null || true)"
fi
for d in \
  /Library/Java/JavaVirtualMachines/*/Contents/Home \
  "/Applications/Android Studio.app/Contents/jbr/Contents/Home" \
  "$HOME/Applications/Android Studio.app/Contents/jbr/Contents/Home" \
  /usr/lib/jvm/* \
  /opt/android-studio/jbr \
  "$HOME/android-studio/jbr" \
  /c/Program\ Files/Eclipse\ Adoptium/* \
  /c/Program\ Files/Microsoft/jdk-* \
  /c/Program\ Files/Zulu/* \
  /c/Program\ Files/Amazon\ Corretto/* \
  /c/Program\ Files/Java/* \
  "/c/Program Files/Android/Android Studio/jbr"; do
  if [ -d "$d" ]; then consider "$d"; fi
done
if [ -n "$LOCALAPPDATA" ] && command -v cygpath >/dev/null 2>&1; then
  consider "$(cygpath -u "$LOCALAPPDATA")/Programs/Android Studio/jbr"
fi

if [ -z "$BEST" ]; then
  echo "No Java Development Kit (JDK) found. The simulator needs JDK 17 (the version FTC builds with)." >&2
  echo "Install Eclipse Temurin 17 (https://adoptium.net) or Android Studio, or set JAVA_HOME to a JDK folder, then run this script again." >&2
  exit 1
fi
if [ -x "$BEST/bin/javac" ]; then JAVAC="$BEST/bin/javac"; JAVA="$BEST/bin/java"; else JAVAC="$BEST/bin/javac.exe"; JAVA="$BEST/bin/java.exe"; fi
echo "Using Java $(jdk_major "$BEST") from $BEST"

rm -rf "$OUT"
mkdir -p "$OUT"
find "$ROBOT/src/com/kinetic" -maxdepth 1 -name '*.java' > "$OUT/sources.txt"
find "$ROBOT/src/com/kinetic/core" "$ROBOT/src/com/kinetic/auto" "$ROBOT/src/com/kinetic/tuning" \
  "$ROBOT/src/com/kinetic/adapt" "$HERE/src" \
  -name '*.java' >> "$OUT/sources.txt"
if [ -d "$HERE/test/com/kinetic/sim/fakes" ]; then
  find "$HERE/test/com/kinetic/sim/fakes" -name '*.java' >> "$OUT/sources.txt"
fi
# --profile template: the template's RobotConstants (the fixture copy), against the FTC SDK stubs it imports
PROFILE=
PREV=
for a in "$@"; do
  if [ "$PREV" = "--profile" ]; then PROFILE="$a"; fi
  PREV="$a"
done
if [ "$PROFILE" = "template" ]; then
  CONSTANTS="$(dirname "$ROBOT")/app/tests/fixtures/template/RobotConstants.java"
  if [ -f "$CONSTANTS" ]; then
    echo "$CONSTANTS" >> "$OUT/sources.txt"
    "$JAVAC" -encoding UTF-8 -source 8 -target 8 -Xlint:-options -sourcepath "$ROBOT/sdkstubs" -d "$OUT" \
      @"$OUT/sources.txt"
  else
    echo "No $CONSTANTS here: the template profile runs without the template's tunables."
    "$JAVAC" -encoding UTF-8 -source 8 -target 8 -Xlint:-options -d "$OUT" @"$OUT/sources.txt"
  fi
else
  "$JAVAC" -encoding UTF-8 -source 8 -target 8 -Xlint:-options -d "$OUT" @"$OUT/sources.txt"
fi

# the season pack (one file, read in place) and the demo model's made-up tip counts, unless --season is given; they go
# first, so a --season-param of the caller's wins
SEASON="$(dirname "$ROBOT")/app/shared/seasons/ftc-2026-biobuzz.season.json"
case " $* " in
  *" --season "*) ;;
  *) if [ -f "$SEASON" ] && [ "$PROFILE" != "template" ]; then
       set -- --season "$SEASON" --season-param firstTipLaunches=5 --season-param tipThreshold=10 "$@"
     fi ;;
esac
CATALOG="$(dirname "$ROBOT")/app/shared/motorCatalog.json"
case " $* " in
  *" --motor-catalog "*) ;;
  *) if [ -f "$CATALOG" ]; then set -- "$@" --motor-catalog "$CATALOG"; fi ;;
esac
case " $* " in
  *" --storage "*) exec "$JAVA" -cp "$OUT" com.kinetic.sim.KineticSim "$@" ;;
  *) DATA="$HERE/data"
     if [ "$PROFILE" = "template" ]; then DATA="$HERE/data/template"; fi
     exec "$JAVA" -cp "$OUT" com.kinetic.sim.KineticSim "$@" --storage "$DATA" ;;
esac
