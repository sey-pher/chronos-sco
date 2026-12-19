# Chronos SCO

**TL;DR:** Chronos SCO shows what you can still ship when a lot is put on hold.

## Try the online demo

[Open the demo](https://vmi3831521.contaboserver.net/api/chronos-sco/v1/dashboard) and start the read-only session. No password. Access lasts one hour.

1. In **Today**, check **54 of 111 lots**. Click **Test in Rescue Desk**.
2. With **One critical PART001 lot** selected, compare **Urgent first, then requested date** (53/83 ready) and **Urgent first, then bottleneck use** (60/83 ready). Both protect all 25 urgent orders.
3. With the 60-ready plan selected, click **See orders** under **Deferred vs base plan**. Five previously ready orders would be deferred.
4. Select **Every PART001 lot (stress test)**, then **Try alternative**. The desk rejects the plan: only 10 of 25 urgent orders stay ready.

No chat is needed for this walkthrough.

## Local installation

1. Use Ubuntu 24.04 x86-64 and clone this repository. Follow the [prerequisites and preparation commands](TECHNICAL-GUIDE.md#1-prepare-a-clean-copy).
2. Run `pwsh -NoProfile -File ./jury.ps1 Start` and choose a **ScoReader** password. No model account or API key is required.
3. Open [Today on localhost](http://127.0.0.1:53181/api/chronos-sco/v1/dashboard) and sign in as **ScoReader**. Follow the same walkthrough above.
4. When finished, run `pwsh -NoProfile -File ./jury.ps1 Stop`.

[Check the four contest tasks](TECHNICAL-GUIDE.md#check-the-four-warehouse-tasks) · [Technical guide](TECHNICAL-GUIDE.md)

## Technology bonuses

| Bonus Title | Proof | Added |
|---|---|---|
| Build Your Own Dataset | [Six illustrative supplier call times](web/call-windows.json) are inputs to the [call planner](web/call-desk.js). In Today → Review suppliers → Plan supplier calls, compare 20 and 10 minutes for 14 and eight overdue orders. | + |
| Business Intelligence Visualization | [Power BI Desktop: refresh directly from SCO and filter Prairie](TECHNICAL-GUIDE.md#power-bi-desktop). | + |
| Embedded Python | [SamPlan.Rescue](native/SamPlan.cls) runs inside SCO. Compare 53, 56 and 60 ready in the [critical case](TECHNICAL-GUIDE.md#first-two-minutes). | + |
| Docker Container Usage | [Pinned SCO and Web Gateway images](compose.yaml) and [installation](TECHNICAL-GUIDE.md#local-installation). Open Today and follow the late delivery example to PART004. | + |
| IPM Package Deployment | In a populated SCO instance with IPM enabled, switch to the SC namespace and run `zpm "install chronos-sco-lot-lookup 0.1.0"`. Run `zpm "list"` and check for version 0.1.0. [Verify the PART004 result](TECHNICAL-GUIDE.md#ipm-lookup-component) (93 units). | + |
| Online Demo | [Open the read-only demo](https://vmi3831521.contaboserver.net/api/chronos-sco/v1/dashboard); select **Enter as Sam** for a one-hour session with no password, then follow the four Rescue Desk steps above. | + |
| Implement an InterSystems Community Idea | [DPI-I-282](https://ideas.intersystems.com/ideas/DPI-I-282) inspired the [shift report](TECHNICAL-GUIDE.md#shift-report), but PDF export runs in Chronos rather than DeepSeeWeb. Not claimed. | |
| Complete the Survey | [SCO participant questionnaire](https://forms.cloud.microsoft/r/AGuRKF5Jpn) completed on 15 December 2026 for Chronos SCO. | + |
| Video | [Watch Sam’s Monday walkthrough on YouTube](https://www.youtube.com/watch?v=pG_jaKrhIis) (3:11). Compare three plans for 83 orders, identify the five deferred orders and see when Sam escalates a shortage. | + |
