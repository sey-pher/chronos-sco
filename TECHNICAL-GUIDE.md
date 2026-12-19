# Chronos SCO technical guide

[Back to the jury walkthrough](README.md)

## Local installation

No model account, API key or paid service is required. The desk uses local rules by default. SCO supplies the records and the planning engine checks the order IDs. The optional IPM component only looks up a lot.

### 1. Prepare a clean copy

Use a dedicated **Ubuntu 24.04 x86-64** host with a browser, Bash, Python 3.10+, PowerShell 7.4+, Docker Engine 28+ and the Docker Compose plugin. Allow 5 GiB of free RAM, 4 GiB on the checkout filesystem and extra Docker disk space for both images. Use an ordinary operator with approved access to the default local Docker daemon. Docker socket access is administration-equivalent. Rootless Docker and user namespace remapping are unsupported.

**Start may require sudo** to change ownership of one empty data directory. An administrator can prepare it instead in step 2. Use a fresh engine with space for two automatically allocated bridge networks. No fixed subnet or public port is needed. Allow downloads from codeload.github.com, raw.githubusercontent.com and containers.intersystems.com.

Extract the source ZIP into an empty directory on the Linux filesystem, or use a clean checkout of the same revision. Open a terminal in the folder containing this README and `jury.ps1`. Keep that directory in place. Run each block in order in the same terminal. Stop on any error.

```bash
unset CHRONOS_OPENAI_MOUNTS
(
  umask 077 &&
  chmod 700 . &&
  sha256sum --quiet -c SHA256SUMS &&
  chmod -R a+rX web native sam &&
  pwsh -NoProfile -File ./stage-crunchco.ps1 &&
  python3 stage_gateway.py
) && pwsh -NoProfile -File ./jury.ps1 Check
```

Look for eight verified inputs, gateway configuration and `CHRONOS_PREREQUISITES_OK`. The two preparation scripts fetch pinned official inputs and verify hashes. Check cannot guarantee registry access, sudo rights, image storage or available Docker address pools.

### 2. Start SCO

If sudo is available, go straight to **Start**. Otherwise the operator runs `mkdir -m 700 runtime && mkdir -m 755 runtime/iris-data` once. The administrator verifies the directory is new, empty and belongs to this copy, then runs `chown --no-dereference 51773:51773 runtime/iris-data` with administrative privileges. Return to the ordinary operator.

```bash
pwsh -NoProfile -File ./jury.ps1 Start
```

Choose a new **ScoReader** password of 16–64 printable ASCII characters without spaces. A separate sudo prompt, if shown, is for the Linux operator. Start pulls any missing pinned images, imports the snapshot and opens the local reader. Allow time for the initial download.

### 3. Open the desk

On that host open [Today](http://127.0.0.1:53181/api/chronos-sco/v1/dashboard). Sign in as **ScoReader** with the password you just chose. Check **54 of 111 lots**. Choose **Test in Rescue Desk** to open the critical case. An anonymous request should receive HTTP 401.

## First two minutes

1. **Compare the same orders.** Select **Urgent first, then requested date** and then **Urgent first, then bottleneck use**. Expand **Inspect order IDs and status in every plan**. The first 25 IDs are urgent. The middle option, arrival, keeps 56 ready.

   | One critical lot held | Ready to pack | Urgent protected | All not ready | Deferred from the 65 ready before the hold |
   |---|---:|---:|---:|---:|
   | Requested date | 53/83 | 25/25 | 30 | 15 |
   | Bottleneck use | 60/83 | 25/25 | 23 | 5 |

2. **Check the trade-off.** With 60 selected, choose **See orders**. Main Street Market, Lakeview Supermarket, Hearthside Gifts, Corner Pantry and Snowcap Outfitters each lack two PART001 units. Match by ID. The five are part of the 23 not ready. Both plans avoid overallocation.
3. **Check the explanation (optional).** At desktop width, select 53, open **Ask Sam’s desk** and ask: "Which orders are deferred under the selected option?" Keep the chat open, select 60 and ask "And now which ones?" The chat lists all 15 and five order IDs. Choose **View deferred orders** to jump to the deferred list for that exact plan. An earlier answer opens its plan in a new tab without changing the current selection. The full affected-orders panel also lists the three newly ready orders for the 53-ready plan; they are not deferrals.
4. **Know when to stop.** Choose **Every PART001 lot (stress test)** and **Try alternative**. Only 10 of the original 25 urgent orders remain protected. The desk says **Do not approve this plan**. Escalate the shortage.

### Shift report

Use **Today → Create shift report** to hand a shift over to another operator. Choose sections with the checkboxes, move them with the arrows and choose a call budget and a simulated hold. This report has its own scenario selector. It does not import the plan left open on a different page.

1. Choose **One critical PART001 lot** and **20 minutes**, then **Preview report**. The first page in the default order shows 54 of 111 lots within the buffer, the first eligible PART004 lot (93 units) and supplier performance. The second page shows the outdoor observation or its absence, three alternatives and the five deferred orders in the recommended plan. Compare the order IDs with **Rescue Desk → See orders** for the same recommended plan.
2. Select **Print / Save PDF**. In Chrome or Brave choose **Save as PDF**, A4 portrait, default scale, headers and footers off. The output is a local file. The report never reserves stock. A shift report may contain customer names and order IDs. Share it only with the intended team.
3. Move **PART004** up, clear **Outdoor humidity** and preview again. Choose **Every PART001 lot (stress test)** to see why no plan is safe. Export is disabled while data is missing or inconsistent, until you refresh the preview. On a clean install, **Waiting for the first observation** is expected. See [the optional replay](#outdoor-humidity-in-the-local-lab).

**One-page picking brief.** Keep only **Inventory risk** and **PART004**. Move **PART004** above **Inventory risk**, refresh the preview and save as PDF. Check that the first card on the single A4 page is PART004 and the warehouse count is 54 of 111.

**Data lineage.** The inventory cards use the [IRIS BI dashboard measures](native/DashboardItems.cls) through the authenticated [cube and KPI snapshot](native/PanelData.cls). The [supplier KPI](supplier/native/OrderKpi.cls) uses the supplier cube. These snapshots are computed during setup. The first eligible lot, most recent registered weather state and simulated rescue comparison come from separate read-only SCO requests at preview time. A replay is historical. The call budget uses illustrative durations. Sam arranges the IRIS BI results in Chronos. DeepSee Web itself remains unchanged. [Community idea DPI-I-282](https://ideas.intersystems.com/ideas/DPI-I-282).

## Check the four warehouse tasks

| Task | Where to look | What to check |
|---|---|---|
| Supplier Performance KPI | Today → Review suppliers → Prairie Crunch Snacks → View a late delivery | The [cube](supplier/native/OrderCube.cls) and [KPI](supplier/native/OrderKpi.cls) reconcile purchase orders with receipts. Prairie had 114 of 199 completed orders on time and three open overdue. Across all six suppliers, 1,021 of 1,250 completed orders were on time. |
| Next-Expiring Lot API | From the completed order received late, choose **Find eligible PART004 lot** or open the authenticated [REST result](http://127.0.0.1:53181/api/chronos-sco/v1/next-lot/PART004) | The [API](native/API.cls) selects 93 units expiring January 4, 2027. On December 11 the 70 units expiring January 1 are too close to expiry. |
| Humidity Alerts | Today → Check humidity. Use the operator replay below. | The [integration](native/PipelineControl.cls) feeds the [KPI and issue logic](native/Humidity.cls). The alert appears at 80% relative humidity. A repeated high reading keeps the same issue. |
| Warehouse Dashboard | Today → expiry, suppliers, outdoor humidity and packing status | The [inventory cube](native/LotCube.cls), [KPI](native/expiry-risk.json) and [dashboard items](native/DashboardItems.cls) support the expiry view. In the snapshot 54 of 111 in-stock, unexpired lots fall within the warning window. |

In **Lots**, apply December 13, 14 and 15, 2026 in turn. The January 4 lot has 22, 21 and 20 days left. The rule requires more than 21 days. The first eligible quantities are 93, 50 and 50. The 50-unit lot expires January 14. These checks use the same inventory throughout.

From **Today**, ask “Who should I call in 20 minutes?” followed by “Would ten fit instead?” Check the linked supplier records. The two groups represent 14 and eight overdue orders. Call durations are illustrative. No calls are placed. A new conversation, reload or page change clears the thread.

## Stop or recover

Run this in the original directory as the same operator when you finish, including after any optional checks.

```bash
pwsh -NoProfile -File ./jury.ps1 Stop
```

Confirm revocation of ScoReader and its route, both services stopped and port 53181 closed. Check each outcome even if the gateway reports exit 1 during shutdown. Preserve diagnostic output if any check fails. For an installed copy, run Start again in place with a new temporary password. Check is for first installation only.

If setup fails before container creation, resolve the reported prerequisite and repeat Check. For exhausted Docker address pools, use an empty, dedicated engine with capacity. Do not prune shared networks. After an incomplete install, verify Stop and preserve the original directory and data. Retry in a fresh copy. The absolute directory determines the Compose project. Bare Compose commands skip the installer.

## Optional checks

### Outdoor humidity in the local lab

These are historical National Weather Service observations for station KMDT, near the warehouse. They do not measure indoor humidity. Begin with the waiting state. Run one command at a time as the operator. Reload Today and choose **Check humidity** after each one. The times below are UTC on November 26, 2026.

| Operator command | Time | Expected reading and issue |
|---|---|---|
| `pwsh -NoProfile -File ./jury.ps1 Humidity Low` | 11:45 | 75.35%, no alert |
| `pwsh -NoProfile -File ./jury.ps1 Humidity High` | 11:55 | 80.94%, alert and one issue |
| `pwsh -NoProfile -File ./jury.ps1 Humidity High` | 11:55 | 80.94%, same issue ID |
| `pwsh -NoProfile -File ./jury.ps1 Humidity Recovery` | 11:56 | 79.23%, alert cleared, issue retained |

Earlier timestamps are rejected. The last observation survives restart. To replay from the beginning, stop and preserve this copy and use a new installation.

### Power BI Desktop

1. Start the local SCO lab and confirm the loopback dashboard is reachable from the Windows PC running Power BI Desktop. Do not expose the port to the network.
2. Open [SupplierDesk.pbip](analysis/SupplierDesk/SupplierDesk.pbip). Leave **SnapshotFile** blank and **ScoOrigin** at the local reader origin, then click **Refresh now**. Select **Basic**, enter your temporary **ScoReader** credential and click **Connect**. Use this HTTP URL only on loopback; never put the password into the report.
3. Verify six suppliers (1,021 on time out of 1,250 completed, 32 open overdue). Click the Prairie Crunch Snacks bar: 114 of 199 (57.29%), three open overdue. Click it again to restore the six suppliers.

Offline alternative: save the authenticated [supplier KPI JSON](http://127.0.0.1:53181/api/chronos-sco/v1/supplier-performance) locally, set **SnapshotFile** to its absolute path and refresh. This is a fixed snapshot, not a direct refresh.

### IPM lookup component

For a separate, populated SCO instance with IPM enabled and the community registry configured in SC, run the following in an IRIS terminal. If SC has no registry, follow the [first-use procedure](analysis/IPM.md) before installing.

```objectscript
zn "SC"
zpm "install chronos-sco-lot-lookup 0.1.0"
zpm "list"
write ##class(Chronos.SCO.Toolkit.LotLookup).Next("PART004","LOC-WARE-001","2026-12-11").%ToJSON(),!
```

Check for version 0.1.0 and lot `7c6c1fec-05e8-4c04-864c-c1be8d6d942e` with quantity 93 on the supplied inventory. The package installs one read-only class. Use the Docker instructions above for the dashboard, data and reader.

## Sources and scope

The [official CrunchCo snapshot](https://github.com/isc-chlangle/sc-developer-contest-setup/tree/90f15b90705043aab2cd79092db925acc3604a62) supplies the warehouse data. The [weather files](weather/) contain historical outdoor observations. [Resilience](review/REVIEW.md) and [dispatch comparisons](review/dispatch/REVIEW.md) use separate assumptions and horizons. Their totals do not describe the 83-order rescue case. Local chat can explain supported decisions and cite the records. It cannot change quantities, promise delivery or place calls.

The optional model adapter is disabled in this installation. The local walkthrough needs neither an external inference service nor a secret. [MIT license](LICENSE) · [Data license](DATA-LICENSE) · [Workbench notices](LICENSE.workbench) · [RushProof notice](review/dispatch/LICENSE-RushProof)
