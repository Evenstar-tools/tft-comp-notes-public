# Register once from an accepted checkout. The installed action uses the same
# Windows account's GitHub CLI credentials and only dispatches the workflow.
[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$Plan,
    [switch]$Check,
    [datetimeoffset]$At = [datetimeoffset]::UtcNow,
    [string]$NodeExe,
    [string]$GhExe,
    [string]$LaunchStarts
)
$ErrorActionPreference = 'Stop'
$repository = 'Evenstar-tools/tft-comp-notes-public'
$taskName = 'TFT Notes - dispatch refresh'
$times = [ordered]@{'01:17'='fast'; '02:53'='daily'; '07:17'='fast'; '13:17'='fast'; '19:17'='fast'}
$clockDir = Join-Path $env:LOCALAPPDATA 'TftNotes\RefreshClock'
$installed = Join-Path $clockDir 'refresh-clock.ps1'
$selector = Join-Path $PSScriptRoot 'select-data-refresh-plan.mjs'

function Read-LaunchClock([string]$Mode) {
    $json = & $NodeExe $selector $Mode $repository $At.ToUniversalTime().ToString('o') $GhExe
    if ($LASTEXITCODE -ne 0) { throw 'GitHub launch data could not be checked.' }
    $json | ConvertFrom-Json
}

# The task can hold one instance for four minutes. Leave room for every
# regular slot before and after its planned start, including delayed wakes.
function Move-OutsideRegularSlot([datetime]$UtcTime) {
    foreach ($time in $times.Keys) {
        $due = $UtcTime.Date.Add([timespan]::Parse($time))
        $offset = ($UtcTime - $due).TotalMinutes
        if ($offset -ge -4 -and $offset -lt 5) { return $due.AddMinutes(5) }
    }
    $UtcTime
}

if ($Install -or $Plan) {
    if (!$GhExe) { $GhExe = (Get-Command gh.exe -ErrorAction Stop).Source }
    if (!$NodeExe) { $NodeExe = (Get-Command node.exe -ErrorAction Stop).Source }
    $windows = Read-LaunchClock '--clock-windows'
    $starts = @(foreach ($window in $windows) {
        $start = [datetimeoffset]::FromUnixTimeMilliseconds($window).UtcDateTime
        $ticks = [timespan]::TicksPerSecond
        $start = $start.AddTicks(($ticks - $start.Ticks % $ticks) % $ticks)
        (Move-OutsideRegularSlot $start).ToString('yyyy-MM-ddTHH:mm:ssZ')
    }) | Select-Object -Unique
    $triggers = @(foreach ($time in $times.Keys) {
        $utcStart = $At.UtcDateTime.Date.Add([timespan]::Parse($time))
        $trigger = New-ScheduledTaskTrigger -Daily -At $utcStart.ToLocalTime()
        $trigger.StartBoundary = $utcStart.ToString('yyyy-MM-ddTHH:mm:ssZ')
        $trigger
    })
    $triggers += @(foreach ($start in $starts) {
        $trigger = New-ScheduledTaskTrigger -Once -At ([datetimeoffset]::Parse($start)).LocalDateTime
        $trigger.StartBoundary = $start
        $trigger
    })
    if ($Plan) {
        $triggers | Select-Object StartBoundary, @{Name='Type'; Expression={$_.CimClass.CimClassName}}
        return
    }
    $null = & $GhExe api "repos/$repository/actions/workflows/data-refresh.yml" --jq .state
    if ($LASTEXITCODE -ne 0) { throw 'GitHub workflow is not accessible to this account.' }
    $null = New-Item -Type Directory -Path $clockDir -Force
    foreach ($file in @($PSCommandPath, $selector, (Join-Path $PSScriptRoot 'refresh-cohort.mjs'))) {
        $destination = Join-Path $clockDir (Split-Path $file -Leaf)
        if ($file -ne $destination) { Copy-Item -LiteralPath $file -Destination $destination -Force }
    }
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "{0}" -NodeExe "{1}" -GhExe "{2}"' -f $installed,$NodeExe,$GhExe
    if ($starts.Count) { $arguments += (' -LaunchStarts "{0}"' -f ($starts -join ',')) }
    $action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 4)
    $account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    Register-ScheduledTask -TaskName $taskName -Trigger $triggers -Action $action -Settings $settings -User $account -Force | Out-Null
    Get-ScheduledTaskInfo -TaskName $taskName | Select-Object NextRunTime, LastTaskResult
    return
}

$utc = $At.UtcDateTime
$slot = $null
$profileName = $null
foreach ($time in $times.Keys) {
    $due = $utc.Date.Add([timespan]::Parse($time))
    $minutesLate = ($utc - $due).TotalMinutes
    if ($minutesLate -lt 0 -or $minutesLate -ge 5) { continue }
    $slot = $due.ToString('yyyy-MM-ddTHH:mmZ')
    $profileName = $times[$time]
    break
}
if (!$slot -and $LaunchStarts -and (Move-OutsideRegularSlot $utc) -eq $utc) {
    foreach ($start in $LaunchStarts -split ',') {
        $minutesLate = ($utc - ([datetimeoffset]::Parse($start)).UtcDateTime).TotalMinutes
        if ($minutesLate -ge 0 -and $minutesLate -lt 5) {
            $slot = $start
            $profileName = 'launch'
            break
        }
    }
}
if ($Check) {
    if ($slot) { Write-Output "$slot $profileName" } else { Write-Output 'outside slot' }
    return
}
if (!$slot) { return }
if (!$GhExe) { $GhExe = (Get-Command gh.exe -ErrorAction Stop).Source }
$inputs = @('-f', "profile=$profileName", '-f', 'dry_run=false')
$label = "$slot $profileName"
if ($profileName -eq 'launch') {
    if (!$NodeExe) { $NodeExe = (Get-Command node.exe -ErrorAction Stop).Source }
    $launch = Read-LaunchClock '--clock-launch'
    if (!$launch) { return }
    $label += " $($launch.key)"
} else {
    $inputs += @('-f', "slot=$slot")
}

# A transport error can follow an accepted dispatch. The cloud queue
# rechecks the regular claim or verified launch completion before collecting.
$log = Join-Path $clockDir 'dispatch.log'
for ($attempt = 1; $attempt -le 3; $attempt++) {
    $ErrorActionPreference = 'Continue'
    $result = & $GhExe workflow run data-refresh.yml --repo $repository --ref main @inputs 2>&1
    $exitCode = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    Add-Content -LiteralPath $log -Encoding UTF8 -Value ("{0:o} {1} attempt={2} exit={3} {4}" -f [datetimeoffset]::UtcNow,$label,$attempt,$exitCode,($result -join ' '))
    if ($exitCode -eq 0) { return }
    if ($attempt -lt 3) { Start-Sleep -Seconds 10 }
}
throw "GitHub dispatch failed for $slot"
