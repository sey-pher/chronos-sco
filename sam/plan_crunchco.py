"""Compare warehouse allocation policies on the official, frozen CrunchCo dataset."""

from __future__ import annotations

import argparse
import csv
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from io import TextIOWrapper
import json
from pathlib import Path
from zipfile import ZipFile


SNAPSHOT = date(2026, 12, 11)
WAREHOUSE = 'LOC-WARE-001'
SHIPPING_BUFFER = timedelta(days=21)
OFFICIAL_COMMIT = '90f15b90705043aab2cd79092db925acc3604a62'


@dataclass(frozen=True)
class Lot:
    uid: str
    item: str
    units: int
    expires: datetime


@dataclass(frozen=True)
class Order:
    uid: str
    customer: str
    placed: date
    requested: date
    baskets: int
    components: dict[str, int]


def read_rows(archive: ZipFile, name: str) -> list[dict[str, str]]:
    member = f'sc-developer-contest-setup-{OFFICIAL_COMMIT}/dataset/{name}.csv'
    with TextIOWrapper(archive.open(member), encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def parse_day(value: str) -> date:
    return date.fromisoformat(value[:10])


def each_units(value: str, unit: str) -> int:
    quantity = Decimal(value)
    if (unit.casefold() != 'each' or not quantity.is_finite() or quantity < 0
            or quantity != quantity.to_integral_value()):
        raise ValueError(f'Unsupported quantity or unit: {value} {unit}')
    return int(quantity)


def load_demand(archive: ZipFile, through: date) -> list[Order]:
    if through < SNAPSHOT:
        raise ValueError('The planning horizon cannot end before the snapshot.')

    recipes: dict[str, Counter] = defaultdict(Counter)
    for row in read_rows(archive, 'BOM'):
        if row['Is Alternate'] != 'NO' or row['Parent Item Id'] or row['SubstituteFor']:
            raise ValueError('This snapshot study needs a flat bill of materials without substitutions.')
        recipes[row['ProductId']][row['ItemId']] += each_units(row['Quantity'], row['Unit of Measure'])

    headers = {
        row['ID']: row for row in read_rows(archive, 'salesOrders')
        if row['Status'] == 'Open' and parse_day(row['PlacedDate']) <= SNAPSHOT
        and parse_day(row['RequestShipDate']) <= through
    }
    shipment_rows = read_rows(archive, 'salesShipmentLines')
    if any(row['OrderId'] in headers and each_units(row['Quantity'], row['UoM']) for row in shipment_rows):
        raise ValueError('Open orders contain shipped quantities. Reconcile fulfillment before running this study.')
    demand: dict[str, Counter] = defaultdict(Counter)
    baskets = Counter()
    for row in read_rows(archive, 'salesOrderLines'):
        uid = row['OrderId']
        if uid not in headers or row['Status'] != 'Active':
            continue
        quantity = each_units(row['Quantity'], row['UoM'])
        recipe = recipes.get(row['ProductId'])
        if not recipe or any(units <= 0 for units in recipe.values()):
            raise ValueError(f'Invalid or unavailable recipe for {row["ProductId"]}.')
        demand[uid].update({item: units * quantity for item, units in recipe.items()})
        baskets[uid] += quantity
    if any(not baskets[uid] for uid in headers):
        raise ValueError('An open order lacks active basket quantities.')
    return [
        Order(uid, row['CustomerId'], parse_day(row['PlacedDate']), parse_day(row['RequestShipDate']),
              baskets[uid], dict(demand[uid]))
        for uid, row in headers.items()
    ]


def load_inventory(rows) -> list[Lot]:
    lots = []
    for row in rows:
        if row['LocationId'] != WAREHOUSE or not row['ExpirationDate']:
            continue
        if not row['id'] or not row['ProductId']:
            raise ValueError('Every lot needs an ID and a product.')
        expires = datetime.fromisoformat(row['ExpirationDate'])
        if expires.tzinfo is not None:
            expires = expires.astimezone(timezone.utc).replace(tzinfo=None)
        lots.append(Lot(row['id'], row['ProductId'], each_units(row['Quantity'], row['UoM']), expires))
    if len({lot.uid for lot in lots}) != len(lots):
        raise ValueError('Duplicate lot IDs would make allocation ambiguous.')
    return lots


def load_snapshot(archive: ZipFile, through: date) -> tuple[list[Order], list[Lot]]:
    return load_demand(archive, through), load_inventory(read_rows(archive, 'productInventory'))


def recommend(orders: list[Order], lots: list[Lot], policy: str) -> list[dict]:
    if policy not in {'arrival', 'deadline', 'independent'}:
        raise ValueError(f'Unknown policy {policy}')
    if policy == 'arrival':
        ordered = sorted(orders, key=lambda order: (order.placed, order.requested, order.uid))
    else:
        ordered = sorted(orders, key=lambda order: (order.requested, order.placed, order.uid))

    return allocate(ordered, lots, share_stock=policy != 'independent')


def allocate(ordered: list[Order], lots: list[Lot], *, share_stock: bool = True) -> list[dict]:
    by_item: dict[str, list[Lot]] = defaultdict(list)
    remaining = {lot.uid: lot.units for lot in lots}
    for lot in sorted(lots, key=lambda entry: (entry.expires, entry.uid)):
        by_item[lot.item].append(lot)

    decisions = []
    for order in ordered:
        cutoff = max(order.requested, SNAPSHOT) + SHIPPING_BUFFER
        allocations = []
        shortages = {}
        for item, units in sorted(order.components.items()):
            unfilled = units
            for lot in by_item[item]:
                if lot.expires.date() <= cutoff:
                    continue
                used = min(unfilled, remaining[lot.uid])
                if used:
                    allocations.append({'item': item, 'lot': lot.uid, 'units': used,
                                        'expiry': lot.expires.isoformat()})
                    unfilled -= used
                if not unfilled:
                    break
            if unfilled:
                shortages[item] = unfilled
        if shortages:
            allocations.clear()
        elif share_stock:
            for allocation in allocations:
                remaining[allocation['lot']] -= allocation['units']
        decisions.append({
            'order': order.uid, 'customer': order.customer, 'request_ship_date': order.requested.isoformat(),
            'expires_after': cutoff.isoformat(), 'baskets': order.baskets, 'needs': order.components,
            'already_past_requested_ship_date': order.requested < SNAPSHOT,
            'shortages': shortages, 'allocations': allocations,
        })
    return decisions


def summarize(decisions: list[dict], lots: list[Lot]) -> dict:
    ready = [decision for decision in decisions if not decision['shortages']]
    assigned = Counter()
    for decision in ready:
        for allocation in decision['allocations']:
            assigned[allocation['lot']] += allocation['units']
    return {
        'orders_fully_packable': len(ready),
        'baskets_in_fully_packable_orders': sum(row['baskets'] for row in ready),
        'orders_blocked': len(decisions) - len(ready),
        'baskets_in_blocked_orders': sum(row['baskets'] for row in decisions if row['shortages']),
        'fully_packable_orders_already_past_requested_ship_date': sum(
            row['already_past_requested_ship_date'] for row in ready
        ),
        'lots_overassigned': sum(assigned[lot.uid] > lot.units for lot in lots),
        'units_overassigned': sum(max(0, assigned[lot.uid] - lot.units) for lot in lots),
    }


def study(path: Path, through: date) -> dict:
    with ZipFile(path) as archive:
        orders, lots = load_snapshot(archive, through)
    comparison = {}
    actual_decisions = []
    for policy in ('independent', 'arrival', 'deadline'):
        decisions = recommend(orders, lots, policy)
        comparison[policy] = summarize(decisions, lots)
        if policy == 'deadline':
            actual_decisions = decisions
    return {'source_commit': OFFICIAL_COMMIT, 'snapshot': SNAPSHOT.isoformat(),
            'warehouse': WAREHOUSE, 'through': through.isoformat(), 'order_count': len(orders),
            'lot_count_with_known_expiry': len(lots), 'comparison': comparison,
            'deadline_order_decisions': actual_decisions}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--through', type=date.fromisoformat, default=date(2026, 12, 18))
    args = parser.parse_args()
    print(json.dumps(study(args.archive, args.through), indent=2))


if __name__ == '__main__':
    main()
