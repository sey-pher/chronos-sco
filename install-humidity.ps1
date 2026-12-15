[CmdletBinding()]
param([string]$Docker = 'docker')

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lab-common.ps1')
$project = Get-ChronosProject $PSScriptRoot
$container = "$project-sco-1"
$owner = & $Docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}} {{.State.Status}}' $container
if ($LASTEXITCODE -ne 0 -or $owner -cne "$project running") {
    throw 'Start the private Chronos SCO laboratory before installing humidity support.'
}
$output = @'
set sc=1 for file="HumidityFact.cls","HumidityCube.cls","Humidity.cls","SamPlan.cls","API.cls","Access.cls" { if sc=1 { set sc=$system.OBJ.Load("/chronos-native/"_file,"ck") } }
if sc=1 { write !,"CHRONOS_HUMIDITY_INSTALLED" } else { do $system.Status.DisplayError(sc) }
halt
'@ | & $Docker exec -i $container iris session IRIS -U SC
$code = $LASTEXITCODE
$output
if ($code -ne 0 -or $output -cnotcontains 'CHRONOS_HUMIDITY_INSTALLED') {
    throw 'The native humidity cube, integration or REST route did not compile.'
}
