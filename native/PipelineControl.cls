Include Ensemble

/// Operates only on the two Chronos items of the pinned laboratory image.
Class Chronos.SCO.Weather.PipelineControl Extends %RegisteredObject
{
Parameter Owner = "SC.Core.BP.SCDefaultProduction";
Parameter Process = "SC.Workbench.IntegrationCHR51.BP.WeatherProcess";
Parameter Service = "SC.Workbench.IntegrationCHR51.BS.WeatherService";

ClassMethod Operator() As %Boolean [ Private ]
{
    Return ($Namespace="SC")&&($Username="irisowner")&&('$Data(%request))&&('$TLevel)
}

ClassMethod State(Output name As %String) As %Status [ Private ]
{
    Set sc=##class(Ens.Director).GetProductionStatus(.name,.state)
    If $$$ISERR(sc) Return sc
    If (state'=$$$eProductionStateRunning)!(name'=..#Owner) Return $$$ERROR($$$GeneralError,"Expected the pinned image's running SC production, observed: "_name_" ("_state_")")
    Return $$$OK
}

ClassMethod OwnedItem(cfg As Ens.Config.Production, key As %String) As Ens.Config.Item [ Private ]
{
    Set found="",tag=$Get(^ChronosWeatherLink("tag"))
    For n=1:1:cfg.Items.Count() {
        Set item=cfg.Items.GetAt(n)
        If (item.Name=key)!(item.ClassName=key) {
            If $IsObject(found)!(tag="")!(item.Comment'=tag)!(item.Name'=key)!(item.ClassName'=key) {
                Throw ##class(%Exception.General).%New("Weather host name, alias or ownership collision: "_key)
            }
            Set found=item
        }
    }
    Return found
}

ClassMethod Register() [ Private ]
{
    Set cfg=##class(Ens.Config.Production).%OpenId(..#Owner,4,.sc)
    $$$ThrowOnError(sc)
    If '$IsObject(cfg) Throw ##class(%Exception.General).%New("SCO production definition unavailable")
    Set bp=..OwnedItem(cfg,..#Process),bs=..OwnedItem(cfg,..#Service)
    If $IsObject(bp)'=$IsObject(bs) Throw ##class(%Exception.General).%New("Incomplete owned weather host pair")
    If $IsObject(bp) Return
    TSTART
    Set tag="Chronos weather lab "_$SYSTEM.Util.CreateGUID()
    Set ^ChronosWeatherLink("tag")=tag
    For key=..#Process,..#Service {
        Set item=##class(Ens.Config.Item).%New()
        Set item.Name=key,item.ClassName=key,item.Comment=tag,item.PoolSize=1,item.Enabled=0
        If key=..#Service {
            Set settings=3
            Set settings(1)=$ListBuild("Adapter","FilePath","/tmp/chronos-weather-inbox")
            Set settings(2)=$ListBuild("Adapter","FileSpec","obs-*.csv")
            Set settings(3)=$ListBuild("Adapter","CallInterval","1")
            $$$ThrowOnError(item.UpdateSettings(.settings))
        }
        Do cfg.Items.Insert(item)
    }
    $$$ThrowOnError(cfg.%Save())
    TCOMMIT
}

ClassMethod Deregister() [ Private ]
{
    Set cfg=##class(Ens.Config.Production).%OpenId(..#Owner,4,.sc)
    $$$ThrowOnError(sc)
    Set bs=..OwnedItem(cfg,..#Service),bp=..OwnedItem(cfg,..#Process)
    If '$IsObject(bs)!('$IsObject(bp)) Throw ##class(%Exception.General).%New("Weather hosts no longer match their ownership record")
    If bs.Enabled!bp.Enabled Throw ##class(%Exception.General).%New("Weather hosts must be disabled before removal")
    TSTART
    Do cfg.RemoveItem(bs),cfg.RemoveItem(bp)
    $$$ThrowOnError(cfg.%Save())
    If ##class(Ens.Config.Item).NameExists(..#Owner,..#Service)!##class(Ens.Config.Item).NameExists(..#Owner,..#Process) {
        Throw ##class(%Exception.General).%New("Owned host removal could not be verified")
    }
    Kill ^ChronosWeatherLink("tag")
    TCOMMIT
}

ClassMethod Workers() As %DynamicObject [ Private ]
{
    Set jobs={},jobs.process=0,jobs.service=0
    Set statement=##class(%SQL.Statement).%New()
    $$$ThrowOnError(statement.%PrepareClassQuery("Ens.Job","Enumerate"))
    Set rows=statement.%Execute()
    If rows.%SQLCODE<0 Throw ##class(%Exception.General).%New("Weather worker enumeration failed")
    While rows.%Next() {
        Set key=rows.%Get("ConfigName"),pid=+rows.%Get("Job")
        Continue:(key'=..#Process)&&(key'=..#Service)
        Set state=$ZCONVERT(rows.%Get("Status"),"L")
        Continue:(pid<1)||('$Data(^$JOB(pid)))||(state["dead")||(state["error")||(state["terminated")||(state["halted")
        If key=..#Process { Set jobs.process=pid } Else { Set jobs.service=pid }
    }
    Return jobs
}

ClassMethod Change(enable As %Boolean) As %Status [ Private ]
{
    If '..Operator() Return $$$ERROR($$$GeneralError,"Local SC operator required")
    Lock +^ChronosWeatherLink("lifecycle"):8
    If '$Test Return $$$ERROR($$$GeneralError,"Weather lifecycle is busy")
    Set sc=$$$OK
    Try {
        $$$ThrowOnError(..State(.name))
        If enable {
            Do ..PrepareInbox(),..Register()
            $$$ThrowOnError(##class(Ens.Director).UpdateProduction(30,0))
            $$$ThrowOnError(##class(Ens.Director).EnableConfigItem(..#Owner_"||"_..#Process,1,1))
            $$$ThrowOnError(##class(Ens.Director).EnableConfigItem(..#Owner_"||"_..#Service,1,1))
        } Else {
            Set cfg=##class(Ens.Config.Production).%OpenId(..#Owner,0,.open)
            $$$ThrowOnError(open)
            Set bs=..OwnedItem(cfg,..#Service),bp=..OwnedItem(cfg,..#Process)
            If $IsObject(bp)'=$IsObject(bs) Throw ##class(%Exception.General).%New("Incomplete weather host pair")
            Set has=$IsObject(bp),cfg="",bs="",bp=""
            If has {
                $$$ThrowOnError(##class(Ens.Director).EnableConfigItem(..#Owner_"||"_..#Service,0,1))
                $$$ThrowOnError(##class(Ens.Director).EnableConfigItem(..#Owner_"||"_..#Process,0,1))
                Set jobs=..Workers()
                If jobs.service!jobs.process Throw ##class(%Exception.General).%New("Weather workers have not exited; retry Stop")
                Do ..Deregister()
                $$$ThrowOnError(##class(Ens.Director).UpdateProduction(30,0))
            }
        }
        $$$ThrowOnError(..State(.name))
    } Catch err {
        If $TLevel TROLLBACK
        Set sc=err.AsStatus()
    }
    Lock -^ChronosWeatherLink("lifecycle")
    Return sc
}

ClassMethod Start() As %Status
{
    Return ..Change(1)
}

ClassMethod Stop() As %Status
{
    Return ..Change(0)
}

ClassMethod PrepareInbox() [ Private, Language = python ]
{
    import os, runpy
    writer = runpy.run_path("/chronos-native/stage_writer.py")
    path = writer["INBOX"]
    try:
        path.mkdir(mode=0o700)
    except FileExistsError:
        pass
    fd = writer["access"](path)
    try:
        if os.listdir(fd):
            raise RuntimeError("Weather inbox contains unverified pending input; keep it for diagnosis")
    finally:
        os.close(fd)
}

ClassMethod Status(Output result As %DynamicObject) As %Status
{
    If '..Operator() Return $$$ERROR($$$GeneralError,"Local SC operator required")
    Try {
        $$$ThrowOnError(..State(.name))
        Set result={},result.production=name
        Do result.%Set("productionRunning",1,"boolean")
        Set cfg=##class(Ens.Config.Production).%OpenId(..#Owner,0,.sc)
        $$$ThrowOnError(sc)
        Set bp=..OwnedItem(cfg,..#Process),bs=..OwnedItem(cfg,..#Service)
        Set jobs=..Workers(),result.workers=jobs
        Do result.%Set("registered",$IsObject(bp)+$IsObject(bs),"number")
        Set live=0
        If $IsObject(bp)&&$IsObject(bs) Set live=(bp.Enabled&&bs.Enabled&&(jobs.process>0)&&(jobs.service>0))
        Do result.%Set("running",live,"boolean")
        Set rows=##class(%SQL.Statement).%ExecDirect(,"SELECT COUNT(*) AS Total FROM Chronos_SCO_Weather.Stage")
        If 'rows.%Next() Throw ##class(%Exception.General).%New("Cannot count staged rows")
        Do result.%Set("stageRows",rows.%Get("Total"),"number")
        Set issues=##class(%SQL.Statement).%ExecDirect(,"SELECT uid FROM SC_Data.Issue WHERE triggerObjectId=? AND uid LIKE ?","ChronosOutdoorHumidity","CHRONOS-HUM-replay-%")
        If issues.%SQLCODE<0 Throw ##class(%Exception.General).%New("Cannot read weather issues")
        Set result.replayIssues=[]
        While issues.%Next() { Do result.replayIssues.%Push(issues.%Get("uid")) }
        Set result.snapshot=##class(Chronos.SCO.Weather.Humidity).Read()
    } Catch err { Return err.AsStatus() }
    Return $$$OK
}
}
