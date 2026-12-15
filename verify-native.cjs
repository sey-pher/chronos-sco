const { verifyRescue, verifyToday, verifyLot } = require("./review/verify-rescue.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, request } = require(process.env.CHRONOS_PLAYWRIGHT || "playwright");

const origin = "http://127.0.0.1:53181";
const base = `${origin}/api/chronos-sco/v1`;
const lookupUrl = `${base}/next-lot/PART004`;
const featuredId = "cd1e98a5-91d4-4cb4-b521-6c97a390121f";
const orderUrl = `${base}/purchase-orders/${featuredId}`;
const evidence = process.env.CHRONOS_EVIDENCE_DIR || path.join(__dirname, "evidence");
const expected = {
  id: "7c6c1fec-05e8-4c04-864c-c1be8d6d942e",
  quantity: 93,
  unit: "Each",
  expiresAt: "2027-01-04T16:46:00+00:00",
};

async function readPassword() {
  process.stdin.setEncoding("utf8");
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  if (!input.trim()) throw new Error("The ephemeral native reader credential is required.");
  return input.trim();
}

async function verifyHumidity(page, context) {
  const endpoint = base + "/humidity-status";
  const unauth = await request.newContext({ timeout: 10000 });
  try {
    assert.equal((await unauth.get(endpoint)).status(), 401);
  } finally {
    await unauth.dispose();
  }
  assert.equal((await context.request.post(endpoint, { data: {} })).status(), 405);

  function ingest(fixture) {
    const args = ["-NoProfile", "-File", path.join(__dirname, "refresh-humidity.ps1"),
      "-Docker", process.env.CHRONOS_WEATHER_DOCKER, "-ReplayFile", path.join(__dirname, "weather", fixture)];
    const out = execFileSync(process.env.CHRONOS_WEATHER_POWERSHELL, args, { encoding: "utf8", windowsHide: true, timeout: 45000 });
    const line = out.split(/\r?\n/).find((entry) => entry.startsWith("CHRONOS_HUMIDITY_RESULT="));
    assert.ok(line, "Native ingest must emit an acceptance result");
    return JSON.parse(line.slice(line.indexOf("=") + 1));
  }

  async function browse(expected, capture) {
    const response = page.waitForResponse((entry) => entry.url() === endpoint);
    assert.equal((await page.goto(base + "/dashboard")).status(), 200);
    const loaded = await response;
    assert.equal(loaded.status(), 200);
    const report = await loaded.json();
    await page.locator("#humidity-content").waitFor();
    assert.equal(report.kpi, "ChronosOutdoorHumidity");
    assert.equal(report.station, "KMDT");
    assert.equal(report.mode, "replay");
    assert.equal(report.location, "LOC-WARE-001");
    assert.equal(report.observedAt, expected.observedAt);
    assert.equal(report.relativeHumidity, expected.relativeHumidity);
    assert.equal(report.threshold, 80);
    assert.equal(report.aboveThreshold, expected.relativeHumidity >= 80);
    assert.match(await page.locator("#humidity-observation").innerText(), /Historical replay/);
    assert.equal(await page.locator("#humidity-reading").innerText(), `${expected.relativeHumidity.toFixed(2)}% RH`);
    assert.equal(await page.locator("#humidity-source").getAttribute("href"), expected.source);
    if (capture) await page.screenshot({ path: path.join(evidence, capture), fullPage: true });
    return report;
  }

  const low = ingest("nws-low.geojson");
  assert.equal(low.action, "below-threshold");
  const initialIssueCount = low.issueCount;
  assert.equal(initialIssueCount, 0, "The clean weather walkthrough starts with no Chronos humidity issue");
  const before = await browse(low, "humidity-below-threshold.png");
  assert.equal(before.issue, null);
  assert.equal(await page.locator("#humidity-issue").isVisible(), false);

  const high = ingest("nws-high.geojson");
  assert.equal(high.action, "created");
  assert.equal(high.issueCount, initialIssueCount + 1);
  const alert = await browse(high, "humidity-open-issue.png");
  assert.equal(alert.issue.status, "open");
  assert.equal(alert.issue.location, "LOC-WARE-001");
  assert.equal(await page.locator("#humidity-issue-uid").innerText(), alert.issue.uid);

  const duplicate = ingest("nws-high.geojson");
  assert.equal(duplicate.action, "duplicate");
  assert.equal(duplicate.issueCount, high.issueCount);
  assert.equal(duplicate.issueRow, high.issueRow);
  assert.deepEqual((await browse(duplicate)).issue, alert.issue);

  const recovery = ingest("nws-recovery.geojson");
  assert.equal(recovery.action, "below-threshold");
  assert.equal(recovery.issueCount, high.issueCount);
  assert.equal((await browse(recovery)).issue, null);
  return { below: before, high: alert, initialIssueCount, duplicateIssueCount: duplicate.issueCount, recovery, source: "Recorded public NWS observations ingested into real SCO" };
}

async function verify() {
  assert.ok(process.env.CHRONOS_BRAVE, "Set CHRONOS_BRAVE to the installed Brave executable.");
  const password = await readPassword();
  const anonymous = await request.newContext({ timeout: 10000 });
  let anonymousStatus;
  let anonymousPanelData;
  let anonymousSuppliers;
  let anonymousOrder;
  let challenge;
  try {
    anonymousStatus = (await anonymous.get(lookupUrl, { maxRedirects: 0 })).status();
    assert.ok([401, 403].includes(anonymousStatus), `Anonymous permission check returned ${anonymousStatus}`);
    anonymousPanelData = (await anonymous.get(base + "/dashboard-data", { maxRedirects: 0 })).status();
    assert.ok([401, 403].includes(anonymousPanelData), `Anonymous dashboard data returned ${anonymousPanelData}`);
    anonymousSuppliers = (await anonymous.get(base + "/supplier-performance")).status();
    anonymousOrder = (await anonymous.get(orderUrl)).status();
    assert.equal(anonymousSuppliers, 401);
    assert.equal(anonymousOrder, 401);
    const landing = await anonymous.get(`${base}/`, { maxRedirects: 0 });
    challenge = { status: landing.status(), method: (landing.headers()["www-authenticate"] || "").split(" ")[0] };
    console.log(`Anonymous landing: ${JSON.stringify(challenge)}`);
  } finally {
    await anonymous.dispose();
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHRONOS_BRAVE,
    headless: true, chromiumSandbox: true,
    args: ["--disable-background-networking"],
  });
  try {
    const context = await browser.newContext({
      locale: "en-US", viewport: { width: 1280, height: 900 },
      httpCredentials: { username: "ScoReader", password, origin, send: "always" },
    });
    const direct = await context.request.get(lookupUrl);
    assert.equal(direct.status(), 200, `Native API returned ${direct.status()}`);
    const result = await direct.json();
    verifyLot(result.lot, expected);
    assert.equal(result.excludeThrough, "2027-01-01");
    assert.equal(result.scenarioDate, "2026-12-11");
    assert.equal(result.location, "LOC-WARE-001");
    for (const suffix of ["/", "/index.html"]) {
      const asset = await context.request.get(base + suffix, { maxRedirects: 0 });
      console.log(`Authenticated screen ${suffix}: HTTP ${asset.status()} · ${asset.headers()["content-type"] || ""}`);
      assert.equal(asset.status(), 200);
      assert.match(await asset.text(), /id="lot-form"/);
    }
    assert.equal(challenge.status, 401);
    assert.equal(challenge.method.toLowerCase(), "basic", "Brave needs the Basic challenge on first use.");

    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const dashboardData = page.waitForResponse((entry) => entry.url() === base + "/dashboard-data");
    const supplierData = page.waitForResponse((entry) => entry.url() === base + "/supplier-performance");
    const panel = await page.goto(base + "/dashboard");
    assert.equal(panel.status(), 200);
    const panelResponse = await dashboardData;
    assert.equal(panelResponse.status(), 200);
    const report = await panelResponse.json();
    await page.locator("#panel-content").waitFor();
    await verifyToday(page);
    assert.equal(await page.locator("#kpi-ratio").innerText(), "54 of 111 lots");
    assert.equal(await page.locator("#kpi-percent").innerText(), "48.65%");
    assert.equal(report.kpi, "ChronosExpiryRisk");
    assert.equal(report.cube, "ChronosExpiryLots");
    assert.deepEqual(report.detail, { product: "PART004", expired: 1, insideBuffer: 4, eligible: 4 });
    const supplierResponse = await supplierData;
    assert.equal(supplierResponse.status(), 200);
    const suppliers = await supplierResponse.json();
    assert.equal(suppliers.kpi, "ChronosSupplierOnTime");
    assert.equal(suppliers.cube, "ChronosSupplierOrders");
    assert.equal(suppliers.onTime, 1021);
    assert.equal(suppliers.completed, 1250);
    assert.equal(suppliers.suppliers.length, 6);
    const prairie = suppliers.suppliers.find((row) => row.id === "SUP-0005");
    assert.deepEqual(prairie, { id: "SUP-0005", name: "Prairie Crunch Snacks", onTime: 114, completed: 199, overdue: 3, featuredOrderId: featuredId });
    await page.locator("#supplier-content").waitFor();
    assert.equal(await page.locator("#supplier-total").innerText(), "1,021 of 1,250 orders");
    assert.equal(await page.locator("#supplier-percent").innerText(), "81.68% on time");
    const prairieRow = page.getByRole("row", { name: /Prairie Crunch Snacks/ });
    assert.match(await prairieRow.innerText(), /114 of 199 \(57\.29%\)/);
    await page.screenshot({ path: path.join(evidence, "sco-dashboard.png"), fullPage: true });
    const orderData = page.waitForResponse((entry) => entry.url() === orderUrl);
    await prairieRow.getByRole("button", { name: "Open delayed order for Prairie Crunch Snacks" }).click();
    const orderResponse = await orderData;
    assert.equal(orderResponse.status(), 200);
    const order = await orderResponse.json();
    assert.equal(order.id, featuredId);
    assert.equal(order.dueOn, "2026-11-28");
    assert.equal(order.completedOn, "2026-12-04");
    assert.equal(order.daysLate, 6);
    assert.equal(order.status, "Late");
    assert.equal(order.asOf, "2026-12-11");
    assert.equal(order.location, "LOC-WARE-001");
    const received = order.lines.find((line) => line.product === "PART004");
    assert.equal(received.received, "70");
    assert.equal(received.receipts.length, 1);
    assert.equal(received.receipts[0].quantity, "70");
    assert.match(received.receipts[0].shipmentId, /^[0-9a-f-]{36}$/);
    await page.locator("#supplier-order").waitFor();
    assert.match(await page.locator("#order-dates").innerText(), /6 days late/);
    assert.match(await page.locator("#order-lines").innerText(), /PART004 · 70 units received/);
    await page.screenshot({ path: path.join(evidence, "prairie-order.png"), fullPage: true });
    const drill = page.waitForResponse((entry) => entry.url().startsWith(lookupUrl + "?"));
    await page.getByRole("link", { name: "Find eligible PART004 lot" }).click();
    const drillResponse = await drill;
    assert.equal(drillResponse.status(), 200);
    const drillParams = new URL(drillResponse.url()).searchParams;
    assert.equal(drillParams.get("date"), order.asOf);
    assert.equal(drillParams.get("location"), order.location);
    await page.locator("#result-lot").waitFor();
    assert.deepEqual(await drillResponse.json(), result);
    assert.equal(await page.locator("#quantity").innerText(), "93 units");
    await page.screenshot({ path: path.join(evidence, "sco-dashboard-part004.png"), fullPage: true });

    const screen = await page.goto(`${base}/`);
    assert.equal(screen.status(), 200);
    assert.equal(await page.locator("#result-lot").isVisible(), false);
    assert.equal(await page.locator("#product").inputValue(), "PART004");
    assert.equal(await page.locator("#date").inputValue(), "2026-12-11");

    async function submit(date) {
      await page.locator("#date").fill(date);
      const response = page.waitForResponse((entry) => {
        const url = new URL(entry.url());
        return url.origin === origin && url.pathname === "/api/chronos-sco/v1/next-lot/PART004";
      }, { timeout: 10000 });
      await page.locator("#lookup").focus();
      await page.keyboard.press("Enter");
      const completed = await response;
      assert.equal(completed.status(), 200);
      const body = await completed.json();
      await page.locator("#lookup:enabled").waitFor();
      assert.equal(body.scenarioDate, date);
      return body;
    }

    const displayed = await submit("2026-12-11");
    assert.deepEqual(displayed, result);
    assert.equal(await page.locator("#quantity").innerText(), "93 units");
    assert.equal(await page.locator("#lot-id").innerText(), expected.id);
    assert.match(await page.locator("#expiry").innerText(), /2027-01-04 16:46 UTC/);
    assert.match(await page.locator("#source").innerText(), /Live source: SCO native inventory/);
    await page.screenshot({ path: path.join(evidence, "native-part004.png"), fullPage: true });

    const boundary = await submit("2026-12-10");
    assert.equal(boundary.lot.id, "d205327a-20e4-4eb7-a7a7-1fb601614e7a");
    assert.equal(boundary.lot.quantity, 70);
    assert.equal(await page.locator("#quantity").innerText(), "70 units");
    verifyLot((await submit("2026-12-13")).lot, expected);
    const next = await submit("2026-12-14");
    assert.equal(next.lot.id, "258f96f8-0007-4008-9ec4-00623a2778ea");
    assert.equal(next.lot.quantity, 50);
    verifyLot((await submit("2026-12-15")).lot, next.lot);
    const empty = await submit("2027-01-07");
    assert.equal(empty.lot, null);
    assert.match(await page.locator("#status").innerText(), /No eligible lot/);
    assert.equal(await page.locator("#result-lot").isVisible(), false);
    const invalid = await context.request.get(`${lookupUrl}?date=2026-02-31`);
    assert.equal(invalid.status(), 400);
    const write = await context.request.post(lookupUrl, { data: {} });
    assert.ok([404, 405].includes(write.status()));
    const missingOrder = await context.request.get(base + "/purchase-orders/00000000-0000-0000-0000-000000000000");
    assert.equal(missingOrder.status(), 404);
    const writeOrder = await context.request.post(orderUrl, { data: {} });
    assert.ok([404, 405].includes(writeOrder.status()));
    const rescue = await verifyRescue(page, base);
    const humidity = process.env.CHRONOS_VERIFY_HUMIDITY === "1" ? await verifyHumidity(page, context) : undefined;
    assert.deepEqual(pageErrors, []);
    return {
      rescue,
      nativeEndpoint: lookupUrl,
      directHttp: direct.status(),
      browser: "Brave",
      dashboardTitle: "Chronos SCO",
      dashboardHttp: panel.status(),
      dashboardDataHttp: panelResponse.status(),
      dashboard: report,
      suppliers,
      supplierDataHttp: supplierResponse.status(),
      order,
      orderHttp: orderResponse.status(),
      unknownOrder: missingOrder.status(),
      orderWriteRejected: writeOrder.status(),
      drillHttp: drillResponse.status(),
      browserResult: displayed,
      boundary: boundary.lot,
      later: next.lot,
      noEligible: empty.lot === null,
      anonymous: anonymousStatus,
      anonymousPanelData,
      anonymousSuppliers,
      anonymousOrder,
      browserChallenge: challenge,
      invalidDate: invalid.status(),
      writeRejected: write.status(),
      browserErrors: pageErrors.length,
      humidity,
    };
  } finally {
    await browser.close();
  }
}

verify().then(async (result) => {
  const text = JSON.stringify(result, null, 2) + "\n";
  await fs.writeFile(path.join(evidence, "native-browser.json"), text, { flag: "wx" });
  console.log(text);
}).catch((error) => {
  console.error(error.name + ": " + error.message);
  process.exitCode = 1;
});
