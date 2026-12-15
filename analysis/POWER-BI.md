# Supplier follow-up in Power BI Desktop

Open Power BI Desktop and create a blank query. Open Advanced Editor and paste the contents of SupplierPerformance.pq. The default origin is the local Chronos reader endpoint. If using the hosted installation, replace only Origin with the trusted HTTPS origin supplied by the organizer. Use Basic authentication in Desktop's credential dialog. Keep credentials outside query text and report files.

Apply the query. Create a bar chart with name on the category axis and overdue on the value axis. Sort by overdue descending. Add a table with name, completed, onTime and On-time share, and use the bar selection to filter the table. Format On-time share as a percentage. Select Prairie Crunch Snacks. The table should show 114 on time out of 199 completed, 57.29%, with three open overdue orders. Refresh from SCO before making a decision.

This is a Power Query source and report recipe. A saved interactive report, an independent Desktop refresh and a drill-through demonstration are still required to substantiate the BI bonus.
