"use strict";

function chooseCalls(rows, minutesBySupplier, budget) {
  const suppliers = [...rows].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const names = new Set(suppliers.map(row => row.name));
  if (names.size !== suppliers.length || names.size !== Object.keys(minutesBySupplier).length ||
      !names.size || names.size > 16 || !Number.isInteger(budget) || budget < 0 || budget > 480) {
    throw new Error("Unsupported supplier set or budget");
  }
  for (const row of suppliers) {
    if (!Object.hasOwn(minutesBySupplier, row.name) || !Number.isInteger(row.overdue) || row.overdue < 0 ||
        !Number.isInteger(minutesBySupplier[row.name]) || minutesBySupplier[row.name] <= 0) {
      throw new Error("Unexpected supplier or duration");
    }
  }
  const slots = new Map([[0, { count: 0, names: [] }]]);
  for (const row of suppliers) {
    for (const [used, current] of [...slots]) {
      const total = used + minutesBySupplier[row.name];
      if (total > budget) continue;
      const next = { count: current.count + row.overdue, names: [...current.names, row.name] };
      const old = slots.get(total);
      if (!old || next.count > old.count || (next.count === old.count &&
          (next.names.length < old.names.length || (next.names.length === old.names.length && next.names.join("|") < old.names.join("|"))))) {
        slots.set(total, next);
      }
    }
  }
  const [used, winner] = [...slots].sort(([a, x], [b, y]) => y.count - x.count || a - b)[0];
  return { usedMinutes: used, overdueOrdersRepresented: winner.count, suppliersToCall: winner.names };
}

if (typeof module !== "undefined" && module.exports) module.exports = { chooseCalls };
if (typeof document !== "undefined" && document.getElementById("calculate-calls")) {
  const select = document.getElementById("call-budget");
  const output = document.getElementById("call-plan");
  function publishBudget(minutes) {
    document.dispatchEvent(new CustomEvent("call-selection", {detail:minutes}));
  }
  let version = 0;
  // The last plan shown, so the next comparison can name what changed.
  let shown = null;
  function changes(plan, minutes) {
    if (!shown || shown.minutes === minutes) return "";
    const added = plan.suppliersToCall.filter(name => !shown.names.includes(name));
    const removed = shown.names.filter(name => !plan.suppliersToCall.includes(name));
    if (!added.length && !removed.length) return ` Same suppliers as with ${shown.minutes} min.`;
    return ` Compared with ${shown.minutes} min: added ${added.join(", ") || "none"}; removed ${removed.join(", ") || "none"}.`;
  }
  select.addEventListener("change", () => {
    version++;
    publishBudget(null);
    output.textContent = "Budget changed. Select Compare call options to apply it.";
  });
  async function renderPlan() {
    const request = ++version;
    publishBudget(null);
    const minutes = Number(select.value);
    output.textContent = "Comparing supplier groups…";
    try {
      const sources = Promise.all(["supplier-performance", "call-windows.json"].map(async endpoint => {
        const response = await fetch("/api/chronos-sco/v1/" + endpoint, {cache: "no-store"});
        if (!response.ok) throw new Error("Data unavailable");
        return response.json();
      }));
      const [kpi, scenario] = await sources;
      if (request !== version) return;
      const plan = chooseCalls(kpi.suppliers, scenario.minutesBySupplier, minutes);
      output.textContent = plan.suppliersToCall.length
        ? `${plan.suppliersToCall.join(" · ")}. ${plan.usedMinutes} min of ${minutes} available. These suppliers account for ${plan.overdueOrdersRepresented} open overdue orders.${changes(plan, minutes)} A group, not a calling order.`
        : "No call fits the selected budget.";
      shown = {minutes, names: plan.suppliersToCall.slice()};
      publishBudget(minutes);
    } catch {
      if (request === version) output.textContent = "The supplier KPI and scenario must agree. Check the data and try again.";
    }
  }
  document.getElementById("calculate-calls").addEventListener("click", renderPlan);
}
