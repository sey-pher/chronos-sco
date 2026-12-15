Include %occStatus

/// Run by the local laboratory operator. No route points to this class.
Class Chronos.SCO.LabAccess Extends %RegisteredObject
{
Parameter Reader = "ScoReader";
Parameter Role = "ChronosScoPanelRead";
Parameter Resource = "ChronosScoPanelAccess";
Parameter Path = "/api/chronos-sco/v1";
Parameter Owner = "Chronos SCO panel private laboratory";

ClassMethod Open(password As %String, Output stage As %String) As %Status
{
    Set stage="preflight",enableAttempted=0
    If $Namespace'="SC" Return $$$ERROR($$$GeneralError,"WRONG_NAMESPACE")
    New $Namespace
    Try {
        Do ..RequireAbsent("Security.Users",..#Reader,"838")
        Do ..RequireAbsent("Security.Roles",..#Role,"883")
        Do ..RequireAbsent("Security.Resources",..#Resource,"892")
        Do ..RequireAbsent("Security.Applications",..#Path,"869")
        Set $Namespace="%SYS"

        Set stage="resource"
        Set sc=##class(Security.Resources).Create(..#Resource,..#Owner,"")
        $$$ThrowOnError(sc)
        Set stage="role"
        Set sc=##class(Security.Roles).Create(..#Role,..#Owner,"%DB_SC:R,"_..#Resource_":U","",0)
        $$$ThrowOnError(sc)
        Set $Namespace="SC"
        Set stage="sql-select"
        Set statement=##class(%SQL.Statement).%ExecDirect(,"GRANT SELECT ON SC_Data.ProductInventory TO ChronosScoPanelRead")
        If statement.%SQLCODE<0 Throw ##class(%Exception.General).%New("SELECT_GRANT_FAILED")

        Set $Namespace="%SYS"
        Set stage="reader"
        Set sc=##class(Security.Users).Create(..#Reader,..#Role,password,..#Reader,"SC",,,0,0,..#Owner)
        $$$ThrowOnError(sc)
        Set stage="route"
        Kill values
        Set values("NameSpace")="SC",values("DispatchClass")="Chronos.SCO.NativeAPI",values("Enabled")=0
        Set values("AutheEnabled")=32,values("Resource")=..#Resource,values("ServeFiles")=0
        Set values("UseCookies")=0,values("AddedRoles")="",values("MatchRoles")="",values("Description")=..#Owner
        Set sc=##class(Security.Applications).Create(..#Path,.values)
        $$$ThrowOnError(sc)

        Set stage="enable",enableAttempted=1
        Kill values
        Set values("Enabled")=1
        Set sc=##class(Security.Users).Modify(..#Reader,.values)
        $$$ThrowOnError(sc)
        Set sc=##class(Security.Applications).Modify(..#Path,.values)
        $$$ThrowOnError(sc)
        Set sc=##class(Security.Users).Get(..#Reader,.user)
        $$$ThrowOnError(sc)
        Set sc=##class(Security.Applications).Get(..#Path,.application)
        $$$ThrowOnError(sc)
        If ('$Get(user("Enabled")))!($Get(user("Roles"))'=..#Role) Throw ##class(%Exception.General).%New("READER_READBACK")
        If ('$Get(application("Enabled")))!($Get(application("AutheEnabled"))'=32)!($Get(application("Resource"))'=..#Resource) {
            Throw ##class(%Exception.General).%New("ROUTE_READBACK")
        }
        Set stage="ready",sc=$$$OK
    } Catch ex {
        Set sc=ex.AsStatus()
        If enableAttempted {
            Set $Namespace="SC"
            Set routeStatus=..DisableRoute(),readerStatus=..DisableReader()
            If $$$ISERR(routeStatus)||$$$ISERR(readerStatus) Set stage="rollback-failed"
        }
    }
    Return sc
}

ClassMethod RequireAbsent(class As %String, name As %String, expectedCode As %String) [ Private ]
{
    New $Namespace
    Set $Namespace="%SYS"
    Set sc=0,found=$ClassMethod(class,"Exists",name,,.sc)
    If found Throw ##class(%Exception.General).%New("LAB_IDENTITY_EXISTS")
    If $System.Status.GetErrorCodes(sc)'=expectedCode {
        Throw ##class(%Exception.General).%New("LAB_LOOKUP_UNVERIFIED")
    }
}

/// Retry acceptance only with the existing, disabled identities of this lab.
ClassMethod Resume(password As %String, Output stage As %String) As %Status
{
    Set stage="resume-preflight",enableAttempted=0
    If $Namespace'="SC" Return $$$ERROR($$$GeneralError,"WRONG_NAMESPACE")
    New $Namespace
    Try {
        Set $Namespace="%SYS"
        Set sc=##class(Security.Users).Get(..#Reader,.user)
        $$$ThrowOnError(sc)
        Set sc=##class(Security.Applications).Get(..#Path,.app)
        $$$ThrowOnError(sc)
        If $Get(user("Enabled"))!($Get(user("Roles"))'=..#Role)!($Get(user("Comment"))'=..#Owner) {
            Throw ##class(%Exception.General).%New("READER_OWNERSHIP")
        }
        If $Get(app("Enabled"))!($Get(app("NameSpace"))'="SC")!($Get(app("Description"))'=..#Owner) {
            Throw ##class(%Exception.General).%New("ROUTE_OWNERSHIP")
        }
        If ($Get(app("DispatchClass"))'="Chronos.SCO.NativeAPI")!($Get(app("Resource"))'=..#Resource)!($Get(app("AutheEnabled"))'=32) {
            Throw ##class(%Exception.General).%New("ROUTE_CONFIGURATION")
        }
        Set enableAttempted=1,stage="resume-enable"
        Set properties("Enabled")=1,properties("Password")=password,properties("ChangePassword")=0
        Set sc=##class(Security.Users).Modify(..#Reader,.properties)
        Kill properties
        $$$ThrowOnError(sc)
        Set properties("Enabled")=1
        Set sc=##class(Security.Applications).Modify(..#Path,.properties)
        $$$ThrowOnError(sc)
        Set sc=##class(Security.Users).Get(..#Reader,.user)
        $$$ThrowOnError(sc)
        Set sc=##class(Security.Applications).Get(..#Path,.app)
        $$$ThrowOnError(sc)
        If ('$Get(user("Enabled")))!('$Get(app("Enabled"))) Throw ##class(%Exception.General).%New("ACCESS_READBACK")
        Set stage="ready",sc=$$$OK
    } Catch ex {
        Set sc=ex.AsStatus()
        If enableAttempted {
            Set $Namespace="SC"
            Set routeStatus=..DisableRoute(),readerStatus=..DisableReader()
            If $$$ISERR(routeStatus)||$$$ISERR(readerStatus) Set stage="rollback-failed"
        }
    }
    Return sc
}

ClassMethod Close(Output stage As %String) As %Status
{
    Set stage="close-preflight"
    If $Namespace'="SC" Return $$$ERROR($$$GeneralError,"WRONG_NAMESPACE")
    Set routeStatus=..DisableRoute(),readerStatus=..DisableReader()
    If $$$ISERR(routeStatus) Set stage="close-route" Return routeStatus
    If $$$ISERR(readerStatus) Set stage="close-reader" Return readerStatus
    Set stage="closed"
    Return $$$OK
}

ClassMethod DisableReader() As %Status [ Private ]
{
    New $Namespace
    Set $Namespace="%SYS"
    Try {
        Set sc=##class(Security.Users).Get(..#Reader,.user)
        $$$ThrowOnError(sc)
        If ($Get(user("Roles"))'=..#Role)!($Get(user("Comment"))'=..#Owner) {
            Throw ##class(%Exception.General).%New("READER_OWNERSHIP")
        }
        Set values("Enabled")=0
        Set sc=##class(Security.Users).Modify(..#Reader,.values)
        $$$ThrowOnError(sc)
        Set sc=##class(Security.Users).Get(..#Reader,.verified)
        $$$ThrowOnError(sc)
        If $Get(verified("Enabled")) Throw ##class(%Exception.General).%New("READER_STILL_ENABLED")
    } Catch ex {
        Return ex.AsStatus()
    }
    Return $$$OK
}

ClassMethod DisableRoute() As %Status [ Private ]
{
    New $Namespace
    Set $Namespace="%SYS"
    Try {
        Set sc=##class(Security.Applications).Get(..#Path,.application)
        $$$ThrowOnError(sc)
        If ($Get(application("DispatchClass"))'="Chronos.SCO.NativeAPI")!($Get(application("Resource"))'=..#Resource) {
            Throw ##class(%Exception.General).%New("ROUTE_OWNERSHIP")
        }
        If ($Get(application("NameSpace"))'="SC")!($Get(application("Description"))'=..#Owner) {
            Throw ##class(%Exception.General).%New("ROUTE_OWNERSHIP")
        }
        Set values("Enabled")=0
        Set sc=##class(Security.Applications).Modify(..#Path,.values)
        $$$ThrowOnError(sc)
        Set sc=##class(Security.Applications).Get(..#Path,.verified)
        $$$ThrowOnError(sc)
        If $Get(verified("Enabled")) Throw ##class(%Exception.General).%New("ROUTE_STILL_ENABLED")
    } Catch ex {
        Return ex.AsStatus()
    }
    Return $$$OK
}
}
