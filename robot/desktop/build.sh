#!/usr/bin/env sh
# Builds and tests the Kinetic desktop SDK (the FTC simulator's stand-ins for the SDK classes that need Android).
#   1. Takes FIRST's FTC SDK classes from the local Gradle cache (each module's AAR, classes.jar plus its libs/); nothing
#      is downloaded and nothing is copied into the repo (it all goes to robot/desktop/out, which git ignores).
#   2. Generates the R classes FIRST's classes read (com.qualcomm.robotcore.R and the others) from the AARs' R.txt
#      with tools/GenerateR.java, into out/r (a robot gets them from the app build; the simulator from the team's R.jar).
#   3. Compiles robot/desktop/config/src (the robot configuration reader), Kinetic's physics (robot/sim/src/com/kinetic/
#      sim/physics plus the two robot library classes it uses, compiled from where they are, never copied), and
#      robot/desktop/sdk/src (every lane's sources, including the Android stand-ins) as Java 8 against those jars.
#   4. Compiles robot/desktop/fixtures (FIRST's sample OpModes), Kinetic's robot library (robot/src/com/kinetic), and
#      robot/desktop/test against the desktop SDK FIRST on the classpath, then FIRST's jars, the way the simulator
#      loads them (the desktop SDK shadows a real class of the same name).
#   5. Compiles the OpMode host (robot/desktop/host/src) and its tests (robot/desktop/host/test).
#   6. Packs the desktop jar the app ships for Run in simulator (out/dist, see below), with no FIRST class in it.
#   7. Runs every *Test class under robot/desktop/test and robot/desktop/host/test with JUnit 4 (from the Gradle cache,
#      as robot/test does).
# Quiet: the full log is robot/desktop/out/test.log, and the last line is OK or FAIL.
# Usage: ./build.sh [--verbose] [--sdk-version 12.0.0] [--jar-only]
# --jar-only stops after step 6 (the release jobs use it; the tests run in CI).
# KINETIC_DESKTOP_LIB_JARS (optional): library jars, separated by the platform's path separator (for example a
# project's Pedro Pathing, NextFTC, or Sloth jars). The drift tests scan them for references into the desktop SDK and
# check the desktop SDK's library replacements against them, and the tests run with them on the class path, as a
# team's code does.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out"
VERSION="${KINETIC_FTC_SDK_VERSION:-12.0.0}"
VERBOSE=""
JAR_ONLY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --verbose) VERBOSE=1; shift ;;
    --jar-only) JAR_ONLY=1; shift ;;
    --sdk-version) [ $# -ge 2 ] || { echo "FAIL: --sdk-version needs a version such as 12.0.0"; exit 2; }; VERSION="$2"; shift 2 ;;
    *) echo "FAIL: unknown argument $1 (use --verbose, --sdk-version <version>, or --jar-only)"; exit 2 ;;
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
mkdir -p "$SDKJ/libs"
SDK_JARS=""
AARS=""
for m in RobotCore Hardware Vision FtcCommon RobotServer Blocks OnBotJava Inspection; do
  aar="$(find "$M2/org.firstinspires.ftc/$m/$VERSION" -name "$m-$VERSION.aar" 2>/dev/null | head -n 1)"
  [ -n "$aar" ] || fail "FTC SDK $VERSION ($m) is not in the Gradle cache ($M2). Build an FTC project that uses SDK $VERSION once, then run this again."
  AARS="$AARS$SEP$(wp "$aar")"
  if [ ! -f "$SDKJ/$m.jar" ] || [ "$aar" -nt "$SDKJ/$m.jar" ]; then
    x="$SDKJ/x-$m"
    rm -rf "$x" && mkdir -p "$x"
    (cd "$x" && "$JAR" xf "$(wp "$aar")" classes.jar libs) || fail "Could not read $aar"
    [ -f "$x/classes.jar" ] || fail "$aar has no classes.jar"
    if [ -d "$x/libs" ]; then
      for l in "$x"/libs/*.jar; do
        case "$(basename "$l")" in javac.jar) ;; *) cp "$l" "$SDKJ/libs/" ;; esac  # OnBotJava's compiler is not needed
      done
    fi
    mv "$x/classes.jar" "$SDKJ/$m.jar"
    rm -rf "$x"
  fi
  SDK_JARS="$SDK_JARS$SEP$(wp "$SDKJ/$m.jar")"
done
SDK_JARS="${SDK_JARS#"$SEP"}"
AARS="${AARS#"$SEP"}"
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
TESTCP="$(wp "$JUNIT")$SEP$(wp "$HAMCREST")"

LOG="$OUT/test.log"
for d in r-src r config physics sdk fixtures kinetic test host host-test sim-root dist; do rm -rf "${OUT:?}/$d"; mkdir -p "$OUT/$d"; done
: > "$LOG"

# javac over every .java file under a folder (quoted: a folder name may contain spaces)
compile() { # <name> <source folder> <out folder> <classpath> [more source files]
  _name="$1"; _out="$3"; _cp="${4:-}"
  find "$2" -name '*.java' > "$OUT/$_name-list.txt"
  if [ $# -gt 4 ]; then shift 4; printf '%s\n' "$@" >> "$OUT/$_name-list.txt"; fi
  if [ ! -s "$OUT/$_name-list.txt" ]; then echo "($_name: no sources)" >> "$LOG"; return 0; fi
  if [ -n "$WIN" ]; then cygpath -m -f "$OUT/$_name-list.txt" | sed 's/.*/"&"/' > "$OUT/$_name-sources.txt"
  else sed 's/.*/"&"/' "$OUT/$_name-list.txt" > "$OUT/$_name-sources.txt"; fi
  echo "== javac $_name ($(wc -l < "$OUT/$_name-list.txt" | tr -d ' ') files)" >> "$LOG"
  # run from out/: on an error javac may leave a javac.*.args file in its working folder
  if [ -n "$_cp" ]; then set -- -cp "$_cp"; else set --; fi  # the generated R classes and the config reader need none
  (cd "$OUT" && "$JAVAC" --release 8 -encoding UTF-8 -nowarn -Xlint:none -XDsuppressNotes -implicit:none "$@" \
    -d "$(wp "$_out")" @"$(wp "$OUT/$_name-sources.txt")") >> "$LOG" 2>&1
}
SDKOUT="$(wp "$OUT/sdk")"
ROUT="$(wp "$OUT/r")"
CONFIGOUT="$(wp "$OUT/config")"
PHYSICSOUT="$(wp "$OUT/physics")"
FIXOUT="$(wp "$OUT/fixtures")"
TESTOUT="$(wp "$OUT/test")"
HOSTOUT="$(wp "$OUT/host")"
HOSTTESTOUT="$(wp "$OUT/host-test")"
KINETICOUT="$(wp "$OUT/kinetic")"
echo "== R classes from the AARs" >> "$LOG"
# shellcheck disable=SC2086
(IFS="$SEP"; "$JAVA" "$(wp "$HERE/tools/GenerateR.java")" "$(wp "$OUT/r-src")" $AARS) >> "$LOG" 2>&1 \
  || { tail -n 30 "$LOG"; fail "the R classes could not be generated from the AARs (log: $LOG)"; }
compile r "$OUT/r-src" "$OUT/r" "" || { tail -n 30 "$LOG"; fail "the generated R classes did not compile (log: $LOG)"; }
compile config "$HERE/config/src" "$OUT/config" "" || { tail -n 30 "$LOG"; fail "the robot configuration reader did not compile (log: $LOG)"; }
# Kinetic's physics (MotorModel, BatteryModel, the plants), which the desktop SDK's binding layer drives
ROBOT="$(dirname "$HERE")"
compile physics "$ROBOT/sim/src/com/kinetic/sim/physics" "$OUT/physics" "" "$ROBOT/src/com/kinetic/core/Json.java" "$ROBOT/src/com/kinetic/core/SimHandler.java" || { tail -n 30 "$LOG"; fail "Kinetic's physics (robot/sim/src/com/kinetic/sim/physics) did not compile (log: $LOG)"; }
compile sdk "$HERE/sdk/src" "$OUT/sdk" "$ROUT$SEP$PHYSICSOUT$SEP$SDK_JARS" || { [ -n "$VERBOSE" ] && cat "$LOG" || tail -n 30 "$LOG"; fail "desktop SDK did not compile (log: $LOG)"; }
compile fixtures "$HERE/fixtures" "$OUT/fixtures" "$SDKOUT$SEP$ROUT$SEP$SDK_JARS" || { tail -n 30 "$LOG"; fail "fixtures did not compile against the desktop SDK (log: $LOG)"; }
# Kinetic's robot library must keep compiling against the desktop SDK plus FIRST's jars (the simulator runs it)
compile kinetic "$(dirname "$HERE")/src/com/kinetic" "$OUT/kinetic" "$SDKOUT$SEP$ROUT$SEP$SDK_JARS" || { tail -n 30 "$LOG"; fail "Kinetic's robot library (robot/src/com/kinetic) did not compile against the desktop SDK (log: $LOG)"; }
compile test "$HERE/test" "$OUT/test" "$SDKOUT$SEP$PHYSICSOUT$SEP$CONFIGOUT$SEP$FIXOUT$SEP$ROUT$SEP$SDK_JARS$SEP$TESTCP" || { tail -n 30 "$LOG"; fail "tests did not compile (log: $LOG)"; }
# the OpMode host (FS2) and its tests, which also use the desktop SDK's test helpers
compile host "$HERE/host/src" "$OUT/host" "$SDKOUT$SEP$PHYSICSOUT$SEP$CONFIGOUT$SEP$ROUT$SEP$SDK_JARS" || { tail -n 30 "$LOG"; fail "the OpMode host did not compile (log: $LOG)"; }
compile host-test "$HERE/host/test" "$OUT/host-test" "$HOSTOUT$SEP$TESTOUT$SEP$SDKOUT$SEP$PHYSICSOUT$SEP$CONFIGOUT$SEP$FIXOUT$SEP$ROUT$SEP$SDK_JARS$SEP$TESTCP" || { tail -n 30 "$LOG"; fail "the OpMode host tests did not compile (log: $LOG)"; }

# ---- the desktop jar for Run in simulator (the app ships out/dist in its robot-desktop folder)
# kinetic-desktop.jar: the configuration reader, Kinetic's physics (with Kinetic's own Json and SimHandler, which load
# ahead of a project's copy), the desktop SDK, and the host; never a FIRST class (those come from the team's own Gradle
# cache).  motorCatalog.json: the catalog the sim file's motors name.  kinetic-desktop.json: the library version the jar
# was built from (the app warns when a project's copy differs), the SDK version, and the Android classes the desktop SDK
# stands in for (the app's unsupported-code report lists files that use any other Android class).
DIST="$OUT/dist"
DESKTOP_JAR="$DIST/kinetic-desktop.jar"
echo "== jar $DESKTOP_JAR" >> "$LOG"
"$JAR" --create --file "$(wp "$DESKTOP_JAR")" -C "$CONFIGOUT" . -C "$PHYSICSOUT" . -C "$SDKOUT" . -C "$HOSTOUT" . >> "$LOG" 2>&1 \
  || { tail -n 30 "$LOG"; fail "the desktop jar could not be written (log: $LOG)"; }
cp "$(dirname "$ROBOT")/app/shared/motorCatalog.json" "$DIST/motorCatalog.json" || fail "app/shared/motorCatalog.json was not found"
LIB_VERSION="$(sed -n 's/.*public[[:space:]]*static[[:space:]]*final[[:space:]]*String[[:space:]]*VERSION[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$ROBOT/src/com/kinetic/core/KineticCore.java" | head -n 1)"
ANDROID_LIST="$(cd "$OUT/sdk" && find android -name '*.class' ! -name '*$*' | sed -e 's#\.class$##' -e 's#/#.#g' | LC_ALL=C sort)"
{
  printf '{\n  "format": 1,\n  "kineticVersion": "%s",\n  "ftcSdk": "%s",\n  "jar": "kinetic-desktop.jar",\n' "$LIB_VERSION" "$VERSION"
  printf '  "motorCatalog": "motorCatalog.json",\n  "android": ['
  first=1
  for c in $ANDROID_LIST; do
    if [ -n "$first" ]; then first=""; printf '\n    "%s"' "$c"; else printf ',\n    "%s"' "$c"; fi
  done
  printf '\n  ]\n}\n'
} > "$DIST/kinetic-desktop.json"
if [ -n "$JAR_ONLY" ]; then
  echo "desktop jar: $(wp "$DESKTOP_JAR")"
  echo "OK"
  exit 0
fi

CLASSES="$(for d in "$HERE/test" "$HERE/host/test"; do (cd "$d" && find . -name '*Test.java'); done | sed -e 's#^\./##' -e 's#\.java$##' -e 's#/#.#g' | sort)"
[ -n "$CLASSES" ] || fail "no *Test classes under $HERE/test"
LIBJARS="${KINETIC_DESKTOP_LIB_JARS:-}"
LIBCP=""; [ -n "$LIBJARS" ] && LIBCP="$SEP$LIBJARS"
# library jars run too (as in a team's APK), so the library replacements and the library boot tests are checked
RUNCP="$HOSTTESTOUT$SEP$HOSTOUT$SEP$TESTOUT$SEP$FIXOUT$SEP$SDKOUT$SEP$PHYSICSOUT$SEP$CONFIGOUT$SEP$ROUT$SEP$SDK_JARS$LIBCP$SEP$TESTCP"
# a java argument file: the class path appears more than once and is long (each line quoted; no backslashes)
{
  for a in -Xmx1g -Djava.awt.headless=true \
    "-Dkinetic.desktop.sdkClasses=$SDKOUT" "-Dkinetic.desktop.sdkJars=$SDK_JARS" "-Dkinetic.desktop.libJars=$LIBJARS" \
    "-Dkinetic.desktop.testDir=$(wp "$HERE/test")" "-Dkinetic.desktop.fixtures=$(wp "$HERE/fixtures")" \
    "-Dkinetic.desktop.sdkVersion=$VERSION" \
    "-Dkinetic.desktop.root=$(wp "$OUT/sim-root")" "-Dkinetic.desktop.codePath=$TESTOUT$SEP$HOSTTESTOUT$SEP$FIXOUT$SEP$SDK_JARS$LIBCP" \
    "-Dkinetic.desktop.values=$AARS" "-Dkinetic.desktop.config=$(wp "$HERE/fixtures/config/sample-robot.xml")" \
    "-Dkinetic.desktop.hostRunCp=$HOSTOUT$SEP$SDKOUT$SEP$PHYSICSOUT$SEP$CONFIGOUT$SEP$ROUT$SEP$FIXOUT$SEP$SDK_JARS$LIBCP" \
    "-Dkinetic.desktop.kineticLib=$KINETICOUT" \
    "-Dkinetic.desktop.e2eHost=com.kinetic.desktop.host.MechanismTuningHost" \
    -cp "$RUNCP"; do
    printf '"%s"\n' "$a"
  done
} > "$OUT/junit.args"
echo "== junit" >> "$LOG"
# shellcheck disable=SC2086
"$JAVA" @"$(wp "$OUT/junit.args")" org.junit.runner.JUnitCore $CLASSES >> "$LOG" 2>&1
RC=$?
[ -n "$VERBOSE" ] && cat "$LOG"
SKIPPED="$(grep -o 'SKIPPED (needs' "$LOG" | wc -l | tr -d ' ')"
[ $RC -eq 0 ] && [ "$SKIPPED" -gt 0 ] && fail "$SKIPPED tests were skipped because the desktop SDK's Android stand-ins did not load (log: $LOG)"
if [ $RC -eq 0 ]; then
  echo "desktop SDK (FTC SDK $VERSION): $(grep -E '^OK \(' "$LOG" | tail -n 1)"
  echo "OK"
  exit 0
fi
[ -n "$VERBOSE" ] || grep -E '^[0-9]+\) |^Tests run:|AssertionError|Exception' "$LOG" | head -n 40
fail "desktop SDK tests failed (log: $LOG)"
