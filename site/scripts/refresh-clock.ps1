# Register once from an accepted checkout. The installed action uses the same
# Windows account's GitHub CLI credentials and only dispatches the workflow.
[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$Check,
    [datetimeoffset]$At = [datetimeoffset]::UtcNow
)
$ErrorActionPreference = 'Stop'
$repository = 'Evenstar-tools/tft-comp-notes-public'
$taskName = 'TFT Notes - dispatch refresh'
$times = [ordered]@{'01:17'='fast'; '02:53'='daily'; '07:17'='fast'; '13:17'='fast'; '19:17'='fast'}
$clockDir = Join-Path $env:LOCALAPPDATA 'TftNotes\RefreshClock'
$installed = Join-Path $clockDir 'refresh-clock.ps1'

if ($Install) {
    $null = Get-Command gh -ErrorAction Stop
    $null = & gh api "repos/$repository/actions/workflows/data-refresh.yml" --jq .state
    if ($LASTEXITCODE -ne 0) { throw 'GitHub workflow is not accessible to this account.' }
    $null = New-Item -Type Directory -Path $clockDir -Force
    if ($PSCommandPath -ne $installed) { Copy-Item -LiteralPath $PSCommandPath -Destination $installed -Force }
    $triggers = foreach ($time in $times.Keys) {
        $utcStart = [datetime]::UtcNow.Date.Add([timespan]::Parse($time))
        $trigger = New-ScheduledTaskTrigger -Daily -At $utcStart.ToLocalTime()
        $trigger.StartBoundary = $utcStart.ToString('yyyy-MM-ddTHH:mm:ssZ')
        $trigger
    }
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $action = New-ScheduledTaskAction -Execute $powershell -Argument ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "{0}"' -f $installed)
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 4)
    $account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    Register-ScheduledTask -TaskName $taskName -Trigger $triggers -Action $action -Settings $settings -User $account -Force | Out-Null
    Get-ScheduledTaskInfo -TaskName $taskName | Select-Object NextRunTime, LastTaskResult
    return
}

$utc = $At.UtcDateTime
foreach ($time in $times.Keys) {
    $due = $utc.Date.Add([timespan]::Parse($time))
    $minutesLate = ($utc - $due).TotalMinutes
    if ($minutesLate -lt 0 -or $minutesLate -ge 5) { continue }
    $slot = $due.ToString('yyyy-MM-ddTHH:mmZ')
    $profileName = $times[$time]
    if ($Check) { Write-Output "$slot $profileName"; return }
    # A transient transport error can follow an accepted dispatch. Repeated
    # requests for this UTC slot are deduplicated inside the cloud workflow.
    $log = Join-Path $clockDir 'dispatch.log'
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        $ErrorActionPreference = 'Continue'
        $result = & gh workflow run data-refresh.yml --repo $repository --ref main -f "profile=$profileName" -f 'dry_run=false' -f "slot=$slot" 2>&1
        $exitCode = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        Add-Content -LiteralPath $log -Encoding UTF8 -Value ("{0:o} {1} {2} attempt={3} exit={4} {5}" -f [datetimeoffset]::UtcNow,$slot,$profileName,$attempt,$exitCode,($result -join ' '))
        if ($exitCode -eq 0) { return }
        if ($attempt -lt 3) { Start-Sleep -Seconds 10 }
    }
    throw "GitHub dispatch failed for $slot"
}
if ($Check) { Write-Output 'outside slot' }
