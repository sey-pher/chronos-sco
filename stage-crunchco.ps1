#Requires -Version 7.4
[CmdletBinding()]
param([string]$ArchivePath, [switch]$VerifyOnly)
$ErrorActionPreference = 'Stop'
$revision = '90f15b90705043aab2cd79092db925acc3604a62'
$expected = '36657D58D86CD95166150C0905442B82E1A96B2D7FD08829808AF354BF6921C2'
$uri = "https://codeload.github.com/isc-chlangle/sc-developer-contest-setup/zip/$revision"
$map = [ordered]@{
    'locations.csv' = 'data/locations.csv'
    'productInventory.csv' = 'data/productInventory.csv'
    'products.csv' = 'data/products.csv'
    'purchaseOrderLines.csv' = 'supplier/data/purchaseOrderLines.csv'
    'purchaseOrders.csv' = 'supplier/data/purchaseOrders.csv'
    'suppliers.csv' = 'supplier/data/suppliers.csv'
    'supplyShipmentLines.csv' = 'supplier/data/supplyShipmentLines.csv'
    'supplyShipments.csv' = 'supplier/data/supplyShipments.csv'
}
function Get-SafeItem([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'A CrunchCo staging path is a link. Use a clean checkout.'
    }
    $item
}
function Ensure-Directory([string]$Path) {
    $item = Get-SafeItem $Path
    if (-not $item) { [IO.Directory]::CreateDirectory($Path) | Out-Null }
    elseif (-not $item.PSIsContainer) { throw 'A CrunchCo directory path names a file. Use a clean checkout.' }
}
function Assert-MatchingFile([string]$Path, [string]$Hash) {
    $item = Get-SafeItem $Path
    if ($item -and ($item.PSIsContainer -or (Get-FileHash -LiteralPath $Path).Hash -cne $Hash)) {
        throw "Existing CrunchCo input does not match the pinned snapshot: $([IO.Path]::GetFileName($Path)). Nothing was overwritten."
    }
    [bool]$item
}
function Write-VerifiedFile([string]$Path, [byte[]]$Bytes) {
    $temporary = "$Path.$([guid]::NewGuid().ToString('N')).part"
    try {
        [IO.File]::WriteAllBytes($temporary, $Bytes)
        if ($IsLinux) {
            [IO.File]::SetUnixFileMode($temporary,
                [IO.UnixFileMode]::UserRead -bor [IO.UnixFileMode]::UserWrite -bor
                [IO.UnixFileMode]::GroupRead -bor [IO.UnixFileMode]::OtherRead)
        }
        [IO.File]::Move($temporary, $Path, $false)
    } finally { if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) } }
}
$cached = Join-Path $PSScriptRoot 'sam/crunchco.zip'
if ($VerifyOnly -and $ArchivePath) { throw 'VerifyOnly must use the existing pinned snapshot.' }
if ($VerifyOnly) {
    $sam = Get-SafeItem (Join-Path $PSScriptRoot 'sam')
    if (-not $sam -or -not $sam.PSIsContainer) { throw 'Existing CrunchCo snapshot directory is missing.' }
} else { Ensure-Directory (Join-Path $PSScriptRoot 'sam') }
$cachedMatches = Assert-MatchingFile $cached $expected
if ($VerifyOnly -and -not $cachedMatches) { throw 'Existing pinned CrunchCo snapshot is missing. The lab was not reopened.' }
$download = $null
try {
    if (-not $ArchivePath) {
        if ($cachedMatches) { $ArchivePath = $cached }
        else {
            $download = Join-Path ([IO.Path]::GetTempPath()) "chronos-crunchco-$([guid]::NewGuid().ToString('N')).zip"
            try { Invoke-WebRequest -Uri $uri -OutFile $download -TimeoutSec 60 -MaximumRedirection 0 }
            catch { throw 'Could not download the pinned CrunchCo snapshot from the official starter repository. No lab was started.' }
            $ArchivePath = $download
        }
    }
    if ((Get-FileHash -LiteralPath $ArchivePath).Hash -cne $expected) {
        throw 'CrunchCo archive SHA-256 mismatch. No lab was started.'
    }
    $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $ArchivePath).Path)
    try {
        $staged = [ordered]@{}
        foreach ($name in $map.Keys) {
            $entry = $zip.GetEntry("sc-developer-contest-setup-$revision/dataset/$name")
            if (-not $entry -or $entry.Length -gt 20000000) { throw "Expected CrunchCo member is missing or oversized: $name." }
            $stream = $entry.Open()
            $buffer = [IO.MemoryStream]::new()
            try { $stream.CopyTo($buffer); $staged[$map[$name]] = $buffer.ToArray() }
            finally { $stream.Dispose(); $buffer.Dispose() }
        }
    } finally { $zip.Dispose() }
    foreach ($directory in @('data', 'supplier', 'supplier/data')) {
        if ($VerifyOnly) {
            $item = Get-SafeItem (Join-Path $PSScriptRoot $directory)
            if (-not $item -or -not $item.PSIsContainer) { throw 'A CrunchCo input directory is missing. The lab was not reopened.' }
        } else { Ensure-Directory (Join-Path $PSScriptRoot $directory) }
    }
    $pending = [ordered]@{}
    foreach ($rel in $staged.Keys) {
        $file = Join-Path $PSScriptRoot $rel
        $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([byte[]]$staged[$rel]))
        if (-not (Assert-MatchingFile $file $hash)) { $pending[$file] = $staged[$rel] }
    }
    if ($VerifyOnly -and $pending.Count) { throw 'A pinned CrunchCo CSV input is missing. The lab was not reopened.' }
    if (-not $cachedMatches) { Write-VerifiedFile $cached ([IO.File]::ReadAllBytes($ArchivePath)) }
    foreach ($file in $pending.Keys) { Write-VerifiedFile $file $pending[$file] }
    Write-Output "CrunchCo verified: $revision / SHA-256 $expected / $($staged.Count) CSV inputs ready."
} finally { if ($download -and [IO.File]::Exists($download)) { [IO.File]::Delete($download) } }
