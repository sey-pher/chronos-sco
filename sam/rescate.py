"""Compare rescue policies in memory using one inventory snapshot and fixed urgent orders."""
from collections import Counter
from plan_crunchco import SNAPSHOT, SHIPPING_BUFFER, allocate, summarize
from sco_order_plan import DEMO_HORIZON, evaluate

def comparar(orders, lots, retirados=()):
    if len(set(retirados)) != len(retirados):
        raise ValueError('Lote repetido')
    known = {lot.uid for lot in lots}
    if not set(retirados) <= known:
        raise ValueError('Lote no incluido en el inventario de partida')
    base = evaluate(orders, lots, DEMO_HORIZON, 'protected', None)
    urgent = frozenset(base['comparison']['protected_order_ids'])
    base_ready = {r['order'] for r in base['decisions'] if not r['shortages']}
    urgent_orders = [o for o in orders if o.uid in urgent]
    remaining = [o for o in orders if o.uid not in urgent]
    stock = [lot for lot in lots if lot.uid not in retirados]
    order_key = lambda o: (o.requested, o.placed, o.uid)
    bottleneck = base['comparison']['bottleneck_item']
    variants = [
        ('Urgent first, then requested date', sorted(remaining, key=order_key)),
        ('Urgent first, then arrival', sorted(remaining, key=lambda o: (o.placed,o.requested,o.uid))),
        ('Urgent first, then bottleneck use', sorted(remaining, key=lambda o: (o.components.get(bottleneck,0),*order_key(o)))),
    ]
    need = Counter()
    earliest = {}
    for o in urgent_orders:
        for item, n in o.components.items():
            need[item] += n
            cutoff = max(o.requested, SNAPSHOT) + SHIPPING_BUFFER
            earliest[item] = min(earliest.get(item, cutoff), cutoff)
    upper = Counter()
    for lot in stock:
        if lot.item in earliest and lot.expires.date() > earliest[lot.item]:
            upper[lot.item] += lot.units
    deficit = [{'item':item,'need':n,'eligible_at_most':upper[item]}
               for item,n in sorted(need.items()) if n > upper[item]]
    result = []
    # Keep one stable axis for all comparisons, including unchanged blocked orders.
    order_ids = sorted(urgent) + sorted(o.uid for o in remaining)
    ready_by_policy = {}
    for name, tail in variants:
        rows = allocate(sorted(urgent_orders,key=order_key) + tail, stock)
        ready = {r['order'] for r in rows if not r['shortages']}
        ready_by_policy[name] = sorted(ready)
        missing = sorted(urgent-ready)
        stats = summarize(rows,stock)
        if stats['units_overassigned']:
            raise RuntimeError('No se puede presentar un plan con stock sobreasignado')
        result.append(dict(policy=name,ready=len(ready),retained=len(urgent & ready),missing_urgent=missing,
             added=sorted(ready-base_ready),deferred=sorted(base_ready-ready),
             shortages=[{'order':r['order'],'items':r['shortages']} for r in rows if r['order'] in (base_ready-ready) or r['order'] in missing],
             units_overallocated=stats['units_overassigned']))
    valid = [r for r in result if not r['missing_urgent']]
    best = min(valid,key=lambda r:(-r['ready'],len(r['deferred']),r['policy'])) if valid else None
    stable = min(valid,key=lambda r:(len(r['deferred']),-r['ready'],r['policy'])) if valid else None
    if deficit and valid:
        raise RuntimeError('Los resultados contradicen el límite de inventario')
    return dict(order_count=len(orders), baseline_ready=len(base_ready), protected_ids=sorted(urgent),
                order_map=dict(ids=order_ids, ready_by_policy=ready_by_policy),
                best_observed=best,least_disruptive_observed=stable,plans=result,
                shortage_proof=deficit,
                status='comparacion_lista' if best else ('restriccion_imposible_por_stock' if deficit else 'ninguna_opcion_probada_cumple'))
