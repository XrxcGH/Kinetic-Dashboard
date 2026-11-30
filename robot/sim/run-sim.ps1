# Builds and runs the Kinetic robot simulator (no Gradle; plain javac).
# Usage: .\run-sim.ps1 [--port 5810] [--source <TeamCode dir>] [--storage <dir>]
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$robot = Split-Path -Parent $here
$out = Join-Path $here 'out'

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
    return $tool
}
$javac = Find-Java 'javac'
$java = Find-Java 'java'

$sources = @()
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic') -Filter *.java -File
$sources += Get-ChildItem (Join-Path $robot 'src\com\kinetic\core') -Filter *.java -File -Recurse
$sources += Get-ChildItem (Join-Path $here 'src') -Filter *.java -File -Recurse
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $out | Out-Null
$argFile = Join-Path $out 'sources.txt'
$sources | ForEach-Object { '"' + ($_.FullName -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile

& $javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -d $out "@$argFile"
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

$simArgs = @($args)
if (-not ($simArgs -contains '--storage')) { $simArgs += @('--storage', (Join-Path $here 'data')) }
& $java -cp $out com.kinetic.sim.KineticSim @simArgs
