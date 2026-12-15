Class Chronos.SCO.Weather.HumidityCube Extends %DeepSee.CubeDefinition [ DependsOn = Chronos.SCO.Weather.HumidityFact ]
{
XData Cube [ XMLNamespace = "http://www.intersystems.com/deepsee" ]
{
<cube name="ChronosWarehouseHumidity" caption="Latest outdoor humidity" sourceClass="Chronos.SCO.Weather.HumidityFact" resource="ChronosScoPanelAccess">
  <measure name="OutdoorHumidity" sourceProperty="RelativeHumidity" aggregate="MAX" type="number" />
  <dimension name="Snapshot">
    <hierarchy name="H1">
      <level name="Slot" sourceProperty="Slot" />
    </hierarchy>
  </dimension>
</cube>
}
}
