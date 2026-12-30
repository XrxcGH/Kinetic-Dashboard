# Compiles the whole library, com.kinetic.ftc too, as Java 8 against the real FTC SDK (run-tests.ps1 leaves that package
# out), then runs the checks in robot/test/ftc, which need the SDK's own classes.  No Gradle is needed.
# Usage: .\compile-ftc.ps1 [-Sdk 12.0.0]
# The SDK's .aar files come from the Gradle cache, else from Maven Central.  android.jar comes from the Android SDK.
param([string]$Sdk = '12.0.0')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$robot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

$javac = 'javac'
$java = 'java'
if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\javac.exe'))) {
    $javac = Join-Path $env:JAVA_HOME 'bin\javac.exe'
    $java = Join-Path $env:JAVA_HOME 'bin\java.exe'
}

$android = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA\Android\Sdk") | Where-Object { $_ } |
    ForEach-Object { Get-ChildItem (Join-Path $_ 'platforms\android-*\android.jar') -ErrorAction SilentlyContinue } |
    Sort-Object { [double]($_.Directory.Name -replace '^android-(\d+(\.\d+)?).*$', '$1') } | Select-Object -Last 1
if (-not $android) { throw 'No android.jar found: install an Android SDK platform, or set ANDROID_HOME.' }

# Java reads its command line in the laptop's code page (see robot/sim/run-sim.ps1), so it runs in Kinetic's own folder
# and gets every path in it relative to that.
$top = Split-Path -Parent $robot
function Get-JavaPath([string]$path) {
    if ($path.StartsWith($top.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $path.Substring($top.TrimEnd('\').Length + 1) }
    return $path
}
# Inside the ignored out folder: a temporary folder is below your user folder, whose name can have such letters, too.
$out = Join-Path $robot ('test\out\compile-ftc-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force (Join-Path $out 'classes') | Out-Null
$code = 1
Push-Location -LiteralPath $top
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Copy-Item -LiteralPath $android.FullName $out
    $jars = @(Get-JavaPath (Join-Path $out 'android.jar'))
    foreach ($name in 'RobotCore', 'Hardware', 'FtcCommon') {
        $file = "$name-$Sdk.aar"
        $aar = Get-ChildItem (Join-Path $env:USERPROFILE ".gradle\caches\modules-2\files-2.1\org.firstinspires.ftc\$name\$Sdk\*\$file") -ErrorAction SilentlyContinue |
            Select-Object -First 1 -ExpandProperty FullName
        if (-not $aar) {
            $aar = Join-Path $out $file
            Invoke-WebRequest "https://repo1.maven.org/maven2/org/firstinspires/ftc/$name/$Sdk/$file" -OutFile $aar -UseBasicParsing
        }
        $zip = [IO.Compression.ZipFile]::OpenRead($aar)
        try { [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry('classes.jar'), (Join-Path $out "$name.jar")) } finally { $zip.Dispose() }
        $jars += Get-JavaPath (Join-Path $out "$name.jar")
    }
    $sources = @(Get-ChildItem (Join-Path $robot 'src\com\kinetic') -Filter *.java -File -Recurse)
    $argFile = Join-Path $out 'sources.txt'
    $sources | ForEach-Object { '"' + ((Get-JavaPath $_.FullName) -replace '\\', '/') + '"' } | Set-Content -Encoding ASCII $argFile
    & $javac -encoding UTF-8 --release 8 -proc:none -nowarn -Xlint:-options -cp ($jars -join ';') -d (Get-JavaPath (Join-Path $out 'classes')) "@$(Get-JavaPath $argFile)"
    $code = $LASTEXITCODE
    if ($code -eq 0) {
        # The checks' own android classes go first: android.jar's only throw.
        $checks = Join-Path $out 'checks'
        New-Item -ItemType Directory -Force $checks | Out-Null
        $checks = Get-JavaPath $checks
        $cp = (@($checks, (Get-JavaPath (Join-Path $out 'classes'))) + $jars[1..($jars.Count - 1)] + $jars[0]) -join ';'
        $checkSources = @(Get-ChildItem (Join-Path $robot 'test\ftc') -Filter *.java -File -Recurse | ForEach-Object { Get-JavaPath $_.FullName })
        # The checks run with a wall clock they can set: every class that reads it is compiled again with theirs.
        # The laptop gamepad's code gets a clock that a check can step (LoopClock).
        $wall = Join-Path $out 'wall'
        foreach ($s in $sources) {
            $text = [IO.File]::ReadAllText($s.FullName)
            $new = $text.Replace('System.currentTimeMillis()', 'com.kinetic.ftc.WallClock.now()')
            if ($s.Name -in 'LaptopPad.java', 'FtcPlatform.java', 'GamepadInjector.java') {
                $new = $new.Replace('System.nanoTime()', 'com.kinetic.ftc.LoopClock.nanoTime()').Replace('KineticCore.monoMs()', 'com.kinetic.ftc.LoopClock.ms()').Replace('Thread.sleep(', 'com.kinetic.ftc.LoopClock.sleep(')
            }
            if ($new -ceq $text) { continue }
            $copy = Join-Path $wall $s.FullName.Substring((Join-Path $robot 'src').Length + 1)
            New-Item -ItemType Directory -Force (Split-Path -Parent $copy) | Out-Null
            [IO.File]::WriteAllText($copy, $new)
            $checkSources += Get-JavaPath $copy
        }
        & $javac -encoding UTF-8 -proc:none -nowarn '-XDignore.symbol.file' -cp $cp -d $checks $checkSources
        $code = $LASTEXITCODE
        if ($code -eq 0) {
            foreach ($check in 'GamepadReleaseCheck', 'GamepadLoopCheck', 'BatteryReadCheck', 'TesterClockCheck', 'AutoErrorCheck', 'GuardLinkCheck', 'StartRaceCheck') {
                & $java -cp $cp "com.kinetic.ftc.$check"
                if ($LASTEXITCODE -ne 0) { $code = 1 }
            }
        }
    }
} finally {
    Pop-Location
    Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
}
if ($code -ne 0) { Write-Host 'compile-ftc: FAILED (see the errors above).'; exit 1 }
Write-Host "compile-ftc: passed ($($sources.Count) files, FTC SDK $Sdk, $($android.Directory.Name))."
exit 0
