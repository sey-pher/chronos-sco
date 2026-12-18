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
  const backdrop = node("div", document.body);
  backdrop.id = "desk-backdrop";
  backdrop.hidden = true;
  backdrop.setAttribute("aria-hidden", "true");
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
    const env={view,lotTouched,catalog,interpret:ScoAssistant.interpret};
    if (!globalThis.DeskLanguage?.resolveLocal) return ScoAssistant.interpret(question,previous,screen);
    let step=DeskLanguage.resolveLocal(question,previous,screen,env);
    const boundary=new AbortController();
    const cancel=()=>boundary.abort();
    if (signal.aborted) return step.intent;
    signal.addEventListener("abort",cancel,{once:true});
    const timer=setTimeout(cancel,30000);
    const controls={mode:"same-origin", credentials:"same-origin", cache:"no-store", redirect:"error", signal:boundary.signal};
    try {
      if (step.needsCatalog) {
        const description=await fetch(base+"desk-language.json",controls);
        if (!description.ok) return step.intent;
        catalog=await description.json();
        step=DeskLanguage.resolveLocal(question,previous,screen,{...env,catalog});
      }
      if (!step.projection) return step.intent;
      const {projection,population,known,compatible,parse}=step;
      const local=step.intent;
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
    } catch { return step.intent; }
    finally {
      clearTimeout(timer);
      signal.removeEventListener("abort",cancel);
    }
  }

  const canDockEarly=["dashboard","rescue"].includes(document.body.dataset.view);
  const narrow=matchMedia(canDockEarly ? "(max-width:999px)" : "(max-width:1180px)");
  function updateLayout(){
    const modal=narrow.matches && !panel.hidden;
    backdrop.hidden=!modal;
    document.body.classList.toggle("chat-modal",modal);
    for (const surface of document.querySelectorAll(".rail,.top,main,.skip")) surface.inert=modal;
    panel.setAttribute("role",modal?"dialog":"complementary");
    if(modal)panel.setAttribute("aria-modal","true");else panel.removeAttribute("aria-modal");
    if(modal && !panel.contains(document.activeElement)) input.focus();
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
  backdrop.addEventListener("click", () => setOpen(false));
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); return; }
    if(event.key!=="Tab" || panel.getAttribute("aria-modal")!=="true")return;
    const focusable=[...panel.querySelectorAll("button:not(:disabled), input:not(:disabled), a[href], summary")]
      .filter(el=>el.tabIndex>=0 && el.getClientRects().length);
    const edge=event.shiftKey?focusable[0]:focusable.at(-1);
    if(edge && document.activeElement===edge){
      event.preventDefault();
      (event.shiftKey?focusable.at(-1):focusable[0]).focus();
    }
  });

  // Failures carry a kind. transport: SCO unreachable or answered with an
  // error status. data: a response arrived but its content is unusable.
  function failed(kind, message) {
    const error = new Error(message);
    error.kind = kind;
    return error;
  }
  async function evidenceFor(intent, signal) {
    async function read(path) {
      let response;
      try {
        response = await fetch(base + path, {method: "GET", credentials: "same-origin", mode: "same-origin",
          redirect: "error", cache: "no-store", signal});
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        throw failed("transport", "SCO unreachable");
      }
      if (!response.ok) throw failed("transport", "SCO evidence unavailable");
      return response;
    }
    const json = async path => {
      const response = await read(path);
      try { return await response.json(); } catch { throw failed("data", "Unreadable SCO evidence"); }
    };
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
          throw failed("data", "Missing or inconsistent order membership");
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
  function linkRescueEvidence(reply,intent,answer,evidence,atSelection){
    if(intent.topic!=="rescue"||!Object.hasOwn(DeskScope.names,intent.rescueCase))return;
    const plan=evidence.rescue?.plans?.find(plan=>plan.policy===answer.evidencePolicy);
    const policy=plan?.policy;
    const deferred=plan?.deferred?.length > 0 && (intent.orderList==="deferred" ||
      (intent.metric==="deferred"&&(intent.listIds||intent.missingParts)));
    const anchor=deferred?"deferred-orders":"changes-title";
    const inline=policy && atSelection?.rescueCase===intent.rescueCase && atSelection.policy===policy;
    const params=new URLSearchParams({case:intent.rescueCase});
    if(policy)params.set("policy",policy);
    const label=policy?(deferred?"View deferred orders":"View affected orders"):"View scenario in Rescue Desk";
    const proof=document.createElement("div");
    proof.className="desk-proof";
    reply.before(proof);
    const link=node("a",proof,label);
    link.href=base+"rescue.html?"+params+(policy?"#"+anchor:"");
    link.target="_blank";link.rel="noopener noreferrer";
    if(policy)node("span",proof," · "+policy,"desk-note");
    if(!inline){
      link.setAttribute("aria-label",label+" (opens in a new tab)");
      return;
    }
    link.title="Opens the answer’s plan in a new tab if the on-screen selection changed";
    link.addEventListener("click",event=>{
      // Keep old evidence reachable without replacing the active comparison.
      if(selection!==atSelection||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      event.preventDefault();
      setOpen(false);
      document.querySelector("#affected").open=true;
      (document.getElementById(anchor)||document.getElementById("changes-title")).focus();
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
      const elsewhere=answer.status==="answered" && intent.topic==="rescue" &&
        atSelection && intent.rescueCase!==atSelection.rescueCase;
      reply.textContent = (elsewhere?"Different scenario from the one on screen. ":"")+answer.text;
      context = DeskScope.retainPopulation(context,answer.context || (intent.reason==="budget-scope" && context?.topic==="calls" ? context : null));
      if (languageMatch) node("p",turn,"API · Interpreted as: "+languageMatch,"desk-source");
      else if (apiScope) node("p",turn,"API · Urgent order scope checked","desk-source");
      else if (localCallPlan) node("p",turn,"Matched locally to the supplier call plan.","desk-source");
      else if (localReading) node("p",turn,"Matched locally: "+localReading,"desk-source");
      else node("p",turn,"Local rules","desk-note");
      if (answer.source) {
        const footer = node("div", turn, answer.source, "desk-source");
        if (answer.status === "answered") {
          linkRescueEvidence(reply,intent,answer,evidence,atSelection);
          const links=sourceLinks(intent,evidence);
          const technical=intent.topic==="rescue" && links.length ? node("details",footer,"","desk-technical"):null;
          if(technical)node("summary",technical,"Technical evidence (JSON)");
          for (const [title, target] of links) {
            const where=technical||footer;
            if(!technical)where.append(" · ");
            const link = node("a", where, title);
            if(intent.topic==="rescue")link.textContent+=" · "+target.split("case=")[1];
            if(intent.topic==="receipt")link.textContent+=" · "+intent.rule;
            link.href = base + target;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.setAttribute("aria-label", link.textContent + " (opens in a new tab)");
          }
        }
      }
    } catch (error) {
      if (active === controller) {
        context = DeskScope.retainPopulation(context,null);
        reply.textContent = error?.name === "AbortError" ? "No answer: the request timed out. Try again in a moment." :
          (ScoAssistant.failure?.(error?.kind === "data" ? "data" : "transport") ||
           "I could not verify the SCO record for this question. Check the source screen.");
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
