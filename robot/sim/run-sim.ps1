# Builds and runs the Kinetic robot simulator (no Gradle; plain javac).
# Usage: .\run-sim.ps1 [--port 5810] [--fallback-port 5812] [--port-busy] [--coexist ID,ID,...] [--source <TeamCode dir>]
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
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$robot = Split-Path -Parent $here
$out = Join-Path $here 'out'

function Get-JdkMajor([string]$jdkHome) {
    # "release" holds JAVA_VERSION="17.0.12" (or "1.8.0_402" for Java 8); 0 when unknown
    $rel = Join-Path $jdkHome 'release'
    if (Test-Path $rel) {
        $line = Select-String -Path $rel -Pattern '^JAVA_VERSION="([^"]+)"' -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($line) {
            $v = $line.Matches[0].Groups[1].Value
            if ($v -match '^1\.(\d+)') { return [int]$Matches[1] }
            if ($v -match '^(\d+)') { return [int]$Matches[1] }
        }
    }
    return 0
}

function Find-Jdk {
    # A usable JDK has bin\javac.exe, bin\java.exe, and lib\jvm.cfg (a broken JAVA_HOME or a JRE is skipped).
    # Looks in JAVA_HOME, PATH, and the usual install folders: Eclipse Adoptium (Temurin), Microsoft, Azul Zulu,
    # Amazon Corretto, Oracle, and Android Studio's bundled JBR.  Prefers JDK 17 (what FTC builds with), then 21.
    $homes = New-Object System.Collections.Generic.List[object]
    function Add-Home([string]$path, [string]$from) {
        if ($path -and (Test-Path $path)) { $homes.Add([pscustomobject]@{ Path = (Resolve-Path $path).Path; From = $from }) }
    }
    Add-Home $env:JAVA_HOME 'JAVA_HOME'
    $onPath = Get-Command javac.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($onPath) { Add-Home (Split-Path -Parent (Split-Path -Parent $onPath.Source)) 'PATH' }
    $pf = @($env:ProgramFiles, ${env:ProgramW6432}) | Where-Object { $_ } | Select-Object -Unique
    foreach ($root in $pf) {
        foreach ($vendor in @('Eclipse Adoptium', 'Microsoft', 'Zulu', 'Azul\Zulu', 'Amazon Corretto', 'Java', 'BellSoft', 'Semeru')) {
            Get-ChildItem (Join-Path $root $vendor) -Directory -ErrorAction SilentlyContinue |
                ForEach-Object { Add-Home $_.FullName $vendor }
        }
        Add-Home (Join-Path $root 'Android\Android Studio\jbr') 'Android Studio'
    }
    if ($env:LOCALAPPDATA) {
        Add-Home (Join-Path $env:LOCALAPPDATA 'Programs\Android Studio\jbr') 'Android Studio'
        Get-ChildItem (Join-Path $env:LOCALAPPDATA 'JetBrains\Toolbox\apps') -Directory -Filter '*ndroid*' -ErrorAction SilentlyContinue |
            ForEach-Object { Get-ChildItem $_.FullName -Directory -Recurse -Depth 3 -Filter 'jbr' -ErrorAction SilentlyContinue } |
            ForEach-Object { Add-Home $_.FullName 'Android Studio (Toolbox)' }
    }
    $usable = $homes |
        Where-Object { (Test-Path (Join-Path $_.Path 'bin\javac.exe')) -and (Test-Path (Join-Path $_.Path 'bin\java.exe')) -and (Test-Path (Join-Path $_.Path 'lib\jvm.cfg')) } |
        ForEach-Object { $_ | Add-Member -NotePropertyName Major -NotePropertyValue (Get-JdkMajor $_.Path) -PassThru } |
        Sort-Object Path -Unique
    if (-not $usable) { return $null }
    # 17 first, then 21, then other versions from 11 up (lowest first), then anything else
    $rank = { param($m) if ($m -eq 17) { 0 } elseif ($m -eq 21) { 1 } elseif ($m -ge 11) { 2 + $m } else { 1000 - $m } }
    return $usable | Sort-Object @{ Expression = { & $rank $_.Major } }, @{ Expression = { if ($_.From -eq 'JAVA_HOME') { 0 } else { 1 } } } | Select-Object -First 1
}

$jdk = Find-Jdk
if (-not $jdk) {
    throw ("No Java Development Kit (JDK) found. The simulator needs JDK 17 (the version FTC builds with). " +
        "Install Eclipse Temurin 17 (https://adoptium.net) or Android Studio, or set JAVA_HOME to a JDK folder, then run this script again.")
}
$javac = Join-Path $jdk.Path 'bin\javac.exe'
$java = Join-Path $jdk.Path 'bin\java.exe'
Write-Host ("Using Java {0} from {1} ({2})" -f $(if ($jdk.Major) { $jdk.Major } else { '?' }), $jdk.Path, $jdk.From)

$sources = @()
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic') -Filter *.java -File
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic\core') -Filter *.java -File -Recurse
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic\auto') -Filter *.java -File -Recurse
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic\tuning') -Filter *.java -File -Recurse
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic\adapt') -Filter *.java -File -Recurse
$sources += Get-ChildItem (Join-Path $here 'src') -Filter *.java -File -Recurse
$fakes = Join-Path $here 'test\com\kinetic\sim\fakes'
if (Test-Path $fakes) { $sources += Get-ChildItem $fakes -Filter *.java -File -Recurse }
# --profile template: the template's RobotConstants (the fixture copy), against the FTC SDK stubs it imports
$simProfile = $null
for ($i = 0; $i -lt $args.Count - 1; $i++) { if ($args[$i] -eq '--profile') { $simProfile = $args[$i + 1] } }
$stubArgs = @()
if ($simProfile -eq 'template') {
    $constants = Join-Path (Split-Path -Parent $robot) 'app\tests\fixtures\template\RobotConstants.java'
    if (Test-Path $constants) {
        $sources += Get-Item $constants
        $stubArgs = @('-sourcepath', 'robot\sdkstubs')
    } else {
        Write-Host "No $constants here: the template profile runs without the template's tunables."
    }
}
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $out | Out-Null
$argFile = Join-Path $out 'sources.txt'
# Java on Windows reads its command line and an argument file in the laptop's code page, which cannot hold every folder
# name (for example a Chinese one, or an umlaut).  So javac and java run in Kinetic's own folder and get every path in it
# relative to that; a path you typed that is outside it goes on as a full path.
$top = Split-Path -Parent $robot
$from = (Get-Location -PSProvider FileSystem).ProviderPath
function Get-JavaPath([string]$path) {
    $full = [IO.Path]::GetFullPath([IO.Path]::Combine($from, $path))
    if ($full.StartsWith($top.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $full.Substring($top.TrimEnd('\').Length + 1) }
    return $full
}
$sources | ForEach-Object { '"' + ((Get-JavaPath $_.FullName) -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile

$simArgs = @($args)
# the season pack (one file, read in place) and the demo model's made-up tip counts, unless --season is given; they go
# first, so a --season-param of the caller's wins
$season = Join-Path (Split-Path -Parent $robot) 'app\shared\seasons\ftc-2026-biobuzz.season.json'
if ((-not ($simArgs -contains '--season')) -and ($simProfile -ne 'template') -and (Test-Path $season)) {
    $simArgs = @('--season', $season, '--season-param', 'firstTipLaunches=5', '--season-param', 'tipThreshold=10') + $simArgs
}
if (-not ($simArgs -contains '--storage')) {
    $data = Join-Path $here 'data'
    if ($simProfile -eq 'template') { $data = Join-Path $data 'template' }
    $simArgs += @('--storage', $data)
}
$catalog = Join-Path (Split-Path -Parent $robot) 'app\shared\motorCatalog.json'
if ((-not ($simArgs -contains '--motor-catalog')) -and (Test-Path $catalog)) { $simArgs += @('--motor-catalog', $catalog) }
for ($i = 0; $i -lt $simArgs.Count - 1; $i++) {
    $isPath = @('--source', '--storage', '--examples', '--motor-catalog', '--tag-layout', '--season') -contains $simArgs[$i]
    if ($isPath -and $simArgs[$i + 1] -ne 'none') { $simArgs[$i + 1] = Get-JavaPath $simArgs[$i + 1] }
}
Push-Location -LiteralPath $top
try {
    & $javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options @stubArgs -d (Get-JavaPath $out) "@$(Get-JavaPath $argFile)"
    if ($LASTEXITCODE -ne 0) { throw "javac failed" }
    & $java -cp (Get-JavaPath $out) com.kinetic.sim.KineticSim @simArgs
} finally {
    Pop-Location
}
