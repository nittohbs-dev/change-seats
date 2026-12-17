#requires -Version 7.4
# No worker configuration, actual credentials, external requests or publishing.
param([string]$Ffmpeg)
. "$PSScriptRoot/Schedule.ps1"
. "$PSScriptRoot/Measure.ps1"
. "$PSScriptRoot/ReelTv.ps1"

function Assert-Tv([bool]$Ok,[string]$Name) {
    if (!$Ok) { throw "FAILED $Name" }
}
$testRoot=Join-Path $PSScriptRoot ('tv-test-'+[guid]::NewGuid().ToString('N'))
$slots=Join-Path $testRoot 'slots'
$ledger=Join-Path $testRoot 'reels-nbstest_y'
[void][IO.Directory]::CreateDirectory($ledger)
$replies=[Collections.Generic.List[string]]::new()
$logs=[Collections.Generic.List[string]]::new()
$scenario='ok'
function Write-ReelLog([string]$Line) { $logs.Add($Line) }
function Get-TokyoClock { $now }
function Assert-WorkerReady { if ($scenario -ceq 'stop') { throw 'REEL-STOP' } }
function Invoke-ReelOffice([string]$Kind,[string]$TvBody) {
    if ($Kind -cne 'tv' -or $scenario -ceq 'offline') { throw 'Office unavailable' }
    $replies.Add($TvBody)
}

try {
    $start=[datetime]'2026-12-17'
    $dates=@(Get-ReelSlots $start)
    $task=@{Preview=$false;Slot=$dates[5]}
    $now=$task.Slot.At.AddSeconds(7)
    $stamp=[DateTimeOffset]::new($now,[TimeSpan]::FromHours(9)).ToUnixTimeMilliseconds()
    # Replacement uses the removed Reel's episode number, but a different hash.
    $rows=foreach ($i in 0..5) {
        $key='20261217-'+(1000+$i).ToString()
        $folder=Join-Path $slots $key
        [void][IO.Directory]::CreateDirectory($folder)
        $title=if ($i -eq 4) { 'https://example.invalid' } else { '宇宙まで折ってみた'+$i }
        [IO.File]::WriteAllText("$folder/caption.txt",$title+"`nPRIVATE")
        $caption=(Get-FileHash "$folder/caption.txt").Hash
        if ($i -eq 1 -and $Ffmpeg) {
            & $Ffmpeg -loglevel error -nostdin -f lavfi -i 'color=c=red:s=90x160:r=10:d=2' -an -c:v libx264 "$folder/reel.mp4"
            if ($LASTEXITCODE) { throw 'Fixture creation failed' }
        } else { [IO.File]::WriteAllText("$folder/reel.mp4","not a video $i") }
        $hash=(Get-FileHash "$folder/reel.mp4").Hash
        $ep=[Math]::Max(1,$i)
        $receipt=@{episode=$ep;videoSHA256=$hash;state='CONFIRMED';captionSHA256=$caption;accountId='123';username='nbstest_y';mediaId=[string](300+$i)}
        $receipt | ConvertTo-Json -Compress | Set-Content -LiteralPath "$ledger/$i.jsonl"
        if ($i -eq 0) { $receipt.state='REMOVED' }
        if ($i -eq 2) { $receipt.state='UNKNOWN' }
        if ($i -eq 3) { [IO.File]::WriteAllText("$folder/caption.txt",'別の下書き') }
        $receipt | ConvertTo-Json -Compress | Set-Content -LiteralPath "$folder/confirmed.json"
        @{episode=$ep;videoSHA256=$hash;publishedUtc=[DateTimeOffset]::FromUnixTimeMilliseconds($stamp).AddHours(-11-$i).UtcDateTime.ToString('o')
            ageHours=$i+11;accountFollowers=12;likes=0;comments=2;shares=$i;views=-1;reach=55;saved='10';private='PRIVATE'}
    }
    $known=Get-ReelReceipts '123' $testRoot $slots
    $sources=@{}
    foreach ($record in $known.Values) { $sources[$record.videoSHA256]=$record }
    Assert-Tv ($sources.Count -eq 4) 'removed and unknown excluded'
    [array]::Reverse($rows)
    Send-ReelTv $task $rows $sources $slots $Ffmpeg
    Assert-Tv ($replies.Count -eq 1 -and $logs[0].EndsWith('TV_SENT')) 'single delivery for this slot'
    $data=ConvertFrom-Json -InputObject $replies[0]
    Assert-Tv ($data.account -ceq 'nbstest_y' -and $data.followers -eq 12 -and $data.measuredAt -eq $stamp) 'account snapshot and JST epoch'
    Assert-Tv ($data.posts.Count -eq 3 -and ($data.posts.shares -join ',') -eq '1,3,4') 'latest confirmed three sorted, no replacement mix-up'
    $first=$data.posts[0]
    Assert-Tv ($first.title -ceq '宇宙まで折ってみた1' -and $first.kind -ceq 'REEL' -and $first.publishedAt -eq $stamp-43200000) 'published first line'
    Assert-Tv ($first.likes -eq 0 -and $first.reach -eq 55 -and $first.comments -eq 2 -and
        $null -eq $first.saved -and $null -eq $first.views) 'explicit zero distinct from unavailable'
    Assert-Tv ($replies[0] -notmatch 'PRIVATE|別の下書き|https:|accountId|mediaId|videoSHA|episode|caption') 'no leaks'
    Assert-Tv ($null -eq $data.posts[1].thumbnail) 'unreadable MP4 omitted'
    if ($Ffmpeg) {
        $image=[Convert]::FromBase64String($first.thumbnail)
        Assert-Tv ($image.Length -gt 100 -and $image.Length -le 80KB -and $image[0] -eq 255 -and $image[1] -eq 216) 'bounded jpeg'
        $wrong=Get-ReelTvThumbnail $Ffmpeg "$slots/20261217-1001/reel.mp4" ('F'*64)
        Assert-Tv ($null -eq $wrong) 'changed video is never shared'
    }
    $now=$task.Slot.Close
    Send-ReelTv $task $rows $sources $slots ''
    $now=$task.Slot.At.AddSeconds(-1)
    Send-ReelTv $task $rows $sources $slots ''
    $now=$task.Slot.At
    $task.Preview=$true
    Send-ReelTv $task $rows $sources $slots ''
    $task.Preview=$false
    Send-ReelTv $task $rows @{} $slots ''
    $scenario='stop'
    Send-ReelTv $task $rows $sources $slots ''
    $scenario='offline'
    Send-ReelTv $task $rows $sources $slots ''
    Assert-Tv ($logs[-1].EndsWith('TV_UNAVAILABLE') -and $replies.Count -eq 1) 'no preview, backfill, pause or retry; network error nonfatal'
    $scenario='ok'
    foreach ($slot in $dates[0..5]) {
        $task.Slot=$slot
        $now=$slot.At
        Send-ReelTv $task $rows $sources $slots ''
    }
    Assert-Tv ($replies.Count -eq 4) 'only three analysis slots'
    'PASS Reel TV receipt binding, restricted fields, UTC/JST, slots, pause, best-effort delivery and missing data'
} finally {
    $resolved=(Resolve-Path -LiteralPath $testRoot).Path
    if ((Split-Path -Parent $resolved) -eq $PSScriptRoot -and (Split-Path -Leaf $resolved) -cmatch '\Atv-test-[0-9a-f]{32}\z') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
