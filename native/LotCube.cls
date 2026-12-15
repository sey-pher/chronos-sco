Class Chronos.SCO.Panel.LotCube Extends %DeepSee.CubeDefinition [ DependsOn = Chronos.SCO.Panel.LotFact ]
{
XData Cube [ XMLNamespace = "http://www.intersystems.com/deepsee" ]
{
<cube name="ChronosExpiryLots" caption="Chronos inventory lots" sourceClass="Chronos.SCO.Panel.LotFact" resource="ChronosScoPanelAccess">
  <measure name="LotCount" sourceProperty="LotCount" aggregate="SUM" type="integer" />
  <dimension name="Population">
    <hierarchy name="H1">
      <level name="Population" sourceProperty="Population" />
    </hierarchy>
  </dimension>
  <dimension name="ExpiryStatus">
    <hierarchy name="H1">
      <level name="Status" sourceProperty="Bucket" />
    </hierarchy>
  </dimension>
  <dimension name="Product">
    <hierarchy name="H1">
      <level name="SKU" sourceProperty="ProductId" />
    </hierarchy>
  </dimension>
  <dimension name="Location">
    <hierarchy name="H1">
      <level name="Site" sourceProperty="SiteId" />
    </hierarchy>
  </dimension>
</cube>
}
}
