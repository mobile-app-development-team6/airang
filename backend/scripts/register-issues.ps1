$ErrorActionPreference = 'Stop'
$plan = Get-Content "$PSScriptRoot/roadmap.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$existing = & "$PSScriptRoot/github.ps1" -Endpoint 'issues?state=all&per_page=100' | ConvertFrom-Json
$mapping = @()
foreach ($item in $plan) {
  $match = if ($item.existing) {
    $existing | Where-Object { $_.number -eq $item.existing } | Select-Object -First 1
  } else {
    $existing | Where-Object { $_.title -like "*$($item.id)*" -and -not $_.pull_request } | Select-Object -First 1
  }
  $body = $item.body
  if ($item.existing -and $match) {
    $marker = '### Original issue description'
    if ($match.body.Contains($marker)) { $body += "`n$marker`n" + $match.body.Split(@($marker), [StringSplitOptions]::None)[1] }
    elseif ($match.title -notlike "*$($item.id)*") { $body += "`n$marker`n" + $match.body }
    else {
      $lastHeading = $match.body.LastIndexOf("`n### ")
      if ($lastHeading -ge 0) {
        $lastSection = $match.body.Substring($lastHeading)
        $description = $lastSection.Substring($lastSection.IndexOf("`n", 1) + 1)
        if ($description.Contains('AIRANG')) { $body += "`n$marker`n" + $description }
      }
    }
  }
  $labels = @($item.labels) + @($match.labels | ForEach-Object { $_.name }) | Where-Object { $_ } | Sort-Object -Unique
  $tempBody = Join-Path $env:TEMP 'airang-issue.json'
  @{title=$item.title;body=$body;labels=@($labels)} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $tempBody -Encoding UTF8
  if ($match) {
    $number = $match.number
    $null = & "$PSScriptRoot/github.ps1" -Endpoint "issues/$number" -Method PATCH -BodyFile $tempBody
  } else {
    $created = & "$PSScriptRoot/github.ps1" -Endpoint 'issues' -Method POST -BodyFile $tempBody | ConvertFrom-Json
    $number = $created.number
  }
  $mapping += @{id=$item.id;issue=$number}
  Write-Output "$($item.id) #$number"
}
$mapping | ConvertTo-Json | Set-Content "$PSScriptRoot/issue-map.json" -Encoding UTF8
