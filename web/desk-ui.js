"use strict";

(() => {
  const base = "/api/chronos-sco/v1/";
  function inventoryPath(intent) {
    const filter=intent.appliedLot;
    const params=new URLSearchParams(filter ? {location:filter.location,date:filter.date} : {});
    if(intent.recorded) params.set("recorded","1");
    const query=params.toString();
    return "next-lot/"+encodeURIComponent(intent.product)+(query ? "?"+query : "");
  }
  function sourceLinks(intent, evidence) {
    switch (intent.topic) {
      case "calls": return [["Supplier KPI", "supplier-performance"], ["Call durations", "call-windows.json"]];
      case "suppliers": return [["Supplier KPI", "supplier-performance"]];
      case "order": return [["Purchase order", "purchase-orders/" + encodeURIComponent(evidence.order.id)]];
      case "lot": {
        const {product, location, scenarioDate: date} = evidence.lot;
        if(intent.recorded) return [["SCO inventory and first eligible lot",inventoryPath(intent)]];
        return [["Open this lot lookup", "?" + new URLSearchParams({product, location, date})]];
      }
      case "dashboard": return [["Inventory KPI", "dashboard-data"]];
      case "humidity": return [["Observation record", "humidity-status"]];
      case "resilience": return [["Scenario results", "resilience-preview"]];
      case "rescue": return [intent.rescueCase,intent.reference,intent.additionalLots?"critical":null].filter(Boolean).map(key=>
        ["Rescue comparison", "rescue-preview?case="+key]);
      case "receipt": return [["Verified receipt", "dispatch-receipt/" + intent.rule]];
      default: return [];
    }
  }

  function node(tag, parent, text, cls) {
    const item = document.createElement(tag);
    if (text) item.textContent = text;
    if (cls) item.className = cls;
    parent.append(item);
    return item;
  }
  function button(parent, text) {
    const item = node("button", parent, text);
    item.type = "button";
    return item;
  }

  const launch = button(document.querySelector(".top"), "Ask Sam’s desk");
  const icon=document.createElementNS("http://www.w3.org/2000/svg","svg");
  icon.setAttribute("viewBox","0 0 24 24");
  icon.setAttribute("aria-hidden","true");
  const outline=document.createElementNS(icon.namespaceURI,"path");
  outline.setAttribute("d","M3 4h18v13H9l-6 4z");
  icon.append(outline);
  launch.prepend(icon);
  launch.id = "desk-launch";
  // All five views share this delivery boundary. Do not present a failed
  // script load as a missing SCO record, or offer a button that cannot work.
  if (!globalThis.ScoAssistant?.interpret || !globalThis.ScoAssistant?.answer ||
      !globalThis.DeskScope?.constraints || !globalThis.DeskScope?.stabilityScope || typeof chooseCalls !== "function") {
    const unavailable="Chat unavailable. Reload the page.";
    for (const control of [launch,document.getElementById("ask-orders")]) {
      if (!control) continue;
      control.disabled=true;
      control.textContent=unavailable;
      control.title="The chat files did not load. Other warehouse views remain available.";
    }
    return;
  }
  launch.setAttribute("aria-expanded", "false");
  launch.setAttribute("aria-controls", "desk-panel");
  const panel = node("aside", document.body);
  panel.id = "desk-panel";
  panel.setAttribute("aria-labelledby", "desk-title");
  panel.hidden = true;
  const top = node("div", panel, "", "desk-top");
  node("h2", top, "Sam’s desk").id = "desk-title";
  const close = button(top, "Close");
  node("p", panel, "Ask about the selected plan, lots or supplier calls. Read-only.", "desk-note");
  const contextLine=node("p",panel);
  contextLine.id="desk-context";
  contextLine.setAttribute("aria-live","polite");
  const entries = node("div", panel);
  entries.id = "desk-entries";
  entries.setAttribute("role", "log");
  entries.setAttribute("aria-label", "Conversation");
  entries.setAttribute("aria-live", "polite");
  const suggestions = node("div", panel, "", "desk-chips");
  const form = node("form", panel);
  const label = node("label", form, "Your question");
  const input = node("input", form);
  input.id = "desk-question";
  label.htmlFor = input.id;
  input.autocomplete = "off";
  input.maxLength = 360;
  input.placeholder = "Ask about this view";
  const actions = node("div", form, "", "desk-actions");
  const reset = button(actions, "New conversation");
  const send = node("button", actions, "Send", "desk-send");
  send.type = "submit";
  let context = null, active = null, selection = null;
  // Only a completed comparison supplies context. Fetch its evidence again on each question.
  function invalidate(){
    context=DeskScope.retainPopulation(context,null);
    if (active) {
      active.abort();
      active=null;
      busy(false);
      const last=entries.lastElementChild?.querySelector(".desk-reply");
      if (last) last.textContent="The selection changed. Ask again for the new selection.";
    }
  }
  function applyRescueSelection(detail){
    const previous=active ? null : context;
    const oldSelection=selection;
    invalidate();
    selection=detail ? {topic:"rescue",rescueCase:detail.rescueCase,policy:detail.policy} : null;
    context=DeskScope.retainPopulation(context,DeskScope.reselect(previous,oldSelection,selection));
    refresh();
  }
  document.addEventListener("rescue-selection",({detail})=>applyRescueSelection(detail));
  let catalog, lotTouched=!!window.chronosLotTouched, callMinutes=null;
  document.addEventListener("call-selection",({detail})=>{
    invalidate();
    callMinutes=detail;
    refresh();
  });

  async function resolveIntent(question, previous, signal) {
    const screen=view==="rescue" ? selection || {topic:"rescue",pending:true} :
      view==="dashboard" ? {callMinutes} :
      view==="index" && window.chronosLotSelection ? {topic:"lot",...window.chronosLotSelection} :
      view==="dispatch" ? {topic:"receipt",rule:document.querySelector("#rule").value} :
      view==="resilience" ? {topic:"resilience",world:document.querySelector("#world").selectedIndex} : null;
    if(screen)Object.freeze(screen);
    const parse=q=>ScoAssistant.interpret(q,previous,screen);
    let local=parse(question);
    if (view==="index" && !screen && (lotTouched || !/\bPART\d+\b/i.test(question)) && (local.topic==="lot" || local.breakdown || local.reason==="lot-scope"))
      return {topic:"unsupported",reason:"apply-lookup"};
    if (globalThis.DeskLanguage?.asksAboutPastCalls(question,previous) &&
        (local.topic==="calls" || /\b(?:outreach|calls?|calling|called|phoned?|contacted)\b/i.test(question)))
      return {topic:"unsupported",reason:"call-history"};
    // Consult the semantic selector before an apparent local success can
    // bypass it. No provider path for writes, unrelated queries or pending UI.
    const population=view==="rescue" && !screen.pending &&
      (local.topic==="rescue" || ["population-scope","population"].includes(local.reason)) &&
      globalThis.DeskLanguage?.populationProjection(question,previous);
    if (!population && (local.reason || !globalThis.DeskLanguage || screen?.pending || local.recorded)) return local;
    const known=local.topic!=="unsupported";
    // Keep a verified local interpretation for explicit call-planning questions.
    // The configured provider may classify this paraphrase.
    const plan=/^which (?:partners|suppliers) (?:merit|are worth) outreach (?:in|within) (ten|twenty|thirty) minutes[?!.]?$/i.exec(question.trim().replace(/\s+/g," "));
    if (plan && !known) {
      const minutes={ten:10,twenty:20,thirty:30}[plan[1].toLowerCase()];
      local={...ScoAssistant.interpret("Who should I call in "+minutes+" minutes?",previous),localCallPlan:true};
    }
    const projection=population || DeskLanguage.project(question, previous);
    if (!projection) return local;
    // Keep the original reading intact on abstention, mismatch or transport error.
    // Never use a reduced projection to replace a different verified operation.
    function compatible(option) {
      if (!known) return true;
      const canonical=parse(option.question);
      if (canonical.topic!==local.topic) return false;
      // The label establishes a budget, never who to call or which details
      // to show. Keep those operands on the original turn.
      if (local.topic==="calls") return local.budget===canonical.budget;
      return JSON.stringify(canonical)===JSON.stringify(local);
    }
    const boundary=new AbortController();
    const cancel=()=>boundary.abort();
    if (signal.aborted) return local;
    signal.addEventListener("abort",cancel,{once:true});
    const timer=setTimeout(cancel,30000);
    const controls={mode:"same-origin", credentials:"same-origin", cache:"no-store", redirect:"error", signal:boundary.signal};
    try {
      if (!population) {
        if (!catalog) {
          const description=await fetch(base+"desk-language.json",controls);
          if (!description.ok) return local;
          catalog=await description.json();
        }
        if (!DeskLanguage.candidates(projection,catalog).some(id=>
            DeskLanguage.accepted(projection,catalog,id) && compatible(catalog.options[id]))) return local;
        // This fallback uses the same validated intent and evidence pipeline.
        // It never replaces a local refusal or changes what leaves the browser.
        const fallback=DeskLanguage.localReading(question,previous,catalog);
        if(fallback && local.topic==="unsupported" && !local.reason){
          const resolved=parse(fallback.question);
          if(resolved.topic===(fallback.topic==="context"?previous?.topic:fallback.topic)){
            if (resolved.topic==="lot" && view==="index" && !screen && lotTouched)
              return {topic:"unsupported",reason:"apply-lookup"};
            local={...resolved,localReading:fallback.question};
          }
        }
      }
      const response=await fetch(base+"assistant-intent",{...controls,method:"POST",
        headers:{"Content-Type":"application/json","X-Chronos-Desk":"1"},body:JSON.stringify(projection)});
      if (!response.ok) return local;
      const result=await response.json();
      if (!result || typeof result!=="object" || Object.keys(result).length!==1 || !Object.hasOwn(result,"choice")) return local;
      if(population) {
        const checked=DeskLanguage.reconcilePopulation(local,result.choice,previous);
        return ["changed","unchanged","uncertain"].includes(result.choice) ? {...checked,apiScope:true} : checked;
      }
      const chosen=DeskLanguage.accepted(projection,catalog,result.choice);
      if (!chosen || !compatible(chosen)) return local;
      const resolved=parse(chosen.question);
      if (resolved.topic!==(chosen.topic==="context" ? previous?.topic : chosen.topic)) return local;
      if (resolved.topic==="lot" && view==="index" && !screen && lotTouched)
        return {topic:"unsupported",reason:"apply-lookup"};
      const applied=known ? local : resolved;
      return {...applied,languageMatch:applied.topic==="calls" ?
        "Supplier call window of "+applied.budget+" minutes" : chosen.question};
    } catch { return local; }
    finally {
      clearTimeout(timer);
      signal.removeEventListener("abort",cancel);
    }
  }

  const narrow=matchMedia("(max-width:1180px)");
  function updateLayout(){
    const modal=narrow.matches && !panel.hidden;
    for (const surface of document.querySelectorAll(".rail,.top,main,.skip")) surface.inert=modal;
    panel.setAttribute("role",modal?"dialog":"complementary");
    if(modal)panel.setAttribute("aria-modal","true");else panel.removeAttribute("aria-modal");
  }
  narrow.addEventListener("change",updateLayout);
  let invoker=launch;
  function setOpen(open,trigger=launch) {
    if(open) invoker=trigger;
    panel.hidden = !open;
    document.body.classList.toggle("chatting",open);
    updateLayout();
    if(open)refresh();
    launch.setAttribute("aria-expanded", String(open));
    (open ? input : invoker.getClientRects().length ? invoker : launch).focus();
  }
  launch.addEventListener("click", () => setOpen(panel.hidden));
  close.addEventListener("click", () => setOpen(false));
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); }
  });

  async function evidenceFor(intent, signal) {
    async function read(path) {
      const response = await fetch(base + path, {method: "GET", credentials: "same-origin", mode: "same-origin",
        redirect: "error", cache: "no-store", signal});
      if (!response.ok) throw new Error("SCO evidence unavailable");
      return response;
    }
    const json = async path => (await read(path)).json();
    switch (intent.topic) {
      case "dashboard": return {dashboard: await json("dashboard-data")};
      case "suppliers": return {suppliers: await json("supplier-performance")};
      case "order": {
        const suppliers = await json("supplier-performance");
        const query = String(intent.supplier || "").toLowerCase();
        const matches = query ? suppliers.suppliers.filter(row => row.name.toLowerCase().includes(query)) : [];
        const id = matches.length === 1 && matches[0].featuredOrderId;
        if (!id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return {suppliers};
        return {suppliers, order: await json("purchase-orders/" + encodeURIComponent(id))};
      }
      case "calls": {
        const [suppliers, windows] = await Promise.all([json("supplier-performance"), json("call-windows.json")]);
        const plan=minutes=>chooseCalls(suppliers.suppliers, windows.minutesBySupplier,minutes);
        return {suppliers, calls:plan(intent.budget),
          previousCalls:Number.isInteger(intent.previousBudget)?plan(intent.previousBudget):null};
      }
      case "lot": {
        if (!/^PART[0-9]{3,8}$/i.test(intent.product)) return {};
        const filter=intent.appliedLot;
        const lot=await json(inventoryPath(intent));
        if(filter && (lot.location!==filter.location || lot.scenarioDate!==filter.date))return {};
        return {lot};
      }
      case "humidity":
        return {humidity: view==="dashboard" && typeof paintHumidity==="function"
          ? await paintHumidity() : await json("humidity-status")};
      case "resilience": return {resilience: await json("resilience-preview")};
      case "rescue": {
        if (!["critical","severe","no-impact"].includes(intent.rescueCase)) return {};
        const [rescue, dashboard] = await Promise.all([json("rescue-preview?case=" + intent.rescueCase), json("dashboard-data")]);
        if(!rescue?.order_map || !DeskScope.compatible(rescue,intent.rescueCase))
          throw new Error("Missing or inconsistent order membership");
        if(intent.verifyBottleneck)return {rescue,dashboard,preparation:await json("preparation-plan?priority=protected")};
        if(intent.additionalLots)return {rescue,dashboard,critical:await json("rescue-preview?case=critical")};
        const other=intent.reference;
        if(!other)return {rescue,dashboard};
        if(!Object.hasOwn(DeskScope.names,other))return {};
        return {rescue,dashboard,reference:await json("rescue-preview?case="+other)};
      }
      case "receipt": {
        if (!["strict","inclusive"].includes(intent.rule)) return {};
        const [index, response] = await Promise.all([json("dispatch-index.json"), read("dispatch-receipt/" + intent.rule)]);
        if (response.headers.get("X-Chronos-Inventory") !== "matched-sco") return {};
        const bytes = await response.arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const sha256 = Array.from(digest, n => n.toString(16).padStart(2, "0")).join("");
        if (index[intent.rule] !== sha256) return {};
        const {body} = JSON.parse(new TextDecoder().decode(bytes));
        if (body.rule !== intent.rule) return {};
        return {receipt: {body, sha256, matchedSCO: true}};
      }
      default: return {};
    }
  }

  let chips = [];
  const view=document.body.dataset.view;
  const viewName={dashboard:"Today",index:"Lots",rescue:"Rescue Desk",resilience:"Resilience",dispatch:"Receipts"}[view];
  const selectedQuestion="Which orders are affected by the selected plan?";
  function refresh(){
    let detail="";
    let prompts=[["Call priorities","Who should I call in 20 minutes?"],["Eligible lot","Which PART004 lot ships first?"],["Critical shortage","What if the critical lot is held?"]];
    if(view==="rescue"){
      detail=selection ? document.querySelector("#case").selectedOptions[0].textContent+" · "+selection.policy : "No comparison selected";
      if(selection)prompts=[["Affected orders",selectedQuestion],["Deferred orders","Which orders are deferred by the selected plan?"]];
    }else if(view==="index"){
      const applied=window.chronosLotSelection,product=applied?.product||"";
      detail=applied ? [product,applied.location,applied.date].join(" · ") : "Run lookup to confirm filters";
      prompts=/^PART\d{3,8}$/.test(product)?[["First lot in the snapshot","Which "+product+" lot ships first?"]]:[];
    }else if(view==="resilience"){
      detail=document.querySelector("#world").selectedOptions[0]?.textContent || "";
      prompts=[["Stable orders","How many orders stay ready across scenarios?"]];
    }else if(view==="dispatch"){
      const rule=document.querySelector("#rule").value;
      detail=rule+" shelf-life rule";
      prompts=[["Compare with RushProof","Compare the "+rule+" dispatch receipt with RushProof."]];
    }
    if(view==="dashboard" && callMinutes!==null) detail="Call plan · "+callMinutes+" min";
    contextLine.textContent="View · "+viewName+(detail?" · "+detail:"");
    suggestions.replaceChildren();
    chips=prompts.map(([title,question])=>{
      const chip=button(suggestions,title);
      chip.disabled=!!active;
      chip.addEventListener("click",()=>{input.value=question;form.requestSubmit();});
      return chip;
    });
  }
  if(view==="rescue" && window.chronosRescueSelection)
    applyRescueSelection(window.chronosRescueSelection);
  document.addEventListener("lot-selection",()=>{lotTouched=true;invalidate();refresh();});
  for(const field of document.querySelectorAll("#world,#rule")){
    field.addEventListener("change",()=>{invalidate();refresh();});
  }
  const askOrders = document.querySelector("#ask-orders");
  askOrders?.addEventListener("click",event=>{
    setOpen(true,event.currentTarget);
    if(!active){input.value=selectedQuestion;form.requestSubmit();}
  });
  if (askOrders) {
    askOrders.textContent = "Ask about this plan";
    askOrders.disabled = false;
  }
  function focusOrders(intent,answer,atSelection){
    if(!atSelection||intent.topic!=="rescue"||intent.rescueCase!==atSelection.rescueCase ||
       answer.evidencePolicy!==atSelection.policy)return;
    const source=button(entries.lastElementChild,"Show this plan on screen");
    source.addEventListener("click",()=>{
      if(selection!==atSelection){
        source.textContent="Selection changed · ask again";
        source.disabled=true;
        return;
      }
      setOpen(false);
      document.querySelector("#affected").open=true;
      document.querySelector("#changes-title").focus();
    });
  }
  function busy(value) {
    form.setAttribute("aria-busy",String(value));
    send.disabled=value||!input.value.trim();
    for (const control of chips) control.disabled = value;
  }
  input.addEventListener("input",()=>busy(!!active));
  busy(false);
  reset.addEventListener("click", () => {
    active?.abort();
    active = null;
    context = DeskScope.retainPopulation(context,null,{newConversation:true});
    entries.replaceChildren();
    input.value = "";
    busy(false);
    input.focus();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question || active || question.length > input.maxLength) return;
    const controller = new AbortController();
    active = controller;
    const timeout = setTimeout(() => controller.abort(), 90000);
    busy(true);
    input.value = "";
    const turn = node("div", entries, "", "desk-turn");
    while (entries.children.length > 16) entries.firstElementChild.remove();
    node("p", turn, question, "desk-question");
    const reply = node("p", turn, "Checking the evidence…", "desk-reply");
    entries.scrollTop = entries.scrollHeight;
    try {
      const atSelection=selection;
      const appliedLot=view==="index" && window.chronosLotSelection ? Object.freeze({...window.chronosLotSelection}) : null;
      const {languageMatch,apiScope,localCallPlan,localReading,...resolved} = await resolveIntent(question, context, controller.signal);
      const intent=Object.freeze({...resolved,appliedLot});
      if (active !== controller) return;
      const evidence = await evidenceFor(intent, controller.signal);
      if (active !== controller) return;
      const answer = ScoAssistant.answer(intent, evidence);
      reply.textContent = answer.text;
      context = DeskScope.retainPopulation(context,answer.context || (intent.reason==="budget-scope" && context?.topic==="calls" ? context : null));
      if (languageMatch) node("p",turn,"API · Interpreted as: "+languageMatch,"desk-source");
      else if (apiScope) node("p",turn,"API · Urgent order scope checked","desk-source");
      else if (localCallPlan) node("p",turn,"Matched locally to the supplier call plan.","desk-source");
      else if (localReading) node("p",turn,"Matched locally: "+localReading,"desk-source");
      else node("p",turn,"Local rules","desk-note");
      if (answer.source) {
        const footer = node("p", turn, answer.source, "desk-source");
        if (answer.status === "answered") {
          for (const [title, target] of sourceLinks(intent, evidence)) {
            footer.append(" · ");
            const link = node("a", footer, title);
            if(intent.topic==="rescue")link.textContent+=" · "+target.split("case=")[1];
            if(intent.topic==="receipt")link.textContent+=" · "+intent.rule;
            link.href = base + target;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.setAttribute("aria-label", link.textContent + " (opens in a new tab)");
          }
          focusOrders(intent,answer,atSelection);
        }
      }
    } catch {
      if (active === controller) {
        context = DeskScope.retainPopulation(context,null);
        reply.textContent = "I couldn’t verify the SCO record for this question. Check the source screen or try again.";
      }
    } finally {
      clearTimeout(timeout);
      if (active === controller) {
        active = null;
        busy(false);
        // Keep the warning and scenario visible at the start of a long order list.
        entries.scrollTop += turn.getBoundingClientRect().top-entries.getBoundingClientRect().top;
      }
    }
  });
})();
