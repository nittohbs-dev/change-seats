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
    # Interleave occupied seats so either office can lead even a short run of episodes.
    $himeji=@($Roster | Where-Object { $_.seatId -ge 1 -and $_.seatId -le 24 } | Sort-Object seatId)
    $komorebi=@($Roster | Where-Object { $_.seatId -ge 101 -and $_.seatId -le 124 } | Sort-Object seatId)
    $all=@(for ($i=0; $i -lt [Math]::Max($himeji.Count,$komorebi.Count); $i++) {
        if ($i -lt $himeji.Count) { $himeji[$i] }
        if ($i -lt $komorebi.Count) { $komorebi[$i] }
    })
    if (!$all.Count) { return }
    $index=$Episode % $all.Count
    $lead=$all[$index]
    $lead
    if ($all.Count -eq 1) { return }
    $others=@(for ($i=1; $i -lt $all.Count; $i++) { $all[($index+$i) % $all.Count] })
    # Pair the offices when possible, preferring distinct speaking characters.
    $partners=@($others | Where-Object { ($_.seatId -ge 101) -ne ($lead.seatId -ge 101) })
    if (!$partners.Count) { $partners=$others }
    $distinct=@($partners | Where-Object { $_.avatar -ne $lead.avatar })
    if ($distinct.Count) { $co=$distinct[[Math]::Floor($Episode/$all.Count) % $distinct.Count] }
    else { $co=$partners[0] }
    $co
    # Only the cast is limited to 24. Editor and publisher are next in rotation.
    $others | Where-Object { $_.seatId -ne $co.seatId } | Select-Object -First 22
}

function Test-ReelPublishWindow($Slot,[DateTime]$Now,$Publisher,[array]$Present) {
    if ($Slot.Episode -lt 0 -or $Now -lt $Slot.At -or $Now -ge $Slot.Close) { return $false }
    foreach ($member in $Present) {
        if ($member.seatId -eq $Publisher.seatId -and $member.avatar -ceq $Publisher.avatar -and
            $member.costume -ceq $Publisher.costume) { return $true }
    }
    return $false
}
