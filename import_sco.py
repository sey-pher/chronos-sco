"""Load the three pinned contest CSVs into a fresh SCO SC namespace."""

import csv
import json
from datetime import date, timedelta
from hashlib import sha1
from pathlib import Path

import iris

ROOT = Path("/tmp/chronos-sco-20261127")
TABLES = {
    "products.csv": ("Product", {
        "ID": "uid", "Name": "name", "Type": "type", "Brand": "productBrand",
        "Category": "productCategory", "Family": "productFamily",
    }),
    "locations.csv": ("Location", {
        "ID": "uid", "Name": "name", "Type": "type", "Status": "status",
        "Street": "street", "City": "city", "State": "stateProvince",
        "Country": "country", "Zip": "postalCode", "Coordinates": "coordinates",
    }),
    "productInventory.csv": ("ProductInventory", {
        "id": "uid", "LocationId": "siteLocationId", "ProductId": "productId",
        "Quantity": "quantity", "UoM": "quantityUom", "ExpirationDate": "expirationDate",
    }),
}


def load_fixtures(manifest):
    fixtures = {}
    for filename, (table, fields) in TABLES.items():
        path = ROOT / filename
        data = path.read_bytes()
        blob = sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
        if manifest[filename]["git_blob"] != blob:
            raise ValueError(f"Unexpected Git blob for {filename}")
        with path.open(encoding="utf-8", newline="") as stream:
            fixtures[table] = [tuple(row[key] for key in fields) for row in csv.DictReader(stream)]
    if [len(rows) for rows in fixtures.values()] != [24, 17, 120]:
        raise ValueError("Unexpected fixture counts")
    product_ids = {row[0] for row in fixtures["Product"]}
    location_ids = {row[0] for row in fixtures["Location"]}
    if any(row[1] not in location_ids or row[2] not in product_ids
           for row in fixtures["ProductInventory"]):
        raise ValueError("Inventory references missing master data")
    return fixtures


def load_and_verify(fixtures, oracle):
    if iris.tlevel() != 0:
        raise RuntimeError("Expected a dedicated import session")
    iris.tstart()
    try:
        for table, fields in TABLES.values():
            if next(iter(iris.sql.exec(f"SELECT COUNT(*) FROM SC_Data.{table}")))[0] != 0:
                raise RuntimeError(f"Expected empty destination table {table}")
            columns = ", ".join(f'"{field}"' for field in fields.values())
            placeholders = ", ".join("?" for _ in fields)
            insert = iris.sql.prepare(f"INSERT INTO SC_Data.{table} ({columns}) VALUES ({placeholders})")
            for row in fixtures[table]:
                insert.execute(*row)
            readback = iris.sql.exec(f"SELECT {columns} FROM SC_Data.{table}")
            observed = sorted(tuple(str(value) if value is not None else "" for value in row)
                              for row in readback)
            if observed != sorted(fixtures[table]):
                raise RuntimeError(f"{table} values differ from the fixture")
            print(f"{table} exact field readback: {len(observed)} rows", flush=True)

        as_of = date.fromisoformat(oracle["snapshot"])
        eligible_from = (as_of + timedelta(days=22)).isoformat()
        select = """SELECT TOP 1 uid, quantity, quantityUom, expirationDate
                    FROM SC_Data.ProductInventory
                    WHERE productId = ? AND siteLocationId = ? AND quantity > 0
                      AND expirationDate >= CAST(? AS DATE)
                    ORDER BY expirationDate, uid"""
        rows = list(iris.sql.exec(select, oracle["item"], oracle["location"], eligible_from))
        expected = oracle["expected"]
        if len(rows) != 1 or tuple(str(value) for value in rows[0]) != (
            expected["lot"], str(expected["qty"]), expected["unit"], expected["expiry"]
        ):
            raise RuntimeError(f"Unexpected PART004 native selection: {rows}")
        if iris.tlevel() != 1:
            raise RuntimeError("Unexpected transaction level")
        iris.tcommit()
        print("SCO_IMPORT_OK " + json.dumps({"eligible_from": eligible_from, "native_result": expected}))
    except BaseException:
        iris.trollback()
        raise


case = json.loads((ROOT / "case.json").read_text(encoding="utf-8-sig"))
load_and_verify(load_fixtures(case["manifest"]), case["oracle"])
