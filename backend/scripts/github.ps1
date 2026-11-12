param(
  [Parameter(Mandatory=$true)][string]$Endpoint,
  [ValidateSet('GET','POST','PATCH','PUT')][string]$Method = 'GET',
  [string]$BodyFile
)
$ErrorActionPreference = 'Stop'
$credentialText = "protocol=https`nhost=github.com`n`n" | git credential fill
$credential = @{}
foreach ($line in $credentialText) {
  if ($line -match '^([^=]+)=(.*)$') { $credential[$matches[1]] = $matches[2] }
}
if (-not $credential.password) { throw 'Git credential unavailable' }
$headers = @{ Authorization = "Bearer $($credential.password)"; Accept = 'application/vnd.github+json' }
$parameters = @{ Uri = "https://api.github.com/repos/mobile-app-development-team6/airang/$Endpoint"; Headers = $headers; Method = $Method }
if ($BodyFile) {
  $parameters.Body = [System.Text.Encoding]::UTF8.GetBytes([System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $BodyFile)))
  $parameters.ContentType = 'application/json; charset=utf-8'
}
$result = Invoke-RestMethod @parameters
if ($result -is [System.Array]) {
  $parts = @($result | ForEach-Object { ConvertTo-Json -InputObject $_ -Depth 30 })
  '[' + ($parts -join ',') + ']'
} else {
  ConvertTo-Json -InputObject $result -Depth 30
}
