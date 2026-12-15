#Requires -Version 7.4

[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)]
    [ValidateSet('Check', 'Start', 'Stop', 'Humidity')]
    [string]$Action,
    [Parameter(Position = 1)]
    [ValidateSet('Low', 'High', 'Recovery')]
    [string]$Reading
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (($Action -eq 'Humidity') -ne [bool]$Reading) {
    throw 'Use Humidity with Low, High or Recovery.'
}

if (-not $IsLinux -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw 'Run this copy on an x86-64 Linux host with PowerShell.'
}
foreach ($utility in @('id', 'install', 'stat', 'test')) {
    if (-not (Get-Command $utility -CommandType Application -ErrorAction SilentlyContinue)) {
        throw "Install the Ubuntu utility $utility before using this copy."
    }
}
$docker = Get-Command docker -CommandType Application -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty Source
if (-not $docker) {
    throw 'Install Docker Engine and the Docker Compose plugin on this Linux host.'
}
if ($env:DOCKER_HOST -or $env:DOCKER_CONTEXT) {
    throw 'Clear DOCKER_HOST and DOCKER_CONTEXT for this session and use the local default Docker context.'
}
$context = & $docker context show
if ($LASTEXITCODE -ne 0 -or $context -cne 'default') {
    throw 'Use the local default Docker context on the dedicated demo host.'
}
$endpoint = & $docker context inspect default --format '{{.Endpoints.docker.Host}}'
if ($LASTEXITCODE -ne 0 -or $endpoint -cne 'unix:///var/run/docker.sock') {
    throw 'The demo requires the local Docker daemon at /var/run/docker.sock.'
}
function Get-ChronosDockerEngineProblem {
    param([int]$ExitCode, [string]$Output)
    if ($ExitCode -ne 0) {
        if ($Output -match 'permission denied|access is denied|operation not permitted') {
            return 'The operator cannot access the configured Docker engine. Ask the administrator to confirm approved access to the local Docker daemon before retrying Check. Starting Docker is not a fix for this permission error.'
        }
        if ($Output -match 'cannot connect|connection refused|no such file or directory') {
            return 'The configured local Docker engine is unreachable. Verify the daemon is running and its socket is available before retrying Check.'
        }
        return "Docker info failed (exit $ExitCode) in the default context. Run docker info as the same operator to diagnose the failure."
    }
    if ($Output -cnotmatch '^linux\|(x86_64|amd64)\|') {
        return 'This copy requires an x86-64 Linux Docker engine.'
    }
    if ($Output -match 'name=(rootless|userns)') {
        return 'This copy requires standard UID mapping for durable SCO data. Rootless and user namespace remapping are not supported by this candidate.'
    }
}
$engineInfo = & $docker info --format '{{.OSType}}|{{.Architecture}}|{{json .SecurityOptions}}' 2>&1
$engineProblem = Get-ChronosDockerEngineProblem -ExitCode $LASTEXITCODE -Output ($engineInfo -join "`n")
if ($engineProblem) {
    throw $engineProblem
}
$version = & $docker version --format '{{.Server.Version}}'
if ($LASTEXITCODE -ne 0 -or $version -notmatch '^(\d+)\.' -or [int]$Matches[1] -lt 28) {
    throw 'Use Docker Engine 28 or later for the loopback-only Web Gateway.'
}
& $docker compose version --short | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw 'Install the Docker Compose plugin before using this copy.'
}

. (Join-Path $PSScriptRoot 'lab-common.ps1')
$project = Get-ChronosProject $PSScriptRoot
$services = @("$project-sco-1", "$project-webgateway-1")
$loopback = '127.0.0.1:53181'
$dashboard = "http://$loopback/api/chronos-sco/v1/dashboard"
$compose = @('compose', '-p', $project, '-f', (Join-Path $PSScriptRoot 'compose.yaml'))
$withProvider = $env:CHRONOS_OPENAI_MOUNTS -ceq '1'
if ($withProvider -and $Action -in @('Start','Check')) {
    $compose += @('-f', (Join-Path $PSScriptRoot 'compose.openai.yaml'))
}

$runtime = Join-Path $PSScriptRoot 'runtime'
$installation = Join-Path $runtime 'jury-installation'
$accessState = Join-Path $runtime 'jury-access'

$operatorId = & id -u
if ($LASTEXITCODE -ne 0) { throw 'Could not identify the Linux operator.' }
$copyOwnerAndMode = & stat -c '%u:%a' -- $PSScriptRoot
if ($LASTEXITCODE -ne 0 -or $copyOwnerAndMode -cne "${operatorId}:700") {
    throw 'Use an operator-owned installation directory with mode 0700.'
}

if (Test-Path -LiteralPath $runtime) {
    $runtimeDirectory = Get-Item -LiteralPath $runtime -Force
    if (-not $runtimeDirectory.PSIsContainer -or ($runtimeDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The runtime path must be a real directory inside this installation.'
    }
    $runtimeOwnerAndMode = & stat -c '%u:%a' -- $runtime
    if ($LASTEXITCODE -ne 0 -or $runtimeOwnerAndMode -cne "${operatorId}:700") {
        throw 'Use the original operator account and a runtime directory with mode 0700.'
    }
    foreach ($marker in @($installation, $accessState)) {
        $markerItem = Get-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
        if ($null -eq $markerItem) { continue }
        & test -f $marker
        if ($LASTEXITCODE -ne 0 -or ($markerItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'The installation and access markers must be regular files. Keep this copy for diagnosis.'
        }
    }
}

function Assert-ChronosWebAsset([System.IO.FileInfo]$File) {
    # Mirror NativeAPI.Asset before provisioning. Receipts under dispatch/
    # have a separate, inventory-checked streaming route.
    $maxChars = if ($File.Extension -ceq '.js') { 131072 } else { 65536 }
    if ($File.Length -eq 0 -or $File.Length -gt (4 * $maxChars) -or
        [IO.File]::ReadAllText($File.FullName, [Text.UTF8Encoding]::new($false, $true)).Length -gt $maxChars) {
        throw "The native web route cannot serve web/$($File.Name). Use a verified package with nonempty assets within the $maxChars character limit."
    }
}

if ($Action -in @('Check', 'Start')) {
    foreach ($source in @('web', 'native', 'sam')) {
        $sourceDirectory = Get-Item -LiteralPath (Join-Path $PSScriptRoot $source) -Force
        if (-not $sourceDirectory.PSIsContainer -or ($sourceDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "The mounted $source path must be a real directory inside this installation."
        }
        foreach ($item in (@($sourceDirectory) + @(Get-ChildItem -LiteralPath $sourceDirectory.FullName -Recurse -Force))) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Remove symlinks from the mounted $source directory before starting this copy."
            }
            $required = [IO.UnixFileMode]::OtherRead
            if ($item.PSIsContainer) { $required = $required -bor [IO.UnixFileMode]::OtherExecute }
            if (([IO.File]::GetUnixFileMode($item.FullName) -band $required) -ne $required) {
                throw "SCO must be able to read the $source payload. Follow the private-folder permission step in README.md."
            }
            if ($source -eq 'web' -and !$item.PSIsContainer -and $item.DirectoryName -ceq $sourceDirectory.FullName) {
                Assert-ChronosWebAsset $item
            }
        }
    }
}

function Get-LabServices {
    $rows = @(& $docker ps -a --filter "label=com.docker.compose.project=$project" --format '{{.Names}}')
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the two Chronos lab services.' }
    if (-not $rows.Count) { return }
    if ($rows | Where-Object { $_ -cnotin $services }) {
        throw "Unexpected services are using $project. Leave them in place and check the Docker project name."
    }
    $roots = @(& $docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' @rows)
    if ($LASTEXITCODE -ne 0 -or $roots.Count -ne $rows.Count -or ($roots | Where-Object { $_ -cne $PSScriptRoot })) {
        throw "Another checkout may own $project. Leave its services and files in place. Verify the original directory before using Stop there. Keep each installation in its original folder."
    }
    $rows
}

function Stop-Lab {
    param([string[]]$Names)

    & $docker @compose stop -t 20
    if ($LASTEXITCODE -ne 0) { throw "Could not stop the Chronos lab. Inspect its two services with docker compose -p $project ps." }
    $states = @(& $docker inspect --format '{{.State.Status}}' @Names)
    if ($LASTEXITCODE -ne 0 -or $states.Count -ne $Names.Count -or
        ($states | Where-Object { $_ -cnotin @('created', 'exited') })) {
        throw 'Could not verify that the Chronos lab services stopped.'
    }
    Assert-ChronosPortClosed
    Write-Output 'Chronos services stopped. Loopback port 53181 is closed.'
}

function Wait-ForLab {
    param([string[]]$Names)

    $deadline = [DateTime]::UtcNow.AddMinutes(5)
    do {
        $health = @(& $docker inspect --format '{{.State.Status}} {{.State.Health.Status}}' @Names)
        if ($LASTEXITCODE -ne 0 -or ($health -match '^(exited|dead)')) { throw 'A Chronos lab service stopped.' }
        if (($health -cmatch '^running healthy$').Count -eq $Names.Count) { return }
        Start-Sleep -Seconds 2
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "The Chronos lab did not become healthy within five minutes. Run docker compose -p $project ps and inspect the SCO service log."
}

$lab = @(Get-LabServices)
$reader = if (Test-Path -LiteralPath $accessState -PathType Leaf) {
    Get-Content -Raw -LiteralPath $accessState
}

if ($Action -eq 'Stop') {
    if (-not $lab.Count) {
        if ($reader -in @('opening', 'open')) {
            throw 'The installed SCO container is missing. The script cannot verify reader revocation.'
        }
        Write-Output 'No Chronos lab services to stop.'
        return
    }
    try {
        if ($reader -in @('opening', 'open')) {
            if ($services[0] -cnotin $lab) { throw 'SCO is missing. Reader revocation could not be verified.' }
            $scoState = & $docker inspect --format '{{.State.Status}}' $services[0]
            if ($LASTEXITCODE -ne 0) { throw 'Could not inspect SCO for reader revocation.' }
            if ($scoState -cne 'running') {
                & $docker @compose start sco
                if ($LASTEXITCODE -ne 0) { throw 'Could not restart SCO to close the reader.' }
                Wait-ForLab -Names @($services[0])
            }
            Invoke-ChronosStep 'access-lab.ps1' @{Action='Close'; Docker=$docker} '^CHRONOS_ACCESS\|closed\|1$'
            Set-Content -LiteralPath $accessState -Value 'closed' -NoNewline
            Write-Output 'ScoReader and the Chronos route are disabled.'
        }
        if ($services[0] -cin $lab -and (Test-Path -LiteralPath $installation -PathType Leaf)) {
            $scoState = & $docker inspect --format '{{.State.Status}}' $services[0]
            if ($LASTEXITCODE -ne 0) { throw 'Could not verify the state of the SCO service.' }
            if ($scoState -ceq 'running') {
                Invoke-ChronosStep 'weather-pipeline.ps1' @{Action='Stop'; Docker=$docker} '^CHRONOS_PIPELINE_OK=Stop$'
            }
        }
    } finally {
        Stop-Lab -Names $lab
    }
    return
}

if ($Action -eq 'Humidity') {
    if ($reader -cne 'open' -or $lab.Count -ne 2) {
        throw 'Start the Chronos lab before replaying its bundled weather readings.'
    }
    $states = @(& $docker inspect --format '{{.State.Status}}' @services)
    if ($LASTEXITCODE -ne 0 -or $states.Count -ne 2 -or ($states | Where-Object { $_ -cne 'running' })) {
        throw 'SCO and Web Gateway must both be running before replay. Run pwsh -NoProfile -File ./jury.ps1 Stop and then Start.'
    }
    $fixture = Join-Path $PSScriptRoot "weather/nws-$($Reading.ToLowerInvariant()).geojson"
    Invoke-ChronosStep 'refresh-humidity.ps1' @{Docker=$docker; ReplayFile=$fixture} '^CHRONOS_HUMIDITY_RESULT='
    Write-Output 'Reload Today and choose Check humidity. Compare the time, reading and any issue ID before continuing. This lab retains the latest observation across restarts.'
    return
}

function Get-ChronosSessionProblem {
    param([string]$Action, [int]$ServiceCount, [bool]$Complete, [string]$Reader)
    if ($Reader -in @('opening', 'open')) {
        if (-not $ServiceCount) {
            return 'The reader may still be open but the services are missing. Preserve this checkout and ask the operator to verify revocation before retrying.'
        }
        return 'A reader session is open or was interrupted. For recovery run pwsh -NoProfile -File ./jury.ps1 Stop here and verify revocation before reopening.'
    }
    if ($ServiceCount -and ($ServiceCount -ne 2 -or -not $Complete)) {
        return 'Incomplete installation. Run pwsh -NoProfile -File ./jury.ps1 Stop here to verify shutdown. Stop preserves partial data. Keep this folder and terminal output for diagnosis. After a verified Stop, retry step 1 in a new empty folder on this engine. Do not copy runtime.'
    }
    if ($ServiceCount -and $Action -eq 'Check') {
        return 'Check is for first installation only. After a verified Stop, reopen this installed copy with pwsh -NoProfile -File ./jury.ps1 Start.'
    }
}

$complete = (Test-Path -LiteralPath $installation -PathType Leaf) -and
    (Get-Content -Raw -LiteralPath $installation) -ceq 'complete'
$sessionProblem = Get-ChronosSessionProblem -Action $Action -ServiceCount $lab.Count -Complete $complete -Reader $reader
if ($sessionProblem) { throw $sessionProblem }
if (-not $lab.Count) {
    & python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)'
    if ($LASTEXITCODE -ne 0) { throw 'Use Python 3.10 or later for staging the Gateway.' }
    Test-ChronosCapacity
    Write-Output "Installation project: $project"
}
if ($Action -eq 'Check') {
    Invoke-ChronosStep 'install-lab.ps1' @{Docker=$docker; CheckOnly=$true} '^CHRONOS_PREREQUISITES_OK$'
    Write-Output 'Checked Docker, port, Linux RAM, checkout space and files. Registry access, image storage and any required sudo authentication are checked separately during setup.'
    return
}

if ($lab.Count -and $services[0] -cin $lab) {
    $mounts = @(& $docker inspect --format '{{range .Mounts}}{{println .Destination}}{{end}}' $services[0])
    if ($LASTEXITCODE -ne 0) { throw 'Could not verify the installed interpretation mode.' }
    $hasKey = '/run/secrets/chronos_openai_key' -cin $mounts
    $hasConfig = '/run/secrets/chronos_openai_config' -cin $mounts
    if (($hasKey -ne $withProvider) -or ($hasConfig -ne $withProvider)) {
        throw 'This checkout was installed in a different interpretation mode. Use its original setting or a separate clean installation.'
    }
}

if (-not $lab.Count) {
    Invoke-ChronosStep 'install-lab.ps1' @{Docker=$docker; CheckOnly=$true} '^CHRONOS_PREREQUISITES_OK$'
    Invoke-ChronosStep 'stage-crunchco.ps1' @{} '^CrunchCo verified: '
    & python3 (Join-Path $PSScriptRoot 'stage_gateway.py')
    if ($LASTEXITCODE -ne 0) { throw 'Gateway bootstrap verification failed.' }
} else {
    Invoke-ChronosStep 'stage-crunchco.ps1' @{VerifyOnly=$true} '^CrunchCo verified: '
}

Write-Output 'Choose a NEW password just for this temporary dashboard reader. Never enter your Linux password here.'
$securePassword = Read-Host 'Choose a temporary ScoReader password (16–64 ASCII characters, no spaces)' -AsSecureString
try {
    if ([pscredential]::new('ScoReader', $securePassword).GetNetworkCredential().Password -notmatch '^[!-~]{16,64}$') {
        throw 'Use 16–64 printable ASCII characters without spaces. No reader session was opened.'
    }
} catch {
    $securePassword.Dispose()
    throw
}

try {
    if (-not $lab.Count) {
        $images = @(& $docker @compose config --images)
        if ($LASTEXITCODE -ne 0 -or $images.Count -ne 2) { throw 'Could not read the pinned SCO and Web Gateway images.' }
        foreach ($image in $images) {
            & $docker image inspect $image 2>$null | Out-Null
            if ($LASTEXITCODE -ne 0) {
                Write-Output "Downloading $image"
                & $docker pull $image
                if ($LASTEXITCODE -ne 0) {
                    throw 'Could not download the pinned image. Check the registry connection and retry.'
                }
            }
        }
        Invoke-ChronosStep 'install-lab.ps1' @{Docker=$docker} '^The Chronos dashboard and SCO components are installed\.$'
        Set-Content -LiteralPath $installation -Value 'complete' -NoNewline
    } else {
        & $docker @compose start
        if ($LASTEXITCODE -ne 0) { throw 'Could not restart the Chronos lab.' }
    }
    Wait-ForLab -Names $services
    Assert-LocalGateway $docker $services
    Invoke-ChronosStep 'weather-pipeline.ps1' @{Action='Start'; Docker=$docker} '^CHRONOS_PIPELINE_OK=Start$'

    $operation = if ($reader -ceq 'closed') { 'Resume' } else { 'Open' }
    Set-Content -LiteralPath $accessState -Value 'opening' -NoNewline
    Invoke-ChronosStep 'access-lab.ps1' @{Action=$operation; Docker=$docker; SecurePassword=$securePassword} '^CHRONOS_ACCESS\|ready\|1$'
    Set-Content -LiteralPath $accessState -Value 'open' -NoNewline
    Write-Output "Local dashboard: $dashboard"
    Write-Output 'Sign in as ScoReader with the temporary password you chose.'
    Write-Output 'When finished, run pwsh -NoProfile -File ./jury.ps1 Stop.'
} catch {
    $startFailure = $_
    Write-Warning "Keep this copy. After a verified Stop, follow Stop, reopen or recover in README.md."
    try {
        if (@(Get-LabServices).Count) { & $PSCommandPath Stop }
    } catch {
        Write-Warning "Could not verify laboratory closure after startup failed. $($_.Exception.Message)"
    }
    throw $startFailure
} finally {
    $securePassword.Dispose()
}
