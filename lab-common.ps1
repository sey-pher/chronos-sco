# Derive the same project in every entry point, including Stop after an interruption.
function Get-ChronosProject([string]$Root) {
    $path = [IO.Path]::GetFullPath($Root).TrimEnd('/')
    $digest = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($path))
    return 'chronos-sco-' + [Convert]::ToHexString($digest).Substring(0,20).ToLowerInvariant()
}

function Invoke-ChronosStep {
    param([string]$Script, [hashtable]$Options, [string]$Marker)
    # Don't rely on a stale native process exit code. The child must also attest its result.
    $path = Join-Path $PSScriptRoot $Script
    $seen = $false
    & $path @Options | ForEach-Object {
        if ($_ -is [string] -and $_ -cmatch $Marker) { $seen = $true }
        $_
    }
    if (-not $? -or -not $seen) {
        throw "$Script did not confirm success. Preserve this folder and verify the lab state before retrying."
    }
}

function Assert-ChronosPortClosed {
    $client = [Net.Sockets.TcpClient]::new()
    try {
        try {
            if (-not $client.ConnectAsync('127.0.0.1',53181).Wait(2000)) {
                throw 'Timed out checking port 53181. Closure is unverified.'
            }
        } catch {
            $cause = $_.Exception.GetBaseException()
            if ($cause -is [Net.Sockets.SocketException] -and $cause.SocketErrorCode -eq [Net.Sockets.SocketError]::ConnectionRefused) { return }
            throw
        }
        throw 'Port 53181 is still accepting connections. Check its owner.'
    } finally { $client.Dispose() }
}

function Assert-ChronosCapacity([long]$AvailableKiB,[long]$DiskKiB) {
    if ($AvailableKiB -lt 5242880) { throw 'Less than 5 GiB RAM available. Free memory and repeat Check.' }
    if ($DiskKiB -lt 4194304) { throw 'Allow at least 4 GiB free for this checkout and its data. Also allow space for Docker images.' }
}

function Test-ChronosCapacity {
    $line = Get-Content -LiteralPath '/proc/meminfo' | Where-Object { $_ -cmatch '^MemAvailable:' }
    if ($line -cnotmatch '^MemAvailable:\s+([0-9]+)\s+kB') { throw 'Cannot measure available Linux memory.' }
    $ram = [long]$Matches[1]
    $space = @(& df -k --output=avail -- $PSScriptRoot)
    if ($LASTEXITCODE -ne 0 -or $space.Count -ne 2 -or $space[1] -notmatch '^\s*[0-9]+\s*$') {
        throw 'Cannot determine available checkout storage.'
    }
    Assert-ChronosCapacity -AvailableKiB $ram -DiskKiB ([long]$space[1])
    Write-Output ("Free in Linux: {0:N1} GiB RAM, {1:N1} GiB on the checkout filesystem." -f ($ram/1MB),([long]$space[1]/1MB))
}

function Assert-LocalGateway([string]$Docker, [string[]]$Services) {
    $gatewayPort = @(& $docker port $services[1])
    if ($LASTEXITCODE -ne 0 -or $gatewayPort.Count -ne 1 -or $gatewayPort[0] -cne "80/tcp -> 127.0.0.1:53181") {
        throw 'The gateway must publish exactly one port on 127.0.0.1.'
    }
    $scoPorts = @(& $docker port $services[0])
    if ($LASTEXITCODE -ne 0 -or $scoPorts.Count) {
        throw 'SCO must have no published ports.'
    }
}
