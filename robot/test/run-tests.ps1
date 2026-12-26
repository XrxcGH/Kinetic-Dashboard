# Compiles the Kinetic core and the tests with plain javac and runs them with JUnit 4.
# Usage: .\run-tests.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$robot = Split-Path -Parent $here
$out = Join-Path $here 'out'

function Find-Java([string]$tool) {
    # a usable JDK (11+) has bin\<tool>.exe and lib\jvm.cfg (a broken JAVA_HOME is skipped)
    $homes = @()
    if ($env:JAVA_HOME) { $homes += $env:JAVA_HOME }
    $homes += Get-ChildItem 'C:\Program Files\Eclipse Adoptium' -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name | ForEach-Object { $_.FullName }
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
if (-not $junit -or -not $hamcrest) { throw "JUnit 4.13.2 / hamcrest-core 1.3 not found under $m2" }

# the library without com.kinetic.ftc (it needs the FTC SDK), then the tests
$sources = @()
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic') -Filter *.java -File -Recurse |
    Where-Object { $_.FullName -notmatch '[\\/]com[\\/]kinetic[\\/]ftc[\\/]' }
$sources += Get-ChildItem (Join-Path $here 'com') -Filter *.java -File -Recurse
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

$classes = Get-ChildItem (Join-Path $here 'com') -Filter '*Test.java' -File -Recurse | ForEach-Object {
    $rel = $_.FullName.Substring($here.Length + 1)
    ($rel -replace '\.java$', '') -replace '[\\/]', '.'
}
Push-Location -LiteralPath $top
try {
    & $javac -encoding UTF-8 -Xlint:-options -cp $cp -d (Get-JavaPath $out) "@$(Get-JavaPath $argFile)"
    if ($LASTEXITCODE -ne 0) { throw "javac failed" }
    & $java -cp "$(Get-JavaPath $out);$cp" org.junit.runner.JUnitCore @classes
} finally {
    Pop-Location
}
exit $LASTEXITCODE
