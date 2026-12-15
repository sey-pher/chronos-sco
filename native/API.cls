Include %occStatus

/// Authenticated, read-only lookup over the SCO inventory in namespace SC.
Class Chronos.SCO.NativeAPI Extends %CSP.REST
{
Parameter UseSession = 0;
Parameter HandleCorsRequest = 0;
Parameter DemoDate = "2026-12-11";
Parameter Warehouse = "LOC-WARE-001";
Parameter BufferDays = 21;

XData UrlMap
{
<Routes>
  <Route Url="/next-lot/:product" Method="GET" Call="NextLot" />
  <Route Url="/dashboard" Method="GET" Call="Dashboard" />
  <Route Url="/assistant-intent" Method="POST" Call="AssistantIntent" />
  <Route Url="/dashboard-data" Method="GET" Call="DashboardData" />
  <Route Url="/supplier-performance" Method="GET" Call="SupplierPerformance" />
  <Route Url="/purchase-orders/:orderId" Method="GET" Call="PurchaseOrder" />
  <Route Url="/humidity-status" Method="GET" Call="HumidityStatus" />
  <Route Url="/preparation-plan" Method="GET" Call="PreparationPlan" />
  <Route Url="/dispatch-receipt/:rule" Method="GET" Call="DispatchReceipt" />
  <Route Url="/resilience-preview" Method="GET" Call="ResiliencePreview" />
  <Route Url="/rescue-preview" Method="GET" Call="RescuePreview" />
  <Route Url="/" Method="GET" Call="Index" />
  <Route Url="/:asset" Method="GET" Call="Asset" />
</Routes>
}

ClassMethod NextLot(product As %String) As %Status
{
    Set recorded=%request.Get("recorded","0")
    If (%request.Count("recorded")>1)!((recorded'="0")&(recorded'="1")) {
        Return ..Reply({"error":"Use one recorded flag (0 or 1)."},"400 Bad Request")
    }
    If (%request.Count("location")>1)!(%request.Count("date")>1) {
        Return ..Reply({"error":"Use one location and one scenario date."},"400 Bad Request")
    }
    Set location=%request.Get("location",..#Warehouse),scenario=%request.Get("date",..#DemoDate)
    If ('..ValidId(product))!('..ValidId(location)) {
        Return ..Reply({"error":"Enter a valid product and location ID."},"400 Bad Request")
    }
    If scenario'?4N1"-"2N1"-"2N {
        Return ..Reply({"error":"Use a valid scenario date in YYYY-MM-DD format."},"400 Bad Request")
    }
    Try {
        Set day=$ZDATEH(scenario,3),cutoff=$ZDATE(day+..#BufferDays,3),first=$ZDATE(day+..#BufferDays+1,3)
        If ($ZDATE(day,3)'=scenario)!($Length(first)'=10) Throw ##class(%Exception.General).%New("INVALID_DATE")
    } Catch error {
        Return ..Reply({"error":"Use a valid scenario date in YYYY-MM-DD format."},"400 Bad Request")
    }

    Set body={"source":"SCO native inventory","lot":null}
    // Host the policy in IRIS and compare against the native stored UTC timestamp.
    // The SCO REST timestamp range omitted the first eligible day in the official case.
    Try {
        Set stmt=##class(%SQL.Statement).%New(1)
        Set sql="SELECT TOP 1 uid AS LotId, productId AS ProductKey, siteLocationId AS LocationKey, "
        Set sql=sql_"quantity AS LotQuantity, quantityUom AS LotUnit, expirationDate AS LotExpiry "
        Set sql=sql_"FROM SC_Data.ProductInventory "
        Set sql=sql_"WHERE UPPER(productId)=? AND UPPER(siteLocationId)=? "
        Set sql=sql_"AND quantity BETWEEN 1 AND 9007199254740991 AND quantity=FLOOR(quantity) AND UPPER(quantityUom)='EACH' "
        Set sql=sql_"AND expirationDate>=CAST(? AS DATE) ORDER BY expirationDate,uid"
        Set sc=stmt.%Prepare(sql,1)
        $$$ThrowOnError(sc)
        Set rows=stmt.%Execute($ZCONVERT(product,"U"),$ZCONVERT(location,"U"),first)
        If rows.%Next() {
            Set lot={}
            Set lot.id=rows.LotId,lot.unit=rows.LotUnit
            Do lot.%Set("quantity",+rows.LotQuantity,"number")
            Set lot.expiresAt=$Replace(rows.LotExpiry," ","T")_"+00:00"
            Set body.lot=lot,product=rows.ProductKey,location=rows.LocationKey
        }
        If rows.%SQLCODE<0 Throw ##class(%Exception.General).%New("INVENTORY_QUERY_FAILED")
        // Optional snapshot for the same product and warehouse. Never sum
        // unlike units or turn missing observations into a zero balance.
        If recorded {
            Set totals=##class(%SQL.Statement).%New(1)
            Set query="SELECT COUNT(*) AS RowCountAll, SUM(quantity) AS QtyAll, "
            Set query=query_"SUM(CASE WHEN UPPER(quantityUom)='EACH' AND quantity BETWEEN 0 AND 9007199254740991 AND quantity=FLOOR(quantity) THEN 1 ELSE 0 END) AS RowCountValid "
            Set query=query_"FROM SC_Data.ProductInventory WHERE UPPER(productId)=? AND UPPER(siteLocationId)=?"
            Set sc=totals.%Prepare(query,1)
            $$$ThrowOnError(sc)
            Set values=totals.%Execute($ZCONVERT(product,"U"),$ZCONVERT(location,"U"))
            If 'values.%Next() Throw ##class(%Exception.General).%New("INVENTORY_TOTAL_FAILED")
            If (values.RowCountAll>0),(values.RowCountAll=values.RowCountValid),(values.QtyAll<=9007199254740991) {
                Set snapshot={"unit":"Each"}
                Do snapshot.%Set("records",+values.RowCountAll,"number")
                Do snapshot.%Set("units",+values.QtyAll,"number")
                Set body.recorded=snapshot
            }
        }
        Set body.product=product,body.location=location,body.scenarioDate=scenario,body.excludeThrough=cutoff
        Do body.%Set("bufferDays",..#BufferDays,"number")
    } Catch error {
        Return ..Reply({"error":"IRIS could not read the SCO inventory. Check the reader's access."},"503 Service Unavailable")
    }
    Return ..Reply(body)
}

ClassMethod ValidId(value As %String) As %Boolean [ Private ]
{
    If ($Length(value)<1)!($Length(value)>64) Return 0
    Set match=##class(%Regex.Matcher).%New("\A[A-Za-z0-9_-]+\z"),match.Text=value
    Return match.Locate()
}

ClassMethod Index() As %Status
{
    Return ..Asset("index.html")
}

ClassMethod Dashboard() As %Status
{
    Return ..Asset("dashboard.html")
}

/// A read-only interpretation request within the existing authenticated resource.
ClassMethod AssistantIntent() As %Status
{
    If ($Username="UnknownUser")||('$System.Security.Check("ChronosScoPanelAccess","USE")) {
        Return ..Reply({"error":"Reader access required."},"403 Forbidden")
    }
    If ($ZConvert($Piece(%request.ContentType,";",1),"L")'="application/json") {
        Return ..Reply({"error":"JSON required."},"415 Unsupported Media Type")
    }
    // The local Web Gateway enforces the browser-only header and Fetch Metadata.
    // The REST application also requires JSON, its original reader resource and no CORS.
    Set result={"choice":null}
    Try {
        Set stream=%request.Content
        If '$IsObject(stream) Return ..Reply(result,"400 Bad Request")
        Set limit=1025,raw=stream.Read(.limit,.sc)
        $$$ThrowOnError(sc)
        If ($Length(raw)>1024)||('stream.AtEnd) Return ..Reply(result,"413 Payload Too Large")
        Set choice=..DeskChoice(raw)
        If choice'="" Set result.choice=choice
    } Catch error {
        Set result={"choice":null}
    }
    Return ..Reply(result)
}

ClassMethod DeskChoice(raw As %String) As %String [ Language = python, Private ]
{
    import sys
    if "/chronos-sam" not in sys.path:
        sys.path.insert(0, "/chronos-sam")
    from desk_bridge import resolve
    return resolve(raw) or ""
}

ClassMethod DashboardData() As %Status
{
    Try {
        Set report=##class(Chronos.SCO.Panel.Data).Read()
    } Catch error {
        Return ..Reply({"error":"SCO could not read and reconcile the inventory cube and the Business KPI."},"503 Service Unavailable")
    }
    Return ..Reply(report)
}

ClassMethod SupplierPerformance() As %Status
{
    Try {
        Set result=##class(Chronos.SCO.Supplier.OrderKpi).Read()
    } Catch error {
        Return ..Reply({"error":"The supplier KPI snapshot is unavailable."},"503 Service Unavailable")
    }
    Return ..Reply(result)
}

ClassMethod HumidityStatus() As %Status
{
    Try {
        Set result=##class(Chronos.SCO.Weather.Humidity).Read()
    } Catch error {
        Return ..Reply({"error":"The humidity status or native issue is unavailable."},"503 Service Unavailable")
    }
    Return ..Reply(result)
}

ClassMethod PreparationPlan() As %Status
{
    Set policy=%request.Get("priority","deadline")
    If (%request.Count("priority")>1)!((policy'="deadline")&&(policy'="arrival")&&(policy'="protected")) {
        Return ..Reply({"error":"Choose requested ship date, order arrival or protect urgent orders."},"400 Bad Request")
    }
    Set orderId=%request.Get("order","")
    If (%request.Count("order")>1)!((orderId'="")&&('..ValidId(orderId))) {
        Return ..Reply({"error":"Invalid preparation order ID."},"400 Bad Request")
    }
    Try {
        Set body=##class(Chronos.SCO.SamPlan).Read(policy,orderId)
        If body="" Throw ##class(%Exception.General).%New("PLAN_RESPONSE_EMPTY")
    } Catch error {
        Return ..Reply({"error":"Could not calculate the preparation plan from SCO inventory and the demand snapshot."},"503 Service Unavailable")
    }
    If body="null" Return ..Reply({"error":"Order is outside the preparation horizon."},"404 Not Found")
    Do ..Headers("application/json","200 OK")
    Write body
    Return $$$OK
}

ClassMethod ResiliencePreview() As %Status
{
    Try {
        Set body=##class(Chronos.SCO.SamPlan).Resilience()
        If body="" Throw ##class(%Exception.General).%New("RESILIENCE_RESPONSE_EMPTY")
    } Catch error {
        Return ..Reply({"error":"Could not evaluate the current inventory and pinned demand."},"503 Service Unavailable")
    }
    Do ..Headers("application/json","200 OK")
    Write body
    Return $$$OK
}

ClassMethod RescuePreview() As %Status
{
    Set scenario=%request.Get("case","")
    If (%request.Count("case")'=1)!((scenario'="no-impact")&&(scenario'="critical")&&(scenario'="severe")) {
        Return ..Reply({"error":"Choose a listed rescue scenario."},"400 Bad Request")
    }
    Try {
        Set body=##class(Chronos.SCO.SamPlan).Rescue(scenario)
        If body="" Throw ##class(%Exception.General).%New("RESCUE_RESPONSE_EMPTY")
    } Catch error {
        Return ..Reply({"error":"The rescue comparison could not read SCO inventory."},"503 Service Unavailable")
    }
    If body="null" Return ..Reply({"error":"The scenario lot is not available in the current inventory."},"409 Conflict")
    Do ..Headers("application/json","200 OK")
    Write body
    Return $$$OK
}

ClassMethod PurchaseOrder(orderId As %String) As %Status
{
    If '..ValidId(orderId) Return ..Reply({"error":"Invalid purchase order ID."},"400 Bad Request")
    Try {
        Set overview=##class(Chronos.SCO.Supplier.OrderKpi).Read()
        Set order=##class(Chronos.SCO.Supplier.OrderKpi).Order(orderId)
        If '$IsObject(order) Return ..Reply({"error":"Purchase order not found."},"404 Not Found")
        Set order.asOf=overview.asOf,order.location=overview.location
    } Catch error {
        Return ..Reply({"error":"Purchase order details are unavailable."},"503 Service Unavailable")
    }
    Return ..Reply(order)
}

/// Fixed, independently reproducible case exhibit. No stock or reservation writes.
ClassMethod DispatchReceipt(rule As %String) As %Status
{
    If (rule'="strict")&&(rule'="inclusive") Return ..Reply({"error":"Unknown shelf-life rule."},"404 Not Found")
    Try {
        If '##class(Chronos.SCO.SamPlan).DispatchStockMatches(rule) Return ..Reply({"error":"Current warehouse stock differs from this replay."},"409 Conflict")
        Set stream=##class(%Stream.FileBinary).%New()
        Set sc=stream.LinkToFile("/chronos-web/dispatch/"_rule_".json")
        $$$ThrowOnError(sc)
        If (stream.Size<1)!(stream.Size>2000000) Throw ##class(%Exception.General).%New("RECEIPT_SIZE")
    } Catch error {
        Return ..Reply({"error":"Dispatch receipt unavailable."},"503 Service Unavailable")
    }
    Do ..Headers("application/json","200 OK")
    Do %response.SetHeader("X-Chronos-Inventory","matched-sco")
    Return stream.OutputToDevice()
}

ClassMethod Asset(name As %String) As %Status
{
    Set mime=$Case(name,"index.html":"text/html","dashboard.html":"text/html","screen.css":"text/css","sco.css":"text/css",
             "panel.css":"text/css","sco.js":"text/javascript","panel.js":"text/javascript","sam.js":"text/javascript","rescue.html":"text/html","rescue.css":"text/css","rescue.js":"text/javascript",
             "resilience.html":"text/html","resilience.js":"text/javascript","resilience.css":"text/css",
             "dispatch.html":"text/html","dispatch.js":"text/javascript","dispatch-index.json":"application/json","call-windows.json":"application/json","call-desk.js":"text/javascript",
             "desk-language.js":"text/javascript","desk-language.json":"application/json","desk-ui.js":"text/javascript","desk-scope.js":"text/javascript","sco-assistant.js":"text/javascript","desk.css":"text/css",:"")
    If mime="" Return ..Reply({"error":"Route not found."},"404 Not Found")
    // Keep the larger allowance specific to scripts in the existing route list.
    Set maxChars=$Select(mime="text/javascript":131072,1:65536)
    Try {
        Set stream=##class(%Stream.FileCharacter).%New(),stream.TranslateTable="UTF8",body=""
        Set sc=stream.LinkToFile("/chronos-web/"_name)
        $$$ThrowOnError(sc)
        While 'stream.AtEnd {
            Set size=16384,chunk=stream.Read(.size,.sc)
            $$$ThrowOnError(sc)
            If (chunk="")&&'stream.AtEnd Throw ##class(%Exception.General).%New("ASSET_READ_STALLED")
            If ($Length(body)+$Length(chunk))>maxChars Throw ##class(%Exception.General).%New("ASSET_TOO_LARGE")
            Set body=body_chunk
        }
        If body="" Throw ##class(%Exception.General).%New("ASSET_EMPTY")
    } Catch error {
        Return ..Reply({"error":"The Chronos screen is unavailable."},"503 Service Unavailable")
    }
    Do ..Headers(mime,"200 OK")
    Write body
    Return $$$OK
}

ClassMethod Reply(body As %DynamicObject, status As %String = "200 OK") As %Status [ Private ]
{
    Do ..Headers("application/json",status)
    Write body.%ToJSON()
    Return $$$OK
}

ClassMethod Headers(mime As %String, status As %String) [ Private ]
{
    Set %response.Status=status,%response.ContentType=mime,%response.CharSet="utf-8"
    Do %response.SetHeader("Cache-Control","no-store")
    Do %response.SetHeader("X-Content-Type-Options","nosniff")
    Do %response.SetHeader("Referrer-Policy","no-referrer")
    Do %response.SetHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
}
}
