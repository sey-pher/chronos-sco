"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");
const ask=(q,prior,d)=>answer(interpret(q,prior),d);
test("observed inventory is invariant under simulated holds and distinct from FEFO",()=>{
 const lot={source:"SCO native inventory",product:"PART001",location:"LOC-WARE-001",scenarioDate:"2026-12-11",
   excludeThrough:"2027-01-01",lot:{id:"lot-x",quantity:11,unit:"Each",expiresAt:"2027-01-07"},
   recorded:{records:9,units:81,unit:"Each"}};
 for (const rescueCase of ["severe","critical","no-impact"]) {
   const prior={topic:"rescue",rescueCase};
   for (const q of ["What did SCO record for PART001 before this simulation?",
       "How many units of PART001 did we have before the hold?",
       "How many units of PART001 did we have before it was held?",
       "How many units of PART001 were there before the simulation started?",
       "How many units of PART001 did SCO record before the simulation began?",
       "What is the total stock of PART001 across all lots?",
       "Show the original PART001 inventory.","Before this scenario, what was the stock of part zero zero one?",
       "What was the recorded stock for PART001 across all lots?"]) {
     const intent=interpret(q,prior,{topic:"rescue",rescueCase:"critical"});
     assert.equal(intent.recorded,true,q);
     const result=answer(intent,{lot});
     assert.equal(result.status,"answered",q);
     assert.match(result.text,/81 units of PART001 across 9 inventory records/);
     assert.match(result.text,/lot-x \(11 units\)/);
     assert.equal(result.context.topic,"lot");
     assert.equal(result.context.rescueCase,undefined);
     for(const change of ["And PART004?", "What about PART004?"]) {
       const other=interpret(change,result.context);
       assert.equal(other.product,"PART004");
       assert.equal(other.recorded,true);
     }
     assert.ok(!interpret("Which PART004 lot ships first?",result.context).recorded);
     assert.ok(!interpret("When does it expire?",result.context).recorded);
     assert.equal(interpret("When does it expire?",result.context).product,"PART001");
   }
 }
});
test("a missing or inconsistent observation cannot be converted into a balance",()=>{
 const intent=interpret("What did SCO record for PART004 before this simulation?");
 const lot={source:"SCO native inventory",product:"PART004",location:"A",scenarioDate:"2026-12-11",
   excludeThrough:"2027-01-01",lot:null,recorded:{records:4,units:12,unit:"Each"}};
 assert.match(answer(intent,{lot}).text,/12 units.*No lot meets/);
 for(const change of [{product:"PART001"},{recorded:null},{recorded:{...lot.recorded,unit:"Kg"}},
    {recorded:{...lot.recorded,records:0}},{recorded:{...lot.recorded,units:-4}},
    {lot:{id:"x",quantity:13,expiresAt:"2027-01-07"}}])
   assert.equal(answer(intent,{lot:{...lot,...change}}).status,"unavailable");
});
test("observations never absorb a new scenario, time, operation or eligible quantity",()=>{
 assert.equal(interpret("What is the actual stock of PART001 right now?").reason,"inventory-scope");
 for(const q of ["Set the recorded stock of PART001 to 0","What did SCO record for PART001 and PART004?",
    "What was the original PART001 stock yesterday?","What did SCO record for PART001 before this simulation if a lot was blocked?",
    "How many PART001 units are eligible?","Which PART001 lot ships first?","What if all PART001 lots are held?"])
   assert.ok(!interpret(q,{topic:"rescue",rescueCase:"severe"}).recorded,q);
});
test("a relative window changes the active budget, not the number of calls",()=>{
 const prior=interpret("Who can I call with just 15 minutes?");
 for (const [q,n] of [["What if I have 5 minutes less?",10],["What about another 5 minutes?",20],
   ["What if I only have 10 minutes or less?",10],["What if I have twice as much time?",30],
   ["Who can I call in twenty five minutes?",25],["Who can I call in an hour and 10 minutes?",70],
   ["I have 20 minutes. Who should I call?",20],["Who should I call in half an hour?",30]]) {
   assert.equal(interpret(q,prior).budget,n,q);
 }
 for (const q of ["Who should I call with 10 or 20 minutes?", "What if I have 30 minutes less?",
  "I have 20 minutes, but 5 are for paperwork. Who should I call?"])assert.equal(interpret(q,prior).reason,"budget-scope",q);
 assert.equal(interpret("Did we call them?",prior).topic,"unsupported");
});
test("open orders are not the historical delivery and totals clear the supplier",()=>{
 const d={suppliers:{asOf:"2026-03-16",onTime:7,completed:11,suppliers:[
   {name:"Prairie Crunch Snacks",overdue:4,completed:7,onTime:5},{name:"Test",overdue:4,completed:4,onTime:2}]}};
 const p=interpret("How is Prairie doing?");
 assert.match(ask("Which purchase order is still overdue there?",p,d).text,/does not identify/);
 assert.match(ask("How many open orders are overdue across all suppliers?",p,d).text,/2 suppliers, 8 open/);
 assert.match(ask("How many open purchase orders do we have?",null,d).text,/does not give a total/);
 assert.match(ask("Which suppliers have the highest overdue count?",p,d).text,/4 per supplier.*Prairie.*Test/);
});
test("lot follow-ups use a verified product, never a decimal suffix or the first lot as a total",()=>{
 const lot={product:"PART001",source:"SCO native inventory",scenarioDate:"2026-03-20",location:"L",excludeThrough:"2026-04-10",
   lot:{id:"lot-37",quantity:37,expiresAt:"2026-04-30"}};
 const p=interpret("Which PART001 lot ships first?");
 const next=ask("When does it expire?",p,{lot});
 assert.match(next.text,/2026-04-30/);
 assert.match(ask("How many units are in that lot?",next.context,{lot}).text,/37 units/);
 assert.equal(interpret("How many units are in that lot?",null).reason,"lot-scope");
 assert.match(ask("Does the first eligible lot for PART001 cover 1,050 units?",null,{lot}).text,/1013 short/);
 assert.equal(interpret("Can the first PART001 lot cover 100.5 units?").reason,"unit-scope");
 assert.match(ask("How many units of PART001 are available across all lots?",null,{lot}).text,/cannot verify a total/);
 assert.match(ask("Which PART001 lot comes second?",null,{lot}).text,/no second lot/);
 assert.equal(interpret("Is the cutoff inclusive for PART001 lot selection?").topic,"lot");
});
test("expired stock and eligible stock use validated counts",()=>{
 const dashboard={location:"L",scenarioDate:"2026-03-20",cutoff:"2026-04-10",kpi:"test",metrics:{population:18,expired:6,insideBuffer:7,eligible:11}};
 assert.match(ask("How many lots have already expired?",null,{dashboard}).text,/6 lots have already expired/);
 assert.match(ask("How many lots are still eligible?",null,{dashboard}).text,/11 are eligible/);
 dashboard.metrics.eligible=12;
 assert.equal(ask("How many lots are still eligible?",null,{dashboard}).status,"unavailable");
});
test("severe urgent commitments and the frozen list are different sources",()=>{
 const p=interpret("What if every PART001 lot is held?");
 const rescue={name:"Every PART001 lot (stress test)",demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",
   data_source:"sco-native-inventory",protected_ids:["x","y"],order_count:11,best_observed:null,
   plans:[{policy:"Date",retained:1,ready:5,missing_urgent:["x"],units_overallocated:0}]};
 const q="How many urgent orders are protected in that plan?";
 assert.match(ask(q,p,{rescue}).text,/Do not approve.*\n.*1 of 2 urgent/);
 assert.equal(interpret("How many urgent orders are protected by the frozen list?",p).topic,"resilience");
 rescue.plans[0].missing_urgent=["unknown"];
 assert.equal(ask(q,p,{rescue}).status,"unavailable");
 const receipt=interpret("Compare the inclusive receipt with RushProof");
 assert.equal(interpret("Show me the alternative.",receipt).rule,"inclusive");
 assert.equal(interpret("Show me the alternative.",receipt).topic,"receipt");
});
test("view selection and last topic are independent",()=>{
 const view={topic:"lot",product:"PART001"};
 const other=interpret("Show PART004",null,view);
 assert.equal(interpret("What is its expiry date?",other,view).product,"PART004");
 assert.equal(interpret("Which lot is displayed?",other,view).product,"PART001");
 assert.equal(interpret("Would that lot alone cover a dozen units?",other,view).requestedUnits,12);
 assert.equal(interpret("Could that lot cover two dozen units?",other,view).reason,"unit-scope");
 assert.equal(interpret("Which lot ships first?",null).reason,"lot-scope");
 const receipt={topic:"receipt",rule:"inclusive"};
 const strict=interpret("Compare the strict receipt to published RushProof.",null,receipt);
 assert.equal(strict.comparator,"published");
 assert.equal(interpret("How many units remain at risk?",strict,receipt).comparator,"published");
 assert.equal(interpret("Which receipt rule am I viewing?",strict,receipt).rule,"inclusive");
});
test("no stock remains a simulation and switching plans preserves the requested measure",()=>{
 const selection={topic:"rescue",rescueCase:"critical",policy:"Test"};
 const plan=interpret("Which orders are deferred under the selected option?",null,selection);
 const best=interpret("And the recommended option?",plan,selection);
 assert.equal(best.policy,undefined);
 assert.equal(best.orderList,"deferred");
 assert.equal(interpret("How many are ready in my chosen plan?",best,selection).policy,"Test");
 const stress=interpret("Suppose we cannot use a single unit of PART001. How many orders could we still prepare?",best,selection);
 assert.equal(stress.topic,"rescue");
 assert.equal(stress.rescueCase,"severe");
 assert.equal(interpret("How many units in the first PART001 lot?",stress,selection).topic,"lot");
});
test("an invalid order map cannot be cited as a list of blocked orders",()=>{
 const p={policy:"X",ready:1,retained:1,units_overallocated:0,added:[],deferred:["b"]};
 const rescue={name:"One critical PART001 lot",data_source:"sco-native-inventory",demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",
 order_count:3,protected_ids:["a"],plans:[p],best_observed:p,order_map:{ids:["a","b","c"],ready_by_policy:{X:["a"]}}};
 const q=interpret("Which orders are not ready in the critical scenario?");
 assert.match(answer(q,{rescue}).text,/2 not ready: 1 deferred and 1 already blocked/);
 for(const invalid of [["a","b","b"],["a","b"],["b","c","d"]]){
  rescue.order_map.ids=invalid;
  assert.equal(answer(q,{rescue}).status,"unavailable");
 }
});
test("call budget follows the last valid simulation without treating seconds as minutes",()=>{
 const a=interpret("Who should I call if I have twenty minutes today?");
 assert.equal(interpret("What if I only have half that time for calls?",a).budget,10);
 assert.equal(interpret("Can I fit a supplier call into 30 seconds?",a).reason,"budget-scope");
 assert.equal(interpret("Can you call the first one for me now?",a).reason,"write");
});
