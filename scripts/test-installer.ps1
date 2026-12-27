#Requires -Version 5.1
# This test exercises the real current-user registration on a disposable runner.
# Never run it on a workstation or a self-hosted runner.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:RUNNER_OS -cne 'Windows' -or [Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or
    $env:RUNNER_TEMP -notmatch '^[A-Za-z]:\\' -or -not [IO.Directory]::Exists($env:RUNNER_TEMP)) {
    throw 'This test requires an isolated GitHub-hosted Windows runner.'
}

$addinId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
$developerKey = 'Software\Microsoft\Office\16.0\WEF\Developer'
$localData = [Environment]::GetFolderPath('LocalApplicationData')
$installDir = Join-Path $localData 'SlidesMD'
$liveManifest = Join-Path $installDir 'manifest.xml'
$previousManifest = Join-Path $installDir 'previous.xml'
$receiptFile = Join-Path $installDir 'hosted-v1.txt'

function Assert-Registration([bool] $Expected) {
    $registryKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($developerKey)
    if ($null -eq $registryKey) {
        if ($Expected) { throw 'Missing Office developer key.' }
        return
    }
    try {
        $names = $registryKey.GetValueNames()
        if ($names -contains "{$addinId}" -or ($names -contains $addinId) -ne $Expected) {
            throw 'Unexpected Slides MD registration.'
        }
        if ($Expected -and ($registryKey.GetValueKind($addinId) -ne [Microsoft.Win32.RegistryValueKind]::String -or
            $registryKey.GetValue($addinId) -ine $liveManifest)) {
            throw 'Registration must be REG_SZ pointing to the installed hosted manifest.'
        }
    } finally { $registryKey.Dispose() }
}

Assert-Registration $false
if ((Test-Path -LiteralPath $installDir) -or (Test-Path -LiteralPath (Join-Path $localData "SlidesMD-$addinId.sideload"))) {
    throw 'The runner already has Slides MD files. Refusing to modify them.'
}

# Exercise spaces, English and Chinese characters even on Windows PowerShell 5.1
# hosts that interpret a BOM-less script using the system ANSI code page.
$testDir = Join-Path $env:RUNNER_TEMP ('Slides MD ' + [char]0x9A8C + [char]0x6536 + ' ' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testDir | Out-Null
$packageDir = Join-Path $testDir 'release'
$fixtureDir = Join-Path $testDir 'fixture'
$siteDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'release\site'
Expand-Archive -LiteralPath (Join-Path $siteDir 'Slides-MD-Windows.zip') -DestinationPath $packageDir
$manager = Join-Path $packageDir 'Manage-SlidesMD.ps1'
$setupExe = Join-Path $packageDir 'Slides-MD-Setup.exe'
$publishedManifest = Join-Path $packageDir 'manifest.xml'
function Get-PackageDigest([string] $Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}
function Invoke-Setup([string] $SwitchName, [int] $ExpectedExit = 0) {
    $result = Start-Process -FilePath $setupExe -WorkingDirectory $packageDir -ArgumentList $SwitchName -Wait -PassThru -WindowStyle Hidden
    if ($result.ExitCode -ne $ExpectedExit) {
        throw "Setup $SwitchName returned $($result.ExitCode), expected $ExpectedExit."
    }
    Write-Output "Setup $SwitchName returned expected exit code $ExpectedExit."
}
function Assert-Installed([string] $CurrentDigest, [string] $PreviousDigest = '-') {
    Assert-Registration $true
    if ((Get-PackageDigest $liveManifest) -cne $CurrentDigest) { throw 'Incorrect installed manifest.' }
    if ($PreviousDigest -ceq '-') {
        if (Test-Path -LiteralPath $previousManifest) { throw 'Unexpected previous manifest.' }
    } elseif ((Get-PackageDigest $previousManifest) -cne $PreviousDigest) { throw 'Incorrect rollback copy.' }
    if ([IO.File]::ReadAllText($receiptFile) -cne "$addinId $CurrentDigest $PreviousDigest") {
        throw 'Receipt does not match the expected manifest pair.'
    }
    if ($CurrentDigest -ceq $publishedDigest) { Invoke-Setup '--status' }
    else { Invoke-Setup '--status' 3 }
    & $manager -Action Status
}
function Assert-Removed {
    Assert-Registration $false
    foreach ($path in @($liveManifest, $previousManifest, $receiptFile)) {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left an installation file at $path." }
    }
    Invoke-Setup '--status' 3
    & $manager -Action Status
}

# Check both download paths before executing the extracted package.
$setupDigest = Get-PackageDigest $setupExe
if ($setupDigest -cne (Get-PackageDigest (Join-Path $siteDir 'Slides-MD-Setup.exe'))) {
    throw 'The ZIP and direct download contain different installers.'
}
$expectedChecksum = $setupDigest.ToLowerInvariant() + "  Slides-MD-Setup.exe`n"
foreach ($directory in @($packageDir, $siteDir)) {
    $digestFile = Join-Path $directory 'Slides-MD-Setup.exe.sha256'
    if ([IO.File]::ReadAllText($digestFile) -cne $expectedChecksum) { throw "Invalid checksum in $digestFile." }
}
$publishedDigest = Get-PackageDigest $publishedManifest
if ($publishedDigest -cne (Get-PackageDigest (Join-Path $siteDir 'manifest.xml'))) {
    throw 'The ZIP does not contain the published site manifest.'
}
& $manager -Action Verify
Invoke-Setup '--verify'
Assert-Removed
Invoke-Setup '--update' 1
Assert-Removed

# Simulate an older release only in the fixture. Keep the extracted ZIP intact.
$manifestText = [IO.File]::ReadAllText($publishedManifest)
$oldVersion = '2.1.99.0'
$versionTag = [regex]::Match($manifestText, '<Version>(\d+\.\d+\.\d+\.\d+)</Version>')
if (-not $versionTag.Success -or [version]$versionTag.Groups[1].Value -le [version]$oldVersion) {
    throw 'Expected a newer release than the fixture.'
}
New-Item -ItemType Directory -Path $fixtureDir | Out-Null
$fixtureManifest = Join-Path $fixtureDir 'manifest.xml'
$fixtureManager = Join-Path $fixtureDir 'Manage-SlidesMD.ps1'
[IO.File]::WriteAllText($fixtureManifest, $manifestText.Replace($versionTag.Value, "<Version>$oldVersion</Version>"))
$fixtureDigest = Get-PackageDigest $fixtureManifest
[IO.File]::WriteAllText($fixtureManager, [IO.File]::ReadAllText($manager).Replace($publishedDigest, $fixtureDigest))

& $fixtureManager -Action Install
Assert-Installed $fixtureDigest
Invoke-Setup '--install' 1
Assert-Installed $fixtureDigest
Invoke-Setup '--update'
Assert-Installed $publishedDigest $fixtureDigest
Invoke-Setup '--update'
Invoke-Setup '--install'
Assert-Installed $publishedDigest $fixtureDigest
Invoke-Setup '--rollback'
Assert-Installed $fixtureDigest $publishedDigest
Invoke-Setup '--update'
Assert-Installed $publishedDigest $fixtureDigest

# The receipt is part of the deletion guard. Restore the original bytes even
# when a negative assertion fails so a failed job can still inspect the fixture.
$originalProof = [IO.File]::ReadAllBytes($receiptFile)
try {
    [IO.File]::AppendAllText($receiptFile, 'changed')
    $modifiedDigest = Get-PackageDigest $receiptFile
    Invoke-Setup '--remove' 1
    Assert-Registration $true
    if ((Get-PackageDigest $receiptFile) -cne $modifiedDigest) { throw 'Setup changed the invalid receipt.' }
} finally {
    [IO.File]::WriteAllBytes($receiptFile, $originalProof)
}
Assert-Installed $publishedDigest $fixtureDigest
Invoke-Setup '--remove'
Assert-Removed
Invoke-Setup '--remove'
Assert-Removed
Invoke-Setup '--install'
Assert-Installed $publishedDigest
Invoke-Setup '--rollback' 1
Assert-Installed $publishedDigest
& $manager -Action Remove
Assert-Removed
Write-Output 'Verified matching downloads, install, upgrade, manifest rollback, removal, idempotence and receipt protection.'
