Include %occStatus

/// Reads only the row written for this fresh submission. Calls the unmodified
/// owner-gated Ingest from the original operator context, never in the BP.
Class Chronos.SCO.Weather.ApplyStage Extends %RegisteredObject
{
/// Publishes only after a readback from this submission's native DTL row.
/// The operator retires its own staging file on failure too, so pausing the
/// pipeline cannot defer an unexpected observation until the next start.
ClassMethod Submit(encoded As %String, Output result As %DynamicObject, Output receipt As %String) As %Status
{
    Set receipt=""
    Try {
        Set expected=$ZCONVERT($SYSTEM.Encryption.Base64Decode(encoded),"I","UTF8")
        Set receipt=##class(Chronos.SCO.Weather.StageWriter).Emit(encoded)
        Set sc=..Apply(receipt,expected,.result)
    } Catch err { Set sc=err.AsStatus() }
    If receipt'="" {
        Try {
            Do ##class(Chronos.SCO.Weather.StageWriter).Finish(receipt)
        } Catch cleanup {
            Set sc=$SYSTEM.Status.AppendStatus(sc,cleanup.AsStatus())
        }
    }
    Return sc
}

ClassMethod Apply(receipt As %String, expected As %String, Output result As %DynamicObject) As %Status
{
    If ($Namespace'="SC")!($Username'="irisowner")!$Data(%request)!$TLevel Return $$$ERROR($$$GeneralError,"Operator context required")
    If (receipt'?32AN) Return $$$ERROR($$$GeneralError,"Bad submission identifier")
    Try {
        Set wanted=##class(%DynamicObject).%FromJSON(expected),row=""
        For poll=1:1:100 {
            Set row=##class(Chronos.SCO.Weather.Stage).%OpenId(receipt,0,.sc)
            Quit:$IsObject(row)
            Hang .1
        }
        If '$IsObject(row) Throw ##class(%Exception.General).%New("Data Integration readback missing; no KPI changes applied")
        If (row.Station'=wanted.station)!(row.ObservedAt'=wanted.observedAt)!(row.InputMode'=wanted.mode)!(row.ObservationSource'=wanted.source)!(row.HumidityValue'=wanted.relativeHumidity) Throw ##class(%Exception.General).%New("Data Integration value mismatch")
        Set obs={},obs.station=row.Station,obs.observedAt=row.ObservedAt,obs.mode=row.InputMode,obs.source=row.ObservationSource
        Do obs.%Set("relativeHumidity",+row.HumidityValue,"number")
        Set sc=##class(Chronos.SCO.Weather.Humidity).Ingest(obs.%ToJSON(),.result)
        If $$$ISOK(sc) Set result.pipelineReceipt=receipt
    } Catch err { Set sc=err.AsStatus() }
    Return sc
}
}
