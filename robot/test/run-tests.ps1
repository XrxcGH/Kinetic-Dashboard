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
$cp = "$($junit.FullName);$($hamcrest.FullName)"

$sources = @()
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic') -Filter *.java -File
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic\core') -Filter *.java -File -Recurse
if (Test-Path (Join-Path $robot 'src\com\kinetic\auto')) {
    $sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic\auto') -Filter *.java -File -Recurse
}
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic\adapt') -Filter *.java -File -Recurse
$sources += Get-ChildItem (Join-Path $here 'com') -Filter *.java -File -Recurse
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $out | Out-Null
$argFile = Join-Path $out 'sources.txt'
$sources | ForEach-Object { '"' + ($_.FullName -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile

& $javac -encoding UTF-8 -Xlint:-options -cp $cp -d $out "@$argFile"
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

$classes = Get-ChildItem (Join-Path $here 'com') -Filter '*Test.java' -File -Recurse | ForEach-Object {
    $rel = $_.FullName.Substring($here.Length + 1)
    ($rel -replace '\.java$', '') -replace '[\\/]', '.'
}
& $java -cp "$out;$cp" org.junit.runner.JUnitCore @classes
exit $LASTEXITCODE
