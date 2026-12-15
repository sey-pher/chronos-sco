[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Open','Resume','Close')][string]$Action,
    [string]$Docker = 'docker',
    [switch]$PasswordFromStdin,
    [Security.SecureString]$SecurePassword
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lab-common.ps1')
$project = Get-ChronosProject $PSScriptRoot
$container = "$project-sco-1"
$identity = & $Docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}} {{.State.Status}}' $container
if ($LASTEXITCODE -ne 0 -or $identity -cne "$project running") {
    throw 'The expected native Chronos lab is not running.'
}

if ($Action -in @('Open','Resume')) {
    $password = if ($PasswordFromStdin) { [Console]::ReadLine() } else {
        $secure = if ($SecurePassword) { $SecurePassword } else {
            Read-Host 'Choose the temporary native Chronos reader password' -AsSecureString
        }
        [pscredential]::new('ScoReader', $secure).GetNetworkCredential().Password
    }
    if (-not $password -or $password -notmatch '^[!-~]{16,64}$') {
        throw 'Use 16–64 printable ASCII characters without spaces.'
    }
    $commands = @(
        'read password',
        $password,
        "set sc=##class(Chronos.SCO.LabAccess).$Action(password,.stage) kill password",
        'write !,"CHRONOS_ACCESS|",$get(stage),"|",sc=1',
        'if sc''=1 write !,"CHRONOS_ERROR_CODES|",$system.Status.GetErrorCodes(sc)',
        'halt'
    )
    $expected = 'CHRONOS_ACCESS|ready|1'
} else {
    $commands = @(
        'set sc=##class(Chronos.SCO.LabAccess).Close(.stage)',
        'write !,"CHRONOS_ACCESS|",$get(stage),"|",sc=1',
        'if sc''=1 write !,"CHRONOS_ERROR_CODES|",$system.Status.GetErrorCodes(sc)',
        'halt'
    )
    $expected = 'CHRONOS_ACCESS|closed|1'
}

try {
    # Suppress terminal input/output except the fixed markers to keep secrets out of evidence.
    $result = @($commands | & $Docker exec -i $container iris session IRIS -U SC 2>&1)
    $exitCode = $LASTEXITCODE
    $markers = @($result | Where-Object {
        $_ -cmatch '^CHRONOS_(ACCESS\|[a-z-]+\|[01]|ERROR_CODES\|[0-9,]+)$'
    })
    $markers
    if ($exitCode -ne 0 -or $markers -cnotcontains $expected) {
        throw "Could not verify native lab access operation: $Action."
    }
} finally {
    $password = $null
    $secure = $null
    $commands = $null
    $result = $null
}
