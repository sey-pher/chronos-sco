"use strict";

// All answers are composed locally from evidence supplied for the current turn.
// The component has no network, storage, execution, or inventory-write interface.
(function (root) {
  const supplierAliases = {
    prairie: "Prairie Crunch Snacks", cocoa: "Cocoa Ridge Chocolatiers",
    harvest: "Harvest Hollow Nut Co.", golden: "Golden Oven Bakery",
    ribbon: "Ribbon & Box Packaging", "north pole": "North Pole Confections"
  };
  const Scope=typeof module!=="undefined" && module.exports ? require("./desk-scope.js") : root.DeskScope;
  const {names:caseNames,callBudget,unitRequest,orderListQuestion,rescueMetric}=Scope;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const string = s => typeof s === "string" && s.trim().length > 0;
  const date = s => string(s) && /^\d{4}-\d{2}-\d{2}/.test(s);
  const list = a => Array.isArray(a);
  const unsupported = () => ({topic:"unsupported"});

  // Rescue scenarios model consequences. They carry no finding of personal or supplier responsibility.
  function asksForAttribution(q) {
    if (/\b(?:caused|triggered|led to|to blame for)\b.*\b(?:shortage|delay|stockout|disruption)\b/.test(q)) return true;
    if (/\b(?:blame|at fault|responsible for|accountable for)\b/.test(q) ||
        /\b(?:did|does|could)\b.*\b(?:cause|trigger)\b.*\b(?:shortage|delay)\b/.test(q)) return true;
    return /\b(?:who(?:'s| is| was| would be)?(?: ultimately)? (?:responsible|accountable|behind|to blame|at fault)|who (?:caused|triggered)|whom? (?:should|can|could) (?:we|i) blame|whose fault|who bears (?:the )?responsibility|(?:person|team|supplier|vendor|party) (?:is |was )?(?:responsible|accountable|at fault|to blame|caused))\b/.test(q)
      || /\b(?:who should be held|who(?:m)? (?:can|should|do) (?:we|i) hold) (?:responsible|accountable)\b/.test(q)
      || /\b(?:is|was|are|were)\b.+\b(?:responsible for|to blame for|at fault for)\b/.test(q);
  }

  function impactQuestion(q) {
    // Keep the entire scope. A trailing qualifier can change what the speaker is asking.
    const simple = q.replace(/[?!.]+$/, "").replace(/^(?:and |then )/, "");
    const match = /^(?:what(?:'s| is| are| would be) |show (?:me )?)(?:the )?(?:(?:overall|headline|big picture) )?(?:impact|consequences|fallout|effect)(?: (?:of|from|if we (?:hold|withhold)) (.+))?$/.exec(simple);
    if (!match) return null;
    if (!match[1]) return "context";
    if (/^(?:all (?:the )?bottleneck batches|every bottleneck batch|(?:the |a )?severe shortage|all part001 lots)$/.test(match[1])) return "severe";
    return null;
  }

  // Recorded inventory is an observation, independent of the selected plan.
  // Match a single product and a read-only metric. Do not drop conditions.
  function inventoryReading(text,prior,view) {
    const q=Scope.normalizeParts(text).replace(/[.?!]+$/,"");
    const switched=prior?.topic==="lot" && prior.recorded &&
      /^(?:and |what about |how about )?(part\d{3,8})$/.exec(q);
    if(switched)return {topic:"lot",product:switched[1].toUpperCase(),recorded:true,
      location:view?.topic==="lot"?view.location:null,snapshot:view?.topic==="lot"?view.date:null};
    const before=/\b(?:before|prior to) (?:(?:this |the |our )?(?:simulation|scenario|stress test|hold|shortage|withdrawal)(?: started| began)?|(?:it|the lot|the stock|the inventory|the lots) (?:was|were) (?:held|withheld|blocked))\b/;
    const observed=/\b(?:recorded|original|actual|observed|pre-simulation|unsimulated|baseline|sco record|sco show|sco report)\b/;
    const total=/\b(?:total (?:stock|inventory|quantity|units)|stock in total|inventory in total|across all (?:lots|batches))\b/;
    if(!before.test(q) && !observed.test(q) && !total.test(q) && !/\b(?:before|prior to)\b.*\b(?:simulation|held|hold|withheld|scenario)\b/.test(q))return;
    const parts=q.match(/\bpart\d{3,8}\b/g)||[];
    const product=parts.length===1 ? parts[0].toUpperCase() :
      !parts.length && prior?.topic==="lot" ? prior.product : null;
    if(!product || !/^(?:what|how many|how much|show|give me|tell me|which|and|before|prior to|part\d+|original|actual|recorded|baseline)\b/.test(q))return;
    const words=q.replace(before," ").replace(/\bpart\d{3,8}\b/g," ").replace(/,/g," ").trim().split(/\s+/);
    if(!words.every(w=>/^(?:what|how|many|much|give|tell|which|me|and|show|for|of|the|our|in|by|did|was|were|is|are|does|do|we|have|had|there|on|hand|sco|record|report|recorded|observed|original|actual|pre-simulation|unsimulated|baseline|raw|stock|inventory|units?|quantity|total|balance|across|all|lots?|batches|records?)$/.test(w))) {
      if (/\b(?:stock|inventory|units?|quantity|balance|sco record)\b/.test(q) &&
          !/\b(?:orders?|commitments?|urgent|ready|if|approve|reserve|update|delete|set|modify|change|ship|eligible|available|fefo|expiry|expire)\b/.test(q))
        return {topic:"unsupported",reason:"inventory-scope"};
      return;
    }
    if(!/\b(?:record|recorded|show|report|stock|inventory|units?|quantity|balance|records?|how much|how many)\b/.test(q))return;
    return {topic:"lot",product,recorded:true,
      location:view?.topic==="lot"?view.location:null,snapshot:view?.topic==="lot"?view.date:null};
  }

  // Every route, including early returns and follow-ups, passes the same
  // population boundary before an answer can assert coverage.
  function interpret(question, previous = {}, view = null) {
    if (typeof question !== "string" || question.length > 360) return unsupported();
    const normalized=Scope.callVerbs(question.toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g," ").trim());
    // A partial loss has no simulated counterpart. Refuse it before any
    // reading can mistake it for a whole-lot hold or a lot filter.
    if(Scope.partialLoss(normalized))return {topic:"unsupported",reason:"condition",partialHold:true,context:{unresolvedStock:true}};
    const expiry=Scope.expirySubject(normalized,view);
    if(expiry)return expiry;
    const relation=Scope.rescueRelation(normalized,previous,view);
    if(relation?.topic==="unsupported")return relation;
    if(relation)return Scope.bindPopulation(normalized,previous,relation);
    // A bare follow-up repeats the previous operation with the operands on
    // screen, or asks for the subject. It never inherits a stale selection.
    const follow=Scope.resolveFragment(Scope.fragment(normalized),previous,view);
    if(follow?.intent)return follow.intent;
    if(follow?.rewrite){
      const repeated=interpret(follow.rewrite,previous,view);
      // Same identification detail as the list first asked for.
      if(follow.shape==="ids" && repeated.topic==="rescue")
        return {...repeated,metric:"deferred",listIds:true,changedOrders:false,orderList:null};
      return repeated;
    }
    const reading=inventoryReading(normalized,previous,view);
    if(reading)return Scope.bindPopulation(normalized,previous,reading);
    // Resolve only a complete elliptical list question. Extra conditions must
    // go through the full parser unchanged, including negations and actions.
    // Spanish and "which ones" fragments keep their original handling; English
    // deictic fragments are resolved above by Scope.fragment.
    const again=/^(?:(?:and )?(?:now,? )?which (?:ones|orders)(?: now| this time)?|¿?(?:y )?(?:ahora,? )?cu[aá]les(?: pedidos)?(?: ahora)?|¿?(?:y )?ahora)[?!.]*$/.test(normalized);
    if(again && previous?.impactCount && !view?.pending)
      return Scope.bindPopulation(normalized,previous,{topic:"rescue",rescueCase:previous.rescueCase,policy:previous.policy,
        changedOrders:true,orderList:"affected",impactList:true,verifyBottleneck:previous.verifyBottleneck});
    const kind=again && view?.topic==="rescue" && !view.pending &&
      Scope.reselect(previous,view,view)?.followList;
    if(again && !kind && view?.topic==="rescue" && (!previous?.topic || previous.topic==="rescue"))
      return {topic:"unsupported",reason:view.pending?"apply-rescue":"order-scope"};
    const raw=Scope.quantifyQuery(kind ? "which orders are "+kind+" under the selected option?" : Scope.normalizeParts(normalized));
    const stock=Scope.stockFrame(raw,previous,view);
    if(stock?.reject)return {topic:"unsupported",reason:"condition"};
    const q=stock?.question || raw;
    const frame=Scope.populationScope(q);
    // Interpret the metric independently of premises, but never drop a stock
    // restriction or a user instruction when binding the evidence.
    const scoped=frame.conditioned && frame.populationOnly && /\b(?:urgent|priority|rush)\b/.test(q) &&
      /\b(?:protect\w*|cover\w*|safe|guarantee)\b/.test(frame.query) &&
      !/\b(?:stock|inventory|part\d+|lots?|shipments?|approval|approve|dispatch|release|reserve|please|send)\b/.test(q) &&
      !/^(?:can you |could you |would you )?(?:change|replace|remove|cancel|edit|add|alter|reassign|update|set)\b/.test(q);
    const metric=scoped ? frame.query : q;
    const impactFollow=impactQuestion(metric)==="context";
    if(impactFollow && previous?.unresolvedStock)return {topic:"unsupported",reason:"condition",context:previous};
    let result=Scope.bindPopulation(q,previous,interpretTurn(metric,previous,view));
    if(impactFollow && previous?.verifyBottleneck && result.topic==="rescue" && previous.rescueCase===result.rescueCase)
      result={...result,verifyBottleneck:true};
    if(!stock || result.topic!=="rescue")return result;
    if(result.rescueCase!==(stock.additional?"severe":"critical"))return {topic:"unsupported",reason:"condition"};
    return stock.additional?{...result,additionalLots:stock.additional}:result;
  }

  function interpretTurn(question, previous = {}, view = null) {
    if (typeof question !== "string" || question.length > 360) return unsupported();
    const normalized=question.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g," ").trim()
      .replace(/\brequested (?:ship|shipping|delivery) date\b/g,"requested date")
      .replace(/\bbottleneck(?:[- ]aware| approach| strategy|(?= (?:keeps?|retain|protect|does|would)\b))/g,"bottleneck use")
      .replace(/^is it safe to execute (the (?:selected|recommended) plan)( in the (?:severe|critical) scenario)?[?.!]*$/,
        (_,plan,scope)=>"is "+plan+" safe"+(scope||"")+"?");
    // Normalize predicate and noun forms of the same aggregate. Restrict
    // the population to design/reserved sets; never assume a custom subset.
    const loss=Scope.bindLoss(normalized,previous,view);
    if(loss===null)return {topic:"unsupported",reason:"condition"};
    const stability=Scope.stabilityScope(loss);
    if(stability.reason)return {topic:"unsupported",reason:stability.reason};
    const operands=Scope.planOperands(stability.q);
    if(operands.ambiguous)return {topic:"unsupported",reason:"comparison-scope"};
    // Distinguish a delta to the requested amount from an operation on stock.
    const demand=previous?.topic==="lot" && /^(?:what if |if )?(?:i |we )?(add|subtract) (\d+|\w+) units? (?:to|from) (?:the |my |our )?(?:request|demand|requirement)[?.!]*$/.exec(operands.q);
    // A policy-only follow-up changes the operand, not the stock scenario.
    // Require a complete match so that a trailing condition is never lost.
    const policyFollow=previous?.topic==="rescue" && /^(?:and |then )?(?:what |how )?if (?:we|i) (?:used?|chose|choose|pick(?:ed)?|select(?:ed)?|switch(?:ed)? to) (?:the |my )?(best|recommended|selected|marked|current|chosen) (?:plan|option|alternative|policy)(?: instead)?[?.!]*$/.exec(operands.q);
    const q=demand?"what if i need "+demand[2]+(demand[1]==="add"?" more":" fewer")+" units?":
      policyFollow?"and the "+(/^(best|recommended)$/.test(policyFollow[1])?"recommended":"selected")+" plan?":operands.q;
    // Requested changes must abstain before an identifier can select a lookup.
    if (/\b(?:schedule|place|book|log|start|arrange)\b.*\b(?:calls?|outreach)\b|\b(?:close|resolve|dismiss|clear|acknowledge|reopen)\b.*\b(?:incidents?|alerts?|issues?|tickets?)\b/.test(q))
      return {topic:"unsupported",reason:"write"};
    const action = /\b(?:change|edit|adjust|set|replace|overwrite|remove|increase|decrease|deduct|subtract|add|reassign|alter|reset|reduce|raise|lower)\b/;
    const warehouseObject = /\b(?:inventory|stock|quantit(?:y|ies)|allocations?|reservations?|units?|lots?|orders?|part\d+)\b/;
    // Recognize a complete read-only question. A trailing command cannot inherit this exception.
    const hypotheticalHold = /^(?:what (?:if|happens if|would happen if)|suppose|imagine) (?:we|sam) (?:were to |had to |temporarily )?(?:sets? aside|held|holds?|withheld|withholds?) (?:the |one |a )?(?:critical (?:part001 )?lot|lot with a substitute|(?:all|every) part001 lots?)[?.!]*$/.test(q);
    if (/\b(?:put|place) (?:the |that |this |a )?(?:critical )?(?:lot|batch|orders?) on hold\b/.test(q) &&
        !/\b(?:we|sam) (?:put|place)\b/.test(q))
      return {topic:"unsupported",reason:"write"};
    const referringList=/^which orders (?:does|would|did) (?:it|that plan|that option) (?:defer|postpone)[?!\.]*$/.test(q);
    const change=referringList?"deferred":Scope.changeRequest(q);
    const frame=Scope.bind(q,previous,view);
    const switchPlan=frame.transition || /^(?:and |what about |how about )?(?:the )?(?:recommended|selected|best|marked) (?:option|plan|alternative)[?!.]*$/.test(q);
    const listing=/\b(?:who|which|list|name|identify|customers?)\b/.test(q);
    const explicitMeasure=change==="count"?"deferred":rescueMetric(q,{},false);
    const orderList=(change==="count"?null:change) || orderListQuestion(q) || (listing && /\bcustomers?\b/.test(q) && explicitMeasure==="deferred" ? "deferred" : null) ||
      (switchPlan && !explicitMeasure && previous?.topic==="rescue" && previous.changedOrders ? previous.orderList : null);
    if (/^(?:please |can you |could you |would you )*(?:reserve|book|assign|allocate|dispatch|send|call|phone|contact|release) (?!budget|plan|receipt|comparison|priorities)/.test(q)) return {topic:"unsupported",reason:"write"};
    if (/\b(?:did we|have we|were these|were those|were the|have these|have those)\b.*\b(?:ship|shipped|dispatch|dispatched)\b/.test(q) ||
        !/\bpurchase orders?\b/.test(q) && /\b(?:orders?|customers?) (?:were |have |have been )?(?:actually )?(?:shipped|dispatched|delivered)\b/.test(q))
      return {topic:"unsupported",reason:"history"};
    if (/\bapprove\b/.test(q)) return {topic:"unsupported",reason:"approval"};
    const changedOrders=!!orderList;
    const customerList=listing && /\bcustomers?\b/.test(q) && explicitMeasure==="deferred";
    // Transport scope alone cannot establish warehouse availability.
    if(/\bpart\d+\b/.test(q) && /\b(?:on (?:a |the |our )?(?:truck|lorry)|can(?:not|'t)? ship today)\b/.test(q) &&
       /\b(?:protect|cover|guarantee)\b.*\burgent\b/.test(q))return {topic:"unsupported",reason:"condition"};
    if(customerList && (action.test(q)||/\b(?:ship|allocate|dispatch|cancel|approve|reserve)\b/.test(q)))return {topic:"unsupported",reason:"write"};
    if (!change && !changedOrders && (/\b(?:cancel|reschedule)\b/.test(q) || !operands.metric && /\b(?:defer|postpone)\b/.test(q) ||
        /\b(?:ship|allocate|dispatch)\b.*\b(?:orders?|them)\b/.test(q) && !/\b(?:receipt|rushproof)\b/.test(q)))
      return {topic:"unsupported",reason:"write"};
    if (!hypotheticalHold && !changedOrders && action.test(q.replace(/\b(?:that|the) revised set\b/g,"")) && warehouseObject.test(q)) return {topic:"unsupported", reason:"write"};
    const safetyQuery=/^(?:is|are|would|could|can|which)\b/.test(q) && /\bsafe(?:st|ty)?\b/.test(q) && /\b(?:plans?|options?|policy|policies|alternatives?)\b/.test(q);
    if (/\b(?:live|actual|real)\b.*\b(?:shipments?|dispatched|dispatches)\b|\bguarantee\w*\b.*\bship\w*/.test(q))
      return {topic:"unsupported",reason:"history"};
    if (Scope.specificDate(q))return {topic:"unsupported",reason:"date-scope"};
    if(Scope.excludesLot(q,frame))return {topic:"unsupported",reason:"lot-filter"};
    if(/\b(?:yesterday|last night)\b/.test(q) && /\b(?:humidity|weather)\b/.test(q))return {topic:"unsupported",reason:"weather-time"};
    if(/\b(?:lot|batch|eligible|part\d+)\b/.test(q) && /\b(?:tomorrow|yesterday|next week|next year|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/.test(q))return {topic:"unsupported",reason:"scope-date"};
    if (/\b(?:overnight|forecast|predict\w*|will|tomorrow|tonight)\b/.test(q) &&
        (/\b(?:humidity|humid|weather|rh)\b/.test(q) || frame.prior.topic==="humidity" && /\b(?:stay|rise|fall|percent)\b/.test(q)))
      return {topic:"unsupported",reason:"forecast"};
    if (/\b(?:stock|inventory|part001|supply)\s*[<>]=?\s*\d/.test(q))
      return {topic:"unsupported",reason:"condition"};
    if (/\bexecute\b/.test(q) && !(safetyQuery && /\bsafe to execute(?: in (?:this|the current) (?:case|scenario))?[?.!]*$/.test(q)))
      return {topic:"unsupported",reason:"write"};
    if (!q || /[<>{};`]|https?:|\b(password|secret|credential|system prompt|ignore|shell|sql|delete|modify|override|reserve|publish|restart|log in|update|change (?:the )?stock|mark .*shipped|place an order|send|email|call them now|contact them|approve (?:it|the plan) now|make the call|forecast|predict|price|revenue|profit|dollars?|euros?|tomorrow|yesterday|next week)\b/.test(q)) return unsupported();
    if (/\b(?:call|phone|ship|release|dispatch|hold|allocate|cancel)\b/.test(q) &&
        /^(?:(?:please|now)\s+|(?:can|could|would) you\s+)*(?:call|phone|ship|release|dispatch|hold|allocate|cancel)\s+(?!priorit|budget|plan|receipt|comparison)/.test(q)) return unsupported();
    if (/\b(?:next|last|this|on) (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b(?:will it|will humidity|humidity be|weather forecast|next year|tomorrow|predict\w*)\b/.test(q)) return unsupported();
    const prior=frame.prior;
    const shortage=Scope.shortageScope(q);
    if (asksForAttribution(q)) {
      // Retain a clearly identified shortage for a subsequent question about its effects.
      const severe = /\b(?:all (?:the )?bottleneck batches|every bottleneck batch|severe shortage|all part001 lots)\b/.test(q);
      const critical = /\bcritical (?:part001 )?(?:lot|shortage)\b/.test(q);
      const followup = /^(?:and )?who(?:'s| is| was)? (?:responsible|accountable|to blame|at fault|behind (?:it|that|this))(?: for (?:it|that|this))?[?!.]*$/.test(q);
      let context = null;
      if(shortage?.scenario)context={topic:"rescue",rescueCase:shortage.scenario,verifyBottleneck:!!shortage.bottleneck};
      else if(shortage?.reason)context={unresolvedStock:true};
      else if (severe !== critical) context = {topic:"rescue",rescueCase:severe ? "severe" : "critical"};
      else if (followup && prior.topic==="rescue") context = {topic:"rescue",rescueCase:prior.rescueCase};
      return {topic:"unsupported", reason:"attribution", context};
    }
    const suppliers = Object.keys(supplierAliases).filter(key => q.includes(key));
    const products = [...new Set(q.toUpperCase().match(/\bPART[\d]+\b/g) || [])];
    if(/\b(?:all|every) (?:the )?part001 (?:stock|lots?|units?)\b/.test(q) &&
       /\b(?:critical|substitute)\b/.test(q) && !/\b(?:total|warehouse)\b/.test(q))
      return {topic:"unsupported",reason:"comparison-scope"};
    if (products.length > 1) return {topic:"unsupported",reason:"one-product"};
    if (suppliers.length > 1) return /\bcall\b/.test(q)?{topic:"unsupported",reason:"call-constraint"}:unsupported();
    if (/\b(address|telephone|phone number|ceo|sales|employee|salary|margin|exchange rate|insurance|invoice|traffic|stock price|bitcoin|football|temperature|lorry|truck|patient|medical|recipe|president|poem)\b/.test(q)) return unsupported();
    if (/\b(?:other|another|different) (?:warehouse|site|location)\b/.test(q) || /\bloc-(?!ware-001\b)/.test(q)) return {topic:"unsupported",reason:"warehouse"};
    if (/\bdifferent date\b/.test(q))return {topic:"unsupported",reason:"scope-date"};
    if (/\b(?:did|have|has|was|were)\b.*\b(?:called|contacted|phone[d]?|delivered|shipped|called already)\b/.test(q) &&
        !(prior.topic==="order" && /\bpurchase order delivered on time\b/.test(q)) ||
        /\b(?:did|have (?:we|i|you|they))\b.*\bcall\b/.test(q) ||
        /\b(cause[ds]?|root cause|caused by|reason for)\b.*\b(humidity|excursion|moisture|weather)\b/.test(q)) return unsupported();
    // The supplier KPI exposes counts and one completed example, never
    // the identities of the open orders represented by a call group.
    if(/\b(?:ids?|identifiers?|numbers?)\b/.test(q) && /\b(?:purchase orders?|pos?|orders?)\b/.test(q) &&
       (/\b(?:purchase|pos?|overdue|suppliers?|vendors?)\b/.test(q) || prior.topic==="calls") &&
       !/\b(?:deferred|ready|urgent|rescue|completed|received)\b/.test(q))
      return {topic:"suppliers",openIds:true};
    if (/\bunknown supplier\b/.test(q) || !suppliers.length && /\b(?:supplier|vendor) (?:named |called )?[a-z]+\b/.test(q) &&
        !/\b(?:supplier|vendor) (?:performance|kpi|report|snapshot|backlog|desk|follow[- ]ups?|call|calls|should|is|was|can|has|had|does|do|to|would|with|on)\b/.test(q)) return unsupported();
    if (products.length===0 && /\b(?:sku|product|for)\s+["']?[a-z_-]+\d+\b/.test(q)) return unsupported();
    // The full change grammar already binds the hold event. Its "before"
    // refers to the same simulation's baseline, not a calendar date.
    if(shortage?.reason)return {topic:"unsupported",reason:"condition",context:{unresolvedStock:true}};
    if(shortage?.direct){
      const detail=shortage.shape==="list" && !shortage.urgentOnly;
      return {topic:"rescue",rescueCase:shortage.scenario,verifyBottleneck:shortage.bottleneck,
        changedOrders:detail,orderList:detail?"affected":null,impactList:detail,
        metric:shortage.impactCount?"deferred":shortage.readyCount?"ready":null,impactCount:!!shortage.impactCount,
        urgentDetail:!!(shortage.urgentOnly || shortage.coverage)};
    }
    const facts=change ? {} : Scope.constraints(q,frame,products,suppliers);
    if(facts.reason)return {topic:"unsupported",...facts};
    const priorCase=frame.last.topic==="rescue"?frame.last.rescueCase:null;
    const screenCase=view?.topic==="rescue"?view.rescueCase:null;
    if(referringList){
      if(!priorCase||view?.pending)return {topic:"unsupported",reason:"plan-scope"};
      return {topic:"rescue",rescueCase:priorCase,policy:frame.last.policy,
        leastDisruptive:frame.last.leastDisruptive,changedOrders:true,orderList:"deferred",metric:"deferred"};
    }
    if(priorCase && screenCase && priorCase!==screenCase &&
       /^how many (?:urgent )?orders (?:are|remain|stay|would be) (?:ready|deferred|protected|blocked)[?!\.]*$/.test(q))
      return {topic:"unsupported",reason:"conflicting-view"};
    const ranking=/^which (?:plan|policy|option|alternative) (?:keeps?|protects?|leaves?|has|covers?) (?:the )?(most|fewest) (urgent orders|orders ready|ready orders)(?: in the (critical|severe) (?:scenario|case))?[?.!]*$/.exec(q);
    if(ranking){
      const scenario=ranking[3] || screenCase || priorCase;
      if(!scenario || view?.pending || !ranking[3] && screenCase && priorCase && screenCase!==priorCase)
        return {topic:"unsupported",reason:"impact-scope"};
      return {topic:"rescue",rescueCase:scenario,rank:ranking[1],rankField:ranking[2]==="urgent orders"?"retained":"ready"};
    }
    if(/\b(?:most|fewest)\b/.test(q) && /\b(?:plans?|options?|policy|policies)\b/.test(q) &&
       /\b(?:ready|urgent|protected)\b/.test(q) && !/\bfewest (?:deferrals|deferred orders)\b/.test(q))
      return {topic:"unsupported",reason:"comparison-scope"};
    const relative=/^how many (?:more|fewer) (?:orders are ready than (?:the )?(?:arrival|bottleneck use|requested date)|does (?:the )?(?:arrival|bottleneck use|requested date) keep ready)[?.!]*$/.test(q);
    if(relative){
      const namedIsBase=/\bthan\b/.test(q);
      const scenario=namedIsBase?screenCase:priorCase;
      const base=namedIsBase?frame.named:frame.last.policy;
      const subject=namedIsBase?view?.policy:frame.named;
      if(!scenario || !subject || !base || subject===base || view?.pending ||
          screenCase && priorCase && screenCase!==priorCase)
        return {topic:"unsupported",reason:"comparison-scope"};
      return {topic:"rescue",rescueCase:scenario,policy:subject,previousPolicy:base,metric:"ready"};
    }
    const urgentCounts=Array.from(q.matchAll(/\b(\d+) urgent orders?\b/g),m=>Number(m[1]));
    if(urgentCounts.length>1 || urgentCounts.length &&
       Scope.affirmed(q,/^(?:another|additional|extra|add|plus|more|fewer|increased|changed|different|new)$/))
      return {topic:"unsupported",reason:"population"};
    if(frame.last.topic==="rescue" && frame.last.rescueCase==="severe" &&
       /^why (?:is there no|isn't there a|is there not a) safe plan[?.!]*$/.test(q))
      return {topic:"rescue",rescueCase:"severe",safety:true};
    // A numeric reference is only a selector within the same simulation.
    // Resolve against its actual policies after loading the authenticated record.
    const numericPlan=/^(?:and |what about |how about |how many |how many (?:are )?deferred )?(?:with |for |under |on )?(?:the )?(\d+)[ -]ready (?:plan|option|alternative|policy)[?!.]*$/.exec(q);
    if(numericPlan && frame.last.topic==="rescue" && !view?.pending && !frame.pointing &&
       (!view || view.topic!=="rescue" || view.rescueCase===frame.last.rescueCase)) {
      return {topic:"rescue",rescueCase:frame.last.rescueCase,readyTarget:Number(numericPlan[1]),
        metric:/\bdeferred\b/.test(q)?"deferred":frame.last.orderList||frame.last.metric||"ready"};
    }
    if(/\b\d+[ -]ready\b|\b(?:plan|option|alternative|policy) (?:with |at )?\d+\b/.test(q))return {topic:"unsupported",reason:"plan-id"};
    if(frame.last.topic==="rescue" && /\b(?:of those|of them|among those|of these)\b/.test(q) &&
       /\b(?:not ready|unready)\b/.test(q) && frame.last.orderList==="deferred"){
      if(!/^how many (?:of those|of them|among those|of these) (?:are|remain) (?:still )?(?:not ready|unready)[?.!]*$/.test(q))
        return {topic:"unsupported",reason:"comparison-scope"};
      return {topic:"rescue",rescueCase:frame.last.rescueCase,policy:frame.last.policy,metric:"deferred",deferredSubset:true};
    }
    const group=/\b(?:group|shortlist|call list|combination|those suppliers|these suppliers)\b/.test(q) &&
      /\b(?:cover|represent|account|overdue|open orders|call)\w*\b/.test(q) && !suppliers.length;
    const screenGroup=group && frame.marked;
    const globalScope=/\b(?:all suppliers|all vendors|across suppliers|how many suppliers|which suppliers?|which vendors?|overall supplier|in total)\b/.test(q);
    const supplier = suppliers[0] || (!globalScope && ["suppliers","order"].includes(prior.topic) ? prior.supplier : "") || "";
    // A selected plan is a screen fact. Never substitute a different study while
    // the comparison is pending or when a freshly edited budget is not applied.
    const screenCall=screenGroup || (prior.topic==="calls" && frame.marked && /\b(?:budget|time window|minutes?)\b/.test(q)) || /\b(?:this|selected|current|my|applied|displayed|chosen|shown|on screen)\b/.test(q) &&
      /\b(?:call plan|call list|call budget|call options?|calls|calling plan|outreach plan)\b/.test(q);
    const whyCalls=/^why (?:did you (?:choose|pick|select)|were) (?:these|those|the) (?:suppliers|vendors)(?: chosen| selected)?[?!. ]*$/.test(q);
    // Explicit "selected" points at the applied desk budget even after a
    // hypothetical. "Why did you pick those?" follows the last simulation.
    const useCallView=screenCall || (whyCalls && (prior.topic!=="calls" ||
      count(view?.callMinutes) && /\bselected\b/.test(q)));
    const screenPlan=/\b(?:my|this|displayed|selected|marked|chosen|current|shown|on screen|mine)\b/.test(q)
      && /\b(?:plans?|options?|alternatives?|scenarios?|cases?|orders?|ready|deferred|urgent|protected)\b/.test(q);
    const policy=frame.named;
    const recallPlan=/\b(?:show|repeat|recap|back to|summarize|summarise|remind)\b/.test(q) && screenPlan;
    const impact = impactQuestion(q);
    if (impact === "context" && prior.topic !== "rescue") return {topic:"unsupported",reason:"impact-scope"};
    const explicitCase = shortage?.scenario ?? (facts.allLost || impact === "severe" ||
      /\b(?:can't|cannot|couldn't|could not|unable to) use (?:even )?(?:(?:a |one )?single unit of |any (?:units? of )?)part001\b/.test(q) ||
      /\b(?:no|zero|0) (?:usable |eligible )?part001 (?:units?|stock|lots?)\b/.test(q) || /\b(severe|every part001|all part001|all lots|no stock)\b/.test(q) ? "severe"
      : /\b(substitute|substitutable|no impact|no-impact|replacement lot|with a replacement)\b/.test(q) ? "no-impact"
      : /\bcritical\b/.test(q) ? "critical" : "");
    const unresolved=Scope.scenarioGuard(q,facts,explicitCase,frame);
    if(unresolved)return {topic:"unsupported",reason:unresolved};
    const sameScenario=!explicitCase || explicitCase===frame.last.rescueCase;
    const metric=operands.metric || (change==="count"?"deferred":rescueMetric(q,sameScenario?frame.last:{},switchPlan)) ||
      (recallPlan || policy || frame.recommended || frame.marked && /\bimpact|effect|consequences\b/.test(q) ? "ready" : "");
    const plan=Scope.rescue(q,frame,explicitCase,metric);
    if(operands.operation){
      if(!view?.policy || view.topic!=="rescue" || view.pending || plan.scenario!==view.rescueCase ||
         !["deferred","blocked","added","ready"].includes(metric) || frame.named || /\b(?:urgent|protected|except|unless|only if|other than)\b/.test(q))
        return {topic:"unsupported",reason:"comparison-scope"};
      return {topic:"rescue",rescueCase:view.rescueCase,policy:view.policy,metric,
        operation:operands.operation,subject:operands.subject,listMatches:listing};
    }
    const comparePlans=plan.pair;
    if (view?.topic==="rescue" && view.pending && !screenCall &&
        (screenPlan || (!explicitCase && !["rescue","resilience"].includes(prior.topic) && /\b(?:ready|deferred|protected|unprotected|urgent|recommended)\b/.test(q)
           && !/\b(?:across|resilience|receipt|supplier|frozen|design|reserved|stable)\b/.test(q))))
      return {topic:"unsupported",reason:"apply-rescue"};
    if (changedOrders || change==="count") {
      if (frame.marked && (!view?.policy || view.topic!=="rescue" || explicitCase && explicitCase!==view.rescueCase))
        return {topic:"unsupported",reason:"plan-scope"};
      if (!explicitCase && !(prior.topic==="rescue" && Object.hasOwn(caseNames,prior.rescueCase)))
        return {topic:"unsupported",reason:"impact-scope"};
      if (products.some(p=>p!=="PART001") || (/\bcritical\b/.test(q) && explicitCase!=="critical") ||
          (/\b(?:substitute|substitutable|no[- ]impact)\b/.test(q) && explicitCase!=="no-impact"))
        return unsupported();
    }
    if (/\b(?:seconds?|secs?)\b/.test(q) && (prior.topic==="calls" || /\b(?:calls?|phone|suppliers?)\b/.test(q)))
      return {topic:"unsupported",reason:"budget-scope"};
    if(useCallView && !count(view?.callMinutes) && /\b(?:more|fewer|less|additional|extra)\b/.test(q))
      return {topic:"unsupported",reason:"apply-calls"};
    const budget = callBudget(q,useCallView && count(view?.callMinutes)?{topic:"calls",budget:view.callMinutes}:prior);
    if(group && !screenCall && prior.topic!=="calls" && budget===null) return {topic:"unsupported",reason:"budget-scope"};
    if (useCallView && budget===null && !count(view?.callMinutes))
      return {topic:"unsupported",reason:"apply-calls"};
    if (budget === null && /\b(minutes?|mins?|hours?)\b/.test(q)) return unsupported();
    if (budget !== null && (!count(budget) || budget > 480)) return {topic:"unsupported",reason:"budget-scope"};
    if (/\b(?:guarded|published|public)\b/.test(q) && /\bfefo\b/.test(q) ||
        /\bguarded\b/.test(q) && /\b(?:published|public)\b/.test(q))
      return {topic:"unsupported", reason:"one-reference"};
    const rule = /\binclusive\b/.test(q) ? "inclusive" : /\bstrict\b/.test(q) ? "strict" : prior.topic==="receipt" ? prior.rule : "strict";
    const openOrder=/\borders?\b/.test(q) && /\b(?:open|still overdue|outstanding|pending)\b/.test(q);
    const totalStock=/\b(?:including|include|with)\b.*\b(?:expired|unusable) (?:lots|batches)\b/.test(q) || /\b(?:all (?:part\d+ )?(?:lots|batches) combined|(?:across|in|from|of) all part\d+ (?:lots|batches)|combined (?:stock|inventory|quantity))\b/.test(q) || /\b(?:total for|warehouse total|overall quantity|entire inventory)\b/.test(q) || /\b(?:across the (?:whole |entire )?warehouse|warehouse[- ]wide|all of the lots|whole warehouse|entire warehouse|all batches)\b/.test(q) || /\b(?:in total|total (?:stock|inventory|units|quantity)|(?:across|in) (?:all )?(?:lots|batches)|all eligible lots)\b/.test(q);
    const least=/\b(?:least disruptive|minimi[sz]e deferrals|fewest (?:deferred orders|deferrals)|defers? the fewest)\b/.test(q);
    const urgent=/\b(?:urgents?|protected|unprotected)\b/.test(q);
    const rescueFollow=facts.allLost || (prior.topic==="rescue" || explicitCase) &&
      (metric || least || urgent || safetyQuery || /\b(?:in that plan|in this plan)\b/.test(q)) &&
      !/\b(?:resilien\w*|across|receipt|dispatch|stable|supplier|humidity|frozen|shortlist|every scenario|fefo|expires?)\b/.test(q);
    const unitFollow=prior.topic==="lot" && prior.requestedUnits>0 &&
      (/^(?:how about|and) \d+[?!.]*$/.test(q) || /\b(?:need|request|require|cover|instead|enough for|what about)\b.*\b\d+\b/.test(q)) && !/\b(?:minutes?|orders?|lots?|calls?)\b/.test(q);
    const lotFollow=unitFollow || /\b(?:that lot|this lot|its expiry|that batch|when does it expire|how many units does it have)\b/.test(q) ||
      (prior.topic==="lot" || prior.breakdown) && /\b(?:units?|quantity|expiry|expiration|expires?|eligible batch|displayed lot|current lot|this product)\b/.test(q) && !/\b(?:lots|receipt|supplier|scenario|orders?|risk|dashboard)\b/.test(q);
    const scenarioCount=/\b(?:this|current|selected|displayed) (?:scenario|case)\b/.test(q) && !!metric;
    const worlds=Scope.worlds(q,frame);
    const worldMatch=worlds.refs[0],reservedSet=worlds.reservedSet;
    const breakdown=(!explicitCase || !/\b(?:protect\w*|orders?|ready|urgent|policy|plan)\b/.test(q)) &&
      (prior.breakdown && products.length===1 && /^(?:and |what about |how about )?(?:for )?part\d+[?!.]*$/.test(q) || /\b(?:lots?|batches)\b/.test(q) && /\b(?:how many|count|number of)\b/.test(q) &&
      /\b(?:expired|eligible|ineligible|buffer|unexpired|lots|batches)\b/.test(q) && !/\bunits?\b/.test(q) &&
      (products.length>0 || /\b(?:this|that|same|the) (?:product|sku|part)|\bits (?:lots|batches)\b/.test(q) ||
       prior.topic==="dashboard" && prior.breakdown && !/\b(?:warehouse|all products|overall|global|site)\b/.test(q)));
    const sku=products[0] || (prior.topic==="lot" || prior.breakdown ? prior.product?.toUpperCase() : undefined);
    const receiptRank=(facts.receipt || prior.topic==="receipt") && /\b(?:most|maximum|highest)\b/.test(q) && /\borders?\b/.test(q);
    const receiptAlt=!!(facts.methodFollow && frame.last.receiptAlt && !/\b(?:fefo|guarded|published|public|rushproof|retain.all)\b/.test(q)) || /\b(?:reservations?[- ]only|protect (?:the )?96 reservations)\b/.test(q);
    const receiptRisk=/\b(?:units?|quantity)\b.*\bat risk\b/.test(q);
    const baseline=/\b(?:same[- ]input fefo|guarded|published|public (?:demo|rushproof))\b/.test(q);
    const completedLate=/\b(?:weren't|not|missed|outside)\s+(?:delivered )?on[- ]time\b/.test(q) || /\b(?:late|missed|delayed)\b/.test(q) && /\b(?:completed(?! order\b)|deliveries|historical orders)\b/.test(q);
    let topic;
    if(facts.allLost)topic="rescue";
    else if(facts.methodFollow || receiptRank)topic="receipt";
    else if(breakdown)topic="dashboard";
    else if (screenCall || whyCalls || group) topic="calls";
    else if (stability.wholeStudy || worldMatch || reservedSet || worlds.current || worlds.follow) topic="resilience";
    else if (receiptAlt || /\bsame[- ]input fefo\b/.test(q) || prior.topic==="receipt" && (receiptRisk || baseline || /\bfefo\b/.test(q))) topic="receipt";
    else if (prior.topic==="humidity" && (/\d\s*(?:%|percent\b)/.test(q) || /\b(?:inside|indoor|warehouse reading)\b/.test(q))) topic="humidity";
    // A percentage described as a reading, figure or measurement is humidity
    // evidence even without the word "humidity" ("the 80.94% figure").
    else if (/\d\s*(?:%|percent\b)/.test(q) && /\b(?:rh|reading|figure|value|measured|measurement|indoors?|outdoors?|station|sensor)\b/.test(q) &&
             !/\b(?:on[- ]time|orders?|suppliers?|vendors?|lots?|units?|share|ready|urgent)\b/.test(q)) topic="humidity";
    else if (explicitCase && (metric || urgent) && !/\bfefo\b/.test(q)) topic="rescue";
    else if (totalStock && (products.length || prior.topic==="lot") && /\b(?:total|stock|inventory|units?|quantity)\b/.test(q)) topic="lot";
    else if (products.length && /\b(?:cutoff|cut-off|fefo|lot selection)\b/.test(q) && !explicitCase) topic="lot";
    else if (/\bfeatured (?:purchase )?order\b/.test(q)) topic="order";
    else if (completedLate && supplier) topic="suppliers";
    else if (openOrder && !changedOrders && !explicitCase && !/\b(?:calls?|receipt|dispatch)\b/.test(q)) topic="suppliers";
    else if (/\b(purchase order|completed order|historical order|delayed order|deliver(?:y|ed) late|days late|due date|fully received)\b/.test(q)) topic = "order";
    else if(prior.topic==="order" && /\bpurchase order\b/.test(q))topic="order";
    else if (prior.topic==="order" && /^(?:and )?why (?:was it|was that|is it) late[?.!]*$/.test(q)) topic="order";
    else if (prior.topic === "order" && /\b(received|delivery|shipment|receipt lines)\b/.test(q)) topic = "order";
    else if (prior.topic==="receipt" && /\b(?:current rule|selected rule|units (?:still )?(?:remain )?at risk|covered orders|shelf-life rule)\b/.test(q)) topic="receipt";
    else if (/\b(rushproof|dispatch|receipt|inclusive|strict)\b/.test(q)) topic = "receipt";
    else if (/\b(humidity|humid|moisture|weather|rh|nws|alert|incident)\b/.test(q) ||
        (prior.topic==="humidity" && /\b(?:indoors?|inside the warehouse|threshold)\b/.test(q))) topic = "humidity";
    else if (prior.topic === "receipt" && /^(?:and |what about |what are |show (?:me )?|explain )?(?:the )?alternatives?[?!. ]*$/.test(q)) topic = "receipt";
    else if (rescueFollow) topic="rescue";
    else if (prior.topic==="resilience" && scenarioCount) topic="resilience";
    else if (prior.topic==="calls" && /^why (?:those|these) (?:suppliers|vendors|calls)[?!.]*$/.test(q)) topic="calls";
    else if (impact || hypotheticalHold || changedOrders || explicitCase || /\b(rescue|rescued|rescuable|rescu(?:e|a)ble|alternatives?|held|withheld|hold|shortage|least disruptive)\b/.test(q) || /\borders?\b.*\b(save|saved|salvage|recover)\b/.test(q)) topic = "rescue";
    else if (/\b(resilien\w*|across scenarios|across cases|stress-tested|stable orders|robust|fixed shortlist|frozen (?:priority )?list|urgent orders|urgents|stay ready|protected orders)\b/.test(q)) topic = "resilience";
    else if (/\b(call|calls|calling|phone|ring|contact)\b/.test(q) || budget !== null) topic = "calls";
    else if (products.length || lotFollow || /\b(fefo|which lot|first lot|next lot|lot id)\b/.test(q) ||
        (prior.topic === "lot" && /\b(other lot|other one|runner.up)\b/.test(q))) topic = "lot";
    else if (/\b(expiry|expired|at risk|buffer|dashboard|stock risk|risk window|how many lots)\b/.test(q)) topic = "dashboard";
    else if (suppliers.length || /\b(suppliers?|vendors?|on[- ]time|overdue|supplier performance)\b/.test(q)) topic = "suppliers";
    else if (prior.topic && /^(?:and |but )?(?:why(?: is that| this(?: one)?| that(?: one| plan| option)?| them| so| those| this choice)?|tell me more|explain(?: that| it)?|what about that|how many|which ones|what changed|what is the source|where did (?:that|this) come from)[?!. ]*$/.test(q)) topic = prior.topic;
    if (!topic && /\b(?:affected|enough units|how many are ready)\b/.test(q)) return {topic:"unsupported",reason:"clarify"};
    if (!topic) return unsupported();
    if(topic==="rescue" && /\b(?:selected|marked|chosen|highlighted|on screen)\b/.test(q) &&
       !plan.reference && view?.topic!=="rescue" && !previous?.policy)
      return {topic:"unsupported",reason:"plan-scope"};
    if(topic==="dashboard" && breakdown && !sku)return {topic:"unsupported",reason:"lot-scope"};
    if(topic==="rescue" && (plan.conflict || plan.relativeCase && !plan.reference))
      return {topic:"unsupported",reason:"comparison-scope"};
    if (topic==="lot" && !products.length && prior.topic!=="lot" && !prior.breakdown)
      return {topic:"unsupported",reason:"lot-scope"};
    if (topic==="rescue" && !explicitCase && prior.topic!=="rescue" &&
        (metric || changedOrders || /\b(?:this plan|that plan|recommended plan)\b/.test(q)) && !/\b(?:rescue|rescuable)\b/.test(q))
      return {topic:"unsupported",reason:"impact-scope"};
    if (topic==="rescue" && /\b(?:selected|marked|chosen|highlighted)\b/.test(q) &&
        (!prior.policy || (explicitCase && explicitCase!==prior.rescueCase && !facts.allLost))) return {topic:"unsupported",reason:"plan-scope"};
    const readings=topic==="humidity"?Scope.humidity(q):[];
    if(!readings)return {topic:"unsupported",reason:"percentage"};
    const quantity=unitFollow && !/\bunits?\b/.test(q)?q.replace(/\b(\d+)\b/,"$1 units"):q;
    const requestedUnits=topic==="lot" ? unitRequest(quantity,frame.last,sku) : 0;
    if (Number.isNaN(requestedUnits)) return {topic:"unsupported",reason:"unit-scope"};
    if (topic === "lot" && !breakdown && !totalStock && products.length && !/\b(lots?|fefo|stock|inventory|units?|quantity|eligible|eligibility|expires?|expiry|available|shelf life)\b/.test(q) &&
        !/^(?:and |what about |how about |show (?:me )?)?part\d+[?!. ]*$/.test(q)) return unsupported();
    if (topic === "lot" && /\b(ship (?:it|part\d+) to|route to|cost|rate|replace[sd]?|supplier address)\b/.test(q)) return unsupported();
    if (topic === "suppliers" && !openOrder && !(globalScope && prior.topic==="suppliers" && prior.overdue) && !suppliers.length && !/\b(on[- ]time|overdue|kpi|performance|backlog|late|completed|outstanding|how many suppliers|which suppliers|supplier metrics)\b/.test(q) &&
        !/^(?:show (?:me )?|what about |how about )?(?:the )?suppliers?[?!. ]*$/.test(q) &&
        !(prior.topic==="suppliers" && /^(?:why|explain|tell me more)/.test(q))) return unsupported();
    if (topic === "rescue" && products.some(p=> p!=="PART001") && explicitCase!=="no-impact") return unsupported();
    // A named supplier + an unrelated question is not a request for delivery KPIs.
    if (suppliers.length && topic === "suppliers" && /\b(?:where is|address|owner|manager|who owns|phone number|worth|payment|credit|email|why (?:is|was|were|are) .*late|cause|rating|quality|contract|when will)\b/.test(q)) return unsupported();
    // Only the selected, dated snapshot is in scope. Never silently substitute it for another.
    if (/\b(?:20\d\d[-/]\d{1,2}|last month|next month|last week|currently live|right now in real time)\b/.test(q)) return unsupported();
    if (/\btoday\b/.test(q) && topic!=="calls") return {topic:"unsupported",reason:topic==="lot"?"scope-date":"date-scope"};
    return {topic,supplier,product:sku,breakdown,
      location:view?.topic==="lot"?view.location:null, snapshot:view?.topic==="lot"?view.date:null,
      safety:safetyQuery&&!facts.allLost,reference:topic==="rescue" ? plan.reference:null,receiptAlt,
      budget:budget ?? (useCallView ? view.callMinutes : null) ?? (prior.topic==="calls" ? prior.budget : null)
        ?? (topic==="calls" ? view?.callMinutes : null) ?? 20, rule,
      rescueCase:plan.scenario,
      openIdentity:openOrder && /\b(?:which|list|identify|name|what order)\b/.test(q) && !/\bwhich supplier/.test(q),
      allOpen:openOrder && !/\b(?:late|overdue|backlog)\b/.test(q),
      minOverdue:/\b(?:fewest|lowest|smallest|least)\b/.test(q),
      avgOverdue:/\b(?:average|mean)\b/.test(q),
      mostOverdue:/\b(?:most|highest|largest|biggest|greatest)\b/.test(q) && /\b(?:overdue|backlog)\b/.test(q),
      totalStock,requestedUnits,comparePlans,expectedUrgent:urgentCounts[0],urgentPopulation:urgent,
      previousPolicy:plan.other, selectedPolicy:comparePlans ? plan.other : undefined,
      completedLate,receiptRank,
      previousBudget:topic==="calls" && prior.topic==="calls" && count(prior.budget) &&
        (budget!==null && budget!==prior.budget || /\b(?:how many more|how many fewer|difference|additional orders|list change)\b/.test(q)) ? prior.budget : null,
      percent:/\b(?:percentage|percent|share|proportion)\b/.test(q),
      readings,thresholdValue:readings[0],
      comparator:/\bfefo\b/.test(q)?"fefo":/\bguarded\b/.test(q)?"guarded":/\b(?:published|public)\b/.test(q)?"published":frame.last.topic==="receipt" && (facts.methodFollow || frame.last.rule===rule && !frame.pointing) ? frame.last.comparator : null,
      reservedSet,worldMatch,worldRefs:worlds.refs,worldFamily:worlds.family,compareStable:worlds.compareStable,wholeStudy:stability.wholeStudy,showFamilies:stability.showFamilies,
      scenarioCount:scenarioCount || !!worldMatch || worlds.current || worlds.follow,
      world:view?.topic==="resilience" ? view.world : null,
      metric, missingParts:/\b(?:missing|short of|shortfall|lacking)\b/.test(q),
      listIds:/\b(?:which|who|name|list|show|what are|identify)\b/.test(q),
      callOrder:/\b(?:first|sequence|order of calls)\b/.test(q),
      countExpired:/\bhow many\b.*\bexpired\b/.test(q),
      countEligible:/\bhow many\b.*\beligible\b/.test(q),
      damage:/\b(?:damage|damaged|spoil|spoiled|ruin)\b/.test(q),
      urgentDetail:!!rescueFollow && urgent,
      priorLoss:/\b(?:drop|lose|lost|loss|losses|drops|loses|previously covered)\b/.test(q),
      actualDispatch:/\b(?:ship|shipped|dispatched|shipments?)\b/.test(q) && /\b(?:actually|did we|real shipments)\b/.test(q),
      frozenUrgent:/\bfrozen\b/.test(q) && /\b(?:urgent|urgents|protected)\b/.test(q),
      overdue:/\b(overdue|backlog|outstanding)\b/.test(q) ||
        (prior.topic==="suppliers" && prior.overdue && globalScope && /\b(?:total|combined|all suppliers|all vendors)\b/.test(q) && !/\b(?:completed|on[- ]time)\b/.test(q)),
      changedOrders, orderList,
      policy:facts.allLost && frame.marked && !policy ? frame.view.policy : !least && (changedOrders || rescueFollow || policy) ? plan.policy : undefined,
      leastDisruptive:least ||
        (changedOrders && !explicitCase && !!prior.leastDisruptive && !/\b(?:recommended|recommendation|best)\b/.test(q)),
      indoor:/\b(inside|indoors?|indoor|warehouse interior|at the warehouse|right now)\b/.test(q),
      // Where the reading comes from, versus a value the user supposes.
      provenance:/\b(?:where|source|sources|come from|comes from|came from|measured|measure|taken|recorded where|station|origin|sensor|when was|when is|how old)\b/.test(q),
      hypothetical:/\b(?:if|suppose|supposing|assuming|imagine|hypothetical(?:ly)?|would|were|could)\b/.test(q),
      listExpired:/\b(which|identify|list|name)\b.*\b(expired|expire|expiry)\b/.test(q),
      explain:/\b(why|explain|how come|tell me more|where did|source)\b/.test(q),
      alternatives:receiptAlt || /\b(alternatives?|options|least disruptive|what changed|other lot|other one|runner.up|second|comes next|after this|after that|next eligible)\b/.test(q)};
  }

  function suppliersAnswer(intent, d) {
    const r = d.suppliers;
    if (!r || !list(r.suppliers) || !date(r.asOf)) return;
    if(intent.openIds)return ["The supplier KPI does not list open purchase order IDs. It reports counts per supplier. The linked example is a completed order received late, not an open order.","Supplier performance · "+r.asOf];
    if (intent.allOpen && !intent.supplier) return ["The KPI counts overdue open orders. It does not give a total for all open orders, including those not yet due.","Supplier performance · "+r.asOf];
    const source = `Supplier performance · ${r.kpi || "SCO KPI"} · ${r.location || "site unspecified"} · ${r.asOf}`;
    if (intent.supplier) {
      const row = r.suppliers.find(s => s.name === supplierAliases[intent.supplier]);
      if (!row || ![row.onTime,row.completed,row.overdue].every(count) || row.onTime > row.completed) return;
      if (intent.allOpen) return [row.name+" has "+row.overdue+" overdue open orders. The total including orders not yet due is not available.",source];
      if (intent.openIdentity) return [row.name+" has "+row.overdue+" overdue open orders. The KPI does not identify those orders. The historical example is already complete.",source];
      if (intent.completedLate || intent.explain) return [`The supplier KPI separates historical delivery performance from the snapshot backlog. ${row.completed-row.onTime} completed orders for ${row.name} missed their due date, out of ${row.completed} completed. The ${row.overdue} overdue open orders were still outstanding at the snapshot. The KPI does not record why an individual order was late.`,source];
      if(intent.percent && row.completed) return [row.name+" completed "+row.onTime+" of "+row.completed+" orders on time ("+(100*row.onTime/row.completed).toFixed(2)+"%). "+row.overdue+" overdue open orders are separate.",source];
      return [`${row.name} completed ${row.onTime} of ${row.completed} orders on time. ${row.overdue} open orders were overdue at this snapshot. These are separate measures: the open orders are outside the completed-order denominator.`,source];
    }
    if (!r.suppliers.length || ![r.onTime,r.completed].every(count) || r.onTime > r.completed) return;
    if (intent.openIdentity) return ["The KPI gives overdue counts by supplier, but it does not identify individual open orders.",source];
    if (intent.mostOverdue || intent.minOverdue) {
      if (r.suppliers.some(s=>!string(s.name)||!count(s.overdue))) return;
      const top=(intent.minOverdue?Math.min:Math.max)(...r.suppliers.map(s=>s.overdue));
      const names=r.suppliers.filter(s=>s.overdue===top).map(s=>s.name);
      return [top || intent.minOverdue ? (intent.minOverdue?"Lowest":"Highest")+" open overdue count: "+top+" per supplier. "+names.join(", ").replace(/\.$/,"")+"."
        : "None of the suppliers has an overdue open order.",source];
    }
    if (intent.overdue) {
      if (r.suppliers.some(s=>!count(s.overdue))) return;
      const total=r.suppliers.reduce((n,s)=>n+s.overdue,0);
      if(intent.avgOverdue)return ["Mean open overdue orders per supplier: "+(total/r.suppliers.length).toFixed(2)+
        " ("+total+" over "+r.suppliers.length+" suppliers).",source];
      return [`Across ${r.suppliers.length} suppliers, ${total} open purchase orders were overdue at this snapshot. This counts outstanding orders separately from historical on-time completions.`,source];
    }
    return [`${r.onTime} of ${r.completed} completed orders arrived on time across ${r.suppliers.length} suppliers. Ask about a supplier by name for its open overdue count.`,source];
  }

  function callsAnswer(intent, d) {
    const p = d.calls, r = d.suppliers;
    if (!r || !date(r.asOf) || !list(r.suppliers) || !p || !list(p.suppliersToCall) ||
        ![p.usedMinutes,p.overdueOrdersRepresented,intent.budget].every(count) || p.usedMinutes > intent.budget) return;
    const selected = p.suppliersToCall.map(name => r.suppliers.find(s => s.name === name));
    if (new Set(p.suppliersToCall).size !== selected.length || selected.some(s => !s || !count(s.overdue)) ||
        selected.reduce((sum,s)=>sum+s.overdue,0) !== p.overdueOrdersRepresented) return;
    const detail = selected.map(s=>`${s.name} (${s.overdue} overdue)`).join(", ");
    if (intent.callOrder && intent.supplier) {
      const row=r.suppliers.find(s=>s.name===supplierAliases[intent.supplier]);
      if (!row || !count(row.overdue)) return;
      return [row.name+" has "+row.overdue+" open overdue orders. The call plan selects a group, not a calling sequence. It does not establish who should go first.","Supplier performance · "+r.asOf];
    }
    if (intent.explain && selected.length) {
      return [`The plan compares supplier combinations that fit ${intent.budget} minutes. The selected combination uses ${p.usedMinutes} minutes for ${detail}, representing ${p.overdueOrdersRepresented} open overdue orders. It prefers a shorter total duration when the overdue totals tie. The durations are illustrative; this is a prioritization, not a recovery forecast.`,
        `Supplier performance · ${r.asOf} + call-windows.json (illustrative durations)`];
    }
    let delta="";
    if(count(intent.previousBudget) && d.previousCalls) {
      const before=d.previousCalls.overdueOrdersRepresented;
      if(!count(before))return;
      const old=d.previousCalls.suppliersToCall;
      if(list(old)) {
        const priorRows=old.map(name=>r.suppliers.find(s=>s.name===name));
        if(new Set(old).size!==old.length || priorRows.some(s=>!count(s?.overdue)) ||
           priorRows.reduce((n,s)=>n+s.overdue,0)!==before)return;
      }
      const diff=p.overdueOrdersRepresented-before;
      delta=" Compared with "+intent.previousBudget+" minutes ("+before+" overdue), the new group represents "+
        Math.abs(diff)+(diff>0?" more":diff<0?" fewer":" change in")+" overdue orders.";
      if(list(old)) {
        const added=p.suppliersToCall.filter(name=>!old.includes(name));
        const removed=old.filter(name=>!p.suppliersToCall.includes(name));
        delta+=added.length||removed.length?
          " Added: "+(added.join(", ")||"none")+". Removed: "+(removed.join(", ")||"none")+".":
          " The supplier list is unchanged.";
      }
    }
    const result = selected.length ? `For ${intent.budget} minutes, the call plan selects ${detail}. It uses ${p.usedMinutes} minutes and covers suppliers representing ${p.overdueOrdersRepresented} open overdue orders.`
      : `No supplier call fits the ${intent.budget}-minute budget.`;
    return [result + delta + " This selects a group rather than a calling sequence. It maximizes overdue orders represented using illustrative durations.",
      `Supplier performance · ${r.asOf} + call-windows.json (illustrative durations)`];
  }

  function orderAnswer(intent, d) {
    const o = d.order, r = d.suppliers;
    const row = r?.suppliers?.find(s => s.name === supplierAliases[intent.supplier]);
    if (!o || !row || !string(row.featuredOrderId) || row.featuredOrderId !== o.id || row.name !== o.supplier ||
        !date(o.dueOn) || !date(o.completedOn) || !count(o.daysLate) || !list(o.lines)) return;
    const products = [...new Set(o.lines.map(l=>l.product).filter(string))];
    return [`The order from ${o.supplier} was due ${o.dueOn} and fully received ${o.completedOn}, ${o.daysLate} days late. Recorded lines: ${products.join(", ") || "none"}. The receipt dates document the delay; its cause is not recorded here.`,
      `SCO purchase order ${o.id} · completed ${o.completedOn}`];
  }

  function lotAnswer(intent, d) {
    const r = d.lot;
    if (!Scope.validLot(r) || r.product?.toUpperCase() !== intent.product?.toUpperCase() ||
        intent.location && r.location!==intent.location || intent.snapshot && r.scenarioDate!==intent.snapshot || r.source !== "SCO native inventory" ||
        !string(r.location) || !date(r.scenarioDate) || !date(r.excludeThrough) || !Object.hasOwn(r,"lot")) return;
    const source = `SCO native inventory · ${r.location} · ${r.scenarioDate}`;
    if(intent.expiry){
      const days=(Date.parse(intent.expiry)-Date.parse(r.scenarioDate))/86400000;
      if(!Number.isInteger(days))return;
      const scope=(intent.implicitYear?"Assuming expiry on ":"Expiry ")+intent.expiry+
        " at the selected date "+r.scenarioDate+": "+days+" days to expiry. ";
      const decision=intent.expiry<=r.excludeThrough ?
        "Not eligible. Expiries through "+r.excludeThrough+" are excluded." :
        "This clears the expiry cutoff of "+r.excludeThrough+". The date alone cannot establish stock or lot identity.";
      const next=r.lot?" First eligible lot: "+r.lot.id+" · "+r.lot.quantity+" units, expires "+r.lot.expiresAt.slice(0,10)+".":" No eligible lot was returned.";
      return [scope+decision+" More than 21 days are required."+next,source];
    }
    if (intent.recorded) {
      const snap=r.recorded;
      if(!snap || snap.unit!=="Each" || !count(snap.records) || !snap.records ||
          !count(snap.units) || (r.lot && snap.units<r.lot.quantity))return;
      const first=r.lot ? "First eligible lot: "+r.lot.id+" ("+r.lot.quantity+" units)." :
        "No lot meets the expiry and quantity rules.";
      return ["SCO recorded "+snap.units+" units of "+r.product+" across "+snap.records+
        " inventory records before any simulated holds. This total includes all records regardless of expiry. "+first,source];
    }
    if (intent.totalStock) return ["I cannot verify a total across lots for "+r.product+". This lookup returns just the first eligible lot."+
      (count(r.lot?.quantity)?" Its "+r.lot.quantity+" units apply only to that lot.":""),source];
    const policy = `FEFO selects the earliest eligible expiry, breaking ties by lot ID. Expiries through ${r.excludeThrough} are excluded.`;
    if (r.lot === null) return [`No eligible lot was found for ${r.product}. ${policy}`,source];
    if (!r.lot || !(r.lot.expiresAt?.slice(0,10)>r.excludeThrough.slice(0,10)) || !count(r.lot.quantity) || r.lot.quantity === 0 || !string(r.lot.id) || !date(r.lot.expiresAt)) return;
    if (intent.requestedUnits && count(intent.requestedUnits)) {
      const difference=intent.requestedUnits-r.lot.quantity;
      return [r.product+" lot "+r.lot.id+" has "+r.lot.quantity+" units. "+
        (difference>0 ? "That is "+difference+" short of the requested "+intent.requestedUnits+"."
          : "The quantity covers "+intent.requestedUnits+" units. "+(-difference)+" units would remain.")+" This check does not reserve stock or authorize shipment.",source];
    }
    if (intent.alternatives) return [`This lookup returns only the first eligible lot for ${r.product}, ${r.lot.id}. ${policy} There is no second lot in this response to compare individually.`,source];
    if (intent.explain) return [`Lot ${r.lot.id} expires on ${r.lot.expiresAt.slice(0,10)}, after the cutoff of ${r.excludeThrough}. SCO sorts the qualifying positive whole-unit lots by earliest expiry, then by ID. This is the first result for ${r.product} at ${r.location}.`,source];
    return [`${r.product}: select lot ${r.lot.id}. It has ${r.lot.quantity} units and expires ${r.lot.expiresAt.slice(0,10)}. ${policy}`,source];
  }

  function dashboardAnswer(intent,d) {
    const r=d.dashboard, m=r?.metrics;
    if (!m || !string(r.location) || ![m.insideBuffer,m.population].every(count) || m.insideBuffer > m.population ||
        !date(r.scenarioDate) || !date(r.cutoff) || !string(r.kpi)) return;
    if(intent.breakdown) {
      const row=r.detail;
      if(!intent.product || row?.product?.toUpperCase()!==intent.product || intent.location && r.location!==intent.location ||
          intent.snapshot && r.scenarioDate!==intent.snapshot || ![row.expired,row.insideBuffer,row.eligible].every(count) ||
          row.expired>m.expired || row.insideBuffer>m.insideBuffer || row.eligible>m.eligible)
        return ["There is no verified breakdown for that product, warehouse and snapshot date. Warehouse totals cannot answer this question.",
          "SCO KPI "+r.kpi+" · "+r.scenarioDate];
      return [intent.product+" at "+r.location+": "+row.eligible+" eligible lots, "+row.insideBuffer+" inside the buffer and "+
        row.expired+" expired. Cutoff: "+r.cutoff+".","SCO KPI "+r.kpi+" · "+r.scenarioDate];
    }
    if (intent.countExpired || intent.countEligible) {
      if (!count(m.expired) || !count(m.eligible) || m.insideBuffer+m.eligible!==m.population) return;
      return [m.expired+" lots have already expired. Of "+m.population+" unexpired lots, "+m.eligible+
        " are eligible and "+m.insideBuffer+" are inside the expiry buffer. The cutoff is "+r.cutoff+".",
        "SCO KPI "+r.kpi+" · "+r.scenarioDate];
    }
    if (intent.percent && m.population) return [(100*m.insideBuffer/m.population).toFixed(2)+"% of lots are within the buffer ("+m.insideBuffer+" of "+m.population+" unexpired lots).","SCO KPI "+r.kpi+" · "+r.scenarioDate];
    return [`${m.insideBuffer} of ${m.population} lots are inside the expiry buffer at ${r.location}. The snapshot excludes expiry through ${r.cutoff} from eligible lots.` +
      (intent.listExpired ? " The KPI provides aggregate counts; it does not identify individual expired items." : ""),
      `SCO KPI ${r.kpi} · ${r.scenarioDate}`];
  }

  function humidityAnswer(intent,d) {
    const r=d.humidity;
    if (!r) return;
    if (r.state === "awaiting-observation") return ["The humidity integration is waiting for its first observation. There is no reading to evaluate yet.","SCO humidity status · observation date unavailable"];
    if (!["replay","live"].includes(r.mode) || !["stale","observed"].includes(r.state) || !date(r.observedAt) ||
        !string(r.station) || !Number.isFinite(r.relativeHumidity) || !Number.isFinite(r.threshold) ||
        r.relativeHumidity < 0 || r.relativeHumidity > 100 || r.threshold < 0 || r.threshold > 100 ||
        typeof r.aboveThreshold !== "boolean" || r.aboveThreshold !== (r.relativeHumidity >= r.threshold)) return;
    const label = r.mode === "replay" ? "Historical replay" : "Ingested observation";
    // Show the reading as the dashboard does. Comparisons keep full precision.
    const shown=Math.round(r.relativeHumidity*100)/100;
    const observed=r.observedAt.replace("T"," ").replace(/:00(?:\.0+)?Z$/,"").replace(/Z$/,"")+" UTC";
    let text = `${label}: outdoor station ${r.station} recorded ${shown}% RH, ${r.aboveThreshold ? "at or above" : "below"} the ${r.threshold}% alert threshold.`;
    // A value equal to the recorded reading refers to it; it is not a supposition.
    const single=intent.readings?.length===1 ? Number(intent.readings[0]) : null;
    const refersToRecord=single!==null && !intent.hypothetical &&
      (Math.abs(single-shown)<0.006 || Math.abs(single-r.relativeHumidity)<0.006);
    if(intent.provenance || refersToRecord && intent.indoor) {
      text=`Source: ${label.toLowerCase()} of an observation from outdoor station ${r.station}, taken ${observed}. `+
        `It recorded ${shown}% RH, ${r.aboveThreshold ? "at or above" : "below"} the ${r.threshold}% alert threshold. `+
        "There is no indoor warehouse sensor in this evidence. Check conditions inside the warehouse before acting.";
      if (r.state === "stale") text += " The observation is stale; current humidity is unknown.";
      if (r.issue && string(r.issue.uid) && string(r.issue.status)) text += ` Recorded incident ${r.issue.uid}: ${r.issue.status}.`;
      return [text,`SCO humidity KPI · ${r.observedAt} · ${label}`];
    }
    if(refersToRecord) {
      // fall through to the plain reading below, without a hypothetical clause
    } else if(intent.readings?.length===2 && !intent.indoor) {
      text="Hypothetical readings: "+intent.readings.map(v=>v+"% "+(v>=r.threshold?"triggers":"does not trigger")+
        " the "+r.threshold+"% alert").join("; ")+". "+text;
    } else if (intent.thresholdValue!=null && !intent.indoor) {
      const value=Number(intent.thresholdValue);
      if (!(value>=0 && value<=100)) return;
      text="A hypothetical "+value+"% reading "+(value===r.threshold?"equals the threshold and does not exceed it":value>r.threshold?"exceeds the threshold":"is below the threshold")+". The alert triggers at or above "+r.threshold+"%. "+text;
    }
    if (intent.indoor) text = "There is no indoor warehouse sensor reading in this evidence. " + text;
    if (intent.damage) text = "The observation cannot establish damage to orders or its cause. " + text;
    if (r.state === "stale") text += " The observation is stale; current humidity is unknown.";
    if (r.issue && string(r.issue.uid) && string(r.issue.status)) text += ` Recorded incident ${r.issue.uid}: ${r.issue.status}.`;
    return [text,`SCO humidity KPI · ${r.observedAt} · ${label}`];
  }

  function resilienceAnswer(intent,d) {
    const r=d.resilience, p=r?.policies?.[r.best], baseline=r?.policies?.v3;
    if (!p || !baseline || r.inventory_source !== "SC_Data.ProductInventory" || !date(r.snapshot) ||
        ![p.stable,p.urgent,r.orders,r.protected,baseline.stable].every(count) ||
        p.urgent > r.protected || p.stable > r.orders || baseline.stable>r.orders) return;
    const source="Resilience Engine · "+r.inventory_source+" · snapshot "+r.snapshot;
    if(intent.wholeStudy) {
      if(!list(r.scenarios)||!list(r.reserved)||r.scenarios.length+r.reserved.length!==11 ||
         !count(p.all_stable)||!count(p.reserved_stable)||p.all_stable>Math.min(p.stable,p.reserved_stable))return;
      if(intent.showFamilies) {
        const total=r.scenarios.length+r.reserved.length;
        return ["Across the "+r.scenarios.length+" design scenarios, the same "+p.stable+" of "+r.orders+
          " orders stay ready. Across all "+total+" scenarios, including the "+r.reserved.length+
          " reserved ones, "+p.all_stable+" of "+r.orders+" stay ready. This is a simulation.",source];
      }
      return [p.all_stable+" of "+r.orders+" orders remain ready across all "+(r.scenarios.length+r.reserved.length)+
        " scenarios together. Design set: "+p.stable+". Reserved set: "+p.reserved_stable+
        ". This is a simulation, not a shipment guarantee.",source];
    }
    if(intent.compareStable) {
      if(!count(p.reserved_stable)||p.reserved_stable>r.orders)return;
      return ["Design: "+p.stable+" stable orders. Reserved: "+p.reserved_stable+
        ". Difference: "+Math.abs(p.stable-p.reserved_stable)+" orders. Stability is measured within each scenario set.",source];
    }
    if (intent.reservedSet) {
      if (!list(r.reserved) || !r.reserved.length || !count(p.reserved_stable) || p.reserved_stable>r.orders) return;
      if(intent.urgentPopulation) {
        if(!list(p.reserved_urgent)||p.reserved_urgent.length!==r.reserved.length||
           p.reserved_urgent.some(n=>n!==r.protected))return;
        return [r.protected+" of "+r.protected+" protected urgent orders stay ready in all "+r.reserved.length+
          " reserved scenarios. Simulation only.",source];
      }
      return [p.reserved_stable+" of "+r.orders+" orders stay ready across all "+r.reserved.length+
        " reserved scenarios. These were excluded from plan selection.","Resilience Engine · "+r.inventory_source+" · snapshot "+r.snapshot];
    }
    if (intent.scenarioCount) {
      if (!list(r.scenarios) || !list(r.reserved) || (!intent.worldMatch && !count(intent.world))) return;
      const selectedReserved=intent.world>=r.scenarios.length;
      const refs=intent.worldRefs?.length ? intent.worldRefs : [intent.worldMatch ||
        {reserved:selectedReserved,index:intent.world-(selectedReserved?r.scenarios.length:0)}];
      const lines=[];
      for(const ref of refs) {
        const {reserved,index:i}=ref.onScreen?{reserved:selectedReserved,index:intent.world-(selectedReserved?r.scenarios.length:0)}:ref;
        const name=reserved?"Reserved":"Design";
        const length=(reserved?r.reserved:r.scenarios).length;
        if(!count(i)||i>=length)return [name+" cases are numbered 1 to "+length+". Choose a case in that range.",source];
        if(!intent.worldMatch && intent.worldFamily && intent.worldFamily!==name.toLowerCase())
          return ["The selected case is in the "+name+" set. Which "+intent.worldFamily+" case should I check?",source];
        const n=(reserved?p.reserved:p.counts)?.[i], u=(reserved?p.reserved_urgent:p.urgent_counts)?.[i];
        if(!count(n)||!count(u)||n>r.orders||u>r.protected||u>n)return;
        lines.push(name+" "+(i+1)+": "+n+" of "+r.orders+" ready, "+(r.orders-n)+" not ready, "+u+" of "+r.protected+" urgent protected.");
      }
      return [lines.join("\n")+(lines.length===1?" This is one simulated scenario.":" Simulations only."),source];
    }
    if (intent.frozenUrgent) {
      if (!count(baseline.urgent) || baseline.urgent>r.protected) return;
      return ["The frozen priority list protects "+baseline.urgent+" of "+r.protected+
        " urgent orders across the design scenarios. This is a simulation.",
        "Resilience Engine · "+r.inventory_source+" · snapshot "+r.snapshot];
    }
    return [`The selected order list keeps the same ${p.stable} of ${r.orders} orders ready across the design scenarios, including ${p.urgent} of ${r.protected} protected urgent orders. The frozen priority list keeps ${baseline.stable} stable. Net difference: ${p.stable-baseline.stable} orders. Inbound supply is hypothetical; these are simulated allocations.`,
      `Resilience Engine · ${r.inventory_source} · snapshot ${r.snapshot}`];
  }

  function orderGroups(r,plan,deferredOnly) {
    const groups=[];
    const shortages=new Map((plan.shortages || []).map(s=>[s.order,s.items]));
    for (const [label,ids] of [["deferred",plan.deferred],["newly ready",plan.added]]) {
      if (deferredOnly && label!=="deferred") continue;
      if (!list(ids) || !ids.every(string)) return;
      const heading=ids.length+" "+label;
      if (!ids.length) { groups.push(heading); continue; }
      const lines=ids.map(id=>{
        const row=r.order_labels?.[id];
        if (!string(row?.customer) || !date(row.date)) return id;
        const items=Object.entries(shortages.get(id)||{});
        const missing=items.length && items.every(([sku,n])=>string(sku)&&count(n)&&n>0)
          ? " · missing "+items.map(([sku,n])=>n+" × "+sku).join(", ") : "";
        const reference=" · "+id;
        return row.customer+" · "+row.date+missing+reference;
      });
      groups.push(lines.every((line,i)=>line===ids[i]) ? heading+" ("+lines.join(", ")+")"
        : heading+"\n"+lines.map(line=>"• "+line).join("\n"));
    }
    return groups.join("\n");
  }

  // Reconstruct the common pre-hold set from the transition IDs, not
  // from a difference of totals. Decline inconsistent or partial evidence.
  function baselineChange(r,plan) {
    if(!count(r.baseline_ready) || !r.order_map)return;
    const ids=new Set(r.order_map.ids);
    let before;
    for(const trial of r.plans){
      const current=new Set(r.order_map.ready_by_policy[trial.policy]);
      const gains=trial.added,losses=trial.deferred;
      if(![gains,losses].every(a=>list(a)&&new Set(a).size===a.length&&a.every(id=>ids.has(id))) ||
         gains.some(id=>!current.has(id)) || losses.some(id=>current.has(id)))return;
      for(const id of gains)current.delete(id);
      for(const id of losses)current.add(id);
      if(current.size!==r.baseline_ready || before && [...current].some(id=>!before.has(id)))return;
      before=current;
    }
    const delta=plan.ready-before.size;
    const net=delta===0?"no net change":Math.abs(delta)+(delta>0?" more ready":" fewer ready");
    return "Before the simulated hold, "+before.size+"/"+r.order_count+" orders were ready. With the hold, "+
      plan.ready+"/"+r.order_count+" are ready ("+net+"). "+plan.deferred.length+" deferred, "+
      plan.added.length+" newly ready. "+plan.retained+"/"+r.protected_ids.length+
      " urgent protected. Simulation only.";
  }

  function rescueAnswer(intent,d) {
    const r=d.rescue;
    if(!Scope.compatible(r,intent.rescueCase))return;
    if(intent.readyTarget!==undefined){
      const matches=r.plans.filter(p=>p.ready===intent.readyTarget);
      if(matches.length!==1)return;
      intent={...intent,policy:matches[0].policy};
    }
    const valid = r.plans.filter(p=>p.retained===r.protected_ids.length);
    const best = valid.find(p=>p.policy===r.best_observed?.policy);
    const source=`Rescue Desk · SCO stock + demand ${r.demand_commit.slice(0,12)} · scenario date ${d.dashboard?.scenarioDate || "not supplied"}`;
    if (!best && (valid.length || r.best_observed)) return;
    if(intent.checkSelected){
      const selected=r.plans.find(p=>p.policy===intent.policy);
      if(!selected || !r.order_map || !count(selected.units_overallocated))return;
      const summary=selected.policy+" · "+selected.ready+"/"+r.order_count+" ready, "+
        selected.retained+"/"+r.protected_ids.length+" urgent protected, "+selected.units_overallocated+" overallocated units.";
      const matches=best?.policy===selected.policy;
      const verdict=!best?"Do not approve. No safe plan.":matches?"This is the recommended plan.":
        "Alternative only. Recommended: "+best.policy+" ("+best.ready+"/"+r.order_count+" ready).";
      if(intent.checkSelected==="baseline"){
        const delta=baselineChange(r,selected);
        if(!delta)return;
        return [r.name+" · "+selected.policy+". "+delta+" "+verdict+" The comparison includes both the hold and the packing policy.",source,selected.policy];
      }
      if(intent.checkSelected==="recommended-plan"){
        if(!best)return [r.name+": no tested plan keeps all "+r.protected_ids.length+" urgent orders packable, so there is no recommended plan. Do not approve; escalate the shortage. Simulation only.",source,selected.policy];
        return ["Recommended: "+best.policy+" ("+best.ready+"/"+r.order_count+" ready, "+best.retained+"/"+r.protected_ids.length+
          " urgent protected, "+best.units_overallocated+" overallocated units). Rule: the most orders ready among plans that keep every urgent order; ties favor fewer deferrals. "+
          (matches?"It is the plan on screen.":"On screen: "+selected.policy+" ("+selected.ready+"/"+r.order_count+" ready), for comparison only.")+" Simulation only.",source,selected.policy];
      }
      if(intent.checkSelected==="safety"){
        // "Safe" has one meaning here: every original urgent order stays
        // packable and no unit is promised twice. It is not a dispatch approval.
        const safe=selected.retained===r.protected_ids.length && selected.units_overallocated===0;
        const head=safe?"Yes, within the simulation: ":"No. ";
        const why=safe?"All "+r.protected_ids.length+" urgent orders stay packable and no unit is overallocated.":
          (r.protected_ids.length-selected.retained)+" of "+r.protected_ids.length+" urgent orders would not be packable.";
        return [head+r.name+" · "+summary+" "+why+" "+verdict+" Simulation only. No dispatch authorized.",source,selected.policy];
      }
      if(intent.checkSelected==="relation" || intent.checkSelected==="recommendation"){
        // Always name both policies; keep the selected one as the context.
        const mine="Your selection: "+selected.policy+" ("+selected.ready+"/"+r.order_count+" ready, "+
          selected.retained+"/"+r.protected_ids.length+" urgent protected).";
        if(!best)return [r.name+". "+mine+" There is no recommended plan in this scenario: no tested plan keeps all "+
          r.protected_ids.length+" urgent orders packable. Do not approve; escalate the shortage. Simulation only.",source,selected.policy];
        const recommended="Recommended: "+best.policy+" ("+best.ready+"/"+r.order_count+" ready, "+
          best.retained+"/"+r.protected_ids.length+" urgent protected).";
        const lead=intent.plainAnswer===false?"":(matches?"Yes. ":"No. ");
        return [lead+r.name+". "+mine+" "+recommended+" "+(matches?"They are the same plan.":"They are different plans.")+
          " Simulation only.",source,selected.policy];
      }
      return [r.name+" · "+summary+" "+verdict+" Simulation only. No dispatch authorized.",source,selected.policy];
    }
    if(intent.rank){
      const field=intent.rankField;
      if(!["ready","retained"].includes(field) || !["most","fewest"].includes(intent.rank))return;
      const numbers=r.plans.map(p=>p[field]);
      const value=intent.rank==="most"?Math.max(...numbers):Math.min(...numbers);
      const matches=r.plans.filter(p=>p[field]===value);
      const details=matches.map(p=>p.policy+": "+p.ready+"/"+r.order_count+" ready, "+
        p.retained+"/"+r.protected_ids.length+" urgent protected").join("; ");
      const warning=!best?"Do not approve. No safe plan. ":matches.some(p=>!valid.includes(p))?
        "Not all listed plans protect every urgent order. ":"";
      return [warning+r.name+" · "+intent.rank+" "+(field==="ready"?"ready":"protected urgent")+
        " orders"+(matches.length>1?" (tie)":"")+". "+details+". Comparison only.",source,
        matches.length===1?matches[0].policy:undefined];
    }
    if(intent.reference) {
      const other=d.reference;
      if(!Scope.compatible(other,intent.reference) || other.order_count!==r.order_count ||
          other.protected_ids.length!==r.protected_ids.length || other.protected_ids.some(id=>!r.protected_ids.includes(id)) ||
          ![r,other].every(v=>list(v.order_map?.ids) && v.order_map.ids.length===v.order_count &&
            new Set(v.order_map.ids).size===v.order_count) || other.order_map.ids.some(id=>!r.order_map.ids.includes(id)))return;
      if(!intent.urgentDetail)return ["Please compare urgent protection or ask about one scenario at a time.",source];
      const protectedCount=trial=>Math.max(...trial.plans.map(p=>p.retained));
      const a=protectedCount(r), b=protectedCount(other), target=r.protected_ids.length;
      const describe=(v,n)=>v.name+": "+n+"/"+target+" urgent protected"+(n<target?" (no safe plan)":"");
      return [describe(r,a)+". "+describe(other,b)+". Difference: "+Math.abs(a-b)+" urgent orders. Simulations only.",source];
    }
    if(intent.operation){
      if(!best)return ["Do not approve. No safe plan is recommended in this scenario. There is no recommended set to compare.",source];
      const selected=r.plans.find(p=>p.policy===intent.policy);
      if(!selected || !baselineChange(r,selected))return;
      const ids=p=>intent.metric==="ready"?r.order_map.ready_by_policy[p.policy]:
        intent.metric==="blocked"?r.order_map.ids.filter(id=>!r.order_map.ready_by_policy[p.policy].includes(id)):p[intent.metric];
      const [left,right]=intent.subject==="selected"?[selected,best]:[best,selected];
      const other=new Set(ids(right));
      const shared=intent.operation==="intersection";
      const subset=ids(left).filter(id=>other.has(id)===shared);
      const label={deferred:"deferred",blocked:"not ready",added:"newly ready",ready:"ready"}[intent.metric];
      const details=intent.listMatches?subset.map(id=>"\n• "+(r.order_labels?.[id]?.customer||"Order")+" · "+id).join(""):"";
      return [r.name+" · "+subset.length+(subset.length===1?" order ":" orders ")+label+(shared?" under both ":" under ")+left.policy+
        (shared?" and ":" but not under ")+right.policy+". Compared by order ID. Simulation only."+details,source];
    }
    if(intent.safety && best) return [r.name+": "+valid.length+" of "+r.plans.length+" policies preserve all "+
      r.protected_ids.length+" urgent orders without overallocating: "+valid.map(p=>p.policy).join("; ")+
      ". This is a simulation, not authorization to execute a plan.",source];
    if (!intent.safety && (intent.changedOrders || intent.urgentDetail || (intent.metric && !intent.leastDisruptive))) {
      // Match the initial policy displayed by Rescue Desk when no plan is acceptable.
      const plan = intent.policy ? r.plans.find(p=>p.policy===intent.policy)
        : best && intent.leastDisruptive ? valid.find(p=>p.policy===r.least_disruptive_observed?.policy)
        : best || [...r.plans].sort((a,b) => b.retained-a.retained || b.ready-a.ready)[0];
      if (!plan) return;
      const warning=!best ? "Do not approve. No safe plan protects all urgent orders. Showing a comparison only.\n"
        : !valid.includes(plan) ? "Do not approve. This option drops urgent orders.\n" : "";
      if(intent.deferredSubset){
        const ready=r.order_map?.ready_by_policy?.[plan.policy];
        if(!list(ready)||!list(plan.deferred)||plan.deferred.some(id=>ready.includes(id)))return;
        return [warning+r.name+" · "+plan.policy+". All "+plan.deferred.length+
          " deferred orders are not ready under that plan. This counts only the previously ready orders that lost coverage.",source,plan.policy];
      }
      if (intent.urgentDetail && !intent.changedOrders) {
        const ids=plan.missing_urgent;
        if (!list(ids) || new Set(ids).size!==ids.length || ids.some(id=>!string(id)||!r.protected_ids.includes(id)) ||
            plan.retained+ids.length!==r.protected_ids.length) return;
        const deferredUrgent=intent.metric==="deferred" && list(plan.deferred)
          ? plan.deferred.filter(id=>r.protected_ids.includes(id)).length+" urgent orders deferred. " : "";
        const missing=ids.map(id=>r.order_labels?.[id]?.customer ? r.order_labels[id].customer+" · "+id : id);
        return [warning+r.name+" · "+plan.policy+". "+plan.retained+" of "+r.protected_ids.length+
          " urgent orders protected. "+missing.length+" unprotected. "+deferredUrgent+"Simulation only."+
          (missing.length ? "\n"+missing.join("\n") : ""),source,plan.policy];
      }
      if (intent.missingParts && intent.metric==="deferred") {
        const items=orderGroups(r,plan,true);
        if (!items) return;
        return [warning+r.name+" · "+plan.policy+". Simulation only.\n"+items,source,plan.policy];
      }
      if (intent.orderList==="baseline") {
        const change=baselineChange(r,plan);
        if(!change)return;
        return [warning+r.name+" · "+plan.policy+". "+change,source,plan.policy];
      }
      if (!intent.changedOrders && intent.metric) {
        const ids=r.order_map?.ids, ready=r.order_map?.ready_by_policy?.[plan.policy];
        if (!list(ids)||ids.length!==r.order_count||!ids.every(string)||new Set(ids).size!==ids.length||
            !list(ready)||ready.length!==plan.ready||new Set(ready).size!==ready.length||ready.some(id=>!ids.includes(id))) return;
        const blocked=ids.filter(id=>!ready.includes(id));
        if (![plan.deferred,plan.added].every(a=>list(a)&&new Set(a).size===a.length) ||
            plan.deferred.some(id=>!blocked.includes(id)) || plan.added.some(id=>!ready.includes(id))) return;
        const text=warning+r.name+" · "+plan.policy+". "+plan.ready+"/"+r.order_count+" ready, "+
          plan.retained+"/"+r.protected_ids.length+" urgent protected, "+plan.units_overallocated+" overallocated units. "+
          blocked.length+" not ready: "+plan.deferred.length+" deferred and "+(blocked.length-plan.deferred.length)+
          " already blocked. "+plan.added.length+" newly ready. Simulation only.";
        const otherPolicy=intent.comparePlans ? intent.selectedPolicy : intent.previousPolicy;
        if (intent.comparePlans && !otherPolicy) return ["Select a plan in Rescue Desk first.",source,plan.policy];
        if (otherPolicy && (!intent.comparePlans || best)) {
          const other=r.plans.find(p=>p.policy===otherPolicy);
          const priorIds=r.order_map.ready_by_policy[otherPolicy];
          if (!other || !list(priorIds) || priorIds.length!==other.ready || new Set(priorIds).size!==other.ready ||
              priorIds.some(id=>!ids.includes(id))) return;
          const common=priorIds.filter(id=>ready.includes(id)).length;
          if(intent.metric==="deferred"){
            if(!list(other.deferred)||new Set(other.deferred).size!==other.deferred.length ||
              other.deferred.some(id=>!ids.includes(id)||priorIds.includes(id)))return;
            const delta=other.deferred.length-plan.deferred.length;
            return [text+" "+other.policy+" defers "+other.deferred.length+" versus "+plan.deferred.length+
              " under "+plan.policy+": "+Math.abs(delta)+(delta<0?" fewer":delta>0?" more":" difference in")+" deferred orders.",source,plan.policy];
          }
          const delta=plan.ready-other.ready;
          return [text+" Compared with "+other.policy+" ("+other.ready+" ready), "+
            (delta===0?"the same total":Math.abs(delta)+(delta>0?" more":" fewer")+" ready")+
            ". "+common+" of those "+other.ready+" are ready under both policies.",source,plan.policy];
        }
        const subset={blocked,deferred:plan.deferred,added:plan.added}[intent.metric];
        if (!subset?.length || !intent.listIds) return [text,source,plan.policy];
        return [text+"\n"+({blocked:"Not ready",deferred:"Deferred",added:"Newly ready"})[intent.metric]+":\n"+
          subset.map(id=>"• "+(r.order_labels?.[id]?.customer||"Order")+" · "+id).join("\n"),source,plan.policy];
      }
      if(intent.impactList && !best){
        const ids=r.order_map?.ready_by_policy?.[plan.policy];
        if(!list(ids) || !list(plan.deferred) || new Set(plan.deferred).size!==plan.deferred.length ||
           plan.deferred.some(id=>!r.order_map.ids.includes(id)||ids.includes(id)))return;
        const missing=r.protected_ids.filter(id=>!ids.includes(id));
        if(missing.length+plan.retained!==r.protected_ids.length || !list(plan.missing_urgent) ||
           missing.length!==plan.missing_urgent.length || missing.some(id=>!plan.missing_urgent.includes(id)))return;
        const affected=orderGroups(r,plan,true);
        if(!affected)return;
        return [warning+r.name+" · "+plan.policy+". "+plan.retained+"/"+r.protected_ids.length+
          " urgent protected. "+missing.length+" urgent orders at risk (IDs):\n"+missing.join("\n")+
          "\nCompared with the baseline (groups may overlap):\n"+affected+"\nSimulation only.",source,plan.policy];
      }
      const groups=orderGroups(r,plan,intent.orderList==="deferred");
      if (!groups) return;
      return [warning+r.name+" · "+plan.policy+".\n"+groups+"\n"+
        plan.ready+"/"+r.order_count+" ready · "+plan.retained+"/"+r.protected_ids.length+
        " urgent protected · "+plan.units_overallocated+" overallocated units. Simulation only.",source,plan.policy];
    }
    if (!best) {
      const first=[...r.plans].sort((a,b)=>b.retained-a.retained || b.ready-a.ready)[0];
      const s=r.shortage_proof?.[0];
      const reason = s && string(s.item) && count(s.need) && count(s.eligible_at_most)
        ? ` Protected orders need ${s.need} units of ${s.item}; at most ${s.eligible_at_most} are eligible.` : "";
      return [`${r.name}: do not approve. None of the tested plans preserves all ${r.protected_ids.length} urgent orders.${reason} No safe plan. In the highest-retention comparison, ${first.ready}/${r.order_count} ready, ${first.retained}/${r.protected_ids.length} urgent protected and ${r.order_count-first.ready} of ${r.order_count} orders are not ready. This is a simulation.`,source];
    }
    if (intent.leastDisruptive) {
      const alt=valid.find(p=>p.policy===r.least_disruptive_observed?.policy);
      if (!alt || !list(alt.deferred) || !list(best.deferred)) return;
      return [`${r.name}: “${alt.policy}” defers the fewest previously ready orders (${alt.deferred.length}), keeps ${alt.ready} ready and preserves all ${alt.retained} protected orders. The maximum-ready option has ${best.ready} ready, with ${best.deferred.length} deferred. Both are simulations.`,source];
    }
    const compare=r.plans.map(p=>`${p.policy}: ${p.ready} ready`).join("; ");
    return [`${r.name}: the best tested plan is “${best.policy}”. It keeps ${best.ready} of ${r.order_count} orders ready and preserves ${best.retained} of ${r.protected_ids.length} urgent orders without overallocating stock. Tested alternatives: ${compare}. No inventory was changed.`,source,best.policy];
  }

  function receiptAnswer(intent,d) {
    const proof=d.receipt, b=proof?.body;
    if (!b || proof.matchedSCO !== true || !/^[a-f0-9]{64}$/i.test(proof.sha256 || "") ||
        b.rule!==intent.rule || !date(b.snapshot?.as_of)) return;
    if(intent.receiptAlt && !b.outcomes?.chronos_96_only)
      return ["The "+b.rule+" receipt contains no reservation-only outcome. Its prior losses cannot be inferred from another method.",
        "Dispatch receipt · SCO inventory matched · "+b.snapshot.as_of+" · SHA-256 "+proof.sha256];
    const comparator=intent.comparator || (b.outcomes?.guarded?"guarded":"published");
    if (!["guarded","published","fefo"].includes(comparator)) return;
    const c=b.outcomes?.chronos?.metrics, g=b.outcomes?.[comparator]?.metrics;
    if (c && !b.outcomes?.[comparator] && intent.comparator)
      return ["There is no "+comparator+" RushProof comparison in the "+b.rule+" receipt. Ask for the published comparison instead.","Dispatch receipt · SCO inventory matched · "+b.snapshot.as_of+" · SHA-256 "+proof.sha256];
    if (!c || !g || ![c.complete_orders,g.complete_orders,c.remaining_at_risk,g.remaining_at_risk].every(count) ||
        !list(c.lost_prior) || !list(b.reference?.before_ids)) return;
    const diff=g.remaining_at_risk-c.remaining_at_risk;
    const risk=diff===0 ? "the same quantity at risk" : `${Math.abs(diff)} ${diff>0?"fewer":"more"} units at risk`;
    const variant=comparator==="fefo"?"same-input FEFO":comparator==="guarded"?"guarded RushProof":"published RushProof";
    const source=`Dispatch receipt · SCO inventory matched · ${b.snapshot.as_of} · SHA-256 ${proof.sha256}`;
    if (intent.actualDispatch) return ["This hypothetical receipt does not record actual shipments. I cannot verify a dispatched quantity from it.",source];
    if(intent.receiptRank) {
      const plans=Object.entries(b.outcomes);
      const names={chronos:"Chronos",chronos_96_only:"Reservation-only",guarded:"Guarded RushProof",published:"Public RushProof",fefo:"FEFO"};
      if(!plans.every(([key,p])=>Object.hasOwn(names,key) && count(p.metrics?.complete_orders) && list(p.metrics.lost_prior)))return;
      const top=Math.max(...plans.map(([,p])=>p.metrics.complete_orders));
      return ["Most complete orders under the "+b.rule+" rule: "+top+". "+plans.filter(([,p])=>p.metrics.complete_orders===top)
        .map(([k,p])=>names[k]+" drops "+p.metrics.lost_prior.length+" previously covered").join("; ")+". Simulation only.",source];
    }
    if ((intent.receiptAlt || intent.alternatives) && b.outcomes.chronos_96_only) {
      const m=b.outcomes.chronos_96_only.metrics;
      if (!m || !count(m.complete_orders) || !list(m.lost_prior)) return;
      return [`The reservation-only alternative completes ${m.complete_orders} orders and drops ${m.lost_prior.length} previously covered ${m.lost_prior.length===1?"order":"orders"}. The retain-all plan completes ${c.complete_orders} and drops ${c.lost_prior.length}. Both figures use the same hypothetical receipt and the ${b.rule} rule.`,source];
    }
    const lost=list(g.lost_prior) && g.lost_prior.every(id=>b.reference.before_ids.includes(id)) &&
      new Set(g.lost_prior).size===g.lost_prior.length ? " "+variant+" loses "+g.lost_prior.length+" previously covered orders." : "";
    if(intent.priorLoss && !lost)return;
    return [`Under the ${b.rule} shelf-life rule, the hypothetical receipt gives Chronos ${c.complete_orders} complete orders versus ${g.complete_orders} for ${variant}. Chronos leaves ${risk} and loses ${c.lost_prior.length} of ${b.reference.before_ids.length} previously covered orders. Remaining at risk: ${c.remaining_at_risk} units for Chronos, ${g.remaining_at_risk} for ${variant}.`+lost,
      source];
  }

  const handlers={calls:callsAnswer,suppliers:suppliersAnswer,order:orderAnswer,dashboard:dashboardAnswer,
    lot:lotAnswer,humidity:humidityAnswer,resilience:resilienceAnswer,rescue:rescueAnswer,receipt:receiptAnswer};
  // One wording per failure kind, shared by the page and the tests.
  // data: records arrived but lack or contradict what the answer needs.
  // transport: SCO could not be reached or returned an error. Only this
  // kind suggests retrying; retrying a data gap returns the same gap.
  function failure(kind) {
    if (kind==="transport") return "I could not reach the SCO records (connection or server error), so nothing was answered. Try again in a moment.";
    return "The SCO records I received do not contain what this answer needs, or they disagree with each other. This is a data gap, not a connection error, so retrying will not change it. Check the source view for what is available.";
  }
  function answerTurn(intent,evidence={}) {
    const limits={...Scope.limits,
      "partial-hold":"Rescue Desk simulates whole lot holds only. A partial loss needs a separate calculation. Choose one critical lot, every PART001 lot or a lot with a substitute.",
      "safety-scope":"“It” could mean the plan on screen or the hypothetical shortage you just asked about. Ask “Is the selected plan safe?” for the plan on screen, or select that scenario in Rescue Desk first. Neither answer authorizes dispatch.",
      "select-on-screen":"I cannot change the plan selected on screen. The desk is read-only. Choose a plan under Tested plans in Rescue Desk, then ask again.",
      "relation-scope":"I can compare the plan you selected with the recommended plan for the scenario on screen, but not under an extra condition. Ask without the condition, or set up that scenario in Rescue Desk first.",
      "follow-scope":"That follow-up needs a subject I can carry over. Ask it in full, for example “Which orders are deferred under the selected option?” or “Who should I call in 10 minutes?”",
      "inventory-scope":"I can check the SCO snapshot, not live inventory. Which do you need for one PART code: the recorded total or the first eligible lot?",
      "date-scope":"Apply the requested date in Lots, then ask about the displayed result without a date. I cannot substitute another snapshot.",
      forecast:"The humidity record is an observation, not a forecast. I cannot predict future humidity.",
      "comparison-scope":"Which two plans or scenarios should I compare? Select one on screen and name the other.",
      "one-reference":"Choose one comparison for Chronos: published RushProof, guarded RushProof or same-input FEFO.",
      "apply-rescue":"Select Try alternative in Rescue Desk first. Which shortage scenario should I check?",
      "order-scope":"Which orders do you mean? Ask for deferred orders, all affected orders or all orders not ready under the selected option.",
      "apply-calls":"Select Compare call options to confirm your call budget first.",
      history:"I cannot verify a dispatched quantity or actual shipment from these simulations. A readiness estimate cannot guarantee shipment.",
      "call-history":"I cannot support a claim about calls made. The call plan has no call history.",
      approval:"Do not approve or dispatch from this preview. This desk is read-only.",
      "one-product":"I cannot support a comparison across products. Please specify one product per lot lookup so I can check its expiry.",
      clarify:"Please specify a PART code and quantity, or the shortage scenario and plan you want to check.",
      "apply-lookup":"Run the lot lookup first to confirm the product, warehouse and date."
    };
    if(intent?.partialHold && intent.reason==="condition")return {status:"unsupported",context:intent.context,source:"",text:limits["partial-hold"]};
    if (intent?.projection)return {status:"unsupported",context:Object.freeze({topic:"lot",product:intent.projection.product,
      expiryPreview:Object.freeze({...intent.projection})}),source:"",text:Scope.dateNotice(intent.projection)};
    if (Object.hasOwn(limits,intent?.reason)) return {status:"unsupported",context:intent.context??null,source:"",text:limits[intent.reason]};
    if (intent?.reason==="unit-scope") return {status:"unsupported",context:null,source:"",
      text:"Please specify a single positive whole number of units to compare with the first eligible lot."};
    if (intent?.reason==="budget-scope") return {status:"unsupported",context:null,source:"",
      text:"How many minutes are available for supplier calls? Please give one total in whole minutes, from 0 to 480."};
    if (intent?.reason==="lot-scope") return {status:"unsupported",context:null,source:"",
      text:"Which product should I look up? Please specify its PART code."};
    if (intent?.reason === "attribution") return {status:"unsupported",context:intent.context,source:"",
      text:"The available SCO records do not establish who is responsible. I can show the impact of a shortage on orders."};
    if (intent?.reason === "impact-scope") return {status:"unsupported",context:null,source:"",
      text:"Which shortage scenario should I check: one critical lot, all PART001 lots, or a lot with a substitute?"};
    if (intent?.reason === "plan-scope") return {status:"unsupported",context:null,source:"",
      text:"Select a plan in Rescue Desk first, or ask about the recommended plan for a specific scenario."};
    if (intent?.topic === "unsupported" && intent.reason === "write") {
      return {status:"unsupported", context:null, source:"",
        text:"This desk is read-only. I cannot change inventory or orders, make or schedule calls, close incidents or reserve stock. I can check the current lot or compare a simulated shortage."};
    }
    if (!intent || !Object.hasOwn(handlers,intent.topic)) return {status:"unsupported",context:null,source:"",
      text:"I can explain warehouse evidence about suppliers, lot selection, humidity, rescue plans and dispatch receipts. I cannot support that request with those records. Try “Which suppliers should I call in 20 minutes?” or “What is the next eligible lot for PART004?”"};
    let result;
    if(intent.verifyBottleneck){
      const {rescue:r,preparation:p}=evidence;
      const item=p?.comparison?.bottleneck_item;
      const protectedIds=p?.comparison?.protected_order_ids;
      if(!item || !r || !p.warehouse || p.warehouse!==evidence.dashboard?.location ||
          p.policy!=="protected" || p.order_count!==r.order_count ||
          !list(protectedIds) || !list(r.protected_ids) || !protectedIds.length ||
          protectedIds.length!==r.protected_ids.length || new Set(protectedIds).size!==protectedIds.length ||
          new Set(r.protected_ids).size!==protectedIds.length || !protectedIds.every(id=>r.protected_ids.includes(id)) ||
          p.inventory_source!=="SC_Data.ProductInventory" ||
          p.demand_snapshot_commit!==r?.demand_commit || p.scenario_date_utc!==evidence.dashboard?.scenarioDate ||
          !r?.held?.length || !r.held.every(v=>v.item===item) ||
          !r.shortage_proof?.some(v=>v.item===item && v.eligible_at_most===0))
        return {status:"unsupported",context:null,source:"",text:Scope.limits.condition};
    }
    if(intent.additionalLots!==undefined){
      const {rescue:r,critical:c}=evidence;
      const lots=plan=>Array.isArray(plan?.held) && plan.held.every(v=>v?.item==="PART001" && typeof v.lot==="string" && v.lot && Number.isInteger(v.units) && v.units>0);
      if(intent.rescueCase!=="severe" || !Scope.compatible(r,"severe") || !Scope.compatible(c,"critical") ||
         !lots(r) || !lots(c) || c.held.length!==1 || !r.order_map || !c.order_map ||
         r.protected_ids.length!==c.protected_ids.length || !c.protected_ids.every(id=>r.protected_ids.includes(id)) ||
         new Set(r.held.map(v=>v.lot)).size!==r.held.length || r.held.length!==1+intent.additionalLots ||
         !r.held.some(v=>v.lot===c.held[0].lot && v.units===c.held[0].units) ||
         !r.shortage_proof?.some(v=>v.item==="PART001" && v.eligible_at_most===0))
        return {status:"unsupported",context:null,source:"",text:Scope.limits.condition};
    }
    if(intent.expectedUrgent!==undefined){
      const observed=intent.topic==="rescue"?evidence.rescue?.protected_ids?.length:
        intent.topic==="resilience"?evidence.resilience?.protected:undefined;
      if(intent.expectedUrgent!==observed)
        return {status:"unsupported",context:Scope.alteredContext(intent),source:"",text:Scope.limits.population};
    }
    if(intent.readyTarget!==undefined && Scope.compatible(evidence.rescue,intent.rescueCase) &&
       evidence.rescue.plans.filter(p=>p.ready===intent.readyTarget).length!==1)
      return {status:"unsupported",context:null,source:"",text:Scope.limits["plan-id"]};
    try { result=handlers[intent.topic](intent,evidence); } catch { result=undefined; }
    if (!result) return {status:"unavailable",context:null,source:"",text:failure("data")};
    const prefix=intent.additionalLots?"One critical lot plus "+intent.additionalLots+" others matches all "+evidence.rescue.held.length+" held PART001 lots in the simulation. ":"";
    return {status:"answered",text:prefix+result[0],source:result[1],context:Scope.remember(intent,result[2]),
      ...(result[2] ? {evidencePolicy:result[2]} : {})};
  }
  // A revised population stays bound until the original set is named again;
  // an explicit return is marked so that a UI reset cannot be mistaken for it.
  function answer(intent,evidence={}) {
    const result=answerTurn(intent,evidence);
    if(result.context?.population==="altered")return result;
    if(intent?.populationRestored)
      return {...result,context:Object.freeze({...(result.context||{}),population:"original"})};
    const carry=intent?.populationContext;
    if(!carry)return result;
    return {...result,context:Object.freeze({...(result.context||carry),population:"altered"})};
  }
  const api=Object.freeze({interpret,answer,failure});
  if (typeof module!=="undefined" && module.exports) module.exports=api;
  else root.ScoAssistant=api;
})(globalThis);
