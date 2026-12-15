/// One fact per purchase order, reconciled with delivered receipts through the scenario date.
Class Chronos.SCO.Supplier.OrderFact Extends %Persistent
{
Property OrderId As %String(MAXLEN = 80) [ Required ];
Property SupplierId As %String(MAXLEN = 64) [ Required ];
Property SupplierName As %String(MAXLEN = 200) [ Required ];
Property DueOn As %String(MAXLEN = 10) [ Required ];
Property CompletedOn As %String(MAXLEN = 10);
Property ReceiptsJson As %String(MAXLEN = 32767) [ Required ];
Property DeliveryState As %String(MAXLEN = 24) [ Required ];
Property Population As %String(MAXLEN = 16) [ Required ];
Property OrderCount As %Integer [ InitialExpression = 1, Required ];

Index ByOrder On OrderId [ IdKey ];
}
