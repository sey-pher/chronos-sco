Include %occStatus

/// Local weather ingestion. Browser routes can only read the published snapshot.
Class Chronos.SCO.Weather.Humidity Extends %RegisteredObject
{
Parameter Warehouse = "LOC-WARE-001";
Parameter Station = "KMDT";
Parameter Threshold = 80;
Parameter Kpi = "ChronosOutdoorHumidity";

ClassMethod Ingest(body As %String, Output result As %DynamicObject) As %Status
{
    If ($Namespace'="SC")!($Username'="irisowner")!$Data(%request)!$TLevel {
        Return $$$ERROR($$$GeneralError,"Run weather ingestion in the local SCO operator session")
    }
    Lock +^ChronosHumidity("refresh"):5
    If '$Test Return $$$ERROR($$$GeneralError,"Weather ingestion is busy")
    Try {
        Set incoming=##class(%DynamicObject).%FromJSON(body)
        Do ..Validate(incoming,.at,.rh,.mode,.source)
        Set previous=$Get(^ChronosHumidity("latest",mode))
        Set duplicate=0
        If previous'="" {
            Set priorTime=$List(previous,1)
            If priorTime]at Throw ##class(%Exception.General).%New("OUT_OF_ORDER_OBSERVATION")
            If priorTime=at {
                If (rh'=$List(previous,2))!(source'=$List(previous,3)) {
                    Throw ##class(%Exception.General).%New("CHANGING_OBSERVATION")
                }
                Set duplicate=1
            }
        }
        Set issueRow="",opened=0
        TSTART
        If ..IsHigh(rh) {
            If previous'="" Set issueRow=$List(previous,4)
            If issueRow="" {
                Set issueRow=..OpenIssue(mode,at,rh,source)
                Set opened=1
            }
        }
        Set fact=##class(Chronos.SCO.Weather.HumidityFact).%OpenId("Current")
        If '$IsObject(fact) {
            Set fact=##class(Chronos.SCO.Weather.HumidityFact).%New(),fact.Slot="Current"
        }
        Set fact.RelativeHumidity=+$Justify(rh,0,4)
        $$$ThrowOnError(fact.%Save())
        Set ^ChronosHumidity("latest",mode)=$ListBuild(at,rh,source,issueRow)
        Kill ^ChronosHumidity("report")
        TCOMMIT
        $$$ThrowOnError(..Publish(mode,at,rh,source,issueRow,.result))
        Set result.action=$Select(opened:"created",duplicate:"duplicate",issueRow'="":"retained",1:"below-threshold")
        Set result.issueCount=..CountIssues(mode)
        Set sc=$$$OK
    } Catch error {
        If $TLevel TROLLBACK
        Set sc=error.AsStatus()
    }
    Lock -^ChronosHumidity("refresh")
    Return sc
}

ClassMethod Validate(row As %DynamicObject, Output at As %String, Output rh As %Numeric, Output mode As %String, Output source As %String) [ Private ]
{
    If '$IsObject(row) Throw ##class(%Exception.General).%New("BAD_OBSERVATION")
    Set at=row.observedAt,rh=row.relativeHumidity,mode=row.mode,source=row.source
    If (row.station'=..#Station)!((mode'="live")&&(mode'="replay")) {
        Throw ##class(%Exception.General).%New("UNRECOGNIZED_WEATHER_SOURCE")
    }
    If (row.%GetTypeOf("relativeHumidity")'="number")!(rh<0)!(rh>100) {
        Throw ##class(%Exception.General).%New("BAD_HUMIDITY")
    }
    If at'?4N1"-"2N1"-"2N1"T"2N1":"2N1":"2N1"Z" {
        Throw ##class(%Exception.General).%New("INVALID_OBSERVATION_TIME")
    }
    Set actual=$ZDATETIMEH($Replace($Extract(at,1,19),"T"," "),3)
    If $ZDATETIME(actual,3)'=$Replace($Extract(at,1,19),"T"," ") {
        Throw ##class(%Exception.General).%New("INVALID_OBSERVATION_TIME")
    }
    Set expected="https://api.weather.gov/stations/KMDT/observations/"_$Extract(at,1,19)_"+00:00"
    If source'=expected Throw ##class(%Exception.General).%New("INVALID_OBSERVATION_URL")
    If (mode="live")&&'..IsFresh(at) {
        Throw ##class(%Exception.General).%New("STALE_WEATHER_OBSERVATION")
    }
}

ClassMethod IsHigh(relativeHumidity As %Numeric) As %Boolean
{
    Return relativeHumidity'<..#Threshold
}

ClassMethod IsFresh(at As %String, now As %String = "") As %Boolean [ Private ]
{
    If now="" Set now=$ZTIMESTAMP
    Set actual=$ZDATETIMEH($Replace($Extract(at,1,19),"T"," "),3)
    Set age=($Piece(now,",",1)-$Piece(actual,",",1))*86400+$Piece(now,",",2)-$Piece(actual,",",2)
    Return (age'<0)&&(age'>10800)
}

ClassMethod OpenIssue(mode As %String, at As %String, rh As %Numeric, source As %String) As %String [ Private ]
{
    Set key="CHRONOS-HUM-"_mode_"-"_$Translate(at,"-:","")
    Set issue=##class(SC.Data.Issue).%New()
    Set issue.uid=key,issue.status="open",issue.severity=2,issue.urgency=2
    Set issue.triggerType="KPI",issue.triggerObjectId=..#Kpi
    Set issue.impactedObjectType="Location",issue.impactedObjectId=..#Warehouse
    Set issue.description="Elevated outdoor humidity near "_..#Warehouse_" ("_mode_")"
    Set evidence={},evidence.observedAt=at,evidence.source=source,evidence.station=..#Station,evidence.mode=mode
    Do evidence.%Set("relativeHumidity",rh,"number"),evidence.%Set("threshold",..#Threshold,"number")
    Set issue.issueData=evidence.%ToJSON()
    $$$ThrowOnError(issue.%Save())
    Set again=##class(SC.Data.Issue).%OpenId(issue.%Id(),0,.sc)
    $$$ThrowOnError(sc)
    If (again.uid'=key)!(again.status'="open") {
        Throw ##class(%Exception.General).%New("ISSUE_READBACK_FAILED")
    }
    Return issue.%Id()
}

ClassMethod Publish(mode As %String, at As %String, rh As %Numeric, source As %String, issueRow As %String, Output result As %DynamicObject) As %Status [ Private ]
{
    New %request,%response
    Set sc=$SYSTEM.DeepSee.BuildCube("ChronosWarehouseHumidity",0,1)
    $$$ThrowOnError(sc)
    Set stream=##class(%Stream.FileCharacter).%New()
    $$$ThrowOnError(stream.LinkToFile("/chronos-native/humidity-kpi.json"))
    Set definition=##class(%DynamicObject).%FromJSON(stream)
    Set %request=##class(%CSP.Request).%New(),%response=##class(%CSP.Response).%New()
    If ##class(SC.Core.API.KPI.KpiApiImpl).GetKpiIdByName(..#Kpi)<1 {
        Do ##class(SC.Core.API.KPI.KpiApiImpl).CreateKpiDefinition(definition)
    }
    Set native=##class(SC.Core.API.KPI.KpiApiImpl).GetKpiValue(..#Kpi),values=native.values
    If '$IsObject(values) Throw ##class(%Exception.General).%New("HUMIDITY_KPI_UNAVAILABLE")
    Set entry=values.%Get(0)
    If '$IsObject(entry) Throw ##class(%Exception.General).%New("HUMIDITY_KPI_EMPTY")
    Set value=entry.value
    If (entry.%GetTypeOf("value")'="number")||((value-rh)>.0001)||((rh-value)>.0001) {
        Throw ##class(%Exception.General).%New("HUMIDITY_KPI_MISMATCH")
    }
    Set result={},result.location=..#Warehouse,result.station=..#Station,result.mode=mode
    Set result.observedAt=at,result.source=source,result.kpi=..#Kpi,result.issueRow=issueRow
    Do result.%Set("relativeHumidity",rh,"number"),result.%Set("threshold",..#Threshold,"number")
    Do result.%Set("aboveThreshold",..IsHigh(rh),"boolean")
    Set ^ChronosHumidity("report")=result.%ToJSON()
    Return $$$OK
}

ClassMethod CountIssues(mode As %String) As %Integer [ Private ]
{
    Set q=##class(%SQL.Statement).%ExecDirect(,"SELECT COUNT(*) AS Total FROM SC_Data.Issue WHERE triggerObjectId=? AND uid LIKE ?",..#Kpi,"CHRONOS-HUM-"_mode_"-%")
    If 'q.%Next() Throw ##class(%Exception.General).%New("ISSUE_COUNT_FAILED")
    Return q.%Get("Total")
}

ClassMethod Read(now As %String = "") As %DynamicObject
{
    Set json=$Get(^ChronosHumidity("report"))
    If json="" Return {"state":"awaiting-observation"}
    Set report=##class(%DynamicObject).%FromJSON(json)
    Do report.%Set("issue","","null")
    If report.issueRow'="" {
        Set issue=##class(SC.Data.Issue).%OpenId(report.issueRow,0,.sc)
        $$$ThrowOnError(sc)
        If (issue.triggerObjectId'=..#Kpi)!(issue.impactedObjectId'=..#Warehouse) {
            Throw ##class(%Exception.General).%New("ISSUE_OWNERSHIP_MISMATCH")
        }
        Set report.issue={},report.issue.uid=issue.uid,report.issue.status=issue.status
        Set report.issue.description=issue.description,report.issue.location=issue.impactedObjectId
    }
    Do report.%Remove("issueRow")
    Set report.state=$Select((report.mode="live")&&'..IsFresh(report.observedAt,now):"stale",1:"observed")
    Return report
}
}
