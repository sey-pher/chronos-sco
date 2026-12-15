"""Calculate purchase-order completion from the pinned CrunchCo receipts."""

import argparse
import csv
import json
from collections import Counter, defaultdict
from datetime import date, datetime
from decimal import Decimal
from hashlib import sha256
from pathlib import Path


AS_OF = date(2026, 12, 11)
WAREHOUSE = "LOC-WARE-001"
FILES = (
    "suppliers.csv",
    "purchaseOrders.csv",
    "purchaseOrderLines.csv",
    "supplyShipments.csv",
    "supplyShipmentLines.csv",
)


def load_pinned_data(root):
    manifest = {
        entry["File"]: entry["SHA256"]
        for entry in json.loads((root / "source-data.json").read_text(encoding="utf-8-sig"))
    }
    tables = {}
    for name in FILES:
        path = root / "data" / name
        if sha256(path.read_bytes()).hexdigest() != manifest[name]:
            raise ValueError(f"Unexpected SHA-256 for {name}")
        with path.open(encoding="utf-8-sig", newline="") as stream:
            tables[name] = list(csv.DictReader(stream))
    return tables


def indexed(rows, name):
    by_id = {}
    for row in rows:
        key = row["ID"]
        if not key or key in by_id:
            raise ValueError(f"Missing or duplicate {name} ID: {key!r}")
        by_id[key] = row
    return by_id


def day(value):
    return datetime.fromisoformat(value).date()


def evaluate(tables, as_of=AS_OF):
    suppliers, orders, lines, shipments, shipment_lines = (
        indexed(tables[name], name) for name in FILES
    )
    by_order = defaultdict(list)
    for line in lines.values():
        if line["OrderId"] not in orders or Decimal(line["Quantity"]) <= 0:
            raise ValueError(f"Invalid purchase order line: {line['ID']}")
        by_order[line["OrderId"]].append(line)

    receipts = defaultdict(list)
    for row in shipment_lines.values():
        shipment = shipments[row["ShipmentId"]]
        line = lines[row["OrderLineId"]]
        order = orders[line["OrderId"]]
        if (
            row["OrderId"] != order["ID"]
            or row["ProductId"] != line["ProductId"]
            or row["UoM"] != line["UoM"]
            or shipment["SupplierId"] != order["SupplierId"]
            or shipment["DestinationId"] != order["ShipTo"]
        ):
            raise ValueError(f"Unmatched receipt line: {row['ID']}")
        if shipment["Status"] == "Delivered":
            received = day(shipment["DeliveryDate"])
            quantity = Decimal(row["Quantity"])
            if quantity <= 0:
                raise ValueError(f"Invalid received quantity: {row['ID']}")
            if received <= as_of:
                receipts[line["ID"]].append((received, row["ID"], quantity, row["ShipmentId"]))

    facts = []
    for order in orders.values():
        if order["ShipTo"] != WAREHOUSE or day(order["PlacedDate"]) > as_of:
            continue
        details = []
        active_lines = [line for line in by_order[order["ID"]] if line["Status"] == "Active"]
        if not active_lines or order["SupplierId"] not in suppliers:
            raise ValueError(f"Missing active lines or supplier for {order['ID']}")
        for line in active_lines:
            required = Decimal(line["Quantity"])
            received = Decimal(0)
            completed = None
            movements = []
            for receipt_date, receipt_id, quantity, shipment_id in sorted(receipts[line["ID"]]):
                received += quantity
                if completed is None and received >= required:
                    completed = receipt_date
                movements.append({
                    "lineId": receipt_id,
                    "shipmentId": shipment_id,
                    "receivedOn": receipt_date.isoformat(),
                    "quantity": str(quantity),
                })
            details.append({
                "product": line["ProductId"],
                "received": str(received),
                "required": str(required),
                "completedOn": completed.isoformat() if completed else None,
                "receipts": movements,
            })
        due = day(order["RequestedDeliveryDate"])
        completed_dates = [line["completedOn"] for line in details if line["completedOn"]]
        complete = len(completed_dates) == len(details)
        completed_on = max(completed_dates) if complete else None
        if complete:
            status = "OnTime" if day(completed_on) <= due else "Late"
        else:
            status = "OpenOverdue" if due <= as_of else "OpenNotDue"
        facts.append({
            "id": order["ID"],
            "supplierId": order["SupplierId"],
            "supplier": suppliers[order["SupplierId"]]["Name"],
            "dueOn": due.isoformat(),
            "completedOn": completed_on,
            "status": status,
            "population": "Completed" if complete else "Open",
            "lines": details,
        })
    return facts


def summarize(facts):
    totals = defaultdict(Counter)
    for order in facts:
        totals[order["supplierId"]][order["status"]] += 1
    return {key: dict(sorted(total.items())) for key, total in sorted(totals.items())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data_root", type=Path)
    args = parser.parse_args()
    facts = evaluate(load_pinned_data(args.data_root))
    observed = summarize(facts)
    completed = sum(counts.get("OnTime", 0) + counts.get("Late", 0) for counts in observed.values())
    on_time = sum(counts.get("OnTime", 0) for counts in observed.values())
    print(json.dumps({
        "asOf": AS_OF.isoformat(),
        "warehouse": WAREHOUSE,
        "denominator": "Completed purchase orders",
        "completed": completed,
        "onTime": on_time,
        "bySupplier": observed,
        "example": next(fact for fact in facts if fact["id"] == "cd1e98a5-91d4-4cb4-b521-6c97a390121f"),
    }, indent=2))


if __name__ == "__main__":
    main()
