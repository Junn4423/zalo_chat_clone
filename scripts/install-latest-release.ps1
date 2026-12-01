param(
  [string]$DeviceSerial
)

$ErrorActionPreference = 'Stop'

function Resolve-AdbPath {
  $adbCommand = Get-Command adb -ErrorAction SilentlyContinue
  if ($adbCommand) { return $adbCommand.Source }

  $localSdkRoot = $null
  if ($env:LOCALAPPDATA) { $localSdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
  foreach ($sdkRoot in @($env:ANDROID_SDK_ROOT, $env:ANDROID_HOME, $localSdkRoot)) {
    if ([string]::IsNullOrWhiteSpace($sdkRoot)) { continue }
    $candidate = Join-Path $sdkRoot 'platform-tools\adb.exe'
    if (Test-Path -LiteralPath $candidate) { return $candidate }
  }

  throw 'ADB was not found. Add platform-tools to PATH or set ANDROID_SDK_ROOT.'
}

try {
  $repoRoot = Split-Path -Parent $PSScriptRoot
  $androidRoot = Join-Path $repoRoot 'MobileChat\android'
  $gradleWrapper = Join-Path $androidRoot 'gradlew.bat'
  $apkPath = Join-Path $androidRoot 'app\build\outputs\apk\release\app-release.apk'
  $adb = Resolve-AdbPath

  if (-not (Test-Path -LiteralPath $gradleWrapper)) {
    throw "Android Gradle wrapper not found: $gradleWrapper"
  }

  Write-Host 'Building the latest Android release...'
  Push-Location $androidRoot
  try {
    & $gradleWrapper assembleRelease
    if ($LASTEXITCODE -ne 0) { throw "Release build failed with exit code $LASTEXITCODE." }
  } finally {
    Pop-Location
  }

  if (-not (Test-Path -LiteralPath $apkPath)) {
    throw "Release APK was not created: $apkPath"
  }

  $deviceLines = @(& $adb devices | Select-Object -Skip 1 | Where-Object { $_ -match '^\s*\S+\s+device(?:\s|$)' })
  $serials = @($deviceLines | ForEach-Object { ($_ -split '\s+')[0] })

  if ($DeviceSerial) {
    $serials = @($serials | Where-Object { $_ -eq $DeviceSerial })
    if ($serials.Count -eq 0) { throw "ADB device '$DeviceSerial' is not connected and authorized." }
  } elseif ($serials.Count -eq 0) {
    throw 'No connected, authorized ADB device was detected. Connect the device and run this script again.'
  }

  foreach ($serial in $serials) {
    Write-Host "Installing release on $serial..."
    $installOutput = @(& $adb -s $serial install -r $apkPath 2>&1)
    if ($LASTEXITCODE -ne 0) {
      $detail = ($installOutput | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine
      throw "Install failed on $serial.`n$detail"
    }

    $packageInfo = @(& $adb -s $serial shell dumpsys package com.mobilechat 2>$null)
    $versionName = ($packageInfo | Select-String -Pattern '^\s*versionName=' | Select-Object -First 1).Line
    $versionCode = ($packageInfo | Select-String -Pattern '^\s*versionCode=' | Select-Object -First 1).Line
    Write-Host "Installed on $serial. $versionName $versionCode"
  }
} catch {
  Write-Error $_
  exit 1
}
