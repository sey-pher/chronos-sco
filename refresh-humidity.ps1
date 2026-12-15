[CmdletBinding()]
param(
    [string]$Docker = 'docker',
    [string]$ReplayFile,
    [switch]$Watch
)
$ErrorActionPreference = 'Stop'
if ($Watch -and $ReplayFile) { throw 'Watch mode uses the latest NWS observation.' }

. (Join-Path $PSScriptRoot 'lab-common.ps1')
$project = Get-ChronosProject $PSScriptRoot
$container = "$project-sco-1"
$station = 'https://api.weather.gov/stations/KMDT'
$headers = @{ 'User-Agent' = 'Chronos-SCO-weather/1.0'; Accept = 'application/geo+json' }

do {
    try {
        $owner = & $Docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.project.working_dir"}}|{{.State.Status}}' $container
        if ($LASTEXITCODE -ne 0 -or $owner -cne "$project|$PSScriptRoot|running") {
            throw 'Start the private Chronos SCO laboratory first.'
        }
        $weather = if ($ReplayFile) {
            Get-Content -Raw -LiteralPath $ReplayFile | ConvertFrom-Json
        } else {
            Invoke-RestMethod -Uri "$station/observations/latest" -Headers $headers -TimeoutSec 15
        }
        $reading = $weather.properties
        $humidity = $reading.relativeHumidity
        if ($reading.station -cne $station -or $weather.type -cne 'Feature' -or
            $humidity.unitCode -cne 'wmoUnit:percent' -or $humidity.qualityControl -cne 'V' -or
            $null -eq $humidity.value -or $humidity.value -is [string] -or $humidity.value -is [bool]) {
            throw 'NWS did not provide a verified percentage from station KMDT.'
        }
        $timestamp = ([DateTimeOffset]$reading.timestamp).ToUniversalTime()
        $expected = "$station/observations/$($timestamp.ToString("yyyy-MM-dd'T'HH:mm:ss", [Globalization.CultureInfo]::InvariantCulture))+00:00"
        if ($reading.'@id' -cne $expected) { throw 'NWS observation identifier does not match its timestamp.' }
        $rh = [double]$humidity.value
        if (-not [double]::IsFinite($rh) -or $rh -lt 0 -or $rh -gt 100) {
            throw 'The humidity percentage is outside its valid range.'
        }
        $observation = @{
            station = 'KMDT'
            source = $reading.'@id'
            observedAt = $timestamp.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
            relativeHumidity = $rh
            mode = if ($ReplayFile) { 'replay' } else { 'live' }
        } | ConvertTo-Json -Compress
        $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($observation))
        $commands = @(
            'read encoded',
            $encoded,
            'set sc=##class(Chronos.SCO.Weather.ApplyStage).Submit(encoded,.result,.receipt) if $length(receipt) { write !,"CHRONOS_PIPELINE_SUBMISSION=",receipt }',
            'if sc=1 { write !,"CHRONOS_HUMIDITY_RESULT=",result.%ToJSON() } else { write !,"CHRONOS_HUMIDITY_ERROR=",$SYSTEM.Status.GetErrorText(sc) }',
            'halt'
        )
        $output = @($commands | & $Docker exec -i $container iris session IRIS -U SC 2>&1)
        $exit = $LASTEXITCODE
        $markers = @($output | Where-Object { "$_" -match '^CHRONOS_(HUMIDITY_(RESULT|ERROR)|PIPELINE_SUBMISSION)=' })
        $markers
        if ($exit -ne 0 -or -not ($markers -match '^CHRONOS_HUMIDITY_RESULT=')) {
            throw 'SCO did not verify the humidity ingest and native KPI.'
        }
    } catch {
        if (!$Watch) { throw }
        Write-Warning $_.Exception.Message
    }
    if ($Watch) { Start-Sleep -Seconds 900 }
} while ($Watch)
