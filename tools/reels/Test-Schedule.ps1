#requires -Version 7.4
. "$PSScriptRoot/Schedule.ps1"
function Assert-Plan([bool]$Ok,[string]$Message) {
    if (!$Ok) { throw $Message }
}
$start=[datetime]'2026-12-17'
$dates=@(Get-ReelSlots $start)
Assert-Plan ($dates.Count -eq 42) '21 publication and 21 analysis slots'
$times=@($dates | Where-Object Episode -ge 0)
Assert-Plan (($times.Episode -join ',') -eq ((0..20) -join ',')) 'Unique episodes'
foreach ($day in 0..6) {
    $date=$start.AddDays($day)
    $releases=@($times | Where-Object { $_.At.Date -eq $date })
    Assert-Plan (($releases.ForEach({$_.At.ToString('HH:mm')}) -join ',') -ceq '10:30,13:30,16:30') 'JST hours'
    $analysis=@($dates | Where-Object { $_.At.Date -eq $date -and $_.Episode -lt 0 })
    Assert-Plan (($analysis.ForEach({$_.At.ToString('HH:mm')}) -join ',') -ceq '09:00,12:00,17:50') 'JST analysis'
}
$empty=Join-Path $PSScriptRoot ('empty-'+[guid]::NewGuid().ToString('N'))
Assert-Plan (!(Select-ReelSlot $dates ($start.AddDays(7)) $empty)) 'Seven days exactly'
Assert-Plan ((Select-ReelSlot $dates ($start.AddHours(13)) $empty).Episode -eq 1) 'No backfill'
Assert-Plan ((Select-ReelSlot $dates ($start.AddHours(13).AddMinutes(33)) $empty).Episode -eq 2) 'No late delivery'
$a=@{seatId=2;avatar='nukumo';costume='none'}
$b=@{seatId=3;avatar='nukumo';costume='none'}
$c=@{seatId=4;avatar='momone';costume='suit'}
Assert-Plan (@(Set-ReelTeam @() 1).Count -eq 0) 'No one at work'
Assert-Plan (@(Set-ReelTeam @($a) 5).Count -eq 1) 'Solo'
$team=@(Set-ReelTeam @($b,$a,$c) 0)
Assert-Plan (($team.seatId -join ',') -ceq '2,4,3') 'Prefer distinct leads'
Assert-Plan ((@(Set-ReelTeam @($c,$a,$b) 1)[0]).seatId -eq 3) 'Rotating team'
$s=$times[1]
Assert-Plan (Test-ReelPublishWindow $s $s.At $a @($a,$b)) 'Active publisher'
Assert-Plan (!(Test-ReelPublishWindow $s ($s.At.AddSeconds(-1)) $a @($a))) 'Too early'
Assert-Plan (!(Test-ReelPublishWindow $s $s.Close $a @($a))) 'Expired'
Assert-Plan (!(Test-ReelPublishWindow $s $s.At $a @())) 'Empty after rendering'
Assert-Plan (!(Test-ReelPublishWindow $s $s.At $a @($b))) 'Publisher left'
Assert-Plan (!(Test-ReelPublishWindow $s $s.At $a @(@{seatId=2;avatar='nukumo';costume='chef'}))) 'Outfit changed'
Assert-Plan (!(Test-ReelPublishWindow $dates[0] $dates[0].At $a @($a))) 'Analysis cannot publish'
'PASS 7-day window, expiry, rotation, presence, no backfill'
