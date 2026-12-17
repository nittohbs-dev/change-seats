#requires -Version 7.4
# Synthetic JSON receipts + in-memory Meta responses. Never construct an HTTP client or load worker settings.
. "$PSScriptRoot/OfficeReel.ps1"
. "$PSScriptRoot/Measure.ps1"
. "$PSScriptRoot/Schedule.ps1"

function Assert-Measurement([bool]$Ok,[string]$Message) {
    if (!$Ok) { throw "FAILED $Message" }
}

function Write-TestLedger([string]$Media,[string]$Hash,[string]$Status='CONFIRMED',[string]$Account='111') {
    $data=@{mediaId=$Media;state=$Status;videoSHA256=$Hash;username='nbstest_y';accountId=$Account}
    $data | ConvertTo-Json -Compress | Set-Content -LiteralPath "$ledger/$Media.jsonl" -Encoding utf8
}
function Write-TestSlot([string]$Folder,[string]$Hash,$Episode) {
    $dir=Join-Path $slots $Folder
    [void][IO.Directory]::CreateDirectory($dir)
    @{videoSHA256=$Hash;episode=$Episode} | ConvertTo-Json | Set-Content -LiteralPath "$dir/confirmed.json"
    @{title='架空の原案'; lines=@('一','二','三','四','五','六')} | ConvertTo-Json | Set-Content -LiteralPath "$dir/story.json"
}

function New-MetricMock([string]$Mode) {
    $api=@{Id='111';Directory=$root;Token='OFFLINE';Mode=$Mode;Requests=[Collections.Generic.List[string]]::new()}
    $api.Mock={
        param($Request)
        if ($Request.Method.Method -cne 'GET' -or $Request.RequestUri.Host -cne 'graph.facebook.com' -or
            $Request.Headers.Authorization.Parameter -cne 'OFFLINE' -or $Request.Content) { throw 'unexpected request' }
        $path=$Request.RequestUri.PathAndQuery
        $Session.Requests.Add($path)
        switch -Exact ($path) {
            '/v27.0/me/assigned_instagram_accounts?fields=id,username' { return '{"data":[{"id":"111","username":"nbstest_y"}]}' }
            '/v27.0/111?fields=id,username' {
                if ($Session.Mode -eq 'wrong-target') { return '{"id":"111","username":"elsewhere"}' }
                return '{"id":"111","username":"nbstest_y"}'
            }
            '/v27.0/111?fields=id,username,followers_count' {
                if ($Session.Mode -eq 'partial') { return '{"error":{"code":100}}' }
                if ($Session.Mode -eq 'account-only') { return '{"id":"111","username":"nbstest_y","followers_count":0}' }
                return '{"id":"111","username":"nbstest_y","followers_count":15}'
            }
            '/v27.0/111/media?fields=id,media_product_type,like_count,comments_count,timestamp&limit=100' {
                $stamp=[DateTimeOffset]::UtcNow.AddMinutes(-245)
                $old=$stamp.AddDays(-2).ToString('yyyy-MM-ddTHH:mm:ss')+'+0000'
                if ($Session.Mode -eq 'account-only') {
                    return ConvertTo-Json -Depth 4 -InputObject @{data=@(@{id='341';media_product_type='REELS';timestamp=$old})}
                }
                return ConvertTo-Json -Compress -Depth 5 -InputObject @{data=@(
                    @{id='333';media_product_type='REELS';timestamp=$old;like_count=2;comments_count=0},
                    @{id='334';media_product_type='REELS';timestamp=$stamp.ToString('o');like_count=0;comments_count=3},
                    @{id='335';media_product_type='REELS';timestamp=$old;like_count=999},
                    @{id='336';media_product_type='REELS';timestamp=$old;like_count=999},
                    @{id='337';media_product_type='REELS';timestamp=$old;like_count=999},
                    @{id='338';media_product_type='REELS';timestamp=$old;like_count=999},
                    @{id='339';media_product_type='FEED';timestamp=$old;like_count=999},
                    @{id='340';media_product_type='REELS';timestamp='not a timestamp';like_count=999},
                    @{id='341';media_product_type='REELS';timestamp=$old;like_count=-1;comments_count='12'},
                    @{id='342';media_product_type='REELS';timestamp=$stamp.AddDays(1).ToString('o');like_count=999},
                    @{id='343';media_product_type='REELS';timestamp=$stamp.AddDays(-1).ToString('o');comments_count=0},
                    @{id='334';media_product_type='REELS';timestamp=$stamp.ToString('o');like_count=0;comments_count=3}
                )}
            }
        }
        if ($Session.Mode -eq 'partial') { return '{"error":{"code":100}}' }
        if ($path -cmatch '^/v27.0/(333|334|341|343)/insights\?metric=([a-z_,]+)$') {
            $id=$Matches[1]
            $names=$Matches[2]
            if ($id -ceq '341') { return '{"data":[]}' }
            if ($names -ceq 'follows' -or $names -ceq 'profile_visits') {
                if ($Session.Mode -eq 'optional') {
                    return '{"data":[{"name":"'+$names+'","values":[{"value":1}]}]}'
                }
                return '{"error":{"code":100}}'
            }
            if ($names -ceq 'reach,saved,shares,views') {
                if ($id -ceq '333') { return '{"error":{"code":100}}' }
                if ($id -ceq '343') { return '{"data":[{"name":"reach","values":[{"value":0}]},{"name":"views","values":[]}]}' }
                return '{"data":[{"name":"reach","values":[{"value":42}]},{"name":"shares","total_value":{"value":2}},{"name":"saved","values":[{"value":0}]},{"name":"views","values":[{"value":55}]},{"name":"irrelevant","values":[{"value":9}]}]}'
            }
            if ($names -ceq 'reach,saved,shares') {
                return '{"data":[{"name":"reach","values":[{"value":18}]},{"name":"shares","values":[{"value":-1}]}]}'
            }
        }
        throw 'Unexpected route'
    }
    return $api
}

$root=Join-Path $PSScriptRoot ('measure-test-'+[Guid]::NewGuid().ToString('N'))
$ledger=Join-Path $root 'reels-nbstest_y'
$slots=Join-Path $root 'slots'
[void][IO.Directory]::CreateDirectory($ledger)
try {
    $prototype='2BC67DBDDF6E269594025E8259FF61832454AEF9B7024D518478D4C6F7170CD4'
    Write-TestLedger 333 $prototype
    Write-TestLedger 334 ('a'*64)
    Write-TestSlot '20261217-1330' ('A'*64) 1
    Write-TestLedger 335 ('B'*64) 'UNKNOWN'
    Write-TestSlot '20261217-1630' ('B'*64) 2
    Write-TestLedger 336 ('C'*64) 'CONFIRMED' '222'
    Write-TestSlot '20261218-1030' ('C'*64) 3
    Write-TestLedger 337 ('D'*64) # Unmapped and unrelated. Never assign to the prototype.
    Write-TestLedger 338 ('E'*64)
    Write-TestSlot '20261218-1330' ('E'*64) 4
    Write-TestSlot '20261218-1630' ('E'*64) 5
    $dates=@(Get-ReelSlots ([datetime]'2026-12-17'))
    $releases=@($dates | Where-Object Episode -ge 0)
    foreach ($id in 339..343) {
        $hash=('{0:X64}' -f $id)
        Write-TestLedger $id $hash
        $episode=$id-333
        Write-TestSlot $releases[$episode].Key $hash $episode
    }
    Write-TestLedger 344 'not-a-hash'
    Write-TestSlot '20261220-1630' 'not-a-hash' 11
    Write-TestLedger 345 ('F'*64)
    Write-TestSlot 'preview-123' ('F'*64) 9
    Write-TestLedger 346 ('7'*64)
    Write-TestSlot $releases[12].Key ('7'*64) 12
    @{videoSHA256='7'*64;episode=12;mediaId='999'} | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $slots ($releases[12].Key+'/confirmed.json'))
    '{broken' | Set-Content -LiteralPath "$ledger/partial.jsonl"
    $known=Get-ReelReceipts '111' $root $slots
    Assert-Measurement (($known.Keys | Sort-Object) -join ',' -ceq '333,334,339,340,341,342,343') 'receipt identity, hash, state, slot and ambiguity checks'
    $api=New-MetricMock 'normal'
    $rows=@(Read-ReelMeasurements $api $known)
    Assert-Measurement ($rows.Count -eq 3 -and ($rows.episode -join ',') -ceq '1,10,-1') 'newest first and deduplicated, trial film separately identified'
    $current=$rows[0]
    Assert-Measurement ($current.videoSHA256 -ceq ('A'*64) -and $current.ageHours -eq 4 -and $current.ageSeconds -ge 14700 -and
        $current.publishedUtc.EndsWith('Z')) 'source and UTC snapshot'
    Assert-Measurement ($current.views -eq 55 -and $current.reach -eq 42 -and $current.shares -eq 2 -and
        $current.saved -eq 0 -and $current.likes -eq 0 -and $current.comments -eq 3) 'numeric, total_value, explicit zero'
    Assert-Measurement ($rows[1].reach -eq 0 -and !$rows[1].ContainsKey('views')) 'empty metric omitted'
    Assert-Measurement ($rows[2].reach -eq 18 -and !$rows[2].ContainsKey('views') -and !$rows[2].ContainsKey('shares')) 'fallback and negative filtering'
    Assert-Measurement (($rows.accountFollowers -join ',') -eq '15,15,15') 'one account-level count'
    Assert-Measurement (@($api.Requests -match 'followers_count').Count -eq 1) 'no repeated account calls'
    foreach ($key in @('follows','profile_visits')) {
        Assert-Measurement (@($api.Requests -match ('metric='+$key+'$')).Count -eq 1 -and !$current.ContainsKey($key)) 'unsupported Reel conversions probed once'
    }
    Assert-Measurement (!(($rows | ConvertTo-Json) -match 'mediaId|accountId|token|username|irrelevant|nbstest_y|caption|permalink|架空')) 'no IDs, arbitrary text or credentials'
    Assert-Measurement (!($api.Requests -match '/(335|336|337|338|339|340|342)/insights')) 'no requests for unrelated or invalid media'
    $optional=@(Read-ReelMeasurements (New-MetricMock 'optional') $known)
    Assert-Measurement ($optional[0].follows -eq 1 -and $optional[0].profile_visits -eq 1) 'only explicit supported per-Reel metrics'
    $partial=@(Read-ReelMeasurements (New-MetricMock 'partial') $known)
    Assert-Measurement ($partial.Count -eq 3 -and $partial[0].comments -eq 3 -and !$partial[0].ContainsKey('accountFollowers') -and
        !$partial[0].ContainsKey('reach')) 'unavailable account count and insight errors preserve media counts'
    $snapshot=@(Read-ReelMeasurements (New-MetricMock 'account-only') $known)
    Assert-Measurement ($snapshot.Count -eq 1 -and $snapshot[0].accountFollowers -eq 0 -and
        !$snapshot[0].ContainsKey('follows') -and !$snapshot[0].ContainsKey('likes')) 'account-only is never a per-Reel outcome'
    $empty=New-MetricMock 'empty'
    Assert-Measurement (@(Read-ReelMeasurements $empty @{}).Count -eq 0 -and !$empty.Requests.Count) 'no confirmed receipts means no requests'
    $wrong=New-MetricMock 'wrong-target'
    try { $null=Read-ReelMeasurements $wrong $known; throw 'wrong target accepted' }
    catch { if ($_.Exception.Message -cne 'REEL-PROFILE') { throw } }
    Assert-Measurement ($wrong.Requests.Count -eq 2) 'stop before sampling another account'
    [IO.File]::WriteAllText((Join-Path $root 'REELS_STOP'),'paused')
    $paused=New-MetricMock 'normal'
    try { $null=Read-ReelMeasurements $paused $known; throw 'pause ignored' }
    catch { if ($_.Exception.Message -cne 'REEL-STOP') { throw } }
    Assert-Measurement (!$paused.Requests.Count) 'STOP blocks analysis'
    $measurements=@($dates | Where-Object Episode -lt 0)
    Assert-Measurement ($measurements.Count -eq 21 -and ($measurements[0..2].ForEach({$_.At.ToString('HH:mm')}) -join ',') -eq '09:00,12:00,17:50') 'existing JST slots only'
    'PASS offline Reel receipt matching, views fallback, account snapshot, per-Reel metrics, JST and pause'
} finally {
    $resolved=(Resolve-Path -LiteralPath $root).Path
    if ((Split-Path -Parent $resolved) -eq $PSScriptRoot -and (Split-Path -Leaf $resolved) -cmatch '\Ameasure-test-[0-9a-f]{32}\z') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
