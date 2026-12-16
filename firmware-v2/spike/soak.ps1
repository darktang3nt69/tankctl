# Detached S1 soak: survives closing Claude/terminal. Usage: pwsh soak.ps1 <device-ip> [hours=72]
# Keeps Windows from idle-sleeping while running (released on exit). Results: spike.csv (per minute), soak.log (final PASS/FAIL).
param([Parameter(Mandatory)][string]$Ip, [int]$Hours = 72)
Add-Type -Namespace W -Name P -MemberDefinition '[System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
[W.P]::SetThreadExecutionState(0x80000001) | Out-Null     # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
try {
  Set-Location $PSScriptRoot
  node load.mjs $Ip $Hours 3 3 *> soak.log
  "exit=$LASTEXITCODE finished=$(Get-Date -Format o)" | Add-Content soak.log
} finally { [W.P]::SetThreadExecutionState(0x80000000) | Out-Null }
