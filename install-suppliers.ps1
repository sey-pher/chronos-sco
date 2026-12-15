[CmdletBinding()]
param([string]$Docker = 'docker')

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lab-common.ps1')
$project = Get-ChronosProject $PSScriptRoot
$container = "$project-sco-1"
$owner = & $Docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}} {{.State.Status}}' $container
if ($LASTEXITCODE -ne 0 -or $owner -cne "$project running") {
    throw 'Start this Chronos SCO laboratory before installing supplier data.'
}

$target = '/tmp/chronos-supplier'
& $Docker exec $container mkdir -p "$target/data" "$target/native"
if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the supplier import directory.' }
$files = @(
    'source-data.json', 'data/suppliers.csv', 'data/purchaseOrders.csv',
    'data/purchaseOrderLines.csv', 'data/supplyShipments.csv', 'data/supplyShipmentLines.csv',
    'native/OrderFact.cls', 'native/OrderCube.cls', 'native/OrderKpi.cls',
    'native/supplier_facts.py', 'native/load_supplier_sco.py', 'native/supplier-on-time.json'
)
foreach ($file in $files) {
    & $Docker cp (Join-Path $PSScriptRoot "supplier/$file") ("${container}:$target/$file")
    if ($LASTEXITCODE -ne 0) { throw "Could not stage supplier input $file." }
    # Make the disposable container copy readable by SCO without changing host permissions.
    & $Docker exec --user 0 $container chmod a+r -- "$target/$file"
    if ($LASTEXITCODE -ne 0) { throw "Could not make staged supplier input readable: $file." }
}

$output = @'
set sc=1 for file="OrderFact.cls","OrderCube.cls","OrderKpi.cls" { if sc=1 { set sc=$system.OBJ.Load("/tmp/chronos-supplier/native/"_file,"ck") } }
if sc'=1 { do $system.Status.DisplayError(sc) halt }
do ##class(%SYS.Python).Shell()
import runpy, sys; sys.dont_write_bytecode = True; _ = runpy.run_path("/tmp/chronos-supplier/native/load_supplier_sco.py")
quit()
set q=##class(%SQL.Statement).%ExecDirect(,"SELECT COUNT(*) AS Total FROM Chronos_SCO_Supplier.OrderFact") if 'q.%Next() { halt }
if q.%Get("Total")'=1510 { write !,"SUPPLIER_IMPORT_NOT_COMPLETE" halt }
set sc=##class(Chronos.SCO.Supplier.OrderKpi).Verify() if sc'=1 { do $system.Status.DisplayError(sc) halt }
write !,"CHRONOS_SUPPLIER_INTEGRATED"
halt
'@ | & $Docker exec -i $container iris session IRIS -U SC
$code = $LASTEXITCODE
$output
if ($code -ne 0 -or $output -cnotcontains 'SUPPLIER_FACTS_OK=1510' -or $output -cnotcontains 'CHRONOS_SUPPLIER_INTEGRATED') {
    throw 'The supplier data or native KPI failed to install. Inspect the output above.'
}
