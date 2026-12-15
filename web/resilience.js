'use strict';
const byId = id => document.getElementById(id);
const names = { v3:'Frozen v3 priority', fefo:'Due date + FEFO', nominal:'Nominal plan', small:'Smallest orders', core:'Stress-tested shortlist', optimized:'Robust order list' };
function show(data) {
  const {policies, best} = data;
  const chosen = policies[best];
  const baseline = policies.v3;
  byId('recommendation').textContent = names[best] + ' · commit to one order list; allocate eligible lots by FEFO when the scenario is revealed.';
  byId('stable').textContent = chosen.stable + ' / ' + data.orders;
  byId('urgent').textContent = chosen.urgent + ' / ' + data.protected;
  byId('cost').textContent = policies.nominal.counts[0] - chosen.counts[0];
  byId('delta').textContent = 'Frozen v3 retains ' + baseline.stable + ' identical orders. The selected list adds ' + data.added + ' stable IDs and defers ' + data.deferred + '.';
  const protectedIds = new Set(data.urgent_ids);
  const csv = ['priority,order_id,protected_urgent,ready_in_all_design_cases'];
  data.priority.forEach(([uid,stable], i) => csv.push([i+1,uid,protectedIds.has(uid),stable].join(',')));
  const csvUrl = URL.createObjectURL(new Blob([csv.join('\n')+'\n'], {type:'text/csv'}));
  byId('download').href = csvUrl;
  window.addEventListener('pagehide', e => { if (!e.persisted) URL.revokeObjectURL(csvUrl); }, {once:true});
  const cases = [...data.scenarios, ...data.reserved];
  const menu = byId('world');
  cases.forEach(([delay,life,hold], i) => {
    const opt = document.createElement('option');
    opt.value = i;
    const label = i < data.scenarios.length ? 'Design ' + (i+1) : 'Reserved ' + (i+1-data.scenarios.length);
    opt.textContent = label + ' · ' + delay + 'd delay / ' + life + 'd life loss / ' + (hold?'hold':'no hold');
    menu.append(opt);
  });
  function reveal() {
    const i = Number(menu.value);
    const reserved = i >= data.scenarios.length;
    const j = reserved ? i-data.scenarios.length : i;
    const [delay,life,hold] = cases[i];
    byId('world-description').textContent = 'Inbound receipts move ' + delay + ' days; usable life falls by ' + life + ' days. ' + (hold?'The critical lot is withheld.':'The critical lot remains eligible under the expiry rule.');
    const rows = byId('rows');
    rows.replaceChildren();
    const keys = [...new Set([best,'v3','fefo','nominal'])];
    keys.forEach(key => {
      const p = policies[key];
      const tr = document.createElement('tr');
      [names[key], (reserved?p.reserved:p.counts)[j], (reserved?p.reserved_urgent:p.urgent_counts)[j], p.stable].forEach((value, index) => {
        const cell = document.createElement(index?'td':'th');
        if (!index) cell.scope = 'row';
        cell.textContent = value;
        tr.append(cell);
      });
      rows.append(tr);
    });
    byId('reserved-result').textContent = 'Across the three reserved cases the same ' + chosen.reserved_stable + ' IDs remain ready, versus ' + baseline.reserved_stable + ' for v3. These cases were excluded from plan selection.';
  }
  menu.value = data.scenarios.length-1;
  menu.addEventListener('change',reveal);
  reveal();
  byId('scope').textContent = data.orders + ' open orders at ' + data.snapshot + ' through ' + data.through + '. On confirmed stock alone, v3 can cover ' + data.on_hand_v3 + '.';
  byId('model').textContent = data.lots + ' stock lots. ' + data.shipments + ' in-transit shipments are hypothetical, each modeled with 60 days of life from nominal receipt. Expiry must exceed service day by more than 21 days. The humidity scenario withholds lot ' + data.hold + ' (' + data.hold_units + ' units).';
  byId('trace').textContent = 'Example of a newly stable order: ' + (data.added_example || 'none') + '. Example deferred: ' + (data.deferred_example || 'none') + '.';
  byId('commitment').textContent = 'Fixed order priority SHA-256: ' + chosen.priority_sha256;
  data.urgent_ids.forEach(uid => {
    const li = document.createElement('li');
    li.textContent = uid;
    byId('urgent-ids').append(li);
  });
  byId('source').textContent = 'Inventory source: ' + data.inventory_source + '. Only simulation allocations are calculated.';
  byId('status').textContent = data.inventory_source + ' · snapshot ' + data.snapshot;
  byId('result').hidden = false;
}
fetch('resilience-preview',{cache:'no-store'}).then(r => {
  if (!r.ok) throw new Error();
  return r.json();
}).then(show).catch(() => {
  byId('status').textContent = 'Comparison unavailable. Check inventory access and the pinned dataset, then reload.';
});
