"""Shortlist calls to review the most overdue orders in a fixed time budget."""
import argparse
import getpass
import itertools
import json
from pathlib import Path
import base64
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def read_live(origin, user):
    parsed = urllib.parse.urlsplit(origin)
    local = parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "::1"}
    if (parsed.scheme != "https" and not local) or not parsed.hostname or parsed.username or parsed.password or parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ValueError("Supply the trusted HTTPS origin or an HTTP loopback origin.")
    pwd = getpass.getpass("Reader password: ")
    token = base64.b64encode(f"{user}:{pwd}".encode()).decode()
    request = urllib.request.Request(origin.rstrip("/") + "/api/chronos-sco/v1/supplier-performance",
                                     headers={"Authorization": "Basic " + token})
    with urllib.request.build_opener(NoRedirect).open(request, timeout=15) as result:
        return json.load(result)


def plan(report, durations, minutes):
    if not 0 <= minutes <= 480 or not durations or len(durations) > 16:
        raise ValueError("Expected 0–480 minutes and at most 16 suppliers.")
    orders = {r["name"]: r["overdue"] for r in report["suppliers"]}
    if len(orders) != len(report["suppliers"]) or orders.keys() != durations.keys():
        raise ValueError("Supplier identities changed. Check the scenario before using it.")
    if any(type(n) is not int or n < 0 for n in orders.values()) or any(type(n) is not int or n <= 0 for n in durations.values()):
        raise ValueError("Invalid overdue count or call duration.")
    best = (0, 0)
    calls = ()
    names = sorted(orders)
    for count in range(1, len(names) + 1):
        for chosen in itertools.combinations(names, count):
            cost = sum(durations[n] for n in chosen)
            score = (sum(orders[n] for n in chosen), -cost)
            if cost <= minutes and score > best:
                best, calls = score, chosen
    return {"budgetMinutes": minutes, "usedMinutes": -best[1], "overdueOrdersRepresented": best[0], "suppliersToCall": calls}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    source = cli.add_mutually_exclusive_group(required=True)
    source.add_argument("--origin")
    source.add_argument("--snapshot", type=Path)
    cli.add_argument("--reader", default="ScoReader")
    cli.add_argument("--minutes", type=int, default=20)
    opt = cli.parse_args()
    report = json.loads(opt.snapshot.read_text(encoding="utf-8-sig")) if opt.snapshot else read_live(opt.origin, opt.reader)
    own = json.loads((Path(__file__).resolve().parents[1] / "web" / "call-windows.json").read_text(encoding="utf-8"))
    print(json.dumps(plan(report, own["minutesBySupplier"], opt.minutes), indent=2))
