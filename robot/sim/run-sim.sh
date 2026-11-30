#!/usr/bin/env sh
# Builds and runs the Kinetic robot simulator (no Gradle; plain javac).
# Usage: ./run-sim.sh [--port 5810] [--source <TeamCode dir>] [--storage <dir>]
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ROBOT="$(dirname "$HERE")"
OUT="$HERE/out"
JAVAC="${JAVA_HOME:+$JAVA_HOME/bin/}javac"
JAVA="${JAVA_HOME:+$JAVA_HOME/bin/}java"

rm -rf "$OUT"
mkdir -p "$OUT"
find "$ROBOT/src/com/kinetic" -maxdepth 1 -name '*.java' > "$OUT/sources.txt"
find "$ROBOT/src/com/kinetic/core" "$HERE/src" -name '*.java' >> "$OUT/sources.txt"
"$JAVAC" -encoding UTF-8 -source 8 -target 8 -Xlint:-options -d "$OUT" @"$OUT/sources.txt"

case " $* " in
  *" --storage "*) exec "$JAVA" -cp "$OUT" com.kinetic.sim.KineticSim "$@" ;;
  *) exec "$JAVA" -cp "$OUT" com.kinetic.sim.KineticSim "$@" --storage "$HERE/data" ;;
esac
