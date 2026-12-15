"""Independent feasibility checks and negative controls for the matched receipt."""
import argparse
from copy import deepcopy
from pathlib import Path
import json
import sys

ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'sam'),str(ROOT/'review')]
from audit import SnapshotReader
from dispatch_receipt import check_inventory, digest, measure, verify


def rejects(fn):
    try: fn()
    except ValueError: return
    raise AssertionError('Invalid evidence passed')


def run(upstream):
    if upstream:
        sys.path.insert(0,str(upstream.resolve()))
        from rushproof.recovery_verify import verify as independently_verify
        from rushproof.report import plan_summary
    for rule in ('strict','inclusive'):
        p=ROOT/'web/dispatch'/(rule+'.json')
        obj=json.loads(p.read_bytes())
        metrics=verify(obj)
        b=obj['body']
        ref=b['reference']
        if upstream:
            s={**b['snapshot'],'min_shelf_life_days':21 if rule=='strict' else 20,
               'lots':[*b['snapshot']['lots'],b['receipt']]}
            for name,out in b['outcomes'].items():
                lines=ref['comparators'][name]['allocations'] if name in ref['comparators'] else out['allocations']
                assert independently_verify(s,ref['protected_lines'],lines,ref['protected_ids'])==[]
                m=plan_summary(s,lines)
                assert (m['complete_orders'],m['remaining_at_risk'])==(metrics[name]['complete_orders'],metrics[name]['remaining_at_risk'])
        damaged=deepcopy(obj)
        damaged['body']['outcomes']['chronos']['metrics']['remaining_at_risk']-=1
        rejects(lambda:verify(damaged))
        damaged['body_sha256']=digest(damaged['body'])
        rejects(lambda:verify(damaged))
        damaged=deepcopy(obj)
        damaged['body']['receipt']['quantity']+=1
        damaged['body_sha256']=digest(damaged['body'])
        rejects(lambda:verify(damaged))
        reader=SnapshotReader(ROOT/'sam/crunchco.zip')
        assert check_inventory(reader,ROOT/'sam/crunchco.zip',p,rule)
        row=next(r for r in reader.rows if r['LocationId']=='LOC-WARE-001' and r['ExpirationDate'])
        row['Quantity']=str(int(float(row['Quantity']))+1)
        assert not check_inventory(reader,ROOT/'sam/crunchco.zip',p,rule)
        assert reader.calls==2
        print(rule,[(k,v['complete_orders'],v['remaining_at_risk'],len(v['lost_prior'])) for k,v in metrics.items()])
    order=dict(id='o',ship_by='2026-12-11',demand={'P':1})
    lot=dict(id='a',sku='P',quantity=1,available_on='2026-12-11',expires_on='2027-01-01')
    snapshot=dict(as_of='2026-12-11',risk_through='2027-01-31',orders=[order],lots=[lot])
    other={**lot,'id':'b'}
    line=dict(order_id='o',lot_id='a',quantity=1)
    ref=dict(protected_ids=['o'],protected_lines=[line],before_ids=['o'])
    def m(lines,rule='inclusive'):
        return measure(snapshot,other,rule,ref,lines)
    assert m([line])['complete_orders']==1
    rejects(lambda:m([line],'strict'))
    rejects(lambda:m([{**line,'lot_id':'b'}]))  # equivalent lot still violates the original assignment
    rejects(lambda:m([line,line]))
    rejects(lambda:m([{**line,'quantity':2}]))
    lot['available_on']='2026-12-12'
    rejects(lambda:m([line]))
    print('PASS same-lot locks, boundary day, future receipt, overdraw, duplicate lines, resealed tamper and stale-stock controls.')


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--upstream',type=Path)
    run(p.parse_args().upstream)
