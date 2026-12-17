#requires -Version 7.4
[CmdletBinding(PositionalBinding=$false)]
param(
    [Parameter(Mandatory)][string]$Video,
    [Parameter(Mandatory)][string]$Caption,
    [string]$VideoSHA256,
    [string]$CaptionSHA256,
    [string]$Config,
    [switch]$Publish,
    [scriptblock]$BeforePublish
)

. (Join-Path $PSScriptRoot 'OfficeReel.ps1')
$session = @{ Stage='INPUT'; Mock=$null; Client=$null; Directory=$null; Token=$null; BeforePublish=$BeforePublish }
try {
    if ($Publish -and (!$IsWindows -or !$Config -or $VideoSHA256 -notmatch '\A[0-9a-fA-F]{64}\z' -or
        $CaptionSHA256 -notmatch '\A[0-9a-fA-F]{64}\z')) { throw 'REEL-PINS-REQUIRED' }
    $asset = Get-ReelAsset $Video $Caption $VideoSHA256 $CaptionSHA256
    if ($Publish) {
        $session.Stage = 'CONFIG'
        $configFile = Get-Item -LiteralPath $Config
        $session.Directory = $configFile.DirectoryName
        Assert-ReelEnabled $session
        $settings = [IO.File]::ReadAllText($configFile.FullName) | ConvertFrom-Json
        Assert-ReelTarget $settings
        $session.Id = [string]$settings.accountId
        $session.Stage = 'DPAPI'
        # Matches tools/instagram-worker.ps1. Never read the office or image relay signing keys.
        $secure = ConvertTo-SecureString -String ([IO.File]::ReadAllText($settings.token))
        try { $session.Token = [Net.NetworkCredential]::new('', $secure).Password }
        finally { $secure.Dispose() }
        if ($session.Token -cnotmatch '\A[!-~]+\z') { throw 'REEL-TOKEN' }
        $handler = [Net.Http.HttpClientHandler]::new()
        $handler.AllowAutoRedirect = $false
        $handler.UseCookies = $false
        $session.Client = [Net.Http.HttpClient]::new($handler)
        $session.Client.Timeout = [TimeSpan]::FromSeconds(180)
        $session.Client.MaxResponseContentBufferSize = 1048576
    } else {
        $session.Id = '111'
        $session.Token = 'SIMULATION'
        $session.Mock = { param($r) Invoke-ReelMock $r }
    }
    $link = Invoke-ReelWorkflow $session $asset
    $result = [ordered]@{
        State = if ($Publish) { 'CONFIRMED' } else { 'SIMULATED_OFFLINE' }
        Target = '@nbstest_y'
        ShareToFeed = $false
        VideoBytes = $asset.Video.Length
        CaptionCharacters = $asset.Characters
        VideoSHA256 = $asset.VideoSHA256
        CaptionSHA256 = $asset.CaptionSHA256
    }
    if ($Publish) { $result.Permalink = $link }
    [pscustomobject]$result
} catch {
    # No raw service messages, request bodies, headers, paths or credentials in output.
    $code = $_.Exception.Message
    if ($code -cnotmatch '\AREEL-[A-Z-]{1,24}\z') { $code = 'REEL-FAILED' }
    throw "Office Reel $code [$($session.Stage)]"
} finally {
    $session.Token = $null
    if ($session.Client) { $session.Client.Dispose() }
}
