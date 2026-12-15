"""Verify one published-case rehearsal using only the Python standard library."""
import argparse
from collections import Counter, defaultdict
from datetime import date, timedelta
from hashlib import sha256
import json
from pathlib import Path

SNAPSHOT = 'c8b3f84a8cdf0557f59820021637b744f62cf765127c6f146865b2700dacc734'
LOT = '70833cf0dd107c25e35e1facd771c635c67a77b5c7d0f3286e600be085222049'
REFERENCE = {'strict':'b018adc6e198cc941fa3a2d7b17fadfb6effa0c8d7941e704d2868d96910e756',
             'inclusive':'3fd64b17843e9a326cd32a7ca8314d5b9c7c240c7424df1ac108132fda0e211f'}
TARGET = '50e1fd5c-cc22-4c90-be89-cb95d2ae6820'
SOURCE = 'c4f89ca49b49c585682c33a281c79de34cfe1805'


def digest(value):
    return sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()


def measure(snapshot, lot, rule, reference, lines):
    orders={o['id']:o for o in snapshot['orders']}
    lots={l['id']:l for l in [*snapshot['lots'],lot]}
    drawn=Counter()
    baskets=defaultdict(Counter)
    actual={}
    for row in lines:
        oid,lid,qty=row['order_id'],row['lot_id'],row['quantity']
        if (oid,lid) in actual or type(qty) is not int or qty<=0:
            raise ValueError('Duplicate or invalid allocation')
        order,stock=orders[oid],lots[lid]
        cutoff=(date.fromisoformat(order['ship_by'])+timedelta(days=21)).isoformat()
        if (stock['available_on']>order['ship_by'] or stock['expires_on']<cutoff
                or (rule=='strict' and stock['expires_on']==cutoff)):
            raise ValueError('Ineligible lot or receipt')
        actual[oid,lid]=qty
        drawn[lid]+=qty
        if drawn[lid]>stock['quantity']:
            raise ValueError('Overdrawn lot')
        baskets[oid][stock['sku']]+=qty
    if any(items!=orders[oid]['demand'] for oid,items in baskets.items()):
        raise ValueError('Incomplete basket')
    locked=set(reference['protected_ids'])
    expected={(l['order_id'],l['lot_id']):l['quantity'] for l in reference['protected_lines']}
    if {k:v for k,v in actual.items() if k[0] in locked}!=expected:
        raise ValueError('Protected lot assignment changed')
    risk=sum(l['quantity']-drawn[lid] for lid,l in lots.items()
             if snapshot['as_of']<=l['expires_on']<=snapshot['risk_through'])
    return dict(complete_orders=len(baskets),remaining_at_risk=risk,target_complete=TARGET in baskets,
                lost_prior=sorted(set(reference['before_ids'])-baskets.keys()),
                ready_ids=sorted(baskets),receipt_units=drawn[lot['id']])


def verify(envelope):
    body=envelope['body']
    if digest(body)!=envelope['body_sha256']:
        raise ValueError('Receipt body checksum failed')
    rule=body['rule']
    ref=body['reference']
    if (rule not in REFERENCE or body['schema']!=1 or body['target']!=TARGET or body['source_commit']!=SOURCE
            or digest(body['snapshot'])!=SNAPSHOT or digest(body['receipt'])!=LOT or digest(ref)!=REFERENCE[rule]):
        raise ValueError('Receipt does not match the pinned benchmark')
    if body['evidence_ref']!='hypothetical:a91f55ee-528e-43a5-9dfc-97b445ea05e6:9c2e279b-358d-4d10-88ce-0f309e8a6ee4:coverage_repair':
        raise ValueError('Unexpected receipt context')
    expected=set(ref['comparators'])|{'chronos'}
    if rule=='inclusive': expected.add('chronos_96_only')
    if set(body['outcomes'])!=expected: raise ValueError('Missing or extra strategy')
    for name,outcome in body['outcomes'].items():
        lines=ref['comparators'][name]['allocations'] if name in ref['comparators'] else outcome['allocations']
        actual=measure(body['snapshot'],body['receipt'],rule,ref,lines)
        if actual!=outcome['metrics'] or digest(lines)!=outcome['allocations_sha256']:
            raise ValueError('Reported metrics or allocation digest disagree')
        if name in ref['comparators']:
            if any(actual[k]!=v for k,v in ref['comparators'][name]['metrics'].items()):
                raise ValueError('Reference replay disagrees with upstream')
        elif not actual['target_complete'] or (name=='chronos' and actual['lost_prior']):
            raise ValueError('Prior coverage or target lost')
        else:
            s=body['snapshot']
            risky={l['id'] for l in [*s['lots'],body['receipt']] if s['as_of']<=l['expires_on']<=s['risk_through']}
            locked=set(ref['protected_ids'])
            used=sum(l['quantity'] for l in lines if l['lot_id'] in risky and l['order_id'] not in locked)
            if outcome['solver']!={'max_complete':actual['complete_orders'],'secondary_used_risk_unlocked':used,
                                    'count_gap':0.0,'risk_gap':0.0}:
                raise ValueError('Solver record disagrees with witness')
    return {name:{k:v for k,v in row['metrics'].items() if k!='ready_ids'} for name,row in body['outcomes'].items()}


def check_inventory(sql_exec, dataset, receipt, rule):
    """Serve this fixed case only when current SCO stock matches its pinned source."""
    from resilience import DATA_SHA, fingerprint
    from sco_order_plan import read_sco_inventory
    if sha256(dataset.read_bytes()).hexdigest()!=DATA_SHA:
        raise ValueError('Unexpected source dataset')
    if fingerprint(read_sco_inventory(sql_exec))!='f204047716bb05fa7c88c54e7dfa0608fb18b7dd3611159c895a1d3f54ec08b8':
        return False
    envelope=json.loads(receipt.read_bytes())
    if envelope['body']['rule']!=rule:
        raise ValueError('Shelf-life rule mismatch')
    verify(envelope)
    return True


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('receipt',type=Path,nargs='+')
    for path in parser.parse_args().receipt:
        print(path.name,json.dumps(verify(json.loads(path.read_text())),sort_keys=True))
