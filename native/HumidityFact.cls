/// Latest accepted outdoor observation used by the native SCO Business KPI.
Class Chronos.SCO.Weather.HumidityFact Extends %Persistent
{
Property Slot As %String(MAXLEN = 12) [ Required ];
Property RelativeHumidity As %Numeric(SCALE = 4, MINVAL = 0, MAXVAL = 100) [ Required ];
Index Main On Slot [ IdKey ];
}
