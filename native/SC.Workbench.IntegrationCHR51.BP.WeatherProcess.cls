Class SC.Workbench.IntegrationCHR51.BP.WeatherProcess Extends Ens.BusinessProcessBPL [ ClassType = persistent ]
{

XData BPL [ XMLNamespace = "http://www.intersystems.com/bpl" ]
{
<process language='objectscript' request='SC.Workbench.IntegrationCHR51.Message.WeatherRequest' height='2000' width='2000' >
<sequence xend='200' yend='400' >
<scope name='Transform and save Stage' xpos='200' ypos='250' >
<code name='Transform and save' xpos='200' ypos='350' >
<![CDATA[
 Set tTarget = ##class(Chronos.SCO.Weather.Stage).%New()
 Set status = ##class(SC.Workbench.IntegrationCHR51.DTL.WeatherTransformation).Transform(request, .tTarget)
 If $$$ISOK(status) { Set status = tTarget.%Save() }
 If $$$ISERR(status) { Throw ##class(%Exception.StatusException).CreateFromStatus(status) }
]]>
</code>
<faulthandlers>
<catchall xpos='200' ypos='450' >
<code name='Log skipped request' xpos='200' ypos='550' >
<![CDATA[
 Do ##class(Ens.Util.Log).LogError($classname(), "OnFailure", "Skipped request - "_$System.Status.GetErrorText(..%Context.%LastError))
]]>
</code>
</catchall>
</faulthandlers>
</scope>
</sequence>
</process>
}

}
