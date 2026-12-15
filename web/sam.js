"use strict";

const samForm = document.querySelector("#sam-form");
const samScenarioToggle = document.getElementById("sam-scenario-toggle");
const samPriority = document.getElementById("sam-priority");

samPriority.addEventListener("change", () => {
  document.getElementById("sam-content").hidden = true;
  samText("sam-status", "Priority changed. Select Load preparation plan to apply it.");
});

function samText(id, value) {
  document.getElementById(id).textContent = value;
}

function samUnits(value) {
  return `${value} ${value === 1 ? "unit" : "units"}`;
}

function samLot(lot) {
  const item = document.createElement("li");
  item.textContent = `Lot ${lot.lot} · ${lot.remaining_for_order} of ${samUnits(lot.stock_units)} left · expires ${lot.expiry.replace("T", " ")} UTC`;
  if (lot.earlier_allocations.length) {
    const assignments = document.createElement("ul");
    for (const prior of lot.earlier_allocations) {
      const row = document.createElement("li");
      row.textContent = `${prior.customer_name} · ${samUnits(prior.units)} allocated earlier in this plan · order ${prior.order}`;
      assignments.append(row);
    }
    item.append(assignments);
  }
  return item;
}

function samShortage(component, units, eligible) {
  const row = document.createElement("li");
  row.textContent = `${component} · missing ${samUnits(units)}`;
  if (!eligible.length) {
    row.append(" · no in-stock lot clears the shipping buffer");
    return row;
  }

  const featured = eligible.at(-1);
  const prior = featured.earlier_allocations.at(-1);
  const description = document.createElement("p");
  description.className = "hint";
  description.textContent = `Latest-expiring eligible lot ends in ${featured.lot.slice(-3)} · ${samUnits(featured.remaining_for_order)} left`;
  if (prior) {
    description.append(` · ${prior.customer_name} · ${samUnits(prior.units)} allocated earlier in this plan`);
  }
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "View all eligible lots and allocations";
  const lots = document.createElement("ul");
  lots.append(...eligible.map(samLot));
  details.append(summary, lots);
  row.append(description, details);
  return row;
}

function showSamShipment(shipment) {
  document.getElementById("sam-inbound").hidden = !shipment;
  if (!shipment) return;
  samText("sam-inbound-summary", `${shipment.supplier} · ${samUnits(shipment.units)} of ${shipment.item} · ${shipment.status}`);
  samText("sam-shipped", shipment.shipped_on || "Not recorded");
  samText("sam-eta", shipment.estimated_on || "Not recorded");
  samText("sam-delivered", shipment.delivery_date || "Not recorded");
  samText("sam-inbound-effect", `${shipment.units_in_plan_from_shipment} incoming units added from this shipment. The plan uses on-hand SCO stock.`);
  samText("sam-shipment-id", shipment.shipment);
}

function setSamScenario(expanded) {
  samScenarioToggle.setAttribute("aria-expanded", String(expanded));
  samScenarioToggle.textContent = expanded ? "Reset simulation" : samScenarioToggle.dataset.label;
  document.getElementById("sam-scenario-results").hidden = !expanded;
}

function showSamScenario(plan) {
  const scenario = plan.what_if;
  document.getElementById("sam-scenario").hidden = !scenario;
  if (!scenario) return;
  samScenarioToggle.dataset.label = `Simulate ${samUnits(scenario.extra_units)} of ${scenario.item}`;
  setSamScenario(false);
  samText("sam-assumption", `Adds ${samUnits(scenario.extra_units)} to a virtual copy of lot ${scenario.lot.slice(-3)}. Both results use the same stock reading. The simulation makes no reservations.`);
  samText("sam-base-ready", `${plan.summary.orders_fully_packable} of ${plan.order_count}`);
  samText("sam-simulated-ready", `${scenario.orders_fully_packable} of ${plan.order_count}`);
  samText("sam-compare-customer", plan.focus.customer_name);
  samText("sam-simulated-focus", scenario.focus_ready ? "Ready to pack" : "Blocked");
}

samScenarioToggle.addEventListener("click", () => {
  setSamScenario(samScenarioToggle.getAttribute("aria-expanded") === "false");
});

function showSamChanges(id, orders, status) {
  const list = document.getElementById(id);
  list.replaceChildren();
  if (!orders.length) {
    const row = document.createElement("li");
    row.textContent = "None";
    list.append(row);
  }
  const labels = orders.map(order => `${order.customer_name} · ${order.request_ship_date} · ${status}`);
  const counts = new Map();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);

  for (const [index, order] of orders.entries()) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "panel-order-button sam-change-button";
    const label = labels[index];
    button.textContent = counts.get(label) > 1 ? `${label} · Order ${order.order}` : label;
    button.addEventListener("click", () => loadSamPlan("protected", order.order));
    row.append(button);
    list.append(row);
  }
}

function showSamComparison(plan) {
  const comparison = plan.comparison;
  document.getElementById("sam-protected").hidden = !comparison;
  if (!comparison) return;

  const retained = comparison.retained_protected_order_ids.length;
  const required = comparison.protected_order_ids.length;
  const remainder = comparison.bottleneck_item
    ? ` The remaining orders are considered by lowest ${comparison.bottleneck_item} use first.`
    : "";
  samText("sam-protection", `${retained} of ${required} orders kept ready through ${comparison.protected_through} (inclusive).${remainder}`);
  samText("sam-deadline-ready", comparison.baseline.orders_fully_packable);
  samText("sam-protected-ready", plan.summary.orders_fully_packable);
  samText("sam-deadline-baskets", comparison.baseline.baskets_in_fully_packable_orders);
  samText("sam-protected-baskets", plan.summary.baskets_in_fully_packable_orders);
  samText("sam-change-summary", `${comparison.added.length} newly ready · ${comparison.deferred.length} deferred`);
  showSamChanges("sam-added", comparison.added, "Newly ready");
  showSamChanges("sam-deferred", comparison.deferred, "Deferred");
}

function showSamPlan(plan) {
  if(plan.policy==="protected" && plan.comparison){
    const {comparison,summary,order_count:total}=plan;
    const ready=summary.orders_fully_packable, blocked=summary.orders_blocked;
    samText("demand","CrunchCo · "+total+" open orders");
    samText("count",total);
    samText("ready",ready);
    samText("blocked",blocked);
    samText("kept",comparison.retained_protected_order_ids.length+" / "+comparison.protected_order_ids.length);
    segments("pack-bar",{good:ready,neutral:blocked});
    samText("key-ready","Ready "+ready);
    samText("key-blocked","Blocked "+blocked);
    if(comparison.bottleneck_item==="PART001"){
      samText("hold-title","Critical PART001 lot");
      samText("hold-note","Simulate a hold to see which orders stay ready.");
    }
    document.getElementById("packing-data").hidden=false;
    document.getElementById("overview-status").hidden=true;
  }
  const focus = plan.focus;
  const shortages = Object.entries(focus.shortages);
  samText("sam-orders", plan.order_count);
  samText("sam-ready", plan.summary.orders_fully_packable);
  samText("sam-blocked", plan.summary.orders_blocked);
  samText("sam-overdue-ready", plan.summary.fully_packable_orders_already_past_requested_ship_date);
  samText("sam-source", `${plan.warehouse} · through ${plan.through} · inventory from SCO · orders and recipes from the CrunchCo snapshot (${plan.scenario_date_utc} UTC) · no stock reserved`);
  samText("sam-customer", `${focus.customer_name} · ${shortages.length ? "Blocked" : "Ready to pack"}`);
  samText("sam-due", `Requested ship date ${focus.request_ship_date} · excludes lots expiring on or before ${focus.expires_after} (UTC) · order ${focus.order}`);
  const rows = document.getElementById("sam-components");
  rows.replaceChildren();
  for (const [component, units] of shortages) {
    rows.append(samShortage(component, units, focus.eligible_lots_for_shortages[component]));
  }
  for (const allocation of focus.allocations) {
    const row = document.createElement("li");
    row.textContent = `${allocation.item} · ${samUnits(allocation.units)} from lot ${allocation.lot}`;
    rows.append(row);
  }
  showSamShipment(plan.inbound_shipment);
  showSamScenario(plan);
  showSamComparison(plan);
  document.getElementById("sam-content").hidden = false;
}

async function loadSamPlan(policy, order) {
  const button = samForm.querySelector("button");
  if (button.disabled) return;
  const query = new URLSearchParams({ priority: policy });
  if (order) query.set("order", order);
  samPriority.value = policy;
  button.disabled = samPriority.disabled = true;
  const content = document.getElementById("sam-content");
  const detail = document.getElementById("sam-order");
  const options = content.querySelectorAll(".sam-change-button");
  // Keep the list available for a retry, but never show an earlier order
  // while a new selection is pending or after its request fails.
  for (const option of options) option.disabled = true;
  detail.hidden = true;
  detail.open = false;
  samText("sam-customer", "");
  samText("sam-due", "");
  document.getElementById("sam-components").replaceChildren();
  if (!order) content.hidden = true;
  samText("sam-status", "Reading SCO inventory and comparing open orders…");
  try {
    const response = await fetch(`/api/chronos-sco/v1/preparation-plan?${query}`, {
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Plan request failed");
    const plan = await response.json();
    if (plan.policy !== policy) throw new Error("Priority mismatch");
    if (!plan.focus?.order || (order && plan.focus.order !== order)) throw new Error("Order mismatch");
    showSamPlan(plan);
    detail.hidden = false;
    if (order) {
      detail.open = true;
      document.getElementById("sam-customer").focus();
    }
    samText("sam-status", "Preparation plan calculated. Priority: " + samPriority.selectedOptions[0].textContent + ".");
  } catch (error) {
    if(policy==="protected" && !order){
      document.getElementById("packing-data").hidden=true;
      document.getElementById("overview-status").hidden=false;
      samText("overview-status","Plan unavailable. Retry under Preparation plan.");
      samText("demand","");
    }
    samText("sam-status", error.name === "TimeoutError"
      ? "The SCO preparation plan took too long. Try again."
      : "The preparation plan is unavailable. Check the SCO connection and retry.");
  } finally {
    for (const option of options) option.disabled = false;
    button.disabled = samPriority.disabled = false;
  }
}

samForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void loadSamPlan(samPriority.value);
});
void loadSamPlan("protected");
