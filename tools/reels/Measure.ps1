#requires -Version 7.4
# The worker calls this only from its three analysis slots. No timers, publication, DM or comment text here.

function Get-ReelReceipts([string]$Account,[string]$State,[string]$History) {
    $ledger=Join-Path $State 'reels-nbstest_y'
    $known=@{}
    if (!(Test-Path -LiteralPath $ledger -PathType Container)) { return $known }

    # The manually released prototype predates the numbered slots. An arbitrary unmatched
    # publication must never be credited to the prototype or to an episode with a similar title.
    $prototype='2BC67DBDDF6E269594025E8259FF61832454AEF9B7024D518478D4C6F7170CD4'
    $episodes=@{ $prototype=@{episode=-1;videoSHA256=$prototype} }
    if (Test-Path -LiteralPath $History -PathType Container) {
        foreach ($slot in Get-ChildItem -LiteralPath $History -Directory) {
            if ($slot.LinkType -or $slot.Name -cnotmatch '\A[0-9]{8}-[0-9]{4}\z') { continue }
            $receipt=Join-Path $slot.FullName 'confirmed.json'
            try {
                if (!(Test-Path -LiteralPath $receipt -PathType Leaf) -or (Get-Item -LiteralPath $receipt).LinkType) { continue }
                $r=Get-Content -Raw -LiteralPath $receipt -Encoding utf8 | ConvertFrom-Json -AsHashtable
                $hash=[string]$r['videoSHA256']
                $ep=$r['episode']
                if ($hash -notmatch '\A[0-9A-Fa-f]{64}\z' -or $hash -eq $prototype -or
                    ($ep -isnot [int] -and $ep -isnot [long]) -or $ep -lt 0 -or $ep -gt 20 -or
                    ($r.Contains('state') -and $r['state'] -cne 'CONFIRMED') -or
                    ($r.Contains('username') -and $r['username'] -cne 'nbstest_y') -or
                    ($r.Contains('accountId') -and [string]$r['accountId'] -cne $Account)) { continue }
                $hash=$hash.ToUpperInvariant()
                # Do not guess a story if a hash occurs in more than one release slot.
                if ($episodes.ContainsKey($hash)) { $episodes[$hash]=$null; continue }
                $episodes[$hash]=@{episode=[int]$ep;videoSHA256=$hash;slot=$slot.Name}
                if ($r.Contains('mediaId')) { $episodes[$hash].media=[string]$r['mediaId'] }
            } catch { continue }
        }
    }

    $seen=@{}
    foreach ($file in Get-ChildItem -LiteralPath $ledger -Filter '*.jsonl' -File) {
        if ($file.LinkType) { continue }
        try {
            $entry=Get-Content -LiteralPath $file.FullName -Tail 1 -Encoding utf8 | ConvertFrom-Json -AsHashtable
            $media=[string]$entry['mediaId']
            $hash=[string]$entry['videoSHA256']
            if ($entry['state'] -cne 'CONFIRMED' -or [string]$entry['accountId'] -cne $Account -or
                $entry['username'] -cne 'nbstest_y' -or $media -cnotmatch '\A[0-9]{1,32}\z' -or
                $hash -notmatch '\A[0-9A-Fa-f]{64}\z') { continue }
            $slot=$episodes[$hash]
            if (!$slot -or $known.ContainsKey($media) -or
                ($slot.ContainsKey('media') -and $slot.media -cne $media) -or
                ($entry.Contains('episode') -and $entry['episode'] -ne $slot.episode)) {
                $known[$media]=$null
            } else {
                $slot.captionSHA256=[string]$entry['captionSHA256']
                $known[$media]=$slot
            }
            if ($seen.ContainsKey($hash)) {
                $known[$seen[$hash]]=$null
                $known[$media]=$null
            }
            $seen[$hash]=$media
        } catch { continue } # Ignore incomplete receipts. Never retry publication.
    }
    foreach ($key in @($known.Keys)) { if (!$known[$key]) { $known.Remove($key) } }
    return $known
}

function Test-ReelCount($Value) {
    return ($Value -is [int] -or $Value -is [long]) -and $Value -ge 0
}

function Add-ReelInsights($Api,[string]$Media,[hashtable]$Row,[string]$Names) {
    # https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights
    # Lifetime data may arrive up to 48h late. Omit missing metrics and retain explicit zeroes.
    $response=Invoke-ReelRequest $Api ($Media+'/insights?metric='+$Names)
    $allowed=$Names.Split(',')
    foreach ($metric in $response['data']) {
        if ($metric -isnot [Collections.IDictionary]) { continue }
        $key=[string]$metric['name']
        if ($key -cnotin $allowed) { continue }
        $value=$null
        $values=$metric['values']
        if ($values -is [array] -and $values.Count -eq 1 -and $values[0] -is [Collections.IDictionary]) {
            $value=$values[0]['value']
        }
        if ($null -eq $value -and $metric['total_value'] -is [Collections.IDictionary]) {
            $value=$metric['total_value']['value']
        }
        if (Test-ReelCount $value) { $Row[$key]=[long]$value }
    }
}

function Read-ReelMeasurements($Api,[hashtable]$Known) {
    if (!$Known.Count) { return }
    $clock=[Diagnostics.Stopwatch]::StartNew()
    Assert-ReelEnabled $Api
    Assert-ReelAccount $Api
    Assert-ReelEnabled $Api
    $followers=$null
    try {
        $profile=Invoke-ReelRequest $Api ($Api.Id+'?fields=id,username,followers_count')
    } catch { $profile=$null }
    if ($profile) {
        if ([string]$profile['id'] -cne $Api.Id -or $profile['username'] -cne 'nbstest_y') { throw 'REEL-PROFILE' }
        if (Test-ReelCount $profile['followers_count']) { $followers=[long]$profile['followers_count'] }
    }
    Assert-ReelEnabled $Api
    $data=Invoke-ReelRequest $Api ($Api.Id+'/media?fields=id,media_product_type,like_count,comments_count,timestamp&limit=100')
    if ($data['data'] -isnot [array]) { throw 'REEL-MEDIA' }
    $snapshot=[DateTimeOffset]::UtcNow
    $seen=[Collections.Generic.HashSet[string]]::new()
    $pending=foreach ($item in $data['data']) {
        if ($item -isnot [Collections.IDictionary]) { continue }
        $media=[string]$item['id']
        if ($item['media_product_type'] -cne 'REELS' -or !$Known.ContainsKey($media)) { continue }
        try {
            # ConvertFrom-Json often converts Instagram's UTC timestamp to a local DateTime.
            $stamp=$item['timestamp']
            if ($stamp -is [datetime] -and $stamp.Kind -ne [DateTimeKind]::Unspecified) {
                $published=[DateTimeOffset]$stamp
            } elseif ($stamp -is [string] -and $stamp -cmatch 'T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:?[0-9]{2})\z') {
                $published=[DateTimeOffset]::Parse($stamp,[cultureinfo]::InvariantCulture)
            } else { continue }
            if ($published -gt $snapshot) { continue }
        } catch { continue }
        if (!$seen.Add($media)) { continue }
        $record=$Known[$media]
        $age=$snapshot-$published
        $row=@{episode=$record.episode; videoSHA256=$record.videoSHA256; publishedUtc=$published.UtcDateTime.ToString('o')
            ageHours=[int][Math]::Floor($age.TotalHours); ageSeconds=[long][Math]::Floor($age.TotalSeconds)}
        if ($null -ne $followers) { $row.accountFollowers=$followers }
        $metrics=@{}
        if (Test-ReelCount $item['like_count']) { $metrics.likes=[long]$item['like_count'] }
        if (Test-ReelCount $item['comments_count']) { $metrics.comments=[long]$item['comments_count'] }
        @{media=$media;row=$row;metrics=$metrics}
    }

    # Reserve one request timeout (12s) inside a 90s enrichment budget. The initial
    # media counts remain usable when insights are unavailable or slow.
    $probe=@('follows','profile_visits')
    $hasSamples=$false
    $newest=$null
    foreach ($sample in ($pending | Sort-Object { $_.row.ageSeconds } | Select-Object -First 22)) {
        $media=$sample.media
        $newest ??= $sample.row
        $metrics=$sample.metrics
        Assert-ReelEnabled $Api
        if ($clock.Elapsed.TotalSeconds -lt 78) {
            try {
                Add-ReelInsights $Api $media $metrics 'reach,saved,shares,views'
            } catch {
                Assert-ReelEnabled $Api
                if ($clock.Elapsed.TotalSeconds -lt 78) {
                    try { Add-ReelInsights $Api $media $metrics 'reach,saved,shares' } catch { }
                }
            }
            # v27 currently lists these for Feed and Story. Probe independently once per
            # measurement and keep asking only for metrics actually supported on Reels.
            foreach ($name in $probe) {
                if ($clock.Elapsed.TotalSeconds -ge 78) { break }
                Assert-ReelEnabled $Api
                try { Add-ReelInsights $Api $media $metrics $name } catch { }
                if (!$metrics.ContainsKey($name)) { $probe=@($probe | Where-Object { $_ -cne $name }) }
            }
        }
        if (!$metrics.Count) { continue }
        $hasSamples=$true
        $sample.row+$metrics
    }
    # Preserve a single account-level snapshot if individual metrics are all delayed.
    # director.py excludes metadata-only rows from its per-Reel samples.
    if (!$hasSamples -and $newest -and $null -ne $followers) { $newest }
}

function Get-ReelMeasurements($Settings,[string]$State,[string]$History,[hashtable]$Sources=$null) {
    Assert-ReelTarget $Settings
    $known=Get-ReelReceipts $Settings.accountId $State $History
    if (!$known.Count) { return }
    # Keep local filenames and receipt details out of the metrics passed to Codex.
    if ($null -ne $Sources) {
        foreach ($record in $known.Values) { $Sources[$record.videoSHA256]=$record }
    }
    $handler=[Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect=$false
    $handler.UseCookies=$false
    $api=@{Id=[string]$Settings.accountId;Directory=$State;Mock=$null;Client=[Net.Http.HttpClient]::new($handler)}
    $api.Client.Timeout=[TimeSpan]::FromSeconds(12)
    $api.Client.MaxResponseContentBufferSize=1048576
    $private=$null
    try {
        Assert-ReelEnabled $api
        $private=ConvertTo-SecureString -String ([IO.File]::ReadAllText($Settings.token))
        $api.Token=[Net.NetworkCredential]::new('', $private).Password
        Read-ReelMeasurements $api $known
    } finally {
        $api.Token=$null
        if ($private) { $private.Dispose() }
        $api.Client.Dispose()
    }
}
