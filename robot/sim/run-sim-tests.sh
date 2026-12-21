#!/usr/bin/env sh
# Compiles the Kinetic library (without com.kinetic.ftc), the simulator (robot/sim/src), and the simulator tests
# (robot/sim/test) with plain javac as Java 8, then runs every *Test class there with JUnit 4 (from the Gradle cache, as
# robot/test/run-tests.ps1 does).
# Usage: ./run-sim-tests.sh                       run the simulator tests
#        ./run-sim-tests.sh --fixtures <dir>      instead run FixtureGen (com.kinetic.sim.physics.FixtureGen), which writes
#                                                 synthetic known-truth fixtures (JSON) into <dir>
#        ./run-sim-tests.sh --fixtures <dir> --seed <n>   FixtureGen's seed (default 1)
# LegacyTopicsTest runs first: the topic registry is shared by every test in the JVM.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ROBOT="$(dirname "$HERE")"
TESTS="$HERE/test"
OUT="$HERE/out/tests"  # inside the ignored out folder; run-sim.sh compiles to out itself

FIXTURES=""
SEED=""
while [ $# -gt 0 ]; do
  case "$1" in
    --fixtures) [ $# -ge 2 ] || { echo "--fixtures needs a folder" >&2; exit 2; }; FIXTURES="$2"; shift 2 ;;
    --seed) [ $# -ge 2 ] || { echo "--seed needs a whole number" >&2; exit 2; }; SEED="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [ -n "$SEED" ] && [ -z "$FIXTURES" ]; then
  echo "--seed is for FixtureGen: use it with --fixtures <dir>" >&2
  exit 2
fi

# ---- a JDK: JAVA_HOME, then javac on PATH (JDK 17 is what FTC builds with)
if [ -n "$JAVA_HOME" ] && { [ -x "$JAVA_HOME/bin/javac" ] || [ -x "$JAVA_HOME/bin/javac.exe" ]; }; then
  if [ -x "$JAVA_HOME/bin/javac" ]; then JAVAC="$JAVA_HOME/bin/javac"; JAVA="$JAVA_HOME/bin/java";
  else JAVAC="$JAVA_HOME/bin/javac.exe"; JAVA="$JAVA_HOME/bin/java.exe"; fi
elif command -v javac >/dev/null 2>&1; then
  JAVAC="javac"; JAVA="java"
else
  for d in /c/Program\ Files/Eclipse\ Adoptium/jdk-17* /c/Program\ Files/Eclipse\ Adoptium/*; do
    if [ -x "$d/bin/javac.exe" ]; then JAVAC="$d/bin/javac.exe"; JAVA="$d/bin/java.exe"; break; fi
  done
fi
if [ -z "$JAVAC" ]; then
  echo "No Java Development Kit (JDK) found. Install JDK 17 or set JAVA_HOME, then run this again." >&2
  exit 1
fi

M2="$HOME/.gradle/caches/modules-2/files-2.1"
JUNIT="$(find "$M2/junit/junit/4.13.2" -name 'junit-4.13.2.jar' 2>/dev/null | head -n 1)"
HAMCREST="$(find "$M2/org.hamcrest/hamcrest-core/1.3" -name 'hamcrest-core-1.3.jar' 2>/dev/null | head -n 1)"
if [ -z "$JUNIT" ] || [ -z "$HAMCREST" ]; then
  echo "JUnit 4.13.2 and hamcrest-core 1.3 were not found under $M2. Build any FTC robot project (for example the FTC SDK quickstart) once with Gradle (it downloads them), then run this again." >&2
  exit 1
fi
# a Windows JDK (Git Bash, MSYS, Cygwin) needs ';' and Windows paths; elsewhere ':'
SEP=":"
case "$(uname -s 2>/dev/null)" in MINGW* | MSYS* | CYGWIN*) SEP=";" ;; esac
case "$JAVAC" in *.exe) SEP=";" ;; esac
WINPATHS=""
if [ "$SEP" = ";" ] && command -v cygpath >/dev/null 2>&1; then
  WINPATHS=1
  JUNIT="$(cygpath -m "$JUNIT")"; HAMCREST="$(cygpath -m "$HAMCREST")"
fi
CP="$JUNIT$SEP$HAMCREST"

rm -rf "$OUT"
mkdir -p "$OUT"
find "$ROBOT/src/com/kinetic" -name '*.java' -not -path '*/com/kinetic/ftc/*' > "$OUT/list.txt"
find "$HERE/src" "$TESTS" -name '*.java' >> "$OUT/list.txt"
# the template profile's RobotConstants (the fixture copy), against the FTC SDK stubs it imports (TemplateProfileTest)
CONSTANTS="$(dirname "$ROBOT")/app/tests/fixtures/template/RobotConstants.java"
STUBS="$ROBOT/sdkstubs"
if [ -f "$CONSTANTS" ]; then echo "$CONSTANTS" >> "$OUT/list.txt"; fi
if [ -n "$WINPATHS" ]; then STUBS="$(cygpath -m "$STUBS")"; fi
if [ -n "$WINPATHS" ]; then
  # a Windows javac reads the argument file itself, so it needs Windows paths
  cygpath -m -f "$OUT/list.txt" | sed 's/.*/"&"/' > "$OUT/sources.txt"
  OUT="$(cygpath -m "$OUT")"
else
  sed 's/.*/"&"/' "$OUT/list.txt" > "$OUT/sources.txt" # quoted: a folder name may contain spaces
fi
"$JAVAC" -encoding UTF-8 -source 8 -target 8 -Xlint:-options -cp "$CP" -sourcepath "$STUBS" -d "$OUT" \
  @"$OUT/sources.txt"

if [ -n "$FIXTURES" ]; then
  if [ -n "$SEED" ]; then
    exec "$JAVA" -cp "$OUT$SEP$CP" com.kinetic.sim.physics.FixtureGen "$FIXTURES" --seed "$SEED"
  fi
  exec "$JAVA" -cp "$OUT$SEP$CP" com.kinetic.sim.physics.FixtureGen "$FIXTURES"
fi

FIRST="com.kinetic.sim.LegacyTopicsTest"
CLASSES="$(cd "$TESTS" && find . -name '*Test.java' | sed -e 's#^\./##' -e 's#\.java$##' -e 's#/#.#g' | sort \
  | { grep -vx "$FIRST" || true; })"
if [ -f "$TESTS/com/kinetic/sim/LegacyTopicsTest.java" ]; then CLASSES="$FIRST $CLASSES"; fi
# shellcheck disable=SC2086
exec "$JAVA" -cp "$OUT$SEP$CP" org.junit.runner.JUnitCore $CLASSES
