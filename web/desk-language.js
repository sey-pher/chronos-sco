"use strict";

// Only these public warehouse concepts can cross the language-routing boundary.
// No free text. For population questions only, concept order is significant.
(function (root) {
  const vocabulary = {
    outreach:["outreach","outreach window","outreach round","follow up calls","follow up by phone","phone outreach","should i call","should we call"],
    minutes_10:["ten minutes","10 minutes","ten minute","ten","10"],
    minutes_20:["twenty minutes","20 minutes","twenty minute","twenty","20"],
    minutes_30:["thirty minutes","30 minutes","thirty minute","half an hour","half hour","thirty","30"],
    prairie:["prairie crunch snacks","prairie crunch","prairie"],
    punctuality:["punctuality","punctual","delivery record"],
    delivery_history:["delivery history","past delivery","past deliveries","delivery timeline"],
    part004:["part004","part zero zero four","part four"],
    stock_rotation:["stock rotation","first eligible batch","first usable batch","earliest usable batch","earliest usable","batch to use first","lot ships first"],
    air_moisture:["outdoor moisture","outside moisture","moisture level","dampness","damp","air moisture","outdoor air","outside air","air outside","humidity reading"],
    expiry_risk:["short dated stock","short dated batches","short dated inventory","short dated","ageing stock","aging stock"],
    stress_readiness:["under stress","all disruptions","across disruptions","every disruption","all disruptions combined","survive disruptions","across scenarios"],
    ready_count:["packable","packable orders","ready count","dispatchable","dispatchable orders","orders stay ready"],
    protection:["high priority","protected","priority commitments"],
    critical_hold:["bottleneck batch","one bottleneck batch","one bottleneck batch withheld","critical lot is held"],
    severe_hold:["every bottleneck batch","all bottleneck batches","all bottleneck batches withheld"],
    impact:["impact","fallout","consequences"],
    coverage_focus:["overall","overall coverage","big picture","headline"],
    list_focus:["individual commitments","specific commitments","affected commitments","itemized"],
    substitute_hold:["replaceable batch","a replaceable batch","spare batch"],
    comparison:["benchmark","benchmark comparison","dispatch benchmark"],
    hard_cutoff:["hard cutoff","hard cut off","hard boundary"],
    boundary_allowed:["boundary counts","expiry boundary counts","boundary included","boundary included rule"],
    reason:["rationale","reasoning","justification","basis"],
    runner_up:["runner up","second choice","next best batch"]
  };
  const neutral = new Set(("a an the your our my i me us we this that it its which what who how when " +
    "is was were are would could can should has have had do does did of in on for by at as from with " +
    "still there much many more any worth most highest only please tell show give about and instead " +
    "behind available time minutes outside level partners merit look like fit fits if").split(" "));
  const contexts = new Set(["calls","suppliers","order","dashboard","lot","humidity","resilience","rescue","receipt"]);
  const terms = new Map();
  for (const [cue, phrases] of Object.entries(vocabulary)) {
    for (const phrase of phrases) {
      const words = phrase.split(" ");
      if (!terms.has(words[0])) terms.set(words[0], []);
      terms.get(words[0]).push({words,cue});
    }
  }
  for (const phrases of terms.values()) phrases.sort((a,b)=>b.words.length-a.words.length);

  // The desk computes a possible call schedule. It has no call-history record.
  function asksAboutPastCalls(question, previous) {
    if (typeof question !== "string") return false;
    const q=question.toLowerCase();
    if (/^why (?:did you (?:choose|pick|select)|were) (?:those|these|the) (?:suppliers|vendors)(?: selected| chosen)?[?!. ]*$/.test(q)) return false;
    const mentionsCalls=/\b(?:outreach|calls?|calling|called|phoned?|contacted|dialed|dialled)\b/.test(q);
    const anotherSubject=/\b(?:humidity|moisture|damp|lot|batch|receipt|rescue|supplier performance|purchase order|part\d+)\b/.test(q);
    if (!mentionsCalls && !(previous?.topic==="calls" && !anotherSubject)) return false;
    // A hypothetical deduction from a proposed budget is not call history.
    // Keep every other historical cue, including actual calls, in the frame.
    const frame=q.replace(/\bif (?:i|we) spent\b/g,"if we spend")
      .replace(/\bif (?:i|we) (?:had|were)\b/g,"if we have")
      .replace(/\b(?:should|could|would) be (?:called|phoned|contacted)\b/g,"might get a call");
    return /\b(?:did|was|were|had|already|actually happened|previously|yesterday|historical|logged|spent|called|phoned|contacted|dialed|dialled|lasted|took|got a call|received (?:a|our) call|have (?:we|i|you|our partners)|has (?:anyone|anybody))\b/.test(frame);
  }

  function project(question, previous) {
    if (typeof question !== "string" || question.length > 200 || asksAboutPastCalls(question,previous)) return null;
    const text=question.trim().toLowerCase();
    if (!/^[a-z0-9 ]+[?!.]?$/.test(text)) return null;
    const normalized=text.replace(/[?!.]$/,"").trim().replace(/ +/g," ");
    const words=normalized.split(" ");
    if (words.length>30 || !/^(?:which|what|who|how|is|was|were|are|would|could|can|does|do|did|and|why|tell me|show me)\b/.test(normalized)) return null;
    if (/\binstead of\b|\b(?:do|did|perform|conduct|make|start) (?:any |the |our |my )?outreach\b/.test(normalized)) return null;
    const cues=new Set();
    for (let n=0;n<words.length;) {
      const term=terms.get(words[n])?.find(item=>item.words.every((w,i)=>w===words[n+i]));
      if (term) { cues.add(term.cue); n+=term.words.length; }
      else if (neutral.has(words[n])) n++;
      else return null;
    }
    if (!cues.size || cues.size>8) return null;
    if (cues.has("coverage_focus") && cues.has("list_focus")) return null;
    return {cues:[...cues].sort(),context:contexts.has(previous?.topic)?previous.topic:"none"};
  }

  function candidates(projection, catalog) {
    if (catalog?.version!==1 || !Array.isArray(catalog.contexts) || !catalog.contexts.includes(projection?.context) ||
        !Array.isArray(projection.cues) || !projection.cues.length || !catalog.options) return [];
    if (projection.cues.includes("coverage_focus") && projection.cues.includes("list_focus")) return [];
    return Object.keys(catalog.options).filter(id=>{
      const o=catalog.options[id];
      return (!o.contexts.length || o.contexts.includes(projection.context)) &&
        projection.cues.every(c=>o.allowed.includes(c)) && o.requires.every(group=>group.some(c=>projection.cues.includes(c)));
    });
  }

  function accepted(questionProjection, catalog, choice) {
    if (typeof choice!=="string") return null;
    const ids=candidates(questionProjection,catalog);
    if (!ids.includes(choice)) return null;
    const option=catalog.options[choice];
    if (ids.length>1) {
      // These two views answer different aspects of the same hypothetical hold.
      // Both canonical routes read the same stock and order snapshot.
      if (option.scope==="severe_rescue" && ids.every(id=>catalog.options[id].scope===option.scope && catalog.options[id].topic==="rescue")) {
        return questionProjection.cues.includes("coverage_focus") && questionProjection.cues.includes("list_focus") ? null : option;
      }
      // Generic readiness could ask about a single hold or a stress-tested list.
      // An existing topic may resolve it; the router cannot silently invent scope.
      const contextual=ids.filter(id=>catalog.options[id].topic===questionProjection.context);
      if (contextual.length!==1 || contextual[0]!==choice) return null;
    }
    return option;
  }

  // The provider may be absent. Recover only closed, complete read requests.
  // Reuse the vocabulary but do not discard qualifiers from the original text
  // or infer a subject for a follow-up that has no prior verified evidence.
  function localReading(question,previous,catalog) {
    const projection=project(question,previous);
    if(!projection)return null;
    const key=projection.cues.join(",");
    // A unique label alone is insufficient: keep the complete request in
    // scope. In particular, past outreach is not a request for a new plan.
    const text=question.toLowerCase().trim().replace(/[?!.]$/,"").replace(/\s+/g," ");
    const planning=/^minutes_(?:10|20|30),outreach$/.test(key) &&
      /^which partners (?:are worth|merit) (?:phone )?outreach (?:if (?:i|we) have|in|within) (?:ten|twenty|thirty|10|20|30) minutes(?: available)?$/.test(text);
    const expiry=key==="expiry_risk" &&
      /^(?:what does (?:our )?(?:short dated (?:stock|inventory)|ageing stock|aging stock) look like(?: for us)?|show (?:me )?(?:our )?short dated (?:stock|inventory|batches))$/.test(text);
    if(planning || expiry){
      const options=candidates(projection,catalog);
      if(options.length!==1)return null;
      const choice=options[0];
      if(choice!==(planning?"call_"+projection.cues[0].slice("minutes_".length):"expiry_overview"))return null;
      return accepted(projection,catalog,choice);
    }
    const routes={
      "air_moisture":"humidity_reading",
      "part004,stock_rotation":"lot_part004",
      "impact,list_focus,severe_hold":"severe_affected_orders",
      "reason":"explain_previous"
    };
    if(!Object.hasOwn(routes,key))return null;
    const option=accepted(projection,catalog,routes[key]);
    if(!option || key==="reason" && (previous?.topic!=="lot"||!previous.product))return null;
    const tokens=question.toLowerCase().trim().replace(/[?!.]$/,"").split(/\s+/);
    const allowed=new Set(("a an the this that it its which what who how is was were are does do of in on for by "+
      "there available please tell show me about and outside").split(" "));
    for(let i=0;i<tokens.length;) {
      const term=terms.get(tokens[i])?.find(item=>item.words.every((w,j)=>w===tokens[i+j]));
      if(term)i+=term.words.length;
      else if(allowed.has(tokens[i]))i++;
      else return null;
    }
    return option;
  }
// Closed projection. Only semantic symbols leave the browser. Order,
  // clause boundaries and quantifier scope survive; user text and IDs do not.
  const concepts={
    NEG:"not never",NONE:"none nobody nothing neither",NO:"no",ONLY:"only just",
    MORE:"more greater",LESS:"less fewer",THAN:"than",AT:"at",LEAST:"least",MOST:"most",
    EXACT:"exactly",ALL:"all each every entire",ANY:"any",SOME:"some few several many",
    EXCEPT:"except excluding besides apart aside",BUT:"but however yet",AND:"and",
    FIRST:"first",LAST:"last",OF:"of among",AS:"as",BEFORE:"before",
    SAME:"same identical unchanged intact unaltered",CHANGE:"changed change altered different revised",
    ADD:"added new extra additional arrived",REMOVE:"removed cancelled canceled deleted",
    REPLACE:"replace replaced replacement replacements swapped substituted exchanged",
    URGENT:"urgent urgents rush priority",ORDER:"customer customers order orders",ORIGINAL:"original initial simulated",
    LIST:"list set roster group",COUNT:"number count total size",DEMAND:"demand quantity quantities",
    ZERO:"zero",POSITIVE:"one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred",
    IF:"if suppose assuming",FOLLOW:"those them these that",IS:"is was are were been be remain remains",
    COVER:"protect protected protecting cover covered coverage safe secure guaranteed guarantee safeguard",
    SELECTED:"selected marked current",RECOMMENDED:"recommended best",PLAN:"plan option alternative policy",
    QUESTION:"can could would should does do how will",BREAK:". , ; : ? !"
  };
  const lookup=new Map(Object.entries(concepts).flatMap(([code,s])=>s.split(" ").map(w=>[w,code])));
  const filler=new Set("a an the our their to has have had did by for in with on we i you they still from there then".split(" "));
  const scopeLabels=Object.freeze(["unchanged","changed","uncertain"]);
  function populationProjection(question,previous) {
    const s=question.toLowerCase().replace(/[’‘]/g,"'").replace(/n't\b/g," not");
    if(s.length>360 || /[^a-z0-9\s'.,;:?!-]/.test(s))return null;
    const tokens=[];
    for(const word of s.match(/[a-z0-9']+|[.,;:?!]/g)||[]){
      if(filler.has(word))continue;
      const symbol=lookup.get(word)||(/^\d{1,3}$/.test(word)?(+word===0?"ZERO":"POSITIVE"):null);
      if(!symbol)return null;
      tokens.push(symbol);
    }
    if(!tokens.includes("URGENT") || !tokens.includes("COVER") || tokens.length>48)return null;
    return {context:previous?.population==="altered"?"revised":"rescue",scope:tokens};
  }
  // An external classification may narrow the local result. It cannot grant
  // coverage, reset a revised conversation, choose stock or write any value.
  function reconcilePopulation(local,choice,previous) {
    if(!scopeLabels.includes(choice))return local;
    if(local.topic!=="rescue" && !["population","population-scope"].includes(local.reason))return local;
    if(choice==="unchanged")return local;
    const scope=typeof module!=="undefined" && module.exports ? require("./desk-scope.js") : root.DeskScope;
    return {topic:"unsupported",reason:choice==="changed"?"population":"population-scope",
            context:scope.alteredContext(previous)};
  }

  // Pure part of the browser resolver, shared by the page and the tests.
  // The page adds only transport: the catalog fetch and the optional selector.
  // Returns {intent} when the reading is final, {needsCatalog:true} when the
  // static catalog must be read first, or the operands for the selector call.
  function resolveLocal(question, previous, screen, env) {
    const {view=null, lotTouched=false, catalog=null, interpret}=env||{};
    if (typeof interpret!=="function") throw new TypeError("interpret is required");
    const parse=q=>interpret(q,previous,screen);
    let local=parse(question);
    if (view==="index" && !screen && (lotTouched || !/\bPART\d+\b/i.test(question)) && (local.topic==="lot" || local.breakdown || local.reason==="lot-scope"))
      return {intent:{topic:"unsupported",reason:"apply-lookup"}};
    if (asksAboutPastCalls(question,previous) &&
        (local.topic==="calls" || /\b(?:outreach|calls?|calling|called|phoned?|contacted)\b/i.test(question)))
      return {intent:{topic:"unsupported",reason:"call-history"}};
    // Consult the semantic selector before an apparent local success can
    // bypass it. No provider path for writes, unrelated queries or pending UI.
    const population=view==="rescue" && !!screen && !screen.pending &&
      (local.topic==="rescue" || ["population-scope","population"].includes(local.reason)) &&
      populationProjection(question,previous);
    if (!population && (local.reason || screen?.pending || local.recorded)) return {intent:local};
    const known=local.topic!=="unsupported";
    // Keep a verified local interpretation for explicit call-planning questions.
    const plan=/^which (?:partners|suppliers) (?:merit|are worth) outreach (?:in|within) (ten|twenty|thirty) minutes[?!.]?$/i.exec(question.trim().replace(/\s+/g," "));
    if (plan && !known) {
      const minutes={ten:10,twenty:20,thirty:30}[plan[1].toLowerCase()];
      local={...interpret("Who should I call in "+minutes+" minutes?",previous),localCallPlan:true};
    }
    const projection=population || project(question, previous);
    if (!projection) return {intent:local};
    // Keep the original reading intact on abstention, mismatch or transport error.
    // Never use a reduced projection to replace a different verified operation.
    function compatible(option) {
      if (!known) return true;
      const canonical=parse(option.question);
      if (canonical.topic!==local.topic) return false;
      // The label establishes a budget, never who to call or which details to show.
      if (local.topic==="calls") return local.budget===canonical.budget;
      return JSON.stringify(canonical)===JSON.stringify(local);
    }
    if (!population) {
      if (!catalog) return {needsCatalog:true,intent:local};
      if (!candidates(projection,catalog).some(id=>accepted(projection,catalog,id) && compatible(catalog.options[id])))
        return {intent:local};
      // This fallback uses the same validated intent and evidence pipeline.
      // It never replaces a local refusal or changes what leaves the browser.
      const fallback=localReading(question,previous,catalog);
      if(fallback && local.topic==="unsupported" && !local.reason){
        const resolved=parse(fallback.question);
        if(resolved.topic===(fallback.topic==="context"?previous?.topic:fallback.topic)){
          if (resolved.topic==="lot" && view==="index" && !screen && lotTouched)
            return {intent:{topic:"unsupported",reason:"apply-lookup"}};
          local={...resolved,localReading:fallback.question};
        }
      }
    }
    return {intent:local,projection,population,known,compatible,parse};
  }

  const api=Object.freeze({resolveLocal,populationProjection,reconcilePopulation,project,candidates,accepted,asksAboutPastCalls,localReading});
  if (typeof module!=="undefined" && module.exports) module.exports=api;
  else root.DeskLanguage=api;
})(globalThis);
