#Requires -Version 7.2

[CmdletBinding()]
param(
    [string]$Docker = 'docker',
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
. (Join-Path $PSScriptRoot 'lab-common.ps1')
$project = Get-ChronosProject $PSScriptRoot
$runtime = Join-Path $PSScriptRoot 'runtime'
$compose = @('compose', '-p', $project, '-f', (Join-Path $PSScriptRoot 'compose.yaml'))
$withProvider = $env:CHRONOS_OPENAI_MOUNTS -ceq '1'
if ($withProvider) {
    $compose += @('-f', (Join-Path $PSScriptRoot 'compose.openai.yaml'))
}

$container = "$project-sco-1"
$samArchive = Join-Path $PSScriptRoot 'sam/crunchco.zip'
if (-not $CheckOnly -and (Get-FileHash -LiteralPath $samArchive -Algorithm SHA256).Hash -cne
    '36657D58D86CD95166150C0905442B82E1A96B2D7FD08829808AF354BF6921C2') {
    throw 'The staged CrunchCo demand snapshot did not match its SHA-256.'
}

$previous = & $Docker ps -a -q --filter "label=com.docker.compose.project=$project"
if ($LASTEXITCODE -ne 0 -or $previous) {
    throw "A clean installation requires a fresh laboratory. Check Docker and any existing $project resources."
}

$scaffold = @{
    'iris-data' = @()
    'webgateway' = @('CSP.ini', 'CSP.conf')
}
if (Test-Path -LiteralPath $runtime) {
    # Only retry when an earlier attempt left empty data and unchanged shipped configuration.
    $root = Get-Item -LiteralPath $runtime -Force
    $diagnose = 'Installation data already exists. Keep this folder and terminal output for diagnosis. After a verified Stop, retry step 1 in another empty directory on this engine.'
    if (-not $root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw $diagnose
    }
    $runtimeMode = & stat -c '%a' -- $runtime
    if ($LASTEXITCODE -ne 0 -or $runtimeMode -cne '700') {
        throw 'The existing runtime directory must have mode 0700. Keep it for diagnosis.'
    }
    foreach ($dir in Get-ChildItem -LiteralPath $runtime -Force) {
        if (-not $dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            -not $scaffold.ContainsKey($dir.Name)) {
            throw $diagnose
        }
        foreach ($file in Get-ChildItem -LiteralPath $dir.FullName -Force) {
            if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
                $file.Name -cnotin $scaffold[$dir.Name] -or
                (Get-FileHash -LiteralPath $file.FullName).Hash -cne
                    (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot "webgateway/$($file.Name)")).Hash) {
                throw $diagnose
            }
        }
    }
}

$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 53181)
try { $listener.Start() }
catch { throw 'Port 53181 is in use. Free the port before starting the Chronos lab.' }
finally { $listener.Stop() }
if ($CheckOnly) {
    $dataPath = Join-Path $runtime 'iris-data'
    $needsOwner = $true
    if (Test-Path -LiteralPath $dataPath) {
        $currentOwner = & stat -c '%u:%g' -- $dataPath
        if ($LASTEXITCODE -ne 0) { throw 'Cannot check SCO data ownership.' }
        $needsOwner = $currentOwner -cne '51773:51773'
    }
    if ($needsOwner) {
        Write-Output 'Start may require Linux sudo for the empty data directory. Without sudo, use the administrator option in step 2 before Start.'
        if (-not (Get-Command sudo -CommandType Application -ErrorAction SilentlyContinue)) {
            Write-Warning 'sudo unavailable. Complete the administrator option in step 2 before Start.'
        }
    }
    Write-Output 'CHRONOS_PREREQUISITES_OK'
    return
}

if (-not (Test-Path -LiteralPath $runtime)) {
    & install -d -m 0700 -- $runtime
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the private runtime directory.' }
}
foreach ($name in $scaffold.Keys) {
    $path = Join-Path $runtime $name
    if (-not (Test-Path -LiteralPath $path -PathType Container)) {
        & install -d -m 0755 -- $path
        if ($LASTEXITCODE -ne 0) { throw "Could not create the $name directory." }
    }
}
$irisData = Join-Path $runtime 'iris-data'
$dataDirectory = Get-Item -LiteralPath $irisData -Force
if (-not $dataDirectory.PSIsContainer -or ($dataDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'The SCO data path must be a real directory inside this installation.'
}
$owner = & stat -c '%u:%g' -- $irisData
if ($LASTEXITCODE -ne 0) { throw 'Could not identify the owner of the SCO data directory.' }
if ($owner -cne '51773:51773') {
    if (-not (Get-Command sudo -CommandType Application -ErrorAction SilentlyContinue)) {
        throw 'sudo is unavailable. Ask the administrator to set ownership of the empty runtime/iris-data directory as described in README step 2. Run Check again as the original operator.'
    }
    Write-Host 'The next prompt, if shown, is for your Linux sudo password, NOT ScoReader. It sets ownership of the empty SCO folder only.'
    & sudo -- chown --no-dereference '51773:51773' $irisData
    if ($LASTEXITCODE -ne 0) { throw 'Could not set SCO data ownership. Check sudo for this directory and retry.' }
    $owner = & stat -c '%u:%g' -- $irisData
    if ($LASTEXITCODE -ne 0 -or $owner -cne '51773:51773') {
        throw 'Could not verify the ownership required by SCO.'
    }
}
foreach ($name in $scaffold['webgateway']) {
    $path = Join-Path $runtime "webgateway/$name"
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot "webgateway/$name") -Destination $path
    }
}

try {
    Write-Output 'Starting SCO and Web Gateway.'
    & $Docker @compose up --detach --no-build --pull never
    if ($LASTEXITCODE -ne 0) {
        throw 'Could not start SCO and Web Gateway. Check the pinned images and Docker default bridge on this host.'
    }
    $deadline = [DateTime]::UtcNow.AddMinutes(5)
    do {
        $states = @(& $Docker inspect --format '{{.State.Status}} {{.State.Health.Status}}' $container "$project-webgateway-1")
        if ($LASTEXITCODE -ne 0 -or ($states -match '^exited')) { throw 'SCO or Web Gateway stopped during startup.' }
        if (($states -match '^running healthy$').Count -eq 2) { break }
        if ([DateTime]::UtcNow -gt $deadline) { throw 'SCO startup timed out. Inspect the two laboratory services.' }
        Start-Sleep -Seconds 2
    } while ($true)

    # Use the importer from the feasibility run so the source, row count and
    # readback checks are identical. All database writes go to the new lab.
    $fixturePath = '/tmp/chronos-sco-20261127'
    & $Docker exec $container mkdir -p $fixturePath
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the import directory.' }
    foreach ($file in @('case.json', 'import_sco.py', 'data/products.csv', 'data/locations.csv', 'data/productInventory.csv')) {
        & $Docker cp (Join-Path $PSScriptRoot $file) ('{0}:{1}/' -f $container, $fixturePath)
        if ($LASTEXITCODE -ne 0) { throw "Could not stage $file in SCO." }
        # docker cp preserves restrictive modes from the host; only the disposable container copy is changed.
        $stagedFile = "$fixturePath/$(Split-Path -Leaf $file)"
        & $Docker exec --user 0 $container chmod a+r -- $stagedFile
        if ($LASTEXITCODE -ne 0) { throw "Could not make staged inventory input readable: $file." }
    }
    $import = @'
do ##class(%SYS.Python).Shell()
exec(compile(open("/tmp/chronos-sco-20261127/import_sco.py").read(), "import_sco.py", "exec"))
quit()
halt
'@ | & $Docker exec -i $container iris session IRIS -U SC
    $import
    if ($LASTEXITCODE -ne 0 -or -not ($import -match '^SCO_IMPORT_OK ')) {
        throw 'The official dataset did not pass the SCO import checks.'
    }
    $compile = @(
        'set sc=1 for file="LotFact.cls","LotCube.cls","PanelSetup.cls","PanelData.cls","DashboardItems.cls" { if sc=1 { set sc=$system.OBJ.Load("/chronos-native/"_file,"ck") } }',
        'if sc''=1 { do $system.Status.DisplayError(sc) halt }',
        'set sc=##class(Chronos.SCO.Panel.Setup).Build(.stage) if sc''=1 { do $system.Status.DisplayError(sc) halt }',
        'set sc=##class(Chronos.SCO.Panel.Setup).RegisterKpi() if sc''=1 { do $system.Status.DisplayError(sc) halt }',
        'set dash=##class(%DeepSee.UserLibrary.Utils).%OpenFolderItem("Chronos/Inventory.dashboard",.sc) if sc''=1 { do $system.Status.DisplayError(sc) halt }',
        'if dash.widgets.Count()=2 { write !,"CHRONOS_PANEL_DASHBOARD=2" }',
        'write !,"CHRONOS_NATIVE_COMPILED"',
        'halt'
    ) | & $Docker exec -i $container iris session IRIS -U SC
    $compile
    if ($LASTEXITCODE -ne 0 -or -not ($compile -match '^CHRONOS_NATIVE_COMPILED$') -or
        -not ($compile -match '^CHRONOS_PANEL_KPI=54/111$') -or
        -not ($compile -match '^CHRONOS_PANEL_DASHBOARD=2$')) {
        throw 'The Chronos API, cube, or Business KPI did not pass installation. Inspect the results above.'
    }
    Invoke-ChronosStep 'install-suppliers.ps1' @{Docker=$Docker} '^CHRONOS_SUPPLIER_INTEGRATED$'
    Invoke-ChronosStep 'install-humidity.ps1' @{Docker=$Docker} '^CHRONOS_HUMIDITY_INSTALLED$'
    Invoke-ChronosStep 'weather-pipeline.ps1' @{Docker=$Docker; Action='Install'} '^CHRONOS_PIPELINE_OK=Install$'
    Write-Output 'The Chronos dashboard and SCO components are installed.'
} catch {
    & $Docker @compose stop -t 20
    throw
}


