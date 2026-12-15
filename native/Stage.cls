/// The native Data Integration pipeline writes here. No user-facing API.
Class Chronos.SCO.Weather.Stage Extends %Persistent
{
Property Receipt As %String(MAXLEN = 32) [ Required ];
Property Station As %String(MAXLEN = 8) [ Required ];
Property ObservedAt As %String(MAXLEN = 20) [ Required ];
Property HumidityValue As %String(MAXLEN = 40) [ Required ];
Property ObservationSource As %String(MAXLEN = 250) [ Required ];
Property InputMode As %String(MAXLEN = 8) [ Required ];
Index ReceiptKey On Receipt [ IdKey ];
}
