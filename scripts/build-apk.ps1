$ErrorActionPreference = 'Stop'
$projectRoot = (Get-Item (Split-Path -Parent $PSScriptRoot)).FullName
# Resolve junction/symlink target if present so Kotlin incremental cache shares one drive root
$resolvedRoot = [System.IO.DirectoryInfo]::new($projectRoot)
if ($resolvedRoot.LinkTarget) { $projectRoot = $resolvedRoot.LinkTarget }
$toolsRoot = 'C:\Users\luo14\AndroidTools'

$env:JAVA_HOME = Join-Path $toolsRoot 'jdk-21'
$env:ANDROID_HOME = Join-Path $toolsRoot 'sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\cmdline-tools\latest\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

Set-Location $projectRoot
Write-Host '[1/3] Building web assets & syncing Capacitor Android...'
npm.cmd run android:sync
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Set-Location (Join-Path $projectRoot 'android')
Write-Host '[2/3] Compiling Production Release Signed Android APK via Gradle...'
.\gradlew.bat assembleRelease --no-daemon
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$apkSrc = Join-Path $projectRoot 'android\app\build\outputs\apk\release\app-release.apk'
$releaseDir = Join-Path $projectRoot 'release'
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
$apkDst = Join-Path $releaseDir 'smart-ledger-v1.5.10.apk'
Copy-Item $apkSrc $apkDst -Force

$sizeMB = [math]::Round((Get-Item $apkDst).Length / 1MB, 2)
Write-Host "[3/3] Done! APK ready: $apkDst ($sizeMB MB)"
