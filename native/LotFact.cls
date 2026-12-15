/// One SCO stock row classified at the explicit holiday scenario date.
Class Chronos.SCO.Panel.LotFact Extends %Persistent
{
Property LotId As %String(MAXLEN = 128) [ Required, SqlFieldName = LotId ];
Property ProductId As %String(MAXLEN = 64) [ Required, SqlFieldName = ProductId ];
Property SiteId As %String(MAXLEN = 64) [ Required, SqlFieldName = SiteId ];
Property Bucket As %String(MAXLEN = 24) [ Required, SqlFieldName = Bucket ];
Property Population As %String(MAXLEN = 16) [ Required, SqlFieldName = Population ];
Property LotCount As %Integer [ InitialExpression = 1, Required, SqlFieldName = LotCount ];
Index LotIdentity On LotId [ Unique ];
}
