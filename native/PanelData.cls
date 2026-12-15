Include %occStatus

/// Evaluate the native metrics at build time and serve the verified read-only snapshot.
Class Chronos.SCO.Panel.Data Extends %RegisteredObject
{

ClassMethod Read() As %DynamicObject
{
    Set snapshot=$Get(^ChronosSCOPanel("report"))
    If snapshot="" Throw ##class(%Exception.General).%New("PANEL_SNAPSHOT_UNAVAILABLE")
    Return ##class(%DynamicObject).%FromJSON(snapshot)
}

/// The native MDX engine writes a query cache even for read requests.
ClassMethod Evaluate() As %DynamicObject
{
    Set snapshot=##class(Chronos.SCO.Panel.Setup).#ScenarioDate
    Set warehouse=##class(Chronos.SCO.Panel.Setup).#Warehouse
    Set cutoff=$ZDATE($ZDATEH(snapshot,3)+##class(Chronos.SCO.Panel.Setup).#BufferDays,3)
    Set cube="ChronosExpiryLots",kpi="ChronosExpiryRisk",product="PART004"
    Set productMember="[Product].[H1].[SKU].&[PART004]"
    Do ..ByExpiry("",.totals),..ByExpiry(productMember,.productTotals)
    Set population=..Count("[Population].[H1].[Population].&[LiveStock]")
    Set result=##class(SC.Core.API.KPI.KpiApiImpl).GetKpiValue(kpi)
    If '$IsObject(result) Throw ##class(%Exception.General).%New("KPI_UNAVAILABLE")
    Set values=result.values
    If '$IsObject(values) Throw ##class(%Exception.General).%New("KPI_VALUES_UNAVAILABLE")
    If values.%Size()'=1 Throw ##class(%Exception.General).%New("KPI_VALUES_UNEXPECTED")
    Set entry=values.%Get(0),details=entry.details
    If '$IsObject(details) Throw ##class(%Exception.General).%New("KPI_COUNTS_UNAVAILABLE")
    If (details.rawValue'=totals("WithinBuffer"))!(details.baseValue'=population) {
        Throw ##class(%Exception.General).%New("KPI_CUBE_MISMATCH")
    }
    If population'=(totals("WithinBuffer")+totals("Eligible")) {
        Throw ##class(%Exception.General).%New("CUBE_POPULATION_MISMATCH")
    }
    Set metrics={},detail={}
    Do metrics.%Set("insideBuffer",+details.rawValue,"number"),metrics.%Set("population",+details.baseValue,"number")
    Do metrics.%Set("expired",totals("Expired"),"number"),metrics.%Set("eligible",totals("Eligible"),"number")
    Do metrics.%Set("noStock",totals("NoStock"),"number"),metrics.%Set("unknown",totals("Unknown"),"number")
    If population {
        Set percent=100*details.rawValue/details.baseValue
        If entry.value'=($Justify(percent,0,0)) Throw ##class(%Exception.General).%New("KPI_PERCENT_MISMATCH")
        Do metrics.%Set("percent",percent,"number"),metrics.%Set("scoRoundedPercent",+entry.value,"number")
    } Else {
        Do metrics.%Set("percent","","null"),metrics.%Set("scoRoundedPercent","","null")
    }
    Set detail.product=product
    Do detail.%Set("expired",productTotals("Expired"),"number")
    Do detail.%Set("insideBuffer",productTotals("WithinBuffer"),"number")
    Do detail.%Set("eligible",productTotals("Eligible"),"number")
    Set output={},output.metrics=metrics,output.detail=detail
    Set output.scenarioDate=snapshot,output.cutoff=cutoff,output.location=warehouse,output.cube=cube,output.kpi=kpi
    Return output
}

ClassMethod ByExpiry(slicer As %String, Output counts As %Integer) [ Private ]
{
    For bucket="Eligible","Expired","NoStock","WithinBuffer","Unknown" {
        Set member="[ExpiryStatus].[H1].[Status].&["_bucket_"]"
        If slicer'="" Set member=member_","_slicer
        Set counts(bucket)=..Count(member)
    }
}

ClassMethod Count(slicer As %String) As %Integer [ Private ]
{
    Set mdx="SELECT [Measures].[LotCount] ON 0 FROM [ChronosExpiryLots] WHERE ("_slicer_")"
    Set rows=##class(%DeepSee.ResultSet).%ExecuteDirect(mdx,,.sc)
    $$$ThrowOnError(sc)
    Return +rows.%GetOrdinalValue(1,1)
}
}
