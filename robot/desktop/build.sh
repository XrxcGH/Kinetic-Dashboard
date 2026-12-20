#!/usr/bin/env sh
# Builds and tests the Kinetic desktop SDK (the FTC simulator's stand-ins for the SDK classes that need Android).
#   1. Takes FIRST's FTC SDK classes from the local Gradle cache (each module's AAR, classes.jar plus its libs/); nothing
#      is downloaded and nothing is copied into the repo (it all goes to robot/desktop/out, which git ignores).
#   2. Compiles robot/desktop/sdk/src (every lane's sources) as Java 8 against those jars.
#   3. Compiles robot/desktop/fixtures (FIRST's sample OpModes) and robot/desktop/test against the desktop SDK FIRST on
#      the classpath, then FIRST's jars, the way the simulator loads them (the desktop SDK shadows a real class of the
#      same name).
#   4. Runs every *Test class under robot/desktop/test with JUnit 4 (from the Gradle cache, as robot/test does).
# Quiet: the full log is robot/desktop/out/test.log, and the last line is OK or FAIL.
# Usage: ./build.sh [--verbose] [--sdk-version 12.0.0]
# KINETIC_DESKTOP_LIB_JARS (optional): more jars, separated by the platform's path separator, for the signature-drift
# test to scan for references into the desktop SDK (for example a project's Pedro Pathing or NextFTC jars).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out"
VERSION="${KINETIC_FTC_SDK_VERSION:-12.0.0}"
VERBOSE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --verbose) VERBOSE=1; shift ;;
    --sdk-version) [ $# -ge 2 ] || { echo "FAIL: --sdk-version needs a version such as 12.0.0"; exit 2; }; VERSION="$2"; shift 2 ;;
    *) echo "FAIL: unknown argument $1 (use --verbose or --sdk-version <version>)"; exit 2 ;;
  esac
done
fail() { echo "$1"; echo "FAIL"; exit 1; }

# ---- a JDK 17 (what FTC builds with): JAVA_HOME, then javac on PATH, then the usual Windows folder
JAVAC=""
if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/javac" ]; then JAVAC="$JAVA_HOME/bin/javac"; JAVA="$JAVA_HOME/bin/java"; JAR="$JAVA_HOME/bin/jar"
elif [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/javac.exe" ]; then JAVAC="$JAVA_HOME/bin/javac.exe"; JAVA="$JAVA_HOME/bin/java.exe"; JAR="$JAVA_HOME/bin/jar.exe"
elif command -v javac >/dev/null 2>&1; then JAVAC="javac"; JAVA="java"; JAR="jar"
else
  for d in /c/Program\ Files/Eclipse\ Adoptium/jdk-17* /c/Program\ Files/Eclipse\ Adoptium/*; do
    if [ -x "$d/bin/javac.exe" ]; then JAVAC="$d/bin/javac.exe"; JAVA="$d/bin/java.exe"; JAR="$d/bin/jar.exe"; break; fi
  done
fi
[ -n "$JAVAC" ] || fail "No Java Development Kit (JDK) found. Install JDK 17 or set JAVA_HOME, then run this again."

# a Windows JDK (Git Bash, MSYS, Cygwin) needs ';' and Windows paths; elsewhere ':'
SEP=":"
case "$(uname -s 2>/dev/null)" in MINGW* | MSYS* | CYGWIN*) SEP=";" ;; esac
case "$JAVAC" in *.exe) SEP=";" ;; esac
WIN=""
if [ "$SEP" = ";" ] && command -v cygpath >/dev/null 2>&1; then WIN=1; fi
wp() { if [ -n "$WIN" ]; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }

GRADLE_HOME="${GRADLE_USER_HOME:-$HOME/.gradle}"
M2="$GRADLE_HOME/caches/modules-2/files-2.1"
JUNIT="$(find "$M2/junit/junit/4.13.2" -name 'junit-4.13.2.jar' 2>/dev/null | head -n 1)"
HAMCREST="$(find "$M2/org.hamcrest/hamcrest-core/1.3" -name 'hamcrest-core-1.3.jar' 2>/dev/null | head -n 1)"
[ -n "$JUNIT" ] && [ -n "$HAMCREST" ] || fail "JUnit 4.13.2 and hamcrest-core 1.3 were not found under $M2. Build any FTC robot project once with Gradle, then run this again."

# ---- FIRST's FTC SDK classes from the Gradle cache (extracted once per AAR into out/sdk-jars/<version>)
SDKJ="$OUT/sdk-jars/$VERSION"
mkdir -p "$SDKJ/libs" "$SDKJ/compile-only"
SDK_JARS=""
for m in RobotCore Hardware Vision FtcCommon RobotServer Blocks OnBotJava Inspection; do
  aar="$(find "$M2/org.firstinspires.ftc/$m/$VERSION" -name "$m-$VERSION.aar" 2>/dev/null | head -n 1)"
  [ -n "$aar" ] || fail "FTC SDK $VERSION ($m) is not in the Gradle cache ($M2). Build an FTC project that uses SDK $VERSION once, then run this again."
  if [ ! -f "$SDKJ/$m.jar" ] || [ "$aar" -nt "$SDKJ/$m.jar" ]; then
    x="$SDKJ/x-$m"
    rm -rf "$x" && mkdir -p "$x"
    (cd "$x" && "$JAR" xf "$(wp "$aar")" classes.jar libs assets/java/android.jar) || fail "Could not read $aar"
    [ -f "$x/classes.jar" ] || fail "$aar has no classes.jar"
    if [ -d "$x/libs" ]; then
      for l in "$x"/libs/*.jar; do
        case "$(basename "$l")" in javac.jar) ;; *) cp "$l" "$SDKJ/libs/" ;; esac  # OnBotJava's compiler is not needed
      done
    fi
    # OnBotJava carries Android's API stubs; used only to compile when no lane has added the android.* stand-ins yet
    [ -f "$x/assets/java/android.jar" ] && cp "$x/assets/java/android.jar" "$SDKJ/compile-only/android.jar"
    mv "$x/classes.jar" "$SDKJ/$m.jar"
    rm -rf "$x"
  fi
  SDK_JARS="$SDK_JARS$SEP$(wp "$SDKJ/$m.jar")"
done
SDK_JARS="${SDK_JARS#"$SEP"}"
# FIRST's vision module needs OpenFTC's AprilTag, EasyOpenCV, and OpenCV classes (AARs in the cache; newest version)
for dep in apriltag easyopencv opencv-repackaged-bundled-dylibs; do
  aar="$(find "$M2/org.openftc/$dep" -name "$dep-*.aar" 2>/dev/null | sort | tail -n 1)"
  [ -n "$aar" ] || fail "OpenFTC's $dep is not in the Gradle cache ($M2). Build an FTC project that uses SDK $VERSION once, then run this again."
  j="$SDKJ/libs/openftc-$dep.jar"
  if [ ! -f "$j" ] || [ "$aar" -nt "$j" ]; then
    x="$SDKJ/x-$dep"
    rm -rf "$x" && mkdir -p "$x"
    (cd "$x" && "$JAR" xf "$(wp "$aar")" classes.jar) || fail "Could not read $aar"
    [ -f "$x/classes.jar" ] || fail "$aar has no classes.jar"
    mv "$x/classes.jar" "$j"
    rm -rf "$x"
  fi
done
for l in "$SDKJ"/libs/*.jar; do [ -f "$l" ] && SDK_JARS="$SDK_JARS$SEP$(wp "$l")"; done
# the SDK's plain-Java dependencies that FTC projects pull from Maven (AppUtil's dates use ThreeTen's backport)
for dep in "org.threeten/threetenbp:threetenbp-*-no-tzdb.jar"; do
  j="$(find "$M2/${dep%%:*}" -name "${dep#*:}" 2>/dev/null | sort | tail -n 1)"
  [ -n "$j" ] && SDK_JARS="$SDK_JARS$SEP$(wp "$j")"
done
COMPILE_EXTRA=""
if [ ! -f "$HERE/sdk/src/android/content/Context.java" ] && [ -f "$SDKJ/compile-only/android.jar" ]; then
  COMPILE_EXTRA="$SEP$(wp "$SDKJ/compile-only/android.jar")"
fi
TESTCP="$(wp "$JUNIT")$SEP$(wp "$HAMCREST")"

LOG="$OUT/test.log"
rm -rf "$OUT/sdk" "$OUT/fixtures" "$OUT/test"
mkdir -p "$OUT/sdk" "$OUT/fixtures" "$OUT/test"
: > "$LOG"

# javac over every .java file under a folder (quoted: a folder name may contain spaces)
compile() { # <name> <source folder> <out folder> <classpath>
  find "$2" -name '*.java' > "$OUT/$1-list.txt"
  if [ ! -s "$OUT/$1-list.txt" ]; then echo "($1: no sources)" >> "$LOG"; return 0; fi
  if [ -n "$WIN" ]; then cygpath -m -f "$OUT/$1-list.txt" | sed 's/.*/"&"/' > "$OUT/$1-sources.txt"
  else sed 's/.*/"&"/' "$OUT/$1-list.txt" > "$OUT/$1-sources.txt"; fi
  echo "== javac $1 ($(wc -l < "$OUT/$1-list.txt" | tr -d ' ') files)" >> "$LOG"
  # run from out/: on an error javac may leave a javac.*.args file in its working folder
  (cd "$OUT" && "$JAVAC" --release 8 -encoding UTF-8 -nowarn -Xlint:none -XDsuppressNotes -implicit:none -cp "$4" \
    -d "$(wp "$3")" @"$(wp "$OUT/$1-sources.txt")") >> "$LOG" 2>&1
}
SDKOUT="$(wp "$OUT/sdk")"
compile sdk "$HERE/sdk/src" "$OUT/sdk" "$SDK_JARS$COMPILE_EXTRA" || { [ -n "$VERBOSE" ] && cat "$LOG" || tail -n 30 "$LOG"; fail "desktop SDK did not compile (log: $LOG)"; }
compile fixtures "$HERE/fixtures" "$OUT/fixtures" "$SDKOUT$SEP$SDK_JARS$COMPILE_EXTRA" || { tail -n 30 "$LOG"; fail "fixtures did not compile against the desktop SDK (log: $LOG)"; }
compile test "$HERE/test" "$OUT/test" "$SDKOUT$SEP$(wp "$OUT/fixtures")$SEP$SDK_JARS$SEP$TESTCP$COMPILE_EXTRA" || { tail -n 30 "$LOG"; fail "tests did not compile (log: $LOG)"; }

CLASSES="$(cd "$HERE/test" && find . -name '*Test.java' | sed -e 's#^\./##' -e 's#\.java$##' -e 's#/#.#g' | sort)"
[ -n "$CLASSES" ] || fail "no *Test classes under $HERE/test"
RUNCP="$(wp "$OUT/test")$SEP$(wp "$OUT/fixtures")$SEP$SDKOUT$SEP$SDK_JARS$SEP$TESTCP"
echo "== junit" >> "$LOG"
# shellcheck disable=SC2086
"$JAVA" -Xmx1g -Djava.awt.headless=true \
  "-Dkinetic.desktop.sdkClasses=$SDKOUT" "-Dkinetic.desktop.sdkJars=$SDK_JARS" \
  "-Dkinetic.desktop.libJars=${KINETIC_DESKTOP_LIB_JARS:-}" "-Dkinetic.desktop.testDir=$(wp "$HERE/test")" \
  "-Dkinetic.desktop.fixtures=$(wp "$HERE/fixtures")" "-Dkinetic.desktop.sdkVersion=$VERSION" \
  -cp "$RUNCP" org.junit.runner.JUnitCore $CLASSES >> "$LOG" 2>&1
RC=$?
[ -n "$VERBOSE" ] && cat "$LOG"
if [ $RC -eq 0 ]; then
  SKIPPED="$(grep -o 'SKIPPED (needs' "$LOG" | wc -l | tr -d ' ')"
  NOTE=""; [ "$SKIPPED" -gt 0 ] && NOTE=", $SKIPPED skipped until the Android stand-ins (lane FS1b) are present"
  echo "desktop SDK (FTC SDK $VERSION): $(grep -E '^OK \(' "$LOG" | tail -n 1)$NOTE"
  echo "OK"
  exit 0
fi
[ -n "$VERBOSE" ] || grep -E '^[0-9]+\) |^Tests run:|AssertionError|Exception' "$LOG" | head -n 40
fail "desktop SDK tests failed (log: $LOG)"
