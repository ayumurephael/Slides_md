#Requires -Version 5.1
<#
.SYNOPSIS
Temporarily sideload the local Slides MD manifest for the current Windows user.
.EXAMPLE
.\scripts\sideload.ps1 -Action Register
.EXAMPLE
.\scripts\sideload.ps1 -Action Remove
.NOTES
Start the HTTPS development server separately. Restart PowerPoint after a change.
This script does not install certificates, start Office, or clear the WEF cache.
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory, Position = 0)]
    [ValidateSet('Register', 'Remove')]
    [string] $Action
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'This development registration is available only on Windows.'
}

# Match the Windows XML registration used by office-addin-dev-settings.
# Deliberately do not unregister or overwrite an existing value, even for this ID.
$id = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
$subkey = 'Software\Microsoft\Office\16.0\WEF\Developer'
$registryPath = "Registry::HKEY_CURRENT_USER\$subkey"
$manifest = Get-Item -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'manifest.xml')
if ($manifest.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'Use a regular manifest.xml in this project.'
}

$xml = [xml]::new()
$xml.XmlResolver = $null
$xml.Load($manifest.FullName)
$ns = [Xml.XmlNamespaceManager]::new($xml.NameTable)
$ns.AddNamespace('a', 'http://schemas.microsoft.com/office/appforoffice/1.1')
$ns.AddNamespace('bt', 'http://schemas.microsoft.com/office/officeappbasictypes/1.0')
$entries = $xml.SelectNodes('/a:OfficeApp/a:DefaultSettings/a:SourceLocation | //bt:Url[@id="Taskpane.Url"]', $ns)
if ($xml.SelectSingleNode('/a:OfficeApp/a:Id', $ns).InnerText -cne $id -or
    $xml.SelectNodes('/a:OfficeApp/a:Hosts/a:Host[@Name="Presentation"]', $ns).Count -ne 1 -or
    $entries.Count -ne 2) {
    throw 'Unexpected Slides MD PowerPoint manifest.'
}
foreach ($entry in $entries) {
    if ($entry.GetAttribute('DefaultValue') -cne 'https://localhost:3000/taskpane.html') {
        throw 'Only the local task pane can be sideloaded by this script.'
    }
}

$localData = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
$record = Join-Path $localData "SlidesMD-$id.sideload"
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$signature = @('Slides MD sideload v1', $sid, $registryPath, $id, 'REG_SZ', $manifest.FullName) -join [Environment]::NewLine

function Assert-SlidesMdReceipt {
    $file = Get-Item -LiteralPath $record -Force
    if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $file.Length -gt 65536 -or [IO.File]::ReadAllText($record) -cne $signature) {
        throw 'Registration receipt mismatch. No unrelated receipt will be removed.'
    }
}

if ($Action -eq 'Register') {
    if (Test-Path -LiteralPath $record) {
        throw "An existing sideload receipt was found. No changes made. $record"
    }
    $existing = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($subkey)
    if ($null -ne $existing) {
        try {
            foreach ($name in $existing.GetValueNames()) {
                $value = $existing.GetValue($name)
                if ($name -ieq $id -or $name -ieq "{$id}" -or $name -ieq $manifest.FullName -or
                    ($value -is [string] -and $value -ieq $manifest.FullName)) {
                    throw 'A registration for this ID or manifest already exists. No changes made.'
                }
            }
        } finally {
            $existing.Dispose()
        }
    }
    if (-not $PSCmdlet.ShouldProcess($manifest.FullName, 'Register current-user PowerPoint development manifest')) { return }

    # Reserve a new receipt exclusively, including across concurrent invocations.
    $stream = [IO.File]::Open($record, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    $registered = $false
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($signature)
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush($true)
        [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($subkey).Dispose()
        # Without -Force, an existing value is an error.
        New-ItemProperty -LiteralPath $registryPath -Name $id -Value $manifest.FullName -PropertyType String -Confirm:$false | Out-Null
        $registered = $true
    } finally {
        $stream.Dispose()
        if (-not $registered) {
            Assert-SlidesMdReceipt
            Remove-Item -LiteralPath $record -Confirm:$false
        }
    }
    Write-Output "Registered $($manifest.FullName). Receipt: $record"
    return
}

# Remove only the exact REG_SZ for this checkout, never a whole key or a legacy value.
Assert-SlidesMdReceipt
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($subkey, $true)
if ($null -eq $key) { throw 'Registry key not found. Receipt retained.' }
try {
    if (-not $PSCmdlet.ShouldProcess($manifest.FullName, 'Remove this temporary PowerPoint registration')) { return }
    Assert-SlidesMdReceipt
    if ($key.GetValueNames() -cnotcontains $id -or
        $key.GetValueKind($id) -ne [Microsoft.Win32.RegistryValueKind]::String -or
        $key.GetValue($id) -cne $manifest.FullName) {
        throw 'Registration has changed. Registry and receipt left untouched.'
    }
    $key.DeleteValue($id, $true)
} finally {
    $key.Dispose()
}
Assert-SlidesMdReceipt
Remove-Item -LiteralPath $record -Confirm:$false
Write-Output "Removed the temporary registration for $($manifest.FullName)."
