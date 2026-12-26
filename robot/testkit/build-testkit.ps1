# Builds the Kinetic testkit jar (kinetic-testkit.jar): the simulator's mechanism plants (robot/sim/src/com/kinetic/sim/physics,
# without DrivePlant and FlywheelLoad), the testkit (robot/testkit/src: KineticSimHardware, SteppedRunner, DutyClamp, FuseGauge), and the app's motor catalog
# (app/shared/motorCatalog.json, as com/kinetic/testkit/motorCatalog.json). Compiles with plain javac as Java 8, runs the
# testkit's tests (robot/testkit/test, against the SDK stubs in robot/sdkstubs) with JUnit 4 from the Gradle cache, and
# writes the jar only when they pass. The jar holds no Kinetic library classes and no SDK classes: a team project has
# both (the library in TeamCode, the SDK through Gradle).
# Usage: .\build-testkit.ps1                       build into robot\sim\out\testkit\kinetic-testkit.jar
#        .\build-testkit.ps1 -Out <file>           also copy the jar there (for example a template's TeamCode\libs)
#        .\build-testkit.ps1 -SkipTests            build without running the tests
param(
    [string]$Out,
    [switch]$SkipTests
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$robot = Split-Path -Parent $here
$repo = Split-Path -Parent $robot
$work = Join-Path $robot 'sim\out\testkit'  # inside the simulator's ignored out folder

function Find-Java([string]$tool) {
    # a usable JDK (11+) has bin\<tool>.exe and lib\jvm.cfg (a broken JAVA_HOME is skipped); JDK 17 first
    $homes = @()
    if ($env:JAVA_HOME) { $homes += $env:JAVA_HOME }
    $adoptium = Get-ChildItem 'C:\Program Files\Eclipse Adoptium' -Directory -ErrorAction SilentlyContinue | Sort-Object Name
    $homes += $adoptium | Where-Object { $_.Name -like 'jdk-17*' } | ForEach-Object { $_.FullName }
    $homes += $adoptium | ForEach-Object { $_.FullName }
    foreach ($h in $homes) {
        if ((Test-Path (Join-Path $h "bin\$tool.exe")) -and (Test-Path (Join-Path $h 'lib\jvm.cfg'))) {
            return (Join-Path $h "bin\$tool.exe")
        }
    }
    return $tool
}
$javac = Find-Java 'javac'
$java = Find-Java 'java'
$jar = Find-Java 'jar'

$m2 = Join-Path $env:USERPROFILE '.gradle\caches\modules-2\files-2.1'
$junit = Get-ChildItem (Join-Path $m2 'junit\junit\4.13.2') -Recurse -Filter 'junit-4.13.2.jar' -ErrorAction SilentlyContinue | Select-Object -First 1
$hamcrest = Get-ChildItem (Join-Path $m2 'org.hamcrest\hamcrest-core\1.3') -Recurse -Filter 'hamcrest-core-1.3.jar' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $SkipTests -and (-not $junit -or -not $hamcrest)) {
    throw "JUnit 4.13.2 and hamcrest-core 1.3 were not found under $m2. Build any FTC robot project once with Gradle (it downloads them), or use -SkipTests."
}

# Java reads its command line in the laptop's code page (see robot/sim/run-sim.ps1), so it runs in Kinetic's own folder
# and gets every path in it relative to that.
function Get-JavaPath([string]$path) {
    if ($path.StartsWith($repo.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $path.Substring($repo.TrimEnd('\').Length + 1) }
    return $path
}
function Invoke-Jdk([string]$tool, [string[]]$toolArgs) {
    Push-Location -LiteralPath $repo
    try { & $tool @toolArgs } finally { Pop-Location }
}
function Write-ArgFile([string]$path, $files) {
    $files | ForEach-Object { '"' + ((Get-JavaPath $_.FullName) -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $path
}

if (Test-Path $work) { Remove-Item -Recurse -Force $work }
$lib = Join-Path $work 'lib'      # the Kinetic library, compiled only to build against (not in the jar)
$classes = Join-Path $work 'classes'
$tests = Join-Path $work 'test-classes'
New-Item -ItemType Directory -Force $lib, $classes, $tests | Out-Null
$workRel = Get-JavaPath $work

# 1. the library (without com.kinetic.ftc, which needs the SDK), as the simulator's tests compile it
$libSources = Get-ChildItem (Join-Path $robot 'src\com\kinetic') -Filter *.java -File -Recurse |
    Where-Object { $_.FullName -notmatch '[\\/]com[\\/]kinetic[\\/]ftc[\\/]' }
Write-ArgFile (Join-Path $work 'lib-sources.txt') $libSources
Invoke-Jdk $javac @('-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-nowarn', '-d', "$workRel\lib", "@$workRel\lib-sources.txt")
if ($LASTEXITCODE -ne 0) { throw 'javac failed (Kinetic library)' }

# 2. the mechanism plants and the testkit: what goes in the jar (the drive plant and the game-piece load stay in the
#    simulator: the testkit publishes mechanism plants only)
$kitSources = @()
$kitSources += Get-ChildItem (Join-Path $robot 'sim\src\com\kinetic\sim\physics') -Filter *.java -File |
    Where-Object { $_.Name -ne 'DrivePlant.java' -and $_.Name -ne 'FlywheelLoad.java' }
$kitSources += Get-ChildItem (Join-Path $here 'src') -Filter *.java -File -Recurse
Write-ArgFile (Join-Path $work 'kit-sources.txt') $kitSources
Invoke-Jdk $javac @('-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-cp', "$workRel\lib", '-d', "$workRel\classes", "@$workRel\kit-sources.txt")
if ($LASTEXITCODE -ne 0) { throw 'javac failed (testkit)' }
$catalog = Join-Path $repo 'app\shared\motorCatalog.json'
if (Test-Path $catalog) {
    Copy-Item $catalog (Join-Path $classes 'com\kinetic\testkit\motorCatalog.json')
} else {
    Write-Warning "No motor catalog at $catalog; the jar uses the simulator's built-in estimates."
}

# 3. the testkit's tests, against the SDK stubs
if (-not $SkipTests) {
    # The jars come from your user folder, whose name can have such letters, too: copies in $work do not.
    Copy-Item -LiteralPath $junit.FullName, $hamcrest.FullName $work
    $cp = "$workRel\classes;$workRel\lib;$workRel\$($junit.Name);$workRel\$($hamcrest.Name)"
    $testSources = @()
    $testSources += Get-ChildItem (Join-Path $robot 'sdkstubs\com') -Filter *.java -File -Recurse
    $testSources += Get-ChildItem (Join-Path $robot 'sdkstubs\org') -Filter *.java -File -Recurse
    $testSources += Get-ChildItem (Join-Path $here 'test') -Filter *.java -File -Recurse
    Write-ArgFile (Join-Path $work 'test-sources.txt') $testSources
    Invoke-Jdk $javac @('-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-nowarn', '-cp', $cp, '-d', "$workRel\test-classes", "@$workRel\test-sources.txt")
    if ($LASTEXITCODE -ne 0) { throw 'javac failed (testkit tests)' }
    $testRoot = Join-Path $here 'test'
    $names = Get-ChildItem $testRoot -Filter '*Test.java' -File -Recurse | ForEach-Object {
        ($_.FullName.Substring($testRoot.Length + 1) -replace '\.java$', '') -replace '[\\/]', '.'
    } | Sort-Object
    Invoke-Jdk $java (@('-cp', "$workRel\test-classes;$cp", 'org.junit.runner.JUnitCore') + $names)
    if ($LASTEXITCODE -ne 0) { throw 'The testkit tests failed; no jar was written.' }
}

# 4. the jar: plants, testkit, and catalog only
$jarFile = Join-Path $work 'kinetic-testkit.jar'
$manifest = Join-Path $work 'manifest.txt'
"Implementation-Title: Kinetic testkit`nCreated-By: robot/testkit/build-testkit.ps1`n" | Set-Content -Encoding ASCII -NoNewline $manifest
Invoke-Jdk $jar @('--create', '--file', "$workRel\kinetic-testkit.jar", '--manifest', "$workRel\manifest.txt", '-C', "$workRel\classes", '.')
if ($LASTEXITCODE -ne 0) { throw 'jar failed' }
Write-Output "Wrote $jarFile"
if ($Out) {
    $dir = Split-Path -Parent $Out
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
    Copy-Item $jarFile $Out -Force
    Write-Output "Copied to $Out"
}
