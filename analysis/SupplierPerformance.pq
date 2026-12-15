// Power BI Desktop / Power Query. For the private hosted demo replace only the origin
// with the organizer's trusted HTTPS origin. Select Basic credentials in Desktop.
let
    Origin = "http://127.0.0.1:53181",
    Snapshot = Json.Document(Web.Contents(Origin, [RelativePath = "api/chronos-sco/v1/supplier-performance"])),
    Suppliers = Table.FromRecords(Snapshot[suppliers]),
    Selected = Table.SelectColumns(Suppliers, {"name", "completed", "onTime", "overdue"}),
    Typed = Table.TransformColumnTypes(Selected, {{"name", type text}, {"completed", Int64.Type}, {"onTime", Int64.Type}, {"overdue", Int64.Type}}),
    OnTimeRate = Table.AddColumn(Typed, "On-time share", each if [completed] = 0 then null else [onTime] / [completed], Percentage.Type)
in
    OnTimeRate
