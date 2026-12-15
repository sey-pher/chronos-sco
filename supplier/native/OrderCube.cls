Class Chronos.SCO.Supplier.OrderCube Extends %DeepSee.CubeDefinition [ DependsOn = Chronos.SCO.Supplier.OrderFact ]
{
XData Cube [ XMLNamespace = "http://www.intersystems.com/deepsee" ]
{
<cube name="ChronosSupplierOrders" caption="Chronos supplier deliveries" sourceClass="Chronos.SCO.Supplier.OrderFact" resource="ChronosScoPanelAccess">
  <measure name="OrderCount" sourceProperty="OrderCount" aggregate="SUM" type="integer" />
  <dimension name="Supplier">
    <hierarchy name="H1">
      <level name="SupplierId" sourceProperty="SupplierId" />
    </hierarchy>
  </dimension>
  <dimension name="DeliveryState">
    <hierarchy name="H1">
      <level name="State" sourceProperty="DeliveryState" />
    </hierarchy>
  </dimension>
  <dimension name="Population">
    <hierarchy name="H1">
      <level name="Population" sourceProperty="Population" />
    </hierarchy>
  </dimension>
</cube>
}
}
