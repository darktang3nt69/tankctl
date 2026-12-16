# Compile (default) or compile + flash (-Port COMx). usage: pwsh build.ps1 [-Version 3.0.1] [-Port COM5]
param([string]$Version = '3.0.0', [string]$Port = '')
$ErrorActionPreference = 'Stop'; Set-Location $PSScriptRoot
if ($Version -notmatch '^\d+\.\d+\.\d+([-+][\w.]{1,16})?$') { throw 'Version must look like 3.0.1' }
$core = (Resolve-Path ../core).Path -replace '\\', '/'
$now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - 86400   # a day of slack for a slightly slow RTC
Set-Content src/build_info.h "#define TANKCTL_FW `"$Version`"`n#define TANKCTL_BUILD_UTC ${now}LL"
$out = Join-Path $PSScriptRoot 'build'
$flags = "-I$core/include -I$core"
$compile = @('compile', '-b', 'esp32:esp32:esp32', '--warnings', 'default',
  '--build-property', "compiler.cpp.extra_flags=$flags",
  '--build-property', 'upload.maximum_size=1572864',
  '--output-dir', $out)
if ($Port) { $compile += @('--upload', '-p', $Port) }
& arduino-cli @compile .
if ($LASTEXITCODE) { exit 1 }
Write-Host "Image for the web app's Updates page: $out/tankctl.ino.bin (version $Version)"
