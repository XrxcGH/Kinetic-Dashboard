#!/usr/bin/env sh
# Checks that the Kinetic examples compile as Java 8 against the Kinetic library and the FTC SDK stubs (robot/sdkstubs),
# without Android Studio, Gradle, or the FTC SDK. Nothing is run; the class files go to a temporary folder that is
# deleted afterward.
#
# Usage: sh check-examples.sh [<file or folder> ...]
#   Each argument is another .java file or folder to compile with the examples (for example, code the Mechanisms page
#   generated).
#
# Compiles: the library without com.kinetic.ftc (that package needs the real SDK), the stubs and their self-check
# (robot/sdkstubs/probe), and every .java file under robot/examples (samples/ and mechanisms/ too) except the ones in excluded_reason below.
# Exit code 0 when everything compiles, 1 otherwise.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ROBOT="$(dirname "$HERE")"
STUBS="$ROBOT/sdkstubs"

# Examples that need more than the library and the stubs, with the reason printed on every run.
excluded_reason() {
  case "$1" in
    KineticAutoExample.java) echo "needs com.kinetic.ftc.KineticAutoOpMode, the goBILDA Pinpoint driver, and the SDK navigation types" ;;
    KineticColorTuningExample.java) echo "needs the SDK vision classes (VisionPortal, ColorBlobLocatorProcessor, ColorRange, ImageRegion), the webcam name type, android.util.Size, and OpenCV's Scalar" ;;
    KineticVisionExample.java) echo "needs the SDK vision types (Limelight3A, VisionPortal, AprilTagProcessor, ColorBlobLocatorProcessor), which the stubs do not have" ;;
    *) echo "" ;;
  esac
}

# ---- find a JDK: the same search as robot/sim/run-sim.sh. Prefers JDK 17 (what FTC builds with), then 21.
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

if [ -z "$BEST" ]; then
  echo "No Java Development Kit (JDK) found. This check needs a JDK (17 is what FTC builds with)." >&2
  echo "Install Eclipse Temurin 17 (https://adoptium.net) or Android Studio, or set JAVA_HOME to a JDK folder, then run this script again." >&2
  exit 1
fi
if [ -x "$BEST/bin/javac" ]; then JAVAC="$BEST/bin/javac"; else JAVAC="$BEST/bin/javac.exe"; fi
MAJOR="$(jdk_major "$BEST")"
# --release 8 also checks that only Java 8 library calls are used; a Java 8 JDK has no --release, so it gets -source/-target.
if [ "$MAJOR" -ge 9 ] 2>/dev/null; then LEVEL="--release 8"; else LEVEL="-source 8 -target 8"; fi
if [ "$MAJOR" -gt 0 ] 2>/dev/null; then SHOWN="$MAJOR"; else SHOWN="?"; fi
echo "Using Java $SHOWN from $BEST, $LEVEL"

# On Windows (Git Bash, MSYS, Cygwin) javac.exe needs Windows paths inside the argument file.
native_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi
}
count() { if [ "$1" -eq 1 ]; then echo "1 $2"; else echo "$1 $2s"; fi; }

OUT="$(mktemp -d "${TMPDIR:-/tmp}/kinetic-check-examples-XXXXXXXX")"
# Ctrl+C or a kill exits (which runs the EXIT cleanup) instead of carrying on without the temp folder.
trap 'rm -rf "$OUT"' EXIT
trap 'exit 1' INT TERM
LIST="$OUT/files.txt"
SKIPPED="$OUT/skipped.txt"
EXAMPLES="$OUT/examples.txt"
: > "$LIST"; : > "$SKIPPED"; : > "$EXAMPLES"
mkdir -p "$OUT/classes"

find "$ROBOT/src/com/kinetic" -name '*.java' ! -path '*/com/kinetic/ftc/*' > "$OUT/library.txt"
find "$STUBS" -name '*.java' > "$OUT/stubs.txt"
LIB_N="$(wc -l < "$OUT/library.txt" | tr -d ' ')"
STUB_N="$(wc -l < "$OUT/stubs.txt" | tr -d ' ')"
PROBE_N="$(grep -c '/sdkstubs/probe/' "$OUT/stubs.txt" || true)"
if [ "$LIB_N" -eq 0 ] || [ "$STUB_N" -eq 0 ]; then echo "The library or the SDK stubs are missing under $ROBOT." >&2; exit 1; fi
cat "$OUT/library.txt" "$OUT/stubs.txt" >> "$LIST"

find "$HERE" -name '*.java' | sort > "$OUT/found.txt"
while IFS= read -r f; do
  if [ -n "$(excluded_reason "$(basename "$f")")" ]; then echo "$f" >> "$SKIPPED"; else echo "$f" >> "$EXAMPLES"; fi
done < "$OUT/found.txt"
for e in "$@"; do
  if [ -d "$e" ]; then find "$e" -name '*.java' | sort >> "$EXAMPLES"
  elif [ -f "$e" ]; then echo "$e" >> "$EXAMPLES"
  else echo "Not found: $e" >&2; exit 1
  fi
done
cat "$EXAMPLES" >> "$LIST"

ARGS="$OUT/sources.txt"
: > "$ARGS"
while IFS= read -r f; do printf '"%s"\n' "$(native_path "$f")" >> "$ARGS"; done < "$LIST"

set +e
# shellcheck disable=SC2086 # LEVEL holds two or four separate words
"$JAVAC" -encoding UTF-8 $LEVEL -proc:none -nowarn -Xlint:-options -d "$(native_path "$OUT/classes")" "@$(native_path "$ARGS")"
CODE=$?
set -e

relative() { case "$1" in "$ROBOT"/*) echo "robot${1#"$ROBOT"}" ;; *) echo "$1" ;; esac; }
echo "Library: $(count "$LIB_N" file) (without com.kinetic.ftc). SDK stubs: $(count $((STUB_N - PROBE_N)) file), plus $(count "$PROBE_N" 'self-check file') in sdkstubs/probe."
echo "Examples: $(count "$(wc -l < "$EXAMPLES" | tr -d ' ')" file)."
while IFS= read -r f; do echo "  $(relative "$f")"; done < "$EXAMPLES"
while IFS= read -r f; do echo "Skipped $(relative "$f"): $(excluded_reason "$(basename "$f")")."; done < "$SKIPPED"
if [ "$CODE" -ne 0 ]; then
  echo "check-examples: FAILED (see the javac errors above)."
  exit 1
fi
echo "check-examples: passed."
exit 0
