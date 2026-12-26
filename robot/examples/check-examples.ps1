# Checks that the Kinetic examples compile as Java 8 against the Kinetic library and the FTC SDK stubs (robot/sdkstubs),
# without Android Studio, Gradle, or the FTC SDK. Nothing is run; the class files go to a temporary folder that is
# deleted afterward.
#
# Usage: .\check-examples.ps1 [-Extra <file or folder>[,<file or folder>...]]
#   -Extra  more .java files or folders to compile with the examples (for example, code the Mechanisms page generated).
#
# Compiles: the library without com.kinetic.ftc (that package needs the real SDK), the stubs and their self-check
# (robot/sdkstubs/probe), and every .java file under robot/examples (samples/ and mechanisms/ too) except the ones in $excluded below.
# Exit code 0 when everything compiles, 1 otherwise.
param(
    [string[]]$Extra = @()
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$robot = Split-Path -Parent $here
$stubs = Join-Path $robot 'sdkstubs'

# Examples that need more than the library and the stubs, with the reason printed on every run.
$excluded = [ordered]@{
    'KineticAutoExample.java' = 'needs com.kinetic.ftc.KineticAutoOpMode, the goBILDA Pinpoint driver, and the SDK navigation types'
    'KineticColorTuningExample.java' = 'needs the SDK vision classes (VisionPortal, ColorBlobLocatorProcessor, ColorRange, ImageRegion), the webcam name type, android.util.Size, and OpenCV''s Scalar'
    'KineticVisionExample.java' = 'needs the SDK vision types (Limelight3A, VisionPortal, AprilTagProcessor, ColorBlobLocatorProcessor), which the stubs do not have'
}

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
    # Same search as robot/sim/run-sim.ps1: JAVA_HOME, PATH, the usual vendor folders, and Android Studio's JBR.
    # A usable JDK has bin\javac.exe and lib\jvm.cfg. Prefers JDK 17 (what FTC builds with), then 21.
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
    }
    $usable = $homes |
        Where-Object { (Test-Path (Join-Path $_.Path 'bin\javac.exe')) -and (Test-Path (Join-Path $_.Path 'lib\jvm.cfg')) } |
        ForEach-Object { $_ | Add-Member -NotePropertyName Major -NotePropertyValue (Get-JdkMajor $_.Path) -PassThru -Force } |
        Sort-Object Path -Unique
    if (-not $usable) { return $null }
    $rank = { param($m) if ($m -eq 17) { 0 } elseif ($m -eq 21) { 1 } elseif ($m -ge 11) { 2 + $m } else { 1000 - $m } }
    return $usable | Sort-Object @{ Expression = { & $rank $_.Major } }, @{ Expression = { if ($_.From -eq 'JAVA_HOME') { 0 } else { 1 } } } | Select-Object -First 1
}

function Get-Relative([string]$path) {
    $full = (Resolve-Path $path).Path
    if ($full.StartsWith($robot, [StringComparison]::OrdinalIgnoreCase)) { return 'robot' + $full.Substring($robot.Length).Replace('\', '/') }
    return $full
}

$jdk = Find-Jdk
if (-not $jdk) {
    Write-Host ("No Java Development Kit (JDK) found. This check needs a JDK (17 is what FTC builds with). " +
        "Install Eclipse Temurin 17 (https://adoptium.net) or Android Studio, or set JAVA_HOME to a JDK folder, then run this script again.")
    exit 1
}
$javac = Join-Path $jdk.Path 'bin\javac.exe'
# --release 8 also checks that only Java 8 library calls are used; a Java 8 JDK has no --release, so it gets -source/-target.
if ($jdk.Major -ge 9) { $level = @('--release', '8') } else { $level = @('-source', '8', '-target', '8') }
Write-Host ("Using Java {0} from {1} ({2}), {3}" -f $(if ($jdk.Major) { $jdk.Major } else { '?' }), $jdk.Path, $jdk.From, ($level -join ' '))

$library = @(Get-ChildItem (Join-Path $robot 'src\com\kinetic') -Filter *.java -File -Recurse |
    Where-Object { $_.FullName -notmatch '[\\/]com[\\/]kinetic[\\/]ftc[\\/]' })
$stubFiles = @(Get-ChildItem $stubs -Filter *.java -File -Recurse)
$examples = @()
$skipped = @()
foreach ($f in (Get-ChildItem $here -Filter *.java -File -Recurse | Sort-Object FullName)) {
    if ($excluded.Contains($f.Name)) { $skipped += $f } else { $examples += $f }
}
$extraFiles = @()
foreach ($e in $Extra) {
    if (-not (Test-Path $e)) { Write-Host "Not found: $e"; exit 1 }
    if ((Get-Item $e).PSIsContainer) { $extraFiles += @(Get-ChildItem $e -Filter *.java -File -Recurse) }
    else { $extraFiles += Get-Item $e }
}
if ($library.Count -eq 0 -or $stubFiles.Count -eq 0) { Write-Host "The library or the SDK stubs are missing under $robot."; exit 1 }

# Java reads its command line in the laptop's code page (see robot/sim/run-sim.ps1), so it runs in Kinetic's own folder
# and gets every path in it relative to that.
$top = Split-Path -Parent $robot
function Get-JavaPath([string]$path) {
    if ($path.StartsWith($top.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $path.Substring($top.TrimEnd('\').Length + 1) }
    return $path
}
# Inside the ignored out folder: a temporary folder is below your user folder, whose name can have such letters, too.
$out = Join-Path $robot ('test\out\check-examples-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force $out | Out-Null
$code = 1
Push-Location -LiteralPath $top
try {
    $argFile = Join-Path $out 'sources.txt'
    @($library + $stubFiles + $examples + $extraFiles) |
        ForEach-Object { '"' + ((Get-JavaPath $_.FullName) -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile
    & $javac -encoding UTF-8 @level -proc:none -nowarn -Xlint:-options -d (Get-JavaPath $out) "@$(Get-JavaPath $argFile)"
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
}

function Get-Count([int]$n, [string]$noun) { if ($n -eq 1) { "1 $noun" } else { "$n ${noun}s" } }
$probe = @($stubFiles | Where-Object { $_.FullName -match '[\\/]sdkstubs[\\/]probe[\\/]' }).Count
Write-Host ("Library: {0} (without com.kinetic.ftc). SDK stubs: {1}, plus {2} in sdkstubs/probe." -f
    (Get-Count $library.Count 'file'), (Get-Count ($stubFiles.Count - $probe) 'file'), (Get-Count $probe 'self-check file'))
Write-Host ("Examples: {0}." -f (Get-Count ($examples.Count + $extraFiles.Count) 'file'))
foreach ($f in @($examples + $extraFiles)) { Write-Host ("  " + (Get-Relative $f.FullName)) }
foreach ($f in $skipped) { Write-Host ("Skipped {0}: {1}." -f (Get-Relative $f.FullName), $excluded[$f.Name]) }
if ($code -ne 0) {
    Write-Host 'check-examples: FAILED (see the javac errors above).'
    exit 1
}
Write-Host 'check-examples: passed.'
exit 0
