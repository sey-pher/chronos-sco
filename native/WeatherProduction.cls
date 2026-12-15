/// Private jury laboratory; the installer enables the process before the file service.
Class Chronos.SCO.Weather.Production Extends Ens.Production
{
XData ProductionDefinition
{
<Production Name="Chronos.SCO.Weather.Production">
  <ActorPoolSize>1</ActorPoolSize>
  <Item Name="SC.Workbench.IntegrationCHR51.BP.WeatherProcess" ClassName="SC.Workbench.IntegrationCHR51.BP.WeatherProcess" PoolSize="1" Enabled="false"/>
  <Item Name="SC.Workbench.IntegrationCHR51.BS.WeatherService" ClassName="SC.Workbench.IntegrationCHR51.BS.WeatherService" PoolSize="1" Enabled="false">
    <Setting Target="Adapter" Name="CallInterval">1</Setting>
    <Setting Target="Adapter" Name="FilePath">/tmp/chronos-weather-inbox</Setting>
    <Setting Target="Adapter" Name="FileSpec">obs-*.csv</Setting>
  </Item>
</Production>
}
}
