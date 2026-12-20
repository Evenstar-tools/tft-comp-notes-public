# Register once from an accepted checkout. The installed action uses the same
# Windows account's GitHub CLI credentials and only dispatches the workflow.
[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$Uninstall,
    [switch]$Listen,
    [switch]$Plan,
    [switch]$Check,
    [datetimeoffset]$At = [datetimeoffset]::UtcNow,
    [string]$NodeExe,
    [string]$GhExe,
    [string]$LaunchStarts
)
$ErrorActionPreference = 'Stop'
$repository = if ($env:TFT_NOTES_REPOSITORY) { $env:TFT_NOTES_REPOSITORY } else { 'Evenstar-tools/tft-comp-notes-public' }
$taskName = 'TFT Notes - dispatch refresh'
$times = [ordered]@{'00:00'='daily'; '12:00'='fast'}
$clockDir = Join-Path $env:LOCALAPPDATA 'TftNotes\RefreshClock'
$installed = Join-Path $clockDir 'refresh-clock.ps1'
$selector = Join-Path $PSScriptRoot 'select-data-refresh-plan.mjs'
$loginConfig = Join-Path $clockDir 'login-clock.json'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'

if ($Uninstall) {
    if (Test-Path -LiteralPath $loginConfig) { Remove-Item -LiteralPath $loginConfig }
    if (Test-Path -LiteralPath $runKey) {
        Remove-ItemProperty -LiteralPath $runKey -Name 'TftNotesRefreshClock' -ErrorAction SilentlyContinue
    }
    $task = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
    if ($task) {
        if ($task.State -eq 'Running') { Stop-ScheduledTask -InputObject $task }
        Unregister-ScheduledTask -InputObject $task -Confirm:$false
    }
    return
}

if ($Listen) {
    # The mutex lives in this logon session. A second install updates the
    # configuration without spawning a second dispatcher.
    $mutex = New-Object System.Threading.Mutex($false, 'Local\TftNotesRefreshClock')
    try {
        try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
        if (!$owned) { return }
        $lastFile = Join-Path $clockDir 'last-clock-slot.txt'
        $last = if (Test-Path -LiteralPath $lastFile) { [IO.File]::ReadAllText($lastFile).Trim() }
        $reported = ''
        while (Test-Path -LiteralPath $loginConfig) {
            $cfg = Get-Content -Raw -Encoding UTF8 -LiteralPath $loginConfig | ConvertFrom-Json
            $now = [datetime]::UtcNow
            $dueDates = @(foreach ($time in $times.Keys) {
                $today = $now.Date.Add([timespan]::Parse($time))
                $today
                $today.AddDays(1)
            })
            $dueDates += @(foreach ($start in $cfg.starts) { ([datetimeoffset]::Parse($start)).UtcDateTime })
            $next = $dueDates | Where-Object {
                $_ -gt $now.AddMinutes(-5) -and (!$last -or $_ -gt ([datetimeoffset]::Parse($last)).UtcDateTime)
            } | Sort-Object | Select-Object -First 1
            $slot = $next.ToString('yyyy-MM-ddTHH:mm:ssZ')
            if ($reported -ne $slot) {
                [IO.File]::WriteAllText((Join-Path $clockDir 'next-clock-slot.txt'), "$PID $slot")
                $reported = $slot
            }
            if ($now -lt $next) {
                Start-Sleep -Milliseconds ([int][Math]::Min(60000,[Math]::Ceiling(($next - $now).TotalMilliseconds)))
                continue
            }
            try {
                & $installed -At ([datetimeoffset]::UtcNow) -NodeExe $cfg.node -GhExe $cfg.gh -LaunchStarts ($cfg.starts -join ',')
            } catch {
                Add-Content -Encoding UTF8 -LiteralPath (Join-Path $clockDir 'dispatch.log') -Value ("{0:o} {1} error={2}" -f [datetimeoffset]::UtcNow,$slot,$_.Exception.Message)
            }
            [IO.File]::WriteAllText($lastFile,$slot)
            $last = $slot
        }
    } finally { if ($owned) { $mutex.ReleaseMutex() }; $mutex.Dispose() }
    return
}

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
        # A launch late in the UTC day can overlap tomorrow's midnight slot.
        if ($due -lt $UtcTime.AddMinutes(-5)) { $due = $due.AddDays(1) }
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
    try {
        Register-ScheduledTask -TaskName $taskName -Trigger $triggers -Action $action -Settings $settings -User $account -Force -ErrorAction Stop | Out-Null
    } catch {
        if ($_.Exception.HResult -ne -2147024891 -and $_.FullyQualifiedErrorId -notmatch '0x80070005|AccessDenied') { throw }
        if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) { throw 'An existing system clock could not be updated.' }
        $config = @{ node = $NodeExe; gh = $GhExe; starts = @($starts | Where-Object { $_ }) } | ConvertTo-Json
        $tempConfig = $loginConfig + '.tmp'
        [IO.File]::WriteAllText($tempConfig, $config)
        if (Test-Path -LiteralPath $loginConfig) { [IO.File]::Replace($tempConfig, $loginConfig, [System.Management.Automation.Language.NullString]::Value) }
        else { [IO.File]::Move($tempConfig, $loginConfig) }
        $listenerArgs = '-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" -Listen' -f $installed
        if (!(Test-Path -LiteralPath $runKey)) { $null = New-Item -Path $runKey }
        New-ItemProperty -Path $runKey -Name 'TftNotesRefreshClock' -Value ('"{0}" {1}' -f $powershell,$listenerArgs) -PropertyType String -Force | Out-Null
        Start-Process -FilePath $powershell -ArgumentList $listenerArgs -WindowStyle Hidden
        Write-Output "Clock installed for the signed-in user; next slot: $clockDir\next-clock-slot.txt"
        return
    }
    if (Test-Path -LiteralPath $loginConfig) {
        Remove-Item -LiteralPath $loginConfig
        Remove-ItemProperty -Path $runKey -Name 'TftNotesRefreshClock' -ErrorAction SilentlyContinue
    }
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
