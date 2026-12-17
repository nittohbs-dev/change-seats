#requires -Version 7.4
# Build the staff TV from this slot's confirmed Instagram rows only. Never send the
# video, caption, metrics.json, CLI input/output, seat numbers or media IDs.

function Get-ReelTvThumbnail([string]$Ffmpeg,[string]$Video,[string]$Hash) {
    $file=$child=$buffer=$null
    try {
        $item=Get-Item -LiteralPath $Video -ErrorAction Stop
        if ($item.LinkType -or $item.PSIsContainer -or $item.Length -gt 300000000) { return }
        # Keep the source read-locked from verification through extraction.
        $file=[IO.File]::OpenRead($item.FullName)
        if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($file)) -ine $Hash) { return }
        $start=[Diagnostics.ProcessStartInfo]::new($Ffmpeg)
        $start.UseShellExecute=$false
        $start.CreateNoWindow=$true
        $start.RedirectStandardOutput=$true
        $start.RedirectStandardError=$true
        foreach ($arg in @('-nostdin','-v','error','-protocol_whitelist','file,pipe','-ss','1.2',
                '-f','mov','-i',$item.FullName,'-frames:v','1','-an','-map_metadata','-1',
                '-vf','scale=270:480','-q:v','5','-vcodec','mjpeg','-f','image2pipe','pipe:1')) {
            $start.ArgumentList.Add($arg)
        }
        $child=[Diagnostics.Process]::Start($start)
        $buffer=[IO.MemoryStream]::new()
        $copy=$child.StandardOutput.BaseStream.CopyToAsync($buffer)
        $errors=$child.StandardError.ReadToEndAsync()
        if (!$child.WaitForExit(5000) -or $child.ExitCode -ne 0 -or !$copy.Wait(1000) -or
            $buffer.Length -lt 100 -or $buffer.Length -gt 80KB) { return }
        $bytes=$buffer.ToArray()
        if ($bytes[0] -eq 255 -and $bytes[1] -eq 216 -and $bytes[-2] -eq 255 -and $bytes[-1] -eq 217) {
            return [Convert]::ToBase64String($bytes)
        }
    } catch { return } # Thumbnail failure must not discard the measured counts.
    finally {
        if ($child) {
            if (!$child.HasExited) { $child.Kill($true); [void]$child.WaitForExit(1000) }
            $child.Dispose()
        }
        if ($buffer) { $buffer.Dispose() }
        if ($file) { $file.Dispose() }
    }
}

function Get-ReelTvTitle([string]$Folder,[string]$Hash) {
    # The opening line of the actual caption is public. Creative notes and
    # internal story titles are not part of the handoff to the shared TV.
    try {
        $item=Get-Item -LiteralPath (Join-Path $Folder 'caption.txt') -ErrorAction Stop
        if (!$item.LinkType -and !$item.PSIsContainer -and $item.Length -le 10000) {
            $bytes=[IO.File]::ReadAllBytes($item.FullName)
            if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)) -ieq $Hash) {
                $line=[Text.Encoding]::UTF8.GetString($bytes).Split([char]10)[0].Trim()
                if ($line -cmatch '\A[ぁ-んァ-ヿ一-龯々０-９0-9、。？！「」『』・…〜～ーっ 　!?（）％×]{1,32}\z' -and
                    $line -cmatch '[ぁ-んァ-ヿ一-龯]' -and $line -cnotmatch '[0-9０-９]{5}') {
                    return $line
                }
            }
        }
    } catch { }
    return 'オフィスのリール'
}

function New-ReelTvReport([array]$Rows,[hashtable]$Sources,[string]$History,[string]$Ffmpeg,[long]$MeasuredAt) {
    $report=@{account='nbstest_y';measuredAt=$MeasuredAt;followers=$null;posts=@()}
    $seen=[Collections.Generic.HashSet[long]]::new()
    # Read-ReelMeasurements has already checked the target, ledger, live REELS
    # media list and timestamps. Resolve by the confirmed hash, never by episode.
    foreach ($row in ($Rows | Sort-Object { $_['publishedUtc'] } -Descending)) {
        $hash=[string]$row['videoSHA256']
        if ($hash -cnotmatch '\A[A-F0-9]{64}\z' -or !$Sources.ContainsKey($hash)) { continue }
        $source=$Sources[$hash]
        if ($source.videoSHA256 -cne $hash -or $source.episode -ne $row['episode']) { continue }
        try { $at=[DateTimeOffset]::Parse($row['publishedUtc'],[cultureinfo]::InvariantCulture).ToUnixTimeMilliseconds() }
        catch { continue }
        if ($at -le 0 -or $at -gt $MeasuredAt -or !$seen.Add($at)) { continue }
        $post=@{kind='REEL';publishedAt=$at}
        foreach ($field in @('views','reach','likes','comments','saved','shares')) {
            $value=$row[$field]
            $post[$field]=if ((Test-ReelCount $value) -and $value -le [int]::MaxValue) { $value }
        }
        if ($source.episode -eq -1) {
            $file=Join-Path (Split-Path -Parent $History) 'original-reel.mp4'
            $post.title='紙を折って宇宙に届く？'
        } else {
            if ($source['slot'] -cnotmatch '\A[0-9]{8}-[0-9]{4}\z') { continue }
            $folder=Join-Path $History $source.slot
            if ((Get-Item -LiteralPath $folder).LinkType) { continue }
            $file=Join-Path $folder 'reel.mp4'
            $post.title=Get-ReelTvTitle $folder $source['captionSHA256']
        }
        $post.thumbnail=Get-ReelTvThumbnail $Ffmpeg $file $hash
        $report.posts+=$post
        $followers=$row['accountFollowers']
        if ((Test-ReelCount $followers) -and $followers -le [int]::MaxValue) { $report.followers=$followers }
        if ($report.posts.Count -eq 3) { break }
    }
    if ($report.posts.Count) { return $report }
}

function Send-ReelTv($Task,[array]$Rows,[hashtable]$Sources,[string]$History,[string]$Ffmpeg) {
    try {
        if ($Task.Preview -or $Task.Slot.Episode -ne -1 -or
            $Task.Slot.At.ToString('HHmm') -notin '0900','1200','1750') { return }
        $now=Get-TokyoClock
        if ($now -lt $Task.Slot.At -or $now -ge $Task.Slot.Close) { return }
        Assert-WorkerReady
        $stamp=[DateTimeOffset]::new($now,[TimeSpan]::FromHours(9)).ToUnixTimeMilliseconds()
        $report=New-ReelTvReport $Rows $Sources $History $Ffmpeg $stamp
        if (!$report -or (Get-TokyoClock) -ge $Task.Slot.Close) { return }
        Assert-WorkerReady
        Invoke-ReelOffice 'tv' -TvBody (ConvertTo-Json $report -Depth 5 -Compress)
        Write-ReelLog ($Task.Slot.Key+' TV_SENT')
    } catch {
        # The next scheduled measurement will refresh the TV, never replay a post.
        Write-ReelLog ($Task.Slot.Key+' TV_UNAVAILABLE')
    }
}
