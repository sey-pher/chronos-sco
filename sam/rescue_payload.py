"""Build a read-only rescue comparison from SCO stock and the pinned CrunchCo demand snapshot."""
from plan_crunchco import OFFICIAL_COMMIT
from sco_order_plan import DEMO_HORIZON
from rescate import comparar

SINGLE_HOLDS={
    'no-impact':('A lot with a substitute','19c886cf-d4f4-49d1-9bdd-8bd3ce62d085'),
    'critical':('One critical PART001 lot','179458b8-4e8d-4c9a-9d5d-e45fe68c8012'),
}
CASES=(*SINGLE_HOLDS,'severe')
class ScenarioLotUnavailable(LookupError):
    """The scenario has no eligible lot in the current inventory."""

def response(orders,lots,customers,case,source):
    known={l.uid:l for l in lots}
    if case=='severe':
        name='Every PART001 lot (stress test)'
        removed=sorted(l.uid for l in lots if l.item=='PART001' and l.units>0)
    else:
        name,lot=SINGLE_HOLDS[case]
        removed=[lot] if lot in known and known[lot].units>0 else []
    if not removed:
        raise ScenarioLotUnavailable('Selected stock does not exist in this inventory reading')
    result=comparar(orders,lots,removed)
    by_id={o.uid:o for o in orders}; rows={}
    for plan in result['plans']:
        for uid in plan['added']+plan['deferred']:
            order=by_id[uid]
            rows[uid]=dict(customer=customers[order.customer],date=str(order.requested))
    return dict(result,name=name,order_labels=rows,data_source=source,demand_commit=OFFICIAL_COMMIT,
          held=[dict(item=known[k].item,units=known[k].units,lot=k) for k in removed])

def live_response(sql_exec,dataset,case):
    """No updates: one native inventory read for the whole comparison."""
    from zipfile import ZipFile
    from plan_crunchco import load_demand, read_rows
    from sco_order_plan import read_sco_inventory
    with ZipFile(dataset) as archive:
        orders=load_demand(archive,DEMO_HORIZON)
        customers={r['ID']:r['Name'] for r in read_rows(archive,'customers')}
    return response(orders,read_sco_inventory(sql_exec),customers,case,'sco-native-inventory')
