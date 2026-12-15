Class SC.Workbench.IntegrationCHR51.BS.WeatherService Extends Ens.BusinessService
{

Parameter ADAPTER = "EnsLib.File.InboundAdapter";

Method OnInit() As %Status
{
    Set ..Adapter.FilePath = "/tmp/chronos-weather-inbox"
    Set ..Adapter.FileSpec = "obs-*.csv"
    Set ..Adapter.DeleteFromServer = 0
    Quit $$$OK
}

Method OnProcessInput(pInput As %FileCharacterStream, Output pOutput As %RegisteredObject) As %Status
{
    Set tSC = $$$OK
    Set tResponse = ""
    Set tOk = 0, tFailed = 0
    Set tBatch = ..WorkbenchBatchBegin(pInput)
    Try {
        Set pInput.LineTerminator = $Char(10)
        While 'pInput.AtEnd {
            Set tLine = $ZStrip(pInput.ReadLine(), "<>WC")
            Continue:tLine=""
            If '$Data(tHeaderMap) {
                For i=1:1:$Length(tLine, ",") {
                    Set tCol = $ZStrip($Piece(tLine, ",", i), "<>WC")
                    Set:tCol'="" tHeaderMap(tCol) = i
                }
                If '$Data(tHeaderMap("Receipt")) { Set tSC = $$$ERROR($$$GeneralError, "column 'Receipt' not found in header")  Quit }
                If '$Data(tHeaderMap("Station")) { Set tSC = $$$ERROR($$$GeneralError, "column 'Station' not found in header")  Quit }
                If '$Data(tHeaderMap("ObservedAt")) { Set tSC = $$$ERROR($$$GeneralError, "column 'ObservedAt' not found in header")  Quit }
                If '$Data(tHeaderMap("HumidityValue")) { Set tSC = $$$ERROR($$$GeneralError, "column 'HumidityValue' not found in header")  Quit }
                If '$Data(tHeaderMap("ObservationSource")) { Set tSC = $$$ERROR($$$GeneralError, "column 'ObservationSource' not found in header")  Quit }
                If '$Data(tHeaderMap("InputMode")) { Set tSC = $$$ERROR($$$GeneralError, "column 'InputMode' not found in header")  Quit }
                Continue
            }
            Set tRequest = ##class(SC.Workbench.IntegrationCHR51.Message.WeatherRequest).%New()
            Set tRequest.Receipt = $ZStrip($Piece(tLine, ",", tHeaderMap("Receipt")), "<>WC")
            Set tRequest.Station = $ZStrip($Piece(tLine, ",", tHeaderMap("Station")), "<>WC")
            Set tRequest.ObservedAt = $ZStrip($Piece(tLine, ",", tHeaderMap("ObservedAt")), "<>WC")
            Set tRequest.HumidityValue = $ZStrip($Piece(tLine, ",", tHeaderMap("HumidityValue")), "<>WC")
            Set tRequest.ObservationSource = $ZStrip($Piece(tLine, ",", tHeaderMap("ObservationSource")), "<>WC")
            Set tRequest.InputMode = $ZStrip($Piece(tLine, ",", tHeaderMap("InputMode")), "<>WC")
            Set tSC = ..SendRequestSync("SC.Workbench.IntegrationCHR51.BP.WeatherProcess", tRequest, .tResponse)
            If $$$ISOK(tSC) { Set tOk = tOk + 1 } Else { Set tFailed = tFailed + 1 }
            Quit:$$$ISERR(tSC)
        }
        Set:($IsObject(tResponse)) pOutput = tResponse
    } Catch ex {
        Set tSC = ex.AsStatus()
    }
    Do ..WorkbenchBatchEnd(tBatch, tOk, tFailed, tSC)
    Quit tSC
}

/// SCO Workbench batch marker: start one batch row for this file (nothing when the Workbench system classes are absent).
Method WorkbenchBatchBegin(pInput As %RegisteredObject) As %RegisteredObject
{
    Set tBatch = ""
    Try {
        If ##class(%Dictionary.CompiledClass).%ExistsId("SC.Workbench.Integration.Batch") {
            Set tBatch = $ClassMethod("SC.Workbench.Integration.Batch", "Begin", "CHR51", ..%ConfigName, ..WorkbenchBatchSource(pInput))
        }
    } Catch {
        Set tBatch = ""
    }
    Quit tBatch
}

/// SCO Workbench batch marker: finish the batch (complete or failed, with its counts). Never fails the load.
Method WorkbenchBatchEnd(pBatch As %RegisteredObject, pOk As %Integer, pFailed As %Integer, pStatus As %Status)
{
    Try {
        Do:$IsObject(pBatch) pBatch.End(pOk, pFailed, pStatus)
    } Catch {
        Set pBatch = ""
    }
}

/// The file name of this input: File streams carry Filename, FTP/SFTP streams Attributes("Filename"), S3 inputs Name.
ClassMethod WorkbenchBatchSource(pInput As %RegisteredObject) As %String
{
    Set tName = ""
    Try {
        Set tName = $Get(pInput.Attributes("Filename"))
    } Catch {
        Set tName = ""
    }
    If tName = "" {
        Try {
            Set tName = $Property(pInput, "Filename")
        } Catch {
            Set tName = ""
        }
    }
    If tName = "" {
        Try {
            Set tName = $Property(pInput, "Name")
        } Catch {
            Set tName = ""
        }
    }
    Quit tName
}

}
