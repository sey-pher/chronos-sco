'use strict';
const byId=id=>document.getElementById(id);
const put=(id,t)=>{byId(id).textContent=t;};
function el(tag,text){const node=document.createElement(tag);node.textContent=text;return node;}

function notifyDesk(trial){
  // The automatic deep-link comparison can finish before the deferred chat script loads.
  // Retain only the current selection on this page, never the evidence or a previous run.
  const detail=trial ? Object.freeze({rescueCase:byId("case").value,policy:trial.policy}) : null;
  window.chronosRescueSelection=detail;
  document.dispatchEvent(new CustomEvent("rescue-selection",{detail}));
}
function deferredNote(data, trial) {
  const definition = 'Deferred counts orders ready in the base and not in this plan.';
  if (data.plans.length < 2) return definition;
  const ids = new Set(trial.deferred);
  const same = data.plans.every(plan =>
    plan.deferred.length === ids.size && new Set(plan.deferred).size === ids.size && plan.deferred.every(id => ids.has(id)));
  if (!same) return definition + ' Deferred order IDs differ across the tested policies.';
  if (!ids.size) return 'None of the ' + data.plans.length + ' tested policies defers a previously ready order.';
  return 'The same ' + ids.size + (ids.size === 1 ? ' order is' : ' orders are') +
    ' deferred under all ' + data.plans.length + ' tested policies.';
}
function renderPlan(data, trial){
  const total=data.order_count, target=data.protected_ids.length;
  const missing=new Set(trial.missing_urgent);
  const recommended=trial.policy===data.best_observed?.policy;
  const unsafe=!data.best_observed || missing.size>0;
  const unchanged=!trial.added.length && !trial.deferred.length;
  put('selected',trial.policy);
  byId('result').dataset.tone=unsafe?'stop':'ok';
  put('decision',unsafe?'Do not approve this plan':
    !recommended?'Alternative under review':
    unchanged?'Keep the order plan':'Revise the plan before packing');
  put('tradeoff',unsafe?'This plan breaks the original urgent commitment.':
    !recommended?'All original urgent orders remain packable. This option is for comparison only.':
    unchanged?'Recommended. The same orders remain packable, but lot assignments may change.':
    'Recommended. All original urgent orders remain packable.');
  put('before',data.baseline_ready+' / '+total);
  put('base-note',unchanged&&recommended?'Same orders ready as the base plan (protect urgent orders, before the hold).':
    'Base plan: protect urgent orders, before the hold ('+data.baseline_ready+'/'+total+' ready). '+
    deferredNote(data,trial));
  put('after',trial.ready+' / '+total);
  put('urgent',trial.retained+' / '+target);
  put('gained',trial.added.length);
  put('lost',trial.deferred.length);
  put('over',trial.units_overallocated);
  const shortages=new Map(trial.shortages.map(x=>[x.order,Object.entries(x.items).map(([k,v])=>v+' × '+k).join(', ')]));
  const groups=[
    ['Deferred original urgent orders',trial.deferred.filter(id=>missing.has(id)),'Deferred urgent'],
    ['Other deferred orders',trial.deferred.filter(id=>!missing.has(id)),'Deferred'],
    ['Newly ready orders',trial.added,'Newly ready']
  ];
  const rows=[];
  for(const [title,ids] of groups) {
    if(!ids.length) continue;
    const section=document.createElement('article');
    const heading=el('h4',title+' ('+ids.length+')');
    if(!rows.length&&trial.deferred.length){heading.id='deferred-orders';heading.tabIndex=-1;}
    section.append(heading);
    const list=document.createElement('ul');
    for(const id of ids){
      const src=data.order_labels[id], item=document.createElement('li');
      const name=el('span',src.customer+' · '+src.date);
      if(missing.has(id)){name.className='tag';}
      item.append(name);
      if(shortages.has(id)) item.append(el('div','Missing '+shortages.get(id)));
      const identifier=el('div','Order ID: '+id);
      identifier.className='order-id';item.append(identifier);list.append(item);
    }
    section.append(list);rows.push(section);
  }
  const changed=trial.added.length+trial.deferred.length;
  put('changes-title',changed?'Orders affected ('+changed+')':'No orders changed');
  byId('changes').replaceChildren(...rows);
  explain(data,trial,recommended);
  notifyDesk(trial);
}
// The page address records what is on screen (scenario and plan), so a
// reload or Back restores the same comparison. It never stores results.
let restorePlan=null, requestedPolicy=null;
function saveState(caseValue,planIndex){
  const url=new URL(window.location.href);
  url.searchParams.delete('case');url.searchParams.delete('plan');url.searchParams.delete('policy');
  if(caseValue){url.searchParams.set('case',caseValue);if(Number.isInteger(planIndex))url.searchParams.set('plan',String(planIndex));}
  window.history.replaceState(window.history.state,'',url);
}
byId('case').addEventListener('change',()=>{byId('result').hidden=true;notifyDesk(null);saveState(null);put('status','New example selected. Try it to compare plans.');});
byId('form').addEventListener('submit',async e=>{
  e.preventDefault();
  const button=byId('run'), select=byId('case'), pane=byId('result');
  const evidencePolicy=requestedPolicy;requestedPolicy=null;
  button.disabled=select.disabled=true; pane.hidden=true;
  options.disabled=true;
  notifyDesk(null);
  put('status','Recalculating against the same snapshot…');
  try{
    const reply=await fetch('/api/chronos-sco/v1/rescue-preview?case='+encodeURIComponent(select.value));
    if(!reply.ok) throw Error('unavailable');
    const data=await reply.json();
    if(!DeskScope.compatible(data,select.value)) throw Error('unexpected source');
    const ok=data.best_observed;
    const first=ok?data.plans.find(p=>p.policy===ok.policy):[...data.plans].sort((a,b)=>b.retained-a.retained||b.ready-a.ready)[0];
    const target=data.protected_ids.length;
    const proof=data.shortage_proof[0];
    put('reason',proof?proof.item+': the protected orders need '+proof.need+' units; at most '+proof.eligible_at_most+' are eligible.':
      ok?'':'None of the tested options keeps every original urgent order.');
    put('stock','Simulated hold · '+data.held.length+(data.held.length===1?' lot':' lots')+' · '+data.held.reduce((n,lot)=>n+lot.units,0)+' units');
    put('demand','CrunchCo · '+data.order_count+' open orders');
    const matrix=orderMatrix(data);
    drawMatrix(data,matrix);
    const restored=Number.isInteger(restorePlan) && data.plans[restorePlan] ? data.plans[restorePlan] : null;
    restorePlan=null;
    const evidencePlan=evidencePolicy===null ? null : data.plans.find(plan=>plan.policy===evidencePolicy);
    if(evidencePolicy!==null&&!evidencePlan){
      put('status','The plan from this evidence link is unavailable. Try the scenario to inspect the available plans.');
      return;
    }
    const initial=evidencePlan||restored||first;
    const choices=data.plans.map((p,i)=>{
      const label=document.createElement('label');label.className='choice';
      const radio=document.createElement('input');radio.type='radio';radio.name='policy';radio.value=String(i);radio.checked=p===initial;
      radio.addEventListener('change',()=>{renderPlan(data,p);saveState(select.value,i);});
      const caption=document.createElement('span');
      caption.append(radio,el('strong',p.policy));
      if(ok&&p===first)caption.append(el('small','Recommended'));
      label.append(caption,planStrip(data,matrix,i));
      for(const [name,value] of [['Ready',p.ready],['Urgent',p.retained+'/'+target],['Deferred',p.deferred.length],['Excess',p.units_overallocated]]){
        const stat=el('span','');stat.append(el('small',name+' '),document.createTextNode(String(value)));
        label.append(stat);
      }
      return label;
    });
    byId('choices').replaceChildren(...choices);
    renderPlan(data,initial);
    pane.hidden=false;
    if(evidencePlan && ['#changes-title','#deferred-orders'].includes(window.location.hash)){
      byId('affected').open=true;
      (byId(window.location.hash.slice(1))||byId('changes-title')).focus();
    }
    saveState(select.value,data.plans.indexOf(initial));
    put('status',data.name+' · Calculated from SCO stock and the CrunchCo demand snapshot. Commit '+data.demand_commit.slice(0,12)+'.'+
      (restored&&restored!==first?' Restored the plan you had selected.':''));
  }catch{restorePlan=null;put('status','The comparison could not be calculated. No plan is shown; try again.');}
  finally{button.disabled=select.disabled=options.disabled=false;}
});

// Every column has a real order ID, independent of the selected policy.
function orderMatrix(data) {
  const {order_map:map,protected_ids:urgent,plans}=data;
  if(!map || !Array.isArray(map.ids) || !map.ready_by_policy) return null;
  const ids=map.ids, known=new Set(ids);
  if(ids.length!==data.order_count || known.size!==ids.length ||
     ids.some(id=>typeof id!=='string'||!id) || new Set(urgent).size!==urgent.length ||
     urgent.some((id,i)=>ids[i]!==id)) return null;
  const rows=[];
  for(const plan of plans){
    const members=map.ready_by_policy[plan.policy];
    if(!Array.isArray(members))return null;
    const ready=new Set(members), deferred=new Set(plan.deferred), missing=new Set(plan.missing_urgent);
    if(ready.size!==members.length || ready.size!==plan.ready ||
       members.some(id=>!known.has(id)) || plan.deferred.some(id=>!known.has(id)||ready.has(id)) ||
       plan.added.some(id=>!ready.has(id)) || missing.size!==urgent.length-plan.retained ||
       urgent.some(id=>missing.has(id)===ready.has(id)) ||
       urgent.filter(id=>ready.has(id)).length!==plan.retained)return null;
    rows.push(ids.map((id,i)=>ready.has(id)?'good':i<urgent.length?'danger':deferred.has(id)?'warn':'neutral'));
  }
  return {ids,rows};
}
const stateText={good:'Ready',danger:'Urgent at risk',warn:'Deferred',neutral:'Not ready'};
function drawMatrix(data,matrix){
  const count=data.protected_ids.length;
  byId('keys').hidden=byId('matrix-details').hidden=!matrix;
  byId('matrix').replaceChildren();
  put('groups','');
  if(!matrix){
    put('map-note','Individual order IDs are unavailable or inconsistent. Showing plan totals only.');
    return;
  }
  put('map-note','One mark per order, in the same position in every row. The first group is urgent.');
  put('groups','Urgent ('+count+')   /   Other ('+(matrix.ids.length-count)+')');
  const header=byId('matrix').createTHead().insertRow();
  for(const name of ['Order ID',...data.plans.map(p=>p.policy)]){
    const h=el('th',name);h.scope='col';header.append(h);
  }
  const body=byId('matrix').createTBody();
  matrix.ids.forEach((id,i)=>{
    const row=body.insertRow(), name=el('th',(i<count?'Urgent · ':'')+id);
    name.scope='row';row.append(name);
    for(const states of matrix.rows)row.insertCell().textContent=stateText[states[i]];
  });
}
function planStrip(data,matrix,i){
  const strip=el('span','');strip.className='strip';strip.setAttribute('aria-hidden','true');
  if(!matrix)return strip;
  matrix.ids.forEach((id,k)=>{
    const mark=el('i',''),state=matrix.rows[i][k];
    mark.className=state+(k<data.protected_ids.length?' protected':'');
    mark.title=id+' · '+stateText[state];
    strip.append(mark);
  });
  return strip;
}
function explain(data,trial,recommended){
  const better=data.best_observed;
  const copy=better?[
    trial.retained+' of '+data.protected_ids.length+' urgent orders protected.',
    trial.units_overallocated+' units overallocated.',
    recommended?'Most orders ready among safe plans: '+trial.ready+'. Ties favor fewer deferrals.':
      'For comparison, the recommended plan keeps '+better.ready+' orders ready.',
    (data.order_count-trial.ready)+' not ready: '+trial.deferred.length+' previously ready orders deferred and '+(data.order_count-trial.ready-trial.deferred.length)+' already blocked.'
  ]:['No safe plan. '+trial.missing_urgent.length+' original urgent orders would be at risk.',byId('reason').textContent,'Escalate the shortage before packing.'];
  byId('reason').hidden=!!better;
  byId('why').replaceChildren(...copy.map(t=>el('li',t)));
  byId('to-changes').hidden=!(trial.added.length+trial.deferred.length);
}

// Retain the native select and GET fallback until enhancement is available.
const scenario=byId('case'),options=el('fieldset','');
options.className='case-options';
options.append(el('legend','What do you want to set aside?'));
for(const option of scenario.options){
  const label=el('label',''),radio=document.createElement('input');
  radio.type='radio';radio.name='scenario-preview';radio.value=option.value;
  radio.addEventListener('change',()=>{
    scenario.value=option.value;
    scenario.dispatchEvent(new Event('change'));
  });
  label.append(radio,document.createTextNode(option.textContent));options.append(label);
}
function syncChoices(){
  for(const radio of options.querySelectorAll('input'))radio.checked=radio.value===scenario.value;
}
scenario.parentElement.append(options);
scenario.classList.add('sr');scenario.tabIndex=-1;scenario.setAttribute('aria-hidden','true');
scenario.labels[0].classList.add('sr');
scenario.addEventListener('change',syncChoices);
byId('to-changes').addEventListener('click',()=>{byId('affected').open=true;});

// A submit before this script loaded used the form's native GET. The same
// address, written by saveState, also restores a comparison after reload/Back.
const entryUrl = new URL(window.location.href);
const submittedCase = entryUrl.searchParams.get('case');
const submittedPlan = entryUrl.searchParams.get('plan');
if (Array.from(byId('case').options).some(option => option.value === submittedCase)) {
  byId('case').value = submittedCase;
  syncChoices();
  restorePlan = /^[0-9]$/.test(submittedPlan || '') ? Number(submittedPlan) : null;
  requestedPolicy=entryUrl.searchParams.get('policy');
  byId('form').requestSubmit();
} else if (entryUrl.searchParams.has('case') || entryUrl.searchParams.has('plan')) {
  saveState(null);
}
syncChoices();
