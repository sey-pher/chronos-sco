"""Recheck each allocation and fixed order list on the official reference snapshot."""
import argparse
from collections import Counter, defaultdict
from dataclasses import replace
from datetime import timedelta
from hashlib import sha256
import json
from pathlib import Path
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'sam'))
import resilience as r
from plan_crunchco import SHIPPING_BUFFER, WAREHOUSE, Order, load_inventory, read_rows
from sco_order_plan import evaluate, STOCK_FIELDS, STOCK_QUERY


class SnapshotReader:
    def __init__(self, dataset):
        with ZipFile(dataset) as archive:
            self.rows = read_rows(archive, 'productInventory')
        self.calls = 0

    def __call__(self, query, warehouse):
        assert query == STOCK_QUERY and warehouse == WAREHOUSE
        self.calls += 1
        return [tuple(row[field] for field in STOCK_FIELDS) for row in self.rows
                if row['LocationId'] == warehouse and row['ExpirationDate']]


def check_ledger(orders, lots, ledger):
    by_id = {s.uid:s for s in lots}
    used = Counter()
    for order in orders:
        if order.uid not in ledger:
            continue
        items = Counter()
        for uid, units in ledger[order.uid]:
            lot = by_id[uid]
            day = max(order.requested, r.SNAPSHOT)
            assert units > 0 and lot.available <= day and lot.expires > day + SHIPPING_BUFFER
            items[lot.item] += units
            used[uid] += units
        assert dict(items) == order.components
    assert all(q <= by_id[k].units for k,q in used.items())


def controls():
    day = r.SNAPSHOT
    o = Order('1','A',day,day,1,{'X':1,'Y':1})
    other = replace(o, uid='2', components={'X':1})
    lot = r.Supply('x','X',1,day,day+timedelta(days=22))
    assert r.allocate_world([o,other],[lot])[0] == {'2'}
    assert not r.allocate_world([other],[replace(lot,expires=day+SHIPPING_BUFFER)])[0]
    assert not r.allocate_world([other],[replace(lot,available=day+timedelta(days=1))])[0]


def run(dataset, output):
    reader = SnapshotReader(dataset)
    stock = load_inventory(reader.rows)
    before = r.fingerprint(stock)
    report = r.compare(dataset, stock, detail=True)
    orders, incoming, _ = r.read_inputs(dataset)
    urgent, plans, _ = r.make_plans(orders, stock, incoming)
    selected = report['best']
    witness = json.loads(r.WITNESS.read_text())
    assert selected == 'optimized'
    for name in ('nominal','optimized'):
        proof = witness[name]
        assert proof['score'] == proof['integer_upper_bound'] == len(proof['orders']) + (len(orders)+1)*proof['urgent']
        assert proof['urgent'] == len(urgent) and proof['gap_in_orders'] == 0
    base = evaluate(orders, stock, r.THROUGH, 'protected', None)
    assert [o.uid for o in plans['v3']] == [d['order'] for d in base['decisions']]
    pure_stock = r.scenario_supply(stock, [], r.SCENARIOS[0])
    assert r.allocate_world(plans['v3'], pure_stock)[0] == {d['order'] for d in base['decisions'] if not d['shortages']}
    by_world = {}
    for name, seq in plans.items():
        rows = report['identities'][name]
        assert len(seq) == len({o.uid for o in seq}) == len(orders)
        digest = sha256(('\n'.join(rows['priority'])+'\n').encode()).hexdigest()
        assert digest == report['policies'][name]['priority_sha256']
        sets = []
        for j, sc in enumerate((*r.SCENARIOS, *r.RESERVED)):
            lots = r.scenario_supply(stock, incoming, sc)
            ready, ledger = r.allocate_world(seq, lots, audit=True)
            check_ledger(seq, lots, ledger)
            assert ready == set(ledger) == set((rows['scenarios']+rows['reserved'])[j])
            sets.append(ready)
            if name == selected:
                by_world[str(j+1)] = ledger
        assert set.intersection(*sets[:8]) == set(rows['stable'])
        if name == selected:
            assert set(witness[name]['orders']) == set(rows['stable'])
            assert urgent <= set.intersection(*sets)
    assert before == r.fingerprint(stock) == r.fingerprint(load_inventory(reader.rows))
    native_body = json.loads(r.response(reader, dataset))
    assert reader.calls == 1 and native_body['policies'] == report['policies']
    # A stock change invalidates the reference plan. No cached priority or count may be reused.
    modified = [replace(stock[0], units=stock[0].units+1), *stock[1:]]
    assert 'optimized' not in r.compare(dataset, modified)['policies']
    controls()
    output.mkdir(parents=True,exist_ok=True)
    for name, obj in [('identities',report),('allocations',by_world)]:
        (output/(name+'.json')).write_text(json.dumps(obj,sort_keys=True,separators=(',',':'))+'\n')
    print(f'PASS {len(plans)} policies × {len(r.SCENARIOS)+len(r.RESERVED)} cases; all order BOMs, availability, expiry, capacity, IDs and priority hashes validated.')
    print(f'PASS dataset {r.DATA_SHA}; stock before/after {before}; one read-only inventory SELECT; stale witness rejected.')
    print('PASS rollback, strict-cutoff, future-receipt, full-horizon v3 on-hand parity and optimizer bounds.')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--output',required=True,type=Path)
    run(ROOT/'sam/crunchco.zip',p.parse_args().output)
