# The worker runs in the signed-in user's session so DPAPI and Codex use the same identity.
# Use a private, pinned release directory. Never put the JSON or DPAPI files in Git.
[CmdletBinding()]
param(
    [ValidateSet('Status','Install','Start','Run','Stop','Uninstall')][string]$Action = 'Status',
    [Parameter(Mandatory)][string]$Config
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Config = (Resolve-Path -LiteralPath $Config).Path
$dir = Split-Path -Parent $Config
$root = Split-Path -Parent $PSScriptRoot
$stop = Join-Path $dir 'STOP'
$pidFile = Join-Path $dir 'worker.pid'
$settings = Get-Content -Encoding UTF8 -Raw -LiteralPath $Config | ConvertFrom-Json
if ($settings.mode -cnotin @('preview','publish')) { throw 'Choose preview or publish.' }
if ($settings.mode -ceq 'publish') {
    if ($settings.username -cnotmatch '^[a-zA-Z0-9_.]{1,30}$' -or $settings.accountId -notmatch '^[0-9]{1,32}$') { throw 'Invalid target.' }
    [void][DateTime]::ParseExact($settings.start,'yyyy-MM-dd',[cultureinfo]::InvariantCulture)
    if ($settings.PSObject.Properties['hourlyFirstWeekFrom'] -and
        ($settings.hourlyFirstWeekFrom -cne $settings.start -or $settings.PSObject.Properties['hourlyOn'])) {
        throw 'The hourly week must match the original start date and cannot overlap a first-day setting.'
    }
}
$startup = [Environment]::GetFolderPath('Startup')
$shortcut = Join-Path $startup 'NBS Virtual Office Instagram.lnk'
$hostExe = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe'
if (-not (Test-Path -LiteralPath $hostExe)) { $hostExe = (Get-Command pwsh.exe -CommandType Application | Select-Object -First 1).Source }
$arguments = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File "' + $PSCommandPath + '" -Action Run -Config "' + $Config + '"'
function Get-OfficeWorker {
    if (Test-Path -LiteralPath $pidFile) {
        $record = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
        $p = Get-Process -Id $record.id -ErrorAction SilentlyContinue
        if ($p -and $p.ProcessName -eq 'java' -and $p.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.started) { return $p }
    }
}
function Get-OfficeShortcut {
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($shortcut)
    if ((Test-Path -LiteralPath $shortcut) -and ($link.TargetPath -ne $hostExe -or $link.Arguments -ne $arguments)) {
        throw 'A different startup shortcut already exists. It was not modified.'
    }
    return $link
}
function Resolve-OfficeBinary([string]$File,[string]$Package,[string]$Relative) {
    if (Test-Path -LiteralPath $File -PathType Leaf) { return (Resolve-Path -LiteralPath $File).Path }
    # Store updates change the package's versioned directory.
    $publisher = if ($Package -eq 'OpenAI.Codex') { '2p2nqsd0c76g0' } else { '3k8sg7r9htsxt' }
    $pkg = Get-AppxPackage -Name $Package | Where-Object { $_.PublisherId -eq $publisher } |
        Sort-Object -Property Version -Descending | Select-Object -First 1
    if ($pkg) { return (Resolve-Path -LiteralPath (Join-Path $pkg.InstallLocation $Relative)).Path }
    throw 'Reconfigure the installed Node.js or Codex executable.'
}
function Read-OfficeSecret([string]$File) {
    $secret = ConvertTo-SecureString -String ([IO.File]::ReadAllText($File))
    try { return [Net.NetworkCredential]::new('', $secret).Password }
    finally { $secret.Dispose() }
}
switch ($Action) {
    'Status' {
        $p = Get-OfficeWorker
        [pscustomobject]@{ Mode=$settings.mode; SignIn=(Test-Path -LiteralPath $shortcut); Running=[bool]$p; Paused=(Test-Path -LiteralPath $stop) }
        return
    }
    'Install' {
        $link = Get-OfficeShortcut
        $link.TargetPath = $hostExe
        $link.Arguments = $arguments
        $link.WorkingDirectory = $dir
        $link.WindowStyle = 7
        $link.Description = 'NBS virtual office Instagram worker'
        $link.Save()
        [void](Get-OfficeShortcut)
        Write-Output 'Registered for this Windows user at sign-in.'
        return
    }
    { $_ -in 'Stop','Uninstall' } {
        [IO.File]::WriteAllText($stop, 'Paused. Start explicitly to resume.')
        if ($Action -eq 'Uninstall' -and (Test-Path -LiteralPath $shortcut)) {
            [void](Get-OfficeShortcut)
            Remove-Item -LiteralPath $shortcut
        }
        Write-Output 'Paused. Requests already sent to Instagram may complete.'
        return
    }
    'Start' {
        if (Test-Path -LiteralPath $stop) { Remove-Item -LiteralPath $stop }
        if (-not (Get-OfficeWorker)) {
            Start-Process -FilePath $hostExe -ArgumentList $arguments -WindowStyle Hidden -WorkingDirectory $dir
        }
        return
    }
}
if (Test-Path -LiteralPath $stop) { return }
try {
    $lock = [IO.File]::Open((Join-Path $dir 'worker.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
} catch [IO.IOException] { return }
try {
    if (Get-OfficeWorker) { return }
    $jar = (Resolve-Path -LiteralPath (Join-Path $root 'server\target\seat-app-0.1.0.jar')).Path
    $node = Resolve-OfficeBinary $settings.node 'OpenAI.CodexPrimaryRuntime.*' 'dependencies\node\bin\node.exe'
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = (Resolve-Path -LiteralPath $settings.java).Path
    $info.WorkingDirectory = $dir
    $info.Arguments = '-Xmx384m -Djava.awt.headless=true -Djavax.net.ssl.trustStoreType=Windows-ROOT -Djavax.net.ssl.trustStore=NONE -jar "' + $jar +
        '" --server.port=-1 --server.address=127.0.0.1 --spring.main.keep-alive=true --seat.instagram.worker-only=true --spring.config.location=classpath:/application.yml --logging.file.name=worker.log --logging.logback.rollingpolicy.max-history=7'
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $vars = $info.EnvironmentVariables
    foreach ($k in @($vars.Keys)) {
        if ($k -match '^(SEAT_|SPRING_|DB_|SERVER_|LOGGING_|JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS|NODE_OPTIONS|OPENAI_API_KEY)') { $vars.Remove($k) }
    }
    $vars['WEB_DIR'] = Join-Path $root 'web'
    $vars['DB_URL'] = 'jdbc:h2:file:./history;WRITE_DELAY=0'
    $vars['SEAT_IG_NODE'] = $node
    $vars['SEAT_IG_THREE_DIR'] = (Resolve-Path -LiteralPath $settings.three).Path
    $vars['SEAT_IG_RENDERER'] = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'instagram-capture.mjs')).Path
    $vars['SEAT_IG_BACKGROUND'] = $settings.mode
    $vars['SEAT_IG_OFFICE_PRIVATE_KEY'] = Read-OfficeSecret $settings.officeKey
    if ($settings.mode -ceq 'publish') {
        $codex = Resolve-OfficeBinary $settings.codex 'OpenAI.Codex' 'app\resources\codex.exe'
        $vars['PATH'] = (Split-Path -Parent $codex) + ';' + $env:PATH
        $vars['SEAT_IG_TEST_ENABLED'] = 'true'
        $vars['SEAT_IG_TEST_LOGIN'] = 'unified'
        $vars['SEAT_IG_TEST_USERNAME'] = $settings.username
        $vars['SEAT_IG_TEST_USER_ID'] = $settings.accountId
        $vars['SEAT_IG_TEST_IMAGE_URL'] = 'https://seats.nittohbs.com/api/instagram/relay/{photo}.jpg'
        $vars['SEAT_IG_CODEX_CLI'] = 'true'
        $vars['SEAT_IG_CODEX_PHOTO'] = $settings.username
        $vars['SEAT_IG_AUTO_START'] = $settings.start
        $vars['SEAT_IG_AUTO_LIMIT'] = 'continuous'
        if ($settings.PSObject.Properties['hourlyFirstWeekFrom']) {
            $vars['SEAT_IG_FIRST_WEEK_HOURS'] = '9-17'
        } elseif ($settings.PSObject.Properties['hourlyOn'] -and $settings.hourlyOn -ceq $settings.start) {
            $vars['SEAT_IG_FIRST_DAY_HOURS'] = '9-17'
        }
        $vars['SEAT_IG_TEST_TOKEN'] = Read-OfficeSecret $settings.token
        $vars['SEAT_IG_RELAY_PRIVATE_KEY'] = Read-OfficeSecret $settings.photoKey
    }
    try { $job = [Diagnostics.Process]::Start($info) }
    finally {
        foreach ($k in @('SEAT_IG_OFFICE_PRIVATE_KEY','SEAT_IG_RELAY_PRIVATE_KEY','SEAT_IG_TEST_TOKEN')) { $vars.Remove($k) }
    }
    @{ id=$job.Id; started=$job.StartTime.ToUniversalTime().Ticks.ToString() } | ConvertTo-Json | Set-Content -Encoding Ascii -LiteralPath $pidFile
    $job.WaitForExit()
    if ($job.ExitCode -ne 0) { throw 'Java worker stopped.' }
} catch {
    [IO.File]::AppendAllText((Join-Path $dir 'startup.log'),([DateTime]::Now.ToString('s') + ' startup failed at line ' + $_.InvocationInfo.ScriptLineNumber + [Environment]::NewLine))
    exit 1
} finally {
    $lock.Dispose()
}
