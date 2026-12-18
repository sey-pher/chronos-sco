"use strict";
// Keep the visible selection independent of the last verified answer. A question
// binds each dimension separately: changing a policy does not reset a scenario,
// and a conversation about a different case never edits the selected policy.
(function(root) {
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const validTopics=["calls","suppliers","order","dashboard","lot","humidity","resilience","rescue","receipt"];
  const names={critical:"One critical PART001 lot",severe:"Every PART001 lot (stress test)","no-impact":"A lot with a substitute"};
  const fields={
    calls:["budget"],suppliers:["supplier","overdue"],order:["supplier"],
    lot:["product","requestedUnits","recorded"],dashboard:["product","breakdown"],receipt:["rule","comparator","receiptAlt"],
    resilience:["worldMatch","world","reservedSet"],humidity:[],
    rescue:["rescueCase","policy","metric","changedOrders","orderList","leastDisruptive","impactCount","verifyBottleneck"]
  };
  function remember(intent,policy) {
    // No implicit defaults from unrelated topics, raw questions, previous
    // comparison operands, model output or chains of nested contexts.
    const state={topic:intent.topic};
    for (const k of fields[intent.topic]) if(intent[k]!=null) state[k]=intent[k];
    if(intent.topic==="rescue" && policy) state.policy=policy;
    if(intent.topic==="rescue" && intent.previousPolicy && intent.previousPolicy!==policy)
      state.counterpart=intent.previousPolicy;
    // One canonical record of the list that was asked for. Several readings
    // ("which are deferred", "what gets pushed back") share it, so a change of
    // plan can carry the operation while the new selection owns the operands.
    if(intent.topic==="rescue"){
      const kind=listKind(intent);
      if(kind){
        state.followList=kind;
        // Keep the identification detail of the list that was asked for:
        // one "customer · ID" row per order, or grouped rows.
        state.followShape=intent.metric && intent.listIds && !intent.changedOrders ? "ids" : "groups";
      } else if(["deferred","ready","blocked","added"].includes(intent.metric) && !intent.listIds && !intent.comparePlans){
        state.followCount=intent.metric;
      }
    }
    return Object.freeze(state);
  }
  // Carry only the kind of list previously verified for the displayed plan.
  // The new selection owns all operands. Never reuse rows or a previous comparison.
  function listKind(intent) {
    if(!intent || intent.topic!=="rescue")return null;
    if(["affected","deferred"].includes(intent.followList))return intent.followList;
    if(intent.changedOrders && ["affected","deferred"].includes(intent.orderList))return intent.orderList;
    if(intent.impactList)return "affected";
    if(intent.metric==="deferred" && intent.listIds && !intent.comparePlans)return "deferred";
    return null;
  }
  function reselect(previous,oldView,next) {
    if(!next || previous?.topic!=="rescue" || previous.population==="altered" ||
       previous.rescueCase!==oldView?.rescueCase || previous.policy!==oldView?.policy ||
       next.rescueCase!==oldView?.rescueCase || !next.policy)return next;
    const kind=listKind(previous);
    if(["affected","deferred"].includes(kind))
      return Object.freeze({...next,followList:kind,...(previous.followShape?{followShape:previous.followShape}:{})});
    return previous.followCount ? Object.freeze({...next,followCount:previous.followCount}) : next;
  }
  // Bind the quantifier inside the affected stock phrase, never across an
  // order population, a policy name or a second clause. Unresolved conditions
  // must not fall through to the desk's default one-lot comparison.
  function normalizeParts(text) {
    const digits="zero|oh|one|two|three|four|five|six|seven|eight|nine";
    const spoken=new RegExp("\\bpart ((?:(?:"+digits+")[ -]+){2}(?:"+digits+"))\\b(?![ -]+(?:"+digits+"|\\d+)\\b)","g");
    return text.replace(spoken,(_,words)=>"part"+words.split(/[ -]+/).map(w=>w==="oh"?0:numberWords[w]).join(""));
  }
  function shortageScope(q) {
    const words=q.replace(/[?!.]+$/,"").replace(/\bevery (?:single|last) (?=part\d+ (?:batch|lot)\b)/g,"every ");
    const noun=String.raw`(?:(all but one|not all|all|every|each|some|no|a single|one|a|the|only|half of the|none of the) )?(?:(critical(?: part\d+)?|bottleneck|part\d+|replaceable|substitute) )(lot|lots|batch|batches)\b`;
    const stock=new RegExp("\\b"+noun,"g");
    const matches=Array.from(words.matchAll(stock));
    if(!matches.length)return null;
    const [match]=matches, [phrase,quant,modifier,head]=match;
    const left=words.slice(0,match.index).trim(),right=words.slice(match.index+phrase.length).trim();
    const status=/^(?:(?:is|are|was|were|has been|have been) )?(not |never )?(withheld|on hold|blocked|unavailable|held|released|available|unblocked|quarantined)\b/.exec(right);
    const shape=/\b(?:individual (?:orders|commitments)|which (?:urgent )?orders|list (?:the )?affected orders)\b/.test(words)?"list":"summary";
    const reject=reason=>({reason});
    const subject=modifier==="bottleneck"?"bottleneck":modifier.startsWith("critical")?"critical":
      /^(replaceable|substitute)$/.test(modifier)?"substitute":"product";
    const universal=/^(all|each|every)$/.test(quant);
    const singular=/^(one|a|a single|the)$/.test(quant) && /^(batch|lot)$/.test(head);
    const impact=/\b(?:impact|fallout|consequences?|effect|happens?)\b/.test(words);
    if(!status){
      if(/\b(?:partly|partially|not|never|fraction|portion|subset|half|except|excluding)\b|n't\b/.test(right) &&
         /\b(?:withheld|held|on hold|blocked|unavailable|available|frozen|lost|quarantined)\b/.test(right))return reject("partial");
      if(matches.length>1 && /\b(?:hold|held|withheld|withhold|blocked|unavailable|release)\b/.test(words))return reject("combined");
      if(/\b(?:except|half of|releasing|also hold|but one|excluding)\b/.test(words) && /\b(?:hold|held|withheld|blocked|release|releasing|unavailable)\b/.test(words))return reject("partial");
      if(subject==="substitute" && modifier==="replaceable" && impact)
        return singular && !right && /^(?:what is (?:the )?(?:impact|fallout|effect) of|what happens (?:with|to))$/.test(left)?{scenario:"no-impact",shape}:reject("missing");
      if(subject==="bottleneck" && /\b(?:withheld|released|blocked|unavailable|held|on hold|except|excluding|fallout)\b/.test(words))return reject("missing");
      return null;
    }
    // Preserve the established parser for historical and sequential statements,
    // policy comparisons, and explicit stock complements.
    const rest=right.slice(status[0].length).trim();
    if(matches.length>1)return reject("combined");
    if(status[1] || /^(?:released|unblocked)$/.test(status[2]) || /\b(?:except|excluding|only|unless|but|not|never|half|some|none|instead|without|neither)\b/.test(left+" "+rest) ||
       /^(?:not all|all but one|none of the|some|only|half of the)$/.test(quant))return reject("partial");
    if(/\bpart\d+\b/.test(modifier) && !/\bpart001\b/.test(modifier))return reject("product");
    if(status[2]==="available" ? quant!=="no" : quant==="no")return reject("availability");
    const scenario=subject==="critical" ? (singular?"critical":null) :
      subject==="substitute" ? (singular?"no-impact":null) :
      universal || quant==="no" ? "severe" : null;
    if(!scenario)return reject("quantity");
    // Match a whole condition, leaving the metric independent of it. Reject
    // extra qualifiers instead of erasing a site, a date or a second action.
    let ask;
    if(/^(?:what if|if|when|with|for|suppose|imagine|)$/.test(left) && /^[,.:;?!]/.test(rest))ask=rest.slice(1).trim();
    else if(!rest && /\b(?:if|when|with|of|for)$/.test(left))ask=left.replace(/ (?:if|when|with|of|for)$/,"");
    else if(!rest && !left)ask="";
    if(ask===undefined)return reject("condition");
    const resolved={scenario,shape,bottleneck:subject==="bottleneck"};
    if(ask==="how many orders are ready")return {...resolved,direct:true,readyCount:true};
    if(ask==="how many orders are affected")return {...resolved,direct:true,impactCount:true};
    if(/^who(?:'s| is| was| would be)? (?:responsible|accountable|to blame|at fault)$/.test(ask))return resolved;
    if(/^(?:what (?:happens|is (?:the )?(?:(?:big picture|overall) )?(?:impact|fallout|effect|consequence))|what (?:happens|will happen) to (?:the )?urgent orders|show (?:me )?(?:the )?(?:impact|fallout|effect) (?:on|for) individual (?:commitments|orders)|which (?:urgent )?orders are (?:affected|at risk)|how many orders are (?:ready|affected))$/.test(ask))
      return {...resolved,direct:true,urgentOnly:shape==="list" && /\burgent\b/.test(ask)};
    if(subject==="bottleneck" || modifier==="replaceable" || /\bbatches\b/.test(phrase)){
      if(/^(?:(?:can we (?:still )?(?:cover|protect|guarantee)|are|will) (?:the |our )?(?:original |all |same )*(?:\d+ )?urgent orders(?: (?:be )?(?:protected|safe|covered))?|how many urgent orders are (?:protected|ready))$/.test(ask))
        return {...resolved,direct:true,coverage:true};
      return reject("condition");
    }
    return resolved;
  }

  // Identify the operands before extracting a policy. A negated policy
  // is never the target. Set subtraction and intersection require both.
  function stabilityScope(q) {
    // Keep quantifiers intact so "most" or an unknown subset cannot inherit a total.
    if (/\bdispatchable orders\b/.test(q) && /\b(?:disruptions|scenarios|worlds|cases)\b/.test(q)) {
      q=q.replace(/\bdispatchable orders\b/,"stable orders").replace(/\bdisruptions\b/g,"scenarios");
      if(/^(?:how many|what is the number of) stable orders(?: are there)? (?:across|throughout|over|in) (?:the )?scenarios[?!.]*$/.test(q))
        return {q,wholeStudy:true,showFamilies:true};
    }
    if(/\b(?:ready|stable|stability)\b/.test(q) &&
       /\b(?:each|every) (?:design|reserved) (?:case|scenario|world)\b/.test(q)){
      if(/\b(?:except|excluding|without|apart|but|not|never|unless|if|outside)\b/.test(q))return {reason:"subset"};
      q=q.replace(/\b(?:each|every) (design|reserved) (?:case|scenario|world)\b/g,"$1 scenarios");
    }
    // A population is an operand, not a hint. Bind the entire population
    // before normalizing the question. A subset cannot use the design total.
    const across=/\b(?:across|throughout|over|in|for|through)\s+([^?!.,;]*?)\b(?:scenarios|cases|worlds)\b/.exec(q);
    if(across && /\b(?:stable|stability|ready|remain|stay|common|guarantee)\b/.test(q)) {
      const set=across[1].trim().replace(/^(?:(?:every one of|all(?: of)?) )?(?:the )?/,"");
      const sizes={"11":"all",eleven:"all","3 reserved":"reserved","three reserved":"reserved","8 design":"design","eight design":"design"};
      const member=Object.hasOwn(sizes,set)?sizes[set]:set;
      const comparison=/\b(?:compare|versus|vs|difference)\b/.test(q);
      if(!comparison && (!["","design","reserved","all"].includes(member) ||
          /\b(?:never|not|except|excluding|without|if|unless|but|only|instead|none|fails?|outside|average|once|any|sometimes)\b/.test(q) ||
          q.slice(across.index+across[0].length).replace(/[.?!\s]/g,"")))return {reason:"subset"};
      if(member==="all"){
        const head=q.slice(0,across.index).trim();
        if(!/^(?:how many|what is the number of) (?:stable orders(?: are there)?|orders (?:are|stay|remain|will (?:stay|remain)) (?:stable|ready))$/.test(head))return {reason:"subset"};
        return {q,wholeStudy:true};
      }
      if(!comparison && member)q=q.replace(across[0],"across "+member+" scenarios");
    }
    const predicate=/\borders? (?:that |which )?(?:(?:will|would) )?(?:are|remain|stay|be) (?:still |considered )?stable\b/;
    if(!predicate.test(q))return {q};
    const summary=q.replace(predicate,"stable orders");
    const count=/^(?:(?:please |can you |could you )?(?:tell me |show me )?)?(?:how many (?:of the )?|what(?:'s| is) the (?:count|number) of )(?:open )?stable orders\b/;
    const scope=summary.replace(count,"").replace(/[.!?]+$/,"").trim();
    if(!scope || /^(?:across|in|over|through) (?:the |all |all the )?(?:design|reserved) (?:scenarios|cases|worlds)$/.test(scope) ||
       /^(?:across|in|over|through) (?:scenarios|cases|worlds)$/.test(scope))return {q:summary};
    // Unknown subsets or joint sets must not inherit design-set totals.
    return {reason:"subset"};
  }
  function planOperands(q) {
    // A standalone observation about rank does not switch the subject of
    // the follow-up. Keep the second sentence intact for constraint checks.
    q=q.replace(/^the (selected|marked|current|chosen) (plan|option) (?:is not|isn't) the (?:best|recommended)(?: one| plan| option)?[.!] (how many urgent orders (?:would|will|does)) it (lose|protect|retain)[?.!]*$/,
      "$3 the $1 $2 $4?");
    q=q.replace(/\b(?:plan|option|policy|alternative) (?:shown |displayed )?on (?:the )?screen\b/g,"selected plan");
    const ref=/\b(selected|marked|current|chosen|displayed|recommended|recommendation|best)\b/g;
    const refs=[...q.matchAll(ref)].map(m=>({offset:m.index,role:/^(?:best|recommend)/.test(m[0])?"recommended":"selected"}));
    if(refs.length!==2 || refs[0].role===refs[1].role)return {q};
    const [left,right]=refs;
    const between=q.slice(left.offset,right.offset);
    if(/\bfrom (?:the |our |my )?$/.test(q.slice(0,left.offset)) && /\bto (?:the |our |my )?$/.test(between)){
      if(/\b(?:lose|loses|losing|lost) readiness\b/.test(q))
        return {q,operation:"minus",subject:left.role,metric:"ready"};
      return {q,ambiguous:true};
    }
    if(/\bdefer(?:s)? that\b/.test(between) && /\bkeeps? ready[?.!]*$/.test(q))
      return {q,operation:"minus",subject:left.role,metric:"deferred"};
    const set=/\b(?:but not|and not|that (?:are|were|would be) not)\b/.test(between)?"minus":
      /\b(?:in both|under both|by both|in common|shared by|common to)\b/.test(q)?"intersection":null;
    if(set && /\b(?:deferred|postponed|pushed back|slip|not ready|blocked|newly ready)\b/.test(q)){
      return {q,operation:set,subject:left.role};
    }
    // Remove only a terminal, excluded plan phrase or an introductory
    // exclusion. Never strip a quantity, an operation or a trailing command.
    const target=/(?:the |my |our )?(?:selected|marked|current|chosen|displayed|recommended|recommendation|best)(?: (?:one|option|plan|alternative|policy))?/.source;
    const tail=new RegExp("(?:,? )(?:not|excluding|rather than|instead of|as opposed to|except) "+target+"(?=[?.!]*$|, )");
    const head=new RegExp("^(?:do not use|don't use|ignore|excluding|instead of|rather than|not) "+target+"[.,:]? ");
    const positive=q.replace(tail,"").replace(head,"");
    if(positive!==q && positive.match(ref)?.length===1)return {q:positive};
    if(/\b(?:except|exclude|excluding|not|instead of|rather than|without|neither|ignore|don't)\b/.test(q))return {q,ambiguous:true};
    return {q};
  }
  function bind(q,previous,screen) {
    const last=validTopics.includes(previous?.topic)?previous:{};
    const view=screen && !screen.pending?screen:{};
    const marked=/\b(?:selected|marked|chosen|displayed|current|original plan|initial plan|viewing|on screen|on the screen|highlighted|shown|looking at|mine|my (?:plan|option)|here)\b/.test(q);
    const pointing=marked || /\bthis (?:plan|case|scenario|option|receipt|rule|lot)\b/.test(q);
    const recommended=/\b(?:recommended|recommendation|best)\b/.test(q);
    const policies=[...new Set(Array.from(q.matchAll(/\b(?:arrival|requested date|date (?:policy|option|plan)|bottleneck use|bottleneck(?=$|[?!. ,]*$| (?:policy|option|plan|alternative|instead|versus|vs|and|than)\b))\b/g),
      ([label])=>"Urgent first, then "+(label.startsWith("date")?"requested date":label==="bottleneck"?"bottleneck use":label)))];
    const named=policies[0];
    const screenPlan=view.topic==="rescue" && (pointing || last.topic!=="rescue" &&
      (named || recommended || /\b(?:ready|deferred|postponed|affected|unprotected|urgent|protected|prepared|policy)\b/.test(q)));
    const fromView=screenPlan ||
      view.topic==="receipt" && (pointing || last.topic!=="receipt" && /\b(?:rushproof|receipt|shelf.life rule|units at risk)\b/.test(q)) ||
      view.topic==="lot" && (pointing || /\bwhich lot\b/.test(q) || last.topic!=="lot" && /\b(?:this lot|eligible lot|first lot|fefo|that lot|its expiry|this product)\b/.test(q)) ||
      view.topic==="resilience" && pointing;
    const prior=(fromView || (!last.topic && view.topic)) ? view : last;
    const overlap=/\b(?:both|also ready|ready (?:as well|too)|in common|shared|overlap|of (?:them|those|these)|remain ready|still ready)\b/.test(q);
    const comparison=overlap || /\b(?:than|versus|vs|difference|compare|compared|more|fewer|additional)\b/.test(q);
    const transition=(named || recommended || marked) && last.topic==="rescue" &&
      /^(?:how many (?:more|fewer)\b|and\b|instead\b|if\b|what (?:about|if)|how about|(?:the )?(?:recommended|selected|best|marked) (?:option|plan|alternative))/.test(q);
    return {last,view,prior,marked,pointing,recommended,policies,named,overlap,comparison,transition};
  }

  function rescue(q,frame,explicit,metric) {
    const {prior,view,last,named,marked,recommended,comparison,overlap}=frame;
    const scenario=explicit || (prior.topic==="rescue" && prior.rescueCase) || "critical";
    const selected=view.topic==="rescue" && scenario===view.rescueCase ? view.policy : undefined;
    const earlier=last.topic==="rescue" && last.rescueCase===scenario ? last.policy : undefined;
    const pair=comparison && recommended && !!(named || marked);
    const second=frame.policies[1];
    // In a relative comparison the named plan is the reference. Never
    // silently replace the subject with that reference or a screen default.
    if(named && !second && !recommended && /\b(?:gain\w*|improv\w*|lose|lost|more|fewer)\b.*\b(?:over|relative to|against)\b/.test(q)){
      const subject=marked?selected:earlier;
      return {scenario,policy:subject,other:named,conflict:!subject||subject===named};
    }
    const compared=earlier && earlier===(named||selected)?last.counterpart:earlier;
    const other=pair ? named || selected : second || (comparison && named && marked ? selected :
      overlap && (named || marked) ? compared : undefined);
    const relativeCase=comparison && explicit && /\b(?:current|displayed|selected|this|present) (?:case|scenario)|\bhere\b/.test(q);
    const reference=relativeCase && view.topic==="rescue" ? view.rescueCase : null;
    const policy=recommended ? undefined : named || (marked ? selected : (!explicit && prior.topic==="rescue" ? prior.policy : undefined));
    const conflict=frame.policies.length+Number(recommended)>2 || (pair && !other) || (overlap && /\b(?:both|also ready|in common|overlap|of those \d+)\b/.test(q) && !other && metric==="ready" && !/\b(?:urgent|protected)\b/.test(q));
    return {scenario,policy,other,pair,reference,relativeCase,conflict};
  }

  // Resolve scenario families and one-based ordinals before any SCO lookup.
  function worlds(q,frame) {
    const ordinals="first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth".split(" ");
    const normalized=q.replace(/\b(\d+)(?:st|nd|rd|th)\b/g,"$1").replace(/\b[a-z]+\b/g,
      w=>ordinals.includes(w)?String(ordinals.indexOf(w)+1):w);
    const refs=[];
    for(const m of normalized.matchAll(/\b(?:(\d+) (design|reserved) (?:scenario|case)|(design|reserved) (?:scenario|case) (?:number |#)?(\d+))\b/g))
      refs.push({reserved:(m[2]||m[3])==="reserved",index:Number(m[1]||m[4])-1});
    const family=/\b(design|reserved) (?:scenario|case)\b/.exec(q)?.[1];
    const stable=/\b(?:stable|stability)\b/.test(q);
    const compareStable=stable && /\bdesign\b/.test(q) && /\breserved\b/.test(q);
    const reservedSet=/\b(?:across|in|through|over|all)\b.*\breserved (?:cases|scenarios)\b/.test(q) || /\b(?:each|every) reserved (?:case|scenario)\b/.test(q) || stable && /\breserved\b/.test(q) ||
      frame.last.topic==="resilience" && /^(?:and |what about |how about )?(?:the )?reserved (?:set|cases|scenarios)[?.!]*$/.test(q);
    const current=frame.pointing && /\b(?:scenario|case|one i selected|selected one)\b/.test(q) && (frame.view.topic==="resilience" || family);
    const follow=!current && !refs.length && !stable && !reservedSet && frame.last.topic==="resilience" &&
      /\b(?:there|that (?:same )?(?:scenario|case)|in it|of those)\b/.test(q);
    if(refs.length===1 && frame.view.topic==="resilience" && frame.comparison &&
        /\b(?:current|displayed|selected|marked|this) (?:one|case|scenario)\b/.test(q))refs.push({onScreen:true});
    if(follow && frame.last.worldMatch)refs.push(frame.last.worldMatch);
    if(current && !refs.length && frame.comparison && frame.last.topic==="resilience" && frame.last.worldMatch)
      refs.push(frame.last.worldMatch,{onScreen:true});
    return {refs,current,compareStable,reservedSet,family,follow};
  }
  function specificDate(q) {
    return /\b(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|20\d\d|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? (?:the )?\d{1,2}|\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\b/.test(q);
  }
  // Reject a response for a different simulation or an impossible allocation,
  // both at the screen and at the evidence boundary.
  function compatible(r,key) {
    if(!Array.isArray(r?.plans) || !Array.isArray(r.protected_ids))return false;
    const map=r.order_map;
    if(map){
      if(!Array.isArray(map.ids)||map.ids.length!==r.order_count||new Set(map.ids).size!==r.order_count||
         map.ids.some(id=>typeof id!=="string"||!id) || r.protected_ids.some(id=>!map.ids.includes(id)))return false;
      for(const plan of r.plans){
        const ids=map.ready_by_policy?.[plan?.policy];
        if(!Array.isArray(ids)||ids.length!==plan.ready || new Set(ids).size!==ids.length ||
           ids.some(id=>!map.ids.includes(id)) || r.protected_ids.filter(id=>ids.includes(id)).length!==plan.retained)return false;
        if(plan.missing_urgent!=null){
          const absent=r.protected_ids.filter(id=>!ids.includes(id));
          if(!Array.isArray(plan.missing_urgent) || plan.missing_urgent.length!==absent.length ||
             absent.some(id=>!plan.missing_urgent.includes(id)))return false;
        }
      }
    }
    if(!map && r.plans.some(p=>!p || p.missing_urgent!=null && (!Array.isArray(p.missing_urgent) ||
      p.missing_urgent.some(id=>!r.protected_ids.includes(id)) ||
      new Set(p.missing_urgent).size!==r.protected_ids.length-p.retained)))return false;
    const safe=r.plans.filter(p=>p && p.retained===r.protected_ids.length);
    if(safe.length ? !safe.some(p=>p.policy===r.best_observed?.policy &&
        p.ready===Math.max(...safe.map(other=>other.ready))) : r.best_observed!=null)return false;
    return Object.hasOwn(names,key) && r?.name===names[key] && r.data_source==="sco-native-inventory" &&
      r.demand_commit==="90f15b90705043aab2cd79092db925acc3604a62" &&
      r.plans.length>0 &&
      new Set(r.protected_ids).size===r.protected_ids.length && count(r.order_count) &&
      new Set(r.plans.map(p=>p?.policy)).size===r.plans.length &&
      r.plans.every(p=>p && typeof p.policy==="string" && p.policy.trim() && count(p.ready) && count(p.retained) &&
        p.units_overallocated===0 && p.retained<=p.ready && p.ready<=r.order_count && p.retained<=r.protected_ids.length);
  }
  // The planner accepts a duration only. Additional objectives must not
  // disappear when we reduce a request to a number of minutes.
  function callRestriction(q,prior,suppliers) {
    const follow=prior.topic==="calls";
    const outreach=/\b(?:calls?|calling|phone|outreach|contact|ring)\b/.test(q);
    if(outreach || follow){
      if(follow && /\b(?:ship|shipped|deliver|delivered|guarantee|definitely)\b/.test(q) && /\b(?:calls?|orders?|afterwards|those)\b/.test(q))return "call-outcome";
      if(/\b(?:reserve|save|keep|deduct|set aside|subtract|allow)\b.*\b(?:mins?|minutes?|hours?)\b.*\bfor\b/.test(q))return "budget-net";
      // The optimizer only takes a duration. Never project a qualified
      // supplier set onto an unrestricted duration.
      if((outreach || suppliers.length || /\b(?:they|them|suppliers?|vendors?)\b/.test(q)) &&
          (/\b(?:closed|unreachable|unavailable|uncontactable|off duty|out of office|on (?:holiday|vacation|leave)|not (?:open|taking|answering|available)|(?:can't|cannot|won't|doesn't|will not|isn't) (?:answer|pick up|take|accept|available|reachable|open))\b/.test(q) ||
           suppliers.length && /\b(?:if|unless|except|excluding|assuming|provided|but|given)\b/.test(q) && !/\b(?:is|are) open[.!?]*$/.test(q)))
        return "call-constraint";
    }
    const planning=/\b(?:calls?|calling|phone|outreach|contact|ring)\b/.test(q) ||
      prior.topic==="calls" && /\b(?:minutes?|budget|suppliers?|vendors?|time|break|pause)\b/.test(q);
    if(!planning)return null;
    const unit="(?:suppliers?|vendors?|calls?|companies|partners?|people|contacts?|phone calls?)";
    const amount="(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|a single|a couple of|half|one or two)";
    if(new RegExp("\\b"+amount+"(?: [a-z]+){0,2} "+unit+"\\b").test(q.replace(/\b(?:\d+|[a-z]+)[ -](?:minutes?|mins?|hours?)\b/g," ")) ||
      /\b(?:only|just|at most|no more than|at least|maximum|limit|cap|single|exactly|up to) (?:a |one |the )?(?:supplier|vendor|call|contact)\b/.test(q) ||
      /\b(?:calls?|vendors?|suppliers?)\s*(?:to|limited to|capped at|:)\s*(?:one|two|three|four|five|six|\d+)\b(?! (?:minutes?|mins?|hours?))/.test(q))
      return "call-size";
    if(/\b(?:breaks?|pauses?|lunch|interruptions?|overhead|setup time|per (?:call|supplier)|each call)\b/.test(q))return "budget-net";
    return null;
  }
  function callBudget(q, prior) {
    // Consume a compound duration as one quantity. Refuse leftover
    // fractions rather than treating an incomplete duration as a budget.
    q=q.replace(/\b(hours?) and (?:a |one )?(half|quarter)\b(?! (?:hours?|minutes?))/g,
      (_,unit,fraction)=>unit+" and "+(fraction==="half"?"30":"15")+" minutes");
    if(/\bhours?\b.*\b(?:half|quarter|third|fraction)\b/.test(q))return NaN;
    // A percentage is never a duration, even right after a call-plan turn.
    if(/\d\s*(?:%|percent\b)/.test(q) && !/\b(?:minutes?|mins?|hours?)\b/.test(q))return null;
    const active=prior.topic==="calls";
    if (active) {
      const fit = q.match(/^(?:would|could) (ten|twenty|thirty|\d+)(?: minutes?)? fit(?: instead)?[?!.]?$/);
      if (fit) {
        const words = {ten:10, twenty:20, thirty:30};
        return words[fit[1]] ?? Number(fit[1]);
      }
    }
    if (active) {
      if (/\b(?:half (?:of )?(?:that|the|my|our) (?:time|budget|window)|halve (?:it|the time|the budget))\b/.test(q))
        return /\d/.test(q)?NaN:prior.budget/2;
      const revise=/^(?:could|can|would) (?:we|i) (?:do it|fit it|manage) in (ten|twenty|thirty|\d+)(?: instead)?[?!.]*$/.exec(q);
      if (revise) return {ten:10,twenty:20,thirty:30}[revise[1]] ?? Number(revise[1]);
      if (/^(?:and )?(?:what )?if we double (?:that|the) time[?!.]*$/.test(q)) return prior.budget*2;
    }
    if (active && /^(?:what if (?:i|we) (?:have|had) )?(?:twice as much time|double the time)[?!.]*$/.test(q)) return prior.budget*2;
    const words={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,
      eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,
      twenty:20,thirty:30,forty:40,fifty:50,sixty:60};
    const planning=active || /\b(?:calls?|calling|phone|ring|contact)\b/.test(q);
    // Normalize both sides of ranges before parsing the duration. Otherwise
    // "ten to twenty minutes" looks like a single twenty-minute allowance.
    if (planning) {
      const normalized=q.replace(/\b[a-z]+\b/g,w=>Object.hasOwn(words,w)?String(words[w]):w);
      // Do not turn an unqualified quantity into a default call window.
      if (/\b(?:calls?|calling|phone|outreach|contact)\b/.test(q) &&
          /\b(?:in|within|with|have|had|only) (?:just |only )?\d+[?!. ]*$/.test(normalized))return NaN;
      // A second numerical constraint is still a constraint when spelt out.
      // Count compounds as one number and allow hours + minutes below.
      const quantities=normalized.replace(/\b(?:20|30|40|50|60)[ -][1-9](?= (?:minutes?|mins?|hours?)\b)/g,"20");
      if((quantities.match(/\b\d+\b/g)||[]).length>1 &&
         !/\b\d+ hours? (?:and )?\d+ min(?:ute)?s?\b/.test(quantities))return NaN;
      if (/\b(?:between \d+ and|\d+ (?:to|or|through)) \d+ (?:minutes?|mins?|hours?)\b/.test(normalized)) return NaN;
    }
    let text=q.replace(/\b(more|less|fewer|additional|extra) (minutes?|mins?|hours?)\b/g,"$2 $1")
      .replace(/\b(more|less|fewer) than (?:the |my )?(?:selected|applied|current|displayed|previous|last) (?:call )?(?:budget|plan|window)\b/g,"$1")
      .replace(/\b(?:a |one )?quarter (?:(?:of )?an? )?hour\b/g,"15 minutes").replace(/\bhalf an? hour\b/g,"30 minutes");
    if (planning && !/\boutreach\b/.test(q)) {
      text=text.replace(/\ban? hour\b/g,"1 hour")
        .replace(/\b(twenty|thirty|forty|fifty)[ -](one|two|three|four|five|six|seven|eight|nine)(?= (?:minutes?|mins?)\b)/g,
          (_,t,u)=>String(words[t]+words[u]))
        .replace(/\b[a-z]+(?= (?:hours?|minutes?|mins?)\b)/g,w=>Object.hasOwn(words,w)?String(words[w]):w);
    }
    const parts=[...text.matchAll(/(-?\d+(?:\.\d+)?)\s*[- ]?\s*(hours?|min(?:ute)?s?)\b/g)];
    if (!parts.length) {
      const short=active && q.match(/^(?:and|what about|how about|instead(?: use)?)\s+(\d+)[?! .]*$/);
      return short ? Number(short[1]) : null;
    }
    if (parts.some(m=>!count(Number(m[1])))) return NaN;
    const numbers=(text.match(/\d+(?:\.\d+)?/g)||[]).length;
    if (parts.length===2 && numbers===2 && /\b\d+ hours? (?:and )?\d+ min(?:ute)?s?\b/.test(text))
      return 60*Number(parts[0][1])+Number(parts[1][1]);
    // Never silently take just the first number of a multi-part constraint.
    if (parts.length!==1 || (planning && numbers>1)) return NaN;
    const minutes=Number(parts[0][1])*(parts[0][2].startsWith("hour")?60:1);
    if (/\bor less\b/.test(text)) return minutes;
    const less=/\b(?:less|fewer|shorter|minus|lose|lost|losing|removed?|subtract(?:ed)?|deduct(?:ed)?|spent|cut|reduced by|down by|taken away)\b/.test(text);
    const more=/\b(?:another|more|extra|longer|additional|plus|gain(?:ed)?|add(?:ed)?|extended by|increased by)\b/.test(text);
    if((less||more)&&/\b(?:not|never|instead of|didn't|don't|rather than|or|but)\b/.test(text))return NaN;
    if (/\b(?:less|more|fewer) than\b/.test(text) || (less && more)) return NaN;
    if (less || more) return active ? prior.budget+(less?-minutes:minutes) : NaN;
    return minutes;
  }

  // Only accept one positive whole-unit quantity. Never treat a decimal suffix as a new quantity.
  function unitRequest(q,last,product) {
    // A unit delta is relative to the last verified demand for this SKU,
    // never to the inventory quantity or an answer about a different item.
    const relative=/\b(?:more|extra|additional|fewer|less|another|plus|minus)\b/.test(q) && /\bunits?\b/.test(q);
    if(relative){
      if(last?.topic!=="lot"||last.product!==product||!count(last.requestedUnits)||!last.requestedUnits)return NaN;
      const m=/^(?:(?:and |what |how )?(?:if |about )?)?(?:(?:i|we) (?:need|needed|require|want) )?(?:(another|plus|minus) )?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)? ?(more|fewer|additional|extra|less)? units?[?.!]*$/.exec(q);
      if(!m || !!m[1]===!!m[3] || (!m[2]&&m[1]!=="another"))return NaN;
      const n=m[2]?unitRequest(m[2]+" units"):1;
      const total=last.requestedUnits+(/^(minus|less|fewer)$/.test(m[1]||m[3])?-n:n);
      return count(total)&&total>0 ? total:NaN;
    }
    const units={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
    if (/\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten|half a) dozen\b/.test(q)) return NaN;
    const text=q.replace(/\bpart\d+\b/g,"").replace(/\b(?:(?:one|a) )?dozen(?= units?\b)/g,"12")
      .replace(/\b([a-z]+)(?= units?\b)/g,(m,word,idx,t)=>{
        if (!Object.hasOwn(units,word)) return m;
        return /(?:-|twenty |thirty |forty |fifty |sixty |seventy |eighty |ninety |hundred |thousand |point |dozen )$/.test(t.slice(0,idx)) ? "0" : String(units[word]);
      });
    if (!/\d\s*units?\b/.test(text)) {
      if(/\b(?:hundred|thousand|million|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|half|zero)\b/.test(text))return NaN;
      return 0;
    }
    const m=/(?:^|\s)([1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)\s+units?\b/.exec(text);
    if (!m || /\d/.test(text.replace(m[0],""))) return NaN;
    const n=Number(m[1].replace(/,/g,""));
    return count(n) ? n : NaN;
  }

  // Resolve the event, reference and requested output separately. Only
  // *complete* questions about a simulated hold can consume a passive verb.
  const planNoun=/(?:the |this |that |my |our )?(?:current |marked |chosen |displayed |recommended |best |selected |least disruptive |requested date |arrival |bottleneck )?(?:plan|option|alternative|policy)/.source;
  const planModifier=new RegExp(" (?:under|in|by|for|with|on|if we (?:use|used|choose|chose|pick|picked)) "+planNoun+"$");
  const planPrefix=new RegExp("^(?:under|in|for|with|on) "+planNoun+",? ");
  function changeRequest(q) {
    const text=q.replace(/[?!.]+$/, "").replace(/^(?:and |then )/,"").replace(/^what changes /,"what changed ")
      .replace(/^(?:(?:can|could|would) you )?(?:please )?/,"").replace(/,? please$/,"")
      .replace(planPrefix,"").replace(planModifier,"")
      .replace(/^(?:compared (?:to|with)|relative to) (?:the )?(?:original plan|baseline),? /,"");
    const lot=/(?:the |this |that |a |one )?(?:critical |substitutable )?(?:part001 )?(?:lot|batch)/.source;
    const passive="(?:"+lot+") (?:was |is |has been |had been |would be )?(?:set aside|held|withheld|blocked|excluded|put on hold|removed)";
    const active="(?:we |sam )(?:(?:set aside|held|withheld|blocked|excluded|removed) "+lot+"|set "+lot+" aside|put "+lot+" on hold)";
    const event="(?:"+passive+"|"+active+"|(?:the |this )?(?:lot |batch )?(?:hold|exclusion))";
    const reference="(?:before "+event+"|(?:the )?(?:original |pre-hold )?baseline|(?:the )?pre-hold (?:plan|state|situation))";
    const compare="(?:(?:compared (?:to|with)|relative to|versus|vs\\.?|from) "+reference+"|(?:after|since|when|once) "+event+")";
    const summary="(?:what (?:has |had |would |did )?(?:change|changed)|what(?:'s| is| was) (?:the )?difference|how (?:did|does|would) (?:readiness|the plan|coverage) change|(?:show|explain|summarize)(?: me)? (?:the )?(?:changes|difference|impact))";
    const ready="how many (?:orders )?(?:were |are )?(?:ready|packable|covered)";
    const counts=ready+" "+reference+"(?:,? (?:and|versus|vs\\.?) (?:how many|"+ready+")(?: now)?)?";
    if(/^how many (?:orders )?(?:would be|will be|are|remain|would remain) ready (?:if nothing (?:at all )?changes|without (?:the |this )?hold|with no changes)$/.test(text))return "baseline";
    const comparePlan="compare "+planNoun+" (?:to|with|against) "+reference;
    if(new RegExp("^(?:"+summary+" "+compare+"|"+compare+",? "+summary+"|"+counts+"|"+comparePlan+")$").test(text))return "baseline";
    const subject=text.replace(/^(?:show(?: me)?|list|name|identify|tell me|give me) (?:the )?orders? (?:that |which )?/, "which orders ")
      .replace(/^(which|what|how many) (would|will|could|might) /,"$1 orders $2 ");
    const loss=/^(which|what|how many) (?:customer )?orders? (?:that |which )?(?:(?:would|will|could|might|did) )?(?:slip|slipped|fall behind|lose coverage|lost coverage|we (?:have to |need to )?(?:postpone|defer)|(?:get |got |be |are |were |have been )?(?:pushed back|put on hold|delayed|bumped|left behind))$/.exec(subject);
    if(loss)return loss[1]==="how many"?"count":"deferred";
    return null;
  }

  // Match a whole read-only request. A number in the question is never a limit on the evidence.
  function orderListQuestion(q) {
    let text=q.replace(/[?!.]+$/, "").replace(/^(?:and |then )/, "")
      .replace(/^(?:(?:can|could|would) you )?(?:please )?/, "").replace(/,? please$/, "");
    const scope = /(?:the |a |one )?(?:(?:critical|severe)(?: part001)?(?: lot)?(?: scenario| shortage| case| stress test)?|(?:all|every) part001 lots?|lot with a substitute|no[- ]impact scenario|substitutable lot)/.source;
    // A named policy can stand alone ("under arrival"). Keep the list
    // operation when only the policy changes on the following turn.
    const plan = "(?:"+planNoun+"|(?:the )?(?:arrival|requested date|bottleneck(?: use)?)(?: (?:plan|option|alternative|policy))?)";
    text=text.replace(new RegExp("^(?:in|under|for|during) "+scope+",? "), "");
    // Both “in the critical scenario by the recommended plan” and the reverse order.
    const qualifier=new RegExp(" (?:under|in|during|by|for|with) (?:"+scope+"|"+plan+")$");
    text=text.replace(qualifier,"").replace(qualifier,"");
    text=text.replace(/^(?:name|list|identify|show(?: me)?|tell me|give me) (?:the names of )?(?:all )?(?:the )?(?:(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+) )?/, "which ");
    const direct=/^(?:which|what) (?:customer )?orders? (?:that |which )?(?:are |were |get |would be |will be |would get |will get |have been )?(deferred|postponed|affected|(?:would |will )?change|changed)$/.exec(text);
    const reverse=/^(?:which|what) (deferred|postponed|affected|changed) (?:customer )?orders?$/.exec(text);
    const active=new RegExp("^(?:which|what) orders? (?:does|would|will) "+plan+" (defer|affect)$").exec(text);
    const match=direct || reverse || active;
    return match ? (/^(defer|postpon)/.test(match[1]) ? "deferred" : "affected") : null;
  }

  function rescueMetric(q,prior,switchPlan) {
    if (/\b(?:unready|not ready|blocked|unfilled|unfulfilled|not be ready|aren't ready)\b/.test(q)) return "blocked";
    if (/\b(?:newly ready|became ready|become ready|gained coverage|newly covered|added orders)\b/.test(q)) return "added";
    if (/\b(?:deferred|postponed|lose coverage|lost coverage|pushed back|deferrals|on hold|would wait|put off)\b/.test(q)) return "deferred";
    if (/\b(?:ready|readiness|overallocated|overall coverage|prepare|prepared|packable|preparedness)\b/.test(q)) return "ready";
    if (switchPlan)
      return prior.metric || prior.orderList || "ready";
    return "";
  }


// Both the card and the assistant use the applied UTC snapshot, never the
  // workstation clock. A null lot is an authenticated empty result.
  function validLot(r) {
    const day=value=>typeof value==="string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
    if(!r || r.source!=="SCO native inventory" || !day(r.scenarioDate) || !day(r.excludeThrough) ||
        Date.parse(r.excludeThrough)-Date.parse(r.scenarioDate)!==21*86400000 ||
        (r.bufferDays!=null && r.bufferDays!==21) ||
        ![r.product,r.location].every(v=>typeof v==="string" && v.trim()) || !Object.hasOwn(r,"lot"))return false;
    const lot=r.lot;
    if(lot===null)return true;
    const expiry=lot?.expiresAt;
    return !!(lot && typeof lot.id==="string" && lot.id.trim() && count(lot.quantity) && lot.quantity>0 &&
      (lot.unit===undefined || /^each$/i.test(lot.unit)) &&
      typeof expiry==="string" && /^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|\+00:00)?)?$/.test(expiry) &&
      day(expiry.slice(0,10)) && expiry.slice(0,10)>r.excludeThrough);
  }

  const limits={
    "call-outcome":"Supplier calls cover overdue orders, but the records do not show whether any of them will ship as a result. No calls were placed.",
    "receipt-input":"Dispatch compares the fixed receipt only. Changing the quantity or arrival date needs a new simulation. I cannot quote totals for that change.",
    "population":"Rescue Desk simulates only the original urgent order set, with its original membership, priorities and demand. It models changes in available stock only, so I cannot certify protection for a revised set, such as a different count, a newly urgent or removed order, or changed demand. Ask about the original urgent orders to see the simulated result.",
    "population-scope":"I cannot tell whether the urgent orders still match the original urgent order set. Rescue Desk simulates only that set, so I cannot certify protection until you confirm that no urgent order was added, removed or replaced, or ask about the original urgent orders.",
    "population-subset":"I can verify the original urgent order set only. Adding or excluding orders changes the group. To check individual orders, open “Inspect order IDs and status in every plan” in Rescue Desk. To check the full group, ask “How many of the original urgent orders are protected?”",
    "plan-id":"Which plan do you mean? Select it in Rescue Desk and ask about the selected plan, or use a policy name. A ready count alone may match multiple plans.",
    "conflicting-view":"The on-screen scenario differs from the last answer. Do you mean the selected scenario or the one we just discussed? Please name the scenario.",
    "call-size":"I can optimize for a time budget only. I cannot enforce a limit on the number of suppliers or calls. No calls were placed.",
    "budget-net":"Please give the net time for supplier calls in whole minutes, after breaks and other commitments.",
    "lot-filter":"SCO returns only the first eligible lot for this warehouse and date. I cannot exclude it or verify a replacement from this result.",
    "lot-premise":"A hypothetical stock change is outside this lookup. Apply the warehouse, product and date in Lots to check the recorded inventory.",
    "warehouse":"I cannot verify a different warehouse. Apply the warehouse and date in Lots before asking about its inventory.",
    "weather-time":"I cannot verify indoor humidity or that historical time. This record only covers the displayed outdoor station reading.",
    "condition":"I cannot match that stock condition to a verified simulation. Please specify one critical lot, all PART001 stock unavailable, or a lot with a substitute. No plan is confirmed safe for an unspecified condition.",
    "scope-date":"I cannot confirm a lot or its quantity for a different date. Apply the requested date in Lots to recalculate the 21-day cutoff.",
    "call-constraint":"The call planner uses all available suppliers. I cannot verify a restricted group or exclude suppliers from this comparison. No calls were placed.",
    "group-history":"I cannot guarantee delivery from a proposed call. This evidence only describes the backlog and the time budget.",
    "percentage":"Please specify one unambiguous humidity reading between 0 and 100 percent, not a change or a range.",
    "receipt-rule":"Please choose one receipt rule, strict or inclusive. The two results have separate evidence.",
    "subset":"This evidence only certifies stable orders for the complete scenario set. It cannot verify stability for a subset of cases.",
    "policy-choice":"Which plan should I check? Specify the selected plan, the recommendation, arrival, requested date or bottleneck use."
  };

  // Only test the expiry of the already verified on-screen lot. The next
  // qualifying lot and stock on the projected day require a new SCO lookup.
  function datedLot(q,view,products,previous) {
    const reject={reason:"scope-date"};
    if(view.topic!=="lot" || !view.expires || products.some(id=>id!==view.product) ||
       !/^\d{4}-\d\d-\d\d$/.test(view.date) || !/^\d{4}-\d\d-\d\d$/.test(view.expires))return reject;
    // A snapshot has date precision. Parse the entire duration once, sum
    // in hours, and reject partial days, ranges or a second time anchor.
    // Relative follow-ups are allowed only after an expiry projection on
    // this same snapshot. A new search or new conversation breaks the chain.
    const delta=/^(?:and |what |and what )?(?:if )?(?:(?:the |our )?(?:shipment|delivery|order) (?:slips|is delayed|moves back) (?:by )?)?(?:another|an additional) ([\w -]+)[?.!]*$/.exec(q);
    const earlier=previous?.expiryPreview;
    if(delta && (!earlier || earlier.product!==view.product || earlier.expires!==view.expires ||
        earlier.base!==view.date || earlier.lot!==view.lot))return reject;
    const anchor=/\bfrom today[.?! ]*$/.test(q);
    if(delta)q="in "+(/^(?:day|week|hour|fortnight)$/.test(delta[1])?"one ":"")+delta[1];
    if(anchor)q=q.replace(new RegExp(" (?:in )?((?:\\d{1,3}|a|"+cardinal+") (?:days?|weeks?|hours?|fortnights?)) from today[.?! ]*$")," in $1");
    const match=/\bin ([^.!?]+)[.!? ]*$/.exec(q);
    if(!match || /\b(?:not|except|unless|between|after|before|and|or|tomorrow|today|yesterday|fortnights?|weeks?|months?|days?|years?|hours?|from|plus|within|another|later|next)\b|\d/.test(q.slice(0,match.index).replace(/\bpart\d+\b/g,"")))return reject;
    const duration=new RegExp("^(\\d{1,3}|a|"+cardinal+")\\s*(days?|d|weeks?|wks?|w|hours?|hrs?|h|fortnights?)$");
    let hours=0;
    for(const term of match[1].trim().split(/ plus (?:another )?/)){
      const m=duration.exec(term);
      if(!m)return reject;
      const n=/^\d+$/.test(m[1])?Number(m[1]):cardinalValue(m[1]);
      if(!Number.isInteger(n) || n<=0)return reject;
      hours+=n*({d:24,w:168,h:1,f:336})[m[2][0]];
    }
    const shift=hours/24+(delta?earlier.shift:0);
    if(!Number.isInteger(shift) || shift>6993 || !Number.isFinite(Date.parse(view.date)))return reject;
    const day=i=>new Date(Date.parse(view.date)+i*86400000).toISOString().slice(0,10);
    return {...reject,projection:{effective:day(shift),through:day(shift+21),base:view.date,
      product:view.product,expires:view.expires,shift,lot:view.lot,anchor,delta:!!delta}};
  }
  function dateNotice(p) {
    const status=p.expires>p.through?"would still clear":"would fail";
    return (p.anchor?"If “today” means the snapshot date, this is a simulation. ":"")+
      (p.delta?"With the extra delay, the total offset is "+p.shift+" days. ":"")+
      "Using the "+p.base+" Lots snapshot, the displayed "+p.product+" lot "+status+
      " the expiry check on "+p.effective+" (expiry "+p.expires+", excluded through "+p.through+
      "). I cannot confirm which lot will be available. Apply the requested date in Lots for a new lookup.";
  }

  // An empty subset is not evidence that the whole supply is unavailable.
  // Resolve the scope of the premise, not the name of the location. Ignore
  // only modifiers which bind to the plan, SKU or a supported stock predicate.
  function restrictedSupply(s) {
    const rest=s.replace(/\b(?:in stock|on hand|at all|at (?:exactly )?0|(?:in|under|for|with) (?:my |the |this |our )?(?:selected |recommended |current |marked )?(?:plan|scenario|option)|(?:of|for) part001)\b/g," ");
    return /\b(?:at|inside|outside|within|from|across|near|in|per|among|around|throughout|except|excluding|locally|only at)\b/.test(rest) ||
      /\b(?:here|there only|local|elsewhere|subset|site|shop|outlet|branch|warehouse|store|depot|location|zone|bin|region|facility|shelf|aisle)\b/.test(rest) ||
      /\b(?:only|one|a single|each|every|our|the) (?!available|last|single unit|usable|entire|whole|part001|stock|lots?|batches?|units?)\w+(?: \w+)? (?:reports?|has|have|holds?|shows?|is out of)\b/.test(rest);
  }

  // Match a finite inventory assertion as a whole. A qualifier after
  // "available" must not be discarded by accepting a shorter prefix.
  function emptySupply(s) {
    const premise=s.replace(/^[^,.;!?]*?\b(?:if|when|assuming|given|suppose|with)\s+/,"")
      .split(/[;,!?]|\.(?:\s|$)/,1)[0].trim()
      .replace(/^(?:that |we have |there (?:are|is) |the |all |our )+/,"");
    const sku=/part001(?: (?:inventory|supply|stock|quantity|units?))?|(?:inventory|supply|stock|quantity) (?:of |for )?part001/.source;
    const subject="(?:(?:usable|available|total) )?(?:"+sku+")";
    const total=new RegExp("^"+subject+"\\s*(?:(?:is|was|equals?|reaches|drops to|falls to|at|=+|:)\\s*)?(?:exactly )?0(?: (?:usable |available )?units?)?(?: (?:left|available|remaining|on hand))?$");
    return total.test(premise) ||
      /^0 (?:usable |eligible |available )?(?:units? of part001|part001 (?:units?|stock|inventory|lots?))(?: (?:are |were |is )?(?:left|usable|available|remaining|on hand|in stock))?$/.test(premise);
  }

  // Only a positive assertion of zero total usable supply identifies the
  // all-lots-held simulation. Scope the quantity before resolving a policy.
  function supplyConstraint(text,products,stress) {
    // Counts on the demand side don't quantify supply.
    const s=text.replace(/\b(?:of (?:the )?)?\d+ (?:urgent |priority )?orders?\b|\b(?:25|83) (?:urgent|ready)\b/g,"")
      .replace(/\b(?:across|in) (?:all (?:the )?|every )(?:part001 )?(?:lots?|batches?|locations?|warehouses?|stores?|sites?)\b|(?:\beverywhere\b)/g,"")
      .replace(/\b(?:zero|0(?:\.0+)?)\b/g,"0").replace(/\s+/g," ").trim();
    const zero=/\b0\b/.test(s);
    // Operational evidence needs an asserted quantity, a single simulated
    // event and the right population. A report about a channel, an exception
    // or uncertainty about stock is not a statement of total warehouse loss.
    const uncertainty=/\b(?:unsure|uncertain|unknown|unconfirmed|unclear|unverified|unreliable|undetermined|unproven|uncorroborated|whether|rumou?r|possibly|maybe|allegedly|might be|may be|doubt\w*|disput\w*|no (?:reliable |confirmed |verified |current |valid )?(?:information|data|evidence|proof|figures?|numbers?|counts?|reports?|records?|confirmation|visibility|reading)|(?:not|never|cannot|can't|don't|isn't|wasn't|without) (?:say|know|verify|tell|establish|true|confirm\w*|assume\w*|sure|certain|known|correct|clear|evidence)|(?:wrong|false|incorrect|misleading) to (?:say|assume|claim|report)|no way to)\b/;
    // The evidential status belongs to the whole premise, including a
    // retraction after a quoted assertion. Never simulate a disputed report.
    const disputed=/\b(?:false|incorrect|untrue|mistaken|unfounded|debunked|disproved|retracted|refuted|denied|inaccurate|discredited|unsubstantiated|pending confirmation|yet to be confirmed)\b/;
    if(uncertainty.test(s) || disputed.test(s) || /\b(?:nobody|no one|nothing|neither)\b.*\b(?:verified|confirmed|established|proved|knows?|sure)\b/.test(s))return "unknown";
    if(stress||zero){
      const impact=s.replace(/\b(?:for|on) (?:the |our |all )?(?:urgent|priority|open|protected) orders?\b/g," ");
      if(/\b(?:unavailable|missing|gone|blocked|held|sold out|depleted|out of stock|empty|lost|withheld|exhausted|stockout) (?:to|for|on|within|by|outside|during|until)\b/.test(impact))return "unknown";
      if(/\b(?:online|retail|local|customers?|clients?|website|channel|routes?|stores?|outlets?|shops?|regions?|sales|accounts?|branches|warehouses?|facilities|trucks?|docks?|shifts?|lines?|buildings?|stations?|vendors?|zones?|locations?|markets?|departments?|districts?)\b/.test(impact))return "unknown";
      // The single-lot scenario never includes an additional damaged lot.
      const events=impact.match(/\b(?:lots?|batch(?:es)?)\b/g)||[];
      const joined=/\b(?:and|plus|along with|together with|as well as|another|additional|extra|besides|also)\b|[+&]/.test(impact);
      const multi=/\b(?:two|three|four|five|six|seven|eight|nine|ten|multiple|several|both|other|additional|extra|another|[2-9]|\d{2,}) (?:more |spare |backup |other |critical |part001 )*(?:lots?|batch(?:es)?)\b/.test(impact);
      if(multi || joined && events.length>1 || /\b(?:backup|spare|additional|other|remaining|second|another)\b/.test(impact) && /\bcritical\b/.test(impact))return "unknown";
    }
    if((zero || stress || /\b(?:available|remaining|left|used up)\b/.test(s)) && restrictedSupply(s))return "unknown";
    const scoped=/\b(?:locations?|site|facility|bins?|aisles?|zones?|depot|region|local|damaged|defective|expired|reserved|allocated|incoming|in transit|warehouse \w+|one warehouse|one lot|a single lot|this lot|that lot|first lot|only one|some|half|partial\w*|portion|remaining lots|except|unless|excluding|apart from|all but|other than)\b/.test(s);
    const negative=/\b(?:not|never|neither|nor|non[- ]?0|without losing|no longer|cannot assume|cannot confirm)\b|n't\b/.test(s);
    const comparison=/[<>≠≤≥!]=?|[+\-]\d|\b(?:above|below|over|under|more than|less than|at least|at most|greater than|positive|negative|between|nearly|almost|up to|around|approximately)\b/.test(s.replace(/!(?!\s*=)/g,""));
    const conflict=/\b(?:but|or|except|instead|unless|substitut\w*|replacement|critical)\b/.test(s) ||
      /\band\b.*\b(?:stock|units?|lots?|batches|available|supply|remaining|held|lost|blocked|unavailable)\b/.test(s);
    const quantified=s.replace(/\b(?:[1-9]\d*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|\w+ty|hundred|thousand|few|several|some|little|a couple of|a handful of)\b/g,"#");
    const amount=/# (?:usable |eligible |available |remaining |good )?(?:part001 )?(?:units?|pieces?|items?|pallets?|boxes|cases|stock|inventory|supply)\b/.test(quantified) ||
      /(?:#|a single) (?:usable |eligible |available )?part001\b(?! (?:lot|batch)\b)|\b(?:part001|stock|supply|inventory|availability)\s*[:=]\s*#/.test(quantified) ||
      /\b(?:stock|inventory|supply|part001|have|has|with|left with|down to|still|only) (?:is |at |equals? |of |just |only |still )?#/.test(quantified) ||
      /\b(?:left|remain\w*|still available|in stock|on hand|positive|nonzero|restored|replenished|survives?|low|small amount)\b/.test(s);
    if(zero) {
      if(products.length!==1 || products[0]!=="PART001" || negative || comparison || scoped || conflict ||
         (s.match(/\b0\b/g)||[]).length!==1 || /\b[1-9]\d*\b|\b(?:held|lost|blocked|unavailable|missing|removed|quarantined|unusable|wasted|shortage)\b/.test(s))return "unknown";
      return emptySupply(s)?"empty":"unknown";
    }
    const absence=/\b(?:no|none|out of stock|unavailable|held|lost|without|empty|blocked|gone|missing|depleted|unusable|withheld|frozen)\b/.test(s);
    // Zero losses, zero usable units and zero reserved units are distinct.
    const inverse=/\b(?:none of|no) (?:the )?(?:part001 )?(?:shortage|stock|lots?|batches|units?)\b/.test(s) &&
      /\b(?:shortage|held|lost|blocked|unavailable|missing|frozen|unusable|gone|damaged|reserved)\b/.test(s);
    const mixed=/\b(?:critical|severe)\b/.test(s) && /\b(?:substitut\w*|replacement)\b/.test(s) &&
      /\b(?:and|but|or|yet|also|while|whereas|except|unless)\b/.test(s);
    const available=/\b(?:stock|inventory|part001|units?|lots?) (?:is |are |still )*(?:usable|available)\b/.test(s) &&
      !/\b(?:no|none|without|replacement lot|substitute lot)\b/.test(s);
    // A standalone premise cannot silently inherit the plan on screen.
    // If its asserted stock level isn't a supported total loss, ask for scope.
    const premise=s.split(/[.?!;]\s+/)[0];
    const clause=/\b(?:if|when|with|given|assuming|suppose|provided)\b([^,?.!;]+)/.exec(s);
    const supplied=clause ? clause[1] : premise!==s ? premise : "";
    const asserted=/\b(?:part001|inventory|stock|supply)\b/.test(supplied) &&
      !/\b(?:severe|critical|substitut\w*|replacement)\b/.test(supplied);
    if(inverse || mixed || available || /\b(?:to spare|spare|surplus|excess|unallocated)\b/.test(s) ||
       asserted && !absence && !/\b(?:quarantined|depleted|stockout|runs? out|exhausted|cannot use|can't use|frozen|lose|set aside|hold|withhold|quarantine|freeze)\b/.test(supplied) ||
       negative && (absence || amount || comparison || /\brun out\b/.test(s)) || comparison && (amount || absence) ||
       absence && (scoped || conflict && /\b(?:all|every|no|none|without|entire|empty|out of stock)\b/.test(s)))return "unknown";
    if(amount && !/\bno (?:usable |available )?(?:part001 )?(?:units?|lots?|stock|inventory)\b|\b(?:last|only available) (?:units?|lots?)\b|\b(?:cannot|can't|unable to) use (?:even )?a single\b/.test(s))return "unknown";
    return null;
  }

  // Constraints precede the topic router. Unresolved restrictions terminate the
  // turn with a specific reason, including before optional language selection.
  function excludesLot(q,frame) {
    // Asking why an alternative lost is not an instruction to omit the winner.
    if(/\bwhy not the (?:other|second|next) (?:lot|one|batch)\b/.test(q))return false;
    if(/\b(?:receipt|rushproof|rescue|urgent|protected|orders? deferred|shortage)\b/.test(q))return false;
    if(!/\b(?:part\d+|fefo|lot|batch|expiry)\b/.test(q) && frame.prior.topic!=="lot")return false;
    const reference=/\b(?:earliest|first|soonest|displayed|shown|that|this|current|next|shortest|nearest|eligible|lot|batch)\b/;
    const exclusion=/\b(?:skip|except|excluding|exclude[ds]?|ignore|omit|leav(?:e|ing) out|other than|instead of|apart from|avoid|bypass|not using|not the|without (?:the|this|that|using))\b/;
    const unavailable=/\b(?:reserved|unavailable|on hold|blocked|damaged|used up|cannot (?:use|pick)|can't (?:use|pick))\b/;
    return reference.test(q)&&(exclusion.test(q)||unavailable.test(q)&&/\b(?:instead|next|different|another|alternative|which lot)\b/.test(q));
  }
  // The evidence has exactly one fixed demand population, fixed receipts
  // and three complete stock snapshots. A second loss or an unbound
  // remainder is not a way of naming the first snapshot. Resolve these
  // operands before looking at screen defaults or the previous policy.
  // Resolve the union of a named critical lot and its entire complement
  // only when the two loss assertions are complete and unqualified.
  // Do not infer this from a vague pronoun on a different screen.
  // Reduce a fully specified final stock state separately from its question.
  // No arbitrary text is removed. Counted losses must still be verified
  // against the identities of the lots in both SCO comparisons at answer time.
  function stockFrame(q,previous,view) {
    const ask=/^(.+)[.;] ((?:how many (?:urgent|priority|rush) orders (?:are|remain) (?:protected|covered|ready)|(?:can we (?:still )?(?:cover|protect)|are) (?:the |our )?(?:all |same |original )?(?:urgent|priority|rush) orders(?: covered| protected)?))[?.!]*$/.exec(q);
    if(!ask)return null;
    const count=new RegExp("^(?:the )?(?:other|remaining) ("+number+") part001 (?:lots|batches) (?:are |were |have |have been )?(?:now )?(?:also )?(?:blocked|held|lost|unavailable|on hold|joined the (?:held|blocked) (?:one|lot|batch))$").exec(ask[1]);
    const single=/^(?:(?:the |a )?(?:second|other|additional) (?:part001 )?(?:lot|batch) (?:was|has been|is) (?:released|cleared|unblocked)[.;] )?only (?:the |our )?(?:original )?critical (?:part001 )?(?:lot|batch) (?:remains|is|is still) (?:on hold|held|blocked|unavailable)$/.test(ask[1]);
    if(!count && !single)return null;
    const critical=view?.topic==="rescue" && !view.pending && view.rescueCase==="critical" &&
      (previous?.topic!=="rescue" || previous.rescueCase==="critical");
    if(!critical)return {reject:true};
    const n=count && (/^\d+$/.test(count[1])?Number(count[1]):cardinalValue(count[1]));
    if(count && (!Number.isSafeInteger(n)||n<=0))return {reject:true};
    const question=ask[2].includes("original ")?"how many of the original urgent orders are protected":"how many urgent orders are protected";
    return {question:(single?"the critical part001 lot is held":"all part001 lots are unavailable")+". "+question+"?",additional:n};
  }
  function bindLoss(q,previous,view) {
    const split=q.match(/^(.+?)[.;,]\s*(.+)$/);
    const named=split &&
      /^(?:(?:we |i )(?:lost|held|removed|have lost) (?:the |our )?critical (?:part001 )?(?:lot|batch)|(?:the |our )?critical (?:part001 )?(?:lot|batch) (?:is|was|has been) (?:lost|held|blocked|unusable|gone|on hold|unavailable))$/.test(split[1]);
    const prior=previous?.topic==="rescue" && previous.rescueCase==="critical" &&
      (!view || view.topic!=="rescue" || view.rescueCase==="critical");
    // Universal absence can be asserted directly, or over the complement
    // of a known held lot. A second loss or a location alone proves neither.
    const assertion=/^([^.,;!?]+)[.;,] (.+)$/.exec(named?split[2]:q);
    if(!assertion || !/^(?:can we (?:still )?(?:cover|protect) (?:all |every )?urgent orders?|how many urgent orders (?:are|remain) (?:covered|protected|ready))[?.!]*$/.test(assertion[2]))return q;
    const subject=assertion[1].replace(/^(?:since then |now )/,"");
    const whole=/^(?:there (?:is|are) |we have )?no (?:usable|available|eligible) (?:part001(?: stock| units?)?|units? of part001)(?: left| remaining)?(?: anywhere(?: in the warehouse)?| in the entire warehouse)?$/.test(subject);
    const complement=/^(?:the others|the rest(?: of (?:the )?part001 (?:stock|inventory|supply))?|all (?:of )?the others|all (?:the )?(?:other|remaining) (?:part001 )?(?:lots|batches)) (?:is|are|was|were|has been|have been) (?:also )?(?:lost|held|gone|blocked|unusable|unavailable|on hold)(?: too| as well)?$/.test(subject) ||
      /^(?:no (?:other|remaining) (?:part001 )?(?:lot|batch|unit)|none of (?:the )?(?:remaining|other) (?:part001 )?(?:lots|batches|units)) (?:is usable|are usable|is available|are available|can be used)$/.test(subject) ||
      /^we (?:have )?(?:lost|held|blocked) (?:every (?:other|remaining) (?:lot|batch|unit)|all (?:other|remaining) (?:lots|batches|units)) of part001$/.test(subject);
    if(complement && !named && !prior)return null;
    if(!whole && !complement)return q;
    return "all part001 lots are unavailable. "+assertion[2];
  }
  function unboundInputs(q,frame) {
    const rescue=/\b(?:part001|critical|rescue|urgent|shortage|substitute|substitutable|replacement)\b/.test(q) ||
      [frame.last,frame.view].some(x=>x.topic==="rescue");
    const receipt=/\b(?:receipt|rushproof|inclusive|strict)\b/.test(q) ||
      frame.last.topic==="receipt" && !/\b(?:critical|rescue|suppliers?|lots?)\b/.test(q);
    const altered=/\b(?:chang\w*|doubl\w*|tripl\w*|halv\w*|half|reduc\w*|increas\w*|decreas\w*|grow\w*|shrink\w*|surge\w*|extra|additional|new|more|fewer|drops?|dropped|less|later|earlier|delay\w*)\b/;
    if(receipt && (/\b(?:quantity|quantities|arrival|incoming|inbound|replenishment|shipment|units arriving|receipt size)\b/.test(q) &&
       (altered.test(q)||/\b(?:if|unless|suppose|assum\w*|instead|only)\b/.test(q)) ||
       /\b(?:receipt|shipment)\b.{0,30}\b(?:arrives?|arrived|delayed|late|halved|doubled)\b|\b(?:if|suppose|assuming)\b.*\b\d+ units?\b/.test(q)))return "receipt-input";
    if(!rescue)return null;
    // The intervention in each snapshot is a full hold. A release,
    // partial hold, or an additional lot is a different intervention.
    const subject=/\b(?:critical|substitut\w*|replacement|severe|lots?|batches|part001)\b/.test(q);
    if(subject && (/\b(?:releas\w*|restor\w*|clear\w* for use|pass(?:es|ed)? (?:the )?inspection|come[sd]? back|came back|return(?:ed|s)? to stock|usable again|reinstat\w*|unblock\w*|lift\w* (?:the )?hold)\b/.test(q) ||
       /\b(?:keep|kept|retain|use|save) (?:the |our |this |that )?(?:critical|substitute|replacement|part001) (?:part001 )?(?:lot|batch)\b/.test(q) ||
       /\b(?:also|additionally|in addition|together with|plus|simultaneously)\b/.test(q) && /\b(?:lose|lost|hold|held|gone|missing|removed|blocked|unavailable|quarantine\w*)\b/.test(q)))
      return "condition";
    const change=/\b(?:demand|order volume|order count|order mix|urgency|number of (?:urgent )?orders)\b/;
    const population=q.replace(/\bhow many (?:more|fewer) urgent orders\b/g,"urgent orders")
      .replace(/\b(?:all )?\d+ urgent orders?\b/g,"");
    if(change.test(q) && affirmed(q,altered) ||
       /\b(?:\d+|[a-z]+ty|a dozen|more|fewer|extra|additional) (?:more |fewer |new |extra |additional )?(?:urgent|priority|open) orders?\b|\b\d+ (?:more|additional|extra|fewer|new) (?:urgent )?orders?\b|\b\d+ orders? (?:are|become|will be|must be) (?:urgent|priority|protected)|\b(?:protect|cover|save|prioritize) \d+ orders?\b/.test(population))
      return "population";

    // One fixed lot is a complete premise, never a prefix of a larger
    // hypothetical. Bind a known loss to the entire assertion, including
    // follow-ups which do not repeat the product name.
    const loss=/\b(?:lost|lose|losing|loss|held|hold|holding|unusable|gone|blocked|unavailable|unfit|missing|damaged|quarantin\w*|depleted|stockout|run out|removed|cannot use|can't use|no longer|withheld|fail\w*)\b/;
    const remainder=/\b(?:others|(?:the |all |every |each )(?:rest|remainder|remaining|other|next|following)|another|a second|a further|both lots|both batches|everything else|anything else|every other|as (?:is|are|has|have))\b/;
    if(loss.test(q) && remainder.test(q.replace(/\b(?:the other|another|next|second) (?:plan|policy|alternative|option)\b/g,"")))return "condition";
    if(/\b(?:critical|substitute|substitutable|replacement)\b/.test(q) &&
       (/\b(?:partial\w*|partly|somewhat|half|fraction|portion|limited|instead of|except for)\b/.test(q) ||
       loss.test(q) && /\b(?:also|as well|too|plus|along with|together with|in addition|besides|both|and (?!how|what|which|can|will|why|show|are|is|do|does))\b/.test(q)))return "condition";
    return null;
  }
  const calendar=/\b(?:days?|weeks?|months?|years?|fortnights?|quarters?|weekends?|weekdays?|tonight|tomorrow|yesterday|later|christmas|holidays?|new year|end of|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|june|july|august|september|october|november|december)\b|\b(?:after|before|on|at|past|by|until|from)\b.{0,28}\b(?:expires?|expiration|expiry|expiring|cutoff|date|midnight|the \d{1,2}(?:th|st|nd|rd)?)\b|\b\d{1,2}[/-]\d{1,2}\b/;
  const shortTime=/\b(?:xmas|easter|noon|midnight|tonight|today|tonite|mon|tue|tues|wed|thu|thur|fri|sat|sun|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|\d{1,2}(?:st|nd|rd|th))\b|\b(?:in|next|this|by|on|during|for) may\b|\b(?:\d+\s*|(?:a|one|two|three|four|five|six|seven|eight|nine|ten) )(?:h|hrs?|hours?|d|w|wks?|mins?|minutes?|mos?|yrs?)\b/i;
  function constraints(q,frame,products,suppliers=[]) {
    const {prior,last,view}=frame;
    const restriction=callRestriction(q,prior,suppliers)||unboundInputs(q,frame);
    if(restriction)return {reason:restriction};
    const lotWords=/\b(?:lots?|stock|inventory|batches|fefo|expires?|expiry|cut.?off|eligible|units?|part\d+)\b/.test(q);
    const singleLot=/\b(?:first|displayed|this|that|one|single) (?:eligible )?(?:lot|batch)\b/.test(q) &&
      /\b(?:cover|supply|enough|meet|fill|fulfill)\b/.test(q) && /\bunits?\b/.test(q) &&
      !/\b(?:urgent|policy|plans?|ready|deferred|orders|blocked|held|missing|unavailable)\b/.test(q);
    const rescueWords=!singleLot && /\b(?:ready|prepared?|packable|protect\w*|urgents?|orders?|impact|safest|safety|safe|plans?|polic(?:y|ies)|rescue|deferred|scenario|risk|shortage)\b/.test(q);
    const lookup=lotWords || prior.topic==="lot" || prior.breakdown || view.topic==="lot" ||
      rescueWords && /\b(?:ready|protect\w*|urgents?|packable|safe|deferred)\b/.test(q);
    const dated=q.replace(/\bon (?:the )?screen\b|\b21[- ]days? (?:warning window|buffer|cutoff|margin)\b|\b(?:requested date|date (?:policy|option|plan))\b/g,"");
    const future=(calendar.test(dated)||shortTime.test(dated) && !/\b(?:call|calls|outreach)\b/.test(dated) && (lotWords || !/\b(?:minutes?|mins?)\b/.test(dated))) && !/\b(?:days? late|late by|how many days until)\b/.test(q);
    if(lookup && (future || /\b(?:in|after|within|from now|as of)\b.*\b(?:hours?|hrs?|days?|weeks?|months?|years?)\b/.test(q) &&
       !/\b(?:calls?|phone|outreach)\b/.test(q)) && !/\b(?:humidity|supplier performance)\b/.test(q))
      return rescueWords && !singleLot ? {reason:"date-scope"} : datedLot(q,view,products,last);
    const stock=/\b(?:part001|stock|lots?|batch(?:es)?|units?|supply|inventory|bottleneck material|supplies)\b/.test(q);
    const stress=/\b(?:held|hold|holding|withheld|set aside|lost|lose|losing|lack\w*|blocked|unavailable|out of stock|stockout|runs? out|ran out|gone|empty|exhausted|depleted|shortage|unusable|quarantin\w*|missing|damaged|removed|zero|without|no|cannot|can't|unable|none|no longer|fail\w*|disappear\w*|frozen|excluded)\b/.test(q);
    const explicitRisk=!singleLot && stock && (rescueWords || /\b(?:if|assuming|suppose|what happens|imagine|stress test)\b/.test(q));
    if(explicitRisk && !rescueWords && stress && /\b(?:lot|batch|fefo)\b/.test(q) &&
       /\b(?:warehouse|inventory|stock)\b/.test(q))return {reason:"lot-premise"};
    const negated=/\b(?:not all|not every|only some|except|excluding|apart from|unless|but one|all but|other than|(?:no longer|not|isn't|aren't|wasn't|weren't|never) (?:being )?(?:lost|held|removed|blocked|unavailable|missing|frozen|depleted|quarantined)|(?:don't|do not|did not|didn't) (?:lose|withhold|freeze|quarantine|hold))\b/.test(q);
    const scope=q.replace(/\b(?:all|every|any|no|each|only|none of|not all) (?:of )?(?:the )?(?:\d+ )?(?:urgent |priority )?orders?\b/g,"");
    const supplySubject=/\b(?:part001|stock|inventory|supply|lots?|batch(?:es)?)\b/.test(q);
    const relation=explicitRisk && (supplySubject || prior.topic==="rescue" && /\bunits? (?:left|on hand|available|remaining)\b/.test(q)) ?
      supplyConstraint(scope,products,stress) : null;
    if(relation==="unknown")return {reason:"condition"};
    const none=relation==="empty" || /\b(?:(?:can't|cannot|could not|unable to) use (?:even )?(?:a |one )?single|not (?:one|a single)|isn't any|none)\b/.test(scope);
    // Bind "no" to the stock noun. "No stock figure" and "no stock"
    // have different heads and cannot imply the same scenario.
    const emptyNoun=/\b(?:no|without) (?:any )?(?:(?:available|usable|remaining|eligible|good|part001) )*(?:units?|inventory|supply|lots?|batches|stock|part001)\b(?=$|[.,?!;:]| (?:of|is|are|was|were|can|left|available|usable|in stock|on hand|remains?|at all|and|do|will|would|how|what|could|then)\b)/.test(scope);
    if(explicitRisk && /\b(?:no|without)\b/.test(scope) && !emptyNoun && !none && !/\bno longer available\b/.test(scope))return {reason:"condition"};
    const complete=none || emptyNoun || /\b(?:all|every|entire|each|whole|last|any|single remaining)\b/.test(scope);
    const depleted=/\b(?:out of stock|stockout|gone|runs? out|ran out|depleted|exhausted|empty|completely unavailable|unavailable|no longer available|totally blocked|nothing left|used up)\b/.test(q);
    const partial=!none && /\b(?:some|a few|half|one of|a single|one lot|a lot|one batch|a batch|[1-9]\d* (?:usable |available )?(?:part001 )?(?:lots?|units?|batches))\b/.test(q);
    const allLost=products.includes("PART001") && explicitRisk && !negated && !partial &&
      (complete && (stress || none) || depleted) &&
      !/\b(?:critical|substitute|replacement|first eligible|combined|warehouse total)\b/.test(q);
    const conditional=/\b(?:if|unless|assum(?:e|ing)|suppose|supposing|imagine|given|provided|with no|without|in case|should we lose|even with|once|whenever|when|were to|as long as)\b/.test(q);
    const operational=rescueWords && (stock && (stress || none || conditional || negated) || conditional && prior.topic==="rescue");
    const qualified=/\b(?:original|initial|starting) (?:plan|option|policy)\b/.test(q);
    if(qualified)return {reason:"policy-choice"};
    if((operational || explicitRisk && (stress || negated)) && (negated ||
       partial && (stress || conditional) && !/\b(?:critical|substitute)\b/.test(q) ||
       !allLost && /\b(?:available|usable|restored|unblocked|back in stock|replenished|not frozen|not lost)\b/.test(q) && products.length))return {reason:"condition"};
    if(/\b(?:calls?|calling|outreach|suppliers?|vendors?)\b/.test(q)||prior.topic==="calls"){
      if(/\b(?:exclude|excluding|except|skip|omit|unavailable|without|only call|ignore|leave out|do not call|don't call|cannot reach|not available)\b/.test(q) &&
         (!rescueWords || /\b(?:calls?|calling|outreach|suppliers?|vendors?)\b/.test(q)) && !products.length && !/\b(?:lots?|inventory|weather|humidity)\b/.test(q))
        return {reason:"call-constraint"};
      if(/\b(?:guarantee|ensure|promise)\w*\b/.test(q))return {reason:"group-history"};
    }
    const rules=/\bstrict\b/.test(q) && /\binclusive\b/.test(q);
    if(rules)return {reason:"receipt-rule"};
    const receipt=/\b(?:receipt|rushproof|strict|inclusive|reserva\w*[- ]only|shelf.life rule)\b/.test(q);
    const methodFollow=last.topic==="receipt" && !products.length && !/\b(?:rescue|critical|severe|arrival|bottleneck|shortage|substitute|warehouse|humidity)\b/.test(q) &&
      /\b(?:it|that|same|this|those|just discussed|just discuss|last discussed|previous method)\b/.test(q) &&
      /\b(?:plans?|options?|alternative|method|covered|drop\w*|lose\w*|prior|reservations?|receipt|comparison)\b/.test(q);
    // Stability is an intersection. Counts for separate cases do not prove
    // which order IDs are ready on a subset or a union of study families.
    const family=/\b(?:reserved|design)\b/.test(q);
    const set=/\b(?:scenarios|cases|stable|stability|across|intersection)\b/.test(q);
    const restricted=/\b(?:except|excluding|apart|without|but|subset|between|either|or|only the first|just the|first|last|two|one|both|pair|few|half)\b/.test(q) ||
      /\b(?:scenarios|cases) (?:number |#)?\d|\b\d+ (?:and|or|through|to) \d+|\b(?:1|2) reserved\b/.test(q);
    const joint=/\bdesign\b/.test(q) && /\breserved\b/.test(q) &&
      /\b(?:combined|together|across|in common|intersection|entire set|all eleven)\b/.test(q);
    if(family && (joint || set && restricted && !/\b(?:compare|versus|vs|difference)\b/.test(q) ||
       /\b(?:scenario|case) \d+ (?:or|and) \d+\b/.test(q)))return {reason:"subset"};
    if((view.topic==="rescue" || prior.topic==="rescue") && (
        /\bsevere\b/.test(q) && /\bcritical\b/.test(q) ||
        /\bboth (?:cases|scenarios)\b/.test(q) ||
        /\b(?:were|was|more|fewer)(?: orders)? (?:ready|protected|deferred) before[?.! ]*$/.test(q) ||
        frame.policies.length>1 && /\burgent\b/.test(q)))return {reason:"comparison-scope"};
    return {allLost,operational,conditional,receipt,methodFollow,stock};
  }

  // A conditional question may inherit a dimension only when the condition
  // itself is bound. Never use an unrelated screen as a simulated stock input.
  function scenarioGuard(q,facts,key,frame) {
    if(key && /\b(?:not|except|excluding|other than|instead of)\s+(?:the |a )?(?:critical|severe|substitute|all|every)\b/.test(q))return "condition";
    if(!facts.operational || facts.receipt || facts.methodFollow)return null;
    if(facts.stock && !key && !/\b(?:overallocat\w*|missing parts)\b/.test(q))return "condition";
    if(!key && facts.conditional && frame.prior.topic==="rescue" &&
       !/\b(?:use|chose|pick\w*|switch|choose|try|follow|inspect|compare|go with)\b.*\b(?:arrival|recommend(?:ed|ation)|selected|marked|bottleneck|requested date|option|policy|alternative)\b|\blose even one urgent\b/.test(q))return "condition";
    return null;
  }

  function humidity(q) {
    const values=[...q.matchAll(/([+-]?\d+(?:[.,]\d+)?)\s*(?:%|percent\b)/g)];
    if(!values.length)return /\b(?:percent|per cent)\b/.test(q) && /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/.test(q)?null:[];
    if(values.some(m=>/[.,\d]/.test(q[m.index-1]||"")) || /\b(?:by|increase|decrease|change of|rise of|drop of)\s+\d/.test(q))return null;
    const numbers=values.map(m=>Number(m[1].replace(",",".")));
    return numbers.every(n=>n>=0&&n<=100) && numbers.length<=2 ? numbers : null;
  }

  // The evidence has one fixed urgent population: its original membership,
  // priorities and demand. Only available stock varies between simulations.
  const numberWords={a:1,zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,
    eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,
    twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
  const digit="one|two|three|four|five|six|seven|eight|nine";
  const below="(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:"+digit+"))?|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|"+digit+"|zero)";
  const cardinal="(?:(?:a|"+digit+") hundred(?:(?: and)? "+below+")?|(?:a|"+digit+"|ten|eleven|twelve) dozen|"+below+")";
  const urgentNoun=" (?:(?:more|new|additional|extra|fewer|original|initial|other|remaining|open|customer) )*(?:(?:urgent|priority|high[- ]priority|protected|rush) orders?|urgents)\\b";
  const boundTail="(?: of (?:them|those|these))? (?:urgent|priority|protected|are|were|is|remain|stay|would|will|can|still|be|get)\\b|[?.!]*$";
  const sized=new RegExp("\\b(\\d+)"+urgentNoun+"|(?<!\\b(?:in|across|over|throughout|through|of|under|with|within) )\\b(?:all|those|these|the) (\\d+)(?="+boundTail+")","g");
  const originalSet=/\b(?:original(?:ly)?|initial(?:ly)?|simulated|modell?ed)(?: set of| list of)?(?: \d+)? (?:urgent|protected|priority)\b|\b(?:original|initial) (?:simulation|population|urgent (?:set|list))\b|\bas (?:originally )?simulated\b/;
  function cardinalValue(text) {
    const words=text.split(/[ -]/).filter(w=>w!=="and");
    if(words[words.length-1]==="dozen")return numberWords[words[0]]*12;
    return words.reduce((n,w)=>w==="hundred"?(n||1)*100:n+numberWords[w],0);
  }
  // A spelt-out size of the urgent population is a size, not a word to skip.
  function quantify(q) {
    return q.replace(new RegExp("\\b"+cardinal+"(?="+urgentNoun+")","g"),m=>String(cardinalValue(m)))
      .replace(new RegExp("\\b(all|those|these|the) ("+cardinal+")(?="+boundTail+")","g"),
        (m,determiner,n)=>cardinalValue(n)>1?determiner+" "+cardinalValue(n):m);
  }
  // Bind a coverage query positively to the fixed simulated set. The premise is
  // parsed apart from the requested metric; each event belongs to its own subject.
  const stockHead="purchase orders?|po|shipments?|deliver(?:y|ies)|receipts?|inbound|lots?|batch(?:es)?|stock|inventory|supply|supplies|part\\d+|units?|suppliers?|vendors?|warehouses?|pallets?";
  const head=new RegExp("\\b(?:("+stockHead+")|(urgent\\w*|priorit\\w*|rush|orders?|customers?|demand|identit\\w*|membership|list))\\b");
  const pronoun=/\b(?:it|they|them|those|these|one|ones|two|three|four|five|some|both|either|another|none|nothing|nobody|neither|zero|\d+)\b/;
  const event=/\b(?:chang\w*|differ\w*|replac\w*|swap\w*|switch\w*|substitut\w*|cancel\w*|add\w*|remov\w*|drop\w*|withdr\w*|became|becom\w*|turn\w*|took|tak\w*|new|upgrad\w*|downgrad\w*|escalat\w*|reclassif\w*|reprioriti\w*|mov\w*|alter\w*|modif\w*|updat\w*|revis\w*|reshuffl\w*|increas\w*|decreas\w*|doubl\w*|tripl\w*|halv\w*|grew|grow\w*|shr[iu]nk\w*|rose|rise[sn]?|rising|fell|reduc\w*|expand\w*|spik\w*|surg\w*|jump\w*)\b/;
  const asking=/^(?:(?:and|so|then|but|ok|okay|now|also) )*(?:please|kindly|can|could|will|would|is|are|was|were|do|does|did|has|have|how|which|what(?:'s)?|who|whom|whose|where|why|should|shall|may|might|show|list|tell|give|name|compare|explain|summari[sz]e|check|if|when|with|assuming|suppose|given|under|in|for)\b/;
  const leading=/^(?:(?:and|so|then|but) )?(?:if|when|once|assuming|suppose|supposing|given(?: that)?|now that|since|after|provided(?: that)?|even if|with) (.+?), (.+)$/;
  // A condition has its own predicate. Set operators instead bind an operand
  // to the group being counted, even if it is only a number ("except two").
  const trailing=/^(.+?),? (?:if|when|once|assuming|given(?: that)?|now that|since|after|because|even though|although) (.+)$/;
  const clauseBreak=/\s*(?:[,;:]|\b(?:but|yet|although|though|whereas|while|and|so)\b)\s*/;
  const qualifiers=new Set(("all every each the our any these those this that of how many much which what who for with to under in on by among about across both and or "+
    "no none its their my your me us whose whether original initial simulated fixed modelled modeled protect protects protected protecting cover covers covered "+
    "covering keep keeps kept keeping save saves saved lose loses lost losing drop drops dropped retain retains retained leave leaves left miss misses missed defer "+
    "defers deferred have has had are is were was be do does did can could will would get gets than more fewer most fewest unprotected blocked ready affected "+
    "missing list show name identify still not").split(" "));
  const negator=/^(?:not|no|never|none|nothing|neither|nor|without|cannot)$|n't$/;
  // Predicate-local polarity: a negator governs only the predicates after it in
  // its own clause, never another clause or the question as a whole.
  function polarities(text,isPredicate) {
    const marks=[];
    for(const clause of text.split(/[.?!;:,]+|\b(?:but|yet|although|though|whereas|however)\b/)) {
      const words=clause.split(/[^a-z0-9'-]+/).filter(Boolean);
      let negated=false;
      for(let i=0;i<words.length;i++) {
        const w=words[i];
        if(w==="no" && words[i+1]==="longer"){if(isPredicate("no longer"))marks.push({word:"no longer",negated:false});i++;continue;}
        if(/^(?:that|which|who|whose)$/.test(w))negated=false;
        if(negator.test(w)){negated=true;continue;}
        if(isPredicate(w,words[i+1]))marks.push({word:w,next:words[i+1],negated});
      }
    }
    return marks;
  }
  // True when some word matching the per-token pattern is asserted, not negated.
  const affirmed=(text,word)=>polarities(text,w=>word.test(w)).some(m=>!m.negated);
  function unboundQuery(query) {
    const words=query.split(/[^a-z0-9'-]+/).filter(Boolean);
    return words.some((w,i)=>{
      const noun=w==="urgents" || /^(?:urgent|priority|protected|rush)$/.test(w) && /^(?:customer|orders?)$/.test(words[i+1]||"");
      if(!noun)return false;
      if(w==="rush")return true;
      return i>0 && !qualifiers.has(words[i-1]) && !/^\d+$/.test(words[i-1]);
    });
  }
  // True when the turn does not bind to the original population: an asserted
  // change, an unresolved event, a count without identity, or an unbound noun.
// Coverage is a property of the original set, not just its cardinality.
  // Prove invariance of an entire clause. Absence of a change verb is not proof.
  const orderSubject=/\b(?:urgent\w*|priorit\w*|rush|orders?|customers?|demand|identit\w*|membership|roster|list)\b/;
  const stockSubject=new RegExp("\\b(?:"+stockHead+")\\b");
  const shared="(?:(?:our|the|these|those|their|your|its) )?";
  const original="(?:(?:original|initial|simulated) )?";
  const entity="(?:(?:(?:urgent|priority|rush) )?(?:customer )?orders?|urgents|urgent customers?)";
  const group="(?:"+entity+"|(?:urgent |priority |order |urgent order )?(?:list|set|roster|membership)(?: of "+entity+")?|(?:customer |order )?demand|(?:customer )?order quantities)";
  const zero="(?:(?:exactly )?(?:zero|0)|none|no|not (?:one|any|a single))";
  const past="(?:replaced|changed|removed|substituted|added|swapped|cancell?ed|modified|altered)";
  const passive="(?:(?:has |have |had )?(?:been )?|(?:is|are|was|were) )";
  const number="(?:\\d+|"+cardinal+")";
  const changeCount="(?:replacements?|changes?|cancellations?|additions?|substitutions?|removals?)";
  const ofGroup="(?:of "+shared+"(?:"+number+" )?)?"+original+entity;
  const full=source=>new RegExp("^(?:"+source+")$");
  const zeroProof=[
    full(zero+" "+ofGroup+" "+passive+past),
    full("(?:i|we|they|you) (?:have |had )?"+past+" (?:exactly )?(?:zero|0|none) "+ofGroup),
    full("(?:i|we|they|you) (?:do |did |have |had )?not (?:replace|change|remove|substitute|add|swap|cancel|"+past+") any "+ofGroup),
    full("(?:if |suppose |assuming )?(?:i|we|they|you) (?:replace|change|remove|substitute|add|swap|cancel) "+zero+" "+ofGroup),
    full("(?:there (?:were|are|have been) )?"+zero+" "+changeCount+" (?:were made |have been made )?(?:among|to|of|in) "+shared+original+entity),
    full("the number of "+original+entity+" "+past+" (?:is|was) (?:exactly )?(?:0|zero)"),
    full("there (?:is|are|were|was) no new "+entity),
    full("(?:none|no|zero|0) (?:(?:was|were|have been|has been) )?"+past)
  ];
  const stable="(?:unchanged|unaltered|intact|(?:the )?same|identical)(?: to the ones in the simulation| as (?:before|simulated|originally|planned))?";
  const allMembers="(?:(?:all|every|each)(?: of)? )?"+shared+"(?:("+number+") )?"+original+group;
  const stableProof=[
    full(allMembers+" (?:is |are |remain |remains |stay |stays |have remained |has remained |were |was )(?:still )?"+stable),
    full(allMembers+" (?:(?:has|have|had|was|were|is|are) not |(?:hasn't|haven't|hadn't|wasn't|weren't|isn't|aren't) )(?:been )?"+past),
    full(shared+"same (?:("+number+") )?"+group+" (?:remain|remains|require the same quantities)")
  ];
  const zeroObject=full("(?:of|among) "+shared+original+entity);
  const eventOnly=full("(?:0|zero|none) "+passive+past);
  const invariant=c=>zeroProof.some(re=>re.test(c));
  const populationEvent=/\b(?:replac\w*|substitut\w*|swapp?\w*|cancel\w*|switch\w*|exchang\w*|promot\w*|demot\w*|reclassif\w*|reassign\w*|changed?|new|altered|revised|different|additional|extra|removed?|added|except|excluding|apart from|instead of|no longer|only|first \d+)\b/;
  const coverage=/\b(?:cover\w*|protect\w*|safe\w*|guarantee\w*|save\w*|keep|kept|retain\w*|secure\w*|make the cut)\b/;
  const setOperator=/\b(?:except(?:ing)?|excluding|besides|other than|apart from|save for|bar|omitting|leaving out|with the exception of|all but|minus|plus|including|as well as|not (?:counting|including))\b/g;
  const urgentGroup=/\b(?:urgents?|priority|rush|protected orders?)\b/;
  // Resolve the noun after a quantity, rather than assuming a bare count is
  // a harmless qualifier. A time, inventory amount or policy is not an order.
  const groupDelta=new RegExp("\\b(?:urgents|(?:urgent|priority|rush|protected) (?:customer )?orders?)\\b[ ,:]*(?:(?:less|but(?: not)?|save|without|and)\\s+|[+−-]\\s*)(?:the |our )?(?:first |last |another )?"+number+"\\b(?! (?:days?|hours?|minutes?|weeks?|"+stockHead+"|plans?|policies)\\b)");
  function restrictedGroup(text) {
    if(!urgentGroup.test(text))return false;
    if(groupDelta.test(text))return true;
    for(const op of text.matchAll(setOperator)){
      const left=text.slice(0,op.index).split(/[,;:]/).pop();
      // Stop at the next modifier. "Two in the recommended plan" denotes
      // two orders, whereas "two lots" has its own inventory noun.
      const right=text.slice(op.index+op[0].length).split(/[,;:]|\b(?:if|when|unless|because|assuming|provided|under|in|on|with|using|from|during|according to)\b/,1)[0];
      // Resolve an explicit stock or policy operand in its own domain.
      // The order group may itself be the operand (e.g. "all but two orders").
      const first=head.exec(right);
      if(first?.[1] || !first && /\b(?:plans?|options?|policies|policy|recommendation|scenarios?)\b/.test(right))continue;
      if(urgentGroup.test(left) || first?.[2] || !stockSubject.test(left))return true;
    }
    return false;
  }
  function populationScope(q) {
    const sentences=(q.match(/[^.?!]+[.?!]*/g)||[]).map(s=>s.trim()).filter(Boolean);
    const last=sentences.pop()||"";
    const premise=sentences.map(s=>s.replace(/[.?!]+$/,""));
    let query=last.replace(/[.?!]+$/,"").trim();
    if(!/\?$/.test(last)&&!asking.test(query)){premise.push(query);query="";}
    // Bind before splitting either side of a conditional. Otherwise a bare
    // number can become a premise without a subject and silently disappear.
    const restricted=restrictedGroup(query);
    const before=leading.exec(query);
    if(before){premise.push(before[1]);query=before[2];}
    const after=trailing.exec(query);
    if(after){query=after[1];premise.push(after[2]);}
    const checks=restricted?["unknown"]:[],sizes=[];
    let subject=null,populationOnly=true;
    for(const text of premise){
      // A detached clause still constrains the preceding subject, regardless of
      // how its quantity is spelled. Preserve limiting operators inside clauses.
      const parts=text.split(clauseBreak).map(c=>c.trim()).filter(Boolean);
      for(let i=0;i<parts.length;i++){
        const c=parts[i],found=head.exec(c);
        if(found?.[1] && !/\b(?:urgent|priority|demand|customer orders?)\b/.test(c)) {subject="stock";populationOnly=false;continue;}
        if(found || orderSubject.test(c))subject="orders";
        if(subject!=="orders"){
          populationOnly=false;
          // A globally negated change is not an unbound partial replacement.
          const noEvent=/^nothing(?: at all)? (?:(?:has |had )?changed|changes)$/.test(c);
          if(!subject && !noEvent && pronoun.test(c)&&event.test(c))checks.push("unknown");
          continue;
        }
        if(zeroObject.test(c)&&eventOnly.test(parts[i+1]||"")){i++;checks.push("verified");continue;}
        if(invariant(c)){
          const partitive=new RegExp("\\bof "+shared+"("+number+") "+original+entity+"\\b").exec(c);
          if(partitive)sizes.push(/^\d+$/.test(partitive[1])?Number(partitive[1]):cardinalValue(partitive[1]));
          checks.push("verified");continue;
        }
        const same=stableProof.map(re=>re.exec(c)).find(Boolean);
        if(same){
          if(same[1])sizes.push(/^\d+$/.test(same[1])?Number(same[1]):cardinalValue(same[1]));
          checks.push("verified");continue;
        }
        // An exception, a range, an ellipsis, or a statement about a subset
        // never proves that every original ID still has the same demand.
        checks.push(/\b(?:except|apart from|other than|excluding)\b/.test(c)||
          event.test(c)&&!/\b(?:not|no|zero|none|never|0|without)\b|n't\b/.test(c)?"altered":"unknown");
      }
    }
    const asked=orderSubject.test(query)&&coverage.test(query);
    const request=query.replace(/\bwith (?:a|the) (?:replacement|substitute)\b/g,"");
    if(unboundQuery(query)||asked && populationEvent.test(request) && !stockSubject.test(query))checks.push("unknown");
    const state=checks.includes("altered")?"altered":checks.includes("unknown")?"unknown":"verified";
    return {state,query,sizes,conditioned:checks.length>0,populationOnly,restricted};
  }
  function populationChange(q){return populationScope(q).state!=="verified";}
  function quantifyQuery(q) {
    const parts=q.match(/[^.?!]+[.?!]*/g);
    if(!parts)return q;
    const last=parts.pop();
    return parts.join("")+quantify(last);
  }

  function alteredContext(context) {
    return Object.freeze(context?.topic==="rescue" && Object.hasOwn(names,context.rescueCase) ?
      {topic:"rescue",rescueCase:context.rescueCase,population:"altered"} : {population:"altered"});
  }
  // A count is a consistency check, never an identity. Once a conversation
  // revises or loses the population, only a reference to the original set rebinds it.
  function bindPopulation(q,previous,intent) {
    const simulated=intent?.topic==="rescue" || intent?.topic==="resilience";
    const open=intent?.topic==="unsupported" && !["write","approval"].includes(intent.reason);
    const context=alteredContext(previous);
    const revised={topic:"unsupported",reason:"population",context};
    if(intent?.reason==="population")return {...intent,context};
    const {state,query,sizes:claimed,restricted}=populationScope(q);
    if(restricted && (simulated || open))return {topic:"unsupported",reason:"population-subset",context};
    if(state!=="verified" && (simulated || open))
      return {topic:"unsupported",reason:state==="unknown"?"population-scope":"population",context};
    const wasAltered=previous?.population==="altered", named=originalSet.test(query) &&
      !/\b(?:not|except|without|excluding|rather than|instead of|never|no)\b|n't\b/.test(query);
    const altered=state!=="verified" && /\b(?:urgent|priorit|rush)\w*/.test(q) || wasAltered && !named;
    if(altered && simulated)return revised;
    if(simulated) {
      const sizes=/\b(?:urgents?|priority|protect\w*|safe\w*)\b/.test(query) ?
        new Set(Array.from(query.matchAll(sized),m=>Number(m[1]??m[2]))) : new Set();
      for(const size of claimed)sizes.add(size);
      if(sizes.size>1)return revised;
      intent={...intent,expectedUrgent:sizes.size?[...sizes][0]:undefined};
    }
    if(altered)return {...intent,populationContext:alteredContext(previous)};
    return wasAltered && named ? {...intent,populationRestored:true} : intent;
  }
  // Pure. Call wherever the UI replaces the assistant context:
  //   context = retainPopulation(context, candidate, {newConversation})
  // candidate is reply.context after an answer, or the selection-derived context
  // (or null) after a policy switch, a pending request or a failed read. Only the
  // revised-population flag is carried; no earlier plan, scenario or reply is
  // restored. It clears only on a new conversation or an explicit original-set reply.
  function retainPopulation(previous,candidate,{newConversation=false}={}) {
    const next=candidate ?? null;
    const {population,...rest}=next||{};
    if(newConversation || population==="original")return next ? Object.freeze(rest) : null;
    if(population==="altered" || previous?.population!=="altered")return next;
    return Object.freeze({...rest,population:"altered"});
  }
  // Bind roles before choosing a service. A mentioned expiry is a constraint
  // on the lot. It never replaces the date applied in Lots.
  // ---------------------------------------------------------------------
  // Dialogue layer. Closed vocabularies by concept, never by audited phrase.
  // Each function returns a reading, a typed refusal or null (normal parser).
  // ---------------------------------------------------------------------
  const months="january february march april may june july august september october november december".split(" ");
  const monthPattern="(?:"+months.map(m=>m+"|"+m.slice(0,3)+"\\.?").join("|")+"|sept\\.?)";
  // Every calendar mention with its position. A role is assigned afterwards.
  function dateMentions(q) {
    const found=[];
    const iso=/\b(\d{4})-(\d\d)-(\d\d)\b/g;
    for(const m of q.matchAll(iso))found.push({index:m.index,length:m[0].length,year:m[1],month:m[2],day:m[3]});
    const md=new RegExp("\\b("+monthPattern+") (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b","g");
    const dm=new RegExp("\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?("+monthPattern+")(?:,? (\\d{4}))?\\b","g");
    const monthIndex=w=>{const k=w.replace(/\.$/,"");return k==="sept"?9:months.findIndex(m=>m===k||m.slice(0,3)===k)+1;};
    for(const m of q.matchAll(md))found.push({index:m.index,length:m[0].length,year:m[3]||null,month:String(monthIndex(m[1])).padStart(2,"0"),day:m[2].padStart(2,"0")});
    for(const m of q.matchAll(dm))if(!found.some(f=>m.index>=f.index&&m.index<f.index+f.length))
      found.push({index:m.index,length:m[0].length,year:m[3]||null,month:String(monthIndex(m[2])).padStart(2,"0"),day:m[1].padStart(2,"0")});
    return found.sort((a,b)=>a.index-b.index);
  }
  // An expiry belongs to a lot ("the lot that expires on January 4", "the
  // January 4 lot"). Any other date is a query date and needs the Lots filter.
  const expiryPrefix=/\b(?:expir\w*|use[- ]by|best[- ]before|sell[- ]by|dated)(?: date)?(?: (?:on|of|at|by|is|was))?\s*$/;
  function dateRole(q,mention) {
    const before=q.slice(Math.max(0,mention.index-40),mention.index);
    const after=q.slice(mention.index+mention.length,mention.index+mention.length+16);
    if(expiryPrefix.test(before) ||
       /^\s*(?:expiry )?(?:lot|batch)\b/.test(after))return "expiry";
    return "query";
  }
  function expirySubject(q,view) {
    if(view?.topic!=="lot" || !view.date || !view.location || !view.product)return null;
    if(!/\b(?:lot|batch)\b/.test(q))return null;
    const mentions=dateMentions(q);
    if(!mentions.length)return null;
    const roles=mentions.map(m=>({...m,role:dateRole(q,m)}));
    const expiries=roles.filter(m=>m.role==="expiry");
    if(!expiries.length)return null;
    // A second calendar date would silently replace the applied snapshot.
    if(roles.some(m=>m.role==="query"))return {topic:"unsupported",reason:"date-scope"};
    if(expiries.length!==1)return {topic:"unsupported",reason:"date-scope"};
    if(!/\b(?:ship|shipped|use|used|pick|picked|eligible|eligibility|qualify|qualifies|valid|ok|okay|allowed|usable|shippable|still|can|could|may|does|do|is|would|will)\b/.test(q))return null;
    if(/\b(?:reserve|allocate|assign|move|change|set|ship it|dispatch|release)\b.*\b(?:lot|batch|stock)\b/.test(q) && !/^(?:can|could|may|is|does|would|will)\b/.test(q))return null;
    if((q.match(/\bpart\d+\b/g)||[]).some(v=>v!==view.product.toLowerCase()))return {topic:"unsupported",reason:"apply-lookup"};
    const [e]=expiries;
    const md=e.month+"-"+e.day;
    const implicitYear=!e.year;
    const year=e.year || String(Number(view.date.slice(0,4))+(md<view.date.slice(5)?1:0));
    const expiry=year+"-"+md;
    if(!/^\d{4}-\d\d-\d\d$/.test(expiry) || !Number.isFinite(Date.parse(expiry)) ||
       new Date(expiry).toISOString().slice(0,10)!==expiry)return {topic:"unsupported",reason:"date-scope"};
    // The expiry and the day of use are independent. Mask the expiry and
    // lot source, then route any remaining time constraint through the same
    // projection logic as a question about the displayed lot.
    const rest=(q.slice(0,e.index).replace(expiryPrefix,"")+" "+q.slice(e.index+e.length))
      .replace(/\b(?:on|for|as of) (?:this|the (?:selected|displayed|applied)) date\b/g," ")
      .replace(/\bfrom (?=(?:(?:the|this|that|part\d+) )*(?:lot|batch)\b)/g,"")
      // A requested duration and the standard shelf-life threshold are
      // measurements, not proposed dispatch dates. Keep any other time cues.
      .replace(/\bhow many days\b/g,"duration")
      .replace(/\b(?:the )?21[- ]days? (?:rule|warning window|buffer|cutoff|margin|requirement)\b/g,"threshold")
      .replace(/\s+/g," ").trim();
    if(calendar.test(rest) || shortTime.test(rest) || specificDate(rest) ||
       /\b(?:next|ago|later|soon|tonight|tomorrow|delayed|in \d+)\b/.test(rest)){
      const reject={topic:"unsupported",reason:"scope-date"};
      if(expiry!==view.expires)return reject;
      const leading=/^(in [^,;?!]+),\s*(.+)$/.exec(rest);
      const query=leading ? leading[2].replace(/[.?!]+$/,"")+" "+leading[1] : rest;
      return {...reject,...datedLot(query,view,[view.product],null)};
    }
    return {topic:"lot",product:view.product,location:view.location,snapshot:view.date,expiry,implicitYear};
  }

  // A bare follow-up ("and now?", "ten?", "make it thirty") carries no topic of
  // its own. It may only repeat the previous operation with new operands.
  const fragmentWords=new Set(("and so then ok okay now what about how for with the this that these those one ones "+
    "plan option policy alternative selection choice new other current selected chosen picked pick chose just i my here "+
    "same question again instead time it which also too a please one's").split(" "));
  const deixis=new Set("now this that these those here same again instead new other current selected chosen picked".split(" "));
  const budgetWords=new Set(("minutes minute min mins only just if i we have had get got make it try use roughly about "+
    "around approximately then instead and what how with a an for so ok okay now").split(" "));
  function fragment(q) {
    let text=q.toLowerCase().replace(/[’‘]/g,"'").replace(/[?!.,;:]+/g," ").replace(/\s+/g," ").trim();
    if(!text || text.length>80)return null;
    text=text.replace(/\b(?:half an hour|half hour|half-hour)\b/g," 30 ").replace(/\b(?:an|one) hour\b/g," 60 ");
    text=text.replace(new RegExp("\\b"+cardinal+"\\b","g"),m=>/^(?:a|one)$/.test(m)?m:String(cardinalValue(m)));
    const tokens=text.split(" ").filter(Boolean);
    const numbers=tokens.filter(t=>/^\d+$/.test(t));
    if(numbers.length===1 && tokens.every(t=>/^\d+$/.test(t) || budgetWords.has(t) || fragmentWords.has(t)))
      return {kind:"budget",minutes:Number(numbers[0])};
    if(!numbers.length && tokens.every(t=>fragmentWords.has(t)) && tokens.some(t=>deixis.has(t)))
      return {kind:"repeat"};
    return null;
  }
  // Resolve a fragment against the previous verified operation and the screen.
  // Returns a canonical question for the normal parser, or a typed refusal.
  function resolveFragment(frag,previous,view) {
    if(!frag)return null;
    if(frag.kind==="budget"){
      if(previous?.topic==="calls" && count(previous.budget))return {rewrite:"who should i call in "+frag.minutes+" minutes?"};
      return {intent:{topic:"unsupported",reason:"follow-scope"}};
    }
    if(previous?.topic==="rescue" || view?.topic==="rescue" && !previous?.topic){
      if(view?.topic!=="rescue")return {intent:{topic:"unsupported",reason:"follow-scope"}};
      if(view.pending)return {intent:{topic:"unsupported",reason:"apply-rescue"}};
      if(previous?.impactCount)return null;
      const same=previous?.rescueCase===view.rescueCase && previous?.policy===view.policy;
      const kind=listKind(previous);
      if(kind && same)
        return {rewrite:"which orders are "+kind+" under the selected option?",
          shape:kind==="deferred" && previous.followShape==="ids" ? "ids" : "groups"};
      if(previous?.followCount && same)
        return {rewrite:"how many orders are "+previous.followCount+" under the selected option?",shape:"count"};
      return {intent:{topic:"unsupported",reason:"order-scope"}};
    }
    return {intent:{topic:"unsupported",reason:"follow-scope"}};
  }

  // Ways of saying "call a supplier". Applied only where a time budget or a
  // supplier noun is present, so "contact with moisture" stays untouched.
  function callVerbs(q) {
    if(!/\b(?:\d+|minutes?|mins?|hours?|half an hour|suppliers?|vendors?|partners?)\b/.test(q) &&
       !/\b(?:ten|twenty|thirty|forty|fifteen|five) (?:minutes?|mins?)\b/.test(q))return q;
    return q.replace(/\b(?:give (?:a )?ring to|ring up|ring|phone up|phone|telephone|dial|chase(?: up)?|reach out to|reach|get hold of|get in touch with|contact|follow up with|speak to|talk to)\b/g,"call")
      .replace(/\bcall (?:first|first of all)\b/g,"call");
  }

  // A quantity or fraction applied to held stock is a partial loss. The
  // simulation only withholds whole lots, so it must never be read as one.
  function partialLoss(q) {
    const loss=/\b(?:damaged|damage|lost|lose|losing|spoiled|spoilt|ruined|unusable|unsellable|contaminated|wet|broken|missing|written off|write off|unavailable|held|blocked|on hold|quarantined|defective|bad|short)\b/;
    if(!loss.test(q))return false;
    const stock="(?:lot|lots|batch|batches|part\\d+|units?|stock|pieces?|items?)";
    const fraction="(?:half|part|portion|fraction|some|a few|few|most|a quarter|quarter|a third|third|partially|partly|share)";
    const amount="(?:\\d+(?:\\.\\d+)?|"+cardinal+")";
    const partial=new RegExp("\\b"+fraction+" (?:of )?(?:the |that |this |our |a |one )?(?:(?:critical|bottleneck|substitute|replaceable) )?(?:part\\d+ )?"+stock+"\\b").test(q) ||
      new RegExp("\\b"+amount+" (?:of (?:the |that |this )?"+amount+" )?(?:units?|pieces?|items?)(?: of)?\\b").test(q) && new RegExp("\\b"+stock+"\\b").test(q) ||
      new RegExp("\\b"+amount+" (?:out )?of (?:the |that |this )?"+amount+"\\b").test(q) ||
      /\b(?:partially|partly)\b/.test(q);
    if(!partial)return false;
    // Orders, not stock, as the quantified subject: a different question.
    if(/\b(?:half|some|most|part|portion) of (?:the |our )?(?:urgent )?orders\b/.test(q))return false;
    return true;
  }

  // Plan evaluation by closed vocabulary: recommendation or safety of the
  // plan on screen, or which plan is recommended. Unknown words fall through.
  const evaluationWords=new Set(("is was would will do does did have has are could should can which what you your chronos sam "+
    "i my me this that it the a an one plan option policy alternative choice selection selected current chosen picked pick "+
    "chose choose select marked actually also still really here right now to use for us our of these three tested be "+
    "recommend recommended recommendation recommends best preferred optimal safe safety enough go with take truly in "+
    "terms option's plan's on screen displayed showing shown just").split(" "));
  const selectionWords=new Set("this my selected current chosen picked pick chose choose select marked selection it that i displayed shown showing".split(" "));
  function planQuestion(q,previous,view) {
    if(view?.topic!=="rescue")return null;
    const text=q.replace(/[’‘]/g,"'").replace(/'d\b/g," would").replace(/'s\b/g," is").replace(/[?!.,;:]+/g," ").replace(/\s+/g," ").trim();
    const tokens=text.split(" ");
    if(!/^(?:is|was|would|will|do|does|did|have|has|are|could|should|can|which|what)$/.test(tokens[0]))return null;
    if(!tokens.every(t=>evaluationWords.has(t)))return null;
    const rec=tokens.some(t=>/^(?:recommend|recommended|recommendation|recommends|best|preferred|optimal)$/.test(t));
    const safe=tokens.some(t=>t==="safe"||t==="safety");
    if(rec===safe)return null;
    if(view.pending || !view.policy || !Object.hasOwn(names,view.rescueCase))return {topic:"unsupported",reason:"apply-rescue"};
    const pointsAtSelection=tokens.some(t=>selectionWords.has(t));
    if(rec && !pointsAtSelection)
      return {topic:"rescue",rescueCase:view.rescueCase,policy:view.policy,checkSelected:"recommended-plan"};
    if(safe){
      // A bare pronoun right after a different hypothetical is ambiguous.
      const explicit=tokens.some(t=>/^(?:plan|option|policy|alternative|choice|selection|selected|current|chosen|picked|marked|displayed)$/.test(t));
      if(!explicit && (previous?.unresolvedStock || previous?.rescueCase && previous.rescueCase!==view.rescueCase))
        return {topic:"unsupported",reason:"safety-scope"};
    }
    return {topic:"rescue",rescueCase:view.rescueCase,policy:view.policy,checkSelected:rec?"recommendation":"safety"};
  }

  // Relation between the plan on screen and the recommendation ("does my
  // choice match your recommendation?", "is my plan NOT the recommended one?").
  // It needs both referents. Yes/no only for a plain affirmative question;
  // negation, difference or a tag question get the relation stated plainly.
  // Any extra condition is refused, never dropped.
  const relationWords=new Set([...evaluationWords,...("match matches matching same as identical equal equals differ differs "+
    "different difference from than not agree agrees align aligns correspond corresponds coincide coincides mine choice "+
    "recommendation scenario case here on screen now please right correct exactly and both shown am "+
    "better worse more fewer stronger weaker").split(" ")]);
  const selectionRef=/\b(?:my (?:choice|selection|plan|option|pick|policy|alternative)|(?:the |this )?(?:selected|chosen|current|marked|picked|displayed) (?:plan|option|policy|one|alternative)|this (?:plan|option|policy|one|alternative|choice|selection)|(?:the )?(?:plan|option|policy|one|alternative) (?:that )?i (?:picked|chose|selected|marked)|(?:the )?(?:plan|option|policy|one|alternative) (?:on screen|shown|displayed)|what i (?:picked|chose|selected)|(?:am i|i am) on|(?:did|have) i (?:choose|chosen|chose|pick|picked|select|selected)|mine)\b/;
  const recommendationRef=/\b(?:recommend\w*|best|preferred|optimal)\b/;
  // An instruction to change the plan selected on screen is an action on the
  // page, which the read-only desk never performs. Say how to do it instead.
  function selectionChange(text) {
    return /^(?:please |(?:can|could|would|will) you (?:please )?)?(?:switch|change|set|apply|select|pick|choose|make|use|replace|swap|move)\b/.test(text) &&
      /\b(?:plan|option|policy|alternative|selection|choice|recommend\w*|best)\b/.test(text);
  }
  // "this"/"it" as the subject of a copula points at the plan on screen
  // ("is this the recommended plan?").
  const deicticSubject=/^(?:is|was|would|will) (?:this|it)\b(?! (?:scenario|case|lot|stock|shortage|hold)\b)/;
  // The second half of "X or Y?" that only restates the same relation.
  const sameRelation=/^(?:(?:is|was) (?:it|this|that)|(?:it|this|that) is|are they|do they|does it)? ?(?:not|different|differ|a different (?:one|plan|option|policy)|another (?:one|plan|option|policy)|something else|not the same|the same|otherwise)(?: (?:one|plan|option|policy))?$/;
  function planRelation(q,previous,view) {
    if(view?.topic!=="rescue")return null;
    let text=q.replace(/[’‘]/g,"'").replace(/\b(is|does|do|are|was|were|did|has|have)n't\b/g,"$1 not")
      .replace(/'d\b/g," would").replace(/'s\b/g," is").replace(/[?!.,;:]+/g," ").replace(/\s+/g," ").trim();
    if(!(selectionRef.test(text) || deicticSubject.test(text)) || !recommendationRef.test(text))return null;
    // A disjunction that asks the same relation two ways is answered once,
    // stated plainly. A second, different question is never dropped.
    let disjunctive=false;
    const either=/^(.+?) or (.+)$/.exec(text);
    if(either){
      if(!sameRelation.test(either[2]))return {topic:"unsupported",reason:"relation-scope"};
      text=either[1];disjunctive=true;
    }
    // Counting or listing under one of the plans is a metric question for the
    // normal parser ("how many orders are ready under my plan, not the recommended one?").
    if(/^(?:how|which|what|who|list|show|give|name|tell|count|compare)\b/.test(text))return null;
    if(selectionChange(text))return {topic:"unsupported",reason:"select-on-screen"};
    const tokens=text.split(" ");
    if(tokens.some(t=>!relationWords.has(t)))return {topic:"unsupported",reason:"relation-scope"};
    if(view.pending || !view.policy || !Object.hasOwn(names,view.rescueCase))return {topic:"unsupported",reason:"apply-rescue"};
    // Negation, difference and comparatives ("better than") are answered by
    // stating both plans, never by a yes/no that could invert the meaning.
    const negated=tokens.includes("not") || /\b(?:differ|differs|different|difference|better|worse|more|fewer|stronger|weaker)\b/.test(text);
    const tag=/\b(?:right|correct)$/.test(text);
    const asks=/^(?:is|was|are|does|do|did|would|will|has|have|am)\b/.test(text);
    return {topic:"rescue",rescueCase:view.rescueCase,policy:view.policy,checkSelected:"relation",
      plainAnswer:asks && !negated && !tag && !disjunctive};
  }

  // Parse only complete, unqualified relations. Unknown clauses still go
  // through the stock, action and population guards of the normal parser.
  function rescueRelation(q,previous,view) {
    const phrase=q.replace(/[?.!]+$/,"").replace(/^(?:and|so|then),? /,"");
    const label=Object.keys(names).find(key=>names[key].toLowerCase()===phrase);
    if(label)return {topic:"rescue",rescueCase:label};
    const total=/^(?:what |even )?(?:if |suppose |assuming )?(?:every (?:single )?part001 (?:lot|batch)|all (?:of the |the )?part001 (?:lots|batches|stock)) (?:were|are|is|was|became|become) (?:unavailable|lost|blocked|held|on hold|unusable)[,.:;]? (.+)$/.exec(phrase);
    if(total && (/^(?:can|could|would|will) all (?:the |our )?(?:urgent|priority) orders (?:still )?(?:remain|be|stay) (?:protected|covered|packable|ready)$/.test(total[1]) ||
        /^(?:would|could|can|will) (?:we|any (?:one )?of (?:the |these )?(?:three |3 )?(?:plans|policies|alternatives)|any (?:plan|policy)) (?:still )?(?:keep|protect|cover|preserve|pack) all (?:the |our )?(?:urgent|priority) orders(?: packable| protected| ready| covered)?$/.test(total[1])))
      return {topic:"rescue",rescueCase:"severe",allPolicies:true};
    if(view?.topic!=="rescue")return null;
    if(selectionChange(phrase))return {topic:"unsupported",reason:"select-on-screen"};
    const impact=/^(?:(?:does|would) (?:holding|withholding|losing) (?:this|that|the selected) (?:lot|batch) (?:cost us|affect|delay) (?:a single|any) orders?|(?:holding|withholding|losing) (?:this|that|the selected) (?:lot|batch) (?:doesn't|does not|won't|will not) (?:cost us|affect|delay) (?:a single|any) orders?(?:,? (?:right|correct))?)$/.test(phrase);
    if(impact){
      if(view.pending || !view.policy || !Object.hasOwn(names,view.rescueCase))return {topic:"unsupported",reason:"apply-rescue"};
      if(view.rescueCase==="severe")return {topic:"unsupported",reason:"impact-scope"};
      return {topic:"rescue",rescueCase:view.rescueCase,policy:view.policy,checkSelected:"baseline"};
    }
    return planRelation(q,previous,view) || planQuestion(q,previous,view);
  }
  const api=Object.freeze({planRelation,rescueRelation,expirySubject,dateMentions,dateRole,fragment,resolveFragment,callVerbs,partialLoss,planQuestion,listKind,normalizeParts,shortageScope,validLot,limits,constraints,dateNotice,scenarioGuard,humidity,names,remember,reselect,bind,bindLoss,stockFrame,rescue,worlds,stabilityScope,specificDate,compatible,callBudget,unitRequest,orderListQuestion,rescueMetric,changeRequest,planOperands,excludesLot,quantify,populationChange,bindPopulation,alteredContext,affirmed,retainPopulation,quantifyQuery,populationScope});
  if(typeof module!=="undefined" && module.exports)module.exports=api;
  else root.DeskScope=api;
})(globalThis);
