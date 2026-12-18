'use strict';
const el = id => document.getElementById(id);
const labels = {chronos:'Chronos · retain all prior orders', guarded:'RushProof · guarded capacity', published:'RushProof · public demo', fefo:'Same-input FEFO', chronos_96_only:'Chronos · protect the 96 reservations only'};
let generation = 0;
let objectURL;
async function checked(url) {
  const response = await fetch(url, {cache:'no-store'});
  if (!response.ok) throw Error('Receipt unavailable');
  return response;
}
async function load() {
  const current = ++generation;
  const rule = el('rule').value;
  el('result').hidden = true;
  el('status').textContent = 'Checking receipt…';
  if (objectURL) URL.revokeObjectURL(objectURL);
  el('download').removeAttribute('href');
  try {
    const [index, response] = await Promise.all([checked('dispatch-index.json').then(r => r.json()), checked('dispatch-receipt/'+rule)]);
    const raw = await response.arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)), b => b.toString(16).padStart(2,'0')).join('');
    if (index[rule] !== hash) throw Error('Receipt checksum mismatch');
    const {body} = JSON.parse(new TextDecoder().decode(raw));
    if (body.rule !== rule) throw Error('Shelf-life rule mismatch');
    if (current !== generation) return;
    const plans = body.outcomes;
    const chosen = plans.chronos.metrics;
    const rival = (plans.guarded || plans.published).metrics;
    el('ready').textContent = chosen.complete_orders;
    el('protected').textContent = body.reference.protected_ids.length;
    const fewer = rival.remaining_at_risk - chosen.remaining_at_risk;
    el('risk').textContent = fewer;
    // Give the difference its scale: a few units out of a large at-risk pool.
    el('risk-scale').textContent = rival.remaining_at_risk > 0 ?
      '('+(100*Math.abs(fewer)/rival.remaining_at_risk).toFixed(2)+'% of the '+rival.remaining_at_risk.toLocaleString('en-US')+' units it leaves at risk)' : '';
    el('decision').textContent = 'Order '+body.target+' can be completed if the PART001 lot arrives on December 11 with the stated January 13 expiry.';
    const before = body.reference.before_ids.length, reserved = body.reference.protected_ids.length;
    el('basis').textContent = 'Before the receipt, '+before+' orders were already covered under this rule. The recommended Chronos plan keeps all of them.'+
      (before > reserved ? ' Of these, '+reserved+' are the original reservations, kept with identical lot quantities in every plan; the other '+(before-reserved)+' were also covered before the receipt under this rule.' :
       before === reserved ? ' They are the '+reserved+' original reservations, kept with identical lot quantities in every plan.' : '');
    const alternative = plans.chronos_96_only?.metrics;
    el('trade').textContent = rule === 'inclusive' && alternative ?
      'The '+alternative.complete_orders+'-order alternative drops '+(alternative.lost_prior.length===1?'one previously covered order: ':alternative.lost_prior.length+' previously covered orders: ')+alternative.lost_prior.join(', ')+'.' :
      chosen.complete_orders === rival.complete_orders ?
        'Chronos and '+(plans.guarded?'guarded RushProof':'RushProof')+' cover the same number of orders. Chronos draws more units from lots in the risk window, so '+Math.abs(fewer)+' fewer units are left at risk.' :
        'Chronos covers '+chosen.complete_orders+' orders against '+rival.complete_orders+'.';
    const rows = el('rows');
    rows.replaceChildren();
    for (const key of ['chronos','guarded','published','fefo','chronos_96_only']) {
      if (!plans[key]) continue;
      const m = plans[key].metrics;
      const row = document.createElement('tr');
      for (const [i,v] of [labels[key],m.complete_orders,m.remaining_at_risk,m.lost_prior.length].entries()) {
        const cell=document.createElement(i?'td':'th');
        if (!i) cell.scope='row';
        cell.textContent=v;
        row.append(cell);
      }
      rows.append(row);
    }
    const lock=body.reference.protected_lines[0];
    el('line').textContent='Order '+lock.order_id+' keeps '+lock.quantity+' units from lot '+lock.lot_id+'. The receipt records every protected line and each plan’s allocations.';
    el('hash').textContent='Receipt file SHA-256: '+hash;
    objectURL=URL.createObjectURL(new Blob([raw],{type:'application/json'}));
    el('download').href=objectURL;
    el('download').download='chronos-dispatch-'+rule+'.json';
    const source=response.headers.get('X-Chronos-Inventory')==='matched-sco' ? 'current SCO stock matched' : 'official CSV replay';
    el('status').textContent='Verified receipt · '+source+' · hypothetical lot';
    el('result').hidden=false;
  } catch (error) {
    if (current===generation) el('status').textContent='Unable to verify this receipt. Reload before using the comparison.';
  }
}
const ruleSelect=el('rule');
const choices=document.createElement('fieldset');
choices.id='rule-options';
const legend=document.createElement('legend');
legend.textContent=ruleSelect.labels[0].textContent;
choices.append(legend);
for(const opt of ruleSelect.options){
  const label=document.createElement('label');
  const radio=document.createElement('input');
  radio.type='radio';radio.name='receipt-rule';radio.value=opt.value;radio.checked=opt.selected;
  radio.addEventListener('change',()=>{
    ruleSelect.value=radio.value;
    ruleSelect.dispatchEvent(new Event('change'));
  });
  label.append(radio,document.createTextNode(opt.textContent));
  choices.append(label);
}
ruleSelect.labels[0].className='sr';
ruleSelect.className='sr';ruleSelect.tabIndex=-1;ruleSelect.setAttribute('aria-hidden','true');
ruleSelect.after(choices);
ruleSelect.addEventListener('change',()=>{
  for(const radio of choices.querySelectorAll('input'))radio.checked=radio.value===ruleSelect.value;
  load();
});
load();
