/// Internal adapter; no dispatch or REST endpoint. The bridge preserves the
/// existing offline owner gate; invoke only in the same private SC lab session.
Class Chronos.SCO.Weather.StageWriter Extends %RegisteredObject
{
ClassMethod Emit(encoded As %String) As %String
{
    If ($Namespace'="SC")!($Username'="irisowner")!$Data(%request)!$TLevel Throw ##class(%Exception.General).%New("Operator context required")
    // This bounded staging area is for the disposable validation run, not a daily history.
    Set rs=##class(%SQL.Statement).%ExecDirect(,"SELECT COUNT(*) AS Total FROM Chronos_SCO_Weather.Stage")
    If 'rs.%Next() Throw ##class(%Exception.General).%New("Staging count unavailable")
    If rs.%Get("Total")'<512 Throw ##class(%Exception.General).%New("Staging full; retain/export evidence then reset the isolated run")
    Return ..WriteFile(encoded)
}
ClassMethod WriteFile(encoded As %String) As %String [ Private, Language = python ]
{
    import runpy
    return runpy.run_path("/chronos-native/stage_writer.py")["emit"](encoded)
}
ClassMethod Finish(receipt As %String)
{
    If ($Namespace'="SC")!($Username'="irisowner")!$Data(%request)!$TLevel Throw ##class(%Exception.General).%New("Operator context required")
    Do ..RemoveFile(receipt)
}
ClassMethod RemoveFile(receipt As %String) [ Private, Language = python ]
{
    import runpy
    runpy.run_path("/chronos-native/stage_writer.py")["finish"](receipt)
}
}
