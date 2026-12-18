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
    byId("order-title").textContent = `${order.supplier} · Completed order, received late`;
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
        // The featured order is a historical, completed late delivery. It is
        // not one of the open overdue orders counted in the table.
        const button = element("button", "View a late delivery", action);
        button.type = "button";
        button.className = "panel-order-button";
        button.title = "Example of a completed order that arrived late. Open overdue orders are counted in the table, not listed.";
        button.setAttribute("aria-label", `View a completed order from ${supplier.name} that arrived late`);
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


// Shift handover. Use the same authenticated snapshots and policies as Today and Rescue Desk.
// No saved layouts or server-side PDF files. Only an explicit preview starts the extra reads.
(() => {
  const start = byId("shift-open");
  if (!start) return;
  const dialog = byId("shift-editor"), list = byId("shift-list"), status = byId("shift-message");
  const scenario = byId("shift-case"), minutes = byId("shift-minutes");
  const preview = byId("shift-preview"), print = byId("shift-print"), output = byId("shift-pages");
  const widgets = {
    expiry: ["Inventory risk", "Warehouse lots by expiry"],
    lot: ["PART004", "Expiry buckets and first eligible lot"],
    suppliers: ["Suppliers", "Punctuality and call priorities"],
    humidity: ["Outdoor humidity", "Observation and SCO issue"],
    rescue: ["Rescue Desk", "Compare simulated holds"],
    decision: ["Decision summary", "Recommended plan and deferred orders"]
  };
  let request, revision = 0;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const label = s => typeof s === "string" && s.trim().length > 0;
  const check = (condition, name) => { if (!condition) throw Error(name); };
  const nfmt = n => n.toLocaleString("en-US");
  const add = (parent, tag, value, cls) => {
    const item = element(tag, value, parent);
    if (cls) item.className = cls;
    return item;
  };
  const enabled = () => [...list.children].filter(row=>row.querySelector("input").checked).map(row=>row.dataset.key);
  function reset() {
    revision++;
    request?.abort();
    output.replaceChildren();
    print.disabled = true;
    const keys = enabled();
    preview.disabled = !keys.length;
    scenario.disabled = !keys.some(k=>k==="rescue" || k==="decision");
    minutes.disabled = !keys.includes("suppliers");
    status.textContent = keys.length ? "Preview to check the latest available data." : "Select at least one section.";
    [...list.children].forEach((row,i)=>{
      row.querySelector(".up").disabled = i===0;
      row.querySelector(".down").disabled = i===list.children.length-1;
    });
  }
  for (const [key,[name,hint]] of Object.entries(widgets)) {
    const row=add(list,"li","");
    row.dataset.key=key;
    const choice=add(row,"label",""), box=add(choice,"input","");
    box.type="checkbox";
    box.checked=true;
    const copy=add(choice,"span","");
    add(copy,"strong",name);
    add(copy,"small",hint);
    for(const dir of [-1,1]){
      const move=add(row,"button",dir<0?"↑":"↓",dir<0?"up":"down");
      move.type="button";
      move.setAttribute("aria-label","Move "+name+(dir<0?" up":" down"));
      move.addEventListener("click",()=>{
        if(dir<0) list.insertBefore(row,row.previousElementSibling);
        else list.insertBefore(row.nextElementSibling,row);
        reset();
        (move.disabled ? row.querySelector("button:enabled") : move).focus();
        status.textContent = name+" moved to position "+([...list.children].indexOf(row)+1)+". Preview again.";
      });
    }
  }
  dialog.addEventListener("change",reset);
  dialog.addEventListener("close",reset);
  start.addEventListener("click",()=>{
    minutes.value=byId("call-budget").value;
    reset();
    dialog.showModal();
  });
  byId("shift-close").addEventListener("click",()=>dialog.close());

  async function load(keys, hold, budget, signal) {
    const has = key=>keys.includes(key);
    const get = async (path, title) => {
      try {
        const response=await fetch(prefix+"/"+path,{cache:"no-store",signal});
        if(response.ok) return await response.json();
      } catch { /* No server details in the report. */ }
      throw Error(title);
    };
    const bi=await get("dashboard-data","Inventory");
    const {metrics:m,detail:d,scenarioDate:date,cutoff,location}=bi;
    check(bi.cube==="ChronosExpiryLots" && bi.kpi==="ChronosExpiryRisk" && label(location) &&
      /^\d{4}-\d\d-\d\d$/.test(date) && Date.parse(cutoff)-Date.parse(date)===21*86400000 &&
      [m.population,m.insideBuffer,m.expired,m.eligible,m.noStock,m.unknown].every(count) &&
      m.population===m.insideBuffer+m.eligible && d.product==="PART004" &&
      (m.population===0 ? m.percent==null : Number.isFinite(m.percent) && Math.abs(100*m.insideBuffer/m.population-m.percent)<0.01) &&
      ["expired","insideBuffer","eligible"].every(k=>count(d[k]) && d[k]<=m[k]),"Inventory");
    const [lot,sup,windows,rh,rescue]=await Promise.all([
      has("lot") && get("next-lot/"+encodeURIComponent(d.product)+"?"+new URLSearchParams({location,date}),"Lot"),
      has("suppliers") && get("supplier-performance","Supplier"),
      has("suppliers") && get("call-windows.json","Supplier"),
      has("humidity") && get("humidity-status","Humidity"),
      (has("rescue")||has("decision")) && get("rescue-preview?case="+encodeURIComponent(hold),"Rescue")
    ]);
    if(has("lot")) check(DeskScope.validLot(lot) && lot.product===d.product && lot.location===location &&
      lot.scenarioDate===date && lot.excludeThrough===cutoff && Boolean(lot.lot)===(d.eligible>0),"Lot");
    let plan;
    if(has("suppliers")){
      check(sup.location===location && sup.asOf===date && sup.cube==="ChronosSupplierOrders" && label(sup.kpi) &&
        sup.suppliers.every(s=>label(s.name)&&count(s.onTime)&&count(s.completed)&&s.onTime<=s.completed&&count(s.overdue)) &&
        ["completed","onTime"].every(k=>sup[k]===sup.suppliers.reduce((n,s)=>n+s[k],0)),"Supplier");
      plan=chooseCalls(sup.suppliers,windows.minutesBySupplier,budget);
    }
    if(has("humidity")) check(rh.state==="awaiting-observation" ||
      (rh.location===location && ["observed","stale"].includes(rh.state) && ["replay","live"].includes(rh.mode) &&
      [rh.relativeHumidity,rh.threshold].every(n=>Number.isFinite(n)&&n>=0&&n<=100) &&
      rh.aboveThreshold===(rh.relativeHumidity>=rh.threshold) && [rh.station,rh.observedAt,rh.kpi].every(label) &&
      (!rh.issue ? !rh.aboveThreshold : rh.issue.location===location && [rh.issue.status,rh.issue.uid].every(label))),"Humidity");
    let best;
    if(has("rescue")||has("decision")){
      check(DeskScope.compatible(rescue,hold) && rescue.order_map && count(rescue.baseline_ready) &&
        rescue.plans.every(p=>Array.isArray(p.deferred) && new Set(p.deferred).size===p.deferred.length &&
          p.deferred.every(id=>rescue.order_map.ids.includes(id)&&!rescue.order_map.ready_by_policy[p.policy].includes(id)) &&
          rescue.baseline_ready-p.deferred.length+p.added.length===p.ready),"Rescue");
      // Reconstruct the reference set independently from every alternative.
      // Equal counts do not prove that the same orders were deferred.
      let baseline;
      for(const p of rescue.plans){
        const ids=new Set(rescue.order_map.ready_by_policy[p.policy]);
        for(const id of p.added) check(ids.delete(id),"Rescue");
        for(const id of p.deferred) ids.add(id);
        baseline ??= ids;
        check(ids.size===rescue.baseline_ready && [...ids].every(id=>baseline.has(id)),"Rescue");
      }
      best=rescue.plans.find(p=>p.policy===rescue.best_observed?.policy);
      if(best) check(best.deferred.length===rescue.best_observed.deferred.length &&
        best.deferred.every(id=>rescue.best_observed.deferred.includes(id) && label(rescue.order_labels[id]?.customer)),"Rescue");
      if(best && has("decision")){
        // Every deferred ID must have one matching shortfall in both the
        // selected policy record and the summary returned by the solver.
        const detail=plan=>{
          const byOrder=new Map();
          for(const row of plan.shortages ?? []){
            const items=row?.items;
            check(best.deferred.includes(row?.order) && !byOrder.has(row.order) &&
              items && typeof items==="object" && !Array.isArray(items) && Object.keys(items).length>0 &&
              Object.entries(items).every(([sku,n])=>label(sku) && count(n) && n>0),"Rescue");
            byOrder.set(row.order,items);
          }
          check(byOrder.size===best.deferred.length,"Rescue");
          return byOrder;
        };
        const selected=detail(best), summary=detail(rescue.best_observed);
        for(const [id,items] of selected){
          const other=summary.get(id);
          check(Object.keys(items).length===Object.keys(other).length &&
            Object.entries(items).every(([sku,n])=>other[sku]===n),"Rescue");
        }
      }
    }
    return {bi,lot,sup,plan,rh,rescue,best,budget};
  }

  function build(keys,{bi,lot,sup,plan,rh,rescue,best,budget}) {
    const pages=document.createDocumentFragment();
    const m=bi.metrics, d=bi.detail;
    const source=bi.cube+"  /  "+bi.kpi;
    const rescueSource=rescue && "Simulation  /  "+rescue.name+"  /  Demand "+rescue.demand_commit.slice(0,12);
    const stats=(el,items)=>{
      const strip=add(el,"div","","sr-stats");
      for(const [name,n] of items) {
        const cell=add(strip,"div","");
        add(cell,"span",name);add(cell,"strong",String(n));
      }
    };
    const rows=(el,head,body)=>{
      const table=add(el,"table","");
      const tr=table.createTHead().insertRow();
      for(const t of head) add(tr,"th",t).scope="col";
      const tb=table.createTBody();
      for(const values of body) {
        const row=tb.insertRow();
        for(const v of values) add(row,"td",String(v));
      }
    };
    const panels={
      expiry(el){
        stats(el,[["Within 21 days",m.insideBuffer+" / "+m.population],["After cutoff",m.eligible],["Expired",m.expired]]);
        if(m.population){
          const bar=add(el,"progress","");
          bar.max=m.population;bar.value=m.insideBuffer;
          bar.setAttribute("aria-label","Share within buffer");
        }
        add(el,"p","Exclude expiry through "+bi.cutoff+" UTC. The ratio covers unexpired lots with stock only.");
        if(m.unknown) add(el,"p",m.unknown+" unclassified lots need review.");
        return "IRIS BI  /  "+source;
      },
      lot(el){
        const l=lot.lot;
        stats(el,[["Expired",d.expired],["Within buffer",d.insideBuffer],["After cutoff",d.eligible]]);
        add(el,"b",l ? "First eligible lot · "+nfmt(l.quantity)+" units · Expires "+l.expiresAt.slice(0,16).replace("T"," ")+" UTC" : "No eligible lot after "+bi.cutoff);
        if(l) add(el,"p","Lot ID  "+l.id);
        return "IRIS BI  /  "+bi.cube+"  /  "+lot.source+" · FEFO";
      },
      suppliers(el){
        add(el,"b",nfmt(sup.onTime)+" / "+nfmt(sup.completed)+" completed orders on time");
        rows(el,["Supplier","On time","Overdue","Call"],sup.suppliers.map(s=>[s.name,nfmt(s.onTime)+" / "+nfmt(s.completed),s.overdue,plan.suppliersToCall.includes(s.name)?"Yes":"—"]));
        add(el,"p",plan.usedMinutes+" of "+budget+" min · "+plan.overdueOrdersRepresented+" overdue orders represented. Call times are illustrative.");
        return "IRIS BI  /  "+sup.cube+"  /  "+sup.kpi;
      },
      humidity(el){
        if(rh.state==="awaiting-observation"){
          add(el,"b","Waiting for the first observation");
          add(el,"p","No humidity reading is available to assess.");
          return "SCO  /  Outdoor humidity";
        }
        const rounded=rh.relativeHumidity.toFixed(2);
        const reading=!rh.aboveThreshold && +rounded>=rh.threshold ? rh.relativeHumidity : rounded;
        stats(el,[["Outside",reading+"% RH"],["Alert at",rh.threshold+"% RH"],["Station",rh.station]]);
        add(el,"b",rh.state==="stale"?"Outdated reading · check timestamp":rh.aboveThreshold?"At or above threshold · check indoor conditions":"Below threshold");
        add(el,"p",rh.issue?"SCO issue · "+rh.issue.status+" · "+rh.issue.uid:"No issue linked to this reading.");
        return (rh.mode==="replay"?"Historical replay":"Latest ingestion")+"  /  "+rh.observedAt+"  /  "+rh.kpi;
      },
      rescue(el){
        add(el,"b",rescue.name+" · "+rescue.order_count+" open orders");
        rows(el,["Policy","Ready","Urgent","Deferred"],rescue.plans.map(p=>[p.policy,p.ready,p.retained+" / "+rescue.protected_ids.length,p.deferred.length]));
        add(el,"p",best?"Deferred orders were ready in the original plan of "+rescue.baseline_ready+".":"No safe plan · escalate the shortage.");
        return rescueSource;
      },
      decision(el){
        if(!best){
          add(el,"b","No safe plan · escalate the shortage");
          add(el,"p","At most "+Math.max(...rescue.plans.map(p=>p.retained))+" of "+rescue.protected_ids.length+" urgent orders remain ready across the tested plans.");
        }else{
          add(el,"b",best.policy+" · "+best.ready+" / "+rescue.order_count+" ready");
          add(el,"p",(rescue.order_count-best.ready)+" not ready in total · "+best.deferred.length+" deferred from the original "+rescue.baseline_ready+" ready.");
          if(best.deferred.length) {
            const missing=new Map(best.shortages.map(x=>[x.order,Object.entries(x.items).map(([sku,n])=>n+" × "+sku).join(", ")]));
            rows(el,["Deferred order","Shortfall","Order ID"],best.deferred.map(id=>[rescue.order_labels[id].customer,missing.get(id),id]));
          }
        }
        return rescueSource;
      }
    };
    let sheet;
    keys.forEach((key,i)=>{
      if(i%3===0) {
        sheet=add(pages,"div","","sr-sheet");
        const head=add(sheet,"div","","sr-head");
        add(head,"strong","CHRONOS SCO   /   SHIFT REPORT");
        add(head,"span",String(1+i/3).padStart(2,"0")+"   /   "+String(Math.ceil(keys.length/3)).padStart(2,"0"));
        add(sheet,"h3",bi.location+"   ·   "+bi.scenarioDate+" UTC");
        add(sheet,"p","Inventory snapshot · Read only · Plans are simulations. Nothing is reserved or shipped.");
      }
      const card=add(sheet,"div","","sr-card");
      add(card,"h4",String(i+1).padStart(2,"0")+"    "+widgets[key][0]);
      add(card,"small",panels[key](card));
    });
    return pages;
  }
  preview.addEventListener("click",async()=>{
    reset();
    const id=revision, keys=enabled();
    const controller=request=new AbortController();
    const timer=setTimeout(()=>controller.abort(),30000);
    preview.disabled=true;
    status.textContent="Checking IRIS BI and SCO data…";
    try{
      const data=await load(keys,scenario.value,+minutes.value,controller.signal);
      if(id!==revision)return;
      output.replaceChildren(build(keys,data));
      print.disabled=false;
      status.textContent="Preview ready. Choose Save as PDF in the print dialog. Use A4, default scale and turn off headers and footers.";
      output.focus();
    }catch(error){
      if(id!==revision)return;
      controller.abort();
      const name=["Inventory","Lot","Supplier","Humidity","Rescue"].includes(error.message)?error.message:"Report";
      status.textContent=name+" data missing or inconsistent. Check the source and preview again.";
    }finally{
      clearTimeout(timer);
      if(id===revision)preview.disabled=false;
    }
  });
  const paper=add(document.body,"div","");
  paper.id="shift-paper";
  window.addEventListener("beforeprint",()=>{
    if(!dialog.open)return;
    if(print.disabled || !output.children.length)paper.textContent="Preview a valid shift report before printing.";
    else paper.replaceChildren(...Array.from(output.children,n=>n.cloneNode(true)));
  });
  window.addEventListener("afterprint",()=>paper.replaceChildren());
  print.addEventListener("click",()=>{if(!print.disabled && output.children.length)window.print();});
})();
