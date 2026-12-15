#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Install','Start','Stop','Status')][string]$Action,
    [string]$Docker = 'docker'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lab-common.ps1')
$project = Get-ChronosProject $PSScriptRoot
$container = "$project-sco-1"
$owner = & $Docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.project.working_dir"}}|{{.State.Status}}' $container
if ($LASTEXITCODE -ne 0 -or $owner -cne "$project|$PSScriptRoot|running") {
    throw 'The running SCO container does not belong to this Chronos installation.'
}

$commands = [Collections.Generic.List[string]]::new()
$commands.Add('if ($namespace''="SC")!($username''="irisowner") { write !,"CHRONOS_PIPELINE_ERROR=Expected the local SCO operator",! halt }')
if ($Action -eq 'Install') {
    # All classes must be absent before loading any member. A partial installation must be inspected.
    $files = [ordered]@{
        'Stage' = 'Chronos.SCO.Weather.Stage'
        'SC.Workbench.IntegrationCHR51.Message.WeatherRequest' = 'SC.Workbench.IntegrationCHR51.Message.WeatherRequest'
        'SC.Workbench.IntegrationCHR51.DTL.WeatherTransformation' = 'SC.Workbench.IntegrationCHR51.DTL.WeatherTransformation'
        'SC.Workbench.IntegrationCHR51.BP.WeatherProcess' = 'SC.Workbench.IntegrationCHR51.BP.WeatherProcess'
        'SC.Workbench.IntegrationCHR51.BS.WeatherService' = 'SC.Workbench.IntegrationCHR51.BS.WeatherService'
        'StageWriter' = 'Chronos.SCO.Weather.StageWriter'
        'ApplyStage' = 'Chronos.SCO.Weather.ApplyStage'
        'WeatherProduction' = 'Chronos.SCO.Weather.Production'
        'PipelineControl' = 'Chronos.SCO.Weather.PipelineControl'
    }
    foreach ($class in $files.Values) {
        $commands.Add(('if ##class(%Dictionary.ClassDefinition).%ExistsId("{0}") {{ write !,"CHRONOS_PIPELINE_ERROR=Pre-existing class {0}",! halt }}' -f $class))
    }
    foreach ($file in $files.Keys) {
        $commands.Add(('set sc=$system.OBJ.Load("/chronos-native/{0}.cls","ck") if sc''=1 {{ do $system.Status.DisplayError(sc) halt }}' -f $file))
    }
    $commands.Add('write !,"CHRONOS_PIPELINE_OK=Install",!')
} else {
    $method = switch ($Action) {
        'Start' {'Start()'}
        'Stop' {'Stop()'}
        'Status' {'Status(.result)'}
    }
    $commands.Add(('set sc=##class(Chronos.SCO.Weather.PipelineControl).{0} if sc''=1 {{ do $system.Status.DisplayError(sc) halt }}' -f $method))
    if ($Action -eq 'Status') {
        $commands.Add('write !,"CHRONOS_PIPELINE_STATE=",result.%ToJSON(),!')
    }
    $commands.Add(('write !,"CHRONOS_PIPELINE_OK={0}",!' -f $Action))
}
$commands.Add('halt')
$output = @($commands | & $Docker exec -i $container iris session IRIS -U SC 2>&1)
$exitCode = $LASTEXITCODE
$output
if ($exitCode -ne 0 -or $output -cnotcontains "CHRONOS_PIPELINE_OK=$Action") {
    throw "SCO weather pipeline $Action failed. Keep its database and inspect the first SC error above."
}
