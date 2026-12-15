Include %occStatus

/// Install the KPI and compare the actual SCO output against independently calculated totals.
Class Chronos.SCO.Supplier.OrderKpi Extends %RegisteredObject
{
Parameter FeaturedOrder = "cd1e98a5-91d4-4cb4-b521-6c97a390121f";

ClassMethod Verify() As %Status
{
    If ($Namespace'="SC")!($Username'="irisowner")!$Data(%request) {
        Return $$$ERROR($$$GeneralError,"Run the supplier KPI build in the local SCO session")
    }
    New %request,%response
    Try {
        Kill ^ChronosSCOSupplier("overview")
        Set sc=$SYSTEM.DeepSee.BuildCube("ChronosSupplierOrders",0,1)
        $$$ThrowOnError(sc)
        Set stream=##class(%Stream.FileCharacter).%New()
        Set sc=stream.LinkToFile("/tmp/chronos-supplier/native/supplier-on-time.json")
        $$$ThrowOnError(sc)
        Set definition=##class(%DynamicObject).%FromJSON(stream)
        Set %request=##class(%CSP.Request).%New(),%response=##class(%CSP.Response).%New()
        If ##class(SC.Core.API.KPI.KpiApiImpl).GetKpiIdByName(definition.name)<1 {
            Do ##class(SC.Core.API.KPI.KpiApiImpl).CreateKpiDefinition(definition)
        }
        Set result=##class(SC.Core.API.KPI.KpiApiImpl).GetKpiValue(definition.name)
        If '$IsObject(result) Throw ##class(%Exception.General).%New("SUPPLIER_KPI_UNAVAILABLE")
        Set values=result.values
        If '$IsObject(values) Throw ##class(%Exception.General).%New("SUPPLIER_KPI_NO_VALUES")
        Set details=values.%Get(0).details
        If '$IsObject(details) Throw ##class(%Exception.General).%New("SUPPLIER_KPI_NO_COUNTS")
        If (details.rawValue'=1021)!(details.baseValue'=1250) {
            Throw ##class(%Exception.General).%New("SUPPLIER_KPI_TOTALS_DO_NOT_MATCH")
        }
        Write !,"SUPPLIER_SCO_KPI=",result.%ToJSON()
        Set completion="[Population].[H1].[Population].&[Completed]"
        Set onTime="[DeliveryState].[H1].[State].&[OnTime]"
        Set overdue="[DeliveryState].[H1].[State].&[OpenOverdue]"
        Set featured=..Order(..#FeaturedOrder)
        If '$IsObject(featured) Throw ##class(%Exception.General).%New("SUPPLIER_ORDER_NOT_FOUND")
        If (featured.status'="Late")!(featured.daysLate'=6) Throw ##class(%Exception.General).%New("SUPPLIER_ORDER_UNEXPECTED")
        Set overview={},overview.asOf=##class(Chronos.SCO.Panel.Setup).#ScenarioDate
        Set overview.location=##class(Chronos.SCO.Panel.Setup).#Warehouse
        Set overview.cube="ChronosSupplierOrders",overview.kpi=definition.name,overview.suppliers=[]
        Do overview.%Set("onTime",+details.rawValue,"number"),overview.%Set("completed",+details.baseValue,"number")
        Set expected="222/236,131/218,181/204,175/189,114/199,198/204"
        For index=1:1:6 {
            Set supplier="SUP-000"_index,member="[Supplier].[H1].[SupplierId].&["_supplier_"]"
            Set numerator=..Count(member_","_onTime),denominator=..Count(member_","_completion)
            If (numerator_"/"_denominator)'=$Piece(expected,",",index) {
                Throw ##class(%Exception.General).%New("SUPPLIER_CUBE_SLICE_DOES_NOT_MATCH")
            }
            Set supplierRow=##class(%SQL.Statement).%ExecDirect(,"SELECT name AS SupplierName FROM SC_Data.Supplier WHERE uid=?",supplier)
            If 'supplierRow.%Next() Throw ##class(%Exception.General).%New("SUPPLIER_NAME_UNAVAILABLE")
            Set item={},item.id=supplier,item.name=supplierRow.%Get("SupplierName")
            Do item.%Set("onTime",numerator,"number"),item.%Set("completed",denominator,"number")
            Do item.%Set("overdue",..Count(member_","_overdue),"number")
            If supplier=featured.supplierId Set item.featuredOrderId=featured.id
            Do overview.suppliers.%Push(item)
            Write !,"SUPPLIER_SCO_CUBE|",supplier,"|",numerator,"/",denominator
        }
        Set ^ChronosSCOSupplier("overview")=overview.%ToJSON()
    } Catch error {
        Return error.AsStatus()
    }
    Return $$$OK
}

ClassMethod Read() As %DynamicObject
{
    Set snapshot=$Get(^ChronosSCOSupplier("overview"))
    If snapshot="" Throw ##class(%Exception.General).%New("SUPPLIER_SNAPSHOT_UNAVAILABLE")
    Return ##class(%DynamicObject).%FromJSON(snapshot)
}

ClassMethod Order(id As %String) As %DynamicObject
{
    If '##class(Chronos.SCO.Supplier.OrderFact).%ExistsId(id) Return ""
    Set fact=##class(Chronos.SCO.Supplier.OrderFact).%OpenId(id,0,.sc)
    $$$ThrowOnError(sc)
    Set order={},order.id=fact.OrderId,order.supplierId=fact.SupplierId,order.supplier=fact.SupplierName
    Set order.dueOn=fact.DueOn,order.completedOn=fact.CompletedOn,order.status=fact.DeliveryState
    If fact.CompletedOn'="" {
        Set daysLate=$ZDATEH(fact.CompletedOn,3)-$ZDATEH(fact.DueOn,3)
        Do order.%Set("daysLate",$Select(daysLate>0:daysLate,1:0),"number")
    }
    Set order.lines=##class(%DynamicArray).%FromJSON(fact.ReceiptsJson)
    Return order
}

ClassMethod Count(slicer As %String) As %Integer [ Private ]
{
    Set mdx="SELECT [Measures].[OrderCount] ON 0 FROM [ChronosSupplierOrders] WHERE ("_slicer_")"
    Set rows=##class(%DeepSee.ResultSet).%ExecuteDirect(mdx,,.sc)
    $$$ThrowOnError(sc)
    Return +rows.%GetOrdinalValue(1,1)
}
}
