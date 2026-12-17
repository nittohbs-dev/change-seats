#requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Plan,
    [ValidateSet('Status','TestConnection','Install','Start','Run','Stop','Preview')][string]$Action='Status',
    [ValidateRange(0,20)][int]$Episode=0
)
. "$PSScriptRoot/Schedule.ps1"
. "$PSScriptRoot/OfficeReel.ps1"
. "$PSScriptRoot/Measure.ps1"
. "$PSScriptRoot/ReelTv.ps1"
$planFile=(Resolve-Path -LiteralPath $Plan).Path
$planRoot=Split-Path -Parent $planFile
$reelPlan=Get-Content -LiteralPath $planFile -Encoding utf8 -Raw | ConvertFrom-Json
$workerFile=(Resolve-Path -LiteralPath $reelPlan.worker).Path
$state=Split-Path -Parent $workerFile
$settings=Get-Content -LiteralPath $workerFile -Encoding utf8 -Raw | ConvertFrom-Json
Assert-ReelTarget $settings
if ($reelPlan.username -cne 'nbstest_y' -or $reelPlan.release -cne 'seven-days' -or
    $reelPlan.start -cne $settings.start -or $settings.username -cne $reelPlan.username) { throw 'Plan mismatch' }
$first=[DateTime]::ParseExact($reelPlan.start,'yyyy-MM-dd',[cultureinfo]::InvariantCulture)
$slots=@(Get-ReelSlots $first)
$history=Join-Path $planRoot 'slots'
$lock=Join-Path $planRoot 'running.lock'
$paused=Join-Path $state 'REELS_STOP'
$pidFile=Join-Path $planRoot 'resident.json'
$log=Join-Path $planRoot 'reels.log'
$analysis=Join-Path $planRoot 'last-analysis.json'
$pwsh=Join-Path $PSHOME 'pwsh.exe'
$shortcut=Join-Path ([Environment]::GetFolderPath('Startup')) 'NBS Virtual Office Reels.lnk'
$launchArgs='-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File "'+$PSCommandPath+'" -Plan "'+$planFile+'" -Action Run'
$env:NODE_PATH=$reelPlan.modules
$ErrorActionPreference='Stop'

function Get-ReelResident {
    if (!(Test-Path -LiteralPath $pidFile)) { return }
    try {
        $record=Get-Content -Raw -LiteralPath $pidFile | ConvertFrom-Json
        $p=Get-Process -Id $record.id -ErrorAction Stop
        if ($p.ProcessName -eq 'pwsh' -and $p.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.started) { $p }
    } catch { }
}

function Get-ReelShortcut {
    $shell=New-Object -ComObject WScript.Shell
    $link=$shell.CreateShortcut($shortcut)
    if ((Test-Path -LiteralPath $shortcut) -and ($link.TargetPath -ne $pwsh -or $link.Arguments -cne $launchArgs)) {
        throw 'Different shortcut already exists'
    }
    $link
}

function Write-ReelLog([string]$Line) {
    [IO.File]::AppendAllText($log, (Get-TokyoClock).ToString('s')+' '+$Line+[Environment]::NewLine)
}

function Assert-WorkerReady {
    Assert-ReelEnabled @{Directory=$state}
    if (!(Test-Path -LiteralPath $planFile) -or (Get-FileHash -LiteralPath $planFile).Hash -ne $planHash -or
        (Get-FileHash -LiteralPath $workerFile).Hash -ne $workerHash) { throw 'Config changed' }
}

function Invoke-ReelOffice([string]$Kind,$Person=$null,[string]$TvBody='') {
    $secure=ConvertTo-SecureString -String ([IO.File]::ReadAllText($settings.officeKey))
    try {
        $params=@('--use-system-ca',"$PSScriptRoot/office.cjs",$Kind)
        if ($Person) { $params+=@([string]$Person.seatId,[string]$Person.avatar) }
        $lines=@([Net.NetworkCredential]::new('', $secure).Password)
        if ($Kind -ceq 'tv') { $lines+=$TvBody }
        $OutputEncoding=[Text.UTF8Encoding]::new($false)
        $reply=$lines | & $reelPlan.node @params
        if ($LASTEXITCODE) { throw 'Office unavailable' }
        if ($Kind -ceq 'workers') { $reply | ConvertFrom-Json }
    } finally { $secure.Dispose() }
}

function Send-ReelProgress($Task,[string]$Kind,$Person) {
    $Task.Stage=$Kind
    $Task.Speaker=$Person
    $tag=if ($Task.Preview) { 'PREVIEW' } else { $Task.Slot.Key }
    Write-ReelLog "$tag $Kind"
    if (!$Task.Preview) { Invoke-ReelOffice $Kind $Person }
}

function Invoke-ReelStep($Task,[string]$Stage,[string]$Executable,[string[]]$Arguments,[int]$Timeout) {
    $Task.Stage=$Stage
    Assert-WorkerReady
    $start=[Diagnostics.ProcessStartInfo]::new($Executable)
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$true
    $start.WorkingDirectory=$Task.Job
    $start.RedirectStandardError=$true
    $start.RedirectStandardOutput=$true
    foreach ($arg in $Arguments) { $start.ArgumentList.Add($arg) }
    foreach ($key in @($start.Environment.Keys)) {
        if ($key -match '^(SEAT_|IG_|META_|INSTAGRAM_|OPENAI_API_KEY|NODE_OPTIONS|PYTHONPATH|PYTHONHOME|CODEX_HOME)') {
            [void]$start.Environment.Remove($key)
        }
    }
    $child=[Diagnostics.Process]::Start($start)
    try {
        $out=$child.StandardOutput.ReadToEndAsync()
        $err=$child.StandardError.ReadToEndAsync()
        while (!$child.WaitForExit(2000)) {
            Assert-WorkerReady
            if (((Get-Date)-$child.StartTime).TotalSeconds -gt $Timeout -or
                (!$Task.Preview -and $Task.Slot.Episode -ge 0 -and (Get-TokyoClock) -ge $Task.Slot.Close)) { throw 'Expired' }
        }
        if ($child.ExitCode -ne 0) { throw 'Step failed' }
    } finally {
        if (!$child.HasExited) { $child.Kill($true); [void]$child.WaitForExit(5000) }
        $child.Dispose()
    }
}

function New-ReelVideo($Task,$Team) {
    $job=$Task.Job
    $ep=$Task.Slot.Episode
    # The writer, director, editor and publisher rotate independently of the photo job.
    $actor=$Team[0]
    $writer=$Team[1 % $Team.Count]
    $editor=$Team[2 % $Team.Count]
    $publisher=$Team[3 % $Team.Count]
    $cast=@($Team | ForEach-Object { @{avatar=$_.avatar; costume=$_.costume} })
    ConvertTo-Json -InputObject $cast | Set-Content -Encoding utf8 -LiteralPath "$job/cast.json"
    Send-ReelProgress $Task 'REEL_SCRIPT' $writer
    Invoke-ReelStep $Task 'SCRIPT' $reelPlan.python @('-I',"$PSScriptRoot/director.py",'direct','--cli',
        $settings.codex,'--job',$job,'--episode',$ep,'--analysis',$analysis) 195
    Send-ReelProgress $Task 'REEL_CREATING' $actor
    Invoke-ReelStep $Task 'VOICE' $reelPlan.python @('-I',"$PSScriptRoot/voices/make.py",'--assets',
        $reelPlan.voiceAssets,'--episode',$ep,'--story',"$job/story.json",'--out',"$job/voice") 95
    Invoke-ReelStep $Task 'PLAN' $reelPlan.python @('-I',"$PSScriptRoot/compose.py",'plan','--job',
        $job,'--episode',$ep,'--prepared',"$job/voice") 40
    Invoke-ReelStep $Task 'RENDER' $reelPlan.node @("$PSScriptRoot/renderer/render.cjs",'--spec',
        "$job/spec.json",'--out',"$job/frames",'--web',$reelPlan.web,'--three',$settings.three) 205
    Send-ReelProgress $Task 'REEL_EDITING' $editor
    Invoke-ReelStep $Task 'EXPORT' $reelPlan.python @('-I',"$PSScriptRoot/compose.py",'export','--job',
        $job,'--ffmpeg',$reelPlan.ffmpeg) 130
    $paths=@{Video="$job/reel.mp4"; Caption="$job/caption.txt"}
    $check=& "$PSScriptRoot/Send-OfficeReel.ps1" @paths
    if ($check.State -cne 'SIMULATED_OFFLINE') { throw 'Preflight failed' }
    if ($Task.Preview) { return $check }
    Assert-WorkerReady
    if ((Get-TokyoClock) -ge $Task.Slot.Close) { throw 'Too late' }
    # The upload may start earlier. Only the media_publish call makes the Reel public.
    Send-ReelProgress $Task 'REEL_PUBLISHING' $publisher
    $gate={
        while ((Get-TokyoClock) -lt $Task.Slot.At) {
            Assert-WorkerReady
            Start-Sleep -Seconds 1
        }
        Assert-WorkerReady
        $present=@(Invoke-ReelOffice 'workers')
        Test-ReelPublishWindow $Task.Slot (Get-TokyoClock) $publisher $present
    }
    $result=& "$PSScriptRoot/Send-OfficeReel.ps1" @paths -VideoSHA256 $check.VideoSHA256 -CaptionSHA256 $check.CaptionSHA256 -Publish -Config $workerFile -BeforePublish $gate
    if ($result.State -cne 'CONFIRMED') { throw 'Unconfirmed' }
    $Task.Published=$true
    @{episode=$ep;videoSHA256=$check.VideoSHA256;link=$result.Permalink} | ConvertTo-Json | Set-Content -LiteralPath "$job/confirmed.json"
    Send-ReelProgress $Task 'REEL_PUBLISHED' $publisher
}

function Measure-ReelResults($Task,$Team) {
    $job=$Task.Job
    $person=$Team[0]
    Send-ReelProgress $Task 'REEL_ANALYZING' $person
    $Task.Stage='METRICS'
    $sources=@{}
    $rows=@(Get-ReelMeasurements $settings $state $history $sources)
    if (!$rows.Count) { Send-ReelProgress $Task 'REEL_STOPPED' $person; return }
    ConvertTo-Json -InputObject $rows | Set-Content -LiteralPath "$job/metrics.json"
    Send-ReelTv $Task $rows $sources $history $reelPlan.ffmpeg
    Invoke-ReelStep $Task 'ANALYSIS' $reelPlan.python @('-I',"$PSScriptRoot/director.py",'analyse','--job',$job,'--cli',$settings.codex) 165
    [IO.File]::Copy("$job/analysis.json",$analysis,$true)
    Send-ReelProgress $Task 'REEL_ANALYZED' $person
}

function Invoke-ReelSlot($Slot,[bool]$Preview) {
    $folder=if ($Preview) { 'preview-'+[guid]::NewGuid().ToString('N') } else { $Slot.Key }
    $job=Join-Path $history $folder
    # The exclusive resident lock and non-overwriting directory reserve a slot even after a crash.
    [void](New-Item -ItemType Directory -Path $job -ErrorAction Stop)
    $task=@{Job=$job;Slot=$Slot;Preview=$Preview;Stage='CAST';Speaker=$null;Published=$false}
    try {
        Assert-WorkerReady
        $crew=@(Invoke-ReelOffice 'workers')
        if (!$crew.Count) { Write-ReelLog "$folder EMPTY"; return }
        $index=if ($Slot.Episode -lt 0) { [int]($Slot.At.DayOfYear+$Slot.At.Hour) } else { $Slot.Episode }
        $team=@(Set-ReelTeam $crew $index)
        if ($Slot.Episode -lt 0) { Measure-ReelResults $task $team }
        else { New-ReelVideo $task $team }
        Write-ReelLog "$folder COMPLETE"
    } catch {
        $stage=$task.Stage
        $outcome='REEL_FAILED'
        if ($task.Published -or $_.Exception.Message -match '\[(UNKNOWN|PUBLISHED_UNVERIFIED)\]') { $outcome='UNKNOWN' }
        if ($_.Exception.Message -match 'REEL-STOP|ATTENDANCE') { $outcome='REEL_STOPPED' }
        Write-ReelLog "$folder $stage $outcome"
        if ($Preview) { throw "Preview failed at $stage" }
        if ($task.Speaker -and !$task.Published) {
            try { Invoke-ReelOffice $outcome $task.Speaker } catch { }
        }
    } finally {
        # Only our own disposable, numbered JPEGs. Keep the MP4 and posting receipt.
        $frameDir=Join-Path $job 'frames'
        if (Test-Path -LiteralPath $frameDir) {
            $info=Get-Item -LiteralPath $frameDir
            if (!$info.LinkType -and $info.Parent.FullName -eq $job -and !$info.Parent.LinkType) {
                foreach ($frame in Get-ChildItem -LiteralPath $frameDir -File -Filter '*.jpg') {
                    if ($frame.Name -cmatch '^\d{4}\.jpg$' -and !$frame.LinkType) {
                        Remove-Item -LiteralPath $frame.FullName -ErrorAction SilentlyContinue
                    }
                }
            }
        }
    }
}

$planHash=(Get-FileHash -LiteralPath $planFile).Hash
$workerHash=(Get-FileHash -LiteralPath $workerFile).Hash
$now=Get-TokyoClock
$next=Select-ReelSlot $slots $now $history
switch ($Action) {
    'Status' {
        [pscustomobject]@{ Account='@nbstest_y'; Running=[bool](Get-ReelResident); SignIn=(Test-Path -LiteralPath $shortcut)
            FirstDay=$reelPlan.start; LastDay=$first.AddDays(6).ToString('yyyy-MM-dd')
            Paused=((Test-Path -LiteralPath $paused) -or (Test-Path -LiteralPath "$state/STOP"))
            Next=if ($next) { $next.At.ToString('yyyy-MM-dd HH:mm') }; Model='gpt-6.3-astra'; Effort='medium' }
        return
    }
    'TestConnection' {
        Assert-WorkerReady
        $team=@(Invoke-ReelOffice 'workers')
        [pscustomobject]@{ Members=$team.Count; Next=if ($next) { $next.At.ToString('yyyy-MM-dd HH:mm') } }
        return
    }
    'Preview' {
        [void][IO.Directory]::CreateDirectory($history)
        Invoke-ReelSlot $slots.Where({$_.Episode -eq $Episode})[0] $true
        return
    }
    'Stop' {
        [IO.File]::WriteAllText($paused,'Paused by operator')
        if (Test-Path -LiteralPath $shortcut) { [void](Get-ReelShortcut); Remove-Item -LiteralPath $shortcut }
        return
    }
    'Install' {
        Assert-WorkerReady
        if (!$next) { throw 'Expired' }
        $link=Get-ReelShortcut
        $link.TargetPath=$pwsh
        $link.Arguments=$launchArgs
        $link.WorkingDirectory=$planRoot
        $link.WindowStyle=7
        $link.Description='NBS Office Reel worker (7 days, JST)'
        $link.Save()
        [void](Get-ReelShortcut)
        return
    }
    'Start' {
        Assert-WorkerReady
        if (!$next) { throw 'Expired' }
        if (!(Get-ReelResident)) {
            Start-Process -FilePath $pwsh -ArgumentList $launchArgs -WorkingDirectory $planRoot -WindowStyle Hidden
        }
        return
    }
}
if (Test-Path -LiteralPath $paused) { return }
try { $stream=[IO.File]::Open($lock,'OpenOrCreate','ReadWrite','None') } catch [IO.IOException] { return }
try {
    [void][IO.Directory]::CreateDirectory($history)
    $self=Get-Process -Id $PID
    @{id=$PID;started=$self.StartTime.ToUniversalTime().Ticks.ToString()} | ConvertTo-Json | Set-Content -LiteralPath $pidFile
    Write-ReelLog 'START gpt-6.3-astra medium'
    while (!(Test-Path -LiteralPath $paused)) {
        $now=Get-TokyoClock
        $next=Select-ReelSlot $slots $now $history
        if (!$next) {
            if (Test-Path -LiteralPath $shortcut) { [void](Get-ReelShortcut); Remove-Item -LiteralPath $shortcut }
            Write-ReelLog 'DONE'
            break
        }
        if ($now -lt $next.Open -or (Test-Path -LiteralPath "$state/STOP")) { Start-Sleep -Seconds 10; continue }
        Invoke-ReelSlot $next $false
    }
} finally { $stream.Dispose() }
