"""Build fixed order lists offline. IRIS needs neither SciPy nor a solver."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import sys
from zipfile import ZipFile

import numpy as np
from scipy import __version__ as scipy_version
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import coo_matrix

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'sam'))
import resilience as r
from plan_crunchco import SHIPPING_BUFFER, load_inventory, read_rows
from sco_order_plan import evaluate


def solve(orders, urgent, lots, seconds):
    # Binary orders plus continuous lot-group -> service-day allocation flows.
    # Integral quantities admit integer item flows once order selection is fixed.
    days = sorted({r.service(o) for o in orders})
    groups = defaultdict(int)
    for lot in lots:
        groups[lot.item, lot.available, lot.expires] += lot.units
    coeff, upper, lower = [], [], []
    def row(lo, hi):
        lower.append(lo)
        upper.append(hi)
        return len(upper) - 1
    balances = {(item, day): row(0, 0) for day in days for item in
                sorted({i for o in orders if r.service(o) == day for i in o.components})}
    for j, order in enumerate(orders):
        for item, units in order.components.items():
            coeff.append((balances[item, r.service(order)], j, -units))
    n = len(orders)
    for (item, available, expiry), units in sorted(groups.items()):
        capacity = row(-np.inf, units)
        for day in days:
            if (item, day) in balances and available <= day and expiry > day + SHIPPING_BUFFER:
                coeff.extend(((capacity, n, 1), (balances[item, day], n, 1)))
                n += 1
    rows, cols, values = zip(*coeff)
    matrix = coo_matrix((values, (rows, cols)), shape=(len(upper), n)).tocsc()
    weights = [1 + (len(orders)+1)*(o.uid in urgent) for o in orders]
    objective = np.zeros(n)
    objective[:len(orders)] = -np.array(weights)
    caps = np.full(n, np.inf)
    caps[:len(orders)] = 1
    integer = np.zeros(n)
    integer[:len(orders)] = 1
    result = milp(objective, integrality=integer, bounds=Bounds(0, caps),
                  constraints=LinearConstraint(matrix, lower, upper),
                  options={'time_limit': seconds, 'mip_rel_gap': 0.0})
    if result.x is None:
        raise RuntimeError(result.message)
    selected = {o.uid for o, x in zip(orders, result.x) if x > .5}
    chosen = sorted((o for o in orders if o.uid in selected), key=r.priority)
    if r.allocate_world(chosen, lots)[0] != selected:
        raise ValueError('FEFO replay failed')
    score = sum(w for o, w in zip(orders, weights) if o.uid in selected)
    upper_bound = int(np.floor(-result.mip_dual_bound + 1e-5))
    return dict(orders=sorted(selected), score=score, integer_upper_bound=upper_bound,
                gap_in_orders=upper_bound-score, urgent=len(urgent & selected),
                solver_status=result.message, scipy=scipy_version)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--seconds', type=int, default=60)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    dataset = ROOT/'sam/crunchco.zip'
    orders, incoming, _ = r.read_inputs(dataset)
    with ZipFile(dataset) as archive:
        stock = load_inventory(read_rows(archive, 'productInventory'))
    urgent = set(evaluate(orders, stock, r.THROUGH, 'protected', None)['comparison']['protected_order_ids'])
    report = dict(stock_sha256=r.fingerprint(stock), dataset_sha256=r.DATA_SHA, model_version=1)
    for name, scenario in [('optimized', r.SCENARIOS[-1]), ('nominal', r.SCENARIOS[0])]:
        report[name] = solve(orders, urgent, r.scenario_supply(stock, incoming, scenario), args.seconds)
        print(name, len(report[name]['orders']), report[name]['gap_in_orders'], flush=True)
    args.output.write_text(json.dumps(report, indent=2)+'\n')
