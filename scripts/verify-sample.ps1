#Requires -Version 7.0
<#
.SYNOPSIS
Check an in-place three-slide calibration deck or its legacy four-slide equivalent.
This script only reads the ZIP package. It does not open Office or run embedded content.
#>
[CmdletBinding()]
param([Parameter(Mandatory, Position = 0)][string]$Path)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$deck = Get-Item -LiteralPath $Path
$zip = [System.IO.Compression.ZipFile]::OpenRead($deck.FullName)

function Read-SamplePart([string] $Name) {
  $entry = $zip.GetEntry($Name)
  if ($null -eq $entry -or $entry.Length -gt 10MB) { throw "Missing or oversized sample part $Name" }
  $stream = $entry.Open()
  $settings = [Xml.XmlReaderSettings]::new()
  $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
  $settings.XmlResolver = $null
  $reader = [Xml.XmlReader]::Create($stream, $settings)
  try {
    $xml = [Xml.XmlDocument]::new()
    $xml.XmlResolver = $null
    $xml.Load($reader)
    return $xml
  } finally {
    $reader.Dispose()
    $stream.Dispose()
  }
}

try {
  $slides = @($zip.Entries | Where-Object { $_.FullName -match '^ppt/slides/slide\d+\.xml$' })
  if ($slides.Count -notin @(3,4)) { throw 'Expected three calibration slides, optionally after a legacy blank slide.' }
  $props = @{}
  $web = Read-SamplePart 'ppt/webextensions/webextension1.xml'
  foreach ($property in $web.GetElementsByTagName('we:property')) {
    if ($property.name -like 'slideMD_*') { $props[$property.name] = ConvertFrom-Json -InputObject $property.value }
  }
  $ids = @((ConvertFrom-Json -InputObject $props.slideMD_mapping).sectionToSlideId)
  if ($ids.Count -ne 3 -or ($ids | Sort-Object -Unique).Count -ne 3) { throw 'Invalid page mapping.' }
  $original = Read-SamplePart 'ppt/slides/slide1.xml'
  if ($slides.Count -eq 4 -and $original.OuterXml -match 'SlideMD_') { throw 'The original blank page was changed.' }
  $svgCount = 0
  for ($i = 0; $i -lt 3; $i++) {
    $pos = $i + $slides.Count - 2
    $id = $ids[$i]
    $page = Read-SamplePart "ppt/slides/slide$pos.xml"
    $source = $props["slideMD_src_$id"]
    if (-not $source -or -not $props.slideMD_fullSource.Contains($source)) { throw "Missing manuscript for slide $pos" }
    $state = ConvertFrom-Json -InputObject $props["slideMD_state_$id"]
    if ($state.pending.Count -ne 0 -or $state.retry) { throw "Slide $pos has pending work." }
    $actual = @{}
    foreach ($shape in $page.GetElementsByTagName('p:cNvPr')) {
      if ($shape.name -like 'SlideMD_*') { $actual.Add($shape.id, $shape.name) }
    }
    if ($actual.Count -ne $state.shapes.Count -or $actual.Count -lt 2) { throw "Unexpected shape count on slide $pos" }
    foreach ($shape in $state.shapes) {
      if ($actual[$shape.id] -cne $shape.name) { throw "Shape mismatch on slide $pos" }
      $actual.Remove($shape.id)
    }
    if ($actual.Count -or -not $page.GetElementsByTagName('a:t').Count) { throw "Check native text on slide $pos" }
    $rels = Read-SamplePart "ppt/slides/_rels/slide$pos.xml.rels"
    $vectors = @($rels.GetElementsByTagName('Relationship') | Where-Object { $_.Target -match '^\.\./media/[^/]+\.svg$' })
    foreach ($item in $vectors) {
      if (-not $zip.GetEntry('ppt/' + $item.Target.Substring(3))) { throw "Missing vector on slide $pos" }
    }
    $svgCount += $vectors.Count
    Write-Output "Slide $pos - $($state.shapes.Count) verified objects, $($vectors.Count) vector relationships, no pending edits."
  }
  if ($svgCount -ne 6) { throw 'Expected five math vectors and one chart vector for this sample.' }
  Write-Output 'All three managed pages match the saved manuscript and shape records.'
} finally {
  $zip.Dispose()
}
