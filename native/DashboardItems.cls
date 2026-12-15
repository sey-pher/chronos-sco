/// Private IRIS BI dashboard over the same inventory cube as the Chronos screen.
Class Chronos.SCO.Panel.DashboardItems Extends %DeepSee.UserLibrary.Container
{
XData Contents [ XMLNamespace = "http://www.intersystems.com/deepsee/library" ]
{
<items xmlns="http://www.intersystems.com/deepsee/library">
  <pivot name="Lots by expiry" folderName="Chronos" cubeName="ChronosExpiryLots"
         shared="true" public="false" resource="ChronosScoPanelAccess" autoExecute="true">
    <rowLevel spec="[ExpiryStatus].[H1].[Status].Members" text="Expiry status"/>
    <columnLevel spec="[Measures].[LotCount]" text="Lots"/>
  </pivot>
  <pivot name="PART004 by expiry" folderName="Chronos" cubeName="ChronosExpiryLots"
         shared="true" public="false" resource="ChronosScoPanelAccess" autoExecute="true">
    <rowLevel spec="[ExpiryStatus].[H1].[Status].Members" text="Expiry status"/>
    <columnLevel spec="[Measures].[LotCount]" text="Lots"/>
    <filter spec="[Product].[H1].[SKU].&amp;[PART004]" text="PART004"/>
  </pivot>
  <dashboard name="Inventory" folderName="Chronos" title="Holiday inventory"
             shared="true" public="false" canModify="false" resource="ChronosScoPanelAccess"
             gridRows="1" gridCols="2" snapTo="true" snapGrid="true" showTitleBar="true">
    <widget name="warehouse" type="pivot" subtype="pivot" title="Warehouse lots by expiry"
            dataSource="Chronos/Lots by expiry.pivot" homeRowL="0" homeColL="0" rowSpanL="1" colSpanL="1">
      <property name="initialExecute">1</property>
    </widget>
    <widget name="part004" type="pivot" subtype="pivot" title="PART004 by expiry"
            dataSource="Chronos/PART004 by expiry.pivot" homeRowL="0" homeColL="1" rowSpanL="1" colSpanL="1">
      <property name="initialExecute">1</property>
    </widget>
  </dashboard>
</items>
}
}
