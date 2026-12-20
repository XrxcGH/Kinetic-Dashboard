# Builds and tests the Kinetic desktop SDK (the FTC simulator's stand-ins for the SDK classes that need Android).
# Windows twin of build.sh; both do the same steps:
#   1. Takes FIRST's FTC SDK classes from the local Gradle cache (each module's AAR, classes.jar plus its libs/); nothing
#      is downloaded and nothing is copied into the repo (it all goes to robot/desktop/out, which git ignores).
#   2. Compiles robot/desktop/sdk/src (every lane's sources) as Java 8 against those jars.
#   3. Compiles robot/desktop/fixtures (FIRST's sample OpModes) and robot/desktop/test against the desktop SDK FIRST on
#      the classpath, then FIRST's jars, the way the simulator loads them (the desktop SDK shadows a real class of the
#      same name).
#   4. Runs every *Test class under robot/desktop/test with JUnit 4 (from the Gradle cache, as robot/test does).
# Quiet: the full log is robot/desktop/out/test.log, and the last line is OK or FAIL.
# Usage: .\build.ps1 [-Verbose] [-SdkVersion 12.0.0]
# KINETIC_DESKTOP_LIB_JARS (optional): more jars, separated by ';', for the signature-drift test to scan for references
# into the desktop SDK (for example a project's Pedro Pathing or NextFTC jars).
[CmdletBinding()]
param([string]$SdkVersion = $(if ($env:KINETIC_FTC_SDK_VERSION) { $env:KINETIC_FTC_SDK_VERSION } else { '12.0.0' }))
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
New-Item -ItemType Directory -Force (Join-Path $sdkj 'libs'), (Join-Path $sdkj 'compile-only') | Out-Null
$sdkJars = @()
foreach ($m in 'RobotCore', 'Hardware', 'Vision', 'FtcCommon', 'RobotServer', 'Blocks', 'OnBotJava', 'Inspection') {
    $aar = Get-ChildItem (Join-Path $m2 "org.firstinspires.ftc\$m\$SdkVersion") -Recurse -Filter "$m-$SdkVersion.aar" -File -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if (-not $aar) {
        Stop-Build "FTC SDK $SdkVersion ($m) is not in the Gradle cache ($m2). Build an FTC project that uses SDK $SdkVersion once, then run this again."
    }
    $target = Join-Path $sdkj "$m.jar"
    if (-not (Test-Path $target) -or $aar.LastWriteTime -gt (Get-Item $target).LastWriteTime) {
        $x = Join-Path $sdkj "x-$m"
        if (Test-Path $x) { Remove-Item -Recurse -Force $x }
        New-Item -ItemType Directory -Force $x | Out-Null
        Push-Location $x
        $ErrorActionPreference = 'Continue' # jar warns on stderr about entries a module does not have
        try { & $jar xf $aar.FullName classes.jar libs assets/java/android.jar 2>&1 | Out-Null } finally {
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
        # OnBotJava carries Android's API stubs; used only to compile when no lane has added the android.* stand-ins yet
        $stubs = Join-Path $x 'assets\java\android.jar'
        if (Test-Path $stubs) { Copy-Item $stubs (Join-Path $sdkj 'compile-only\android.jar') -Force }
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
$compileExtra = ''
$stubJar = Join-Path $sdkj 'compile-only\android.jar'
if (-not (Test-Path (Join-Path $here 'sdk\src\android\content\Context.java')) -and (Test-Path $stubJar)) {
    $compileExtra = ";$stubJar"
}
$testCp = "$junit;$hamcrest"

foreach ($d in 'sdk', 'fixtures', 'test') {
    $p = Join-Path $out $d
    if (Test-Path $p) { Remove-Item -Recurse -Force $p }
    New-Item -ItemType Directory -Force $p | Out-Null
}
Set-Content -Encoding UTF8 $log ''

# javac over every .java file under a folder; returns $true when it compiled
function Invoke-Javac([string]$name, [string]$source, [string]$classes, [string]$classpath) {
    $files = @(Get-ChildItem $source -Filter *.java -File -Recurse -ErrorAction SilentlyContinue)
    if ($files.Count -eq 0) { Add-Content -Encoding UTF8 $log "($name`: no sources)"; return $true }
    $argFile = Join-Path $out "$name-sources.txt"
    $files | ForEach-Object { '"' + ($_.FullName -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile
    Add-Content -Encoding UTF8 $log "== javac $name ($($files.Count) files)"
    # run from out\: on an error javac may leave a javac.*.args file in its working folder
    Push-Location $out
    try {
        $ErrorActionPreference = 'Continue'
        & $javac --release 8 -encoding UTF-8 -nowarn -Xlint:none -XDsuppressNotes -implicit:none -cp $classpath -d $classes "@$argFile" 2>&1 |
            ForEach-Object { "$_" } | Add-Content -Encoding UTF8 $log
        $ok = $LASTEXITCODE -eq 0
    } finally {
        $ErrorActionPreference = 'Stop'
        Pop-Location
    }
    return $ok
}
function Show-LogTail { Get-Content $log -Tail 30 | ForEach-Object { Write-Output $_ } }

$sdkOut = Join-Path $out 'sdk'
$fixturesOut = Join-Path $out 'fixtures'
$testOut = Join-Path $out 'test'
if (-not (Invoke-Javac 'sdk' (Join-Path $here 'sdk\src') $sdkOut "$sdkCp$compileExtra")) {
    if ($verbose) { Get-Content $log } else { Show-LogTail }
    Stop-Build "desktop SDK did not compile (log: $log)"
}
if (-not (Invoke-Javac 'fixtures' (Join-Path $here 'fixtures') $fixturesOut "$sdkOut;$sdkCp$compileExtra")) {
    Show-LogTail
    Stop-Build "fixtures did not compile against the desktop SDK (log: $log)"
}
if (-not (Invoke-Javac 'test' (Join-Path $here 'test') $testOut "$sdkOut;$fixturesOut;$sdkCp;$testCp$compileExtra")) {
    Show-LogTail
    Stop-Build "tests did not compile (log: $log)"
}

$testDir = Join-Path $here 'test'
$classes = @(Get-ChildItem $testDir -Filter '*Test.java' -File -Recurse | ForEach-Object {
    $rel = $_.FullName.Substring($testDir.Length + 1)
    ($rel -replace '\.java$', '') -replace '[\\/]', '.'
} | Sort-Object)
if ($classes.Count -eq 0) { Stop-Build "no *Test classes under $testDir" }
$runCp = "$testOut;$fixturesOut;$sdkOut;$sdkCp;$testCp"
$libJars = if ($env:KINETIC_DESKTOP_LIB_JARS) { $env:KINETIC_DESKTOP_LIB_JARS } else { '' }
Add-Content -Encoding UTF8 $log '== junit'
$ErrorActionPreference = 'Continue'
& $java -Xmx1g '-Djava.awt.headless=true' "-Dkinetic.desktop.sdkClasses=$sdkOut" "-Dkinetic.desktop.sdkJars=$sdkCp" `
    "-Dkinetic.desktop.libJars=$libJars" "-Dkinetic.desktop.testDir=$testDir" `
    "-Dkinetic.desktop.fixtures=$(Join-Path $here 'fixtures')" "-Dkinetic.desktop.sdkVersion=$SdkVersion" `
    -cp $runCp org.junit.runner.JUnitCore @classes 2>&1 | ForEach-Object { "$_" } | Add-Content -Encoding UTF8 $log
$rc = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($verbose) { Get-Content $log }
$text = Get-Content $log -Raw
if ($rc -eq 0) {
    $skipped = ([regex]::Matches($text, 'SKIPPED \(needs')).Count
    $note = if ($skipped -gt 0) { ", $skipped skipped until the Android stand-ins (lane FS1b) are present" } else { '' }
    $okLine = (Select-String -Path $log -Pattern '^OK \(' | Select-Object -Last 1).Line
    Write-Output "desktop SDK (FTC SDK $SdkVersion): $okLine$note"
    Write-Output 'OK'
    exit 0
}
if (-not $verbose) {
    Select-String -Path $log -Pattern '^[0-9]+\) |^Tests run:|AssertionError|Exception' | Select-Object -First 40 |
        ForEach-Object { Write-Output $_.Line }
}
Stop-Build "desktop SDK tests failed (log: $log)"
