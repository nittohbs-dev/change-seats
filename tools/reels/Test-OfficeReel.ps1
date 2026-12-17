#requires -Version 7.4
# No network client, credentials, real worker config or live publication in this test.
. (Join-Path $PSScriptRoot 'OfficeReel.ps1')
$script:checks = 0
function Assert-OfficeTest([bool]$Condition,[string]$Message) {
    if (!$Condition) { throw "FAILED $Message" }
    $script:checks++
}
function Assert-ReelException([string]$Code,[scriptblock]$Action) {
    try { $null = & $Action }
    catch {
        Assert-OfficeTest ($_.Exception.Message.Contains($Code)) ("expected " + $Code + ', received ' + $_.Exception.Message)
        return
    }
    throw "FAILED expected $Code"
}
function New-ReelTestSession([scriptblock]$Mock,[string]$Directory='') {
    return @{ Id='111'; Token='SIMULATION'; Mock=$Mock; Directory=$Directory; PublishCalls=0; Profiles=0; Polls=0 }
}
function Invoke-ReelScenario([string]$Failure,[string]$Directory='') {
    $session = New-ReelTestSession {
        param($r)
        $path = $r.RequestUri.AbsolutePath
        if ($path -ceq '/v27.0/me/assigned_instagram_accounts' -and $Failure -eq 'unassigned') {
            return '{"data":[{"id":"111","username":"other"}]}'
        }
        if ($path -ceq '/v27.0/111') {
            $session.Profiles++
            if ($Failure -eq 'changed' -and $session.Profiles -eq 2) { return '{"id":"112","username":"nbstest_y"}' }
            if ($Failure -eq 'stop' -and $session.Profiles -eq 2) { [IO.File]::WriteAllText((Join-Path $Directory 'STOP'),'paused') }
        }
        if ($path -ceq '/v27.0/111/media' -and $Failure -eq 'injection') { return '{"id":"1?access_token=BAD"}' }
        if ($path -ceq '/ig-api-upload/v27.0/222' -and $Failure -eq 'upload') { return '{"success":"false"}' }
        if ($path -ceq '/v27.0/222' -and $Failure -eq 'timeout') { return '{"status_code":"IN_PROGRESS"}' }
        if ($path -ceq '/v27.0/222' -and $Failure -eq 'processing') { return '{"status_code":"ERROR"}' }
        if ($path -ceq '/v27.0/111/media_publish') {
            $session.PublishCalls++
            if ($Failure -eq 'lost') { throw 'Network unavailable, private error' }
        }
        if ($path -ceq '/v27.0/333' -and $Failure -eq 'type') {
            return '{"id":"333","owner":{"id":"111"},"username":"nbstest_y","media_product_type":"FEED"}'
        }
        Invoke-ReelMock $r
    } $Directory
    try { Invoke-ReelWorkflow $session $asset }
    finally {
        $count = if ($Failure -in 'lost','type') { 1 } else { 0 }
        Assert-OfficeTest ($count -eq $session.PublishCalls) "publish count on $Failure"
    }
}

$root = Join-Path $PSScriptRoot ('test-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$video = Join-Path $root 'fixture.mp4'
$caption = Join-Path $root 'fixture.txt'
try {
    # Tiny structural fixture, not a playable movie.
    [byte[]]$file = (0,0,0,12) + [Text.Encoding]::ASCII.GetBytes('ftypisom') +
        (0,0,0,8) + [Text.Encoding]::ASCII.GetBytes('moov') + (0,0,0,10) + [Text.Encoding]::ASCII.GetBytes('mdat') + (1,2)
    [IO.File]::WriteAllBytes($video,$file)
    $expectedText = 'ドア + 階段？🔑' + [Environment]::NewLine + '#オフィス & 100%' + [char]10
    [IO.File]::WriteAllText($caption,$expectedText,[Text.UTF8Encoding]::new($true))
    $preview = & (Join-Path $PSScriptRoot 'Send-OfficeReel.ps1') -Video $video -Caption $caption -Config (Join-Path $root 'missing')
    Assert-OfficeTest ($preview.State -ceq 'SIMULATED_OFFLINE' -and !$preview.ShareToFeed) 'offline mode ignores Config'
    Assert-OfficeTest ($preview.VideoSHA256 -ceq (Get-FileHash -LiteralPath $video).Hash) 'video digest'
    Assert-OfficeTest ($preview.CaptionSHA256 -ceq (Get-FileHash -LiteralPath $caption).Hash) 'caption digest'
    $asset = Get-ReelAsset $video $caption $preview.VideoSHA256 $preview.CaptionSHA256
    $denied = New-ReelTestSession {
        param($r)
        if ($r.RequestUri.AbsolutePath.EndsWith('/media_publish')) { throw 'Published despite empty office' }
        Invoke-ReelMock $r
    }
    $denied.BeforePublish = { $false }
    Assert-ReelException REEL-STOP { Invoke-ReelWorkflow $denied $asset }
    $denied.BeforePublish = { 'unexpected output'; $true }
    Assert-ReelException REEL-STOP { Invoke-ReelWorkflow $denied $asset }
    $allowed = New-ReelTestSession { param($r) Invoke-ReelMock $r }
    $allowed.BeforePublish = { $true }
    Assert-OfficeTest ((Invoke-ReelWorkflow $allowed $asset) -ceq 'https://www.instagram.com/reel/offline/') 'Passed attendance gate'
    Assert-ReelException REEL-HASH { Get-ReelAsset $video $caption ('a'*64) $preview.CaptionSHA256 }
    Assert-ReelException REEL-HASH { Get-ReelAsset $video $caption $preview.VideoSHA256 ('b'*64) }
    Assert-ReelTarget @{ mode='publish'; accountId='111'; username='nbstest_y' }
    Assert-ReelException REEL-TARGET { Assert-ReelTarget @{ mode='preview'; accountId='111'; username='nbstest_y' } }
    Assert-ReelException REEL-TARGET { Assert-ReelTarget @{ mode='publish'; accountId='111'; username='other' } }
    Assert-ReelException REEL-TARGET { Assert-ReelTarget @{ mode='publish'; accountId='111/'; username='nbstest_y' } }
    foreach ($item in @{
        unassigned='REEL-ASSIGNMENT'; changed='REEL-PROFILE'; injection='REEL-ID'; upload='REEL-UPLOAD'
        timeout='REEL-TIMEOUT'; processing='REEL-PROCESS'; type='REEL-VERIFY-POST'
    }.GetEnumerator()) {
        Assert-ReelException $item.Value { Invoke-ReelScenario $item.Key }
    }
    Assert-ReelException REEL-STOP { Invoke-ReelScenario stop $root }
    Remove-Item -LiteralPath (Join-Path $root 'STOP')
    $session = New-ReelTestSession {
        param($r)
        $path = $r.RequestUri.AbsolutePath
        $upload = $path -ceq '/ig-api-upload/v27.0/222'
        $hostName = if ($upload) { 'rupload.facebook.com' } else { 'graph.facebook.com' }
        $scheme = if ($upload) { 'OAuth' } else { 'Bearer' }
        Assert-OfficeTest ($r.RequestUri.Scheme -ceq 'https' -and $r.RequestUri.Host -ceq $hostName) 'host'
        Assert-OfficeTest ($r.Headers.Authorization.Scheme -ceq $scheme) 'authorization'
        Assert-OfficeTest (!$r.RequestUri.Query.Contains('SIMULATION')) 'no credentials in query'
        if ($path -ceq '/v27.0/me/assigned_instagram_accounts') {
            if (!$r.RequestUri.Query.Contains('&after=')) {
                return '{"data":[],"paging":{"next":"https://invalid.example","cursors":{"after":"a+/&"}}}'
            }
            Assert-OfficeTest ($r.RequestUri.Query.EndsWith('&after=a%2B%2F%26')) 'pagination ignores arbitrary next URL'
            return '{"data":[{"id":"111","username":"nbstest_y"}]}'
        }
        if ($path -ceq '/v27.0/111') { $session.Profiles++ }
        if ($path -ceq '/v27.0/111/media') {
            $body = [Web.HttpUtility]::ParseQueryString($r.Content.ReadAsStringAsync().Result)
            Assert-OfficeTest ($body['media_type'] -ceq 'REELS' -and $body['share_to_feed'] -ceq 'false') 'reel only'
            Assert-OfficeTest ($body['upload_type'] -ceq 'resumable' -and $body.Count -eq 4) 'resumable'
            Assert-OfficeTest ($body['caption'] -ceq $expectedText) 'preserve Unicode, form symbols and all line breaks'
        }
        if ($upload) {
            Assert-OfficeTest ($r.Method.Method -ceq 'POST' -and $r.Headers.GetValues('offset') -contains '0') 'offset'
            Assert-OfficeTest ($r.Headers.GetValues('file_size') -contains ([string]$file.Length)) 'file size'
            Assert-OfficeTest ([Linq.Enumerable]::SequenceEqual($r.Content.ReadAsByteArrayAsync().Result,$file)) 'binary body'
        }
        if ($path -ceq '/v27.0/222') {
            $session.Polls++
            if ($session.Polls -eq 1) { return '{"status_code":"IN_PROGRESS"}' }
        }
        if ($path -ceq '/v27.0/111/media_publish') {
            $session.PublishCalls++
            Assert-OfficeTest ($session.Profiles -eq 2 -and $session.Polls -eq 2) 'verified twice and waited for processing'
            Assert-OfficeTest ($r.Content.ReadAsStringAsync().Result -ceq 'creation_id=222') 'publish correct ID'
            Assert-OfficeTest (Test-Path -LiteralPath $ledger) 'claim before publishing'
        }
        Invoke-ReelMock $r
    } $root
    $ledger = Join-Path $root ('reels-nbstest_y/' + $asset.VideoSHA256 + '.jsonl')
    $link = Invoke-ReelWorkflow $session $asset
    Assert-OfficeTest ($link -ceq 'https://www.instagram.com/reel/offline/') 'verified link'
    $records = Get-Content -LiteralPath $ledger | ConvertFrom-Json
    Assert-OfficeTest (($records.state -join ',') -ceq 'PUBLISHING,PUBLISHED,CONFIRMED') 'success ledger'
    Assert-OfficeTest (!(Get-Content -Raw -LiteralPath $ledger).Contains('SIMULATION')) 'no secret in ledger'
    Assert-ReelException REEL-DUPLICATE { Invoke-ReelWorkflow $session $asset }
    Assert-OfficeTest ($session.PublishCalls -eq 1) 'publish only once'
    $lost = Join-Path $root 'lost'
    [void][IO.Directory]::CreateDirectory($lost)
    Assert-ReelException REEL-UNKNOWN { Invoke-ReelScenario lost $lost }
    $unknown = Get-Content -LiteralPath (Join-Path $lost ('reels-nbstest_y/' + $asset.VideoSHA256 + '.jsonl')) | ConvertFrom-Json
    Assert-OfficeTest (($unknown.state -join ',') -ceq 'PUBLISHING,UNKNOWN') 'unknown ledger'
    Assert-ReelException REEL-DUPLICATE { Invoke-ReelScenario retry $lost }
    [IO.File]::WriteAllText($caption,('a' * 2201))
    Assert-ReelException REEL-CAPTION { Get-ReelAsset $video $caption }
    [IO.File]::WriteAllText($caption,'test')
    [IO.File]::WriteAllText($video,'not an mp4')
    Assert-ReelException REEL-MP4 { Get-ReelAsset $video $caption }
    "PASS $script:checks offline checks"
} finally {
    $resolved = (Resolve-Path -LiteralPath $root).Path
    if ((Split-Path -Parent $resolved) -eq $PSScriptRoot -and (Split-Path -Leaf $resolved) -cmatch '^test-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
