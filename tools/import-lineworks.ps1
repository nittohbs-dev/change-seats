# 席替えのログイン用9項目と任意の専用席IDだけを読む。dotenv は実行しない。
param([Parameter(Mandatory=$true)][string]$LineWorksEnv)
$contents = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $LineWorksEnv -ErrorAction Stop).ProviderPath)
foreach ($field in 'CLIENT_ID','CLIENT_SECRET','TENANT_ID','DOMAIN_ID','SERVICE_ACCOUNT','PRIVATE_KEY','EMPLOYEE_LEVEL_ID','BP_LEVEL_ID','ADMIN_IDS','CROWN_USER_ID') {
  $optional = $field -eq 'CROWN_USER_ID'
  $name = if ($optional) { 'SEAT_LW_CROWN_USER_ID' } else { 'PORTAL_LW_' + $field }
  # 1 行の値、引用符付きの値、複数行の PEM に対応。エラー時にも実際の値は出力しない。
  $pattern = '(?m)^[ \t]*(?:export[ \t]+)?' + $name + '[ \t]*=[ \t]*(?:"([^"]*)"|''([^'']*)''|([^''"#\r\n]*))[ \t]*(?:#[^\r\n]*)?\r?$'
  $entries = [regex]::Matches($contents, $pattern)
  if ($optional -and $entries.Count -eq 0) { continue }
  if ($entries.Count -ne 1) { throw "$name の設定を確認してください" }
  $groups = $entries[0].Groups
  $value = ($groups[1].Value + $groups[2].Value + $groups[3].Value).Trim()
  if ($optional -and !$value) { continue }
  if (-not $value) { throw "$name が空欄です" }
  [Environment]::SetEnvironmentVariable($name, $value, 'Process')
}
