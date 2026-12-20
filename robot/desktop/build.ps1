# Builds and tests the Kinetic desktop SDK (the FTC simulator's stand-ins for the SDK classes that need Android).
# Windows twin of build.sh; both do the same steps:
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
# Usage: .\build.ps1 [-Verbose] [-SdkVersion 12.0.0] [-JarOnly]
# -JarOnly stops after step 6 (the release jobs use it; the tests run in CI).
# KINETIC_DESKTOP_LIB_JARS (optional): library jars, separated by ';' (for example a project's Pedro Pathing, NextFTC,
# or Sloth jars). The drift tests scan them for references into the desktop SDK and check the desktop SDK's library
# replacements against them, and the tests run with them on the class path, as a team's code does.
[CmdletBinding()]
param([string]$SdkVersion = $(if ($env:KINETIC_FTC_SDK_VERSION) { $env:KINETIC_FTC_SDK_VERSION } else { '12.0.0' }),
    [switch]$JarOnly)
$ErrorActionPreference = 'Stop'
$verbose = $PSBoundParameters.ContainsKey('Verbose')
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $here 'out'
$log = Join-Path $out 'test.log'

function Stop-Build([string]$message) {
    Write-Output $message
    Write-Output 'FAIL'
    exit 1
}

function Find-Java([string]$tool) {
    # a usable JDK has bin\<tool>.exe and lib\jvm.cfg (a broken JAVA_HOME is skipped)
    $homes = @()
    if ($env:JAVA_HOME) { $homes += $env:JAVA_HOME }
    $homes += Get-ChildItem 'C:\Program Files\Eclipse Adoptium' -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name | ForEach-Object { $_.FullName }
    foreach ($h in $homes) {
        if ((Test-Path (Join-Path $h "bin\$tool.exe")) -and (Test-Path (Join-Path $h 'lib\jvm.cfg'))) {
            return (Join-Path $h "bin\$tool.exe")
        }
    }
    $onPath = Get-Command $tool -ErrorAction SilentlyContinue
    if ($onPath) { return $onPath.Source }
    return $null
}
$javac = Find-Java 'javac'
$java = Find-Java 'java'
$jar = Find-Java 'jar'
if (-not $javac -or -not $java -or -not $jar) {
    Stop-Build 'No Java Development Kit (JDK) found. Install JDK 17 or set JAVA_HOME, then run this again.'
}

$gradleHome = if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { Join-Path $env:USERPROFILE '.gradle' }
$m2 = Join-Path $gradleHome 'caches\modules-2\files-2.1'
function Find-Jar([string]$folder, [string]$filter) {
    $hit = Get-ChildItem (Join-Path $m2 $folder) -Recurse -Filter $filter -File -ErrorAction SilentlyContinue |
        Sort-Object Name | Select-Object -Last 1
    if ($hit) { return $hit.FullName }
    return $null
}
$junit = Find-Jar 'junit\junit\4.13.2' 'junit-4.13.2.jar'
$hamcrest = Find-Jar 'org.hamcrest\hamcrest-core\1.3' 'hamcrest-core-1.3.jar'
if (-not $junit -or -not $hamcrest) {
    Stop-Build "JUnit 4.13.2 and hamcrest-core 1.3 were not found under $m2. Build any FTC robot project once with Gradle, then run this again."
}

# ---- FIRST's FTC SDK classes from the Gradle cache (extracted once per AAR into out/sdk-jars/<version>)
$sdkj = Join-Path $out "sdk-jars\$SdkVersion"
New-Item -ItemType Directory -Force (Join-Path $sdkj 'libs') | Out-Null
$sdkJars = @()
$aars = @()
foreach ($m in 'RobotCore', 'Hardware', 'Vision', 'FtcCommon', 'RobotServer', 'Blocks', 'OnBotJava', 'Inspection') {
    $aar = Get-ChildItem (Join-Path $m2 "org.firstinspires.ftc\$m\$SdkVersion") -Recurse -Filter "$m-$SdkVersion.aar" -File -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if (-not $aar) {
        Stop-Build "FTC SDK $SdkVersion ($m) is not in the Gradle cache ($m2). Build an FTC project that uses SDK $SdkVersion once, then run this again."
    }
    $aars += $aar.FullName
    $target = Join-Path $sdkj "$m.jar"
    if (-not (Test-Path $target) -or $aar.LastWriteTime -gt (Get-Item $target).LastWriteTime) {
        $x = Join-Path $sdkj "x-$m"
        if (Test-Path $x) { Remove-Item -Recurse -Force $x }
        New-Item -ItemType Directory -Force $x | Out-Null
        Push-Location $x
        $ErrorActionPreference = 'Continue' # jar warns on stderr about entries a module does not have
        try { & $jar xf $aar.FullName classes.jar libs 2>&1 | Out-Null } finally {
            $ErrorActionPreference = 'Stop'
            Pop-Location
        }
        if (-not (Test-Path (Join-Path $x 'classes.jar'))) { Stop-Build "$($aar.FullName) has no classes.jar" }
        $libs = Join-Path $x 'libs'
        if (Test-Path $libs) {
            # OnBotJava's compiler is not needed
            Get-ChildItem $libs -Filter *.jar -File | Where-Object { $_.Name -ne 'javac.jar' } |
                ForEach-Object { Copy-Item $_.FullName (Join-Path $sdkj 'libs') -Force }
        }
        Move-Item (Join-Path $x 'classes.jar') $target -Force
        Remove-Item -Recurse -Force $x
    }
    $sdkJars += $target
}
# FIRST's vision module needs OpenFTC's AprilTag, EasyOpenCV, and OpenCV classes (AARs in the cache; newest version)
foreach ($dep in 'apriltag', 'easyopencv', 'opencv-repackaged-bundled-dylibs') {
    $aar = Get-ChildItem (Join-Path $m2 "org.openftc\$dep") -Recurse -Filter "$dep-*.aar" -File -ErrorAction SilentlyContinue |
        Sort-Object Name | Select-Object -Last 1
    if (-not $aar) {
        Stop-Build "OpenFTC's $dep is not in the Gradle cache ($m2). Build an FTC project that uses SDK $SdkVersion once, then run this again."
    }
    $target = Join-Path $sdkj "libs\openftc-$dep.jar"
    if (-not (Test-Path $target) -or $aar.LastWriteTime -gt (Get-Item $target).LastWriteTime) {
        $x = Join-Path $sdkj "x-$dep"
        if (Test-Path $x) { Remove-Item -Recurse -Force $x }
        New-Item -ItemType Directory -Force $x | Out-Null
        Push-Location $x
        $ErrorActionPreference = 'Continue'
        try { & $jar xf $aar.FullName classes.jar 2>&1 | Out-Null } finally {
            $ErrorActionPreference = 'Stop'
            Pop-Location
        }
        if (-not (Test-Path (Join-Path $x 'classes.jar'))) { Stop-Build "$($aar.FullName) has no classes.jar" }
        Move-Item (Join-Path $x 'classes.jar') $target -Force
        Remove-Item -Recurse -Force $x
    }
}
$sdkJars += Get-ChildItem (Join-Path $sdkj 'libs') -Filter *.jar -File | Sort-Object Name | ForEach-Object { $_.FullName }
# the SDK's plain-Java dependencies that FTC projects pull from Maven (AppUtil's dates use ThreeTen's backport)
$threeten = Find-Jar 'org.threeten\threetenbp' 'threetenbp-*-no-tzdb.jar'
if ($threeten) { $sdkJars += $threeten }
$sdkCp = $sdkJars -join ';'
$testCp = "$junit;$hamcrest"

foreach ($d in 'r-src', 'r', 'config', 'physics', 'sdk', 'fixtures', 'kinetic', 'test', 'host', 'host-test', 'sim-root', 'dist') {
    $p = Join-Path $out $d
    if (Test-Path $p) { Remove-Item -Recurse -Force $p }
    New-Item -ItemType Directory -Force $p | Out-Null
}
Set-Content -Encoding UTF8 $log ''

# javac over every .java file under a folder; returns $true when it compiled
function Invoke-Javac([string]$name, [string]$source, [string]$classes, [string]$classpath, [string[]]$extra = @()) {
    $files = @(Get-ChildItem $source -Filter *.java -File -Recurse -ErrorAction SilentlyContinue) + @($extra | ForEach-Object { Get-Item $_ })
    if ($files.Count -eq 0) { Add-Content -Encoding UTF8 $log "($name`: no sources)"; return $true }
    $argFile = Join-Path $out "$name-sources.txt"
    $files | ForEach-Object { '"' + ($_.FullName -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile
    Add-Content -Encoding UTF8 $log "== javac $name ($($files.Count) files)"
    # run from out\: on an error javac may leave a javac.*.args file in its working folder
    Push-Location $out
    try {
        $ErrorActionPreference = 'Continue'
        $cpArgs = if ($classpath) { @('-cp', $classpath) } else { @() }
        & $javac --release 8 -encoding UTF-8 -nowarn -Xlint:none -XDsuppressNotes -implicit:none @cpArgs -d $classes "@$argFile" 2>&1 |
            ForEach-Object { "$_" } | Add-Content -Encoding UTF8 $log
        $ok = $LASTEXITCODE -eq 0
    } finally {
        $ErrorActionPreference = 'Stop'
        Pop-Location
    }
    return $ok
}
function Show-LogTail { Get-Content $log -Tail 30 | ForEach-Object { Write-Output $_ } }

$rSrc = Join-Path $out 'r-src'
$rOut = Join-Path $out 'r'
$configOut = Join-Path $out 'config'
$physicsOut = Join-Path $out 'physics'
$sdkOut = Join-Path $out 'sdk'
$fixturesOut = Join-Path $out 'fixtures'
$kineticOut = Join-Path $out 'kinetic'
$testOut = Join-Path $out 'test'
$hostOut = Join-Path $out 'host'
$hostTestOut = Join-Path $out 'host-test'
Add-Content -Encoding UTF8 $log '== R classes from the AARs'
$ErrorActionPreference = 'Continue'
& $java (Join-Path $here 'tools\GenerateR.java') $rSrc @aars 2>&1 | ForEach-Object { "$_" } | Add-Content -Encoding UTF8 $log
$rc = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($rc -ne 0) { Show-LogTail; Stop-Build "the R classes could not be generated from the AARs (log: $log)" }
if (-not (Invoke-Javac 'r' $rSrc $rOut '')) { Show-LogTail; Stop-Build "the generated R classes did not compile (log: $log)" }
if (-not (Invoke-Javac 'config' (Join-Path $here 'config\src') $configOut '')) {
    Show-LogTail
    Stop-Build "the robot configuration reader did not compile (log: $log)"
}
# Kinetic's physics (MotorModel, BatteryModel, the plants), which the desktop SDK's binding layer drives
$robotDir = Split-Path -Parent $here
$physicsUses = @((Join-Path $robotDir 'src\com\kinetic\core\Json.java'), (Join-Path $robotDir 'src\com\kinetic\core\SimHandler.java'))
if (-not (Invoke-Javac 'physics' (Join-Path $robotDir 'sim\src\com\kinetic\sim\physics') $physicsOut '' $physicsUses)) {
    Show-LogTail
    Stop-Build "Kinetic's physics (robot/sim/src/com/kinetic/sim/physics) did not compile (log: $log)"
}
if (-not (Invoke-Javac 'sdk' (Join-Path $here 'sdk\src') $sdkOut "$rOut;$physicsOut;$sdkCp")) {
    if ($verbose) { Get-Content $log } else { Show-LogTail }
    Stop-Build "desktop SDK did not compile (log: $log)"
}
if (-not (Invoke-Javac 'fixtures' (Join-Path $here 'fixtures') $fixturesOut "$sdkOut;$rOut;$sdkCp")) {
    Show-LogTail
    Stop-Build "fixtures did not compile against the desktop SDK (log: $log)"
}
# Kinetic's robot library must keep compiling against the desktop SDK plus FIRST's jars (the simulator runs it)
if (-not (Invoke-Javac 'kinetic' (Join-Path (Split-Path -Parent $here) 'src\com\kinetic') $kineticOut "$sdkOut;$rOut;$sdkCp")) {
    Show-LogTail
    Stop-Build "Kinetic's robot library (robot/src/com/kinetic) did not compile against the desktop SDK (log: $log)"
}
if (-not (Invoke-Javac 'test' (Join-Path $here 'test') $testOut "$sdkOut;$physicsOut;$configOut;$fixturesOut;$rOut;$sdkCp;$testCp")) {
    Show-LogTail
    Stop-Build "tests did not compile (log: $log)"
}
# the OpMode host (FS2) and its tests, which also use the desktop SDK's test helpers
if (-not (Invoke-Javac 'host' (Join-Path $here 'host\src') $hostOut "$sdkOut;$physicsOut;$configOut;$rOut;$sdkCp")) {
    Show-LogTail
    Stop-Build "the OpMode host did not compile (log: $log)"
}
if (-not (Invoke-Javac 'host-test' (Join-Path $here 'host\test') $hostTestOut "$hostOut;$testOut;$sdkOut;$physicsOut;$configOut;$fixturesOut;$rOut;$sdkCp;$testCp")) {
    Show-LogTail
    Stop-Build "the OpMode host tests did not compile (log: $log)"
}

# ---- the desktop jar for Run in simulator (the app ships out/dist in its robot-desktop folder)
# kinetic-desktop.jar: the configuration reader, Kinetic's physics (with Kinetic's own Json and SimHandler, which load
# ahead of a project's copy), the desktop SDK, and the host; never a FIRST class (those come from the team's own Gradle
# cache).  motorCatalog.json: the catalog the sim file's motors name.  kinetic-desktop.json: the library version the jar
# was built from (the app warns when a project's copy differs), the SDK version, and the Android classes the desktop SDK
# stands in for (the app's unsupported-code report lists files that use any other Android class).
$dist = Join-Path $out 'dist'
$desktopJar = Join-Path $dist 'kinetic-desktop.jar'
Add-Content -Encoding UTF8 $log "== jar $desktopJar"
$ErrorActionPreference = 'Continue'
& $jar --create --file $desktopJar -C $configOut . -C $physicsOut . -C $sdkOut . -C $hostOut . 2>&1 |
    ForEach-Object { "$_" } | Add-Content -Encoding UTF8 $log
$rc = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($rc -ne 0) { Show-LogTail; Stop-Build "the desktop jar could not be written (log: $log)" }
Copy-Item (Join-Path (Split-Path -Parent $robotDir) 'app\shared\motorCatalog.json') (Join-Path $dist 'motorCatalog.json')
$core = Get-Content (Join-Path $robotDir 'src\com\kinetic\core\KineticCore.java') -Raw
$libVersion = if ($core -match 'public\s+static\s+final\s+String\s+VERSION\s*=\s*"([^"]+)"') { $Matches[1] } else { '' }
$androidRoot = Join-Path $sdkOut 'android'
$android = @(Get-ChildItem $androidRoot -Filter *.class -File -Recurse | Where-Object { $_.Name -notmatch '\$' } |
    ForEach-Object { 'android.' + (($_.FullName.Substring($androidRoot.Length + 1) -replace '\.class$', '') -replace '[\\/]', '.') } |
    Sort-Object)
$info = [ordered]@{ format = 1; kineticVersion = $libVersion; ftcSdk = $SdkVersion; jar = 'kinetic-desktop.jar';
    motorCatalog = 'motorCatalog.json'; android = $android }
# LF and no byte order mark, as build.sh writes it
$json = ($info | ConvertTo-Json -Depth 3) -replace "`r`n", "`n"
[System.IO.File]::WriteAllText((Join-Path $dist 'kinetic-desktop.json'), $json + "`n", (New-Object System.Text.UTF8Encoding $false))
if ($JarOnly) {
    Write-Output "desktop jar: $desktopJar"
    Write-Output 'OK'
    exit 0
}

$testDir = Join-Path $here 'test'
$hostTestDir = Join-Path $here 'host\test'
$classes = @(@(foreach ($dir in $testDir, $hostTestDir) {
    Get-ChildItem $dir -Filter '*Test.java' -File -Recurse | ForEach-Object {
        $rel = $_.FullName.Substring($dir.Length + 1)
        ($rel -replace '\.java$', '') -replace '[\\/]', '.'
    }
}) | Sort-Object)
if ($classes.Count -eq 0) { Stop-Build "no *Test classes under $testDir" }
$libJars = if ($env:KINETIC_DESKTOP_LIB_JARS) { $env:KINETIC_DESKTOP_LIB_JARS.Trim(';') } else { '' }
$libCp = if ($libJars) { ";$libJars" } else { '' }
# library jars run too (as in a team's APK), so the library replacements and the library boot tests are checked
$runCp = "$hostTestOut;$hostOut;$testOut;$fixturesOut;$sdkOut;$physicsOut;$configOut;$rOut;$sdkCp$libCp;$testCp"
# A java argument file: the class path appears more than once and is long (forward slashes; a backslash escapes there)
$runArgs = Join-Path $out 'junit.args'
@(
    '-Xmx1g', '-Djava.awt.headless=true',
    "-Dkinetic.desktop.sdkClasses=$sdkOut", "-Dkinetic.desktop.sdkJars=$sdkCp", "-Dkinetic.desktop.libJars=$libJars",
    "-Dkinetic.desktop.testDir=$testDir", "-Dkinetic.desktop.fixtures=$(Join-Path $here 'fixtures')",
    "-Dkinetic.desktop.sdkVersion=$SdkVersion",
    # what the simulated robot sees: its storage root, the code a dex scan walks, FIRST's resources, the active config
    "-Dkinetic.desktop.root=$(Join-Path $out 'sim-root')",
    "-Dkinetic.desktop.codePath=$testOut;$hostTestOut;$fixturesOut;$sdkCp$libCp",
    "-Dkinetic.desktop.values=$($aars -join ';')",
    "-Dkinetic.desktop.config=$(Join-Path $here 'fixtures\config\sample-robot.xml')",
    # the headless host test starts the host in its own JVM with this class path and Kinetic's library
    "-Dkinetic.desktop.hostRunCp=$hostOut;$sdkOut;$physicsOut;$configOut;$rOut;$fixturesOut;$sdkCp$libCp",
    "-Dkinetic.desktop.kineticLib=$kineticOut",
    # Mechanism Tuning end to end: the host in its own JVM (MechanismTuningEndToEndTest)
    "-Dkinetic.desktop.e2eHost=com.kinetic.desktop.host.MechanismTuningHost",
    '-cp', $runCp
) | ForEach-Object { '"' + ($_ -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $runArgs
Add-Content -Encoding UTF8 $log '== junit'
$ErrorActionPreference = 'Continue'
& $java "@$runArgs" org.junit.runner.JUnitCore @classes 2>&1 | ForEach-Object { "$_" } | Add-Content -Encoding UTF8 $log
$rc = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($verbose) { Get-Content $log }
$text = Get-Content $log -Raw
$skipped = ([regex]::Matches($text, 'SKIPPED \(needs')).Count
if ($rc -eq 0 -and $skipped -gt 0) {
    Stop-Build "$skipped tests were skipped because the desktop SDK's Android stand-ins did not load (log: $log)"
}
if ($rc -eq 0) {
    $okLine = (Select-String -Path $log -Pattern '^OK \(' | Select-Object -Last 1).Line
    Write-Output "desktop SDK (FTC SDK $SdkVersion): $okLine"
    Write-Output 'OK'
    exit 0
}
if (-not $verbose) {
    Select-String -Path $log -Pattern '^[0-9]+\) |^Tests run:|AssertionError|Exception' | Select-Object -First 40 |
        ForEach-Object { Write-Output $_.Line }
}
Stop-Build "desktop SDK tests failed (log: $log)"
