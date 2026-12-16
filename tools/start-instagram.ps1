# Windows only. Start a local office with a signed, short-lived photo relay.
# Always starts with automatic publishing off unless StartDay and Days are both supplied.
# Use the same Windows account that encrypted the keys and logged in to Codex.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_.]{1,30}$')][string]$Username,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]{1,32}$')][string]$AccountId,
    [Parameter(Mandatory)][string]$TokenFile,
    [Parameter(Mandatory)][string]$SigningKeyFile,
    [string]$StartDay = '',
    [ValidateSet(0,1,7)][int]$Days = 0,
    [switch]$HourlyFirstDay,
    [string]$Java = 'java.exe'
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Requires Windows' }
if (($Days -eq 0) -ne ($StartDay -eq '')) { throw 'Supply both StartDay (yyyy-MM-dd in Japan) and Days, or neither.' }
if ($StartDay) { [void][DateTime]::ParseExact($StartDay, 'yyyy-MM-dd', [cultureinfo]::InvariantCulture) }
$root = Split-Path -Parent $PSScriptRoot
$jar = Join-Path $root 'server\target\seat-app-0.1.0.jar'
if (-not (Test-Path -LiteralPath $jar -PathType Leaf)) { throw 'Build the server first.' }
$info = [Diagnostics.ProcessStartInfo]::new()
$info.FileName = (Get-Command $Java -CommandType Application | Select-Object -First 1).Source
$info.WorkingDirectory = Join-Path $root 'server'
$info.Arguments = '-Djavax.net.ssl.trustStoreType=Windows-ROOT -Djavax.net.ssl.trustStore=NONE -jar target/seat-app-0.1.0.jar --server.address=127.0.0.1'
$info.UseShellExecute = $false
$vars = $info.EnvironmentVariables
foreach ($key in @($vars.Keys)) { if ($key -like 'SEAT_IG_*') { $vars.Remove($key) } }
$vars['SEAT_IG_TEST_ENABLED'] = 'true'
$vars['SEAT_IG_TEST_LOGIN'] = 'unified'
$vars['SEAT_IG_TEST_USERNAME'] = $Username
$vars['SEAT_IG_TEST_USER_ID'] = $AccountId
$vars['SEAT_IG_TEST_IMAGE_URL'] = 'https://seats.nittohbs.com/api/instagram/relay/{photo}.jpg'
$vars['SEAT_IG_CODEX_CLI'] = 'true'
$vars['SEAT_IG_CODEX_PHOTO'] = $Username
$vars['SEAT_IG_AUTO_START'] = $StartDay
$vars['SEAT_IG_AUTO_LIMIT'] = [string]$Days
if ($HourlyFirstDay) { $vars['SEAT_IG_FIRST_DAY_HOURS'] = '9-17' }
function Read-OfficeProtectedValue([string]$File) {
    $path = (Resolve-Path -LiteralPath $File).Path
    $secure = ConvertTo-SecureString -String ([IO.File]::ReadAllText($path))
    try { return [Net.NetworkCredential]::new('', $secure).Password }
    finally { $secure.Dispose() }
}
try {
    $vars['SEAT_IG_TEST_TOKEN'] = Read-OfficeProtectedValue $TokenFile
    $vars['SEAT_IG_RELAY_PRIVATE_KEY'] = Read-OfficeProtectedValue $SigningKeyFile
    Write-Host "Local office | @$Username | publishing days: $Days"
    $app = [Diagnostics.Process]::Start($info)
} finally {
    $vars.Remove('SEAT_IG_TEST_TOKEN')
    $vars.Remove('SEAT_IG_RELAY_PRIVATE_KEY')
}
$app.WaitForExit()
exit $app.ExitCode
