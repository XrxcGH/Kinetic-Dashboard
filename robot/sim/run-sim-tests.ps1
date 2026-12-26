# Compiles the Kinetic library (without com.kinetic.ftc), the simulator (robot/sim/src), and the simulator tests
# (robot/sim/test) with plain javac as Java 8, then runs every *Test class there with JUnit 4 (from the Gradle cache, as
# robot/test/run-tests.ps1 does).
# Usage: .\run-sim-tests.ps1                      run the simulator tests
#        .\run-sim-tests.ps1 --fixtures <dir>     instead run FixtureGen (com.kinetic.sim.physics.FixtureGen), which writes
#                                                 synthetic known-truth fixtures (JSON) into <dir>
#        .\run-sim-tests.ps1 --fixtures <dir> --seed <n>   FixtureGen's seed (default 1)
# LegacyTopicsTest runs first: the topic registry is shared by every test in the JVM.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$robot = Split-Path -Parent $here
$tests = Join-Path $here 'test'
$out = Join-Path $here 'out\tests'  # inside the ignored out folder; run-sim.ps1 compiles to out itself

$fixtures = $null
$seed = $null
for ($i = 0; $i -lt $args.Count; $i++) {
    switch ($args[$i]) {
        '--fixtures' { $i++; if ($i -ge $args.Count) { throw '--fixtures needs a folder' }; $fixtures = $args[$i] }
        '--seed' { $i++; if ($i -ge $args.Count) { throw '--seed needs a whole number' }; $seed = $args[$i] }
        default { throw "Unknown argument: $($args[$i])" }
    }
}
if ($seed -and -not $fixtures) { throw '--seed is for FixtureGen: use it with --fixtures <dir>' }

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

$m2 = Join-Path $env:USERPROFILE '.gradle\caches\modules-2\files-2.1'
$junit = Get-ChildItem (Join-Path $m2 'junit\junit\4.13.2') -Recurse -Filter 'junit-4.13.2.jar' -ErrorAction SilentlyContinue | Select-Object -First 1
$hamcrest = Get-ChildItem (Join-Path $m2 'org.hamcrest\hamcrest-core\1.3') -Recurse -Filter 'hamcrest-core-1.3.jar' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $junit -or -not $hamcrest) {
    throw "JUnit 4.13.2 and hamcrest-core 1.3 were not found under $m2. Build any FTC robot project (for example the FTC SDK quickstart) once with Gradle (it downloads them), then run this again."
}

$sources = @()
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic') -Filter *.java -File -Recurse |
    Where-Object { $_.FullName -notmatch '[\\/]com[\\/]kinetic[\\/]ftc[\\/]' }
$sources += Get-ChildItem (Join-Path $here 'src') -Filter *.java -File -Recurse
$sources += Get-ChildItem $tests -Filter *.java -File -Recurse
# the template profile's RobotConstants (the fixture copy), against the FTC SDK stubs it imports (TemplateProfileTest)
$constants = Join-Path (Split-Path -Parent $robot) 'app\tests\fixtures\template\RobotConstants.java'
if (Test-Path $constants) { $sources += Get-Item $constants }
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $out | Out-Null
# Java reads its command line in the laptop's code page (see robot/sim/run-sim.ps1), so it runs in Kinetic's own folder
# and gets every path in it relative to that.
$top = Split-Path -Parent $robot
function Get-JavaPath([string]$path) {
    if ($path.StartsWith($top.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $path.Substring($top.TrimEnd('\').Length + 1) }
    return $path
}
# The jars come from your user folder, whose name can have such letters, too: copies in $out do not.
Copy-Item -LiteralPath $junit.FullName, $hamcrest.FullName $out
$cp = "$(Get-JavaPath $out)\$($junit.Name);$(Get-JavaPath $out)\$($hamcrest.Name)"
$argFile = Join-Path $out 'sources.txt'
$sources | ForEach-Object { '"' + ((Get-JavaPath $_.FullName) -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile

$classPath = "$(Get-JavaPath $out);$cp"
$classes = Get-ChildItem $tests -Filter '*Test.java' -File -Recurse | ForEach-Object {
    $rel = $_.FullName.Substring($tests.Length + 1)
    ($rel -replace '\.java$', '') -replace '[\\/]', '.'
}
$first = 'com.kinetic.sim.LegacyTopicsTest'
$classes = @($classes | Where-Object { $_ -eq $first }) + @($classes | Where-Object { $_ -ne $first } | Sort-Object)
# A folder you typed is relative to where you are, not to Kinetic's folder.
if ($fixtures) { $fixtures = Get-JavaPath ([IO.Path]::GetFullPath([IO.Path]::Combine((Get-Location -PSProvider FileSystem).ProviderPath, $fixtures))) }
Push-Location -LiteralPath $top
try {
    & $javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -cp $cp -sourcepath robot\sdkstubs -d (Get-JavaPath $out) "@$(Get-JavaPath $argFile)"
    if ($LASTEXITCODE -ne 0) { throw "javac failed" }
    if ($fixtures) {
        $genArgs = @($fixtures)
        if ($seed) { $genArgs += @('--seed', $seed) }
        & $java -cp $classPath com.kinetic.sim.physics.FixtureGen @genArgs
    } else {
        & $java -cp $classPath org.junit.runner.JUnitCore @classes
    }
} finally {
    Pop-Location
}
exit $LASTEXITCODE
