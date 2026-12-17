#requires -Version 7.4
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'

function Get-TokyoClock {
    [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTimeOffset]::UtcNow, 'Tokyo Standard Time').DateTime
}

function Get-ReelSlots([datetime]$FirstDay) {
    # The authorization window is seven calendar days in Japan, never seven days from each restart.
    foreach ($day in 0..6) {
        $date=$FirstDay.Date.AddDays($day)
        foreach ($minute in @(540,630,720,810,990,1070)) {
            $at=$date.AddMinutes($minute)
            $slot=@(630,810,990).IndexOf($minute)
            $lead=if ($slot -ge 0) { 5 } else { 0 }
            [pscustomobject]@{
                Key=$at.ToString('yyyyMMdd-HHmm')
                At=$at
                Open=$at.AddMinutes(-$lead)
                Close=$at.AddMinutes(3)
                Episode=if ($slot -lt 0) { -1 } else { $day*3+$slot }
            }
        }
    }
}

function Select-ReelSlot($Slots,[DateTime]$Now,[string]$History) {
    foreach ($item in $Slots) {
        if ($Now -ge $item.Close -or (Test-Path -LiteralPath (Join-Path $History $item.Key))) { continue }
        return $item
    }
}

function Set-ReelTeam([array]$Roster,[int]$Episode) {
    # Rotate by seat, then prefer different looking characters for the two speaking parts.
    if (!$Roster.Count) { return }
    $all=@($Roster | Sort-Object seatId)
    $lead=$all[$Episode % $all.Count]
    $others=@($all | Where-Object { $_.seatId -ne $lead.seatId })
    $lead
    if ($others.Count) {
        $distinct=@($others | Where-Object {$_.avatar -ne $lead.avatar})
        if ($distinct.Count) { $co=$distinct[[Math]::Floor($Episode/$all.Count) % $distinct.Count] }
        else { $co=$others[0] }
        $co
        $others | Where-Object { $_.seatId -ne $co.seatId }
    }
}

function Test-ReelPublishWindow($Slot,[DateTime]$Now,$Publisher,[array]$Present) {
    if ($Slot.Episode -lt 0 -or $Now -lt $Slot.At -or $Now -ge $Slot.Close) { return $false }
    foreach ($member in $Present) {
        if ($member.seatId -eq $Publisher.seatId -and $member.avatar -ceq $Publisher.avatar -and
            $member.costume -ceq $Publisher.costume) { return $true }
    }
    return $false
}
