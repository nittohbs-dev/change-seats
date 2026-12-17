#requires -Version 7.4
using namespace System.Net.Http
using namespace System.IO
using namespace System.Text

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-ReelAsset([string]$Video, [string]$Caption, [string]$VideoSHA256, [string]$CaptionSHA256) {
    $mp4 = Get-Item -LiteralPath $Video
    $txt = Get-Item -LiteralPath $Caption
    if ($mp4.Extension -ine '.mp4' -or $mp4.Length -gt 300000000 -or
        $txt.Length -gt 10000) { throw 'REEL-SIZE' }
    # Hash exactly what will be sent. Replacing either file during processing cannot change the post.
    $bytes = [File]::ReadAllBytes($mp4.FullName)
    $text = [File]::ReadAllBytes($txt.FullName)
    $v = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
    $c = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($text))
    if (($VideoSHA256 -and $v -ine $VideoSHA256) -or ($CaptionSHA256 -and $c -ine $CaptionSHA256)) {
        throw 'REEL-HASH'
    }
    $captionText = [UTF8Encoding]::new($false,$true).GetString($text)
    if ($captionText.StartsWith([char]0xfeff)) { $captionText = $captionText.Substring(1) }
    $characters = $captionText.Length - [regex]::Matches($captionText, '[\uDC00-\uDFFF]').Count
    if ([string]::IsNullOrWhiteSpace($captionText) -or $characters -gt 2200 -or $captionText.Contains([char]0)) {
        throw 'REEL-CAPTION'
    }
    # Basic structural check for the faststart MP4 exported by this workflow.
    $offset = 0
    $moov = $false
    $mdat = $false
    while ($offset -lt $bytes.Length) {
        if ($offset + 8 -gt $bytes.Length) { throw 'REEL-MP4' }
        $size = [Net.IPAddress]::NetworkToHostOrder([BitConverter]::ToInt32($bytes, $offset))
        $box = [Encoding]::ASCII.GetString($bytes, $offset+4, 4)
        if ($size -lt 8 -or $offset + $size -gt $bytes.Length -or ($offset -eq 0 -and $box -cne 'ftyp')) {
            throw 'REEL-MP4'
        }
        if ($box -ceq 'moov') { $moov = $true }
        if ($box -ceq 'mdat') {
            if (!$moov -or $size -eq 8) { throw 'REEL-FASTSTART' }
            $mdat = $true
        }
        $offset += $size
    }
    if (!$mdat) { throw 'REEL-MP4' }
    return @{ Video=$bytes; Caption=$captionText; VideoSHA256=$v; CaptionSHA256=$c; Characters=$characters }
}

function Assert-ReelTarget($Settings) {
    if ($Settings.mode -isnot [string] -or $Settings.mode -cne 'publish' -or
        $Settings.username -isnot [string] -or $Settings.username -cne 'nbstest_y' -or
        [string]$Settings.accountId -cnotmatch '\A[0-9]{1,32}\z') { throw 'REEL-TARGET' }
}

function Assert-ReelEnabled($Session) {
    if ($Session.Directory) {
        foreach ($flag in @('STOP','REELS_STOP')) {
            if (Test-Path -LiteralPath (Join-Path $Session.Directory $flag)) { throw 'REEL-STOP' }
        }
    }
}

function Invoke-ReelRequest($Session, [string]$Path, [hashtable]$Form, [byte[]]$Binary) {
    $upload = $null -ne $Binary
    if ($upload) {
        if ($Path -cnotmatch '\A[0-9]{1,32}\z') { throw 'REEL-ID' }
        $url = "https://rupload.facebook.com/ig-api-upload/v27.0/$Path"
    } else {
        $url = "https://graph.facebook.com/v27.0/$Path"
    }
    $method = if ($upload -or $Form) { [HttpMethod]::Post } else { [HttpMethod]::Get }
    $request = [HttpRequestMessage]::new($method,$url)
    $scheme = if ($upload) { 'OAuth' } else { 'Bearer' }
    try {
        $request.Headers.Authorization = [Headers.AuthenticationHeaderValue]::new($scheme,$Session.Token)
        if ($upload) {
            $request.Headers.Add('offset','0')
            $request.Headers.Add('file_size',[string]$Binary.Length)
            $request.Content = [ByteArrayContent]::new($Binary)
            $request.Content.Headers.ContentType = [Headers.MediaTypeHeaderValue]::new('application/octet-stream')
        } elseif ($Form) {
            $values = [Collections.Generic.Dictionary[string,string]]::new()
            foreach ($entry in $Form.GetEnumerator()) { $values.Add($entry.Key,$entry.Value) }
            $request.Content = [FormUrlEncodedContent]::new($values)
        }
        if ($Session.Mock) {
            $json = & $Session.Mock $request
        } else {
            # No redirects, no external tools, no tokens in a URL or in command-line arguments.
            $response = $Session.Client.Send($request)
            try {
                if (!$response.IsSuccessStatusCode) { throw 'REEL-HTTP' }
                $json = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
            } finally { $response.Dispose() }
        }
        $result = ConvertFrom-Json -InputObject $json -AsHashtable -Depth 32
        if ($result -isnot [Collections.IDictionary] -or $result.Contains('error')) { throw 'REEL-RESPONSE' }
        return $result
    } finally { $request.Dispose() }
}

function Assert-ReelAccount($Session) {
    $id = $Session.Id
    $resource = 'me/assigned_instagram_accounts?fields=id,username'
    $path = $resource
    $cursors = [Collections.Generic.HashSet[string]]::new()
    for ($i=0; $i -lt 10; $i++) {
        $page = Invoke-ReelRequest $Session $path
        if ($page['data'] -isnot [array]) { throw 'REEL-ASSIGNMENT' }
        foreach ($item in $page['data']) {
            if ([string]$item['id'] -cne $id) { continue }
            if ([string]$item['username'] -cne 'nbstest_y') { throw 'REEL-ASSIGNMENT' }
            $profile = Invoke-ReelRequest $Session ($id + '?fields=id,username')
            if ([string]$profile['id'] -cne $id -or [string]$profile['username'] -cne 'nbstest_y') {
                throw 'REEL-PROFILE'
            }
            return
        }
        if (!$page['paging'] -or !$page['paging']['next']) { break }
        $cursor = [string]$page['paging']['cursors']['after']
        if ($cursor -cnotmatch '\A[!-~]{1,4096}\z' -or !$cursors.Add($cursor)) { throw 'REEL-CURSOR' }
        $path = $resource + '&after=' + [Uri]::EscapeDataString($cursor)
    }
    throw 'REEL-ASSIGNMENT'
}

function Write-ReelRecord([Stream]$Stream, [hashtable]$Record, [string]$State) {
    $Record.state = $State
    $Record.utc = [DateTime]::UtcNow.ToString('o')
    $line = (ConvertTo-Json -InputObject $Record -Compress) + [Environment]::NewLine
    $data = [Encoding]::UTF8.GetBytes($line)
    $Stream.Write($data,0,$data.Length)
    if ($Stream -is [FileStream]) { $Stream.Flush($true) } else { $Stream.Flush() }
}

function Invoke-ReelWorkflow($Session,$Asset) {
    $id = $Session.Id
    $record = @{ accountId=$id; username='nbstest_y'; videoSHA256=$Asset.VideoSHA256; captionSHA256=$Asset.CaptionSHA256 }
    $Session.Stage = 'VERIFY'
    Assert-ReelEnabled $Session
    if ($Session.Directory) {
        $dir = Join-Path $Session.Directory 'reels-nbstest_y'
        $ledger = Join-Path $dir ($Asset.VideoSHA256 + '.jsonl')
        if (Test-Path -LiteralPath $ledger) { throw 'REEL-DUPLICATE' }
    } elseif (!$Session.Mock) { throw 'REEL-LEDGER' }
    Assert-ReelAccount $Session
    Assert-ReelEnabled $Session
    $Session.Stage = 'CREATE'
    $created = Invoke-ReelRequest $Session "$id/media" @{
        media_type='REELS'; upload_type='resumable'; share_to_feed='false'; caption=$Asset.Caption
    }
    $container = [string]$created['id']
    if ($container -cnotmatch '\A[0-9]{1,32}\z') { throw 'REEL-ID' }
    $record.containerId = $container
    Assert-ReelEnabled $Session
    $Session.Stage = 'UPLOAD'
    $uploaded = Invoke-ReelRequest $Session $container -Binary $Asset.Video
    if ($uploaded['success'] -isnot [bool] -or !$uploaded['success']) { throw 'REEL-UPLOAD' }
    $Session.Stage = 'PROCESS'
    for ($attempt=0; $attempt -lt 5; $attempt++) {
        if ($attempt -gt 0 -and !$Session.Mock) { Start-Sleep -Seconds 60 }
        Assert-ReelEnabled $Session
        $status = Invoke-ReelRequest $Session ($container + '?fields=status_code')
        if ($status['status_code'] -ceq 'FINISHED') { break }
        if ($status['status_code'] -cne 'IN_PROGRESS') { throw 'REEL-PROCESS' }
    }
    if ($attempt -eq 5) { throw 'REEL-TIMEOUT' }
    $Session.Stage = 'REVERIFY'
    Assert-ReelAccount $Session
    Assert-ReelEnabled $Session
    # The daily worker checks the JST slot and actual attendance after Meta finishes processing.
    if ($Session['BeforePublish']) {
        $Session.Stage = 'ATTENDANCE'
        $gate = & $Session['BeforePublish']
        if ($gate -isnot [bool] -or !$gate) { throw 'REEL-STOP' }
        Assert-ReelEnabled $Session
    }
    # Atomic CreateNew is the final guard even if two processes started simultaneously.
    # Any record (including a partial file left by a crash) blocks re-publication of this MP4.
    $Session.Stage = 'LEDGER'
    if ($Session.Directory) {
        [void][Directory]::CreateDirectory($dir)
        $stream = [File]::Open($ledger,[FileMode]::CreateNew,[FileAccess]::Write,[FileShare]::None)
    } else { $stream = [MemoryStream]::new() }
    try {
        Write-ReelRecord $stream $record 'PUBLISHING'
        Assert-ReelEnabled $Session
        $Session.Stage = 'UNKNOWN'
        try {
            $published = Invoke-ReelRequest $Session "$id/media_publish" @{creation_id=$container}
            $media = [string]$published['id']
            if ($media -cnotmatch '\A[0-9]{1,32}\z') { throw 'REEL-ID' }
        } catch {
            Write-ReelRecord $stream $record 'UNKNOWN'
            throw 'REEL-UNKNOWN'
        }
        $Session.Stage = 'PUBLISHED_UNVERIFIED'
        $record.mediaId = $media
        Write-ReelRecord $stream $record 'PUBLISHED'
        $post = Invoke-ReelRequest $Session ($media + '?fields=id,owner,username,media_product_type,permalink')
        if ([string]$post['id'] -cne $media -or [string]$post['owner']['id'] -cne $id -or
            [string]$post['username'] -cne 'nbstest_y' -or [string]$post['media_product_type'] -cne 'REELS') {
            throw 'REEL-VERIFY-POST'
        }
        $link = [string]$post['permalink']
        if ($link -cnotmatch '\Ahttps://(?:www\.)?instagram\.com/(?:reel|p)/[A-Za-z0-9_-]+/?\z') {
            throw 'REEL-LINK'
        }
        Write-ReelRecord $stream $record 'CONFIRMED'
        return $link
    } finally { $stream.Dispose() }
}

function Invoke-ReelMock([HttpRequestMessage]$Request) {
    switch -CaseSensitive ($Request.RequestUri.PathAndQuery) {
        '/v27.0/me/assigned_instagram_accounts?fields=id,username' { return '{"data":[{"id":"111","username":"nbstest_y"}]}' }
        '/v27.0/111?fields=id,username' { return '{"id":"111","username":"nbstest_y"}' }
        '/v27.0/111/media' { return '{"id":"222"}' }
        '/ig-api-upload/v27.0/222' { return '{"success":true}' }
        '/v27.0/222?fields=status_code' { return '{"status_code":"FINISHED"}' }
        '/v27.0/111/media_publish' { return '{"id":"333"}' }
        '/v27.0/333?fields=id,owner,username,media_product_type,permalink' {
            return '{"id":"333","owner":{"id":"111"},"username":"nbstest_y","media_product_type":"REELS","permalink":"https://www.instagram.com/reel/offline/"}'
        }
        default { throw 'REEL-MOCK' }
    }
}
