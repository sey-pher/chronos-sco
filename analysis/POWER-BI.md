# Supplier follow-up in Power BI Desktop

## What is in the repository

- `SupplierDesk/SupplierDesk.pbip` is a saved Power BI project. Its report page has a supplier bar chart that filters an order table.
- The offline alternative is the `SnapshotFile` parameter: a JSON file containing the response of the Chronos SCO endpoint `api/chronos-sco/v1/supplier-performance`, saved while signed in as the reader.
- `SupplierPerformance.pq` is a separate example that queries the local service directly. It does not use `SnapshotFile`.

## Scope of the data

Historical purchase orders for LOC-WARE-001 in the pinned CrunchCo snapshot, as of 2026-12-11. An order counts as completed when every line is fully received. It is on time when every line was received on or before the requested delivery date. Open orders past that date count as open overdue. They are not counted as completed.

## Verification

Direct refresh verified on 19 December 2026: with SnapshotFile blank, Power BI Desktop retrieved the supplier KPI from the local SCO service using the temporary ScoReader credential. Refresh loaded six suppliers (1,021 of 1,250 completed orders on time, 32 open overdue). Selecting Prairie reduced the table to 114 of 199 (57.29%) and three open overdue; clearing the selection restored the six suppliers. [Repeat the direct check](../TECHNICAL-GUIDE.md#power-bi-desktop).

Verified result, using `SnapshotFile` with a saved SCO JSON response:

1. Open `SupplierDesk.pbip` in Power BI Desktop.
2. Set `SnapshotFile` to the absolute path of the saved JSON file, apply the change and refresh the report.
3. Select Prairie Crunch Snacks in the bar chart. The table shows 114 on time out of 199 completed (57.29%) and 3 open overdue.
4. Clear the selection. The six suppliers return, with 1,021 on time out of 1,250 completed.

The report reflects the file it was given. To see newer SCO data, save a new JSON response and refresh the report from that file.

## Not claimed

- DirectQuery, scheduled refresh or refresh in Power BI Service.
- A drill-through page.
- Any figure beyond the supplier KPI above.

## Building the report by hand (optional)

In a blank report, open Advanced Editor and paste `SupplierPerformance.pq`. Point `Origin` at the trusted Chronos reader origin, and use Basic authentication in Desktop's credential dialog. Keep credentials out of query text and report files. Then build the same visuals:

- a bar chart with `name` on the category axis and `overdue` as the value, sorted descending;
- a table with `name`, `completed`, `onTime` and On-time share, formatted as a percentage.

Check the result against the Prairie figures above.
