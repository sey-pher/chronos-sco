Class SC.Workbench.IntegrationCHR51.Message.WeatherRequest Extends Ens.Request
{

Property Receipt As %String;

Property Station As %String;

Property ObservedAt As %String;

Property HumidityValue As %String;

/// Keep the complete NWS observation URL through the native message and DTL.
Property ObservationSource As %String(MAXLEN = 250);

Property InputMode As %String;

}
