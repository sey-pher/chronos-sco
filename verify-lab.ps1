[CmdletBinding()]
param(
    [string]$Docker = 'docker',
    [string]$Node = 'node',
    [string]$PowerShell = 'pwsh',
    [string]$NetworkOverlay = '',
    [ValidatePattern('^[A-Za-z0-9_-]{1,40}$')][string]$EvidenceRun = 'live',
    [switch]$Resume,
    [switch]$HumidityReplay
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lab-common.ps1')
$project = Get-ChronosProject $PSScriptRoot
$services = @("$project-sco-1", "$project-webgateway-1")
$compose = @('compose', '-p', $project, '-f', (Join-Path $PSScriptRoot 'compose.yaml'))
if ($NetworkOverlay) {
    $compose += @('-f', (Resolve-Path -LiteralPath $NetworkOverlay).Path)
}
$labels = @(& $Docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' @services)
if ($LASTEXITCODE -ne 0 -or $labels.Count -ne 2 -or ($labels | Where-Object { $_ -cne $project })) {
    throw 'Install the isolated native laboratory before running acceptance.'
}
$roots = @(& $Docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' @services)
if ($LASTEXITCODE -ne 0 -or $roots.Count -ne 2 -or ($roots | Where-Object { $_ -cne $PSScriptRoot })) {
    throw 'Only the current checkout can be verified.'
}
$states = @(& $Docker inspect --format '{{.State.Status}}' @services)
if ($LASTEXITCODE -ne 0 -or $states.Count -ne 2 -or ($states -cne 'exited')) {
    throw 'Only a stopped installation can be verified. Use jury.ps1 Stop first.'
}
$marker = Join-Path $PSScriptRoot 'runtime/jury-access'
if ((Test-Path -LiteralPath $marker) -and (Get-Content -Raw -LiteralPath $marker) -cne 'closed') {
    throw 'Verify reader revocation using jury.ps1 Stop before testing.'
}
$output = Join-Path $PSScriptRoot "evidence/$EvidenceRun"
if (Test-Path -LiteralPath $output) { throw 'Live acceptance evidence already exists.' }
New-Item -Path $output -ItemType Directory | Out-Null
$access = Join-Path $PSScriptRoot 'access-lab.ps1'
$test = Join-Path $PSScriptRoot 'verify-native.cjs'
$env:CHRONOS_EVIDENCE_DIR = $output
if ($HumidityReplay) {
    $env:CHRONOS_VERIFY_HUMIDITY = '1'
    $env:CHRONOS_WEATHER_POWERSHELL = $PowerShell
    $env:CHRONOS_WEATHER_DOCKER = $Docker
}
$accessAttempted = $false
try {
    & $Docker @compose start
    if ($LASTEXITCODE -ne 0) { throw 'Unable to start the lab for native acceptance.' }
    $deadline = [DateTime]::UtcNow.AddMinutes(5)
    do {
        $health = @(& $Docker inspect --format '{{.State.Status}} {{.State.Health.Status}}' @services)
        if ($LASTEXITCODE -ne 0 -or ($health -match '^exited')) { throw 'A lab service failed during startup.' }
        if (($health -match '^running healthy$').Count -eq 2) { break }
        if ([DateTime]::UtcNow -gt $deadline) { throw 'SCO did not become healthy.' }
        Start-Sleep -Seconds 2
    } while ($true)
    Assert-LocalGateway $Docker $services
    $password = 'nA7!' + [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(20))
    $action = if ($Resume) { 'Resume' } else { 'Open' }
    $accessAttempted = $true
    $password | & $PowerShell -NoProfile -File $access -Action $action -Docker $Docker -PasswordFromStdin |
        Tee-Object -FilePath (Join-Path $output 'reader-open.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Native reader setup could not be verified.' }
    $password | & $Node $test
    if ($LASTEXITCODE -ne 0) { throw 'The real browser and native HTTP acceptance check failed.' }
} finally {
    $password = $null
    if ($HumidityReplay) {
        Remove-Item -LiteralPath Env:CHRONOS_VERIFY_HUMIDITY,Env:CHRONOS_WEATHER_POWERSHELL,Env:CHRONOS_WEATHER_DOCKER -ErrorAction SilentlyContinue
    }
    try {
        if ($accessAttempted) {
            Invoke-ChronosStep 'access-lab.ps1' @{Action='Close'; Docker=$Docker} '^CHRONOS_ACCESS\|closed\|1$' |
                Tee-Object -FilePath (Join-Path $output 'reader-close.txt')
        }
    } finally {
        & $Docker @compose stop -t 20
        if ($LASTEXITCODE -ne 0) { throw 'Could not stop the native laboratory.' }
        $states = @(& $Docker inspect --format '{{.Name}} {{.State.Status}}' @services)
        if ($LASTEXITCODE -ne 0 -or $states.Count -ne 2 -or ($states -notmatch ' exited$')) {
            throw 'Could not verify the two services stopped.'
        }
        Assert-ChronosPortClosed
        $states + @('Loopback port 53181 closed.') | Tee-Object -FilePath (Join-Path $output 'service-close.txt')
    }
}
