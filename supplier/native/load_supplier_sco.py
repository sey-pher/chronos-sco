"""Load verified fields to a fresh SCO instance and populate the supplier cube facts."""

import json
import sys
from decimal import Decimal
from pathlib import Path

import iris

ROOT = Path("/tmp/chronos-supplier")
sys.path.insert(0, str(ROOT / "native"))
from supplier_facts import evaluate, load_pinned_data, summarize

FIELDS = {
    "suppliers.csv": ("Supplier", {"ID": "uid", "Name": "name"}),
    "purchaseOrders.csv": ("PurchaseOrder", {
        "ID": "uid", "SupplierId": "supplierId", "PlacedDate": "orderPlacedDate",
        "ShipTo": "shipToLocationId", "RequestedDeliveryDate": "requestedDeliveryDate",
    }),
    "purchaseOrderLines.csv": ("PurchaseOrderLine", {
        "ID": "uid", "OrderId": "purchaseOrderId", "lineNumber": "lineNumber",
        "ProductId": "productId", "Quantity": "quantity", "UoM": "unitOfMeasure",
        "Status": "status",
    }),
    "supplyShipments.csv": ("SupplyShipment", {
        "ID": "uid", "SupplierId": "supplierId", "Status": "status",
        "DestinationId": "destinationLocationId", "DeliveryDate": "deliveredDateTime",
    }),
    "supplyShipmentLines.csv": ("SupplyShipmentLine", {
        "ID": "uid", "ShipmentId": "supplyShipmentId", "lineNumber": "lineNumber",
        "OrderLineId": "purchaseOrderLineId", "OrderId": "purchaseOrderId",
        "ProductId": "productId", "Quantity": "quantityShipped", "UoM": "unitOfMeasure",
    }),
}

FACT_TABLE = "Chronos_SCO_Supplier.OrderFact"


def require_empty(table):
    if next(iter(iris.sql.exec(f"SELECT COUNT(*) FROM {table}")))[0]:
        raise RuntimeError(f"A clean SCO proof requires an empty {table}")


def canonical(value, key):
    if value is None:
        return ""
    if key == "Quantity":
        return format(Decimal(str(value)).normalize(), "f")
    if key in ("PlacedDate", "RequestedDeliveryDate"):
        return str(value)[:10]
    return str(value)


def install():
    fixtures = load_pinned_data(ROOT)
    expected = sorted(evaluate(fixtures), key=lambda row: row["id"])
    if iris.tlevel() != 0:
        raise RuntimeError("Expected a dedicated SCO import session")
    for table, _ in FIELDS.values():
        require_empty(f"SC_Data.{table}")
    require_empty(FACT_TABLE)
    iris.tstart()
    try:
        observed = {}
        for name, (table, fields) in FIELDS.items():
            columns = ", ".join(f'"{column}"' for column in fields.values())
            statements = {}
            for row in fixtures[name]:
                keys = tuple(key for key in fields if row[key] != "")
                if keys not in statements:
                    # SCO's timestamp validator expects missing dates to be omitted.
                    present = ", ".join(f'"{fields[key]}"' for key in keys)
                    placeholders = ", ".join("?" for _ in keys)
                    statements[keys] = iris.sql.prepare(
                        f"INSERT INTO SC_Data.{table} ({present}) VALUES ({placeholders})"
                    )
                statements[keys].execute(*(row[key] for key in keys))
            values = iris.sql.exec(f"SELECT {columns} FROM SC_Data.{table}")
            observed[name] = [
                {key: canonical(value, key) for key, value in zip(fields, row, strict=True)}
                for row in values
            ]
            if len(observed[name]) != len(fixtures[name]):
                raise RuntimeError(f"Unexpected row count for {table}")
            print(f"SUPPLIER_SOURCE|{table}|{len(observed[name])}", flush=True)

        facts = sorted(evaluate(observed), key=lambda row: row["id"])
        if facts != expected:
            raise RuntimeError("The SCO purchase-order facts differ from the pinned inputs")
        insert_fact = iris.sql.prepare(
            f"INSERT INTO {FACT_TABLE} (OrderId, SupplierId, SupplierName, DueOn, CompletedOn,"
            " ReceiptsJson, DeliveryState, Population, OrderCount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)"
        )
        for row in facts:
            insert_fact.execute(
                row["id"], row["supplierId"], row["supplier"], row["dueOn"], row["completedOn"] or "",
                json.dumps(row["lines"], separators=(",", ":")), row["status"], row["population"],
            )
        if next(iter(iris.sql.exec(f"SELECT COUNT(*) FROM {FACT_TABLE}")))[0] != len(facts):
            raise RuntimeError("Not all purchase-order facts were saved")
        iris.tcommit()
    except BaseException:
        iris.trollback()
        raise
    print(f"SUPPLIER_FACTS_OK={len(facts)}")
    for supplier, counts in summarize(facts).items():
        print("SUPPLIER_READBACK", supplier, counts, flush=True)


install()
