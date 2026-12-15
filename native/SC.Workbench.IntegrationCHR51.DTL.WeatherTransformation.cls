Class SC.Workbench.IntegrationCHR51.DTL.WeatherTransformation Extends Ens.DataTransformDTL
{

Parameter IGNOREMISSINGSOURCE = 1;

Parameter REPORTERRORS = 1;

XData DTL [ XMLNamespace = "http://www.intersystems.com/dtl" ]
{
<transform sourceClass='SC.Workbench.IntegrationCHR51.Message.WeatherRequest' targetClass='Chronos.SCO.Weather.Stage' create='existing' language='objectscript' >
<assign value='source.Receipt' property='target.Receipt' action='set' />
<assign value='source.Station' property='target.Station' action='set' />
<assign value='source.ObservedAt' property='target.ObservedAt' action='set' />
<assign value='source.HumidityValue' property='target.HumidityValue' action='set' />
<assign value='source.ObservationSource' property='target.ObservationSource' action='set' />
<assign value='source.InputMode' property='target.InputMode' action='set' />
</transform>
}

}
