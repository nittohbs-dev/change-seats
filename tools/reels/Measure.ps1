# Read only confirmed publications on the authorized account. No DM or comment text.
function Get-ReelMeasurements($Settings,[string]$State,[string]$History) {
    $ledger=Join-Path $State 'reels-nbstest_y'
    if (!(Test-Path -LiteralPath $ledger)) { return }
    $known=@{}
    foreach ($f in Get-ChildItem -LiteralPath $ledger -Filter '*.jsonl' -File) {
        try {
            $entry=Get-Content -LiteralPath $f.FullName -Tail 1 | ConvertFrom-Json
            if ($entry.state -cne 'CONFIRMED' -or $entry.accountId -cne $Settings.accountId -or
                $entry.username -cne 'nbstest_y' -or $entry.mediaId -cnotmatch '^\d{1,32}$') { continue }
            $known[[string]$entry.mediaId]=@{ hash=$entry.videoSHA256; episode=-1 }
        } catch { continue } # Ignore an incomplete receipt. Never retry publication.
    }
    if (!$known.Count) { return }
    $episodes=@{}
    foreach ($file in Get-ChildItem -LiteralPath $History -Directory) {
        if ($file.Name -cnotmatch '^\d{8}-\d{4}$') { continue }
        $receipt=Join-Path $file.FullName 'confirmed.json'
        if (Test-Path -LiteralPath $receipt) {
            try {
                $r=Get-Content -Raw -LiteralPath $receipt | ConvertFrom-Json
                $episodes[$r.videoSHA256]=$r.episode
            } catch { continue }
        }
    }
    $private=ConvertTo-SecureString -String ([IO.File]::ReadAllText($Settings.token))
    $handler=[Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect=$false
    $handler.UseCookies=$false
    $api=@{Id=[string]$Settings.accountId;Mock=$null;Client=[Net.Http.HttpClient]::new($handler)}
    $api.Client.Timeout=[TimeSpan]::FromSeconds(12)
    $api.Client.MaxResponseContentBufferSize=1048576
    try {
        $api.Token=[Net.NetworkCredential]::new('', $private).Password
        Assert-ReelAccount $api
        $data=Invoke-ReelRequest $api ($api.Id+'/media?fields=id,media_product_type,like_count,comments_count,timestamp&limit=100')
        $count=0
        foreach ($item in $data['data']) {
            $media=[string]$item['id']
            if ($item['media_product_type'] -cne 'REELS' -or !$known.ContainsKey($media)) { continue }
            $record=$known[$media]
            if ($episodes.ContainsKey($record.hash)) { $record.episode=$episodes[$record.hash] }
            $age=[DateTimeOffset]::UtcNow-[DateTimeOffset]::Parse($item['timestamp'])
            $row=@{episode=$record.episode;ageHours=[int][Math]::Max(0.0,[Math]::Floor($age.TotalHours))}
            if ($null -ne $item['like_count']) { $row.likes=[long]$item['like_count'] }
            if ($null -ne $item['comments_count']) { $row.comments=[long]$item['comments_count'] }
            # Insights can take time to arrive. Missing metrics stay missing.
            if ($count -lt 3) {
                try {
                    $metrics=Invoke-ReelRequest $api ($media+'/insights?metric=reach,saved,shares')
                    foreach ($metric in $metrics['data']) {
                        $key=[string]$metric['name']
                        if ($key -cin @('reach','saved','shares') -and $metric['values'].Count -and
                            $null -ne $metric['values'][0]['value']) {
                            $row[$key]=[long]$metric['values'][0]['value']
                        }
                    }
                } catch { }
            }
            $count++
            if ($row.Count -gt 2) { $row }
            if ($count -ge 21) { break }
        }
    } finally {
        $api.Token=$null
        $private.Dispose()
        $api.Client.Dispose()
    }
}
