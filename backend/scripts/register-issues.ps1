$ErrorActionPreference = 'Stop'
$plan = Get-Content "$PSScriptRoot/roadmap.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$existing = & "$PSScriptRoot/github.ps1" -Endpoint 'issues?state=all&per_page=100' | ConvertFrom-Json
$mapping = @()
foreach ($item in $plan) {
  if ($item.existing) { $number = $item.existing }
  else {
    $match = $existing | Where-Object { $_.title -like "*$($item.id)*" -and -not $_.pull_request } | Select-Object -First 1
    if ($match) { $number = $match.number }
    else {
      $tempBody = Join-Path $env:TEMP 'airang-issue.json'
      @{title=$item.title;body=$item.body} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $tempBody -Encoding UTF8
      $created = & "$PSScriptRoot/github.ps1" -Endpoint 'issues' -Method POST -BodyFile $tempBody | ConvertFrom-Json
      $number = $created.number
    }
  }
  $mapping += @{id=$item.id;issue=$number}
  Write-Output "$($item.id) #$number"
}
$mapping | ConvertTo-Json | Set-Content "$PSScriptRoot/issue-map.json" -Encoding UTF8
