#Requires -Version 5.1
# Manage only this user's published Slides MD manifest. Never touch Office itself,
# another add-in, a development registration or certificate stores.
[CmdletBinding(SupportsShouldProcess)]
param([Parameter(Mandatory, Position=0)][ValidateSet('Install','Update','Rollback','Remove','Status','Verify')][string]$Action)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$id = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
$site = 'https://ayumurephael.github.io/Slides_md/'
$dir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'SlidesMD'
$file = Join-Path $dir 'manifest.xml'
$prior = Join-Path $dir 'previous.xml'
$receipt = Join-Path $dir 'hosted-v1.txt'
$key = 'Software\Microsoft\Office\16.0\WEF\Developer'
$reg = "Registry::HKEY_CURRENT_USER\$key"
function Assert-LocalFile([string] $Path) {
    if (Test-Path -LiteralPath $Path) {
        $entry = Get-Item -LiteralPath $Path -Force
        if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($entry.PSIsContainer -ne ($Path -eq $dir))) {
            throw "Unexpected file type or link at $Path"
        }
    }
}
function Read-HostedManifest([string] $Path) {
    Assert-LocalFile $Path
    $bytes = [IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -gt 131072) { throw 'Invalid manifest size.' }
    $xml = [xml]::new()
    $xml.XmlResolver = $null
    $text = [Text.Encoding]::UTF8.GetString($bytes)
    if ($text -match '<!DOCTYPE') { throw 'Invalid manifest.' }
    $xml.LoadXml($text)
    $ns = [Xml.XmlNamespaceManager]::new($xml.NameTable)
    $ns.AddNamespace('a', 'http://schemas.microsoft.com/office/appforoffice/1.1')
    $ns.AddNamespace('bt', 'http://schemas.microsoft.com/office/officeappbasictypes/1.0')
    $endpoints = $xml.SelectNodes('/a:OfficeApp/a:DefaultSettings/a:SourceLocation | //bt:Url[@id="Taskpane.Url"]', $ns)
    if ($xml.DocumentElement.SelectSingleNode("*[local-name()='Id']").InnerText -cne $id -or $endpoints.Count -ne 2) { throw 'Unexpected application ID or source.' }
    foreach ($url in $endpoints) {
        if ($url.GetAttribute('DefaultValue') -cne ($site + 'taskpane.html')) { throw 'Unexpected Slides MD URL.' }
    }
    foreach ($url in $xml.SelectNodes("//*[@DefaultValue]")) {
        $value = $url.GetAttribute('DefaultValue')
        if ($value -match '^https?://' -and -not ($value + '/').StartsWith($site, [StringComparison]::Ordinal)) { throw 'Unexpected site.' }
    }
    return [pscustomobject]@{ Version=[version]$xml.DocumentElement.SelectSingleNode("*[local-name()='Version']").InnerText; Bytes=$bytes }
}
function Write-HostedManifest([string] $Path, [byte[]] $Bytes) {
    $tmp = Join-Path $dir ([Guid]::NewGuid().ToString('N') + '.tmp')
    [IO.File]::WriteAllBytes($tmp, $Bytes)
    if ([IO.File]::Exists($Path)) { [IO.File]::Replace($tmp, $Path, [NullString]::Value) }
    else { [IO.File]::Move($tmp, $Path) }
}
function Get-HostedProof {
    $original = if (Test-Path -LiteralPath $prior) { (Get-FileHash -LiteralPath $prior -Algorithm SHA256).Hash } else { '-' }
    return $id + ' ' + (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash + ' ' + $original
}
if ($Action -in @('Install','Update','Verify')) {
    $packageFile = Join-Path $PSScriptRoot 'manifest.xml'
    $package = Read-HostedManifest $packageFile
    if ((Get-FileHash -LiteralPath $packageFile -Algorithm SHA256).Hash -cne 'HOSTED_MANIFEST_SHA256') {
        throw 'The packaged manifest has changed. Please extract a fresh installer.'
    }
    Write-Output "Validated Slides MD $($package.Version) at $site"
    if ($Action -eq 'Verify') { return }
}
foreach ($p in @($dir, $file, $prior, $receipt)) { Assert-LocalFile $p }
$existing = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($key)
$registered = $null
if ($existing) {
    try {
        $names = $existing.GetValueNames()
        if ($names -contains "{$id}") { throw 'A different Slides MD registration already exists.' }
        if ($names -contains $id) {
            if ($existing.GetValueKind($id) -ne [Microsoft.Win32.RegistryValueKind]::String) { throw 'Unexpected registration type.' }
            $registered = $existing.GetValue($id)
            if ($null -eq $registered) { throw 'Registration changed. Please retry.' }
        }
    } finally { $existing.Dispose() }
}
if ($null -ne $registered -and $registered -ine $file) {
    throw 'Slides MD is already registered elsewhere. Remove that registration from its original folder first.'
}
$installed = $null -ne $registered
if ($installed) {
    if (-not [IO.File]::Exists($receipt) -or [IO.File]::ReadAllText($receipt) -cne (Get-HostedProof)) {
        throw 'Registration receipt or files changed. Nothing was overwritten.'
    }
    $old = Read-HostedManifest $file
    Write-Output "Installed: Slides MD $($old.Version) at $file"
} else {
    if ((Test-Path -LiteralPath $file) -or (Test-Path -LiteralPath $prior) -or (Test-Path -LiteralPath $receipt)) {
        throw 'Unregistered local files already exist. Nothing was overwritten.'
    }
    Write-Output 'Slides MD hosted edition is not registered.'
}
if ($Action -eq 'Status') { return }
if ($Action -eq 'Update' -and -not $installed) { throw 'No installed manifest. Choose Install first.' }
if ($Action -eq 'Remove') {
    if (-not $installed) { return }
    if (-not $PSCmdlet.ShouldProcess($file, 'Unregister this hosted copy only')) { return }
    $handle = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($key, $true)
    try {
        if ($handle.GetValueKind($id) -ne [Microsoft.Win32.RegistryValueKind]::String -or $handle.GetValue($id) -ine $file) { throw 'Registration changed.' }
        $handle.DeleteValue($id, $true)
    } finally { $handle.Dispose() }
    foreach ($p in @($file,$prior,$receipt)) { if ([IO.File]::Exists($p)) { Remove-Item -LiteralPath $p -Confirm:$false } }
    Write-Output 'Unregistered. Restart PowerPoint.'
    return
}
if ($Action -eq 'Rollback' -and (-not $installed -or -not [IO.File]::Exists($prior))) { throw 'There is no previous manifest.' }
$inputPath = if ($Action -eq 'Rollback') { $prior } else { Join-Path $PSScriptRoot 'manifest.xml' }
$next = Read-HostedManifest $inputPath
if ($installed -and $Action -ne 'Rollback' -and $old.Version -gt $next.Version) { throw 'Use Rollback to revert the manifest.' }
if ($installed -and (Get-FileHash -LiteralPath $file).Hash -eq (Get-FileHash -LiteralPath $inputPath).Hash) { Write-Output 'Manifest is current.'; return }
if ($installed -and $Action -eq 'Install') { throw 'Already installed. Choose Update instead.' }
if (-not $PSCmdlet.ShouldProcess($file, "$Action Slides MD $($next.Version) from $site")) { return }
[IO.Directory]::CreateDirectory($dir) | Out-Null
if ($installed) {
    $last = if ([IO.File]::Exists($prior)) { [IO.File]::ReadAllBytes($prior) } else { $null }
    $proof = [IO.File]::ReadAllBytes($receipt)
    try {
        Write-HostedManifest $prior $old.Bytes
        Write-HostedManifest $file $next.Bytes
        Write-HostedManifest $receipt ([Text.Encoding]::ASCII.GetBytes((Get-HostedProof)))
    } catch {
        Write-HostedManifest $file $old.Bytes
        if ($last) { Write-HostedManifest $prior $last } elseif (Test-Path -LiteralPath $prior) { Remove-Item -LiteralPath $prior }
        Write-HostedManifest $receipt $proof
        throw
    }
} else {
    $created = @()
    try {
        Write-HostedManifest $file $next.Bytes
        $created += $file
        Write-HostedManifest $receipt ([Text.Encoding]::ASCII.GetBytes((Get-HostedProof)))
        $created += $receipt
        [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($key).Dispose()
        New-ItemProperty -LiteralPath $reg -Name $id -Value $file -PropertyType String -Confirm:$false | Out-Null
    } catch {
        foreach ($p in $created) { Remove-Item -LiteralPath $p }
        throw
    }
}
Write-Output "Slides MD $($next.Version) registered. Restart PowerPoint, then open Home > Add-ins > Developer Add-ins > Slides MD."
