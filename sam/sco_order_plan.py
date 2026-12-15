"""Read SCO warehouse stock and calculate a packing preview without reserving it."""

from collections import Counter, defaultdict
from dataclasses import replace
from datetime import date, timedelta
import json
from pathlib import Path
from zipfile import ZipFile

from plan_crunchco import (
    OFFICIAL_COMMIT, SNAPSHOT, WAREHOUSE, Lot, Order, allocate, each_units, load_demand, load_inventory,
    read_rows, recommend, summarize,
)


STOCK_QUERY = """SELECT uid, siteLocationId, productId, quantity, quantityUom, expirationDate
FROM SC_Data.ProductInventory
WHERE siteLocationId = ? AND expirationDate IS NOT NULL"""
STOCK_FIELDS = ('id', 'LocationId', 'ProductId', 'Quantity', 'UoM', 'ExpirationDate')
DEMO_HORIZON = date(2026, 12, 18)
PROTECTED_THROUGH = SNAPSHOT + timedelta(days=1)
DEMO_ORDER = '15e652b1-23b2-48c8-b05b-d64a0c9def4e'
DEMO_COMPONENT = 'PART001'
DEMO_SHIPMENT_LINE = 'd9882c88-e199-4d8b-a7c6-42243814230c-30'


def read_sco_inventory(sql_exec) -> list[Lot]:
    rows = []
    for result in sql_exec(STOCK_QUERY, WAREHOUSE):
        row = dict(zip(STOCK_FIELDS, (str(value) if value is not None else '' for value in result), strict=True))
        if row['LocationId'] != WAREHOUSE:
            raise ValueError('The inventory reader returned a lot outside the planning warehouse.')
        rows.append(row)
    return load_inventory(rows)


def explain_order(decisions: list[dict], lots: list[Lot], order_id: str) -> dict:
    prior_allocations = defaultdict(list)
    ordered_lots = sorted(lots, key=lambda lot: (lot.expires, lot.uid))
    for decision in decisions:
        if decision['order'] == order_id:
            cutoff = date.fromisoformat(decision['expires_after'])
            evidence = {}
            for item in decision['shortages']:
                eligible = []
                for lot in ordered_lots:
                    if lot.item != item or lot.units <= 0 or lot.expires.date() <= cutoff:
                        continue
                    used = prior_allocations[lot.uid]
                    eligible.append({
                        'lot': lot.uid,
                        'expiry': lot.expires.isoformat(),
                        'stock_units': lot.units,
                        'remaining_for_order': lot.units - sum(row['units'] for row in used),
                        'earlier_allocations': used,
                    })
                evidence[item] = eligible
            return {**decision, 'eligible_lots_for_shortages': evidence}
        for allocation in decision['allocations']:
            prior_allocations[allocation['lot']].append({
                'order': decision['order'],
                'customer': decision['customer'],
                'units': allocation['units'],
            })
    raise ValueError('The requested order is outside the planning horizon.')


def preview(sql_exec, dataset: Path, through: date, policy: str, focus_order: str | None = None) -> dict:
    require_policy(policy)
    with ZipFile(dataset) as archive:
        orders = load_demand(archive, through)
    return evaluate(orders, read_sco_inventory(sql_exec), through, policy, focus_order)


def require_policy(policy: str) -> None:
    if policy not in {'deadline', 'arrival', 'protected'}:
        raise ValueError('Choose deadline, arrival or protected priority.')


def order_card(decision: dict) -> dict:
    return {key: decision[key] for key in ('order', 'customer', 'request_ship_date', 'baskets')}


def protect_urgent_orders(orders: list[Order], lots: list[Lot], through: date) -> tuple[list[dict], dict]:
    baseline = recommend(orders, lots, 'deadline')
    protected_through = min(PROTECTED_THROUGH, through)
    baseline_ready = {row['order']: row for row in baseline if not row['shortages']}
    protected = {uid for uid, row in baseline_ready.items()
                 if date.fromisoformat(row['request_ship_date']) <= protected_through}
    shortage_orders = Counter(item for row in baseline for item in row['shortages'])
    bottleneck = min(shortage_orders, key=lambda item: (-shortage_orders[item], item), default=None)
    by_id = {order.uid: order for order in orders}
    urgent = [by_id[uid] for uid in baseline_ready if uid in protected]
    remaining = sorted((order for order in orders if order.uid not in protected),
                       key=lambda order: (order.components.get(bottleneck, 0),
                                          order.requested, order.placed, order.uid))
    proposed = allocate(urgent + remaining, lots)
    proposed_ready = {row['order']: row for row in proposed if not row['shortages']}
    if not protected <= proposed_ready.keys():
        raise ValueError('The proposed plan would displace a protected order.')

    # Keep the baseline when changing the order adds no operational benefit.
    if len(proposed_ready) <= len(baseline_ready):
        proposed, proposed_ready = baseline, baseline_ready
    return proposed, {
        'protected_through': protected_through.isoformat(),
        'protected_order_ids': sorted(protected),
        'retained_protected_order_ids': sorted(protected & proposed_ready.keys()),
        'bottleneck_item': bottleneck,
        'baseline': summarize(baseline, lots),
        'added': [order_card(row) for uid, row in proposed_ready.items() if uid not in baseline_ready],
        'deferred': [order_card(row) for uid, row in baseline_ready.items() if uid not in proposed_ready],
    }


def evaluate(orders: list[Order], lots: list[Lot], through: date, policy: str, focus_order: str | None) -> dict:
    comparison = None
    if policy == 'protected':
        decisions, comparison = protect_urgent_orders(orders, lots, through)
    else:
        decisions = recommend(orders, lots, policy)
    return {
        'warehouse': WAREHOUSE,
        'scenario_date_utc': SNAPSHOT.isoformat(),
        'through': through.isoformat(),
        'demand_snapshot_commit': OFFICIAL_COMMIT,
        'inventory_source': 'SC_Data.ProductInventory',
        'policy': policy,
        'summary': summarize(decisions, lots),
        'decisions': decisions,
        'focus': explain_order(decisions, lots, focus_order) if focus_order is not None else None,
        **({'comparison': comparison} if comparison is not None else {}),
    }


def shipment_evidence(archive: ZipFile) -> dict | None:
    line = next((row for row in read_rows(archive, 'supplyShipmentLines')
                 if row['ID'] == DEMO_SHIPMENT_LINE and row['ProductId'] == DEMO_COMPONENT), None)
    if line is None:
        return None
    shipment = next((row for row in read_rows(archive, 'supplyShipments')
                     if row['ID'] == line['ShipmentId']), None)
    if (shipment is None or shipment['DestinationId'] != WAREHOUSE
            or shipment['Status'] != 'Shipped' or shipment['DeliveryDate']):
        return None
    supplier = next((row['Name'] for row in read_rows(archive, 'suppliers')
                     if row['ID'] == shipment['SupplierId']), None)
    if not supplier:
        return None
    return {
        'shipment': shipment['ID'], 'supplier': supplier, 'item': line['ProductId'],
        'units': each_units(line['Quantity'], line['UoM']), 'status': shipment['Status'],
        'shipped_on': shipment['ShipDate'][:10], 'estimated_on': shipment['ETA'][:10],
        'delivery_date': None, 'units_in_plan_from_shipment': 0,
    }


def what_if_stock(orders: list[Order], lots: list[Lot], plan: dict) -> dict | None:
    focus = plan['focus']
    if focus['shortages'] != {DEMO_COMPONENT: 2}:
        return None
    eligible = focus['eligible_lots_for_shortages'][DEMO_COMPONENT]
    if not eligible:
        return None
    lot_id = eligible[-1]['lot']
    adjusted = [replace(lot, units=lot.units + 2) if lot.uid == lot_id else lot for lot in lots]
    decisions = recommend(orders, adjusted, plan['policy'])
    outcome = next(decision for decision in decisions if decision['order'] == focus['order'])
    return {
        'item': DEMO_COMPONENT, 'extra_units': 2, 'lot': lot_id,
        'orders_fully_packable': sum(not decision['shortages'] for decision in decisions),
        'focus_ready': not outcome['shortages'],
    }


def panel_json(sql_exec, dataset: Path, policy: str, order_id: str = '') -> str:
    require_policy(policy)
    with ZipFile(dataset) as archive:
        orders = load_demand(archive, DEMO_HORIZON)
        if order_id and all(order.uid != order_id for order in orders):
            return 'null'
        customers = {row['ID']: row['Name'] for row in read_rows(archive, 'customers')}
        lots = read_sco_inventory(sql_exec)
        plan = evaluate(orders, lots, DEMO_HORIZON, policy, order_id or DEMO_ORDER)
        focus = plan['focus']
        if policy == 'deadline' and focus['order'] == DEMO_ORDER and DEMO_COMPONENT in focus['shortages']:
            plan['inbound_shipment'] = shipment_evidence(archive)
            plan['what_if'] = what_if_stock(orders, lots, plan)
    plan['order_count'] = len(plan.pop('decisions'))
    focus['customer_name'] = customers[focus['customer']]
    if 'comparison' in plan:
        for category in ('added', 'deferred'):
            for row in plan['comparison'][category]:
                row['customer_name'] = customers[row.pop('customer')]
    for eligible in focus['eligible_lots_for_shortages'].values():
        for lot in eligible:
            for prior in lot['earlier_allocations']:
                prior['customer_name'] = customers[prior['customer']]
    return json.dumps(plan, ensure_ascii=True, separators=(',', ':'))
