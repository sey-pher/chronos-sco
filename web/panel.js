"use strict";

const prefix = "/api/chronos-sco/v1";
const byId = (id) => document.getElementById(id);

async function paintPanel() {
  const status = byId("panel-status");
  try {
    const response = await fetch(`${prefix}/dashboard-data`, { cache: "no-store" });
    if (!response.ok) throw new Error("SCO dashboard data is unavailable. Check the cube build and Business KPI.");
    const report = await response.json();
    const { metrics, detail, scenarioDate, cutoff, location, cube, kpi } = report;
    byId("today").textContent = "Today at " + location;
    byId("site").textContent = "Site  " + location;
    byId("stamp").textContent = "Snapshot  " + scenarioDate;
    segments("product-bar", {danger:detail.expired, warn:detail.insideBuffer, good:detail.eligible});
    byId("snapshot").textContent = `${location} · ${scenarioDate} UTC snapshot · Cutoff ${cutoff}`;
    byId("kpi-ratio").textContent = `${metrics.insideBuffer} of ${metrics.population} lots`;
    byId("kpi-percent").textContent = metrics.population ? `${metrics.percent.toFixed(2)}%` : "No stock in scope";
    byId("risk-bar").value = metrics.percent ?? 0;
    byId("tot-expired").textContent = metrics.expired;
    byId("tot-buffer").textContent = metrics.insideBuffer;
    byId("tot-eligible").textContent = metrics.eligible;
    byId("tot-zero").textContent = metrics.noStock;
    byId("part-expired").textContent = detail.expired;
    byId("part-buffer").textContent = detail.insideBuffer;
    byId("part-eligible").textContent = detail.eligible;
    const lotRoute = `${prefix}/?${new URLSearchParams({ product: detail.product, date: scenarioDate, location })}`;
    byId("part-open").href = lotRoute;
    byId("case-open").href = lotRoute;
    byId("case-action").hidden = false;
    byId("panel-source").textContent = `SCO Business KPI ${kpi} · IRIS cube ${cube}`;
    byId("panel-content").hidden = false;
    status.hidden = true;
  } catch (error) {
    status.textContent = error.message;
  }
}

paintPanel();

function element(name, text, parent) {
  const node = document.createElement(name);
  node.textContent = text;
  parent.append(node);
  return node;
}

async function readJson(path) {
  const response = await fetch(`${prefix}/${path}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`SCO returned HTTP ${response.status}.`);
  return response.json();
}

async function openOrder(id, button) {
  const status = byId("order-status");
  const section = byId("supplier-order");
  button.disabled = true;
  section.hidden = true;
  status.textContent = "Reading the purchase order from SCO…";
  try {
    const order = await readJson(`purchase-orders/${encodeURIComponent(id)}`);
    byId("order-title").textContent = `${order.supplier} · Delayed purchase order`;
    byId("order-id").textContent = order.id;
    byId("order-dates").textContent = `Due ${order.dueOn} · Fully received ${order.completedOn} · ${order.daysLate} days late`;
    byId("lot-context").textContent = `Lot availability is checked for ${order.location} on ${order.asOf} UTC. Received quantities above describe the historical order.`;
    const lines = byId("order-lines");
    lines.replaceChildren();
    for (const line of order.lines) {
      const item = element("li", "", lines);
      element("strong", `${line.product} · ${line.received} units received of ${line.required}`, item);
      const receipts = element("ul", "", item);
      for (const receipt of line.receipts) {
        element("li", `${receipt.receivedOn} · ${receipt.quantity} received · Shipment ${receipt.shipmentId}`, receipts);
      }
      const link = element("a", `Find eligible ${line.product} lot →`, item);
      link.className = "chronos-primary panel-link panel-open";
      link.href = `${prefix}/?${new URLSearchParams({ product: line.product, date: order.asOf, location: order.location })}`;
    }
    status.textContent = "";
    section.hidden = false;
    byId("order-title").focus();
  } catch {
    status.textContent = "SCO could not load this purchase order. Try again.";
  } finally {
    button.disabled = false;
  }
}

async function paintSuppliers() {
  const status = byId("supplier-status");
  try {
    const report = await readJson("supplier-performance");
    byId("supplier-total").textContent = `${report.onTime.toLocaleString("en-US")} of ${report.completed.toLocaleString("en-US")} orders`;
    byId("supplier-percent").textContent = report.completed ? `${(100 * report.onTime / report.completed).toFixed(2)}% on time` : "No completed orders";
    const overdue = report.suppliers.filter(s => s.overdue > 0);
    attention("vendors", overdue.length ? "warning" : "ok", overdue.length + (overdue.length===1?" supplier":" suppliers") + " with open overdue orders",
      overdue.length ? "Plan supplier calls in the time available." : "No overdue orders to follow up.");
    byId("supplier-source").textContent = `SCO Business KPI ${report.kpi} · IRIS cube ${report.cube}`;
    const rows = byId("supplier-rows");
    for (const supplier of report.suppliers) {
      const row = element("tr", "", rows);
      element("th", supplier.name, row).scope = "row";
      element("td", supplier.completed ? `${supplier.onTime} of ${supplier.completed} (${(100 * supplier.onTime / supplier.completed).toFixed(2)}%)` : "—", row);
      element("td", supplier.overdue, row).className=supplier.overdue ? "due" : "";
      const action = element("td", "", row);
      if (supplier.featuredOrderId) {
        const button = element("button", "Open delayed order", action);
        button.type = "button";
        button.className = "panel-order-button";
        button.setAttribute("aria-label", `Open delayed order for ${supplier.name}`);
        button.addEventListener("click", () => openOrder(supplier.featuredOrderId, button));
      }
    }
    status.hidden = true;
    byId("supplier-content").hidden = false;
  } catch {
    status.textContent = "The supplier KPI is unavailable. Check the SCO supplier build.";
    attention("vendors","unknown","Supplier data unavailable","Check the KPI before planning calls.");
  }
}

paintSuppliers();

let humidityVersion=0;
async function paintHumidity() {
  const request=++humidityVersion;
  const status = byId("humidity-status");
  status.hidden=false;
  status.textContent="Reading weather status from SCO…";
  byId("humidity-content").hidden=byId("humidity-issue").hidden=true;
  for (const id of ["humidity-reading","humidity-condition","humidity-observation",
    "humidity-issue-description","humidity-issue-uid","humidity-issue-status"]) byId(id).textContent="";
  attention("rh","unknown","Outdoor humidity","Checking the latest observation…");
  try {
    const report = await readJson("humidity-status");
    if(request!==humidityVersion) return;
    if (report.state === "awaiting-observation") {
      attention("rh","unknown","Outdoor humidity","Waiting for the first observation.");
      status.textContent = "Waiting for the first NWS observation.";
      return report;
    }
    if (!["observed","stale"].includes(report.state) || !["replay","live"].includes(report.mode) ||
        ![report.relativeHumidity,report.threshold].every(x=>Number.isFinite(x)&&x>=0&&x<=100) ||
        report.aboveThreshold!==(report.relativeHumidity>=report.threshold)) throw new Error("Invalid observation");
    const rounded = report.relativeHumidity.toFixed(2);
    const reading = !report.aboveThreshold && Number(rounded) >= report.threshold ? report.relativeHumidity : rounded;
    const stale=report.state==="stale";
    const state=stale?"unknown":report.aboveThreshold?"warning":"ok";
    byId("humidity-content").dataset.state=state;
    attention("rh",state,stale?"Outdated humidity reading":report.aboveThreshold?"Outdoor humidity risk":"Outdoor humidity below threshold",
      (report.mode==="replay"?"Replay · ":"")+reading+"% RH · "+(stale?"Check the timestamp.":report.aboveThreshold?"Check indoor conditions before acting.":"Outdoor observation only."));
    byId("humidity-reading").textContent = `${reading}% RH`;
    byId("humidity-condition").textContent = report.state === "stale" ? "Observation out of date"
      : report.aboveThreshold ? "At or above alert threshold" : "Below alert threshold";
    const origin = report.mode === "replay" ? "Historical replay" : "Latest ingestion";
    byId("humidity-observation").textContent = `${origin} · ${report.observedAt} · ${report.station} · Alert at ${report.threshold}% RH`;
    byId("humidity-source").href = report.source;
    byId("humidity-kpi").textContent = `SCO Business KPI ${report.kpi}`;
    if (report.issue) {
      byId("humidity-issue-description").textContent = report.issue.description;
      byId("humidity-issue-uid").textContent = report.issue.uid;
      byId("humidity-issue-status").textContent = report.issue.status;
      byId("humidity-issue").hidden = false;
    }
    byId("humidity-content").hidden = false;
    status.hidden = true;
    return report;
  } catch {
    if(request!==humidityVersion) return;
    status.textContent = "SCO humidity status is unavailable.";
    attention("rh","unknown","Humidity data unavailable","No current reading to assess.");
  }
}

document.querySelector('a[href="#humidity-title"]').addEventListener("click",paintHumidity);
paintHumidity();

function attention(id,state,title,note){
  byId("attention-"+id).dataset.state=state;
  const key=id==="vendors"?"vendor":id;
  byId(key+"-title").textContent=title;
  byId(key+"-note").textContent=note;
  const count=document.querySelectorAll(".attention li[data-state=warning]").length;
  byId("badge").textContent=count;
  byId("badge").hidden=!count;
  byId("badge").setAttribute("aria-label",count+" alerts");
}

function segments(id,parts){
  const bar=byId(id);
  bar.replaceChildren();
  for(const [color,value] of Object.entries(parts)){
    if(value>0){
      const segment=element("i","",bar);
      segment.className=color;
      segment.style.flexGrow=String(value);
    }
  }
}
