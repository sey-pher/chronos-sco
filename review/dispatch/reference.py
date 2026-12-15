"""Rebuild the exact normalized benchmark and rerun its independent reference policies."""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import sys
from unittest.mock import patch
from zipfile import ZipFile

HERE = Path(__file__).resolve().parents[2]
UPSTREAM = 'c4f89ca49b49c585682c33a281c79de34cfe1805'
SNAPSHOT = 'c8b3f84a8cdf0557f59820021637b744f62cf765127c6f146865b2700dacc734'
ARCHIVE = '36657d58d86cd95166150c0905442b82e1a96b2d7fd08829808af354bf6921c2'


def generate(upstream, dataset):
    source_hash=hashlib.sha256()
    files=sorted(p for part in ('sco','rushproof','scripts','judge-demo') for p in (upstream/part).rglob('*')
                 if p.is_file() and p.suffix in {'.py','.json'})
    for f in files:
        source_hash.update(f.relative_to(upstream).as_posix().encode()+b'\0'+hashlib.sha256(f.read_bytes()).digest())
    if source_hash.hexdigest()!='54a2881b27a9019479bf10b43299b286ede69c15388d98f3b20d01e84124e57e':
        raise ValueError('Wrong version of the public reference code or case files')
    sys.path.insert(0,str(upstream.resolve()))
    from sco.extract import build_snapshot_from_records
    from rushproof.triage import json_sha256
    from rushproof import recovery, baseline
    from rushproof.inbound_recovery import PRIORITY_SKU
    from rushproof.report import plan_summary
    from scripts.build_judge_public_demo import build
    if hashlib.sha256(dataset.read_bytes()).hexdigest()!=ARCHIVE:
        raise ValueError('Unexpected source dataset')
    with ZipFile(dataset) as z:
        def rows(name):
            member='sc-developer-contest-setup-90f15b90705043aab2cd79092db925acc3604a62/dataset/'+name+'.csv'
            return list(csv.DictReader(io.StringIO(z.read(member).decode('utf-8-sig'))))
        snapshot,_ = build_snapshot_from_records(as_of='2026-12-11',risk_through='2027-01-31',
            min_shelf_life_days=21,warehouse_id='LOC-WARE-001',inventory_rows=rows('productInventory'),
            sales_order_rows=[r for r in rows('salesOrders') if r['Status']=='Open'],
            sales_order_line_rows=rows('salesOrderLines'),bom_rows=rows('BOM'))
    if json_sha256(snapshot)!=SNAPSHOT:
        raise ValueError('Normalized CSV replay differs from the published native snapshot')
    demo=upstream/'judge-demo'
    context=json.loads((demo/'context.json').read_text())
    case, receipts=build(snapshot,context)
    if case!=json.loads((demo/'case.json').read_text()):
        raise ValueError('Published case replay failed')
    out={'source_commit':UPSTREAM,'snapshot':snapshot,'source_zip_sha256':ARCHIVE,'policies':{}}
    for rule,receipt in receipts.items():
        if receipt!=json.loads((demo/'receipts'/f'{rule}.json').read_text()):
            raise ValueError('Public receipt replay failed')
        planning={**snapshot,'min_shelf_life_days':21 if rule=='strict' else 20}
        protected=receipt['protected_order_ids']
        ref=baseline.allocate(planning,priority_sku=PRIORITY_SKU)
        locks=[l for l in ref if l['order_id'] in protected]
        if json_sha256(locks)!=receipt['protected_lot_lines_sha256']:
            raise ValueError('Protected lot lines differ')
        engine=recovery.PreparedRecovery(planning,priority_sku=PRIORITY_SKU,protected_order_ids=protected)
        plans={}
        def capture(s,lines):
            result=plan_summary(s,lines)
            plans[json_sha256(lines)]=lines
            return result
        results={}
        with patch.object(recovery,'plan_summary',side_effect=capture):
            for name,guarded in [('published',False),('guarded',True)]:
                if guarded and not engine.supports_guarded_capacity:
                    continue
                trial=engine.simulate(order_id=case['case_id'],proposal=receipt['simulation']['proposal'],
                                      alternate_coverage=True,guarded_capacity=guarded)
                if trial['violations'] or trial['status']!='recoverable':
                    raise ValueError('Reference policy failed')
                if not guarded and trial!=receipt['simulation']:
                    raise ValueError('Simulation mismatch')
                results[name]={'allocations':plans[trial['result_plan_sha256']],'metrics':trial['after'],
                               'simulation_sha256':trial['simulation_sha256']}
        with_receipt={**planning,'lots':[*planning['lots'],receipt['receipt']]}
        fefo=engine._compare(with_receipt)
        assert fefo['complete_orders']==receipt['totals']['fefo']
        results['fefo']={'allocations':fefo['allocations'],'metrics':receipt['simulation']['same_input_fefo']}
        out['policies'][rule]=dict(protected_ids=protected,protected_lines=locks,
            before_ids=sorted({l['order_id'] for l in ref}),comparators=results,
            published_receipt_sha256=receipt['receipt_sha256'],planning_sha256=json_sha256(planning))
        if rule=='strict':
            out.update(target=case['case_id'],receipt=receipt['receipt'],evidence_ref=receipt['simulation']['proposal']['evidence_ref'])
        elif out['receipt']!=receipt['receipt'] or out['policies']['strict']['protected_ids']!=protected:
            raise ValueError('Incomparable boundary runs')
    return out


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('upstream',type=Path)
    p.add_argument('output',type=Path)
    args=p.parse_args()
    result=generate(args.upstream,HERE/'sam/crunchco.zip')
    args.output.write_text(json.dumps(result,sort_keys=True,separators=(',',':'))+'\n')
    for rule,case in result['policies'].items():
        print(rule, {k:v['metrics'] for k,v in case['comparators'].items()})
