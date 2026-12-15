"""Select complete baskets, then minimize leftover units in the published risk window."""
from collections import Counter, defaultdict
from datetime import date, timedelta
import json
from pathlib import Path

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import coo_matrix


def optimize(case, rule, *, retain_prior=True):
    s=case['snapshot']
    policy=case['policies'][rule]
    fixed=policy['protected_lines']
    locked=set(policy['protected_ids'])
    required={case['target']}
    if retain_prior:
        required.update(policy['before_ids'])
    lots=s['lots']+[case['receipt']]
    used=Counter()
    for line in fixed:
        used[line['lot_id']]+=line['quantity']
    orders=[o for o in s['orders'] if o['id'] not in locked]
    days=sorted({o['ship_by'] for o in orders})
    coords=[]
    low=[]
    high=[]
    def constraint(lower,upper):
        low.append(lower)
        high.append(upper)
        return len(low)-1
    balances={(day,sku):constraint(0,0) for day in days for sku in
              sorted({sku for o in orders if o['ship_by']==day for sku in o['demand']})}
    for col,order in enumerate(orders):
        for sku,qty in order['demand'].items():
            coords.append((balances[order['ship_by'],sku],col,-qty))
    n=len(orders)
    arcs=[]
    for lot in lots:
        cap=lot['quantity']-used[lot['id']]
        if cap<0: raise ValueError('Over-reserved input')
        if not cap: continue
        limit=constraint(0,cap)
        for day in days:
            cutoff=(date.fromisoformat(day)+timedelta(days=21)).isoformat()
            valid=lot['expires_on']>cutoff or (rule=='inclusive' and lot['expires_on']==cutoff)
            if valid and day>=lot['available_on'] and (day,lot['sku']) in balances:
                col=n+len(arcs)
                coords.extend(((limit,col,1),(balances[day,lot['sku']],col,1)))
                arcs.append((lot,day))
    count_row=constraint(0,n)
    coords.extend((count_row,i,1) for i in range(n))
    rows,cols,values=zip(*coords)
    total=n+len(arcs)
    matrix=coo_matrix((values,(rows,cols)),shape=(len(low),total)).tocsc()
    lower=np.zeros(total)
    upper=np.full(total,np.inf)
    upper[:n]=1
    for i,o in enumerate(orders):
        lower[i]=int(o['id'] in required)
    def solve(c):
        ans=milp(c,integrality=np.ones(total),bounds=Bounds(lower,upper),
                 constraints=LinearConstraint(matrix,low,high),options={'mip_rel_gap':0,'time_limit':120})
        if not ans.success or ans.mip_gap!=0 or abs(ans.fun-ans.mip_dual_bound)>1e-5:
            raise RuntimeError(f'Uncertified solve: {ans.message}')
        return ans
    c=np.zeros(total)
    c[:n]=-1
    first=solve(c)
    optimum=int(round(-first.fun))
    low[count_row]=high[count_row]=optimum
    c[:n]=0
    for j,(lot,day) in enumerate(arcs,n):
        c[j]=-int(s['as_of']<=lot['expires_on']<=s['risk_through'])
    second=solve(c)
    flows=defaultdict(list)
    for value,(lot,day) in zip(second.x[n:],arcs):
        qty=round(value)
        if abs(qty-value)>1e-5: raise ValueError('Non-integral witness')
        if qty: flows[day,lot['sku']].append([lot['id'],qty])
    ledger=list(fixed)
    for o,x in zip(orders,second.x[:n]):
        if x<.5: continue
        for sku,qty in sorted(o['demand'].items()):
            for line in flows[o['ship_by'],sku]:
                draw=min(line[1],qty)
                if draw:
                    ledger.append(dict(order_id=o['id'],lot_id=line[0],quantity=draw))
                    qty-=draw
                    line[1]-=draw
                if not qty: break
            if qty: raise ValueError('Incomplete solver witness')
    if any(q for lines in flows.values() for _,q in lines): raise ValueError('Unused solver flow')
    return ledger,dict(max_complete=len(locked)+optimum,secondary_used_risk_unlocked=round(-second.fun),
                       count_gap=first.mip_gap,risk_gap=second.mip_gap)


if __name__=='__main__':
    base=Path(__file__).resolve().parent
    case=json.loads((base/'reference.json').read_text())
    for rule in case['policies']:
        if rule=='inclusive':
            alt,bound=optimize(case,rule,retain_prior=False)
            (base/'inclusive-96-solution.json').write_text(json.dumps({'allocations':alt,'proof':bound},sort_keys=True,separators=(',',':'))+'\n')
            print('inclusive 96 + target only',bound,flush=True)
        ledger,proof=optimize(case,rule)
        (base/(rule+'-solution.json')).write_text(json.dumps({'allocations':ledger,'proof':proof},sort_keys=True,separators=(',',':'))+'\n')
        print(rule,proof,flush=True)
