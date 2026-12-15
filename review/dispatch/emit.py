"""Create a standalone receipt and an index of transport hashes for the dashboard."""
import json
import sys
from hashlib import sha256
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
sys.path.insert(0,str(ROOT/'sam'))
from dispatch_receipt import digest, measure, verify


def build(case,rule):
    reference=case['policies'][rule]
    outcomes={}
    for name,c in reference['comparators'].items():
        outcomes[name]={'metrics':measure(case['snapshot'],case['receipt'],rule,reference,c['allocations']),
                        'allocations_sha256':digest(c['allocations'])}
    solutions={'chronos':rule+'-solution.json'}
    if rule=='inclusive':
        solutions['chronos_96_only']='inclusive-96-solution.json'
    for name,f in solutions.items():
        sol=json.loads((HERE/f).read_text())
        lines=sol['allocations']
        outcomes[name]={'allocations':lines,'allocations_sha256':digest(lines),
                        'metrics':measure(case['snapshot'],case['receipt'],rule,reference,lines),
                        'solver':sol['proof']}
    body=dict(schema=1,rule=rule,target=case['target'],source_commit=case['source_commit'],
              snapshot=case['snapshot'],receipt=case['receipt'],evidence_ref=case['evidence_ref'],
              reference=reference,outcomes=outcomes)
    envelope={'body':body,'body_sha256':digest(body)}
    verify(envelope)
    return envelope


if __name__=='__main__':
    case=json.loads((HERE/'reference.json').read_text())
    index={}
    for rule in ('strict','inclusive'):
        envelope=build(case,rule)
        data=(json.dumps(envelope,sort_keys=True,separators=(',',':'))+'\n').encode()
        (ROOT/'web/dispatch'/f'{rule}.json').write_bytes(data)
        index[rule]=sha256(data).hexdigest()
    (ROOT/'web/dispatch-index.json').write_text(json.dumps(index,sort_keys=True)+'\n')
    print(index)
