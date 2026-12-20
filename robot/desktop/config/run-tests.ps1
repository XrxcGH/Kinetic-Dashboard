# Compiles the simulator's robot description (robot/desktop/config/src) and its JUnit 4 tests
# (robot/desktop/test/com/kinetic/desktop/config) with plain javac and runs them. Needs no FTC SDK.
# Output goes to a temporary folder, never into the repo.  Usage: .\run-tests.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$desktop = Split-Path -Parent $here
$out = Join-Path ([System.IO.Path]::GetTempPath()) 'kinetic-desktop-config-tests'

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
$cp = "$($junit.FullName);$($hamcrest.FullName)"

$tests = Join-Path $desktop 'test\com\kinetic\desktop\config'
$sources = @()
$sources += Get-ChildItem (Join-Path $here 'src') -Filter *.java -File -Recurse
$sources += Get-ChildItem $tests -Filter *.java -File -Recurse
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $out | Out-Null
$argFile = Join-Path $out 'sources.txt'
$sources | ForEach-Object { '"' + ($_.FullName -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile

& $javac --release 8 -encoding UTF-8 -Xlint:-options -cp $cp -d $out "@$argFile"
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

$classes = Get-ChildItem $tests -Filter '*Test.java' -File -Recurse | ForEach-Object { 'com.kinetic.desktop.config.' + $_.BaseName }
& $java "-Dkinetic.desktop.fixtures=$(Join-Path $desktop 'fixtures')" -cp "$out;$cp" org.junit.runner.JUnitCore @classes
exit $LASTEXITCODE
