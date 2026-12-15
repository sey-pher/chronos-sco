"""Read-only, fixed-priority comparison on a pinned demand and inbound snapshot."""
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from hashlib import sha256
from itertools import product
import json
from pathlib import Path
from zipfile import ZipFile

from plan_crunchco import SNAPSHOT, SHIPPING_BUFFER, WAREHOUSE, each_units, load_demand, parse_day, read_rows
from sco_order_plan import evaluate, read_sco_inventory

THROUGH = date(2027, 1, 31)
DATA_SHA = '36657d58d86cd95166150c0905442b82e1a96b2d7fd08829808af354bf6921c2'
HOLD = '179458b8-4e8d-4c9a-9d5d-e45fe68c8012'
RESERVED = ((3, 4, True), (10, 2, False), (12, 10, True))
WITNESS = Path(__file__).with_name('resilience-witness.json')
SCENARIOS = tuple(product((0, 7), (0, 7), (False, True)))


@dataclass(frozen=True)
class Supply:
    uid: str
    item: str
    units: int
    available: date
    expires: date


def fingerprint(stock):
    rows = sorted((lot.uid, lot.item, lot.units, lot.expires.date().isoformat()) for lot in stock)
    return sha256(json.dumps(rows, separators=(',', ':')).encode()).hexdigest()


def read_inputs(dataset):
    if sha256(dataset.read_bytes()).hexdigest() != DATA_SHA:
        raise ValueError('Unexpected demand archive')
    with ZipFile(dataset) as archive:
        orders = load_demand(archive, THROUGH)
        receipts = {row['ID']: max(SNAPSHOT + timedelta(days=1), parse_day(row['ETA']))
                    for row in read_rows(archive, 'supplyShipments')
                    if row['DestinationId'] == WAREHOUSE and row['Status'] == 'Shipped'
                    and not row['DeliveryDate'] and parse_day(row['ShipDate']) <= SNAPSHOT}
        incoming = []
        for row in read_rows(archive, 'supplyShipmentLines'):
            if row['ShipmentId'] in receipts:
                nominal = receipts[row['ShipmentId']]
                incoming.append(Supply('receipt/' + row['ID'], row['ProductId'],
                                       each_units(row['Quantity'], row['UoM']), nominal,
                                       nominal + timedelta(days=60)))
    return orders, incoming, len(receipts)


def scenario_supply(stock, incoming, scenario):
    delay, lost_life, hold = scenario
    lots = [Supply(l.uid, l.item, l.units, SNAPSHOT, l.expires.date()) for l in stock
            if not (hold and l.uid == HOLD)]
    lots.extend(Supply(l.uid, l.item, l.units, l.available + timedelta(days=delay), l.expires)
                for l in incoming)
    return [Supply(l.uid, l.item, l.units, l.available, l.expires - timedelta(days=lost_life))
            for l in lots]


def service(order):
    return max(order.requested, SNAPSHOT)


def priority(order):
    return order.requested, order.placed, order.uid


def allocate_world(sequence, lots, audit=False):
    remaining = {lot.uid: lot.units for lot in lots}
    if len(remaining) != len(lots):
        raise ValueError('Duplicate supply ID')
    groups = defaultdict(list)
    for lot in sorted(lots, key=lambda l: (l.expires, l.uid)):
        groups[lot.item].append(lot)
    eligible = {}
    ready, ledger = set(), {}
    for order in sequence:
        draw = []
        day = service(order)
        for item, qty in order.components.items():
            key = day, item
            if key not in eligible:
                eligible[key] = [l for l in groups[item] if l.available <= day
                                 and l.expires > day + SHIPPING_BUFFER]
            for lot in eligible[key]:
                take = min(qty, remaining[lot.uid])
                if take:
                    qty -= take
                    draw.append((lot.uid, take))
                if not qty:
                    break
            if qty:
                break
        else:
            for uid, take in draw:
                remaining[uid] -= take
            ready.add(order.uid)
            if audit:
                ledger[order.uid] = draw
    return ready, ledger


def make_plans(orders, stock, incoming):
    v3 = evaluate(orders, stock, THROUGH, 'protected', None)
    urgent = set(v3['comparison']['protected_order_ids'])
    by_id = {o.uid: o for o in orders}
    baseline = [by_id[row['order']] for row in v3['decisions']]
    size = sorted(orders, key=lambda o: (o.uid not in urgent, sum(o.components.values()), priority(o)))
    severe, _ = allocate_world(size, scenario_supply(stock, incoming, SCENARIOS[-1]))
    core = sorted(orders, key=lambda o: (o.uid not in severe, o.uid not in urgent, priority(o)))
    plans = {'v3': baseline, 'fefo': sorted(orders, key=priority), 'small': size, 'core': core}
    # On non-reference stock the nominal comparator is constructed in the nominal world.
    nominal_ready, _ = allocate_world(size, scenario_supply(stock, incoming, SCENARIOS[0]))
    plans['nominal'] = sorted(orders, key=lambda o: (o.uid not in nominal_ready, priority(o)))
    if WITNESS.exists():
        witness = json.loads(WITNESS.read_text())
        if (witness['stock_sha256'] == fingerprint(stock) and witness['dataset_sha256'] == DATA_SHA
                and witness['model_version'] == 1):
            for name in ('nominal', 'optimized'):
                selected = set(witness[name]['orders'])
                if not selected <= by_id.keys() or len(selected) != len(witness[name]['orders']):
                    raise ValueError('Invalid reference witness')
                plans[name] = sorted(orders, key=lambda o: (o.uid not in selected, priority(o)))
    return urgent, plans, v3['summary']['orders_fully_packable']


def compare(dataset, stock, detail=False):
    orders, incoming, shipments = read_inputs(dataset)
    urgent, plans, on_hand = make_plans(orders, stock, incoming)
    worlds = [scenario_supply(stock, incoming, s) for s in SCENARIOS]
    results, identities = {}, {}
    for name, sequence in plans.items():
        sets = [allocate_world(sequence, world)[0] for world in worlds]
        stable = set.intersection(*sets)
        plan_hash = sha256(('\n'.join(o.uid for o in sequence)+'\n').encode()).hexdigest()
        results[name] = dict(priority_sha256=plan_hash, stable=len(stable), urgent=len(stable & urgent),
                             worst=min(map(len, sets)), counts=[len(s) for s in sets],
                             urgent_counts=[len(s & urgent) for s in sets])
        identities[name] = dict(stable=sorted(stable), scenarios=[sorted(s) for s in sets])
    best = max(plans, key=lambda k: (results[k]['urgent'], results[k]['stable'],
                                      results[k]['worst'], sum(results[k]['counts'])))
    # Lock the decision before accessing the reserved scenarios.
    reserved_worlds = [scenario_supply(stock, incoming, s) for s in RESERVED]
    for name, sequence in plans.items():
        sets = [allocate_world(sequence, world)[0] for world in reserved_worlds]
        results[name].update(reserved=[len(s) for s in sets],
                             reserved_urgent=[len(s & urgent) for s in sets],
                             reserved_stable=len(set.intersection(*sets)),
                             all_stable=len(set(identities[name]['stable']).intersection(*sets)),
                             all_urgent=len(urgent.intersection(identities[name]['stable'], *sets)))
        identities[name]['reserved'] = [sorted(s) for s in sets]
        identities[name]['priority'] = [o.uid for o in sequence]
    a, b = (set(identities[k]['stable']) for k in ('v3', best))
    result = dict(snapshot=str(SNAPSHOT), through=str(THROUGH), orders=len(orders), lots=len(stock),
                  shipments=shipments, receipt_lines=len(incoming), protected=len(urgent),
                  on_hand_v3=on_hand, stock_sha256=fingerprint(stock), dataset_sha256=DATA_SHA,
                  priority=[(o.uid, o.uid in b) for o in plans[best]],
                  urgent_ids=sorted(urgent), hold=HOLD, hold_units=sum(l.units for l in stock if l.uid == HOLD),
                  scenarios=SCENARIOS, reserved=RESERVED, policies=results, best=best,
                  added=len(b-a), deferred=len(a-b), added_example=next(iter(sorted(b-a)), None),
                  deferred_example=next(iter(sorted(a-b)), None))
    if detail:
        result.update(identities=identities, protected_ids=sorted(urgent))
    return result


def response(sql_exec, dataset):
    body = compare(dataset, read_sco_inventory(sql_exec))
    body['inventory_source'] = 'SC_Data.ProductInventory'
    encoded = json.dumps(body, ensure_ascii=True, separators=(',', ':'))
    if len(encoded) > 32000:
        raise ValueError('Response too large')
    return encoded
