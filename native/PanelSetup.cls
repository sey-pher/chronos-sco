Include %occStatus

/// Local administrator-only build. The HTTP application has no write route.
Class Chronos.SCO.Panel.Setup Extends %RegisteredObject
{
Parameter ScenarioDate = "2026-12-11";
Parameter Warehouse = "LOC-WARE-001";
Parameter BufferDays = 21;

ClassMethod Build(Output stage As %String) As %Status
{
    Set stage="preflight",transaction=0
    If ($Namespace'="SC")!($Username'="irisowner")!$Data(%request)!$TLevel {
        Return $$$ERROR($$$GeneralError,"Run the panel build in the local SC installation session")
    }
    Try {
        Kill ^ChronosSCOPanel("report")
        Set stage="snapshot"
        Set stmt=##class(%SQL.Statement).%New(1)
        Set sc=stmt.%Prepare("SELECT uid AS UID, productId AS SKU, quantity AS Quantity, CAST(expirationDate AS DATE) AS Expiry FROM SC_Data.ProductInventory WHERE siteLocationId=?",1)
        $$$ThrowOnError(sc)
        Set rows=stmt.%Execute(..#Warehouse),scenario=$ZDATEH(..#ScenarioDate,3),cutoff=scenario+..#BufferDays
        TSTART
        Set transaction=1
        Set result=##class(%SQL.Statement).%ExecDirect(,"DELETE FROM Chronos_SCO_Panel.LotFact")
        If result.%SQLCODE<0 Throw ##class(%Exception.General).%New("SNAPSHOT_RESET_FAILED")
        Set count=0
        While rows.%Next() {
            Set fact=##class(Chronos.SCO.Panel.LotFact).%New()
            Set fact.LotId=rows.UID,fact.ProductId=rows.SKU,fact.SiteId=..#Warehouse
            Set fact.Bucket="NoStock",fact.Population="Other"
            If rows.Quantity>0 {
                If rows.Expiry="" {
                    Set fact.Bucket="Unknown"
                } Else {
                    Set expiry=$ZDATEH(rows.Expiry,3)
                    If expiry<scenario {
                        Set fact.Bucket="Expired"
                    } Else {
                        Set fact.Population="LiveStock"
                        Set fact.Bucket=$Select(expiry'>cutoff:"WithinBuffer",1:"Eligible")
                    }
                }
            }
            Set sc=fact.%Save()
            $$$ThrowOnError(sc)
            Set count=count+1
        }
        If rows.%SQLCODE<0 Throw ##class(%Exception.General).%New("SNAPSHOT_READ_FAILED")
        TCOMMIT
        Set transaction=0
        Write !,"CHRONOS_PANEL_FACTS=",count
        Set stage="cube"
        Set sc=$SYSTEM.DeepSee.BuildCube("ChronosExpiryLots",0,1)
        $$$ThrowOnError(sc)
        Set stage="ready"
    } Catch error {
        If transaction TROLLBACK
        Return error.AsStatus()
    }
    Return $$$OK
}

ClassMethod RegisterKpi() As %Status
{
    If ($Namespace'="SC")!($Username'="irisowner")!$Data(%request) {
        Return $$$ERROR($$$GeneralError,"Register the KPI in the local SC installation session")
    }
    New %request,%response
    Try {
        Set stream=##class(%Stream.FileCharacter).%New()
        Set sc=stream.LinkToFile("/chronos-native/expiry-risk.json")
        $$$ThrowOnError(sc)
        Set definition=##class(%DynamicObject).%FromJSON(stream)
        Set %request=##class(%CSP.Request).%New(),%response=##class(%CSP.Response).%New()
        // This SCO build returns -1 when a KPI name has not been registered.
        If ##class(SC.Core.API.KPI.KpiApiImpl).GetKpiIdByName(definition.name)<1 {
            Do ##class(SC.Core.API.KPI.KpiApiImpl).CreateKpiDefinition(definition)
        }
        Set report=##class(Chronos.SCO.Panel.Data).Evaluate()
        Set ^ChronosSCOPanel("report")=report.%ToJSON()
        Write !,"CHRONOS_PANEL_KPI=",report.metrics.insideBuffer,"/",report.metrics.population
    } Catch error {
        Return error.AsStatus()
    }
    Return $$$OK
}
}
